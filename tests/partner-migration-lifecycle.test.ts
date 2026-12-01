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

async function fixture() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hej-partner-host-migration-'));
  const store = new MigrationStore(dir);
  const callbacks = new Map<string, () => Promise<void> | void>();
  const writes = vi.fn();
  const registered = vi.fn();
  const removed = vi.fn();
  const api = {
    hap, user: { storagePath: () => dir }, on: (event: string, fn: () => unknown) => callbacks.set(event, fn as () => void),
    updatePlatformAccessories: vi.fn(), registerPlatformAccessories: registered, unregisterPlatformAccessories: removed,
    matter: { updateAccessoryState: writes, unregisterPlatformAccessories: vi.fn() },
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
    await fs.rm(dir, { recursive: true, force: true });
  });
  return { platform, store, callbacks, writes, registered, removed, log };
}

describe('host publication during v3 migration', () => {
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
