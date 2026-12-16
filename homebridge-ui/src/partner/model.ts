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
  capabilityRefreshFailed?: boolean;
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
export function restoreNavigationFocus(focus: () => void) {
  const origin = document.activeElement;
  requestAnimationFrame(() => {
    if (document.activeElement === origin || document.activeElement === document.body) {
      focus();
    }
  });
}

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
  return '요청을 완료하지 못했습니다.';
}
const englishErrors: Readonly<Record<string, string>> = {
  'Homebridge 연결을 확인하세요.': 'Check the Homebridge connection.',
  'Homebridge 실행 상태를 확인해 주세요.': 'Check that Homebridge is running.',
  '요청을 완료하지 못했습니다.': 'Request failed.',
  '요청 결과를 확인할 수 없습니다. 상태를 다시 조회해 주세요.': 'Could not verify the result. Refresh the device status.',
  '요청 값과 기기 지원 범위를 확인해 주세요.': 'Check the request values and what the device supports.',
  '요청 값을 확인해 주세요.': 'Check the request values.',
  'API 키를 확인해 주세요.': 'Check your API key.',
  '허용 IP와 접근 권한을 확인해 주세요.': 'Check allowed IP addresses and access permissions.',
  '대상을 찾을 수 없습니다.': 'The requested resource was not found.',
  '현재 기기 상태에서 요청을 적용할 수 없습니다.': 'The request is unavailable in the current device state.',
  '기기가 지원하지 않는 요청입니다.': 'This device does not support the request.',
  '호출 한도를 초과했습니다. 잠시 후 다시 시도해 주세요.': 'Rate limit exceeded. Try again in a moment.',
  '이미 실행 중인 설정 연결이 있습니다.': 'A settings session is already active.',
  '계정의 기기 목록을 갱신하지 못했습니다. 연결 상태를 확인해 주세요.': 'Could not update the device list. Check your connection.',
  '설정값을 확인해 주세요.': 'Check the settings values.',
  '연결 계정을 찾을 수 없습니다.': 'The linked account was not found.',
  '다른 창에서 설정이 변경되었습니다. 새로고침한 뒤 다시 시도해 주세요.': 'Settings changed in another window. Refresh and try again.',
  '저장된 계정 설정을 읽지 못했습니다.': 'Could not read the saved account settings.',
  '계정 설정을 저장하는 중입니다. 잠시 후 다시 시도해 주세요.': 'Account settings are being saved. Try again in a moment.',
  '기존 계정과 다른 헤이홈 계정입니다.': 'This Hejhome account differs from the existing account.',
  '이미 연결된 계정입니다. 키 교체를 사용해 주세요.': 'This account is already connected. Use Replace API key.',
  '유효한 API 키를 입력해 주세요.': 'Enter a valid API key.',
  '파트너 포털에서 헤이홈 계정을 먼저 연결해 주세요.': 'Link your Hejhome account in the Partners portal first.',
  '연결된 계정 정보를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.': 'Could not verify the linked account. Try again in a moment.',
  '기기 목록을 읽지 못했습니다.': 'Could not read the device list.',
  '이미 등록된 계정입니다. 키 교체를 사용해 주세요.': 'This account is already registered. Use Replace API key.',
  '계정 정보를 새로고침한 다음 API 키를 다시 확인해 주세요.': 'Refresh the account information and verify the API key again.',
  '선택한 공간을 확인할 수 없습니다.': 'Could not verify the selected space.',
  '계정에서 기기를 확인할 수 없습니다.': 'Could not find the device in this account.',
  '이 기기는 수동 전력 추정을 지원하지 않습니다.': 'This device does not support manual power estimation.',
};

export function translateError(message: string, t: Translate): string {
  const suffix = message.match(/ \(HTTP \d{3}\)$/)?.[0] ?? '';
  const text = message.slice(0, message.length - suffix.length);
  return t(text, Object.hasOwn(englishErrors, text) ? englishErrors[text]! : text) + suffix;
}

export type Run = (action: () => Promise<void>, success?: string) => Promise<boolean>;
export type Write = (route: string, body: object, success?: string) => Promise<boolean>;
export interface Actions {
  run: Run;
  write: Write;
  busy: boolean;
}
