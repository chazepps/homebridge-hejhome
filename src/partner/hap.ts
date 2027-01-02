import { partnerIrButtons } from './ir-buttons.js';
import type {
  API,
  AdaptiveLightingController,
  Characteristic,
  CharacteristicProps,
  CharacteristicValue,
  PlatformAccessory,
  Service,
  WithUUID,
} from 'homebridge';
import type { CapabilityCommand, CapabilityDescriptor, CapabilityState, Device, DeviceCommandRequest, ValueRange } from './types.js';

import { isPartnerFieldWritable as canWrite } from './runtime-validation.js';

type Descriptor = CapabilityDescriptor;
type Scalar = boolean | number | string;
type HService = WithUUID<typeof Service>;
type HCharacteristic = WithUUID<new () => Characteristic>;
type ServiceName =
  | 'Switch'
  | 'Outlet'
  | 'Lightbulb'
  | 'Fanv2'
  | 'LockMechanism'
  | 'Thermostat'
  | 'TemperatureSensor'
  | 'HumiditySensor'
  | 'ContactSensor'
  | 'MotionSensor'
  | 'OccupancySensor'
  | 'LeakSensor'
  | 'SmokeSensor'
  | 'CarbonMonoxideSensor'
  | 'LightSensor'
  | 'Battery'
  | 'FilterMaintenance';
interface IO {
  control(desired: CapabilityCommand[]): Promise<void>;
  command(command: DeviceCommandRequest): Promise<void>;
  commandSequence?(commands: DeviceCommandRequest[]): Promise<void>;
}
export interface PartnerHapPreferences {
  displayName?: string;
  role?: string;
  channelNames?: Record<string, string>;
  adaptiveLighting?: boolean;
  legacyDeviceType?: string;
  remoteButtons?: boolean;
  favoriteChannels?: { id: string; name: string; channel: number }[];
}
type Reader = (entry: Descriptor, field: string) => unknown;
interface Binding {
  type: string;
  get(read: Reader): Scalar | undefined;
  write?(value: CharacteristicValue): CapabilityCommand | DeviceCommandRequest | DeviceCommandRequest[] | undefined;
  props?: Partial<CharacteristicProps>;
  momentary?: boolean;
}
interface Facet {
  type: ServiceName;
  subtype?: string;
  suffix?: string;
  bindings: Binding[];
}
const readable = (d: Descriptor) => d.access === 'READ' || d.access === 'READ_WRITE';
const instancePart = (d: Descriptor) => (d.instance === undefined ? {} : { instance: d.instance });
const scalarNumber = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
const scalarBoolean = (value: unknown) => (typeof value === 'boolean' ? value : undefined);
const bit = (v: unknown) => (v === true ? 1 : v === false ? 0 : undefined);
const fieldRange = (d: Descriptor, field: string) => d.fieldRanges?.[field] ?? d.range;
function bounded(n: unknown, lo: number, hi: number) {
  const value = scalarNumber(n);
  return value !== undefined && value >= lo && value <= hi ? value : undefined;
}
function fit(n: unknown, range?: ValueRange) {
  const value = scalarNumber(n);
  if (value === undefined || value < (range?.min ?? -Infinity) || value > (range?.max ?? Infinity)) {
    return undefined;
  }
  const step = range?.step;
  if (step && step > 0) {
    const base = range?.min ?? 0;
    const snapped = Number((base + Math.round((value - base) / step) * step).toFixed(6));
    return snapped > (range?.max ?? Infinity) || snapped < (range?.min ?? -Infinity) ? undefined : snapped;
  }
  return value;
}
function binding(d: Descriptor, type: string, field: string, convert: (value: unknown) => Scalar | undefined): Binding {
  return { type, get: (read) => convert(read(d, field)) };
}
function withWrite(
  binding: Binding,
  d: Descriptor,
  field: string,
  make: (v: CharacteristicValue) => CapabilityCommand | undefined,
): Binding {
  if (canWrite(d, field)) {
    binding.write = make;
  }
  return binding;
}
const buttonBool = (v: CharacteristicValue) => (v === true || v === 1 ? true : v === false || v === 0 ? false : undefined);

function sensorFacets(d: Descriptor, caps: Descriptor[]): Facet[] {
  if (!readable(d)) {
    return [];
  }
  const sensors: Record<string, [ServiceName, string, string, (v: unknown) => Scalar | undefined]> = {
    temperatureSensor: ['TemperatureSensor', 'CurrentTemperature', 'celsius', scalarNumber],
    humiditySensor: ['HumiditySensor', 'CurrentRelativeHumidity', 'percent', (v) => bounded(v, 0, 100)],
    contactSensor: ['ContactSensor', 'ContactSensorState', 'open', bit],
    motionSensor: ['MotionSensor', 'MotionDetected', 'detected', scalarBoolean],
    presenceSensor: ['OccupancySensor', 'OccupancyDetected', 'present', bit],
    leakSensor: ['LeakSensor', 'LeakDetected', 'detected', bit],
    smokeSensor: ['SmokeSensor', 'SmokeDetected', 'detected', bit],
    carbonMonoxideSensor: ['CarbonMonoxideSensor', 'CarbonMonoxideDetected', 'detected', bit],
    illuminanceSensor: [
      'LightSensor',
      'CurrentAmbientLightLevel',
      'lux',
      (v) => {
        const lux = bounded(v, 0, 100000);
        return lux === undefined ? undefined : Math.max(0.0001, lux);
      },
    ],
  };
  let type: ServiceName;
  let bindings: Binding[];
  const mapped = Object.hasOwn(sensors, d.type) ? sensors[d.type] : undefined;
  if (mapped) {
    const [service, characteristic, field, convert] = mapped;
    type = service;
    bindings = [binding(d, characteristic, field, convert)];
    if (d.type === 'carbonMonoxideSensor') {
      const meter = caps.find((c) => c.type === 'airQualitySensor' && c.instance === d.instance && readable(c));
      if (meter) {
        bindings.push(binding(meter, 'CarbonMonoxideLevel', 'coPpm', (v) => bounded(v, 0, 100)));
      }
    }
  } else if (d.type === 'lock') {
    type = 'LockMechanism';
    const lock = (v: unknown) => (v === 'LOCKED' ? 1 : v === 'UNLOCKED' ? 0 : undefined);
    bindings = [binding(d, 'LockCurrentState', 'state', lock), binding(d, 'LockTargetState', 'state', lock)];
  } else if (d.type === 'filterState') {
    type = 'FilterMaintenance';
    bindings = [
      binding(d, 'FilterLifeLevel', 'lifeRemainingPercent', (v) => bounded(v, 0, 100)),
      binding(d, 'FilterChangeIndication', 'lifeRemainingPercent', (v) => {
        const life = bounded(v, 0, 100);
        return life === undefined ? undefined : Number(life === 0);
      }),
    ];
  } else if (d.type === 'battery') {
    type = 'Battery';
    bindings = [
      binding(d, 'BatteryLevel', 'percent', (v) => bounded(v, 0, 100)),
      binding(d, 'StatusLowBattery', 'percent', (v) => {
        const p = bounded(v, 0, 100);
        return p === undefined ? undefined : Number(p <= 20);
      }),
      binding(d, 'ChargingState', 'chargeState', (v) =>
        v === 'CHARGING' ? 1 : v === 'NOT_CHARGING' || v === 'FULLY_CHARGED' ? 0 : 2,
      ),
    ];
  } else {
    return [];
  }
  return [{ type, ...(d.instance === undefined ? {} : { subtype: 'instance:' + d.instance, suffix: d.instance }), bindings }];
}
function lighting(d: Descriptor): Binding[] {
  if (d.type === 'brightness') {
    const b = withWrite(
      binding(d, 'Brightness', 'percent', (v) => bounded(v, 0, 100)),
      d,
      'percent',
      (v) => {
        const n = fit(bounded(v, 0, 100), fieldRange(d, 'percent'));
        return n === undefined ? undefined : { ...instancePart(d), brightness: { percent: Math.round(n) } };
      },
    );
    return [b];
  }
  if (d.type === 'colorTemperature') {
    const r = fieldRange(d, 'kelvin');
    if (!r?.min || !r.max || r.min <= 0 || r.min >= r.max) {
      return [];
    }
    const min = Math.max(50, Math.ceil(1000000 / r.max)),
      max = Math.min(1000, Math.floor(1000000 / r.min));
    if (min >= max) {
      return [];
    }
    const b = withWrite(
      binding(d, 'ColorTemperature', 'kelvin', (v) => {
        const n = bounded(v, r.min!, r.max!);
        return n === undefined ? undefined : Math.min(max, Math.max(min, Math.round(1000000 / n)));
      }),
      d,
      'kelvin',
      (v) => {
        const m = bounded(v, min, max);
        const n = m === undefined ? undefined : fit(1000000 / m, r);
        return n === undefined ? undefined : { ...instancePart(d), colorTemperature: { kelvin: Math.round(n) } };
      },
    );
    b.props = { minValue: min, maxValue: max };
    return [b];
  }
  if (d.type === 'colorSetting') {
    return (['hue', 'saturation'] as const).map((key) => {
      const max = key === 'hue' ? 360 : 100,
        path = 'hsv.' + key;
      return withWrite(
        binding(d, key === 'hue' ? 'Hue' : 'Saturation', path, (v) => bounded(v, 0, max)),
        d,
        path,
        (v) => {
          const n = fit(bounded(v, 0, max), fieldRange(d, path));
          return n === undefined ? undefined : { ...instancePart(d), colorSetting: { hsv: { [key]: Math.round(n) } } };
        },
      );
    });
  }
  return [];
}
function thermostat(scope: Descriptor[]): Facet | undefined {
  const find = (t: string) => scope.find((d) => d.type === t && readable(d));
  const temp = find('temperatureSensor'),
    target = find('targetTemperature'),
    mode = find('mode'),
    run = find('thermostatRunningState');
  if (!temp || !target || !mode || !run || !canWrite(target, 'celsius') || !canWrite(mode, 'current')) {
    return;
  }
  const modes = ['off', 'heat', 'cool', 'auto'];
  const wireModes = new Map<string, string>();
  for (const raw of mode.values ?? []) {
    const normalized = raw.toLowerCase();
    if (modes.includes(normalized) && !wireModes.has(normalized)) {
      wireModes.set(normalized, raw);
    }
  }
  const allowed = modes.filter(value => wireModes.has(value));
  const range = fieldRange(target, 'celsius');
  if (!allowed.length || range?.min === undefined || range.max === undefined || range.min >= range.max) {
    return;
  }
  const choice = binding(mode, 'TargetHeatingCoolingState', 'current', (v) =>
    typeof v === 'string' && mode.values?.includes(v) && allowed.includes(v.toLowerCase()) ? modes.indexOf(v.toLowerCase()) : undefined,
  );
  choice.props = { validValues: allowed.map((v) => modes.indexOf(v)) };
  choice.write = (v) => {
    const m = typeof v === 'number' ? modes[v] : undefined;
    const raw = m === undefined ? undefined : wireModes.get(m);
    return raw === undefined ? undefined : { ...instancePart(mode), mode: { current: raw } };
  };
  const setpoint = binding(target, 'TargetTemperature', 'celsius', scalarNumber);
  setpoint.props = { minValue: range.min, maxValue: range.max, minStep: range.step ?? 0.1 };
  setpoint.write = (v) => {
    const celsius = fit(v, range);
    return celsius === undefined ? undefined : { ...instancePart(target), targetTemperature: { celsius } };
  };
  return {
    type: 'Thermostat',
    ...(target.instance === undefined ? {} : { subtype: 'instance:' + target.instance }),
    bindings: [
      binding(temp, 'CurrentTemperature', 'celsius', scalarNumber),
      setpoint,
      choice,
      binding(run, 'CurrentHeatingCoolingState', 'state', (v) =>
        v === 'IDLE' || v === 'FAN_ONLY' ? 0 : v === 'HEATING' ? 1 : v === 'COOLING' ? 2 : undefined,
      ),
      { type: 'TemperatureDisplayUnits', get: () => 0 },
    ],
  };
}

function irFacets(caps: Descriptor[], prefs: PartnerHapPreferences): Facet[] {
  return partnerIrButtons(caps, prefs).map(({ name, subtype, sequence }) => ({
    type: 'Switch',
    ...(subtype ? { subtype } : {}),
    suffix: name,
    bindings: [{
      type: 'On', get: () => false, momentary: true,
      write: (v) => buttonBool(v) ? (sequence.length === 1 ? sequence[0] : sequence) : undefined,
    }],
  }));
}
function facets(device: Device, caps: Descriptor[], prefs: PartnerHapPreferences, wattMeters?: ReadonlySet<string | undefined>): Facet[] {
  const result = [...caps.flatMap((d) => sensorFacets(d, caps)), ...irFacets(caps, prefs)];
  for (const d of caps) {
    if (!readable(d) || device.connection === 'IR') {
      continue;
    }
    const peers = caps.filter((x) => x.instance === d.instance && readable(x));
    if (d.type === 'targetTemperature') {
      const hvac = thermostat(peers);
      if (hvac) {
        result.push(hvac);
      }
    }
    if (d.type === 'siren') {
      result.push({
        type: 'Switch',
        subtype: 'siren:' + JSON.stringify(d.instance ?? null),
        suffix: 'Siren',
        bindings: [
          withWrite(binding(d, 'On', 'on', scalarBoolean), d, 'on', (v) => {
            const on = buttonBool(v);
            return on === undefined ? undefined : { ...instancePart(d), siren: { on } };
          }),
        ],
      });
    }
    if (d.type !== 'onOff' && d.type !== 'toggle') {
      continue;
    }
    const meter = peers.find((x) => x.type === 'energyMeter');
    const lights = d.type === 'onOff' ? peers.flatMap(lighting) : [];
    const fan = peers.find(x => x.type === 'fanSpeed' && canWrite(x, 'numeric'));
    const speedRange = fan && fieldRange(fan, 'numeric');
    const highestSpeed = speedRange?.max;
    const numericFan = fan && highestSpeed !== undefined && highestSpeed >= 1 && Number.isSafeInteger(highestSpeed) &&
      (speedRange?.min ?? 1) >= 1 && (speedRange?.min ?? 1) <= highestSpeed;
    const natural = d.type === 'toggle' ? 'Switch' : lights.length ? 'Lightbulb' : meter ? 'Outlet' : numericFan ? 'Fanv2' : 'Switch';
    const type =
      d.type === 'toggle'
        ? natural
        : (({ light: 'Lightbulb', outlet: 'Outlet', switch: 'Switch' } as const)[prefs.role as 'light' | 'outlet' | 'switch'] ??
          natural);
    const key =
      d.type === 'toggle'
        ? 'toggle:' + JSON.stringify(d.instance ?? null)
        : d.instance === undefined
          ? undefined
          : /^[1-6]$/.test(d.instance)
            ? 'power' + d.instance
            : 'instance:' + d.instance;
    const power = withWrite(binding(d, 'On', 'on', scalarBoolean), d, 'on', (v) => {
      const on = buttonBool(v);
      if (on === undefined) {
        return;
      }
      return d.type === 'onOff' ? { ...instancePart(d), onOff: { on } } : { ...instancePart(d), toggle: { on } };
    });
    if (type === 'Fanv2') {
      power.type = 'Active';
      power.get = (read) => bit(read(d, 'on'));
    }
    const bindings = type === 'Lightbulb' ? [power, ...lights] : [power];
    if (type === 'Fanv2' && fan && numericFan) {
      const max = highestSpeed;
      const min = speedRange?.min ?? 1;
      const rotation: Binding = { type: 'RotationSpeed', get: read => {
        if (read(d, 'on') === false) {
          return 0;
        }
        const speed = bounded(read(fan, 'numeric'), min, max);
        return speed === undefined ? undefined : Math.round((speed / max) * 100);
      } };
      bindings.push(
        withWrite(rotation, fan, 'numeric', (v) => {
          const pct = bounded(v, 0, 100);
          if (pct === undefined) {
            return;
          }
          if (pct === 0) {
            return canWrite(d, 'on') ? { ...instancePart(d), onOff: { on: false } } : undefined;
          }
          const numeric = fit(Math.max(min, Math.round((pct * max) / 100)), speedRange);
          return numeric === undefined ? undefined : { ...instancePart(fan), fanSpeed: { numeric } };
        }),
      );
    }
    if (type === 'Outlet' && meter && wattMeters?.has(d.instance)) {
      bindings.push(binding(meter, 'OutletInUse', 'powerWatts', value => {
        const watts = scalarNumber(value);
        return watts === undefined ? undefined : watts > 0;
      }));
    }
    result.push({
      type,
      ...(key === undefined ? {} : { subtype: key, suffix: prefs.channelNames?.[key] ?? d.instance ?? d.type }),
      bindings,
    });
  }
  return result;
}
export function supportsPartnerHap(device: Device, caps: Descriptor[], preferences: PartnerHapPreferences = {}): boolean {
  return facets(device, caps, preferences).length > 0;
}

export class PartnerHapAccessory {
  private reported: CapabilityState[] = [];
  private readonly wattMeters = new Set<string | undefined>();
  private available = false;
  private managed = new Set<Service>();
  private attached = new Map<Characteristic, Binding>();
  private adaptive: AdaptiveLightingController | undefined;
  private adaptiveService: Service | undefined;
  private adaptiveObserved: number | undefined;
  private readonly expectedTemperatures = new Map<number, number>();
  private readonly resets = new Map<Characteristic, ReturnType<typeof setTimeout>>();
  private signature = '';
  constructor(
    private readonly hap: API['hap'],
    private readonly accessory: PlatformAccessory,
    private readonly io: IO,
  ) {}

  private readonly read: Reader = (d, field) => {
    const state = this.reported.find((r) => r.instance === d.instance && Object.hasOwn(r, d.type));
    if (!state || state.readStatus !== undefined) {
      return undefined;
    }
    let value: unknown = state;
    for (const segment of [d.type, ...field.split('.')]) {
      if (!value || typeof value !== 'object' || !Object.hasOwn(value, segment)) {
        return undefined;
      }
      value = (value as Record<string, unknown>)[segment];
    }
    return value;
  };
  private error() {
    return new this.hap.HapStatusError(this.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  }
  private attach(service: Service, spec: Binding) {
    const type = (this.hap.Characteristic as unknown as Record<string, HCharacteristic>)[spec.type]!;
    const c = service.getCharacteristic(type);
    if (spec.props) {
      // HAP initializes optional numerics to generic defaults, outside some devices' declared range.
      c.value = null;
      c.setProps(spec.props);
    }
    const writable = !!spec.write;
    const otherPerms = c.props.perms.filter((v) => v !== this.hap.Perms.PAIRED_WRITE);
    const perms: CharacteristicProps['perms'] = writable ? [...otherPerms, this.hap.Perms.PAIRED_WRITE] : otherPerms;
    c.setProps({ perms })
      .onGet(() => {
        const value = this.available ? spec.get(this.read) : undefined;
        if (value === undefined) {
          throw this.error();
        }
        return value;
      })
      .removeOnSet();
    if (spec.write) {
      c.onSet(async (value) => {
        if (!this.available) {
          throw this.error();
        }
        if (spec.momentary && buttonBool(value) === false) {
          return;
        }
        const body = spec.write!(value);
        if (!body) {
          throw new this.hap.HapStatusError(this.hap.HAPStatus.INVALID_VALUE_IN_REQUEST);
        }
        if ('colorTemperature' in body && body.colorTemperature?.kelvin !== undefined && service === this.adaptiveService) {
          this.expectedTemperatures.set(body.colorTemperature.kelvin, Date.now() + 120_000);
        }
        try {
          if (Array.isArray(body)) {
            if (!this.io.commandSequence) {
              throw this.error();
            }
            await this.io.commandSequence(body);
          } else if ('capability' in body) {
            await this.io.command(body);
          } else {
            await this.io.control([body]);
          }
        } catch {
          throw this.error();
        }
        if (spec.momentary && this.attached.has(c)) {
          clearTimeout(this.resets.get(c));
          this.resets.set(
            c,
            setTimeout(() => {
              this.resets.delete(c);
              c.updateValue(false);
            }, 0),
          );
        }
      });
    }
    this.attached.set(c, spec);
  }
  update(
    device: Device,
    caps: Descriptor[],
    reported: CapabilityState[],
    available: boolean,
    preferences: PartnerHapPreferences = {},
    lastKnownReported: CapabilityState[] = reported,
  ) {
    this.reported = reported;
    this.available = available && !reported.some((s) => s.instance === undefined && s.onlineStatus?.online === false);
    // OutletInUse is optional. Remember which ports support watts, never the load value.
    for (const state of lastKnownReported) {
      if (state.readStatus === undefined && scalarNumber(state.energyMeter?.powerWatts) !== undefined) {
        this.wattMeters.add(state.instance);
      }
    }
    const signature = JSON.stringify([device, caps, preferences, [...this.wattMeters]]);
    const changed = signature !== this.signature;
    if (changed) {
      this.configure(device, caps, preferences);
      this.signature = signature;
    }
    this.observeAdaptive();
    this.publish();
    return changed;
  }
  private observeAdaptive() {
    const c = this.adaptiveService?.getCharacteristic(this.hap.Characteristic.ColorTemperature);
    const spec = c ? this.attached.get(c) : undefined;
    const mired = this.available ? spec?.get(this.read) : undefined;
    if (typeof mired !== 'number') {
      return;
    }
    for (const [temp, deadline] of this.expectedTemperatures) {
      if (deadline < Date.now()) {
        this.expectedTemperatures.delete(temp);
      }
    }
    const predicted = [...this.expectedTemperatures.keys()].some((k) => Math.abs(1000000 / k - mired) <= 1);
    if (
      this.adaptive?.isAdaptiveLightingActive() &&
      this.adaptiveObserved !== undefined &&
      mired !== this.adaptiveObserved &&
      !predicted
    ) {
      this.adaptive.disableAdaptiveLighting();
    }
    this.adaptiveObserved = mired;
  }
  private configure(device: Device, caps: Descriptor[], preferences: PartnerHapPreferences) {
    const C = this.hap.Characteristic;
    const title = preferences.displayName || device.name;
    this.accessory
      .getService(this.hap.Service.AccessoryInformation)
      ?.setCharacteristic(C.Manufacturer, 'Hejhome')
      .setCharacteristic(C.Model, 'Hejhome Partner Device')
      .setCharacteristic(C.SerialNumber, device.id);
    const next = new Set<Service>();
    // A restarted platform receives existing Service objects before any handlers are attached.
    const layout: Record<string, string[]> = this.accessory.context.partnerHapLayout ?? {};
    const nextLayout: Record<string, string[]> = {};
    const serviceId = (service: Service) => JSON.stringify([service.UUID, service.subtype || null]);
    const prev = this.attached;
    this.attached = new Map();
    let adaptive: Service | undefined;
    for (const facet of facets(device, caps, preferences, this.wattMeters)) {
      const ctor = this.hap.Service[facet.type] as HService;
      const name = facet.suffix ? title + ' ' + facet.suffix : title;
      const existing = this.accessory.services.find(
        (s) => s.UUID === ctor.UUID && (s.subtype || undefined) === (facet.subtype || undefined),
      );
      // HAP requires a subtype-less base to be inserted before its siblings, including restored ones.
      const siblings = !existing && !facet.subtype ? this.accessory.services.filter((s) => s.UUID === ctor.UUID && s.subtype) : [];
      for (const sibling of siblings) {
        this.accessory.removeService(sibling);
      }
      let service: Service;
      try {
        service = existing ?? this.accessory.addService(ctor, name, facet.subtype ?? '');
      } finally {
        for (const sibling of siblings) {
          this.accessory.addService(sibling);
        }
      }
      service.displayName = name;
      service.setCharacteristic(C.Name, name);
      if (preferences.displayName || facet.suffix) {
        if (!service.testCharacteristic(C.ConfiguredName)) {
          service.addOptionalCharacteristic(C.ConfiguredName);
        }
        service.setCharacteristic(C.ConfiguredName, name);
      }
      next.add(service);
      for (const b of facet.bindings) {
        this.attach(service, b);
      }
      if (
        preferences.adaptiveLighting &&
        facet.type === 'Lightbulb' &&
        facet.bindings.some((b) => b.type === 'ColorTemperature' && b.write) &&
        facet.bindings.some((b) => b.type === 'Brightness' && b.write) &&
        !facet.bindings.some((b) => b.type === 'Hue')
      ) {
        adaptive ??= service;
      }
      const prior = layout[serviceId(service)] ?? [];
      nextLayout[serviceId(service)] = service.characteristics.filter((c) => this.attached.has(c)).map((c) => c.UUID);
      for (const characteristic of [...service.characteristics]) {
        // v3 outlets can predate partnerHapLayout and still carry a load characteristic.
        const outletLoad = facet.type === 'Outlet' && characteristic.UUID === C.OutletInUse.UUID;
        if ((outletLoad || prev.has(characteristic) || prior.includes(characteristic.UUID)) && !this.attached.has(characteristic)) {
          characteristic.removeOnGet().removeOnSet();
          service.removeCharacteristic(characteristic);
        }
      }
    }
    if (this.adaptiveService !== adaptive) {
      this.clearAdaptive();
      if (adaptive) {
        this.adaptive = new this.hap.AdaptiveLightingController(adaptive);
        this.accessory.configureController(this.adaptive);
        this.adaptiveService = adaptive;
      }
    }
    for (const service of [...this.accessory.services]) {
      if (!next.has(service) && (this.managed.has(service) || Object.hasOwn(layout, serviceId(service)))) {
        this.accessory.removeService(service);
      }
    }
    this.managed = next;
    this.accessory.context.partnerHapLayout = nextLayout;
  }
  private publish() {
    for (const [characteristic, binding] of this.attached) {
      const value = this.available ? binding.get(this.read) : undefined;
      if (value !== undefined) {
        characteristic.updateValue(value);
      } else {
        characteristic.updateValue(this.error());
      }
    }
  }
  private clearAdaptive() {
    if (this.adaptive) {
      this.accessory.removeController(this.adaptive);
      this.adaptive = undefined;
      this.adaptiveService = undefined;
      this.adaptiveObserved = undefined;
      this.expectedTemperatures.clear();
    }
  }
  unavailable() {
    this.available = false;
    this.publish();
  }
  dispose() {
    this.available = false;
    this.clearAdaptive();
    for (const timer of this.resets.values()) {
      clearTimeout(timer);
    }
    this.resets.clear();
    for (const c of this.attached.keys()) {
      c.removeOnGet().removeOnSet();
    }
    this.attached.clear();
    this.wattMeters.clear();
    this.signature = '';
  }
}
