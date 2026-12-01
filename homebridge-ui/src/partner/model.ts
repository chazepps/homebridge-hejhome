import { createContext, useContext } from 'react';
import type { CapabilityDescriptor, CapabilityState, Device, Space } from '../../../src/partner/types.js';

export interface Account {
  id: string;
  name: string;
  enabled: boolean;
  linkedAccountId: string;
  pollIntervalSeconds?: number;
  spaceIds: string[];
}
export interface RuntimeDevice {
  effectivePowerSpec?: { activeWatts?: number; standbyWatts?: number };
  estimatedEnergyMWh?: number;
  estimatedPowerMilliwatts?: number;
  device: Device;
  descriptors: CapabilityDescriptor[];
  reported: CapabilityState[];
  lastKnownReported?: CapabilityState[];
  available: boolean;
  spaceIds: string[];
  lastPollAt?: string;
}
export interface RuntimeAccount {
  connectionId: string;
  linkedAccountId: string;
  status: 'initializing' | 'ready' | 'error' | 'disabled' | 'stopped';
  spaces: Space[];
  devices: RuntimeDevice[];
  inventoryComplete: boolean;
  lastSuccessAt?: string;
  nextAttemptAt?: string;
  errorStatus?: number;
}
export type Visibility = 'both' | 'hap' | 'matter' | 'hidden';
export type Role = '' | 'switch' | 'outlet' | 'light';
export interface Preference {
  powerSpec?: { activeWatts?: number; standbyWatts?: number } | null;
  visibility: Visibility;
  name?: string;
  role?: Role;
}
export interface Snapshot {
  migrationRevision?: string;
  revision: string;
  pollIntervalSeconds: number;
  accounts: Account[];
  preferences: Record<string, Preference>;
  runtime: { accounts: RuntimeAccount[] };
}
export type Translate = (ko: string, en: string) => string;
export const Language = createContext<Translate>((ko) => ko);
export const useT = () => useContext(Language);
export function identity(accountId: string, deviceId: string) {
  return JSON.stringify([accountId, deviceId]);
}
export function runtimeFor(snapshot: Snapshot, account: Account) {
  return snapshot.runtime.accounts.find(
    (row) => row.connectionId === account.id && row.linkedAccountId === account.linkedAccountId,
  );
}

export async function request<T>(route: string, body: object = {}): Promise<T> {
  return (await window.homebridge.request('/partner/' + route, body)) as T;
}
export function errorText(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }
  return '요청을 완료하지 못했습니다. / Request failed.';
}
export type Run = (action: () => Promise<void>, success?: string) => Promise<boolean>;
export type Write = (route: string, body: object, success?: string) => Promise<boolean>;
export interface Actions {
  run: Run;
  write: Write;
  busy: boolean;
}
