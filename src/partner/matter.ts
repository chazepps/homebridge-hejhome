import type { MatterAPI, MatterAccessory } from 'homebridge';
import { createHash } from 'node:crypto';
import { estimateAccuracy } from '../matter/estimateAccuracy.js';
import { MAX_ESTIMATED_ENERGY_MWH } from '../storage/estimatedEnergyStore.js';
import { MatterDimmingController } from '../lighting/matterDimming.js';
import { PLATFORM_NAME, PLUGIN_NAME } from '../settings.js';
import { partnerIrButtons, type IrButton, type RemotePreferences } from './ir-buttons.js';
import { isPartnerFieldWritable } from './runtime-validation.js';
import type { CapabilityCommand, CapabilityDescriptor, CapabilityState, ControlRequest, DeviceCommandRequest } from './types.js';

export interface PartnerMatterDevice extends RemotePreferences {
  uuid: string;
  scopeAtPublication?: string[];
  connectionId: string;
  deviceId: string;
  name: string;
  capabilities: CapabilityDescriptor[];
  reported: CapabilityState[];
  reachable: boolean;
  connection?: string;
  /** Set only for an explicit binding to the restored v3 UUID. */
  adoptLegacy?: boolean;
  linkedAccountId?: string;
  role?: string;
  channelNames?: Record<string, string>;
  /** Local estimates in integer milliwatts and milliwatt-hours. */
  estimate?: { activePower: number | null; cumulativeEnergyImported: number | null };
}

type Part = NonNullable<MatterAccessory['parts']>[number];
type Clusters = NonNullable<MatterAccessory['clusters']>;
type Handlers = NonNullable<MatterAccessory['handlers']>;
type Control = (connectionId: string, deviceId: string, body: ControlRequest) => Promise<{outcome: string}>;
type Current = () => PartnerMatterDevice;
type Command = (connectionId: string, deviceId: string, sequence: DeviceCommandRequest[]) => Promise<{ outcome: string }>;
type Press = (id: string, button: IrButton) => Promise<void>;
type Send = (desired: CapabilityCommand[]) => Promise<void>;
type Dimmers = (channel: string) => MatterDimmingController;
type StateType = Exclude<keyof CapabilityState, 'instance' | 'readStatus' | 'receivedAt' | 'reportedAt' | 'fieldReceivedAt' | 'fieldReportedAt'>;

function reported<K extends StateType>(d: PartnerMatterDevice, type: K, instance?: string): CapabilityState[K] | undefined {
  return d.reported.find(s => s.instance === instance && s.readStatus !== 'UNAVAILABLE' && s[type] !== undefined)?.[type];
}

function writable(d: PartnerMatterDevice, type: string, field: string, instance?: string): CapabilityDescriptor | undefined {
  return d.capabilities.find(c => c.type === type && c.instance === instance && c.access === 'READ_WRITE'
    && isPartnerFieldWritable(c, field));
}

function finite(value: number | undefined, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function scaled(value: number | undefined, min: number, max: number, factor: number): number | null {
  return finite(value, min, max) ? Math.round(value * factor) : null;
}

function withInstance(instance: string | undefined): { instance?: string } {
  return instance === undefined ? {} : { instance };
}

function key(type: string, instance?: string): string {
  if (instance === undefined) {
    return type;
  }
  if (type === 'onOff' && /^[1-9]\d{0,4}$/.test(instance)) {
    return 'power' + instance;
  }
  return type + '-' + createHash('sha256').update(instance).digest('hex').slice(0, 20);
}

function label(value: string, max: number): string {
  let result = '';
  for (const char of value) {
    if (Buffer.byteLength(result + char) > max) {
      break;
    }
    result += char;
  }
  return result;
}

function activeColorMode(device: PartnerMatterDevice, instance: string | undefined, rgb: boolean, temperature: boolean): number {
  if (!rgb) {
    return 2;
  }
  if (!temperature) {
    return 0;
  }
  const stamp = (type: 'colorSetting' | 'colorTemperature') => {
    const state = device.reported.find(item => item.instance === instance && item[type] && item.readStatus !== 'UNAVAILABLE');
    return state ? Date.parse(state.receivedAt ?? state.reportedAt ?? '') || 0 : -Infinity;
  };
  return stamp('colorTemperature') > stamp('colorSetting') ? 2 : 0;
}

function lightEndpoint(api: MatterAPI, d: PartnerMatterDevice, channel: CapabilityDescriptor,
  current: Current, send: Send, dimmers: Dimmers, nativeToggle: boolean): Part {
  const instance = channel.instance;
  const scope = withInstance(instance);
  const dim = writable(d, 'brightness', 'percent', instance);
  const temperature = writable(d, 'colorTemperature', 'kelvin', instance);
  const rgb = ['hue', 'saturation', 'value'].every(field => writable(d, 'colorSetting', 'hsv.' + field, instance));
  const meter = d.role === 'outlet' || ((d.role === undefined || d.role === 'original') && d.capabilities.some(c => c.type === 'energyMeter'));
  const types = api.deviceTypes;
  const type = dim ? rgb ? types.ExtendedColorLight : temperature ? types.ColorTemperatureLight : types.DimmableLight
    : meter ? types.OnOffOutlet : types.OnOffLight;
  const power = reported(d, 'onOff', instance)?.on;
  const powerCommand = (on: boolean): CapabilityCommand => ({ ...scope, onOff: { on } });
  const clusters: Clusters = { onOff: typeof power === 'boolean' ? { onOff: power } : {} };
  const dimmer = dim ? dimmers(key('brightness', instance)) : undefined;
  const switchPower = async (on: boolean) => {
    await dimmer?.stop();
    await send([powerCommand(on)]);
  };
  const handlers: Handlers = { onOff: {
    on: () => switchPower(true),
    off: () => switchPower(false),
    // 2.4 first calls toggle, then matter.js delegates to on/off. Newer hosts
    // use an optional toggle handler as a replacement for the delegation.
    ...(nativeToggle ? {} : { toggle: async () => {
      if (typeof reported(current(), 'onOff', instance)?.on !== 'boolean') {
        throw new api.status.Failure('Power state is unknown.');
      }
    } }),
  } };
  if (dim && dimmer) {
    const level = scaled(reported(d, 'brightness', instance)?.percent, 0, 100, 2.54);
    clusters.levelControl = { minLevel: 1, maxLevel: 254, ...(level === null ? {} : { currentLevel: Math.max(1, level) }) };
    const setLevel = async (n: number, withPower: boolean) => {
      if (!finite(n, 0, 254)) {
        throw new api.status.Failure('Invalid Matter level.');
      }
      const percent = Math.round(n * 100 / 254);
      // Off is an explicit onOff state and must also work for lamps with a nonzero lower brightness limit.
      const desired: CapabilityCommand[] = withPower && n === 0 ? [] : [{ ...scope, brightness: { percent } }];
      if (withPower) {
        desired.push(powerCommand(n !== 0));
      }
      await send(desired);
    };
    const readLevel = () => scaled(reported(current(), 'brightness', instance)?.percent, 0, 100, 2.54);
    const moveToLevel = async (value: number, withPower: boolean) => {
      await dimmer.stop();
      await setLevel(value, withPower);
    };
    handlers.levelControl = {
      moveToLevel: ({ level: value }) => moveToLevel(value, false),
      moveToLevelWithOnOff: ({ level: value }) => moveToLevel(value, true),
      step: ({ stepMode, stepSize, transitionTime }) => dimmer.step(stepMode, stepSize, transitionTime, readLevel, value => setLevel(value, false)),
      move: ({ moveMode, rate }) => dimmer.move(moveMode, rate, readLevel, value => setLevel(value, false)),
      stop: () => dimmer.stop(),
    };
    const color = reported(d, 'colorSetting', instance)?.hsv;
    const kelvin = reported(d, 'colorTemperature', instance)?.kelvin;
    if (rgb || temperature) {
      clusters.colorControl = {
        ...(finite(color?.hue, 0, 360) && rgb ? { currentHue: Math.round(color.hue * 254 / 360) } : {}),
        ...(finite(color?.saturation, 0, 100) && rgb ? { currentSaturation: Math.round(color.saturation * 254 / 100) } : {}),
        ...(temperature && finite(kelvin, 1, 1e6) ? { colorTemperatureMireds: Math.round(1e6 / kelvin) } : {}),
        // Matter requires a mode. Use the latest reported colour representation.
        colorMode: activeColorMode(d, instance, rgb, Boolean(temperature)),
      };
      const range = temperature?.fieldRanges?.kelvin ?? temperature?.range;
      if (range?.min && range.max && range.min <= range.max && finite(kelvin, 1, 1e6)) {
        clusters.colorControl.colorTempPhysicalMinMireds = Math.round(1e6 / range.max);
        clusters.colorControl.coupleColorTempToLevelMinMireds = clusters.colorControl.colorTempPhysicalMinMireds;
        clusters.colorControl.colorTempPhysicalMaxMireds = Math.round(1e6 / range.min);
      }
      const setColor = async (newHue?: number, newSaturation?: number) => {
        await dimmer.stop();
        const hsv = reported(current(), 'colorSetting', instance)?.hsv;
        const hue = newHue ?? hsv?.hue;
        const saturation = newSaturation ?? hsv?.saturation;
        const value = hsv?.value;
        if (!rgb || !finite(hue, 0, 360) || !finite(saturation, 0, 100) || !finite(value, 0, 100)) {
          throw new api.status.Failure('Colour cannot be composed from the reported state.');
        }
        await send([{ ...scope, colorSetting: { hsv: { hue, saturation, value } } }]);
      };
      handlers.colorControl = {
        ...(temperature ? { moveToColorTemperatureLogic: async ({ colorTemperatureMireds }: {colorTemperatureMireds: number}) => {
          await dimmer.stop();
          if (!finite(colorTemperatureMireds, 1, 65535)) {
            throw new api.status.Failure('Unsupported colour temperature.');
          }
          const value = Math.round(1e6 / colorTemperatureMireds);
          const bounded = Math.min(range?.max ?? Infinity, Math.max(range?.min ?? 1, value));
          await send([{ ...scope, colorTemperature: { kelvin: bounded } }]);
        } } : {}),
        ...(rgb ? { moveToHueAndSaturationLogic: ({ hue, saturation }) => setColor(Math.round(hue * 360 / 254), Math.round(saturation * 100 / 254)),
          moveToHueLogic: ({ targetHue, isEnhancedHue }) => setColor(Math.round(targetHue * 360 / (isEnhancedHue ? 65535 : 254))),
          moveToSaturationLogic: ({ targetSaturation }) => setColor(undefined, Math.round(targetSaturation * 100 / 254)),
        } : {}),
      };
    }
  }
  const id = key('onOff', instance);
  const displayName = label(d.channelNames?.[id] ?? (instance ? d.name + ' ' + instance : d.name), 32);
  return { id, deviceType: type, displayName,
    clusters, handlers };
}

function sensorEndpoint(api: MatterAPI, d: PartnerMatterDevice, c: CapabilityDescriptor): Part | null {
  const instance = c.instance;
  const part = (id: string, deviceType: Part['deviceType'], clusters: Clusters): Part => ({ id: key(id, instance), deviceType, clusters });
  switch (c.type) {
    case 'temperatureSensor':
      return part('temperature', api.deviceTypes.TemperatureSensor, {
        temperatureMeasurement: { measuredValue: scaled(reported(d, 'temperatureSensor', instance)?.celsius, -273.15, 327.67, 100) },
      });
    case 'humiditySensor':
      return part('humidity', api.deviceTypes.HumiditySensor, {
        relativeHumidityMeasurement: { measuredValue: scaled(reported(d, 'humiditySensor', instance)?.percent, 0, 100, 100) },
      });
    case 'illuminanceSensor': {
      const value = reported(d, 'illuminanceSensor', instance)?.lux;
      return part('illuminance', api.deviceTypes.LightSensor, { illuminanceMeasurement: { measuredValue:
        finite(value, 0, 3_576_000) ? value === 0 ? 0 : Math.max(1, Math.round(10000 * Math.log10(value)) + 1) : null } });
    }
    case 'motionSensor':
    case 'presenceSensor': {
      const occupied = c.type === 'motionSensor' ? reported(d, c.type, instance)?.detected : reported(d, c.type, instance)?.present;
      return part(c.type, api.deviceTypes.MotionSensor, { occupancySensing: typeof occupied === 'boolean' ? { occupancy: { occupied } } : {} });
    }
    case 'contactSensor': {
      const open = reported(d, 'contactSensor', instance)?.open;
      return part('contact', api.deviceTypes.ContactSensor, { booleanState: typeof open === 'boolean' ? { stateValue: !open } : {} });
    }
    case 'leakSensor': {
      const leak = reported(d, 'leakSensor', instance)?.detected;
      return part('leak', api.deviceTypes.LeakSensor, { booleanState: typeof leak === 'boolean' ? { stateValue: leak } : {} });
    }
    case 'carbonMonoxideSensor': {
      const co = reported(d, 'carbonMonoxideSensor', instance);
      // Compose the CO feature even before the first successful reading.
      const server = api.deviceRequirements.SmokeSensor.SmokeCoAlarmServer.with('CoAlarm');
      return part('co', api.deviceTypes.SmokeSensor.with(server), { smokeCoAlarm: typeof co?.detected === 'boolean'
        ? { coState: co.detected ? 2 : 0, expressedState: co.detected ? 2 : co.testInProgress ? 4 : 0,
          ...(typeof co.testInProgress === 'boolean' ? { testInProgress: co.testInProgress } : {}) } : {} });
    }
    case 'airQualitySensor': {
      const sensor = api.deviceTypes.AirQualitySensor;
      const coBehavior = sensor.requirements.server.optional.CarbonMonoxideConcentrationMeasurement.with('NumericMeasurement');
      return part('co-ppm', sensor.with(coBehavior), { airQuality: { airQuality: 0 },
        carbonMonoxideConcentrationMeasurement: { measuredValue: scaled(reported(d, 'airQualitySensor', instance)?.coPpm, 0, 1e6, 1),
          measurementMedium: 0, measurementUnit: 0 } });
    }
    case 'lock': {
      const state = reported(d, 'lock', instance)?.state;
      const denied = async () => {
        throw new api.status.PermissionDenied('This lock reports state only.');
      };
      return { ...part('lock', api.deviceTypes.DoorLock, { doorLock: {
        lockState: state === 'LOCKED' ? 1 : state === 'UNLOCKED' ? 2 : null, lockType: 2, actuatorEnabled: false, operatingMode: 3,
        ...{ supportedOperatingModes: { normal: true, vacation: true, privacy: true, passage: true, noRemoteLockUnlock: false } },
      } }), handlers: { doorLock: { lockDoor: denied, unlockDoor: denied } } };
    }
    case 'smokeSensor': {
      const smoke = reported(d, 'smokeSensor', instance)?.detected;
      return part('smoke', api.deviceTypes.SmokeSensor, { smokeCoAlarm: typeof smoke === 'boolean'
        ? { smokeState: smoke ? 2 : 0, expressedState: smoke ? 1 : 0 } : {} });
    }
    default:
      return null;
  }
}

function thermostatEndpoint(api: MatterAPI, d: PartnerMatterDevice, target: CapabilityDescriptor, current: Current, send: Send): Part | null {
  const instance = target.instance;
  const alone = (type: string) => d.capabilities.find(c => c.type === type && c.instance === instance && c.access !== 'WRITE');
  const mode = writable(d, 'mode', 'current', instance);
  const range = target.fieldRanges?.celsius ?? target.range;
  if (d.connection === 'IR' || !alone('temperatureSensor') || !mode?.values || !writable(d, target.type, 'celsius', instance)
    || !finite(range?.min, -273.15, 327.67) || !finite(range?.max, range.min, 327.67)) {
    return null;
  }
  const values = new Map(mode.values.map(v => [v.toLowerCase(), v]));
  const heat = values.has('heat'), cool = values.has('cool');
  if ((!heat && !cool) || !values.has('off')) {
    return null;
  }
  const features = [...(heat ? ['Heating' as const] : []), ...(cool ? ['Cooling' as const] : []),
    ...(heat && cool && values.has('auto') ? ['AutoMode' as const] : [])];
  const types = api.deviceTypes;
  const thermostat = types.Thermostat.with(api.deviceRequirements.Thermostat.ThermostatServer.with(...features));
  const modes = new Map<string, number>([['off', 0], ['auto', 1], ['cool', 3], ['heat', 4]]);
  const currentMode = reported(d, 'mode', instance)?.current;
  const modeId = currentMode === undefined ? undefined : modes.get(currentMode.toLowerCase());
  const celsius = reported(d, 'targetTemperature', instance)?.celsius;
  const setpoint = scaled(celsius, range.min, range.max, 100);
  if (setpoint === null || modeId === undefined) {
    return null;
  }
  const min = Math.round(range.min * 100), max = Math.round(range.max * 100);
  const state = {
    localTemperature: scaled(reported(d, 'temperatureSensor', instance)?.celsius, -273.15, 327.67, 100),
    systemMode: modeId, controlSequenceOfOperation: heat && cool ? 4 : heat ? 2 : 0,
    ...(heat ? { occupiedHeatingSetpoint: setpoint, absMinHeatSetpointLimit: min, absMaxHeatSetpointLimit: max,
      minHeatSetpointLimit: min, maxHeatSetpointLimit: max } : {}),
    ...(cool ? { occupiedCoolingSetpoint: setpoint, absMinCoolSetpointLimit: min, absMaxCoolSetpointLimit: max,
      minCoolSetpointLimit: min, maxCoolSetpointLimit: max } : {}),
    ...(features.includes('AutoMode') ? { minSetpointDeadBand: 0 } : {}),
  };
  const set = async (hundredths: number) => {
    if (!finite(hundredths, min, max)) {
      throw new api.status.ConstraintError('Temperature outside supported range.');
    }
    if (scaled(reported(current(), 'targetTemperature', instance)?.celsius, range.min!, range.max!, 100) === hundredths) {
      return;
    }
    await send([{ ...withInstance(instance), targetTemperature: { celsius: hundredths / 100 } }]);
  };
  return { id: key('thermostat', instance), deviceType: thermostat, clusters: { thermostat: state }, handlers: { thermostat: {
    systemModeChange: async ({ systemMode }) => {
      const selected = [...modes.entries()].find(([, v]) => v === systemMode);
      const raw = selected && values.get(selected[0]);
      if (!raw) {
        throw new api.status.ConstraintError('Unsupported operating mode.');
      }
      if (reported(current(), 'mode', instance)?.current === raw) {
        return;
      }
      await send([{ ...withInstance(instance), mode:{ current: raw } }]);
    },
    ...(heat ? { occupiedHeatingSetpointChange: ({ occupiedHeatingSetpoint }: {occupiedHeatingSetpoint:number}) => set(occupiedHeatingSetpoint) } : {}),
    ...(cool ? { occupiedCoolingSetpointChange: ({ occupiedCoolingSetpoint }: {occupiedCoolingSetpoint:number}) => set(occupiedCoolingSetpoint) } : {}),
  } } };
}

function fanEndpoint(api: MatterAPI, d: PartnerMatterDevice, channel: CapabilityDescriptor, current: Current, send: Send): Part | null {
  const instance = channel.instance;
  const speed = writable(d, 'fanSpeed', 'numeric', instance);
  const range = speed?.fieldRanges?.numeric ?? speed?.range;
  const max = range?.max;
  if (!Number.isInteger(max) || !finite(max, 1, 100) || (range?.min ?? 1) !== 1 || (range?.step ?? 1) !== 1) {
    return null;
  }
  const on = reported(d, 'onOff', instance)?.on;
  const level = reported(d, 'fanSpeed', instance)?.numeric;
  if (typeof on !== 'boolean' || (on && !finite(level, 1, max))) {
    return null;
  }
  const scope = withInstance(instance);
  const percent = on && level !== undefined ? Math.round(level * 100 / max) : 0;
  const writeSpeed = async (value: number | null) => {
    if (!finite(value ?? undefined, 0, 100) || value === null) {
      throw new api.status.ConstraintError('Invalid fan speed.');
    }
    const onNow = reported(current(), 'onOff', instance)?.on;
    const levelNow = reported(current(), 'fanSpeed', instance)?.numeric;
    const speedRequested = Math.max(1, Math.round(value * max / 100));
    if ((value === 0 && onNow === false) || (value > 0 && onNow && levelNow === speedRequested)) {
      return;
    }
    const desired: CapabilityCommand[] = [];
    if (value === 0 || !onNow) {
      desired.push({ ...scope,onOff:{ on:value>0 } });
    }
    if (value > 0) {
      desired.push({ ...scope,fanSpeed:{ numeric:speedRequested } });
    }
    await send(desired);
  };
  return { id:key('fan',instance), deviceType:api.deviceTypes.Fan, clusters:{ fanControl:{
    percentCurrent:percent, percentSetting:percent, fanMode:percent ? Math.ceil(percent*3/100) : 0, fanModeSequence:0,
  } }, handlers:{ fanControl:{
    percentSettingChange:({ percentSetting })=>writeSpeed(percentSetting),
    fanModeChange:async ({ fanMode })=>{
      if (fanMode < 0 || fanMode > 3) {
        throw new api.status.ConstraintError('Unsupported fan mode.');
      }
      const latest = current();
      const onNow = reported(latest, 'onOff', instance)?.on;
      const levelNow = reported(latest, 'fanSpeed', instance)?.numeric;
      // Homebridge calls this handler for externally reported attributes too.
      if (onNow === false && fanMode === 0) {
        return;
      }
      if (onNow && finite(levelNow, 1, max) && fanMode === Math.ceil(Math.round(levelNow * 100 / max) * 3 / 100)) {
        return;
      }
      await writeSpeed(Math.round(fanMode*100/3));
    },
  } } };
}

function electricalPower(d: PartnerMatterDevice, descriptor: CapabilityDescriptor): Clusters {
  const values = reported(d, 'energyMeter', descriptor.instance);
  return { electricalPowerMeasurement: {
    activePower: scaled(values?.powerWatts, -1e9, 1e9, 1000),
    voltage: scaled(values?.voltageVolts, 0, 1e9, 1000),
    activeCurrent: scaled(values?.currentAmperes, -1e9, 1e9, 1000),
  } };
}

function endpointShape(endpoint: MatterAccessory | Part) {
  const controls = Object.entries(endpoint.handlers ?? {}).map(([name, commands]) => [name, Object.keys(commands).sort()]);
  return [endpoint.deviceType.name, Object.keys(endpoint.clusters ?? {}).sort(), controls];
}

function topology(a: MatterAccessory): string {
  return JSON.stringify([endpointShape(a), a.parts?.map(p => [p.id, endpointShape(p)])]);
}

function labelsChanged(previous: MatterAccessory | undefined, current: MatterAccessory): boolean {
  return previous?.displayName !== current.displayName ||
    current.parts?.some((part, index) => previous?.parts?.[index]?.displayName !== part.displayName) === true;
}

function energyClustersChanged(previous: MatterAccessory, current: MatterAccessory): boolean {
  return ['electricalPowerMeasurement', 'electricalEnergyMeasurement'].some(
    cluster => Boolean(previous.clusters?.[cluster]) !== Boolean(current.clusters?.[cluster]),
  );
}

export function createPartnerMatterAccessory(api: MatterAPI, d: PartnerMatterDevice, current: Current, send: Send,
  dimmers: Dimmers = () => new MatterDimmingController(), press?: Press, nativeToggle = false): MatterAccessory | null {
  const parts: Part[] = [];
  // A partial read may temporarily omit the measured values required by a fan
  // or thermostat. Hold the previous topology until those readings return.
  const waitingForHvac = d.connection !== 'IR' && d.capabilities.some(c => {
    if (c.type === 'fanSpeed' && writable(d, 'fanSpeed', 'numeric', c.instance) &&
        writable(d, 'onOff', 'on', c.instance)) {
      const power = reported(d, 'onOff', c.instance)?.on;
      return power === undefined || (power && reported(d, 'fanSpeed', c.instance)?.numeric === undefined);
    }
    return c.type === 'targetTemperature' && writable(d, c.type, 'celsius', c.instance) &&
      writable(d, 'mode', 'current', c.instance) !== undefined &&
      (reported(d, c.type, c.instance)?.celsius === undefined || reported(d, 'mode', c.instance)?.current === undefined);
  });
  if (waitingForHvac) {
    return null;
  }
  const thermostats = d.capabilities.filter(c => c.type === 'targetTemperature').flatMap(c => {
    const endpoint = thermostatEndpoint(api, d, c, current, send);
    return endpoint ? [{ instance: c.instance, endpoint }] : [];
  });
  parts.push(...thermostats.map(t => t.endpoint));
  for (const c of d.capabilities) {
    if (thermostats.some(t => t.instance === c.instance) && (c.type === 'temperatureSensor' || c.type === 'onOff')) {
      continue;
    }
    if (d.connection !== 'IR' && c.type === 'onOff' && writable(d, c.type, 'on', c.instance)) {
      parts.push(fanEndpoint(api, d, c, current, send) ?? lightEndpoint(api, d, c, current, send, dimmers, nativeToggle));
    } else if (c.access === 'READ' || c.access === 'READ_WRITE') {
      const sensor = sensorEndpoint(api, d, c);
      if (sensor) {
        parts.push(sensor);
      }
    }
  }
  const buttons = press ? partnerIrButtons(d.capabilities, d) : [];
  for (const button of buttons) {
    // v3 only published a root IR power endpoint. Key parts have stable IDs independent of order.
    const id = key('ir', button.subtype ?? 'power');
    parts.push({ id, deviceType: api.deviceTypes.OnOffOutlet, displayName: label(button.name, 32),
      clusters: { onOff: { onOff: false } }, handlers: { onOff: {
        on: () => press!(id, button), off: async () => {},
        ...(nativeToggle ? {} : { toggle: async () => {} }),
      } } });
  }
  const meters = d.capabilities.filter(c => c.type === 'energyMeter' && (c.access === 'READ' || c.access === 'READ_WRITE'));
  const meter = meters.find(c => c.instance === undefined);
  for (const descriptor of meters.filter(c => c.instance !== undefined)) {
    const channel = parts.find(p => p.id === key('onOff', descriptor.instance));
    if (channel) {
      Object.assign(channel.clusters, electricalPower(d, descriptor));
    } else {
      parts.push({ id: key('energy', descriptor.instance), deviceType: api.deviceTypes.ElectricalSensor, clusters: electricalPower(d, descriptor) });
    }
  }
  parts.sort((a,b) => a.id < b.id ? -1 : a.id === b.id ? 0 : 1);
  if (!parts.length && !meter) {
    return null;
  }
  const legacyPower = buttons.find(button => button.subtype === undefined);
  const single = parts.length === 1 && (!buttons.length || Boolean(legacyPower)) && !d.capabilities.some(c => c.type === 'onOff' && c.instance !== undefined);
  const rootKeyIndex = legacyPower ? parts.findIndex(p => p.id === key('ir', 'power')) : -1;
  const parent = single ? parts[0] : rootKeyIndex !== -1 ? parts.splice(rootKeyIndex, 1)[0] : undefined;
  // Boolean state and on/off clusters have non-nullable Matter attributes. When one is
  // unavailable, mark the node unavailable so host defaults cannot masquerade as a fresh report.
  const unknown = parts.some(p => ['onOff','booleanState','occupancySensing','smokeCoAlarm'].some(k =>
    p.clusters[k] && Object.keys(p.clusters[k]).length === 0));
  const missingLight = parts.some(p => (p.clusters.levelControl && p.clusters.levelControl.currentLevel === undefined)
    || (p.clusters.colorControl?.colorMode === 2 && p.clusters.colorControl.colorTemperatureMireds === undefined)
    || (p.clusters.colorControl?.colorMode === 0 && p.clusters.colorControl.currentHue === undefined));
  const clusters: Clusters = { ...parent?.clusters, bridgedDeviceBasicInformation: { reachable: d.reachable && !unknown && !missingLight } };
  if (meter) {
    Object.assign(clusters, electricalPower(d, meter));
  } else if (!meters.length && d.estimate) {
    const estimate = d.estimate;
    clusters.electricalPowerMeasurement = { activePower: estimate.activePower, accuracy: [estimateAccuracy(5, 1_000_000_000)] };
    clusters.electricalEnergyMeasurement = { cumulativeEnergyImported: estimate.cumulativeEnergyImported === null
      ? null : { energy: estimate.cumulativeEnergyImported }, accuracy: estimateAccuracy(14, MAX_ESTIMATED_ENERGY_MWH) };
  }
  const battery = d.capabilities.find(c => c.type === 'battery' && c.access !== 'WRITE');
  if (battery) {
    clusters.powerSource = { status: 1, order: 0, description: 'Battery',
      batPercentRemaining: scaled(reported(d, 'battery', battery.instance)?.percent, 0, 100, 2) };
  }
  return {
    UUID: d.uuid, serialNumber: d.uuid, displayName: label(d.name, 32),
    manufacturer: 'Hejhome', model: 'Hejhome',
    context: { partner: { ...identityOf(d), ...(d.scopeAtPublication ? { scopeAtPublication: [...d.scopeAtPublication] } : {}) } },
    deviceType: parent?.deviceType ?? (parts.length ? api.deviceTypes.BridgedNode : api.deviceTypes.ElectricalSensor), clusters,
    ...(parent?.handlers ? { handlers: parent.handlers } : {}),
    ...(!single && parts.length ? { parts } : {}),
  };
}

function identityOf(device: PartnerMatterDevice) {
  return { connectionId: device.connectionId, deviceId: device.deviceId, linkedAccountId: device.linkedAccountId };
}

function sameOwner(value: unknown, device: PartnerMatterDevice): boolean {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const target = value as Partial<PartnerMatterDevice>;
  return target.connectionId === device.connectionId && target.deviceId === device.deviceId && target.linkedAccountId === device.linkedAccountId;
}

export class PartnerMatterAdapter {
  private readonly restored = new Map<string, MatterAccessory>();
  private readonly active = new Map<string, string>();
  private readonly latestHandlers = new Map<string, MatterAccessory>();
  private readonly pulses = new Map<string, { pending: Promise<void>; reset?: ReturnType<typeof setTimeout> }>();
  private readonly registering = new Map<string, string>();
  private readonly settlements = new Map<string, ReturnType<typeof setImmediate>>();
  private readonly generations = new Map<string, symbol>();
  private readonly snapshots = new Map<string, PartnerMatterDevice>();
  private readonly lastEnergyAt = new Map<string, number>();
  private readonly delayedEnergy = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly dimmers = new Map<string, Map<string, MatterDimmingController>>();
  private readonly states = new Map<string, Map<string, string>>();
  private queue = Promise.resolve();
  private disposed = false;
  constructor(private readonly api: MatterAPI, private readonly control: Control, private readonly onError: (error: unknown) => void = () => {},
    private readonly command?: Command, private readonly nativeToggle = false) {}

  restore(accessory: MatterAccessory): void {
    this.restored.set(accessory.UUID, accessory);
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const operation = this.queue.then(async () => {
      if (!this.disposed) {
        await task();
      }
    });
    this.queue = operation.catch(this.onError);
    return operation;
  }

  async upsert(device: PartnerMatterDevice): Promise<void> {
    const uuid = device.uuid;
    const cached = this.restored.get(uuid);
    const old = this.snapshots.get(uuid);
    if ((old && !sameOwner(old, device)) || (cached && (cached.context.partner ? !sameOwner(cached.context.partner, device) : !device.adoptLegacy))) {
      throw new Error('Matter accessory identity has not been verified.');
    }
    let generation = this.generations.get(uuid);
    if (!generation) {
      generation = Symbol();
      this.generations.set(uuid, generation);
    }
    if (old && !device.reachable) {
      this.cancelDimming(uuid);
    }
    this.snapshots.set(uuid, device);
    await this.enqueue(async () => {
      const current = () => {
        const latest = this.snapshots.get(uuid);
        if (this.disposed || !latest || !sameOwner(latest, device) || this.generations.get(uuid) !== generation) {
          throw new Error('Matter connection is unavailable.');
        }
        return latest;
      };
      const snapshot = this.snapshots.get(uuid);
      if (!snapshot || this.generations.get(uuid) !== generation) {
        return;
      }
      const latestDefinition = createPartnerMatterAccessory(this.api, snapshot, current, async (desired) => {
        if (!current().reachable) {
          throw new this.api.status.Failure('Device is unavailable.');
        }
        // Matter commits actuator state after handler success. Readback, not an HTTP
        // acceptance alone, must authorise that commit.
        const result = await this.control(device.connectionId, device.deviceId, { desired });
        if (result.outcome !== 'confirmed' && result.outcome !== 'already-matched') {
          throw new this.api.status.Failure('The device has not confirmed the requested state.');
        }
        // The host commits after the plugin handler resolves (toggle may even flip a
        // value that its readback has already published). Reconcile in the next turn.
        if (!this.disposed && !this.settlements.has(uuid)) {
          this.settlements.set(uuid, setImmediate(() => {
            this.settlements.delete(uuid);
            const states = this.states.get(uuid);
            for (const cluster of ['onOff', 'levelControl', 'colorControl']) {
              for (const part of [undefined, ...(this.restored.get(uuid)?.parts ?? []).map(p => p.id)]) {
                states?.delete(JSON.stringify([part, cluster]));
              }
            }
            const latest = this.snapshots.get(uuid);
            if (latest && !this.disposed) {
              void this.upsert(latest).catch(this.onError);
            }
          }));
        }
      }, channel => {
        let devices = this.dimmers.get(uuid);
        if (!devices) {
          devices = new Map();
          this.dimmers.set(uuid, devices);
        }
        let dimmer = devices.get(channel);
        if (!dimmer) {
          dimmer = new MatterDimmingController(this.onError);
          devices.set(channel, dimmer);
        }
        return dimmer;
      }, this.command ? (id, button) => this.press(uuid, current, id, button) : undefined, this.nativeToggle);
      if (!latestDefinition) {
        this.latestHandlers.delete(uuid);
        await this.markUnavailable(uuid);
        return;
      }
      this.latestHandlers.set(uuid, latestDefinition);
      const signature = topology(latestDefinition);
      const accessory = this.withLiveHandlers(latestDefinition, generation!);
      const previous = this.restored.get(uuid);
      if (previous && this.active.has(uuid) && this.active.get(uuid) !== signature) {
        // The host refuses registration over a live UUID, and structural changes
        // can involve a different endpoint type. Retain the stable bridge UUID.
        await this.unregister(previous);
        this.active.delete(uuid);
        this.restored.delete(uuid);
        this.states.delete(uuid);
      }
      if (!this.active.has(uuid)) {
        // A v3 cache can have legacy energy clusters synthesized by the host.
        // The host's restore equality does not compare these implicit clusters.
        // Keep this comparison outside the handler closure scope so each update can release the old definition.
        if (previous && !this.states.has(uuid) && energyClustersChanged(previous, accessory) && this.restored.has(uuid)) {
          await this.unregister(previous);
          this.restored.delete(uuid);
        }
        // Homebridge 2.4 emits registration without waiting for the physical endpoint.
        // A timed-out attempt can complete between reconciliations.
        const accepted = this.registering.get(uuid) === signature && await this.endpointPresent(uuid);
        if (!accepted) {
          await this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
          this.registering.set(uuid, signature);
        }
        await this.waitForEndpoint(uuid, true);
        this.registering.delete(uuid);
      } else if (labelsChanged(previous, accessory) || JSON.stringify(previous?.context.partner) !== JSON.stringify(accessory.context.partner)) {
        await this.api.updatePlatformAccessories([accessory]);
      }
      this.active.set(uuid, signature);
      this.restored.set(uuid, accessory);
      const bridgeInfo = accessory.clusters?.bridgedDeviceBasicInformation;
      if (bridgeInfo?.reachable === false) {
        // Setting cached fan/thermostat attributes while offline also triggers host
        // command callbacks. Only publish reachability until observation resumes.
        await this.report(uuid, { bridgedDeviceBasicInformation: bridgeInfo });
        return;
      }
      await this.report(uuid, accessory.clusters ?? {});
      for (const part of accessory.parts ?? []) {
        await this.report(uuid, part.clusters, part.id);
      }
    });
  }

  /** Homebridge keeps the original handler references for an already registered endpoint. */
  private withLiveHandlers(accessory: MatterAccessory, generation: symbol): MatterAccessory {
    const routed = (handlers: Handlers, partId?: string): Handlers => {
      const result: Handlers = {};
      for (const [cluster, commands] of Object.entries(handlers)) {
        const group: NonNullable<Handlers[string]> = {};
        for (const name of Object.keys(commands)) {
          group[name] = async (args: unknown, context) => {
            const latest = this.latestHandlers.get(accessory.UUID);
            const endpoint = partId === undefined ? latest : latest?.parts?.find(part => part.id === partId);
            const run = endpoint?.handlers?.[cluster]?.[name];
            if (!run || this.generations.get(accessory.UUID) !== generation || !this.snapshots.get(accessory.UUID)?.reachable) {
              throw new this.api.status.Failure('Matter action is unavailable.');
            }
            return run(args, context);
          };
        }
        result[cluster] = group;
      }
      return result;
    };
    return {
      ...accessory,
      ...(accessory.handlers ? { handlers: routed(accessory.handlers) } : {}),
      ...(accessory.parts ? { parts: accessory.parts.map(p => p.handlers ? { ...p, handlers: routed(p.handlers, p.id) } : p) } : {}),
    };
  }

  private async press(uuid: string, current: Current, id: string, button: IrButton): Promise<void> {
    const device = current();
    if (!device.reachable || !this.command) {
      throw new this.api.status.Failure('IR remote unavailable.');
    }
    const pulseKey = uuid + '/' + id;
    const existing = this.pulses.get(pulseKey);
    if (existing && !existing.reset) {
      return existing.pending;
    }
    if (existing?.reset) {
      clearTimeout(existing.reset);
    }
    const partId = button.subtype === undefined ? undefined : id;
    const pending = this.command(device.connectionId, device.deviceId, button.sequence).then(result => {
      if (result.outcome !== 'accepted' && result.outcome !== 'confirmed') {
        throw new this.api.status.Failure('IR delivery could not be confirmed.');
      }
    });
    const entry: { pending: Promise<void>; reset?: ReturnType<typeof setTimeout> } = { pending };
    this.pulses.set(pulseKey, entry);
    try {
      await pending;
    } finally {
      if (!this.disposed && this.pulses.get(pulseKey) === entry) {
        entry.reset = setTimeout(() => {
          this.pulses.delete(pulseKey);
          if (this.snapshots.get(uuid) && !this.disposed) {
            void this.api.updateAccessoryState(uuid, 'onOff', { onOff: false }, partId).catch(this.onError);
          }
        }, 1000);
        entry.reset.unref();
      }
    }
  }

  private cancelPulses(uuid: string): void {
    for (const [id, entry] of this.pulses) {
      if (id.startsWith(uuid + '/')) {
        clearTimeout(entry.reset);
        this.pulses.delete(id);
      }
    }
  }

  private async endpointPresent(uuid: string): Promise<boolean> {
    return Boolean(await this.api.getAccessoryState(uuid, 'bridgedDeviceBasicInformation'));
  }

  private async waitForEndpoint(uuid: string, present: boolean): Promise<void> {
    const reader: Partial<MatterAPI> = this.api;
    if (!reader.getAccessoryState) {
      return;
    }
    const deadline = Date.now() + 5_000;
    while (!this.disposed && await this.endpointPresent(uuid) !== present) {
      if (Date.now() >= deadline) {
        throw new Error('Matter endpoint reconciliation timed out.');
      }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }

  private async unregister(accessory: MatterAccessory): Promise<void> {
    this.registering.delete(accessory.UUID);
    await this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
    await this.waitForEndpoint(accessory.UUID, false);
  }

  private async report(uuid: string, clusters: Clusters, partId?: string): Promise<void> {
    let states = this.states.get(uuid);
    if (!states) {
      states = new Map();
      this.states.set(uuid, states);
    }
    for (const [cluster, attributes] of Object.entries(clusters)) {
      const k = JSON.stringify([partId, cluster]);
      const serialized = JSON.stringify(attributes);
      if (cluster === 'electricalEnergyMeasurement' && states.has(k) && states.get(k) !== serialized) {
        const wait = 60_000 - (Date.now() - (this.lastEnergyAt.get(uuid) ?? 0));
        if (wait > 0) {
          if (!this.delayedEnergy.has(uuid)) {
            const timer = setTimeout(() => {
              this.delayedEnergy.delete(uuid);
              const latest = this.snapshots.get(uuid);
              if (latest && !this.disposed) {
                void this.upsert(latest).catch(this.onError);
              }
            }, wait);
            timer.unref();
            this.delayedEnergy.set(uuid, timer);
          }
          continue;
        }
      }
      if (states.get(k) !== serialized && Object.keys(attributes).length) {
        await this.api.updateAccessoryState(uuid, cluster, attributes, partId);
        states.set(k, serialized);
        if (cluster === 'electricalEnergyMeasurement') {
          this.lastEnergyAt.set(uuid, Date.now());
        }
      }
    }
  }

  private async markUnavailable(uuid: string): Promise<void> {
    if (this.restored.has(uuid)) {
      await this.api.updateAccessoryState(uuid, 'bridgedDeviceBasicInformation', { reachable: false });
      this.states.delete(uuid);
    }
  }

  private cancelDimming(uuid: string): void {
    for (const dimmer of this.dimmers.get(uuid)?.values() ?? []) {
      dimmer.cancel(true);
    }
  }

  unavailable(uuid: string): Promise<void> {
    this.cancelDimming(uuid);
    const device = this.snapshots.get(uuid);
    if (device) {
      this.snapshots.set(uuid, { ...device, reachable: false });
    }
    return this.enqueue(() => this.markUnavailable(uuid));
  }

  remove(uuid: string): Promise<void> {
    this.cancelPulses(uuid);
    this.cancelDimming(uuid);
    this.dimmers.delete(uuid);
    clearTimeout(this.delayedEnergy.get(uuid));
    this.delayedEnergy.delete(uuid);
    this.lastEnergyAt.delete(uuid);
    this.latestHandlers.delete(uuid);
    this.generations.delete(uuid);
    this.snapshots.delete(uuid);
    return this.enqueue(async () => {
      const accessory = this.restored.get(uuid);
      if (accessory) {
        await this.unregister(accessory);
      }
      this.restored.delete(uuid);
      this.active.delete(uuid);
      this.states.delete(uuid);
    });
  }

  dispose(): void {
    this.disposed = true;
    for (const pulse of this.pulses.values()) {
      clearTimeout(pulse.reset);
    }
    this.pulses.clear();
    for (const uuid of this.dimmers.keys()) {
      this.cancelDimming(uuid);
    }
    this.dimmers.clear();
    for (const pending of this.settlements.values()) {
      clearImmediate(pending);
    }
    this.settlements.clear();
    for (const timer of this.delayedEnergy.values()) {
      clearTimeout(timer);
    }
    this.delayedEnergy.clear();
    this.lastEnergyAt.clear();
    this.latestHandlers.clear();
    this.generations.clear();
    this.snapshots.clear();
  }
}
