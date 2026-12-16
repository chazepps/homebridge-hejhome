import type { CapabilityCommand, CapabilityDescriptor, Device, DeviceCommandRequest, ValueRange } from './types.js';

export interface FieldRule {
  type: string;
  min?: number;
  max?: number;
  values?: string[];
}

// Writable leaves of CapabilityCommand in the official v3.0.0 wire schema.
export const controlFieldRules: Record<string, Record<string, FieldRule>> = {
  onOff: {
    'on': { type: 'boolean' },
  },
  brightness: {
    'percent': { type: 'integer', min: 0, max: 100 },
  },
  colorSetting: {
    'hsv.hue': { type: 'integer', min: 0, max: 360 },
    'hsv.saturation': { type: 'integer', min: 0, max: 100 },
    'hsv.value': { type: 'integer', min: 0, max: 100 },
  },
  mode: {
    'current': { type: 'string' },
  },
  toggle: {
    'on': { type: 'boolean' },
  },
  targetTemperature: {
    'celsius': { type: 'number' },
  },
  fanSpeed: {
    'level': { type: 'string', values: ['AUTO', 'LOW', 'MEDIUM', 'HIGH'] },
    'numeric': { type: 'integer', min: 1 },
  },
  siren: {
    'on': { type: 'boolean' },
    'volume': { type: 'string', values: ['MUTE', 'LOW', 'MEDIUM', 'HIGH'] },
    'visual': { type: 'boolean' },
    'maxDurationSeconds': { type: 'integer', min: 1 },
  },
  colorTemperature: {
    'kelvin': { type: 'integer' },
  },
  startUpOnOff: {
    'state': { type: 'string', values: ['ON', 'OFF', 'PREVIOUS'] },
  },
  presenceHoldTime: {
    'holdSeconds': { type: 'integer', min: 0 },
  },
  sensitivity: {
    'level': { type: 'integer', min: 0 },
  },
  autoOffTimer: {
    'timeoutSeconds': { type: 'integer', min: 0 },
  },
  soundVolume: {
    'level': { type: 'integer', min: 0 },
  },
  startUpLight: {
    'behavior': { type: 'string', values: ['DEFAULT', 'PREVIOUS', 'CUSTOM'] },
    'light.mode': { type: 'string', values: ['HSV', 'COLOR_TEMPERATURE'] },
    'light.brightnessPercent': { type: 'integer', min: 0, max: 100 },
    'light.kelvin': { type: 'integer' },
    'light.hsv.hue': { type: 'integer', min: 0, max: 360 },
    'light.hsv.saturation': { type: 'integer', min: 0, max: 100 },
    'light.hsv.value': { type: 'integer', min: 0, max: 100 },
  },
  pressMotion: {
    'pressPositionPercent': { type: 'integer', min: 0, max: 100 },
    'releasePositionPercent': { type: 'integer', min: 0, max: 100 },
    'holdSeconds': { type: 'integer', min: 0 },
    'pressAngleDegrees': { type: 'integer' },
    'forceFactor': { type: 'number' },
  },
  thresholdAlarmLimit: {
    'overTemperatureCelsius': { type: 'number' },
    'underTemperatureCelsius': { type: 'number' },
    'overHumidityPercent': { type: 'number', min: 0, max: 100 },
    'underHumidityPercent': { type: 'number', min: 0, max: 100 },
  },
};

export function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function invalid(): never {
  throw new Error('Unsupported Partners device control.');
}

function checkRange(value: number, { min, max, step }: ValueRange) {
  if ((min !== undefined && value < min) || (max !== undefined && value > max)) {
    invalid();
  }
  if (step !== undefined && step > 0) {
    const index = (value - (min ?? 0)) / step;
    if (Math.abs(index - Math.round(index)) > 1e-7) {
      invalid();
    }
  }
}

export function leaves(body: Record<string, unknown>, prefix = ''): Array<[string, unknown]> {
  return Object.entries(body).flatMap(([key, value]): Array<[string, unknown]> => {
    if (!key || key.includes('.') || ['__proto__', 'constructor', 'prototype'].includes(key)) {
      invalid();
    }
    const path = prefix ? prefix + '.' + key : key;
    if (record(value) && Object.keys(value).length) {
      return leaves(value, path);
    }
    return [[path, value]];
  });
}

export function isPartnerFieldWritable(descriptor: CapabilityDescriptor, field: string): boolean {
  if (!['READ_WRITE', 'WRITE'].includes(descriptor.access) || !Object.hasOwn(controlFieldRules, descriptor.type)) {
    return false;
  }
  const shape = controlFieldRules[descriptor.type]!;
  if (!Object.hasOwn(shape, field)) {
    return false;
  }
  return descriptor.writableFields === undefined ? Object.keys(shape).length === 1
    : descriptor.writableFields.some(path => path === field || field.startsWith(path + '.'));
}

function checkFields(type: string, body: Record<string, unknown>, descriptor: CapabilityDescriptor) {
  const fields = leaves(body);
  if (!fields.length || !Object.hasOwn(controlFieldRules, type)) {
    invalid();
  }
  for (const [key, value] of fields) {
    const rules = controlFieldRules[type]!;
    const rule = Object.hasOwn(rules, key) ? rules[key] : undefined;
    if (!rule || !isPartnerFieldWritable(descriptor, key)) {
      invalid();
    }
    if (rule.type === 'integer' ? !Number.isInteger(value) : typeof value !== rule.type) {
      invalid();
    }
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) {
        invalid();
      }
      checkRange(value, rule);
      checkRange(value, descriptor.fieldRanges?.[key] ?? descriptor.range ?? {});
    }
    if (typeof value === 'string') {
      const values = ['mode', 'fanSpeed'].includes(type) ? descriptor.values ?? rule.values : rule.values;
      if (!value || (values && !values.includes(value))) {
        invalid();
      }
    }
  }
  const has = (key: string) => fields.some(([name]) => name === key);
  const hsvComplete = (prefix: string) => ['hue', 'saturation', 'value'].every(k => has(prefix + '.' + k));
  if (type === 'fanSpeed' && fields.length !== 1) {
    invalid();
  }
  if (type === 'startUpLight') {
    if (body.behavior !== 'CUSTOM') {
      if (!has('behavior') || fields.length !== 1) {
        invalid();
      }
    } else if (!record(body.light) || (body.light.mode === 'HSV'
      ? !hsvComplete('light.hsv') || fields.length !== 5
      : body.light.mode !== 'COLOR_TEMPERATURE' || !has('light.kelvin') || !has('light.brightnessPercent') || fields.length !== 4)) {
      invalid();
    }
  }
}

export function validateControl(device: Device, descriptors: CapabilityDescriptor[], desired: CapabilityCommand[]) {
  if (!Array.isArray(desired) || !desired.length) {
    invalid();
  }
  const seen = new Set<string>();
  const types = new Set<string>();
  const readable: CapabilityCommand[] = [];
  for (const item of desired) {
    if (!record(item)) {
      invalid();
    }
    const keys = Object.keys(item).filter(key => key !== 'instance');
    const type = keys[0];
    if (keys.length !== 1 || !type) {
      invalid();
    }
    const id = JSON.stringify([type, item.instance]);
    if (seen.has(id)) {
      invalid();
    }
    seen.add(id);
    types.add(type);
    const desc = descriptors.find(d => d.type === type && d.instance === item.instance);
    const body: unknown = (item as Record<string, unknown>)[type];
    if (!desc || !['WRITE', 'READ_WRITE'].includes(desc.access) || !record(body)) {
      invalid();
    }
    checkFields(type, body, desc);
    if (desc.access === 'READ_WRITE') {
      readable.push(item);
    }
  }
  const ac = ['onOff', 'mode', 'targetTemperature', 'fanSpeed'];
  if (device.connection === 'IR' && descriptors.some(d => d.type === 'targetTemperature')
    && !ac.every(type => types.has(type))) {
    invalid();
  }
  return readable;
}

export function validateCommand(descriptors: CapabilityDescriptor[], body: DeviceCommandRequest) {
  if (!record(body) || Object.keys(body).some(key => !['capability', 'instance', 'command', 'arguments'].includes(key))) {
    invalid();
  }
  const desc = descriptors.find(d => d.type === body.capability && d.instance === body.instance);
  if (!desc?.commands?.includes(body.command)) {
    invalid();
  }
  if (body.capability === 'irKey' && body.command === 'SEND') {
    if (!body.arguments?.key || Object.keys(body.arguments).length !== 1 || !desc.values?.includes(body.arguments.key)) {
      invalid();
    }
    return;
  }
  if (body.arguments !== undefined || !(body.capability === 'filterState' && body.command === 'RESET'
    || body.capability === 'carbonMonoxideSensor' && body.command === 'SELF_TEST')) {
    invalid();
  }
}
