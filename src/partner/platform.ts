import type { API, DynamicPlatformPlugin, Logging, MatterAccessory, PlatformAccessory } from 'homebridge';

import type { CapabilityCommand } from './types.js';
import { PLATFORM_NAME, PLUGIN_NAME } from '../settings.js';
import type { HejhomePlatformConfig } from '../types.js';
import { PartnerAccountStore, partnerPreferenceKey, type PartnerAccountSettings, type PartnerConnection } from './accounts.js';
import { PartnerHapAccessory, supportsPartnerHap, type PartnerHapPreferences } from './hap.js';
import { PartnerMatterAdapter } from './matter.js';
import { PartnerEstimatedEnergy } from './estimated-energy.js';
import { MigrationStore, resolvePartnerIdentity, uniqueMigrationOwners, type LegacyItem, type MigrationBinding, type PartnerIdentity } from './migration.js';
import { PartnerRuntime, type PartnerRuntimeSnapshot, type RuntimeDevice } from './runtime.js';
import { createPartnerUiRpcServer } from './ui-rpc.js';

type PublishedOwner = PartnerIdentity & { scopeAtPublication?: string[] };

function equalScopes(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every(id => right.includes(id));
}

function sameIdentity(a: PartnerIdentity, b: PartnerIdentity): boolean {
  return a.connectionId === b.connectionId && a.linkedAccountId === b.linkedAccountId && a.deviceId === b.deviceId;
}

export class PartnerPlatform implements DynamicPlatformPlugin {
  private readonly store: PartnerAccountStore;
  private readonly migration: MigrationStore;
  private readonly estimates: PartnerEstimatedEnergy;
  private readonly runtime: PartnerRuntime;
  private readonly server: ReturnType<typeof createPartnerUiRpcServer>;
  private readonly matter: PartnerMatterAdapter | undefined;
  private readonly hapAccessories = new Map<string, PlatformAccessory>();
  private readonly handlers = new Map<string, PartnerHapAccessory>();
  private readonly matterOwners = new Map<string, PublishedOwner>();
  private readonly cacheImports = new Map<MatterAccessory | PlatformAccessory, 'hap' | 'matter'>();
  private readonly restoredMatter = new Map<string, MatterAccessory>();
  private readonly offlineMatter = new Set<string>();
  private settings?: PartnerAccountSettings;
  private timer?: NodeJS.Timeout;
  private checking = false;
  private rpcStartFailed = false;
  private stopping = false;
  private pending = false;
  private retry = false;
  private reconcileTask: Promise<void> | undefined;
  private launchTask: Promise<void> | undefined;

  constructor(private readonly log: Logging, private readonly config: HejhomePlatformConfig, private readonly api: API) {
    const storage = api.user.storagePath();
    this.store = new PartnerAccountStore(storage);
    this.migration = new MigrationStore(storage);
    this.estimates = new PartnerEstimatedEnergy(storage);
    this.runtime = new PartnerRuntime(storage, {
      onChange: () => this.schedule(),
      authorize: (account, deviceId, origin) => this.isCurrent(account, deviceId, origin),
      onError: error => this.log.warn(error.message),
    });
    this.server = createPartnerUiRpcServer(storage, this.runtime);
    if (api.matter) {
      this.matter = new PartnerMatterAdapter(api.matter, (connectionId, deviceId, body) =>
        this.runtime.control(connectionId, deviceId, body.desired, 'matter'), () => this.log.warn('Matter accessory update failed.'),
      (connectionId, deviceId, bodies) => this.runtime.commandSequence(connectionId, deviceId, bodies, 'matter'),
      api.versionGreaterOrEqual?.('2.5.1-beta.3'));
    }
    api.on('didFinishLaunching', () => {
      this.launchTask = this.launch().catch(() => this.log.error('Partner platform startup failed.'));
    });
    api.on('shutdown', () => this.shutdown());
  }

  configureAccessory(accessory: PlatformAccessory): void {
    this.hapAccessories.set(accessory.UUID, accessory);
    this.remember('hap', accessory);
    markRestoredHapUnavailable(this.api.hap, accessory);
  }

  configureMatterAccessory(accessory: MatterAccessory): void {
    this.remember('matter', accessory);
    this.matter?.restore(accessory);
    this.restoredMatter.set(accessory.UUID, accessory);
    const owner = accessory.context?.partner as PartnerIdentity | undefined;
    if (owner) {
      this.matterOwners.set(accessory.UUID, owner);
    }
  }

  private remember(protocol: 'hap' | 'matter', accessory: MatterAccessory | PlatformAccessory): void {
    this.cacheImports.set(accessory, protocol);
  }

  private async importCaches(): Promise<void> {
    for (const [accessory, protocol] of this.cacheImports) {
      await this.migration.recordRestored(protocol, accessory);
      this.cacheImports.delete(accessory);
    }
  }

  private async markMatterOffline(uuid: string): Promise<void> {
    if (!this.matter || this.offlineMatter.has(uuid)) {
      return;
    }
    await this.matter.unavailable(uuid);
    this.offlineMatter.add(uuid);
  }

  private async launch(): Promise<void> {
    // Restored v3 endpoints have no partner owner. Make them unreachable even before a key is configured.
    await Promise.allSettled([...this.restoredMatter.keys()].map(uuid => this.markMatterOffline(uuid)));
    if (this.stopping) {
      return;
    }
    await this.checkSettings();
    if (!this.stopping) {
      this.timer = setInterval(() => void this.checkSettings(), 2000);
      this.timer.unref();
    }
  }

  private async isCurrent(connection: PartnerConnection, deviceId?: string, origin?: 'hap' | 'matter' | 'ui'): Promise<boolean> {
    const stored = await this.store.load();
    const current = stored.accounts.find(account => account.id === connection.id);
    if (deviceId && origin && origin !== 'ui') {
      const visibility = stored.preferences[partnerPreferenceKey(connection.id, deviceId)]?.visibility;
      if (visibility === 'hidden' || (visibility === 'matter' && origin === 'hap') || (visibility === 'hap' && origin === 'matter')) {
        return false;
      }
    }
    return !this.stopping && !!current?.enabled && current.apiKey === connection.apiKey &&
      current.linkedAccountId === connection.linkedAccountId && JSON.stringify(current.spaceIds) === JSON.stringify(connection.spaceIds);
  }

  private async checkSettings(): Promise<void> {
    if (this.checking || this.stopping) {
      return;
    }
    this.checking = true;
    try {
      // A restarting child can briefly overlap the previous socket owner. start() is idempotent.
      try {
        await this.server.start();
        this.rpcStartFailed = false;
      } catch {
        if (!this.rpcStartFailed) {
          this.log.error('Could not start the local Partner settings service. Retrying.');
        }
        this.rpcStartFailed = true;
      }
      if (this.stopping) {
        return;
      }
      const repairing = this.cacheImports.size > 0;
      await this.importCaches();
      const settings = await this.store.load();
      if (this.stopping) {
        return;
      }
      if (this.settings?.revision !== settings.revision) {
        this.runtime.configure(settings);
        this.settings = settings;
        this.schedule();
      } else if (this.retry || repairing) {
        this.schedule();
      }
    } catch {
      this.log.warn('Could not load account settings or preserve cached accessory identities. Retrying.');
    } finally {
      this.checking = false;
    }
  }

  private schedule(): void {
    if (!this.settings || this.stopping || this.cacheImports.size > 0) {
      return;
    }
    this.pending = true;
    if (this.reconcileTask) {
      return;
    }
    this.reconcileTask = this.drain().finally(() => {
      this.reconcileTask = undefined;
      if (this.pending && !this.stopping) {
        this.schedule();
      }
    });
  }

  private async drain(): Promise<void> {
    while (this.pending && !this.stopping && this.settings) {
      this.pending = false;
      this.retry = false;
      try {
        this.estimates.begin();
        try {
          await this.reconcile(this.runtime.snapshot(), this.settings);
        } finally {
          await this.estimates.end();
        }
      } catch {
        this.log.warn('Accessory reconciliation failed. Retrying with the current inventory.');
        this.retry = true;
      }
    }
  }

  private async reconcile(snapshot: PartnerRuntimeSnapshot, settings: PartnerAccountSettings): Promise<void> {
    const [legacy, bindings] = await Promise.all([this.migration.listLegacy(), this.migration.read()]);
    const exactOwners = uniqueMigrationOwners(settings.accounts, snapshot.accounts);
    const activeHap = new Set<string>();
    const activeMatter = new Set<string>();
    for (const account of snapshot.accounts) {
      const configured = settings.accounts.find(a => a.id === account.connectionId);
      if (!configured?.enabled || configured.linkedAccountId !== account.linkedAccountId) {
        continue;
      }
      for (const row of account.devices) {
        if (this.stopping || this.settings !== settings) {
          return;
        }
        const owner: PublishedOwner = { connectionId: configured.id, linkedAccountId: configured.linkedAccountId,
          deviceId: row.device.id, scopeAtPublication: [...account.selectedSpaceIds] };
        // Restored state alone must not reserve an identity or publish a device for the first time.
        if ((account.status !== 'ready' || !account.inventoryComplete || row.capabilityRefreshFailed)
          && !bindings.some(binding => sameIdentity(binding, owner))) {
          continue;
        }
        try {
          await this.publish(owner, row, settings, legacy, bindings, exactOwners, activeHap, activeMatter);
        } catch {
          this.retry = true;
          this.log.warn('Could not update a partner accessory. Retrying its publication.');
        }
      }
    }
    if (this.stopping || this.settings !== settings) {
      return;
    }
    // A partial inventory, revoked key or absent device cannot authorize deletion.
    for (const [uuid, accessory] of this.hapAccessories) {
      if (activeHap.has(uuid)) {
        continue;
      }
      const owner = accessory.context.partner as PublishedOwner | undefined ??
        this.legacyOwner('hap', uuid, accessory.context.scene ? undefined : accessory.context.device?.id, bindings);
      if (owner && this.withdraw(owner, settings, 'hap', snapshot, bindings)) {
        this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
        this.handlers.get(uuid)?.dispose();
        this.handlers.delete(uuid);
        this.hapAccessories.delete(uuid);
      } else {
        this.handlers.get(uuid)?.unavailable();
      }
    }
    // A binding can be committed while the adopted endpoint is already hidden, before its
    // v3 cache ever receives a v4 context. Resolve that owner from the original ID and UUID.
    for (const [uuid, accessory] of this.restoredMatter) {
      if (!this.matterOwners.has(uuid) && !accessory.context?.scene) {
        const owner = this.legacyOwner('matter', uuid, accessory.context?.deviceId ?? accessory.serialNumber, bindings);
        if (owner) {
          this.matterOwners.set(uuid, owner);
        }
      }
    }
    for (const [uuid, owner] of this.matterOwners) {
      if (activeMatter.has(uuid)) {
        continue;
      }
      if (this.withdraw(owner, settings, 'matter', snapshot, bindings)) {
        await this.matter?.remove(uuid);
        this.matterOwners.delete(uuid);
        this.restoredMatter.delete(uuid);
        this.offlineMatter.delete(uuid);
      } else {
        await this.markMatterOffline(uuid);
      }
    }
    for (const uuid of this.restoredMatter.keys()) {
      if (!this.matterOwners.has(uuid)) {
        await this.markMatterOffline(uuid);
      }
    }
  }

  private legacyOwner(protocol: 'hap' | 'matter', uuid: string, id: unknown, bindings: MigrationBinding[]): MigrationBinding | undefined {
    if (typeof id !== 'string' || !id) {
      return;
    }
    const expected = protocol === 'hap' ? this.api.hap.uuid.generate(id) : this.api.matter?.uuid.generate(`hejhome:matter:${id}`);
    return expected === uuid ? bindings.find(binding => binding.legacyId === id) : undefined;
  }

  private withdraw(owner: PublishedOwner, settings: PartnerAccountSettings, protocol: 'hap' | 'matter',
    snapshot: PartnerRuntimeSnapshot, bindings: MigrationBinding[]): boolean {
    const connection = settings.accounts.find(a => a.id === owner.connectionId && a.linkedAccountId === owner.linkedAccountId);
    if (!connection) {
      return settings.revision !== 'initial';
    }
    const migrated = bindings.find(binding => sameIdentity(owner, binding))?.legacyId;
    const inherited = migrated ? this.config.features?.devices?.[migrated]?.visibility : undefined;
    const target = settings.preferences[partnerPreferenceKey(owner.connectionId,owner.deviceId)]?.visibility ??
      (inherited === 'homekit' ? 'hap' : inherited);
    if (target === 'hidden' || (protocol === 'hap' ? target === 'matter' : target === 'hap')) {
      return true;
    }
    // Only an explicit scope change followed by complete discovery of that scope can retire
    // an out-of-scope endpoint. Ordinary disappearance and incomplete startup snapshots stay offline.
    if (!connection.enabled || !connection.spaceIds.length || !owner.scopeAtPublication || equalScopes(connection.spaceIds, owner.scopeAtPublication)) {
      return false;
    }
    const current = snapshot.accounts.find(account => account.connectionId === owner.connectionId && account.linkedAccountId === owner.linkedAccountId);
    return !!current && current.status === 'ready' && current.inventoryComplete && equalScopes(connection.spaceIds, current.selectedSpaceIds) &&
      !current.devices.some(row => row.device.id === owner.deviceId);
  }

  private async publish(owner: PublishedOwner, row: RuntimeDevice, settings: PartnerAccountSettings,
    legacy: LegacyItem[], bindings: MigrationBinding[], exactOwners: ReadonlyMap<string, PartnerIdentity>,
    activeHap: Set<string>, activeMatter: Set<string>): Promise<void> {
    if (!row.descriptors.length) {
      return;
    }
    const identity = resolvePartnerIdentity(owner, legacy, bindings, exactOwners);
    if (identity.kind === 'hold') {
      this.retry = true;
      return;
    }
    const previous = identity.legacyId ? this.config.features?.devices?.[identity.legacyId] : undefined;
    const pref = settings.preferences[partnerPreferenceKey(owner.connectionId,owner.deviceId)];
    const visibility = pref?.visibility ?? (previous?.visibility === 'homekit' ? 'hap' : previous?.visibility) ?? 'both';
    const name = pref?.name ?? previous?.name ?? row.device.name;
    const role = pref?.role ?? previous?.role;
    const hapPrefs: PartnerHapPreferences = { displayName:name, ...(role ? { role } : {}),
      ...(previous?.channelNames ? { channelNames:previous.channelNames } : {}),
      ...(previous?.favoriteChannels ? { favoriteChannels: previous.favoriteChannels } : {}),
      ...(previous?.remoteButtons !== undefined ? { remoteButtons: previous.remoteButtons } : {}),
      ...(identity.legacyId ? { legacyDeviceType: legacy.find(item => item.id === identity.legacyId)?.deviceType ?? '' } : {}),
      adaptiveLighting:this.config.features?.adaptiveLighting === true };
    if (!bindings.some(b => sameIdentity(b, owner))) {
      const decision = { ...owner, legacyId: identity.legacyId };
      if (identity.kind === 'adopt') {
        // Commit against the same settings revision that proved unique ownership.
        const binding = await this.store.withRevision(settings.revision, async latest => {
          const current = uniqueMigrationOwners(latest.accounts, this.runtime.snapshot().accounts).get(owner.deviceId);
          return !this.stopping && current && sameIdentity(current, owner) ? this.migration.bind(decision) : undefined;
        });
        if (!binding) {
          return;
        }
        bindings.push(binding);
      } else {
        bindings.push(await this.migration.bind(decision));
      }
    }
    if (this.stopping || this.settings !== settings) {
      return;
    }
    const reachable = row.available && !row.reported.some(s => s.onlineStatus?.online === false);
    if (visibility !== 'matter' && visibility !== 'hidden' && supportsPartnerHap(row.device, row.descriptors, hapPrefs)) {
      const uuid = this.api.hap.uuid.generate(identity.hap);
      const cached = this.hapAccessories.get(uuid);
      const currentOwner = cached?.context.partner as PartnerIdentity | undefined;
      const ownsCached = currentOwner ? sameIdentity(currentOwner, owner) :
        identity.kind === 'adopt' && !cached?.context.scene && cached?.context.device?.id === identity.legacyId;
      if (cached && !ownsCached) {
        throw new Error('Accessory identity conflict.');
      }
      const accessory = cached ?? new this.api.platformAccessory(name, uuid);
      const handler = this.handlers.get(uuid) ?? new PartnerHapAccessory(this.api.hap, accessory, {
        control: desired => this.write(owner.connectionId,owner.deviceId,desired),
        commandSequence: async bodies => {
          const result = await this.runtime.commandSequence(owner.connectionId, owner.deviceId, bodies, 'hap');
          if (result.outcome === 'unknown') {
            throw new Error('Device command delivery is unknown.');
          }
        },
        command: async body => {
          const result = await this.runtime.command(owner.connectionId, owner.deviceId, body, 'hap');
          if (result.outcome === 'unknown') {
            throw new Error('Device command delivery is unknown.');
          }
        },
      });
      const shape = JSON.stringify([name, row.descriptors, hapPrefs, owner.scopeAtPublication]);
      const changed = !currentOwner || accessory.context.partnerShape !== shape || !this.handlers.has(uuid);
      const reconfigured = handler.update(row.device, row.descriptors, row.reported, reachable, hapPrefs, row.lastKnownReported);
      accessory.context.partner = owner;
      accessory.context.partnerShape = shape;
      accessory.displayName = name;
      if (!cached) {
        try {
          this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
          if (this.api.versionGreaterOrEqual?.('2.5.1-beta.3') && !accessory._associatedHAPAccessory.bridged) {
            throw new Error('Accessory registration declined.');
          }
        } catch (error) {
          handler.dispose();
          try {
            this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
          } catch {
            // A rejected registration can already be absent from the host.
          }
          throw error;
        }
      } else if (changed || reconfigured) {
        this.api.updatePlatformAccessories([accessory]);
      }
      this.hapAccessories.set(uuid, accessory);
      this.handlers.set(uuid, handler);
      activeHap.add(uuid);
    }
    const estimate = await this.estimates.observe(owner.connectionId, owner.linkedAccountId, row,
      pref?.powerSpec === undefined ? previous?.powerSpec : pref.powerSpec ?? undefined,
      settings.accounts.find(a => a.id === owner.connectionId)?.pollIntervalSeconds ?? settings.pollIntervalSeconds).catch(() => {
      this.log.warn('Estimated energy history is unavailable.');
      return undefined;
    });
    const matterDefault = identity.kind === 'adopt' ? this.config.features?.matter === true : this.config.features?.matter !== false;
    const matterEnabled = pref?.visibility === 'matter' || pref?.visibility === 'both' || matterDefault;
    if (this.matter && this.api.matter && matterEnabled && visibility !== 'hap' && visibility !== 'hidden') {
      const uuid = this.api.matter.uuid.generate(identity.matter);
      this.offlineMatter.delete(uuid);
      await this.matter.upsert({ uuid,...owner,name,capabilities:row.descriptors,reported:row.reported,reachable, ...(estimate ? { estimate } : {}),
        ...hapPrefs, ...(row.device.connection ? { connection:row.device.connection } : {}), adoptLegacy:identity.kind === 'adopt' });
      this.matterOwners.set(uuid, owner);
      activeMatter.add(uuid);
    }
  }

  private async write(connectionId: string, deviceId: string, desired: CapabilityCommand[]): Promise<void> {
    const result = await this.runtime.control(connectionId, deviceId, desired, 'hap');
    if (result.outcome === 'unknown' || result.outcome === 'unconfirmed') {
      throw new Error('Device did not confirm the requested state.');
    }
  }

  private async shutdown(): Promise<void> {
    this.stopping = true;
    this.pending = false;
    clearInterval(this.timer);
    await this.launchTask;
    await Promise.allSettled([this.server.stop(), this.runtime.stop(), this.reconcileTask]);
    for (const handler of this.handlers.values()) {
      handler.dispose();
    }
    this.matter?.dispose();
    await this.estimates.flush().catch(() => this.log.warn('Could not save estimated energy.'));
  }
}

/** Cached characteristics must reject both reads and writes until a verified partner device is attached. */
export function markRestoredHapUnavailable(hap: API['hap'], accessory: PlatformAccessory): void {
  const unavailable = () => {
    throw new hap.HapStatusError(hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  };
  for (const service of accessory.services) {
    if (service.UUID === hap.Service.AccessoryInformation.UUID) {
      continue;
    }
    for (const characteristic of service.characteristics) {
      if (characteristic.UUID === hap.Characteristic.Name.UUID || characteristic.UUID === hap.Characteristic.ConfiguredName.UUID) {
        continue;
      }
      if (characteristic.props.perms.includes(hap.Perms.PAIRED_READ)) {
        characteristic.onGet(unavailable);
      }
      if (characteristic.props.perms.includes(hap.Perms.PAIRED_WRITE)) {
        characteristic.onSet(unavailable);
      }
    }
  }
}
