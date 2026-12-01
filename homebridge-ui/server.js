import { HomebridgePluginUiServer, RequestError } from '@homebridge/plugin-ui-utils';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { watchFile, unwatchFile } from 'node:fs';
import path from 'node:path';
import { URL } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

import {
  PartnerAccountStore, PartnerSettingsError, assertSettingsRevision, getConnection, partnerInterval, publicAccount, verifyPartnerKey,
  partnerPreferenceKey, validatePowerSpec,
} from '../dist/partner/accounts.js';
import { publicPartnerError, sendPartnerRequest } from '../dist/partner/ui-rpc.js';
import { CAPABILITY_TYPES } from '../dist/partner/types.js';
import { diagnosticLimit, diagnosticTimestamp, formatPartnerDiagnostic } from '../dist/partner/diagnostics.js';
import { MigrationStore } from '../dist/partner/migration.js';
import { supportsPartnerEstimate, readPartnerEstimatedEnergy, partnerEnergyDeviceKey, partnerRatedPower } from '../dist/partner/estimated-energy.js';
import { migrationRoutes } from './partner-migration.js';

const SUCCESS = { ok: true };

function sameScope(account, snapshot) {
  return Array.isArray(snapshot.selectedSpaceIds)
    && JSON.stringify([...account.spaceIds].sort()) === JSON.stringify([...snapshot.selectedSpaceIds].sort());
}

async function legacyRatings(configPath, storagePath) {
  const ratings = new Map();
  if (!configPath) {
    return ratings;
  }
  let config;
  try {
    config = JSON.parse(await fs.readFile(configPath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') {
      return ratings;
    }
    throw error;
  }
  const devices = config.platforms?.find(p => p.platform === 'Hejhome')?.features?.devices;
  if (!devices || !Object.values(devices).some(preference => preference?.powerSpec)) {
    return ratings;
  }
  const bindings = (await new MigrationStore(storagePath).read()).filter(b => b.legacyId);
  for (const binding of bindings) {
    if (Object.hasOwn(devices, binding.legacyId) && devices[binding.legacyId].powerSpec) {
      try {
        const spec = validatePowerSpec(devices[binding.legacyId].powerSpec);
        ratings.set(JSON.stringify([binding.connectionId, binding.linkedAccountId, binding.deviceId]), spec);
      } catch { /* Malformed old settings cannot produce a usable estimate. */ }
    }
  }
  return ratings;
}

async function bindingRevision(directory) {
  try {
    return (await fs.stat(directory, { bigint: true })).mtimeNs.toString();
  } catch (error) {
    if (error.code === 'ENOENT') {
      return '0';
    }
    throw error;
  }
}

async function loadState(store, snapshotPath, storagePath, configPath, bindingDirectory) {
  let snapshot = { version: 1, accounts: [] };
  try {
    snapshot = JSON.parse(await fs.readFile(snapshotPath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw new PartnerSettingsError('기기 목록을 읽지 못했습니다.');
    }
  }
  const settings = await store.load();
  const accounts = settings.accounts.map(publicAccount);
  const rows = (snapshot.version === 1 && Array.isArray(snapshot.accounts) ? snapshot.accounts : []).filter(row =>
    accounts.some(account => account.enabled && account.id === row.connectionId && account.linkedAccountId === row.linkedAccountId && sameScope(account, row)));
  for (const row of rows) {
    const expectedPoll = Date.parse(row.nextAttemptAt ?? '');
    if (row.status === 'ready' && Number.isFinite(expectedPoll) && Date.now() > expectedPoll + 60_000) {
      // An abruptly stopped bridge can leave a previously healthy snapshot on disk.
      row.status = 'error';
      row.inventoryComplete = false;
      row.devices = row.devices.map(item => ({ ...item, available: false }));
    }
  }
  if (rows.some(row => row.devices.length)) {
    const inherited = await legacyRatings(configPath, storagePath);
    await Promise.all(rows.map(async row => {
      const rated = row.devices.filter(item => {
        if (item.device.linkedAccountId !== row.linkedAccountId || !supportsPartnerEstimate(item.device, item.descriptors)) {
          return false;
        }
        const spec = settings.preferences[partnerPreferenceKey(row.connectionId, item.device.id)]?.powerSpec;
        item.effectivePowerSpec = spec === undefined ? inherited.get(JSON.stringify([row.connectionId, row.linkedAccountId, item.device.id])) : spec;
        return !!item.effectivePowerSpec;
      });
      if (!rated.length) {
        return;
      }
      const energy = await readPartnerEstimatedEnergy(storagePath, row.connectionId, row.linkedAccountId);
      for (const item of rated) {
        const estimate = row.status === 'ready' && item.available ? partnerRatedPower(item, item.effectivePowerSpec) : null;
        if (typeof estimate === 'number') {
          item.estimatedPowerMilliwatts = estimate;
        }
        item.estimatedEnergyMWh = energy[partnerEnergyDeviceKey(item.device.id)];
      }
    }));
  }
  return {
    revision: settings.revision, migrationRevision: await bindingRevision(bindingDirectory),
    pollIntervalSeconds: settings.pollIntervalSeconds, preferences: settings.preferences, accounts, runtime: { version: 1, accounts: rows },
  };
}

const reportEvents = new Set([
  'Could not persist Partner runtime state.',
  'Matter accessory update failed.',
  'Partner platform startup failed.',
  'Could not start the local Partner settings service. Retrying.',
  'Could not load account settings or preserve cached accessory identities. Retrying.',
  'Accessory reconciliation failed. Retrying with the current inventory.',
  'Could not update a partner accessory. Retrying its publication.',
  'Estimated energy history is unavailable.',
  'Could not save estimated energy.',
]);
const reportCapabilities = new Set(CAPABILITY_TYPES);
const reportStatuses = new Set(['initializing', 'ready', 'error', 'disabled', 'stopped']);

async function recentReportLogs(storagePath) {
  let log;
  try {
    log = await fs.open(path.join(storagePath, 'homebridge.log'), 'r');
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'EACCES') {
      return [];
    }
    throw error;
  }
  try {
    const { size } = await log.stat();
    const buffer = Buffer.alloc(Math.min(size, 1024 * 1024));
    const { bytesRead } = await log.read(buffer, 0, buffer.length, size - buffer.length);
    const lines = buffer.subarray(0, bytesRead).toString('utf8').split('\n');
    if (size > buffer.length) {
      lines.shift();
    }
    const safe = [];
    for (const raw of lines) {
      const line = stripVTControlCharacters(raw).trim();
      const match = line.match(/^(?:\[([^\]]+)\]\s*)?\[Hejhome\]\s*(.+)$/);
      if (match && reportEvents.has(match[2])) {
        const stamp = match[1];
        safe.push(stamp && /^[0-9.,/: APMapm-]{8,40}$/.test(stamp) ? stamp + ' · ' + match[2] : match[2]);
      }
    }
    return safe.slice(-20);
  } finally {
    await log.close();
  }
}

function diagnosticModel(value) {
  return typeof value === 'string' && /^GK[A-Z0-9]{0,4}-[A-Z]{1,8}[0-9]{2,5}[A-Z0-9]{0,3}$/i.test(value) ? value : undefined;
}

async function issueDiagnostics(store, snapshotPath, storagePath, verificationDiagnostics) {
  const migration = new MigrationStore(storagePath);
  const [settings, snapshot, legacyCatalog, bindings, plugin, warnings] = await Promise.all([
    store.load(),
    fs.readFile(snapshotPath, 'utf8').then(JSON.parse).catch(() => ({ accounts: [] })),
    migration.listLegacy().catch(() => []),
    migration.read().catch(() => []),
    fs.readFile(new URL('../package.json', import.meta.url), 'utf8').then(JSON.parse),
    recentReportLogs(storagePath),
  ]);
  const accounts = Array.isArray(snapshot?.accounts) ? snapshot.accounts.filter(row =>
    settings.accounts.some(account => account.id === row.connectionId && account.linkedAccountId === row.linkedAccountId && sameScope(account, row)),
  ) : [];
  const legacy = new Map(legacyCatalog.filter(item => item.kind === 'device').map(item => [item.id, item]));
  const claimed = new Set(bindings.map(binding => binding.legacyId));
  const matchesById = new Map();
  for (const row of accounts) {
    for (const { device } of Array.isArray(row.devices) ? row.devices : []) {
      if (typeof device?.id === 'string') {
        matchesById.set(device.id, (matchesById.get(device.id) ?? 0) + 1);
      }
    }
  }
  const credentials = new Set(settings.accounts.flatMap(account => [account.apiKey, account.linkedAccountId, account.id]));
  const sharedMetadata = value => value && !credentials.has(value) ? value : undefined;
  const devices = accounts.flatMap((row, accountIndex) => (Array.isArray(row.devices) ? row.devices : []).map(item => {
    const id = item.device?.id;
    const binding = bindings.find(entry => entry.connectionId === row.connectionId &&
      entry.linkedAccountId === row.linkedAccountId && entry.deviceId === id);
    const exactMatch = item.device?.linkedAccountId === row.linkedAccountId && matchesById.get(id) === 1 && !claimed.has(id);
    const prior = legacy.get(binding ? binding.legacyId : exactMatch ? id : undefined);
    const cloudModel = diagnosticModel(item.device?.modelName) ?? diagnosticModel(item.device?.model);
    const model = sharedMetadata(cloudModel ?? diagnosticModel(prior?.modelName));
    const type = /^[A-Z][A-Za-z]{1,30}[0-9]{0,2}$/.test(prior?.deviceType ?? '') ? sharedMetadata(prior.deviceType) : undefined;
    return {
      account: accountIndex + 1,
      model,
      modelSource: model ? (cloudModel ? 'cloud' : 'legacy') : undefined,
      type,
      available: item.available === true,
      capabilityRefreshFailed: item.capabilityRefreshFailed === true,
      lastPollAt: diagnosticTimestamp(item.lastPollAt),
      capabilities: [...new Set((Array.isArray(item.descriptors) ? item.descriptors : [])
        .map(descriptor => descriptor?.type).filter(type => reportCapabilities.has(type)))].sort(),
    };
  }));
  const events = Array.isArray(snapshot?.diagnostics) ? snapshot.diagnostics.slice(-diagnosticLimit) : [];
  const logs = [...events, ...verificationDiagnostics].map(formatPartnerDiagnostic).filter(Boolean).sort().slice(-diagnosticLimit);
  return {
    version: /^\d+\.\d+\.\d+(?:-[a-z]+\.\d+)?(?:\+local\.\d+)?$/.test(plugin.version) ? plugin.version : '',
    node: process.version,
    platform: process.platform + '/' + process.arch,
    accounts: accounts.map(row => ({
      status: reportStatuses.has(row.status) ? row.status : 'unknown',
      inventoryComplete: row.inventoryComplete === true,
      lastSuccessAt: diagnosticTimestamp(row.lastSuccessAt),
      nextAttemptAt: diagnosticTimestamp(row.nextAttemptAt),
      httpStatus: Number.isInteger(row.errorStatus) && row.errorStatus >= 100 && row.errorStatus <= 599 ? row.errorStatus : undefined,
    })),
    devices: devices.slice(0, 100),
    deviceCount: devices.length,
    logs,
    warnings,
  };
}

export function partnerRoutes(storagePath, options = {}) {
  const store = new PartnerAccountStore(storagePath);
  const snapshotPath = path.join(storagePath, 'hejhome', 'v4', 'runtime.json');
  const bindingDirectory = new MigrationStore(storagePath).decisionsDirectory;
  const state = () => loadState(store, snapshotPath, storagePath, options.configPath, bindingDirectory);
  const verify = options.verify ?? verifyPartnerKey;
  const send = options.send ?? sendPartnerRequest;
  const verificationDiagnostics = [];
  const tickets = new Map();
  const timers = new Set();

  function forget(token) {
    const stored = tickets.get(token);
    if (stored) {
      clearTimeout(stored.timer);
      timers.delete(stored.timer);
      tickets.delete(token);
    }
  }
  async function relay(kind, payload) {
    return send(storagePath, { ...payload, kind });
  }
  return {
    files: [snapshotPath, store.filePath, bindingDirectory],
    close() {
      for (const timer of timers) {
        clearTimeout(timer);
      }
      timers.clear();
      tickets.clear();
    },
    routes: {
      '/partner/state': state,
      '/partner/report': () => issueDiagnostics(store, snapshotPath, storagePath, verificationDiagnostics),
      '/partner/verify': async ({ apiKey, accountId }) => {
        const settings = await store.load();
        const expectedId = accountId ? getConnection(settings, accountId).linkedAccountId : undefined;
        const credential = await verify(apiKey, expectedId, event => {
          verificationDiagnostics.push(event);
          if (verificationDiagnostics.length > diagnosticLimit) {
            verificationDiagnostics.shift();
          }
        });
        if (!accountId && settings.accounts.some(a => a.linkedAccountId === credential.linkedAccountId)) {
          throw new PartnerSettingsError('이미 등록된 계정입니다. 키 교체를 사용해 주세요.');
        }
        if (tickets.size >= 16) {
          forget(tickets.keys().next().value);
        }
        const ticket = randomUUID();
        const timer = setTimeout(() => forget(ticket), 300_000);
        timer.unref?.();
        timers.add(timer);
        tickets.set(ticket, { credential, accountId, revision: settings.revision, timer });
        return { ticket, linkedAccountId: credential.linkedAccountId, ...(credential.username ? { username: credential.username } : {}) };
      },
      '/partner/connect': async ({ ticket, accountId, name, revision }) => {
        const verified = tickets.get(ticket);
        if (!verified || verified.accountId !== accountId || verified.revision !== revision) {
          throw new PartnerSettingsError('계정 정보를 새로고침한 다음 API 키를 다시 확인해 주세요.');
        }
        forget(ticket);
        await store.connect(revision, verified.credential, name, accountId);
        return SUCCESS;
      },
      '/partner/account': async payload => {
        if (payload.spaceIds !== undefined) {
          const current = await state();
          assertSettingsRevision(current, payload.revision);
          const spaces = current.runtime.accounts.find(entry => entry.connectionId === payload.accountId)?.spaces ?? [];
          const previous = getConnection(current, payload.accountId).spaceIds;
          if (!Array.isArray(payload.spaceIds) || payload.spaceIds.some(id => !previous.includes(id) && !spaces.some(space => space.id === id))) {
            throw new PartnerSettingsError('선택한 공간을 확인할 수 없습니다.');
          }
        }
        await store.updateAccount(payload.revision, payload.accountId, payload);
        return SUCCESS;
      },
      '/partner/remove': async ({ accountId, revision }) => {
        await store.remove(revision, accountId);
        return SUCCESS;
      },
      '/partner/settings': async ({ revision, pollIntervalSeconds }) => {
        await store.change(revision, settings => {
          settings.pollIntervalSeconds = partnerInterval(pollIntervalSeconds);
        });
        return SUCCESS;
      },
      '/partner/preference': async payload => {
        const current = await state();
        assertSettingsRevision(current, payload.revision);
        const entry = current.runtime.accounts.find(a => a.connectionId === payload.accountId);
        const item = entry?.devices.find(row => row.device.id === payload.deviceId && row.device.linkedAccountId === entry.linkedAccountId);
        if (!item) {
          throw new PartnerSettingsError('계정에서 기기를 확인할 수 없습니다.');
        }
        if (payload.powerSpec != null && !supportsPartnerEstimate(item.device, item.descriptors)) {
          throw new PartnerSettingsError('이 기기는 수동 전력 추정을 지원하지 않습니다.');
        }
        await store.setPreference(payload.revision, payload.accountId, payload.deviceId, payload);
        return SUCCESS;
      },
      ...Object.fromEntries(['refresh', 'control', 'command', 'door'].map(kind => ['/partner/' + kind, payload => relay(kind, payload)])),
      ...migrationRoutes(storagePath, state),
    },
  };
}

class PartnerUiServer extends HomebridgePluginUiServer {
  constructor() {
    super();
    const service = partnerRoutes(this.homebridgeStoragePath, { configPath: this.homebridgeConfigPath });
    for (const [route, handle] of Object.entries(service.routes)) {
      this.onRequest(route, async (payload = {}) => {
        try {
          return await handle(payload);
        } catch (error) {
          const detail = publicPartnerError(error);
          throw new RequestError(detail, { detail });
        }
      });
    }
    const notify = () => this.pushEvent('partner-updated', {});
    for (const file of service.files) {
      watchFile(file, { persistent: false, interval: 1250 }, notify);
    }
    process.once('exit', () => {
      service.close();
      for (const file of service.files) {
        unwatchFile(file, notify);
      }
    });
    this.ready();
  }
}

new PartnerUiServer();
