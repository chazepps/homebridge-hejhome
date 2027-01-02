import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import fs from 'node:fs/promises';
import { unwatchFile } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { PartnerUiRpcServer, sendPartnerRequest, createPartnerUiRpcServer } from '../src/partner/ui-rpc.js';
import { PartnerAccountStore } from '../src/partner/accounts.js';
import type { PartnerRuntime } from '../src/partner/runtime.js';

const host = vi.hoisted(() => ({ storage: '' }));
vi.mock('@homebridge/plugin-ui-utils', () => ({
  HomebridgePluginUiServer: class {
    homebridgeStoragePath = host.storage;
    onRequest() {}
    ready() {}
    pushEvent() {}
  },
  RequestError: class extends Error {},
}));

let exits: Set<(...args: unknown[]) => void>;
beforeEach(async () => {
  host.storage = await fs.mkdtemp(path.join(os.tmpdir(), 'partners-ui-'));
  exits = new Set(process.rawListeners('exit'));
});
afterEach(async () => {
  for (const listener of process.rawListeners('exit')) {
    if (!exits.has(listener)) {
      process.removeListener('exit', listener);
    }
  }
  for (const file of ['accounts.json', 'runtime.json']) {
    unwatchFile(path.join(host.storage, 'hejhome/v4', file));
  }
  unwatchFile(path.join(host.storage, 'hejhome/partner-migration/bindings'));
  await fs.rm(host.storage, { recursive: true, force: true });
});
test('private endpoint returns results and sanitizes failures without leaking payloads', async () => {
  const server = new PartnerUiRpcServer(host.storage, async request => {
    if (request.kind === 'fail') {
      throw new Error('private-device-and-pin');
    }
    return { instance: request.accountId };
  });
  await server.start();
  try {
    const req = { accountId: 'connection-a', revision: '1', kind: 'read' };
    expect(await sendPartnerRequest(host.storage, req)).toEqual({ instance: req.accountId });
    await expect(sendPartnerRequest(host.storage, { ...req, kind: 'fail' })).rejects.toThrow('요청 결과');
  } finally {
    await server.stop();
  }
  await expect(fs.stat(path.join(host.storage, 'hejhome/v4/rpc.json'))).rejects.toMatchObject({ code: 'ENOENT' });
});
test('verification ticket is single-use, revision-bound and never exposes key material', async () => {
  const { partnerRoutes } = await import('../homebridge-ui/server.js');
  const verify = vi.fn(async (apiKey: string) => ({ apiKey, linkedAccountId: 'owner' }));
  const api = partnerRoutes(host.storage, { verify });
  const call = (name: string, payload: object = {}) => api.routes['/partner/' + name](payload);
  try {
    const ticket = await call('verify', { apiKey: 'private-credential' });
    expect(JSON.stringify(ticket)).not.toContain('private-credential');
    await call('connect', { revision: 'initial', name: '가족 계정', ticket: ticket.ticket });
    await expect(call('connect', { revision: 'initial', name: '가족 계정', ticket: ticket.ticket })).rejects.toThrow();
    const state = await call('state');
    expect(JSON.stringify(state)).not.toContain('private-credential');
    const id = state.accounts[0].id;
    await fs.writeFile(api.files[0], JSON.stringify({ version: 1, accounts: [
      { connectionId: id, linkedAccountId: 'foreign-owner', selectedSpaceIds: [], devices: ['foreign-device'] },
      { connectionId: id, linkedAccountId: 'owner', selectedSpaceIds: ['previous-scope'], devices: ['previous-device'] },
      { connectionId: id, linkedAccountId: 'owner', selectedSpaceIds: [], devices: [] },
    ] }));
    expect((await call('state')).runtime.accounts).toHaveLength(1);
    await call('account', { revision: state.revision, accountId: id, enabled: false });
    expect((await call('state')).runtime.accounts).toEqual([]);
  } finally {
    api.close();
  }
});
test('door actions match advertised commands and resolve recorded statuses without forwarding a PIN to logs', async () => {
  const store = new PartnerAccountStore(host.storage);
  await store.connect('initial', { linkedAccountId: 'owner', apiKey: 'test' }, '집');
  const settings = await store.load();
  const grant = { accountId: settings.accounts[0]!.id, deviceId: 'lock', kind: 'door', revision: settings.revision };
  const create = vi.fn(async () => ({ id: 'p1', status: 'CREATING', passcode: '109876' }));
  const runtime = { withDevice: vi.fn((_a, _d, callback) => callback({ createPasscode: create },
    { descriptors: [{ type: 'passcodeManagement', access: 'READ_WRITE', commands: ['CREATE'] }] })) };
  const server = createPartnerUiRpcServer(host.storage, runtime as unknown as PartnerRuntime);
  await server.start();
  try {
    const args = { name: '친구', passcode: '109876', type: 'ONE_TIME' };
    expect(await sendPartnerRequest(host.storage, { ...grant, operation: 'createPasscode', body: args })).toEqual({ id: 'p1', status: 'CREATING' });
    expect(create).toHaveBeenCalledWith('lock', args);
    await expect(sendPartnerRequest(host.storage, { ...grant, operation: 'deletePasscode', passcodeId: 'p1' })).rejects.toThrow();
    await expect(sendPartnerRequest(host.storage, { ...grant, revision: 'stale', operation: 'createPasscode', body: args })).rejects.toThrow();
    expect(create).toHaveBeenCalledTimes(1);
  } finally {
    await server.stop();
  }
});
test('configured estimates are separated from metered devices and suppress instantaneous power when state goes stale', async () => {
  const { partnerRoutes } = await import('../homebridge-ui/server.js');
  const api = partnerRoutes(host.storage);
  const store = new PartnerAccountStore(host.storage);
  await store.connect('initial', { linkedAccountId: 'owner', apiKey: 'key' }, '집');
  const settings = await store.load();
  const id = settings.accounts[0]!.id;
  const row = { device: { id: 'lamp', linkedAccountId: 'owner', name: '거실' }, spaceIds: [], reported: [{ onOff: { on: true } }],
    descriptors: [{ type: 'onOff', access: 'READ_WRITE' }], available: true };
  const account = { status: 'ready', connectionId: id, linkedAccountId: 'owner', selectedSpaceIds: [],
    nextAttemptAt: new Date(Date.now() + 60_000).toISOString(), devices: [row] };
  const putSnapshot = () => fs.writeFile(api.files[0], JSON.stringify({ version: 1, accounts: [account] }));
  const preference = { revision: settings.revision, accountId: id, deviceId: 'lamp', visibility: 'both', powerSpec: { activeWatts: 40, standbyWatts: 0 } };
  try {
    await putSnapshot();
    await api.routes['/partner/preference'](preference);
    const live = (await api.routes['/partner/state']()).runtime.accounts[0].devices[0];
    expect(live.estimatedPowerMilliwatts).toBe(40000);
    expect(live.reported).toEqual(row.reported);
    account.nextAttemptAt = new Date(Date.now() - 180_000).toISOString();
    await putSnapshot();
    const stale = (await api.routes['/partner/state']()).runtime.accounts[0];
    expect(stale.status).toBe('error');
    expect(stale.devices[0].available).toBe(false);
    expect(stale.devices[0].estimatedPowerMilliwatts).toBeUndefined();
    row.descriptors.push({ type: 'energyMeter', access: 'READ' });
    await putSnapshot();
    await expect(api.routes['/partner/preference']({ ...preference, revision: (await store.load()).revision })).rejects.toThrow('전력 추정');
  } finally {
    api.close();
  }
});

test('binding revision tracks a durable migration without changing the account settings revision', async () => {
  const { partnerRoutes } = await import('../homebridge-ui/server.js');
  const { MigrationStore } = await import('../src/partner/migration.js');
  const store = new MigrationStore(host.storage);
  const api = partnerRoutes(host.storage);
  try {
    const before = await api.routes['/partner/state']();
    expect(api.files).toContain(store.decisionsDirectory);
    await store.bind({ connectionId:'home', linkedAccountId:'owner', deviceId:'device', legacyId:null });
    const after = await api.routes['/partner/state']();
    expect(after.revision).toBe(before.revision);
    expect(after.migrationRevision).not.toBe(before.migrationRevision);
    expect((await api.routes['/partner/state']()).migrationRevision).toBe(after.migrationRevision);
  } finally {
    api.close();
  }
});


test('migration refuses stale views both before and after live device verification', async () => {
  const { migrationRoutes } = await import('../homebridge-ui/partner-migration.js');
  const store = new PartnerAccountStore(host.storage);
  await store.connect('initial', { linkedAccountId: 'owner', apiKey: 'test-key' }, '집');
  const settings = await store.load();
  const account = settings.accounts[0]!;
  const request = { connectionId: account.id, deviceId: 'device', legacyId: null, revision: settings.revision };
  const verify = vi.fn(async () => {
    await store.updateAccount(settings.revision, account.id, { enabled: false });
  });
  const routes = migrationRoutes(host.storage, () => store.load(), verify);
  await expect(routes['/partner/migrate']({ ...request, revision: 'stale' })).rejects.toThrow('새로고침');
  expect(verify).not.toHaveBeenCalled();
  await expect(routes['/partner/migrate'](request)).rejects.toThrow('새로고침');
  expect(verify).toHaveBeenCalledTimes(1);
  await expect(routes['/partner/migration']()).resolves.toMatchObject({ bindings: [] });
});

test('issue diagnostics match cached models and include only sanitized cloud outcomes', async () => {
  const store = new PartnerAccountStore(host.storage);
  await store.connect('initial', { apiKey: 'secret-key', linkedAccountId: 'owner' }, 'Private account');
  const { accounts: [account] } = await store.load();
  const { MigrationStore } = await import('../dist/partner/migration.js');
  await new MigrationStore(host.storage).recordRestored('hap', {
    displayName: 'Private room', UUID: 'secret-uuid',
    context: { device: { id: 'secret-device', modelName: 'GKW-RC031', deviceType: 'RelayController' } },
  });
  const at = '2026-12-01T10:00:00.000Z';
  const event = { at, route: 'devices/:device/control', method: 'POST', status: 429, durationMs: 37,
    outcome: 'http-error', retryAfterMs: 1000, apiCode: 'secret-api-code', body: 'secret-key' };
  await fs.writeFile(path.join(host.storage, 'hejhome/v4/runtime.json'), JSON.stringify({
    diagnostics: [event, { ...event, route: 'devices/secret-device/state' }],
    accounts: [{
      connectionId: account!.id, linkedAccountId: 'owner', selectedSpaceIds: [], status: 'error', lastSuccessAt: at, errorStatus: 429,
      devices: [{
        device: { id: 'secret-device', name: 'Private home', linkedAccountId: 'owner' }, available: false,
        lastPollAt: at, capabilityRefreshFailed: true,
        descriptors: [{ type: 'onOff', instance: 'secret-instance' }, { type: 'secret-unknown-capability' }],
      }, {
        device: { id: 'secret-new-id', model: 'GKZ-MO021', linkedAccountId: 'owner' },
        available: true, descriptors: [{ type: 'motionSensor' }],
      }],
    }],
  }));
  await fs.writeFile(path.join(host.storage, 'homebridge.log'), [
    '[Hejhome] Partner platform startup failed.',
    ...Array.from({ length: 55 }, () => '[Homebridge UI] [@homebridge-plugins/homebridge-hejhome] Incoming Request: /partner/state'),
    '[Hejhome] Login private@domain.test key=secret-key',
    '[Hejhome] Matter accessory update failed. secret-device',
  ].join('\n'));
  const { partnerRoutes } = await import('../homebridge-ui/server.js');
  const report = await partnerRoutes(host.storage).routes['/partner/report']();
  expect(report.accounts).toEqual([{ status: 'error', inventoryComplete: false, lastSuccessAt: at, httpStatus: 429 }]);
  expect(report.devices).toMatchObject([
    { account: 1, model: 'GKW-RC031', modelSource: 'legacy', type: 'RelayController', available: false,
      lastPollAt: at, capabilityRefreshFailed: true, capabilities: ['onOff'] },
    { account: 1, model: 'GKZ-MO021', modelSource: 'cloud', available: true, capabilities: ['motionSensor'] },
  ]);
  expect(report.logs).toEqual([at + ' · Cloud · POST · /v3/devices/:device/control · http-error · HTTP 429 · 37 ms · Retry-After 1000 ms']);
  expect(report.warnings).toEqual(['Partner platform startup failed.']);
  expect(JSON.stringify(report)).not.toMatch(/secret-|Private|private@|owner|\/partner\/state/);
});
