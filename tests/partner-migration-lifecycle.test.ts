import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import * as hap from '@homebridge/hap-nodejs';
import type { API, Logging, MatterAccessory, PlatformAccessory } from 'homebridge';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RuntimeAccountSnapshot } from '../src/partner/runtime.js';
import { MigrationStore } from '../src/partner/migration.js';

const cloud = vi.hoisted(() => ({ accounts: [] as RuntimeAccountSnapshot[], notify: () => {} }));
vi.mock('../src/partner/runtime.js', () => ({
  PartnerRuntime: class {
    constructor(_storage: string, options: { onChange: () => void }) {
      cloud.notify = options.onChange;
    }
    snapshot() {
      return { version: 1, accounts: cloud.accounts };
    }
    configure() {
      cloud.notify();
    }
    stop() {
      return Promise.resolve();
    }
  },
}));
vi.mock('../src/partner/ui-rpc.js', () => ({ createPartnerUiRpcServer: () => ({
  start: () => Promise.resolve(), stop: () => Promise.resolve(),
}) }));
import { PartnerPlatform } from '../src/partner/platform.js';

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) {
    await close();
  }
});

async function fixture(existingDir?: string) {
  const dir = existingDir ?? await fs.mkdtemp(path.join(os.tmpdir(), 'hej-partner-host-migration-'));
  const store = new MigrationStore(dir);
  const callbacks = new Map<string, () => Promise<void> | void>();
  const writes = vi.fn();
  const registered = vi.fn();
  const matterRemoved = vi.fn();
  const removed = vi.fn();
  const api = {
    hap, user: { storagePath: () => dir }, on: (event: string, fn: () => unknown) => callbacks.set(event, fn as () => void),
    updatePlatformAccessories: vi.fn(), registerPlatformAccessories: registered, unregisterPlatformAccessories: removed,
    matter: { uuid: hap.uuid, updateAccessoryState: writes, unregisterPlatformAccessories: matterRemoved },
    platformAccessory: class extends hap.Accessory {
      context = {};
    },
  };
  const log = { warn: vi.fn(), error: vi.fn() };
  const platform = new PartnerPlatform(log as unknown as Logging, { platform: 'Hejhome', name: 'Hejhome', features: { matter: false } },
    api as unknown as API);
  const settings = { revision: '1', pollIntervalSeconds: 60, preferences: {}, accounts: [
    { id: 'home', name: 'My account', apiKey: 'test', linkedAccountId: 'linked', enabled: true, spaceIds: [] },
  ] };
  await fs.mkdir(path.join(dir, 'hejhome', 'v4'), { recursive: true });
  await fs.writeFile(path.join(dir, 'hejhome', 'v4', 'accounts.json'), JSON.stringify(settings));
  cloud.accounts = [{ connectionId: 'home', linkedAccountId: 'linked', status: 'ready', inventoryComplete: true, selectedSpaceIds: [],
    spaces: [], devices: [{ device: { id: 'new-id', name: 'Switch', linkedAccountId: 'linked' }, spaceIds: [], available: true,
      descriptors: [{ type: 'onOff', access: 'READ_WRITE', writableFields: ['on'] }], reported: [{ onOff: { on: true } }] }] }];
  cleanup.push(async () => {
    await callbacks.get('shutdown')?.();
    if (!existingDir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
  // didFinishLaunching and onChange are fire-and-forget host callbacks. Join their async work before checking negative outcomes.
  const settle = async () => {
    const tasks = platform as unknown as { launchTask?: Promise<void>; reconcileTask?: Promise<void> };
    await tasks.launchTask;
    await tasks.reconcileTask;
  };
  const launch = async () => {
    callbacks.get('didFinishLaunching')!();
    await settle();
  };
  return { dir, settings, platform, store, callbacks, writes, registered, updated: api.updatePlatformAccessories, removed, matterRemoved, log, settle, launch };
}

function restoreSwitch(platform: PartnerPlatform, id: string, name = 'Switch') {
  const original = new hap.Accessory(name, hap.uuid.generate(id));
  original.addService(hap.Service.Switch, name);
  const cache = hap.Accessory.deserialize(hap.Accessory.serialize(original));
  const restored = Object.assign(cache, { context: { device: { id, deviceType: 'Switch1' } } });
  platform.configureAccessory(restored as unknown as PlatformAccessory);
  return restored;
}

async function addCompetingConnection(test: Awaited<ReturnType<typeof fixture>>, status: 'ready' | 'error') {
  const primary = test.settings.accounts[0]!;
  test.settings.accounts.push({ ...primary, id: 'second', linkedAccountId: 'other' });
  await fs.writeFile(path.join(test.dir, 'hejhome/v4/accounts.json'), JSON.stringify(test.settings));
  const other = structuredClone(cloud.accounts[0]!);
  other.connectionId = 'second';
  other.linkedAccountId = 'other';
  other.status = status;
  other.inventoryComplete = status === 'ready';
  // An incomplete rival inventory with no rows cannot rule out the same device ID.
  if (status === 'error') {
    other.devices = [];
  }
  for (const row of other.devices) {
    row.device.linkedAccountId = 'other';
  }
  cloud.accounts.push(other);
}

describe('host publication during v3 migration', () => {
  it('saves a newly observed outlet meter once and never uses its previous watts as a live reading', async () => {
    const test = await fixture();
    const row = cloud.accounts[0]!.devices[0]!;
    row.descriptors.push({ type: 'energyMeter', access: 'READ' });
    await test.launch();
    const published = test.registered.mock.calls[0]![2][0] as hap.Accessory & Pick<PlatformAccessory, 'context'>;
    const outlet = published.getService(hap.Service.Outlet)!;
    expect(outlet.testCharacteristic(hap.Characteristic.OutletInUse)).toBe(false);
    row.reported.push({ energyMeter: { powerWatts: 5 } });
    cloud.notify();
    await test.settle();
    expect(test.updated).toHaveBeenCalledWith([published]);
    expect(outlet.testCharacteristic(hap.Characteristic.OutletInUse)).toBe(true);
    row.lastKnownReported = row.reported;
    row.reported = [{ onOff: { on: true } }];
    cloud.notify();
    await test.settle();
    expect(test.updated).toHaveBeenCalledTimes(1);
    await test.callbacks.get('shutdown')?.();
    const reboot = await fixture(test.dir);
    cloud.accounts[0]!.devices = [row];
    const copy = Object.assign(hap.Accessory.deserialize(hap.Accessory.serialize(published)), {
      context: structuredClone(published.context),
    });
    reboot.platform.configureAccessory(copy as unknown as PlatformAccessory);
    await reboot.launch();
    const restored = copy.getService(hap.Service.Outlet)!;
    expect(restored.testCharacteristic(hap.Characteristic.OutletInUse)).toBe(true);
    await expect(restored.getCharacteristic(hap.Characteristic.OutletInUse).handleGetRequest()).rejects.toBe(hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
    expect(await restored.getCharacteristic(hap.Characteristic.On).handleGetRequest()).toBe(true);
  });

  it('preserves an unbound cached HAP accessory but rejects old values and writes, then adopts the original UUID explicitly', async () => {
    const test = await fixture();
    const cache = new hap.Accessory('Legacy', hap.uuid.generate('old-id'));
    const service = cache.addService(hap.Service.Switch, 'Old switch');
    const set = vi.fn();
    const on = service.getCharacteristic(hap.Characteristic.On).onGet(() => false).onSet(set);
    const old = Object.assign(cache, { context: { device: { id: 'old-id', deviceType: 'Switch1' } } });
    test.platform.configureAccessory(old as unknown as PlatformAccessory);
    await expect(on.handleGetRequest()).rejects.toBeDefined();
    await expect(on.handleSetRequest(true)).rejects.toBeDefined();
    expect(set).not.toHaveBeenCalled();
    test.callbacks.get('didFinishLaunching')!();
    await vi.waitFor(async () => expect(await test.store.listLegacy()).toHaveLength(1));
    expect(test.registered).not.toHaveBeenCalled();
    expect(test.removed).not.toHaveBeenCalled();
    await test.store.bind({ connectionId: 'home', linkedAccountId: 'linked', deviceId: 'new-id', legacyId: 'old-id' });
    cloud.notify();
    await vi.waitFor(async () => expect(await on.handleGetRequest()).toBe(true));
    expect(cache.getService(hap.Service.Switch)).toBe(service);
    expect(test.registered).not.toHaveBeenCalled();
    expect(test.removed).not.toHaveBeenCalled();
  });

  it('automatically adopts the only exact ID into its real restored HAP UUID, preserving the service across replay and restart', async () => {
    const test = await fixture();
    const cached = restoreSwitch(test.platform, 'new-id', 'Old label');
    const kept = cached.getService(hap.Service.Switch)!;
    await test.launch();
    const expected = { connectionId: 'home', linkedAccountId: 'linked', deviceId: 'new-id', legacyId: 'new-id' };
    expect(await test.store.read()).toEqual([expected]);
    expect(cached.UUID).toBe(hap.uuid.generate('new-id'));
    expect(cached.getService(hap.Service.Switch)).toBe(kept);
    await expect(kept.getCharacteristic(hap.Characteristic.On).handleGetRequest()).resolves.toBe(true);
    cloud.notify();
    await test.settle();
    expect(await test.store.read()).toEqual([expected]);
    expect(test.registered).not.toHaveBeenCalled();
    expect(test.removed).not.toHaveBeenCalled();

    await test.callbacks.get('shutdown')?.();
    const reboot = await fixture(test.dir);
    const copy = Object.assign(hap.Accessory.deserialize(hap.Accessory.serialize(cached)), { context: structuredClone(cached.context) });
    reboot.platform.configureAccessory(copy as unknown as PlatformAccessory);
    await reboot.launch();
    expect(copy.UUID).toBe(cached.UUID);
    expect(await copy.getService(hap.Service.Switch)!.getCharacteristic(hap.Characteristic.On).handleGetRequest()).toBe(true);
    expect(await reboot.store.read()).toEqual([expected]);
    expect(reboot.registered).not.toHaveBeenCalled();
    expect(reboot.removed).not.toHaveBeenCalled();
  });

  it.each(['ready', 'error'] as const)('holds the restored ID when another configured account is ambiguous or incomplete (%s)', async status => {
    const test = await fixture();
    const cached = restoreSwitch(test.platform, 'new-id');
    await addCompetingConnection(test, status);
    await test.launch();
    expect(await test.store.read()).toEqual([]);
    await expect(cached.getService(hap.Service.Switch)!.getCharacteristic(hap.Characteristic.On).handleGetRequest()).rejects.toBeDefined();
    expect(test.registered).not.toHaveBeenCalled();
    expect(test.removed).not.toHaveBeenCalled();
  });

  it('does not adopt from a partial local inventory or from an identical device name with a different ID', async () => {
    const test = await fixture();
    restoreSwitch(test.platform, 'new-id');
    cloud.accounts[0]!.inventoryComplete = false;
    await test.launch();
    expect(await test.store.read()).toEqual([]);
    cloud.accounts[0]!.inventoryComplete = true;
    cloud.accounts[0]!.devices[0]!.device.id = 'different';
    cloud.notify();
    await test.settle();
    expect(await test.store.read()).toEqual([]);
    expect(test.registered).not.toHaveBeenCalled();
    expect(test.removed).not.toHaveBeenCalled();
  });

  it('preserves a prior explicit new-registration decision even when an exact old ID is restored', async () => {
    const test = await fixture();
    const cached = restoreSwitch(test.platform, 'new-id');
    const decision = { connectionId: 'home', linkedAccountId: 'linked', deviceId: 'new-id', legacyId: null };
    await test.store.bind(decision);
    await test.launch();
    expect(await test.store.read()).toEqual([decision]);
    expect(test.registered).toHaveBeenCalledTimes(1);
    const published = test.registered.mock.calls[0]![2][0];
    expect(published.UUID).not.toBe(cached.UUID);
    expect(test.removed).not.toHaveBeenCalled();
  });

  it('keeps an explicit adoption when a different cached device becomes a new exact-ID candidate', async () => {
    const test = await fixture();
    const exact = restoreSwitch(test.platform, 'new-id');
    const chosen = restoreSwitch(test.platform, 'old-id');
    await test.store.recordRestored('hap', chosen);
    const decision = { connectionId: 'home', linkedAccountId: 'linked', deviceId: 'new-id', legacyId: 'old-id' };
    await test.store.bind(decision);
    await test.launch();
    expect(await test.store.read()).toEqual([decision]);
    await expect(chosen.getService(hap.Service.Switch)!.getCharacteristic(hap.Characteristic.On).handleGetRequest()).resolves.toBe(true);
    await expect(exact.getService(hap.Service.Switch)!.getCharacteristic(hap.Characteristic.On).handleGetRequest()).rejects.toBeDefined();
    expect(test.registered).not.toHaveBeenCalled();
    expect(test.removed).not.toHaveBeenCalled();
  });

  it('keeps restored Matter scenes offline and avoids repeating the same report on every refresh', async () => {
    const test = await fixture();
    const legacyScene = { UUID: 'scene-uuid', displayName: 'Night', context: { scene: { familyId: 1, sceneId: 'night', name: 'Night' } } };
    test.platform.configureMatterAccessory(legacyScene as unknown as MatterAccessory);
    test.callbacks.get('didFinishLaunching')!();
    await vi.waitFor(() => expect(test.writes).toHaveBeenCalledWith('scene-uuid', 'bridgedDeviceBasicInformation', { reachable: false }));
    await vi.waitFor(() => expect(test.registered).toHaveBeenCalledTimes(1));
    cloud.notify();
    expect(test.writes).toHaveBeenCalledTimes(1);
  });

  it('withdraws hidden adopted v3 caches even before either protocol has received a v4 context', async () => {
    const test = await fixture();
    const cached = restoreSwitch(test.platform, 'new-id');
    const matter = { UUID: hap.uuid.generate('hejhome:matter:new-id'), displayName: 'Switch', context: { deviceId: 'new-id' } };
    test.platform.configureMatterAccessory(matter as unknown as MatterAccessory);
    await fs.writeFile(path.join(test.dir, 'hejhome/v4/accounts.json'), JSON.stringify({
      ...test.settings, preferences: { '["home","new-id"]': { visibility: 'hidden' } },
    }));
    await test.launch();
    expect(test.removed.mock.calls[0]?.[2]).toEqual([cached]);
    expect(test.matterRemoved.mock.calls[0]?.[2]).toEqual([matter]);
    expect(test.registered).not.toHaveBeenCalled();
  });

  it('withdraws a previously published device only after the newly selected scope has completed discovery', async () => {
    const test = await fixture();
    const account = test.settings.accounts[0]!;
    await fs.writeFile(path.join(test.dir, 'hejhome/v4/accounts.json'), JSON.stringify({
      ...test.settings, accounts: [{ ...account, spaceIds: ['room'] }],
    }));
    const snapshot = cloud.accounts[0]!;
    snapshot.selectedSpaceIds = ['room'];
    snapshot.devices = [];
    snapshot.inventoryComplete = false;
    const cached = new hap.Accessory('Excluded', hap.uuid.generate('cached'));
    const existing = Object.assign(cached, { context: { partner: {
      connectionId: account.id, linkedAccountId: account.linkedAccountId, deviceId: 'old', scopeAtPublication: [],
    } } });
    test.platform.configureAccessory(existing as unknown as PlatformAccessory);
    await test.launch();
    expect(test.removed).not.toHaveBeenCalled();
    snapshot.inventoryComplete = true;
    cloud.notify();
    await test.settle();
    expect(test.removed.mock.calls[0]?.[2]).toEqual([existing]);
  });

  it('reserves a new UUID only after inventory ownership has been verified', async () => {
    const test = await fixture();
    const snapshot = cloud.accounts[0]!;
    snapshot.status = 'error';
    snapshot.inventoryComplete = false;
    test.callbacks.get('didFinishLaunching')!();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await test.store.read()).toEqual([]);
    expect(test.registered).not.toHaveBeenCalled();
    snapshot.status = 'ready';
    snapshot.inventoryComplete = true;
    cloud.notify();
    await vi.waitFor(() => expect(test.registered).toHaveBeenCalledTimes(1));
    expect(await test.store.read()).toEqual([{ connectionId: 'home', linkedAccountId: 'linked', deviceId: 'new-id', legacyId: null }]);
  });
});
