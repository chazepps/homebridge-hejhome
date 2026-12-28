import * as hap from '@homebridge/hap-nodejs';
import type { PlatformAccessory, API } from 'homebridge';
import { describe, expect, it, vi } from 'vitest';
import { PartnerHapAccessory, supportsPartnerHap } from '../src/partner/hap.js';
import type { CapabilityDescriptor, Device } from '../src/partner/types.js';

const device: Device = { id: 'test', name: 'Fixture', linkedAccountId: 'acct' };
const on: CapabilityDescriptor = { type: 'onOff', access: 'READ_WRITE', writableFields: ['on'] };
function host() {
  const accessory = new hap.Accessory('Fixture', hap.uuid.generate('test'));
  const wrapper = Object.assign(accessory, { context: {} }) as unknown as PlatformAccessory;
  const io = { control: vi.fn(async () => {}), command: vi.fn(async () => {}), commandSequence: vi.fn(async () => {}) };
  const adapter = new PartnerHapAccessory(hap as API['hap'], wrapper, io);
  return { accessory, adapter, io };
}
describe('Partner HAP capability bridge', () => {
  it('retains cached channel identities and writes the exact instance', async () => {
    const { accessory, adapter, io } = host();
    const original = accessory.addService(hap.Service.Switch, 'Old port', 'power2');
    const caps = [
      { ...on, instance: '2' },
      { ...on, instance: 'abc/9' },
    ];
    adapter.update(
      device,
      caps,
      [
        { instance: '2', onOff: { on: false } },
        { instance: 'abc/9', onOff: { on: true } },
      ],
      true,
    );
    expect(accessory.getServiceById(hap.Service.Switch, 'power2')).toBe(original);
    const power = original.getCharacteristic(hap.Characteristic.On);
    expect(await power.handleGetRequest()).toBe(false);
    await power.handleSetRequest(true);
    expect(io.control).toHaveBeenCalledWith([{ instance: '2', onOff: { on: true } }]);
    expect(await power.handleGetRequest()).toBe(false);
    adapter.update(device, caps, [{ instance: '2', readStatus: 'UNAVAILABLE', onOff: {} }], true);
    await expect(power.handleGetRequest()).rejects.toBeDefined();
    adapter.unavailable();
    await expect(power.handleSetRequest(true)).rejects.toBeDefined();
    expect(io.control).toHaveBeenCalledTimes(1);
  });

  it('keeps each strip outlet usable without treating a shared meter as a port load', async () => {
    const { accessory, adapter, io } = host();
    const old = accessory.addService(hap.Service.Outlet, 'Old port', 'power2');
    // A restored v3 outlet can already have this characteristic without a v4 layout.
    old.getCharacteristic(hap.Characteristic.OutletInUse).updateValue(false);
    const ports = ['1', '2', '3', '4'];
    adapter.update(
      device,
      [...ports.map(instance => ({ ...on, instance })), { type: 'energyMeter', access: 'READ' }],
      [...ports.map(instance => ({ instance, onOff: { on: instance !== '4' } })), { energyMeter: { powerWatts: 12 } }],
      true,
      { role: 'outlet' },
    );
    const outlets = ports.map(port => accessory.getServiceById(hap.Service.Outlet, 'power' + port)!);
    expect(outlets[1]).toBe(old);
    expect(outlets.map(s => s.testCharacteristic(hap.Characteristic.OutletInUse))).toEqual([false, false, false, false]);
    const powers = outlets.map(s => s.getCharacteristic(hap.Characteristic.On));
    expect(await Promise.all(powers.map(p => p.handleGetRequest()))).toEqual([true, true, true, false]);
    await powers[1]!.handleSetRequest(false);
    expect(io.control).toHaveBeenCalledWith([{ instance: '2', onOff: { on: false } }]);
    adapter.unavailable();
    await expect(powers[1]!.handleGetRequest()).rejects.toBe(hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
    await expect(powers[1]!.handleSetRequest(true)).rejects.toBe(hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  });

  it('adds load indication only when that port first reports watts, even with unchanged capabilities', async () => {
    const { accessory, adapter } = host();
    const caps = ['1', '2'].flatMap(instance => [
      { ...on, instance }, { type: 'energyMeter', access: 'READ', instance },
    ]);
    const report = [
      { instance: '1', onOff: { on: true } }, { instance: '2', onOff: { on: true } },
      { instance: '1', energyMeter: { powerWatts: 2 } },
    ];
    adapter.update(device, caps, [...report, { instance: '2', energyMeter: { voltageVolts: 220 } }], true);
    const first = accessory.getServiceById(hap.Service.Outlet, 'power1')!;
    const second = accessory.getServiceById(hap.Service.Outlet, 'power2')!;
    expect(await first.getCharacteristic(hap.Characteristic.OutletInUse).handleGetRequest()).toBe(true);
    expect(second.testCharacteristic(hap.Characteristic.OutletInUse)).toBe(false);
    adapter.update(device, caps, [...report, { instance: '2', readStatus: 'UNAVAILABLE', energyMeter: { powerWatts: 5 } }], true);
    expect(second.testCharacteristic(hap.Characteristic.OutletInUse)).toBe(false);
    adapter.update(device, caps, [...report, { instance: '2', energyMeter: { powerWatts: 0 } }], true);
    expect(accessory.getServiceById(hap.Service.Outlet, 'power2')).toBe(second);
    expect(second.testCharacteristic(hap.Characteristic.OutletInUse)).toBe(true);
    expect(await second.getCharacteristic(hap.Characteristic.OutletInUse).handleGetRequest()).toBe(false);
  });

  it('distinguishes confirmed zero from unreported energy and offline cache', async () => {
    const { accessory, adapter } = host();
    const caps = [on, { type: 'energyMeter', access: 'READ' }];
    adapter.update(device, caps, [{ onOff: { on: true } }, { energyMeter: { powerWatts: 0 } }], true);
    const outlet = accessory.getService(hap.Service.Outlet)!;
    const load = outlet.getCharacteristic(hap.Characteristic.OutletInUse);
    expect(await load.handleGetRequest()).toBe(false);
    adapter.update(device, caps, [{ onOff: { on: true } }, { energyMeter: { voltageVolts: 220 } }], true);
    await expect(load.handleGetRequest()).rejects.toBeDefined();
    adapter.update(
      device,
      caps,
      [{ onlineStatus: { online: false } }, { onOff: { on: false } }, { energyMeter: { powerWatts: 2 } }],
      true,
    );
    await expect(outlet.getCharacteristic(hap.Characteristic.On).handleGetRequest()).rejects.toBeDefined();
  });

  it('keeps read-only lock target nonwritable and sensor zero valid', async () => {
    const { accessory, adapter, io } = host();
    adapter.update(
      device,
      [
        { type: 'lock', access: 'READ' },
        { type: 'temperatureSensor', access: 'READ' },
      ],
      [{ lock: { state: 'LOCKED' } }, { temperatureSensor: { celsius: 0 } }],
      true,
    );
    const lock = accessory.getService(hap.Service.LockMechanism)!;
    expect(await lock.getCharacteristic(hap.Characteristic.LockCurrentState).handleGetRequest()).toBe(1);
    expect(lock.getCharacteristic(hap.Characteristic.LockTargetState).props.perms).not.toContain('pw');
    expect(
      await accessory
        .getService(hap.Service.TemperatureSensor)!
        .getCharacteristic(hap.Characteristic.CurrentTemperature)
        .handleGetRequest(),
    ).toBe(0);
    expect(io.control).not.toHaveBeenCalled();
  });

  it('uses advertised brightness, HSV fields and Kelvin range', async () => {
    const { accessory, adapter, io } = host();
    adapter.update(
      device,
      [
        on,
        { type: 'brightness', access: 'READ_WRITE', writableFields: ['percent'] },
        { type: 'colorSetting', access: 'READ_WRITE', writableFields: ['hsv.hue'] },
        { type: 'colorTemperature', access: 'READ_WRITE', writableFields: ['kelvin'], range: { min: 2000, max: 6500, step: 10 } },
      ],
      [
        { onOff: { on: true } },
        { brightness: { percent: 0 } },
        { colorTemperature: { kelvin: 4000 } },
        { colorSetting: { hsv: { hue: 25, saturation: 80 } } },
      ],
      true,
    );
    const light = accessory.getService(hap.Service.Lightbulb)!;
    expect(await light.getCharacteristic(hap.Characteristic.ColorTemperature).handleGetRequest()).toBe(250);
    await light.getCharacteristic(hap.Characteristic.ColorTemperature).handleSetRequest(200);
    expect(io.control).toHaveBeenLastCalledWith([{ colorTemperature: { kelvin: 5000 } }]);
    expect(light.getCharacteristic(hap.Characteristic.Saturation).props.perms).not.toContain('pw');
    await light.getCharacteristic(hap.Characteristic.Hue).handleSetRequest(32);
    expect(io.control).toHaveBeenLastCalledWith([{ colorSetting: { hsv: { hue: 32 } } }]);
  });

  it('creates IR momentary keys only with SEND and never invents a reported thermostat', async () => {
    const { accessory, adapter, io } = host();
    const remote = { ...device, connection: 'IR' };
    const caps = [
      { type: 'targetTemperature', access: 'WRITE', writableFields: ['celsius'] },
      { type: 'irKey', access: 'WRITE', values: ['power'] },
    ];
    expect(supportsPartnerHap(remote, caps)).toBe(false);
    adapter.update(
      remote,
      [...caps, { type: 'irKey', access: 'WRITE', commands: ['SEND'], values: ['mute'], instance: 'remote' }],
      [],
      true,
    );
    expect(accessory.getService(hap.Service.Thermostat)).toBeUndefined();
    const key = accessory.getService(hap.Service.Switch)!.getCharacteristic(hap.Characteristic.On);
    await key.handleSetRequest(true);
    expect(io.command).toHaveBeenCalledWith({ capability: 'irKey', instance: 'remote', command: 'SEND', arguments: { key: 'mute' } });
    expect(await key.handleGetRequest()).toBe(false);
    adapter.dispose();
  });

  it('exposes a thermostat only when actual and target states are mapped', async () => {
    const { accessory, adapter, io } = host();
    const caps = [
      { type: 'temperatureSensor', access: 'READ' },
      { type: 'mode', access: 'READ_WRITE', writableFields: ['current'], values: ['Cool', 'HEAT'] },
      { type: 'targetTemperature', access: 'READ_WRITE', writableFields: ['celsius'], range: { min: 16, max: 30, step: 1 } },
      { type: 'thermostatRunningState', access: 'READ' },
    ];
    adapter.update(
      device,
      caps,
      [
        { temperatureSensor: { celsius: 28 } },
        { mode: { current: 'Cool' } },
        { targetTemperature: { celsius: 23 } },
        { thermostatRunningState: { state: 'IDLE' } },
      ],
      true,
    );
    const thermostat = accessory.getService(hap.Service.Thermostat)!;
    expect(await thermostat.getCharacteristic(hap.Characteristic.CurrentHeatingCoolingState).handleGetRequest()).toBe(0);
    const mode = thermostat.getCharacteristic(hap.Characteristic.TargetHeatingCoolingState);
    expect(await mode.handleGetRequest()).toBe(2);
    await mode.handleSetRequest(1);
    expect(io.control).toHaveBeenCalledWith([{ mode: { current: 'HEAT' } }]);
    await thermostat.getCharacteristic(hap.Characteristic.TargetTemperature).handleSetRequest(25);
    expect(io.control).toHaveBeenCalledWith([{ targetTemperature: { celsius: 25 } }]);
  });
  it('reconciles cached managed services and dimensions after restart', async () => {
    const { accessory, adapter, io } = host();
    const wrapper = accessory as unknown as PlatformAccessory;
    const bright = { type: 'brightness', access: 'READ_WRITE', writableFields: ['percent'] };
    const kelvin = { type: 'colorTemperature', access: 'READ_WRITE', writableFields: ['kelvin'], range: { min: 1800, max: 6500 } };
    adapter.update(device, [on, bright, kelvin, { type: 'contactSensor', access: 'READ' }], [], true);
    const old = accessory.getService(hap.Service.Lightbulb)!;
    adapter.dispose();
    const next = new PartnerHapAccessory(hap as API['hap'], wrapper, io);
    next.update(device, [on, bright], [], true);
    expect(accessory.getService(hap.Service.Lightbulb)).toBe(old);
    expect(old.testCharacteristic(hap.Characteristic.ColorTemperature)).toBe(false);
    expect(accessory.getService(hap.Service.ContactSensor)).toBeUndefined();
  });

  it('derives a fan from writable numeric speed with a documented maximum', async () => {
    const { accessory, adapter, io } = host();
    const caps = [on, { type: 'fanSpeed', access: 'READ_WRITE', writableFields: ['numeric'], range: { min: 1, max: 3, step: 1 } }];
    adapter.update(device, caps, [{ onOff: { on: true } }, { fanSpeed: { numeric: 2 } }], true);
    const fan = accessory.getService(hap.Service.Fanv2)!;
    const speed = fan.getCharacteristic(hap.Characteristic.RotationSpeed);
    expect(await speed.handleGetRequest()).toBe(67);
    await speed.handleSetRequest(99);
    expect(io.control).toHaveBeenLastCalledWith([{ fanSpeed: { numeric: 3 } }]);
    await speed.handleSetRequest(0);
    expect(io.control).toHaveBeenLastCalledWith([{ onOff: { on: false } }]);
  });

  it('derives speed from the numeric field range and keeps a switched-off fan at zero', async () => {
    const { accessory, adapter, io } = host();
    const caps = [on, { type: 'fanSpeed', access: 'READ_WRITE', writableFields: ['numeric'],
      fieldRanges: { numeric: { min: 1, max: 5, step: 2 } } }];
    adapter.update(device, caps, [{ onOff: { on: false } }, { fanSpeed: { numeric: 5 } }], true);
    const speed = accessory.getService(hap.Service.Fanv2)!.getCharacteristic(hap.Characteristic.RotationSpeed);
    expect(await speed.handleGetRequest()).toBe(0);
    await speed.handleSetRequest(45);
    expect(io.control).toHaveBeenCalledWith([{ fanSpeed: { numeric: 3 } }]);
  });

  it('ignores an unrecognized descriptor whose type is an Object prototype key', () => {
    expect(supportsPartnerHap(device, [{ type: 'constructor', access: 'READ' }])).toBe(false);
  });
  it('reuses authorized legacy remote subtypes and executes favorites through one sequencing boundary', async () => {
    const { accessory, adapter, io } = host();
    const old = accessory.addService(hap.Service.Switch, 'Favorite', 'favorite-channel-news');
    const prefs = {
      legacyDeviceType: 'IrTv',
      remoteButtons: true,
      favoriteChannels: [
        { id: 'news', name: '뉴스', channel: 110 },
        { id: 'sports', name: '스포츠', channel: 28 },
      ],
    };
    const ir = {
      type: 'irKey',
      access: 'WRITE',
      commands: ['SEND'],
      values: ['power', 'volume_up', 'mute', '1', '0'],
      instance: 'TV',
    };
    adapter.update({ ...device, connection: 'IR' }, [ir], [], true, prefs);
    expect(accessory.getServiceById(hap.Service.Switch, 'favorite-channel-news')).toBe(old);
    expect(accessory.getServiceById(hap.Service.Switch, 'favorite-channel-sports')).toBeUndefined();
    expect(accessory.getServiceById(hap.Service.Switch, 'remote-mute-on')).toBeUndefined();
    await accessory
      .getServiceById(hap.Service.Switch, 'remote-volume-up')!
      .getCharacteristic(hap.Characteristic.On)
      .handleSetRequest(true);
    expect(io.command).toHaveBeenCalledWith({ capability: 'irKey', command: 'SEND', instance: 'TV', arguments: { key: 'volume_up' } });
    const characteristic = old.getCharacteristic(hap.Characteristic.On);
    await characteristic.handleSetRequest(true);
    expect(io.commandSequence).toHaveBeenCalledWith(
      ['1', '1', '0'].map((key) => ({ capability: 'irKey', command: 'SEND', instance: 'TV', arguments: { key } })),
    );
    io.commandSequence.mockRejectedValueOnce(new Error('delivery unknown'));
    await expect(characteristic.handleSetRequest(true)).rejects.toBeDefined();
    expect(io.commandSequence).toHaveBeenCalledTimes(2);
    adapter.dispose();
  });

  it('adds CO concentration only to an actual CO alarm and preserves unknown or zero independently', async () => {
    const { accessory, adapter } = host();
    const aq = { type: 'airQualitySensor', access: 'READ' },
      co = { type: 'carbonMonoxideSensor', access: 'READ' };
    expect(supportsPartnerHap(device, [aq])).toBe(false);
    adapter.update(device, [aq, co], [{ airQualitySensor: { coPpm: 0 } }], true);
    const alarm = accessory.getService(hap.Service.CarbonMonoxideSensor)!;
    expect(await alarm.getCharacteristic(hap.Characteristic.CarbonMonoxideLevel).handleGetRequest()).toBe(0);
    await expect(alarm.getCharacteristic(hap.Characteristic.CarbonMonoxideDetected).handleGetRequest()).rejects.toBeDefined();
  });
});
