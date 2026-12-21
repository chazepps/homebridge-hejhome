import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { PartnerConnection } from './accounts.js';
import { PartnerApiError, PartnerClient, type DeviceFilter } from './client.js';
import { PartnerDiagnosticJournal } from './diagnostic-journal.js';
import { diagnosticApiCode, diagnosticLimit, formatPartnerDiagnostic, type PartnerDiagnostic } from './diagnostics.js';
import { CAPABILITY_TYPES } from './types.js';
import type { CapabilityCommand, CapabilityDescriptor, CapabilityState, Device, DeviceCommandRequest, DeviceStateResponse, Space } from './types.js';
import { leaves, record, validateCommand, validateControl } from './runtime-validation.js';

export type PartnerRuntimeConnection = PartnerConnection;

export interface RuntimeDevice {
  device: Device;
  descriptors: CapabilityDescriptor[];
  capabilityRefreshFailed?: boolean;
  reported: CapabilityState[];
  lastKnownReported?: CapabilityState[];
  available: boolean;
  spaceIds: string[];
  lastPollAt?: string;
}

export interface RuntimeAccountSnapshot {
  connectionId: string;
  linkedAccountId: string;
  status: 'initializing' | 'ready' | 'error' | 'disabled' | 'stopped';
  inventoryComplete: boolean;
  selectedSpaceIds: string[];
  spaces: Space[];
  devices: RuntimeDevice[];
  lastSuccessAt?: string;
  nextAttemptAt?: string;
  errorStatus?: number;
}

export interface PartnerRuntimeSnapshot { version: 1; accounts: RuntimeAccountSnapshot[] }
export type PartnerControlOrigin = 'hap' | 'matter' | 'ui';
export interface PartnerCommandResult { outcome: 'confirmed' | 'already-matched' | 'accepted' | 'unconfirmed' | 'unknown' }

interface Options {
  onChange?: (snapshot: PartnerRuntimeSnapshot) => void;
  onError?: (error: Error) => void;
  authorize?: (connection: PartnerRuntimeConnection, deviceId: string, origin: PartnerControlOrigin) => Promise<boolean>;
  createClient?: (apiKey: string, options: {signal: AbortSignal; onDiagnostic: (event: PartnerDiagnostic) => void}) => PartnerClient;
}

interface Account {
  config: PartnerRuntimeConnection;
  client: PartnerClient;
  controller: AbortController;
  interval: number;
  view: RuntimeAccountSnapshot;
  timer?: NodeJS.Timeout;
  flight?: Promise<void>;
  forcingCapabilities?: boolean;
  queues: Map<string, Promise<unknown>>;
  orders: Map<string, number>;
  sequence: number;
  inventoryAt: number;
  nextMissingDeviceRefresh?: number;
  capabilities: Map<string, { descriptors: CapabilityDescriptor[]; expiresAt: number }>;
  failures: number;
  blockedUntil: number;
}

const INVENTORY_INTERVAL = 15 * 60_000;
const CAPABILITY_TTL = 60 * 60_000;
const KNOWN_CAPABILITIES = new Set<string>(CAPABILITY_TYPES);
const STATUS_FIELDS = new Set(['instance', 'readStatus', 'reportedAt', 'receivedAt', 'fieldReceivedAt', 'fieldReportedAt']);

function filters(ids: string[]): DeviceFilter[] {
  if (!ids.length) {
    return [{}];
  }
  const groups: DeviceFilter[] = [];
  for (let i = 0; i < ids.length; i += 20) {
    groups.push({ spaceId: ids.slice(i, i + 20) });
  }
  return groups;
}

function stateType(s: CapabilityState): string | undefined {
  const keys = Object.keys(s);
  return keys.find(key => KNOWN_CAPABILITIES.has(key)) ?? keys.find(key => !STATUS_FIELDS.has(key));
}

function valueAt(value: unknown, key: string): unknown {
  for (const field of key.split('.')) {
    value = record(value) ? value[field] : undefined;
  }
  return value;
}

function timestamp(state: CapabilityState, field: string, clock: 'received' | 'reported') {
  const map = clock === 'received' ? state.fieldReceivedAt : state.fieldReportedAt;
  const value = map ? map[field] : clock === 'received' ? state.receivedAt : state.reportedAt;
  return value === undefined ? undefined : Date.parse(value);
}

// Combining fields from two snapshots requires explicit clocks for the fields that kept the original aggregate time.
function retainFieldClocks(result: CapabilityState, currentFields: Record<string, unknown>, field: string, prior: CapabilityState) {
  for (const [map, aggregate] of [['fieldReceivedAt', 'receivedAt'], ['fieldReportedAt', 'reportedAt']] as const) {
    const clock = result[aggregate];
    result[map] ??= Object.fromEntries(leaves(currentFields).flatMap(([f]) => clock ? [[f, clock]] : []));
    const stamp = prior[map] ? prior[map][field] : prior[aggregate];
    if (stamp) {
      result[map][field] = stamp;
    } else {
      delete result[map][field];
    }
  }
}

// A newer HTTP read can contain an older field from the device. Compare values in the same clock domain.
function mergeReport(previous: CapabilityState[], incoming: CapabilityState[]): CapabilityState[] {
  return incoming.map(item => {
    const type = stateType(item);
    const prior = previous.find(p => stateType(p) === type && p.instance === item.instance);
    const value = type && valueAt(item, type);
    if (!prior || !type || !record(value) || item.readStatus) {
      return item;
    }
    const next = structuredClone(item);
    for (const [field] of leaves(value)) {
      const old = valueAt(valueAt(prior, type), field);
      if (old === undefined) {
        continue;
      }
      const received = timestamp(item, field, 'received');
      const oldReceived = timestamp(prior, field, 'received');
      const older = received !== undefined && oldReceived !== undefined ? received < oldReceived
        : (timestamp(item, field, 'reported') ?? Infinity) < (timestamp(prior, field, 'reported') ?? -Infinity);
      if (!older) {
        continue;
      }
      const keys = field.split('.');
      const leaf = keys.pop()!;
      let target = valueAt(next, type);
      for (const k of keys) {
        target = valueAt(target, k);
      }
      if (record(target)) {
        target[leaf] = old;
      }
      retainFieldClocks(next, value, field, prior);
    }
    return next;
  });
}

// Remember observed fields across omissions without publishing omitted values as current.
function rememberReported(history: CapabilityState[], reports: CapabilityState[]): CapabilityState[] {
  const known = new Map(history.map(item => [JSON.stringify([stateType(item), item.instance]), item]));
  for (const item of reports) {
    const type = stateType(item);
    const value = type && valueAt(item, type);
    if (item.readStatus || !type || !record(value) || !Object.keys(value).length) {
      continue;
    }
    const key = JSON.stringify([type, item.instance]);
    const prior = known.get(key);
    const saved = prior && valueAt(prior, type);
    if (!record(saved) || !prior) {
      known.set(key, item);
      continue;
    }
    const result = structuredClone(item);
    for (const [field, old] of leaves(saved)) {
      if (valueAt(value, field) !== undefined) {
        continue;
      }
      let target = valueAt(result, type) as Record<string, unknown>;
      const parts = field.split('.');
      const leaf = parts.pop()!;
      for (const part of parts) {
        if (!record(target[part])) {
          target[part] = {};
        }
        target = target[part] as Record<string, unknown>;
      }
      target[leaf] = old;
      retainFieldClocks(result, value, field, prior);
    }
    known.set(key, result);
  }
  return [...known.values()];
}

// Some switches only timestamp transitions. An unchanged online channel can
// satisfy an idempotent Matter write without proving a new device report.
function matchingPowerTime(states: CapabilityState[], target: CapabilityCommand) {
  const power = states.find(s => s.instance === target.instance && s.onOff && !s.readStatus);
  if (!power || typeof target.onOff?.on !== 'boolean' || power.onOff?.on !== target.onOff.on
    || !states.some(s => !s.readStatus && s.onlineStatus?.online === true)) {
    return undefined;
  }
  for (const clock of ['received', 'reported'] as const) {
    const time = timestamp(power, 'on', clock);
    if (Number.isFinite(time)) {
      // Preserve the source so a received timestamp is never compared with a reported timestamp.
      return `${clock}:${time}`;
    }
  }
  return undefined;
}

// A query returning the previously cached target is not evidence of a new device report.
function matches(desired: CapabilityCommand[], reported: CapabilityState[], baseline: CapabilityState[], sentAt: number) {
  return desired.every(item => {
    const key = Object.keys(item).find(k => k !== 'instance')!;
    const same = (s: CapabilityState) => s.instance === item.instance && stateType(s) === key && !s.readStatus;
    const reading = reported.find(same);
    const old = baseline.find(same);
    const body = valueAt(item, key);
    if (!reading || !record(body)) {
      return false;
    }
    return leaves(body).every(([field, wanted]) => {
      if (valueAt(valueAt(reading, key), field) !== wanted) {
        return false;
      }
      const currentValue = valueAt(reading, key);
      // Aggregate timestamps date the newest field. For bundled reports only per-field times establish freshness.
      const single = record(currentValue) && leaves(currentValue).length === 1;
      const received = reading.fieldReceivedAt?.[field] ?? (single ? reading.receivedAt : undefined);
      if (received && Date.parse(received) < Math.floor(sentAt / 1000) * 1000) {
        return false;
      }
      if (!old) {
        return true;
      }
      for (const clock of ['received', 'reported'] as const) {
        const map = clock === 'received' ? reading.fieldReceivedAt : reading.fieldReportedAt;
        if (!single && !map?.[field]) {
          continue;
        }
        const next = timestamp(reading, field, clock);
        const previous = timestamp(old, field, clock);
        if (next !== undefined && previous !== undefined) {
          return next > previous;
        }
      }
      return valueAt(valueAt(old, key), field) !== wanted;
    });
  });
}

function safeCachedAccount(value: unknown): value is RuntimeAccountSnapshot {
  return record(value) && typeof value.connectionId === 'string' && typeof value.linkedAccountId === 'string'
    && Array.isArray(value.spaces) && Array.isArray(value.devices)
    && value.devices.every(d => record(d) && record(d.device) && typeof d.device.id === 'string' && d.device.linkedAccountId === value.linkedAccountId
      && Array.isArray(d.descriptors) && Array.isArray(d.reported) && Array.isArray(d.spaceIds));
}

function diagnosticDevice(connectionId: string, deviceId: string) {
  return createHash('sha256').update(JSON.stringify([connectionId, deviceId])).digest('hex').slice(0, 16);
}

function reportSummary(states: CapabilityState[]) {
  return states.map(state => ({
    type: stateType(state),
    instance: state.instance,
    readStatus: state.readStatus,
    reportedAt: state.reportedAt,
    receivedAt: state.receivedAt,
    fieldReceivedAt: state.onOff ? timestamp(state, 'on', 'received')
      : state.brightness ? timestamp(state, 'percent', 'received') : undefined,
    brightnessPercent: state.brightness?.percent,
    on: state.onOff?.on,
  }));
}

export class PartnerRuntime {
  private readonly accounts = new Map<string, Account>();
  private readonly snapshotFile: string;
  private readonly restored: Promise<RuntimeAccountSnapshot[]>;
  private readonly journal: PartnerDiagnosticJournal;
  private readonly diagnostics: PartnerDiagnostic[] = [];
  private sequence = 0;
  private save: Promise<void> = Promise.resolve();
  private stopped = false;

  constructor(storagePath: string, private readonly options: Options = {}) {
    this.snapshotFile = path.join(storagePath, 'hejhome', 'v4', 'runtime.json');
    this.journal = new PartnerDiagnosticJournal(path.join(path.dirname(this.snapshotFile), 'diagnostics'), options.onError);
    this.journal.prune();
    this.restored = readFile(this.snapshotFile, 'utf8').then(raw => {
      const cache: unknown = JSON.parse(raw);
      if (!record(cache) || cache.version !== 1 || !Array.isArray(cache.accounts)) {
        return [];
      }
      if (Array.isArray(cache.diagnostics)) {
        const previous = cache.diagnostics.slice(-diagnosticLimit).filter(formatPartnerDiagnostic) as PartnerDiagnostic[];
        this.diagnostics.unshift(...previous);
        this.diagnostics.splice(0, Math.max(0, this.diagnostics.length - diagnosticLimit));
      }
      return cache.accounts.filter(safeCachedAccount);
    }).catch(() => []);
  }

  configure(settings: {accounts: PartnerRuntimeConnection[]; pollIntervalSeconds: number}): void {
    if (this.stopped) {
      return;
    }
    const ids = new Set(settings.accounts.map(a => a.id));
    if (ids.size !== settings.accounts.length) {
      throw new Error('Duplicate Partners connection.');
    }
    for (const connection of settings.accounts) {
      const interval = connection.pollIntervalSeconds ?? settings.pollIntervalSeconds;
      if (!Number.isSafeInteger(interval) || interval < 15 || interval > 3600) {
        throw new Error('Invalid polling interval.');
      }
    }
    for (const [id, account] of this.accounts) {
      if (!ids.has(id)) {
        this.retire(account);
        this.accounts.delete(id);
      }
    }
    settings.accounts.forEach((connection, index) => {
      const interval = (connection.pollIntervalSeconds ?? settings.pollIntervalSeconds) * 1000;
      const existing = this.accounts.get(connection.id);
      if (existing && existing.config.apiKey === connection.apiKey && existing.config.enabled === connection.enabled
        && existing.config.linkedAccountId === connection.linkedAccountId && JSON.stringify(existing.config.spaceIds) === JSON.stringify(connection.spaceIds)) {
        existing.config = structuredClone(connection);
        if (existing.interval !== interval) {
          existing.interval = interval;
          if (!existing.flight) {
            this.schedule(existing, interval);
          }
        }
        return;
      }
      if (existing) {
        this.retire(existing);
      }
      const controller = new AbortController();
      const clientOptions = {
        signal: controller.signal,
        onDiagnostic: (event: PartnerDiagnostic) => {
          this.journal.record({ ...event, event: 'api', startedAt: new Date(Date.parse(event.at) - event.durationMs).toISOString() });
          this.diagnostics.push(event);
          if (this.diagnostics.length > diagnosticLimit) {
            this.diagnostics.shift();
          }
        },
      };
      const client = this.options.createClient?.(connection.apiKey, clientOptions)
        ?? new PartnerClient(connection.apiKey, clientOptions);
      const account: Account = {
        config: structuredClone(connection), client, controller, interval,
        view: { connectionId: connection.id, linkedAccountId: connection.linkedAccountId,
          inventoryComplete: false, selectedSpaceIds: [...connection.spaceIds], spaces: [], devices: [],
          status: connection.enabled ? 'initializing' : 'disabled' },
        orders: new Map(), queues: new Map(), capabilities: new Map(), sequence: 0, inventoryAt: 0, failures: 0, blockedUntil: 0,
      };
      this.accounts.set(connection.id, account);
      if (existing?.config.linkedAccountId === connection.linkedAccountId && JSON.stringify(existing.config.spaceIds) === JSON.stringify(connection.spaceIds)) {
        account.view.devices = existing.view.devices.map(d => ({ ...d, available: false }));
        account.view.spaces = existing.view.spaces;
      }
      if (connection.enabled) {
        this.schedule(account, index * 300);
      }
    });
    this.changed();
  }

  snapshot(): PartnerRuntimeSnapshot {
    return structuredClone({ version: 1 as const, accounts: Array.from(this.accounts.values(), a => a.view) });
  }

  private changed() {
    this.options.onChange?.(this.snapshot());
    this.persistSnapshot();
  }

  private persistSnapshot() {
    const revision = ++this.sequence;
    this.save = this.save.then(async () => {
      await this.restored;
      if (revision !== this.sequence) {
        return;
      }
      const tmp = this.snapshotFile + '.' + randomUUID() + '.tmp';
      try {
        await mkdir(path.dirname(this.snapshotFile), { recursive: true, mode: 0o700 });
        await writeFile(tmp, JSON.stringify({ ...this.snapshot(), diagnostics: this.diagnostics }), { mode: 0o600 });
        if (revision === this.sequence) {
          await rename(tmp, this.snapshotFile);
        }
      } finally {
        await rm(tmp, { force: true });
      }
    }).catch(() => {
      this.options.onError?.(new Error('Unable to persist the Partners runtime snapshot.'));
    });
  }

  private retire(account: Account) {
    clearTimeout(account.timer);
    account.controller.abort();
  }

  private active(account: Account) {
    return !this.stopped && !account.controller.signal.aborted && account.config.enabled;
  }

  private schedule(account: Account, waitMs: number) {
    if (!this.active(account)) {
      return;
    }
    clearTimeout(account.timer);
    const next = Math.max(Date.now() + Math.max(0, waitMs), account.blockedUntil);
    account.view.nextAttemptAt = new Date(next).toISOString();
    const timer = setTimeout(() => {
      // A failure on the command path can start a retry timer while an old poll is still settling.
      // Joining that poll would consume the only timer. Start a new poll once it has actually finished.
      void Promise.resolve(account.flight).then(() => {
        if (this.active(account) && account.timer === timer) {
          return this.refresh(account.config.id);
        }
      }).catch(() => {});
    }, Math.max(0, Math.min(next - Date.now(), 2_147_483_647)));
    account.timer = timer;
    timer.unref();
  }

  private failure(account: Account, error: unknown) {
    if (!this.active(account)) {
      return;
    }
    const status = error instanceof PartnerApiError ? error.status : undefined;
    account.failures++;
    const backoff = Math.min(900_000, 5000 * 2 ** Math.min(8, account.failures - 1));
    if (status === 429) {
      account.blockedUntil = Math.max(account.blockedUntil, Date.now() +
      Math.max(1000, (error as PartnerApiError).retryAfterMs ?? Math.round(backoff * (1 + Math.random() * 0.2))));
    }
    account.view.status = 'error';
    if (status !== undefined) {
      account.view.errorStatus = status;
    } else {
      delete account.view.errorStatus;
    }
    account.view.inventoryComplete = false;
    account.view.devices = account.view.devices.map(device => ({ ...device, available: false }));
    this.schedule(account, Math.max(account.interval, backoff));
    this.changed();
  }

  refresh(connectionId: string, inventory = false): Promise<void> {
    const account = this.accounts.get(connectionId);
    if (!account || !this.active(account)) {
      return Promise.reject(new Error('Partners connection is unavailable.'));
    }
    if (account.flight) {
      // A user-requested inventory cannot be fulfilled by an in-flight state-only read.
      return inventory && !account.forcingCapabilities
        ? account.flight.then(() => this.active(account) ? this.refresh(connectionId, true) : undefined)
        : account.flight;
    }
    if (account.blockedUntil > Date.now()) {
      this.schedule(account, account.blockedUntil - Date.now());
      return Promise.resolve();
    }
    clearTimeout(account.timer);
    const started = Date.now();
    const failureCount = account.failures;
    const discover = inventory || !account.view.inventoryComplete || Date.now() - account.inventoryAt >= INVENTORY_INTERVAL;
    account.forcingCapabilities = inventory;
    account.flight = this.synchronize(account, discover, inventory, failureCount).then(() => {
      if (!this.active(account) || failureCount !== account.failures) {
        return;
      }
      account.failures = 0;
      account.view.status = 'ready';
      delete account.view.errorStatus;
      account.view.lastSuccessAt = new Date().toISOString();
      const elapsed = Math.max(0, Date.now() - started);
      this.schedule(account, account.interval - (elapsed % account.interval));
      this.changed();
    }).catch(error => {
      if (account.failures === failureCount) {
        this.failure(account, error);
      }
    }).then(() => this.save).finally(() => {
      delete account.forcingCapabilities;
      delete account.flight;
    });
    return account.flight;
  }

  private async synchronize(account: Account, discover: boolean, forceCapabilities: boolean, failureCount: number) {
    if (!account.inventoryAt && !account.view.devices.length) {
      const cached = (await this.restored).find(v => v.connectionId === account.config.id
        && v.linkedAccountId === account.config.linkedAccountId
        && JSON.stringify(v.selectedSpaceIds) === JSON.stringify(account.config.spaceIds));
      if (cached && this.active(account)) {
        account.view.devices = cached.devices.map(d => ({ ...d, available: false }));
        this.changed();
      }
    }
    const guard = () => {
      if (!this.active(account) || account.failures !== failureCount || account.blockedUntil > Date.now()) {
        throw new Error('Partners synchronization interrupted.');
      }
    };
    guard();
    const seq = ++account.sequence;
    const inventory = discover ? await this.inventory(account, guard, forceCapabilities) : undefined;
    const rows = new Map<string, DeviceStateResponse>();
    for (const filter of filters(account.config.spaceIds)) {
      guard();
      for (const d of await account.client.listDeviceStates(filter)) {
        rows.set(d.deviceId, d);
      }
    }
    if (!this.active(account) || account.failures !== failureCount) {
      return;
    }
    if (inventory) {
      const current = new Map(account.view.devices.map(d => [d.device.id, d]));
      account.view.spaces = inventory.spaces;
      account.view.devices = inventory.devices.map(d => ({ ...current.get(d.device.id), ...d,
        available: current.get(d.device.id)?.available ?? false, reported: current.get(d.device.id)?.reported ?? [] }));
      account.inventoryAt = Date.now();
      account.view.inventoryComplete = true;
    }
    for (const device of account.view.devices) {
      this.apply(account, device, rows.get(device.device.id), seq);
    }
  }

  private async inventory(account: Account, guard: () => void, forceCapabilities: boolean) {
    const { client, config } = account;
    const linked = await client.listLinkedAccounts();
    if (!linked.some(a => a.id === config.linkedAccountId && a.status === 'AVAILABLE')) {
      throw new Error('Partners linked account is unavailable.');
    }
    guard();
    const spaces = (await client.listSpaces({ linkedAccountId: config.linkedAccountId })).filter(s => s.linkedAccountId === config.linkedAccountId);
    if (!config.spaceIds.every(id => spaces.some(space => space.id === id))) {
      throw new Error('Selected Partners space is unavailable.');
    }
    const discovered = new Map<string, Device>();
    for (const filter of filters(config.spaceIds)) {
      guard();
      for (const d of await client.listDevices(filter)) {
        if (d.linkedAccountId === config.linkedAccountId) {
          discovered.set(d.id, d);
        }
      }
    }
    const membership = new Map<string, Set<string>>();
    // The devices endpoint omits direct room IDs. Ask for membership only on inventory passes.
    const byId = new Map(spaces.map(s => [s.id, s]));
    const selected = new Set(config.spaceIds);
    for (const space of spaces) {
      if (!discovered.size) {
        break;
      }
      const ancestors = new Set<string>();
      for (let id: string | undefined = space.id; id && byId.has(id) && !ancestors.has(id); id = byId.get(id)?.parentId) {
        ancestors.add(id);
      }
      if (selected.size && ![...ancestors].some(id => selected.has(id))) {
        continue;
      }
      guard();
      // A list scoped to a single space already proves every returned device is in that subtree.
      const members = selected.size === 1 && selected.has(space.id) ? discovered.values() : await client.listDevices({ spaceId: space.id });
      for (const device of members) {
        if (device.linkedAccountId !== config.linkedAccountId || !discovered.has(device.id)) {
          continue;
        }
        const ids = membership.get(device.id) ?? new Set<string>();
        for (const id of ancestors) {
          ids.add(id);
        }
        membership.set(device.id, ids);
      }
    }
    const devices = [];
    for (const device of discovered.values()) {
      guard();
      const cached = account.capabilities.get(device.id);
      const base = { device, spaceIds: Array.from(membership.get(device.id) ?? []) };
      if (!forceCapabilities && cached && cached.expiresAt > Date.now()) {
        devices.push({ ...base, descriptors: cached.descriptors, capabilityRefreshFailed: false });
        continue;
      }
      try {
        const descriptors = await client.listDeviceCapabilities(device.id);
        guard();
        account.capabilities.set(device.id, { descriptors, expiresAt: Date.now() + CAPABILITY_TTL });
        devices.push({ ...base, descriptors, capabilityRefreshFailed: false });
      } catch (error) {
        guard();
        if (error instanceof PartnerApiError && [401, 403, 429].includes(error.status)) {
          throw error;
        }
        account.capabilities.delete(device.id);
        const previous = account.view.devices.find(row => row.device.id === device.id);
        devices.push({ ...base, descriptors: cached?.descriptors ?? previous?.descriptors ?? [], capabilityRefreshFailed: true });
      }
    }
    for (const id of account.capabilities.keys()) {
      if (!discovered.has(id)) {
        account.capabilities.delete(id);
      }
    }
    return { spaces, devices };
  }

  private apply(account: Account, device: RuntimeDevice, row: DeviceStateResponse | undefined, seq: number) {
    if ((account.orders.get(device.device.id) ?? -1) > seq) {
      return;
    }
    account.orders.set(device.device.id, seq);
    const previous = device.lastKnownReported ?? device.reported.filter(s => !s.readStatus);
    device.reported = mergeReport(previous, row?.reported ?? []);
    if (row && JSON.stringify(previous.filter(s => s.onOff)) !== JSON.stringify(device.reported.filter(s => s.onOff))) {
      this.journal.record({ event: 'power-report', device: diagnosticDevice(account.config.id, device.device.id),
        sequence: seq, reports: reportSummary(device.reported.filter(s => s.onOff)) });
    }
    const brightness = device.reported.filter(state => state.brightness);
    if (row && brightness.length && JSON.stringify(previous.filter(state => state.brightness)) !== JSON.stringify(brightness)) {
      this.journal.record({ event: 'brightness-report', device: diagnosticDevice(account.config.id, device.device.id),
        sequence: seq, reports: reportSummary(brightness) });
    }
    device.lastKnownReported = rememberReported(previous, device.reported);
    device.available = !device.capabilityRefreshFailed && !!row && !device.reported.some(s => s.onlineStatus?.online === false);
    device.lastPollAt = new Date().toISOString();
  }

  private async authorizedDevice(account: Account, deviceId: string, origin: PartnerControlOrigin): Promise<RuntimeDevice> {
    if (this.options.authorize && !await this.options.authorize(account.config, deviceId, origin)) {
      throw new Error('Partners connection changed.');
    }
    const device = account.view.devices.find(d => d.device.id === deviceId);
    if (!this.active(account) || account.blockedUntil > Date.now() || account.view.status !== 'ready'
      || !account.view.inventoryComplete || !device || device.capabilityRefreshFailed) {
      throw new Error('Partners device is unavailable.');
    }
    return device;
  }

  private refreshMissingDevice(account: Account, deviceId: string, error: unknown) {
    if (!(error instanceof PartnerApiError) || error.status !== 404 || !this.active(account)
      || (account.nextMissingDeviceRefresh ?? 0) > Date.now()) {
      return;
    }
    // A scene may target several channels on a missing device. Bound discovery to one run per account.
    account.nextMissingDeviceRefresh = Date.now() + 30_000;
    const device = diagnosticDevice(account.config.id, deviceId);
    this.journal.record({ event: 'inventory-refresh', device, outcome: 'requested', status: 404 });
    void this.refresh(account.config.id, true).then(() => {
      if (this.active(account)) {
        this.journal.record({ event: 'inventory-refresh', device,
          outcome: account.view.inventoryComplete ? 'completed' : 'incomplete',
          listed: account.view.devices.some(row => row.device.id === deviceId) });
      }
    }).catch(() => this.journal.record({ event: 'inventory-refresh', device, outcome: 'failed' }));
  }

  async withDevice<T>(connectionId: string, deviceId: string, task: (client: PartnerClient, device: RuntimeDevice) => Promise<T>,
    origin: PartnerControlOrigin = 'ui'): Promise<T> {
    const account = this.accounts.get(connectionId);
    if (!account || !this.active(account)) {
      throw new Error('Partners connection is unavailable.');
    }
    const result = (account.queues.get(deviceId) ?? Promise.resolve()).catch(() => {}).then(async () => {
      const device = await this.authorizedDevice(account, deviceId, origin);
      const lastDiagnostic = this.diagnostics.at(-1);
      try {
        const value = await task(account.client, device);
        if (!this.active(account) || this.options.authorize && !await this.options.authorize(account.config, deviceId, origin)) {
          throw new Error('Partners connection changed.');
        }
        return value;
      } catch (error) {
        if (error instanceof PartnerApiError && [401, 403, 429].includes(error.status)) {
          this.failure(account, error);
        }
        if (error instanceof PartnerApiError && error.code === 'DEVICE_NOT_FOUND') {
          this.refreshMissingDevice(account, deviceId, error);
        }
        throw error;
      } finally {
        if (this.diagnostics.at(-1) !== lastDiagnostic) {
          this.persistSnapshot();
          await this.save;
        }
      }
    });
    account.queues.set(deviceId, result);
    try {
      return await result;
    } finally {
      if (account.queues.get(deviceId) === result) {
        account.queues.delete(deviceId);
      }
    }
  }

  async control(connectionId: string, deviceId: string, desired: CapabilityCommand[], origin: PartnerControlOrigin = 'ui'): Promise<PartnerCommandResult> {
    return this.withDevice(connectionId, deviceId, async (client, d) => {
      const account = this.accounts.get(connectionId)!;
      if (!d.available) {
        throw new Error('Partners device state is unavailable.');
      }
      const baseline = d.reported;
      const readable = validateControl(d.device, d.descriptors, desired);
      const trace = randomUUID();
      const device = diagnosticDevice(connectionId, deviceId);
      const log = (event: object) => this.journal.record({ trace, device, ...event });
      const finish = (result: PartnerCommandResult) => {
        log({ event: 'control-result', outcome: result.outcome });
        return result;
      };
      log({ event: 'control-request', origin, desired: desired.map(command => ({
        instance: command.instance, types: Object.keys(command).filter(key => key !== 'instance'), on: command.onOff?.on,
        brightnessPercent: command.brightness?.percent,
      })) });
      try {
        const sentAt = Date.now();
        const result = await this.dispatch(() => client.controlDevice(deviceId, { desired }));
        log({ event: 'control-response', outcome: result.outcome });
        if (result.outcome === 'unknown' || !readable.length) {
          return finish(result);
        }
        const matter = origin === 'matter';
        const powerOnly = matter && desired.length === 1 && readable.length === 1 && !!desired[0]?.onOff;
        const brightnessAndPower = matter && desired.length === 2 && readable.length === 2
          && desired.some(command => command.brightness) && desired.some(command => command.onOff);
        const power = powerOnly || brightnessAndPower ? readable.find(command => command.onOff) : undefined;
        const brightness = brightnessAndPower ? readable.filter(command => command.brightness) : [];
        const initial = power && matchingPowerTime(baseline, power);
        let unchanged = initial !== undefined;
        // Leave time for the device to report after 202. Never resend the POST.
        const waits = powerOnly ? [600, 2100] : brightnessAndPower ? [500, 1100, 1100] : [0, 450, 1100];
        for (const [index, wait] of waits.entries()) {
          if (!this.active(account) || account.blockedUntil > Date.now()) {
            break;
          }
          if (wait) {
            await delay(wait, undefined, { signal: account.controller.signal });
          }
          if (!this.active(account) || account.blockedUntil > Date.now()) {
            break;
          }
          const seq = ++account.sequence;
          let row: DeviceStateResponse;
          try {
            row = await client.getDeviceState(deviceId);
          } catch (error) {
            log({ event: 'control-readback', sequence: seq,
              status: error instanceof PartnerApiError ? error.status : undefined,
              apiCode: error instanceof PartnerApiError ? diagnosticApiCode(error.code) : undefined, outcome: 'error' });
            this.refreshMissingDevice(account, deviceId, error);
            if (error instanceof PartnerApiError && [401, 403, 429].includes(error.status)) {
              this.failure(account, error);
            }
            break;
          }
          const current = account.view.devices.find(device => device.device.id === deviceId);
          if (!current || !this.active(account)) {
            break;
          }
          const ignored = (account.orders.get(deviceId) ?? -1) > seq;
          log({ event: 'control-readback', sequence: seq, ignored,
            reports: reportSummary(row.reported.filter(state => readable.some(command =>
              command.instance === state.instance && Object.hasOwn(command, stateType(state) ?? '')))) });
          this.apply(account, current, row, seq);
          this.changed();
          if (power && unchanged) {
            unchanged = !ignored && current.available && matchingPowerTime(row.reported, power) === initial
              && matchingPowerTime(current.reported, power) === initial;
            if (unchanged && index === waits.length - 1) {
              if (powerOnly) {
                return finish({ outcome: 'already-matched' });
              }
              // A brightness update need not cause a lamp that was already on to report power again.
              if (matches(brightness, current.reported, baseline, sentAt)) {
                return finish({ outcome: 'confirmed' });
              }
            }
          }
          if (current.available && matches(readable, current.reported, baseline, sentAt)) {
            return finish({ outcome: 'confirmed' });
          }
        }
        return finish({ outcome: 'unconfirmed' });
      } catch (error) {
        log({ event: 'control-result', outcome: 'error',
          status: error instanceof PartnerApiError ? error.status : undefined,
          apiCode: error instanceof PartnerApiError ? diagnosticApiCode(error.code) : undefined });
        this.refreshMissingDevice(account, deviceId, error);
        throw error;
      }
    }, origin);
  }

  async command(connectionId: string, deviceId: string, body: DeviceCommandRequest, origin: PartnerControlOrigin = 'ui'): Promise<PartnerCommandResult> {
    return this.withDevice(connectionId, deviceId, async (client, device) => {
      if (!device.available) {
        throw new Error('Partners device state is unavailable.');
      }
      validateCommand(device.descriptors, body);
      return this.dispatch(() => client.sendDeviceCommand(deviceId, body));
    }, origin);
  }

  async commandSequence(connectionId: string, deviceId: string, bodies: DeviceCommandRequest[],
    origin: PartnerControlOrigin = 'ui'): Promise<PartnerCommandResult> {
    if (!Array.isArray(bodies) || !bodies.length || bodies.length > 8) {
      throw new Error('Invalid Partners remote sequence.');
    }
    const account = this.accounts.get(connectionId);
    if (!account) {
      throw new Error('Partners connection is unavailable.');
    }
    const commands = structuredClone(bodies);
    return this.withDevice(connectionId, deviceId, async (client, device) => {
      for (const body of commands) {
        if (body.capability !== 'irKey' || body.command !== 'SEND' || body.instance !== commands[0]?.instance) {
          throw new Error('Invalid Partners remote sequence.');
        }
        validateCommand(device.descriptors, body);
      }
      for (const body of commands) {
        const current = await this.authorizedDevice(account, deviceId, origin);
        if (!current.available) {
          throw new Error('Partners device state is unavailable.');
        }
        validateCommand(current.descriptors, body);
        const result = await this.dispatch(() => client.sendDeviceCommand(deviceId, body));
        if (result.outcome === 'unknown') {
          return result;
        }
      }
      return { outcome: 'accepted' };
    }, origin);
  }

  private async dispatch(action: () => Promise<void>): Promise<PartnerCommandResult> {
    try {
      await action();
      return { outcome: 'accepted' };
    } catch (error) {
      if (error instanceof PartnerApiError && error.status < 500 && error.status !== 408) {
        throw error;
      }
      return { outcome: 'unknown' };
    }
  }

  async stop() {
    if (!this.stopped) {
      this.stopped = true;
      for (const account of this.accounts.values()) {
        this.retire(account);
        if (account.config.enabled) {
          account.view.status = 'stopped';
        }
        delete account.view.nextAttemptAt;
        account.view.inventoryComplete = false;
        account.view.devices = account.view.devices.map(d => ({ ...d, available: false }));
      }
      this.changed();
    }
    await this.save;
    await this.journal.flush();
  }
}
