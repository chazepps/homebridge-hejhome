import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { deviceTypes, MatterStatus } from 'homebridge';
import { Endpoint, Environment, ServerNode } from '@matter/main';
import { MockStorageService, StorageService } from '@matter/general';
import { AggregatorEndpoint } from '@matter/main/endpoints';
import { MatterAccessoryCache } from './node_modules/homebridge/dist/matter/accessoryCache.js';
import { AccessoryManager } from './node_modules/homebridge/dist/matter/server/AccessoryManager.js';
import { StateManager } from './node_modules/homebridge/dist/matter/server/StateManager.js';
import { BehaviorRegistry, RegistryManager } from './node_modules/homebridge/dist/matter/behaviors/index.js';
import { PartnerMatterAdapter } from './node_modules/@homebridge-plugins/homebridge-hejhome/dist/partner/matter.js';

const phase = Number(process.argv[2]);
const dataDirectory = process.argv[3];
assert([0, 1, 2].includes(phase) && dataDirectory, 'Usage: smoke.mjs <0|1|2> <data-directory>');
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const pluginPackage = JSON.parse(await fs.readFile(path.join(currentDir, 'node_modules/@homebridge-plugins/homebridge-hejhome/package.json'), 'utf8'));
const hostPackage = JSON.parse(await fs.readFile(path.join(currentDir, 'node_modules/homebridge/package.json'), 'utf8'));
const stateFile = path.join(dataDirectory, 'identity.json');
const uuid = (value) => createHash('sha256').update(value).digest('hex').slice(0, 32);
const switched = instance => ({ type: 'onOff', access: 'READ_WRITE', writableFields: ['on'], ...(instance ? { instance } : {}) });
const samples = [
  { deviceId: 'plug', capabilities: [switched(), { type: 'energyMeter', access: 'READ' }],
    reported: [{ onOff: { on: false } }, { energyMeter: { powerWatts: 0, voltageVolts: 220, currentAmperes: 0 } }] },
  { deviceId: 'switch', capabilities: [switched('1'), switched('2')],
    reported: [{ instance: '1', onOff: { on: true } }, { instance: '2', onOff: { on: false } }] },
  { deviceId: 'contact', capabilities: [{ type: 'contactSensor', access: 'READ' }], reported: [{ contactSensor: { open: true } }] },
];
const devices = samples.map(sample => ({ ...sample, connectionId: 'connection', linkedAccountId: 'owner', name: sample.deviceId,
  reachable: true, uuid: uuid(JSON.stringify(['partner', sample.deviceId])) }));
const [plug, multi, contact] = devices;
const environment = new Environment(`hej-matrix-${phase}`, Environment.default);
environment.set(StorageService, new MockStorageService(environment));
const node = await ServerNode.create({ id: `matrix-${phase}`, environment });
const aggregator = new Endpoint(AggregatorEndpoint, { id: 'bridge' });
await node.add(aggregator);
const accessories = new Map();
const behaviorRegistry = new BehaviorRegistry(accessories);
const registryManager = new RegistryManager();
const cache = new MatterAccessoryCache(dataDirectory, 'bridge');
await cache.load();
const deps = {
  accessories, behaviorRegistry, registryManager, accessoryCache: cache,
  config: { externalAccessory: false },
  getServerNode: () => node, getAggregator: () => aggregator,
  getIsRunning: () => false, getMonitoringEnabled: () => false, isCommissioned: () => false,
};
const manager = new AccessoryManager();
const stateManager = new StateManager(accessories, new EventEmitter(), () => false);
const errors = [];
const sends = [];
let lastUpdatedDefinition;
const api = {
  deviceTypes, status: MatterStatus, uuid: { generate: uuid },
  registerPlatformAccessories: async (plugin, platform, items) => {
    for (const item of items) {
      await manager.registerAccessory(plugin, platform, item, deps);
    }
  },
  updatePlatformAccessories: async ([definition]) => {
    lastUpdatedDefinition = new WeakRef(definition);
  },
  unregisterPlatformAccessories: async (_plugin, _platform, items) => {
    for (const item of items) {
      await manager.unregisterAccessory(item.UUID, deps);
    }
  },
  updateAccessoryState: (...args) => stateManager.updateAccessoryState(...args),
  getAccessoryState: (...args) => Promise.resolve(stateManager.getAccessoryState(...args)),
};
const adapter = new PartnerMatterAdapter(api, async (connectionId, deviceId, body) => {
  sends.push({ connectionId, deviceId, body });
  return { outcome: 'confirmed' };
}, error => errors.push(String(error)));
const typeByName = new Map();
for (const [key, value] of Object.entries(deviceTypes)) {
  typeByName.set(key, value);
  if (value.name) {
    typeByName.set(value.name, value);
  }
}
const stubHandlers = (clusters) => Object.fromEntries(Object.keys(clusters ?? {}).map((cluster) => [cluster, {}]));

async function assertPriorDefinitionReleased() {
  assert.equal(typeof globalThis.gc, 'function', 'Run the Matter package smoke test with --expose-gc.');
  // A rename makes the adapter pass its current definition to the host without replacing the endpoint.
  await adapter.upsert({ ...plug, name: 'renamed plug' });
  const prior = lastUpdatedDefinition;
  assert.ok(prior, 'The host should receive the renamed definition.');
  await adapter.upsert(plug);
  await adapter.upsert(plug);

  // WeakRef targets stay alive through the turn in which they are created or dereferenced.
  for (let attempt = 0; attempt < 10; attempt++) {
    await nextTurn();
    globalThis.gc();
    if (prior.deref() === undefined) {
      return;
    }
  }
  assert.fail('Replacing a Matter definition retained the previous command handlers.');
}

async function restoreCached() {
  for (const serialized of cache.getAllCached()) {
    const deviceType = typeByName.get(serialized.deviceType?.name);
    assert(deviceType, `Unknown cached device type: ${serialized.deviceType?.name}`);
    const parts = (serialized.parts ?? []).map((part) => ({
      id: part.id, displayName: part.displayName, deviceType: typeByName.get(part.deviceType?.name),
      clusters: part.clusters ?? {}, handlers: stubHandlers(part.clusters),
    }));
    assert(parts.every((part) => part.deviceType), 'Unknown cached part device type');
    const restored = {
      UUID: serialized.uuid, displayName: serialized.displayName, deviceType,
      serialNumber: serialized.serialNumber, manufacturer: serialized.manufacturer, model: serialized.model,
      context: serialized.context ?? {}, clusters: serialized.clusters ?? {}, handlers: stubHandlers(serialized.clusters),
      parts: parts.length ? parts : undefined,
    };
    await manager.registerAccessory(serialized.plugin, serialized.platform, restored, deps);
    accessories.get(restored.UUID)._restoredFromCache = true;
    adapter.restore(restored);
  }
}

try {
  await fs.mkdir(dataDirectory, { recursive: true });
  if (phase === 0) {
    assert.equal(cache.getAllCached().length, 0);
    for (const device of devices) {
      await adapter.upsert(device);
    }
    assert.equal(accessories.size, devices.length);
    const identity = devices.map(d => {
      const accessory = accessories.get(d.uuid);
      assert.ok(accessory.endpoint.lifecycle.isReady);
      return { uuid: accessory.UUID, parts: (accessory.parts ?? []).map(p => p.id) };
    });
    assert.deepEqual(identity[1].parts, ['power1', 'power2']);
    assert.equal(stateManager.getAccessoryState(plug.uuid, 'electricalPowerMeasurement')?.activePower, 0);
    assert.equal(stateManager.getAccessoryState(contact.uuid, 'booleanState')?.stateValue, false);
    await behaviorRegistry.executeHandler(multi.uuid + '-part-power2', 'onOff', 'on', {});
    assert.deepEqual(sends, [{ connectionId: 'connection', deviceId: 'switch', body: { desired: [{ instance: '2', onOff: { on: true } }] } }]);
    await assertPriorDefinitionReleased();
    await fs.writeFile(stateFile, JSON.stringify(identity));
  } else if (phase === 1) {
    await restoreCached();
    assert.equal(accessories.size, devices.length);
    const retained = accessories.get(plug.uuid).endpoint;
    await adapter.unavailable(plug.uuid);
    assert.equal(stateManager.getAccessoryState(plug.uuid, 'bridgedDeviceBasicInformation')?.reachable, false);
    await adapter.remove(multi.uuid);
    assert.equal(accessories.has(multi.uuid), false);
    assert.equal(accessories.get(plug.uuid).endpoint, retained);
    assert.equal(sends.length, 0);
  } else {
    await restoreCached();
    assert.equal(accessories.size, devices.length - 1);
    const identity = JSON.parse(await fs.readFile(stateFile, 'utf8'));
    for (const d of devices) {
      await adapter.upsert(d);
      const accessory = accessories.get(d.uuid);
      assert.ok(accessory.endpoint.lifecycle.isReady);
      const previous = identity.find(row => row.uuid === d.uuid);
      assert.deepEqual((accessory.parts ?? []).map(p => p.id), previous.parts);
    }
    await adapter.upsert({ ...plug, reported: [{ onOff: { on: true } }, { energyMeter: { powerWatts: 27.5 } }] });
    assert.equal(stateManager.getAccessoryState(plug.uuid, 'electricalPowerMeasurement')?.activePower, 27500);
    for (const d of devices) {
      await adapter.remove(d.uuid);
    }
    assert.equal(accessories.size, 0);
    assert.equal(sends.length, 0);
  }
  assert.deepEqual(errors, [], 'Matter adapter reported errors');
  await cache.save(accessories);
  const result = { phase, node: process.version, host: hostPackage.version, plugin: pluginPackage.version,
    nativeRegistered: accessories.size, originalFamilies: devices.length, vendorCommands: sends.length };
  await fs.writeFile(path.join(dataDirectory, `phase-${phase}.json`), JSON.stringify(result, null, 2));
  console.log(`MATRIX_RESULT ${JSON.stringify(result)}`);
} finally {
  adapter.dispose();
  cache.cancelPendingSave();
  await node.close();
}
