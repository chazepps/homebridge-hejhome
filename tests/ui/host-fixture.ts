// Test/preview host. Never imported by the production UI.
import type { Snapshot } from '../../homebridge-ui/src/partner/model';
export interface FixtureOptions {
  empty?: boolean;
  language?: string;
  theme?: string;
  configured?: boolean;
}
export function installUiHost(options: FixtureOptions = {}) {
  const host = new EventTarget();
  const account = { id: 'home', linkedAccountId: 'owner', name: '우리 집', enabled: true, spaceIds: [] };
  const plug = {
    device: { id: 'device', name: '거실 플러그', linkedAccountId: 'owner' },
    descriptors: [
      { type: 'onOff', access: 'READ_WRITE', writableFields: ['on'] },
      { type: 'energyMeter', access: 'READ' },
      { type: 'onlineStatus', access: 'READ' },
    ],
    reported: [{ onOff: { on: false } }, { energyMeter: { powerWatts: 0 } }, { onlineStatus: { online: true } }],
    available: true,
    spaceIds: ['house', 'room'],
  };
  const state: Snapshot = {
    revision: '1',
    pollIntervalSeconds: 60,
    accounts: options.empty ? [] : [account],
    preferences: {},
    runtime: {
      accounts: options.empty
        ? []
        : [
          {
            connectionId: 'home',
            linkedAccountId: 'owner',
            status: 'ready',
            spaces: [
              { id: 'house', name: '우리 집', type: 'HOME', linkedAccountId: 'owner' },
              { id: 'room', parentId: 'house', name: '거실', type: 'ROOM', linkedAccountId: 'owner' },
            ],
            devices: [plug],
            inventoryComplete: true,
          },
        ],
    },
  };
  const fixture = {
    state,
    blocks: options.configured
      ? [{ platform: 'Hejhome', _bridge: { username: 'fixture-bridge' } } as Record<string, unknown>]
      : [],
    calls: [] as Array<{ route: string; body: Record<string, unknown> }>,
    saves: 0,
    updates: 0,
  };
  Object.assign(window, { __partnerFixture: fixture });
  Object.assign(window, {
    homebridge: Object.assign(host, {
      i18nCurrentLang: async () => options.language ?? 'ko',
      userCurrentLightingMode: async () => options.theme ?? 'light',
      hideSpinner() {},
      disableSaveButton() {},
      fixScrollHeight() {},
      getPluginConfig: async () => structuredClone(fixture.blocks),
      updatePluginConfig: async (blocks: Record<string, unknown>[]) => {
        fixture.updates++;
        fixture.blocks = blocks;
      },
      savePluginConfig: async () => {
        fixture.saves++;
      },
      async request(route: string, body: Record<string, unknown> = {}) {
        const copy = structuredClone(body);
        delete copy.apiKey;
        if (copy.body && typeof copy.body === 'object' && 'passcode' in copy.body) {
          delete copy.body.passcode;
        }
        fixture.calls.push({ route, body: copy });
        if (route === '/partner/state') {
          return structuredClone(state);
        }
        if (route === '/partner/report') {
          return { version: '4.0.0-alpha.1', node: 'v22.13.0', platform: 'darwin', accounts: [{ status: 'ready', inventoryComplete: true }],
            devices: [{ account: 1, model: 'GKW-RC031', modelSource: 'legacy', available: true, capabilities: ['onOff'] }],
            deviceCount: 1, logs: ['2026-12-01T10:00:00.000Z · Cloud · GET · /v3/devices/states · ok · HTTP 200 · 42 ms'], warnings: [] };
        }
        if (route === '/partner/migration') {
          return { legacy: [], bindings: [] };
        }
        if (route === '/partner/verify') {
          if (body.apiKey === 'bad') {
            throw Error('API 키를 확인해 주세요.');
          }
          return {
            ticket: 'verified-ticket',
            linkedAccountId: body.accountId ? 'owner' : 'other-owner',
            username: 'fixture-user',
          };
        }
        if (body.revision !== state.revision) {
          throw Error('Stale revision');
        }
        if (route === '/partner/connect' && !body.accountId) {
          state.accounts.push({ ...account, id: 'other', linkedAccountId: 'other-owner', name: String(body.name) });
        }
        if (route === '/partner/settings') {
          state.pollIntervalSeconds = Number(body.pollIntervalSeconds);
        }
        if (route === '/partner/preference') {
          state.preferences[JSON.stringify([body.accountId, body.deviceId])] = { visibility: body.visibility as 'both' };
        }
        if (route === '/partner/control' || route === '/partner/command') {
          return { outcome: 'unconfirmed' };
        }
        if (route === '/partner/door') {
          return [];
        }
        if (route === '/partner/account') {
          const a = state.accounts.find((x) => x.id === body.accountId)!;
          if (typeof body.pollIntervalSeconds === 'number') {
            a.pollIntervalSeconds = body.pollIntervalSeconds;
          }
          if (body.pollIntervalSeconds === null) {
            delete a.pollIntervalSeconds;
          }
          if (typeof body.name === 'string') {
            a.name = body.name;
          }
          if (Array.isArray(body.spaceIds)) {
            a.spaceIds = body.spaceIds as string[];
          }
          if (typeof body.enabled === 'boolean') {
            a.enabled = body.enabled;
          }
        }
        if (route === '/partner/remove') {
          state.accounts = state.accounts.filter((a) => a.id !== body.accountId);
        }
        state.revision = String(Number(state.revision) + 1);
        return { ok: true };
      },
    }),
  });
}
declare global {
  interface Window {
    __partnerFixture: {
      state: Snapshot;
      blocks: Record<string, unknown>[];
      calls: Array<{ route: string; body: Record<string, unknown> }>;
      saves: number;
      updates: number;
    };
  }
}
