import { EventEmitter } from 'node:events';
import { StateManager } from '../node_modules/homebridge/dist/matter/server/StateManager.js';
import { expect, test, vi } from 'vitest';
import { deviceTypes, MatterStatus, type MatterAPI, type MatterAccessory } from 'homebridge';
import { deviceRequirements } from '../node_modules/homebridge/dist/matter/types.js';
import { Endpoint, Environment, ServerNode } from '@matter/main';
import { AggregatorEndpoint } from '@matter/main/endpoints';
import { MockStorageService, StorageService } from '@matter/general';
import { AccessoryManager, type AccessoryManagerDeps } from '../node_modules/homebridge/dist/matter/server/AccessoryManager.js';
import { BehaviorRegistry, RegistryManager } from '../node_modules/homebridge/dist/matter/behaviors/index.js';
import { createPartnerMatterAccessory, PartnerMatterAdapter, type PartnerMatterDevice } from '../src/partner/matter.js';

const host = { deviceTypes, deviceRequirements, status: MatterStatus } as MatterAPI;
const plug = (): PartnerMatterDevice => ({
  uuid:'matter-unit', connectionId:'acct1', linkedAccountId:'link1', deviceId:'plug', name:'Mini',
  capabilities:[{ type:'onOff', access:'READ_WRITE', writableFields:['on'] }, { type:'energyMeter', access:'READ' }],
  reported:[{ onOff:{ on:false } }, { energyMeter:{ powerWatts:0, currentAmperes:0.003 } }], reachable:true,
});
const build = (device: PartnerMatterDevice, write = vi.fn()) => createPartnerMatterAccessory(host, device, () => device, write);

test('publishes zero and missing electricity measurements independently and keeps reported state on write', async () => {
  const d = plug();
  const write = vi.fn().mockResolvedValue(undefined);
  const accessory = build(d, write)!;
  expect(accessory.context.partner).toEqual({ connectionId:'acct1', linkedAccountId:'link1', deviceId:'plug' });
  expect(accessory.clusters?.electricalPowerMeasurement).toEqual({ activePower:0, voltage:null, activeCurrent:3 });
  expect(accessory.clusters?.electricalEnergyMeasurement).toBeUndefined();
  await accessory.handlers!.onOff!.toggle!({});
  expect(write).not.toHaveBeenCalled();
  await accessory.handlers!.onOff!.on!({});
  expect(write).toHaveBeenCalledWith([{ onOff:{ on:true } }]);
  expect(accessory.clusters?.onOff?.onOff).toBe(false);
  d.reported = [{ onOff:{}, readStatus:'UNAVAILABLE' }];
  await expect(accessory.handlers!.onOff!.toggle!({})).rejects.toThrow();
});

test('local power estimates are identified as unmeasured and do not override real meters', () => {
  const d = plug();
  d.estimate = { activePower: 1200, cumulativeEnergyImported: 500 };
  expect(build(d)?.clusters?.electricalEnergyMeasurement).toBeUndefined();
  d.capabilities = d.capabilities.filter(c => c.type !== 'energyMeter');
  const clusters = build(d)?.clusters;
  expect(clusters?.electricalPowerMeasurement).toMatchObject({ activePower: 1200, accuracy: [{ measured: false }] });
  expect(clusters?.electricalEnergyMeasurement).toMatchObject({ cumulativeEnergyImported: { energy: 500 }, accuracy: { measured: false } });
});

test('channel meters report only to their own port', () => {
  const d = plug();
  d.capabilities = ['1','2'].flatMap(instance => [
    { type:'onOff', access:'READ_WRITE', writableFields:['on'], instance }, { type:'energyMeter', access:'READ', instance },
  ]);
  d.reported = [{ instance:'1', energyMeter:{ powerWatts:1 } }, { instance:'2', energyMeter:{ powerWatts:2 } }];
  const a = build(d)!;
  expect(a.clusters?.electricalPowerMeasurement).toBeUndefined();
  expect(a.parts?.map(part => part.clusters.electricalPowerMeasurement?.activePower)).toEqual([1000,2000]);
});

test('stable channels retain original instance and core endpoint identifiers', async () => {
  const d = plug();
  d.capabilities = ['2', '1', 'Aux/E'].map(instance => ({ instance, type:'onOff', access:'READ_WRITE', writableFields:['on'] }));
  d.reported = d.capabilities.map(c=>({ instance:c.instance!, onOff:{ on:false } }));
  const write = vi.fn();
  const accessory = build(d, write)!;
  expect(accessory.parts?.map(p=>p.id)).toEqual([expect.stringMatching(/^onOff-[0-9a-f]+$/),'power1','power2']);
  await accessory.parts![0]!.handlers!.onOff!.on!({});
  expect(write).toHaveBeenCalledWith([{ instance:'Aux/E', onOff:{ on:true } }]);
});

test('old Matter cache requires a binding and unconfirmed controls fail without local actuation', async () => {
  const registered: MatterAccessory[] = [];
  const api = { ...host, registerPlatformAccessories:vi.fn(async (_plugin, _platform, rows) => registered.push(...rows)),
    unregisterPlatformAccessories:vi.fn(), updatePlatformAccessories:vi.fn(), updateAccessoryState:vi.fn() } as unknown as MatterAPI;
  const send = vi.fn().mockResolvedValue({ outcome:'unconfirmed' });
  const adapter = new PartnerMatterAdapter(api, send);
  const d = plug();
  adapter.restore({ ...build(d)!, context:{ deviceId:'v3-id' } });
  await expect(adapter.upsert(d)).rejects.toThrow('identity');
  await adapter.upsert({ ...d,adoptLegacy:true });
  await expect(registered[0]!.handlers!.onOff!.on!({})).rejects.toThrow('confirmed');
  send.mockResolvedValueOnce({ outcome:'already-matched' });
  await expect(registered[0]!.handlers!.onOff!.off!({})).resolves.toBeUndefined();
  await adapter.unavailable(d.uuid);
  await expect(registered[0]!.handlers!.onOff!.on!({})).rejects.toThrow('unavailable');
  expect(send).toHaveBeenCalledTimes(2);
  await expect(adapter.upsert({ ...d, connectionId:'other' })).rejects.toThrow('identity');
  await adapter.remove(d.uuid);
  expect(api.unregisterPlatformAccessories).toHaveBeenCalledTimes(1);
  await adapter.upsert(d);
  await expect(registered[0]!.handlers!.onOff!.on!({})).rejects.toThrow('unavailable');
  expect(send).toHaveBeenCalledTimes(2);
  adapter.dispose();
});

test('does not emit the first reachability update until a fire-and-forget host has installed the endpoint', async () => {
  let polls = 0;
  const api = { ...host, registerPlatformAccessories:vi.fn(), updateAccessoryState:vi.fn(),
    getAccessoryState:vi.fn(async () => ++polls < 2 ? undefined : { reachable:true }) } as unknown as MatterAPI;
  const adapter = new PartnerMatterAdapter(api, vi.fn());
  await adapter.upsert(plug());
  expect(polls).toBe(2);
  expect(api.updateAccessoryState).toHaveBeenCalledWith('matter-unit','bridgedDeviceBasicInformation',{ reachable:true },undefined);
  adapter.dispose();
});

test('publishes actionable SEND keys as momentary parts, never dispatching on release', async () => {
  const d: PartnerMatterDevice = { ...plug(), connection:'IR', capabilities:[
    { type:'irKey', access:'WRITE', commands:['SEND'], values:['power', 'volume_up'] },
  ], reported:[] };
  const rows: MatterAccessory[] = [];
  const api = { ...host, registerPlatformAccessories:vi.fn(async (_p, _n, list) => rows.push(...list)), updateAccessoryState:vi.fn() } as unknown as MatterAPI;
  const send = vi.fn().mockResolvedValue({ outcome:'accepted' });
  const adapter = new PartnerMatterAdapter(api, vi.fn(), vi.fn(), send);
  await adapter.upsert(d);
  const volume = rows[0]?.parts?.find(part => part.displayName === 'volume_up');
  expect(volume?.clusters.onOff).toEqual({ onOff:false });
  await volume?.handlers?.onOff?.toggle?.({});
  expect(send).not.toHaveBeenCalled();
  await volume?.handlers?.onOff?.on?.({});
  await volume?.handlers?.onOff?.off?.({});
  expect(send).toHaveBeenCalledExactlyOnceWith(d.connectionId, d.deviceId, [{ capability:'irKey', command:'SEND', arguments:{ key:'volume_up' } }]);
  await adapter.unavailable(d.uuid);
  await expect(volume?.handlers?.onOff?.on?.({})).rejects.toThrow();
  adapter.dispose();
});

test('a retained Matter favorite handler uses the newly verified digit sequence and scope', async () => {
  const d: PartnerMatterDevice = { ...plug(), legacyDeviceType:'IrTv', scopeAtPublication:['home'],
    connection:'IR', capabilities:[{ type:'irKey', access:'WRITE', commands:['SEND'], values:['1','2','3'] }],
    favoriteChannels:[{ id:'news', name:'News', channel:12 }], reported:[] };
  const installed: MatterAccessory[] = [];
  const api = { ...host, registerPlatformAccessories:vi.fn(async (_p,_n,list)=>installed.push(...list)),
    updatePlatformAccessories:vi.fn(),updateAccessoryState:vi.fn() } as unknown as MatterAPI;
  const send = vi.fn().mockResolvedValue({ outcome:'accepted' });
  const adapter = new PartnerMatterAdapter(api, vi.fn(), vi.fn(), send);
  await adapter.upsert(d);
  const key = installed[0]!.parts![0]!.handlers!.onOff!.on!;
  await adapter.upsert({ ...d,scopeAtPublication:['room1'],favoriteChannels:[{ id:'news',name:'News',channel:23 }] });
  await key({});
  expect(api.registerPlatformAccessories).toHaveBeenCalledTimes(1);
  expect(api.updatePlatformAccessories).toHaveBeenCalledWith([
    expect.objectContaining({ context:{ partner:expect.objectContaining({ scopeAtPublication:['room1'] }) } }),
  ]);
  expect(send).toHaveBeenCalledWith(d.connectionId,d.deviceId,['2','3'].map(k=>({ capability:'irKey',command:'SEND',arguments:{ key:k } })));
  adapter.dispose();
});

test('Homebridge can publish externally reported HVAC changes without echoing control to the device', async () => {
  const env = new Environment('partner-matter-readback',Environment.default);
  env.set(StorageService, new MockStorageService(env));
  const node = await ServerNode.create({ id:'partner-matter-readback',environment:env });
  const aggregator = new Endpoint(AggregatorEndpoint,{ id:'bridge' });
  await node.add(aggregator);
  const accessories: AccessoryManagerDeps['accessories'] = new Map();
  const deps:AccessoryManagerDeps = { accessories,config:{ externalAccessory:false } as AccessoryManagerDeps['config'],
    behaviorRegistry:new BehaviorRegistry(accessories),registryManager:new RegistryManager(),accessoryCache:null,
    getServerNode:()=>node,getAggregator:()=>aggregator,getIsRunning:()=>false,getMonitoringEnabled:()=>false,isCommissioned:()=>false };
  const manager = new AccessoryManager();
  const states = new StateManager(accessories,new EventEmitter(),()=>false);
  const api = { ...host,registerPlatformAccessories:async(p:string,n:string,list:MatterAccessory[])=>{
    for(const item of list){
      await manager.registerAccessory(p,n,item,deps);
    }
  },updateAccessoryState:states.updateAccessoryState.bind(states) } as MatterAPI;
  const control = vi.fn().mockResolvedValue({ outcome:'confirmed' });
  const adapter = new PartnerMatterAdapter(api,control);
  try {
    const fan:PartnerMatterDevice = { ...plug(),capabilities:[{ type:'onOff',access:'READ_WRITE', writableFields:['on'] },
      { type:'fanSpeed',access:'READ_WRITE',writableFields:['numeric'],fieldRanges:{ numeric:{ min:1,max:4 } } }],
    reported:[{ onOff:{ on:true } },{ fanSpeed:{ numeric:1 } }] };
    await adapter.upsert(fan);
    await adapter.upsert({ ...fan,reported:[{ onOff:{ on:true } },{ fanSpeed:{ numeric:2 } }] });
    const thermostat:PartnerMatterDevice = { ...plug(),uuid:'climate',capabilities:[{ type:'temperatureSensor',access:'READ' },
      { type:'targetTemperature',access:'READ_WRITE',writableFields:['celsius'],range:{ min:16,max:30 } },
      { type:'mode',access:'READ_WRITE',writableFields:['current'],values:['off','heat','cool'] }],
    reported:[{ temperatureSensor:{ celsius:21 } },{ targetTemperature:{ celsius:21 } },{ mode:{ current:'cool' } }] };
    await adapter.upsert(thermostat);
    await adapter.upsert({ ...thermostat,reported:[{ temperatureSensor:{ celsius:21 } },{ targetTemperature:{ celsius:22 } },{ mode:{ current:'heat' } }] });
    expect(control).not.toHaveBeenCalled();
  } finally {
    adapter.dispose();
    await node.close();
  }
});

test('lock reads its reported state and refuses all remote actuation', async () => {
  const d = { ...plug(), capabilities:[{ type:'lock',access:'READ' }], reported:[{ lock:{ state:'LOCKED' } }] };
  const a = build(d)!;
  expect(a.clusters?.doorLock).toMatchObject({ lockState:1, actuatorEnabled:false });
  await expect(a.handlers!.doorLock!.unlockDoor!({})).rejects.toThrow();
});

test('actual Homebridge creates the metered plug, multi-channel, combined sensor and colour-light endpoints', async () => {
  const env = new Environment('partner-matter-conformance', Environment.default);
  env.set(StorageService, new MockStorageService(env));
  const node = await ServerNode.create({ id:'partner-matter-conformance', environment:env });
  const aggregator = new Endpoint(AggregatorEndpoint,{ id:'bridge' });
  await node.add(aggregator);
  try {
    const accessories: AccessoryManagerDeps['accessories'] = new Map();
    const deps:AccessoryManagerDeps = { accessories, config:{ externalAccessory:false } as AccessoryManagerDeps['config'],
      behaviorRegistry:new BehaviorRegistry(accessories),registryManager:new RegistryManager(),accessoryCache:null,
      getServerNode:()=>node,getAggregator:()=>aggregator,getIsRunning:()=>false,getMonitoringEnabled:()=>false,isCommissioned:()=>false };
    const testDevices = [
      plug(),
      { ...plug(),uuid:'readonly-lock',capabilities:[{ type:'lock',access:'READ' }],reported:[{ lock:{ state:'LOCKED' } }] },
      { ...plug(),uuid:'fan',capabilities:[{ type:'onOff',access:'READ_WRITE',writableFields:['on'] },
        { type:'fanSpeed',access:'READ_WRITE',writableFields:['numeric'],range:{ min:1,max:4 } }],
      reported:[{ onOff:{ on:true } },{ fanSpeed:{ numeric:2 } }] },
      { ...plug(),uuid:'thermostat',capabilities:[{ type:'temperatureSensor',access:'READ' },
        { type:'targetTemperature',access:'READ_WRITE',writableFields:['celsius'],range:{ min:16,max:30 } },
        { type:'mode',access:'READ_WRITE',writableFields:['current'],values:['off','heat','cool','auto'] }],
      reported:[{ temperatureSensor:{ celsius:22 } },{ targetTemperature:{ celsius:20 } },{ mode:{ current:'heat' } }] },
      { ...plug(), uuid:'multi',capabilities:['1','2'].map(instance=>({ instance,type:'onOff',access:'READ_WRITE', writableFields:['on'] })),
        reported:[{ instance:'1',onOff:{ on:true } },{ instance:'2',onOff:{ on:false } }] },
      { ...plug(), uuid:'color',capabilities:[
        { type:'onOff',access:'READ_WRITE',writableFields:['on'] },{ type:'brightness',access:'READ_WRITE',writableFields:['percent'] },
        { type:'colorSetting',access:'READ_WRITE',writableFields:['hsv'] },
        { type:'colorTemperature',access:'READ_WRITE',writableFields:['kelvin'],range:{ min:2000,max:6500 } }],
      reported:[{ onOff:{ on:true } },{ brightness:{ percent:75 } },{ colorSetting:{ hsv:{ hue:120,saturation:90,value:75 } } },
        { colorTemperature:{ kelvin:3000 } }] },
      { ...plug(), uuid:'sensors',capabilities:['humiditySensor','temperatureSensor','carbonMonoxideSensor','airQualitySensor',
        'smokeSensor','motionSensor','contactSensor','leakSensor','illuminanceSensor'].map(type=>({ type,access:'READ' })),
      reported:[{ humiditySensor:{ percent:45 } },{ temperatureSensor:{ celsius:12.1 } },{ carbonMonoxideSensor:{ detected:false } },
        { airQualitySensor:{ coPpm:0 } },{ smokeSensor:{ detected:false } },{ motionSensor:{ detected:false } },{ contactSensor:{ open:false } },
        { leakSensor:{ detected:false } },{ illuminanceSensor:{ lux:2 } }] },
    ];
    const manager = new AccessoryManager();
    for (const device of testDevices) {
      const a = build(device)!;
      await manager.registerAccessory('homebridge-hejhome','Hejhome',a,deps);
      const registered = accessories.get(a.UUID)!;
      expect(registered.endpoint?.lifecycle.isReady).toBe(true);
      expect(registered.endpoint?.parts.size).toBe(a.parts?.length ?? 0);
    }
  } finally {
    await node.close();
  }
}, 25000);
