import type { PartnerDiagnostic } from './diagnostics.js';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { acquireStartupLock } from '../storage/fileLock.js';
import { PartnerClient } from './client.js';

export interface PartnerConnection {
  id: string;
  name: string;
  enabled: boolean;
  linkedAccountId: string;
  apiKey: string;
  pollIntervalSeconds?: number;
  spaceIds: string[];
}
export interface PartnerPreference {
  visibility: 'both' | 'hap' | 'matter' | 'hidden';
  powerSpec?: { activeWatts?: number; standbyWatts?: number } | null;
  name?: string;
  role?: 'switch' | 'outlet' | 'light';
}
export interface PartnerAccountSettings {
  revision: string;
  pollIntervalSeconds: number;
  accounts: PartnerConnection[];
  preferences: Record<string, PartnerPreference>;
}
export class PartnerSettingsError extends Error {}
const invalid = () => new PartnerSettingsError('설정값을 확인해 주세요.');
export function partnerInterval(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 15 || value > 3600) {
    throw invalid();
  }
  return value;
}
function accountName(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 100) {
    throw invalid();
  }
  return value.trim();
}
function spaceIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.some(id => typeof id !== 'string' || !id.length)) {
    throw invalid();
  }
  return [...new Set(value)] as string[];
}
export function validatePowerSpec(value: unknown): NonNullable<PartnerPreference['powerSpec']> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw invalid();
  }
  const result: NonNullable<PartnerPreference['powerSpec']> = {};
  for (const [key, watts] of Object.entries(value)) {
    if ((key !== 'activeWatts' && key !== 'standbyWatts') || typeof watts !== 'number' || !Number.isFinite(watts) || watts < 0 || watts > 1_000_000) {
      throw invalid();
    }
    result[key] = watts;
  }
  if (!Object.keys(result).length) {
    throw invalid();
  }
  return result;
}
export function getConnection(settings: PartnerAccountSettings, id: unknown): PartnerConnection {
  const connection = settings.accounts.find(account => account.id === id);
  if (!connection) {
    throw new PartnerSettingsError('연결 계정을 찾을 수 없습니다.');
  }
  return connection;
}
export function publicAccount(connection: PartnerConnection): Omit<PartnerConnection, 'apiKey'> {
  const { apiKey: _secret, ...summary } = connection;
  void _secret;
  return summary;
}
export function partnerPreferenceKey(connectionId: string, deviceId: string): string {
  return JSON.stringify([connectionId, deviceId]);
}
export function assertSettingsRevision(state: PartnerAccountSettings, revision: unknown): void {
  if (state.revision !== revision) {
    throw new PartnerSettingsError('다른 창에서 설정이 변경되었습니다. 새로고침한 뒤 다시 시도해 주세요.');
  }
}
function defaultSettings(): PartnerAccountSettings {
  return { revision: 'initial', pollIntervalSeconds: 60, accounts: [], preferences: {} };
}
export class PartnerAccountStore {
  readonly filePath: string;
  constructor(storagePath: string) {
    this.filePath = path.join(storagePath, 'hejhome', 'v4', 'accounts.json');
  }

  async load(): Promise<PartnerAccountSettings> {
    let content: string;
    try {
      content = await fs.readFile(this.filePath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return defaultSettings();
      }
      throw error;
    }
    // Fail closed on damaged files; an empty replacement would silently lose valid keys.
    try {
      const state = JSON.parse(content) as PartnerAccountSettings;
      if (!state || typeof state.revision !== 'string' || !Array.isArray(state.accounts) || !state.preferences
        || typeof state.preferences !== 'object' || state.accounts.some(account => !account.id || !account.apiKey || !account.linkedAccountId
        || typeof account.name !== 'string' || typeof account.enabled !== 'boolean' || !Array.isArray(account.spaceIds))) {
        throw invalid();
      }
      partnerInterval(state.pollIntervalSeconds);
      return state;
    } catch {
      throw new PartnerSettingsError('저장된 계정 설정을 읽지 못했습니다.');
    }
  }

  async withRevision<T>(revision: unknown, action: (current: PartnerAccountSettings) => Promise<T>): Promise<T> {
    const dir = path.dirname(this.filePath);
    await fs.mkdir(dir, { mode: 0o700, recursive: true });
    let release;
    for (let attempt = 0; attempt < 80 && !release; attempt++) {
      release = await acquireStartupLock(this.filePath + '.lock');
      if (!release) {
        await delay(25);
      }
    }
    if (!release) {
      throw new PartnerSettingsError('계정 설정을 저장하는 중입니다. 잠시 후 다시 시도해 주세요.');
    }
    try {
      const state = await this.load();
      assertSettingsRevision(state, revision);
      return await action(state);
    } finally {
      await release();
    }
  }

  async change(revision: unknown, edit: (state: PartnerAccountSettings) => void): Promise<void> {
    await this.withRevision(revision, async state => {
      const temporary = this.filePath + '.' + randomUUID();
      try {
        edit(state);
        state.revision = randomUUID();
        await fs.writeFile(temporary, JSON.stringify(state), { mode: 0o600, flag: 'wx' });
        await fs.rename(temporary, this.filePath);
      } finally {
        await fs.rm(temporary, { force: true });
      }
    });
  }

  async connect(revision: unknown, verified: VerifiedAccount, name: unknown, accountId?: string): Promise<void> {
    const label = accountName(name);
    await this.change(revision, state => {
      if (accountId) {
        const item = getConnection(state, accountId);
        if (verified.linkedAccountId !== item.linkedAccountId) {
          throw new PartnerSettingsError('기존 계정과 다른 헤이홈 계정입니다.');
        }
        item.apiKey = verified.apiKey;
        item.name = label;
      } else {
        if (state.accounts.some(a => a.linkedAccountId === verified.linkedAccountId || a.apiKey === verified.apiKey)) {
          throw new PartnerSettingsError('이미 연결된 계정입니다. 키 교체를 사용해 주세요.');
        }
        state.accounts.push({ id: randomUUID(), name: label, linkedAccountId: verified.linkedAccountId,
          apiKey: verified.apiKey, enabled: true, spaceIds: [] });
      }
    });
  }

  async updateAccount(revision: unknown, id: string, patch: Record<string, unknown>): Promise<void> {
    await this.change(revision, state => {
      const account = getConnection(state, id);
      if (patch.name !== undefined) {
        account.name = accountName(patch.name);
      }
      if (patch.enabled !== undefined) {
        if (typeof patch.enabled !== 'boolean') {
          throw invalid();
        }
        account.enabled = patch.enabled;
      }
      if (patch.pollIntervalSeconds === null) {
        delete account.pollIntervalSeconds;
      } else if (patch.pollIntervalSeconds !== undefined) {
        account.pollIntervalSeconds = partnerInterval(patch.pollIntervalSeconds);
      }
      if (patch.spaceIds !== undefined) {
        account.spaceIds = spaceIds(patch.spaceIds);
      }
    });
  }

  async remove(revision: unknown, id: string): Promise<void> {
    await this.change(revision, state => {
      getConnection(state, id);
      state.accounts = state.accounts.filter(a => a.id !== id);
      state.preferences = Object.fromEntries(Object.entries(state.preferences).filter(([key]) => JSON.parse(key)[0] !== id));
    });
  }

  async setPreference(revision: unknown, id: string, deviceId: string, payload: Record<string, unknown>): Promise<void> {
    if (!deviceId || typeof deviceId !== 'string' || !['both', 'hap', 'matter', 'hidden'].includes(String(payload.visibility))
      || (payload.role != null && !['switch', 'outlet', 'light'].includes(String(payload.role)))) {
      throw invalid();
    }
    const pref: PartnerPreference = { visibility: payload.visibility as PartnerPreference['visibility'] };
    if (payload.name) {
      pref.name = accountName(payload.name);
    }
    if (payload.role) {
      pref.role = payload.role as NonNullable<PartnerPreference['role']>;
    }
    await this.change(revision, state => {
      getConnection(state, id);
      const key = partnerPreferenceKey(id, deviceId);
      const current = state.preferences[key]?.powerSpec;
      const power = payload.powerSpec === undefined ? current : payload.powerSpec === null ? null : validatePowerSpec(payload.powerSpec);
      state.preferences[key] = { ...pref, ...(power === undefined ? {} : { powerSpec: power }) };
    });
  }
}

export interface VerifiedAccount { apiKey: string; linkedAccountId: string; username?: string }

export async function verifyPartnerKey(input: unknown, expectedId?: string,
  onDiagnostic?: (event: PartnerDiagnostic) => void): Promise<VerifiedAccount> {
  if (typeof input !== 'string' || !input.trim() || input.length > 4096 || /[\r\n]/.test(input)) {
    throw new PartnerSettingsError('유효한 API 키를 입력해 주세요.');
  }
  const apiKey = input.trim();
  const accounts = await new PartnerClient(apiKey, onDiagnostic ? { onDiagnostic } : undefined).listLinkedAccounts();
  if (!accounts.length) {
    throw new PartnerSettingsError('파트너 포털에서 헤이홈 계정을 먼저 연결해 주세요.');
  }
  const first = accounts[0];
  if (accounts.length !== 1 || !first || first.status !== 'AVAILABLE') {
    throw new PartnerSettingsError('연결된 계정 정보를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.');
  }
  if (expectedId !== undefined && first.id !== expectedId) {
    throw new PartnerSettingsError('기존 계정과 다른 헤이홈 계정입니다.');
  }
  return { apiKey, linkedAccountId: first.id, ...(first.username ? { username: first.username } : {}) };
}
