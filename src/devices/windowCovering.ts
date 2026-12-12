import type { HejDeviceState } from '../types.js';

export const COVERING_FIELDS = ['percentState', 'percentControl', 'workState'] as const;

export function coveringPercent(value: unknown): number | undefined {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim()))) {
    return undefined;
  }
  const percent = Number(value);
  return Number.isFinite(percent) && percent >= 0 && percent <= 100 ? percent : undefined;
}

export function coveringWorkState(value: unknown): 'open' | 'close' | 'stop' | undefined {
  switch (workStateToken(value)) {
    case 'open':
    case 'opening':
      return 'open';
    case 'close':
    case 'closing':
      return 'close';
    case 'stop':
    case 'stopped':
      return 'stop';
    default:
      return undefined;
  }
}

function workStateToken(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim().toLowerCase() : undefined;
}

function rawCoveringWorkState(state: HejDeviceState | null | undefined): unknown {
  return coveringWorkState(state?.workState) === undefined ? state?.work_state : state?.workState;
}

export function coveringDirectionEndpoint(state: HejDeviceState | null | undefined): 0 | 100 | undefined {
  const direction = workStateToken(rawCoveringWorkState(state));
  return direction === 'open' ? 100 : direction === 'close' ? 0 : undefined;
}

export function readCoveringState(state: HejDeviceState | null | undefined) {
  return {
    percentState: coveringPercent(state?.percentState),
    percentControl: coveringPercent(state?.percentControl),
    workState: coveringWorkState(rawCoveringWorkState(state)),
  };
}
