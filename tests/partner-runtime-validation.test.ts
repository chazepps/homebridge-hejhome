import { describe, expect, it } from 'vitest';
import { validateCommand, validateControl } from '../src/partner/runtime-validation.js';
import type { CapabilityCommand } from '../src/partner/types.js';

const lamp = { id: 'lamp', name: 'lamp', linkedAccountId: 'user' };

describe('partner control authorization', () => {
  it('allows partial HSV updates only on writable fields, respecting per-field ranges and steps', () => {
    const descriptor = { type: 'colorSetting', access: 'READ_WRITE', writableFields: ['hsv.hue'], fieldRanges: { 'hsv.hue': { min: 10, max: 320, step: 2 } } };
    const desired = [{ colorSetting: { hsv: { hue: 12 } } }];
    expect(validateControl(lamp, [descriptor], desired)).toEqual(desired);
    for (const hsv of [{ hue: 11 }, { hue: 330 }, { saturation: 0 }]) {
      expect(() => validateControl(lamp, [descriptor], [{ colorSetting: { hsv } }])).toThrow();
    }
  });
  it('fails closed for multi-field descriptors without writableFields and accepts the one-leaf exception', () => {
    expect(() => validateControl(lamp, [{ type: 'siren', access: 'READ_WRITE' }], [{ siren: { volume: 'HIGH' } }])).toThrow();
    expect(() => validateControl(lamp, [{ type: 'onOff', access: 'READ_WRITE', writableFields: [] }], [{ onOff: { on: true } }])).toThrow();
    expect(validateControl(lamp, [{ type: 'onOff', access: 'READ_WRITE' }], [{ onOff: { on: false } }])).toHaveLength(1);
  });
  it('requires the descriptor to list a supported instantaneous command and key', () => {
    const d = { type: 'irKey', access: 'WRITE', commands: ['SEND'], values: ['power'] };
    expect(() => validateCommand([d], { capability: 'irKey', command: 'SEND', arguments: { key: 'power' } })).not.toThrow();
    expect(() => validateCommand([d], { capability: 'irKey', command: 'SEND', arguments: { key: 'Power' } })).toThrow();
    const filter = { type: 'filterState', access: 'READ', commands: ['RESET'] };
    expect(() => validateCommand([filter], { capability: 'filterState', command: 'RESET' })).not.toThrow();
  });
  it('enforces complete IR air conditioner requests and matching capability instances', () => {
    const descriptors = [
      { type: 'onOff', access: 'WRITE' }, { type: 'mode', access: 'WRITE', values: ['cool'] },
      { type: 'targetTemperature', access: 'WRITE' }, { type: 'fanSpeed', access: 'WRITE', writableFields: ['level'], values: ['AUTO'] },
    ];
    const ac = { ...lamp, connection: 'IR' };
    const desired: CapabilityCommand[] = [{ onOff: { on: true } }, { mode: { current: 'cool' } },
      { targetTemperature: { celsius: 20 } }, { fanSpeed: { level: 'AUTO' } }];
    expect(validateControl(ac, descriptors, desired)).toEqual([]);
    expect(() => validateControl(ac, descriptors, desired.slice(1))).toThrow();
    expect(() => validateControl(ac, descriptors, [{ instance: 'other', onOff: { on: true } }, ...desired.slice(1)])).toThrow();
  });
});
