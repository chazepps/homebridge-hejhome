import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MigrationStore, resolvePartnerIdentity } from '../src/partner/migration.js';

const target = { connectionId: 'local-A', linkedAccountId: 'account-A', deviceId: 'new-id' };
const snapshotDevice = { id: 'old-id', name: 'Desk plug', deviceType: 'Plug', modelName: 'EP2-H' };

describe('partner accessory migration', () => {
  let dir: string;
  let store: MigrationStore;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hejhome-v4-migration-'));
    store = new MigrationStore(dir);
  });
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  async function restoreDevice(id = 'old-id') {
    await store.recordRestored('hap', { UUID: 'old-hap-uuid', displayName: 'Desk plug', context: { device: { ...snapshotDevice, id } } });
  }

  it('never matches names or even identical legacy IDs before user confirmation', async () => {
    await restoreDevice(target.deviceId);
    const legacy = await store.listLegacy();
    expect(resolvePartnerIdentity(target, legacy, [])).toEqual({ kind: 'hold' });
    const binding = await store.bind({ ...target, legacyId: target.deviceId });
    expect(resolvePartnerIdentity(target, legacy, [binding])).toEqual({
      kind: 'adopt', legacyId: target.deviceId, hap: target.deviceId, matter: 'hejhome:matter:' + target.deviceId,
    });
  });

  it('uses the previous UUID seeds for differently named IDs and reads bindings after restart', async () => {
    await restoreDevice();
    await store.bind({ ...target, legacyId: 'old-id' });
    const restarted = new MigrationStore(dir);
    expect(resolvePartnerIdentity(target, await restarted.listLegacy(), await restarted.read())).toEqual({
      kind: 'adopt', legacyId: 'old-id', hap: 'old-id', matter: 'hejhome:matter:old-id',
    });
    expect(resolvePartnerIdentity({ ...target, linkedAccountId: 'different-link' }, await store.listLegacy(), await store.read()).kind).toBe('new');
  });

  it('explicit new registration is permanent, and accounts and relinks get distinct seeds', async () => {
    await restoreDevice();
    await store.bind({ ...target, legacyId: null });
    const seeds = (request: typeof target) => resolvePartnerIdentity(request, [], []);
    const result = resolvePartnerIdentity(target, await store.listLegacy(), await store.read());
    expect(result).toEqual(seeds(target));
    expect(result.kind).toBe('new');
    expect(seeds({ ...target, connectionId: 'other-home' })).not.toEqual(result);
    expect(seeds({ ...target, linkedAccountId: 'other-link' })).not.toEqual(result);
    await expect(store.bind({ ...target, legacyId: 'old-id' })).rejects.toThrow('permanent');
  });

  it('imports unsupported models, scenes and snapshot metadata without state or credentials', async () => {
    await fs.mkdir(path.join(dir, 'hejhome'));
    await fs.writeFile(path.join(dir, 'hejhome', 'devices-snapshot.json'), JSON.stringify({
      ownerFingerprint: 'private', families: [{ devices: [
        { ...snapshotDevice, id: 'curtain', deviceType: 'Curtain', deviceState: { hidden: 'sample' } },
        { ...snapshotDevice, id: 'star', modelName: 'GKW-SL241' },
      ] }],
    }));
    await store.recordRestored('matter', { UUID: 'x', displayName: 'Curtain', context: { deviceId: 'curtain' } });
    await store.recordRestored('matter', { UUID: 'y', displayName: 'Night', context: { scene: { familyId: 2, sceneId: 'night' } } });
    await store.recordRestored('matter', { UUID: 'z', displayName: 'Already v4', context: { partner: target, deviceId: 'v4' } });
    const legacy = await store.listLegacy();
    expect(legacy).toHaveLength(3);
    expect(legacy.every(item => !item.eligible)).toBe(true);
    expect(JSON.stringify(legacy)).not.toMatch(/private|deviceState|sample|Already v4/);
    expect(resolvePartnerIdentity(target, legacy, []).kind).toBe('new');
    await expect(store.bind({ ...target, legacyId: 'curtain' })).rejects.toThrow('unavailable');
    await expect(store.bind({ ...target, legacyId: 'missing' })).rejects.toThrow('unavailable');
  });

  it('one of two accounts can adopt a given accessory and repeated confirmation is idempotent', async () => {
    await restoreDevice();
    const first = { ...target, legacyId: 'old-id' };
    const second = { ...first, connectionId: 'local-B' };
    const result = await Promise.allSettled([store.bind(first), new MigrationStore(dir).bind(second)]);
    expect(result.filter(record => record.status === 'fulfilled')).toHaveLength(1);
    const [winner] = await store.read();
    expect(winner).toBeDefined();
    await expect(store.bind(winner!)).resolves.toEqual(winner);
    expect(await store.read()).toEqual([winner]);
  });

  it('one target cannot race two distinct choices', async () => {
    await restoreDevice();
    await restoreDevice('second');
    const result = await Promise.allSettled(['old-id', 'second'].map(legacyId => new MigrationStore(dir).bind({ ...target, legacyId })));
    expect(result.filter(record => record.status === 'fulfilled')).toHaveLength(1);
    expect(await store.read()).toHaveLength(1);
  });

  it('retains Matter-only device identities even when the cache uses the older serial number fallback', async () => {
    await store.recordRestored('matter', { UUID: 'x', displayName: 'Old plug', serialNumber: 'serial-id', context: {} });
    expect(await store.listLegacy()).toEqual([{ kind: 'device', id: 'serial-id', name: 'Old plug', eligible: true }]);
  });

  it('fails closed on damaged metadata', async () => {
    await store.bind({ ...target, legacyId: null });
    const bindings = path.join(dir, 'hejhome', 'partner-migration', 'bindings');
    await fs.rename(path.join(bindings, '0000000001.json'), path.join(bindings, '0000000002.json'));
    await expect(store.bind({ ...target, deviceId: 'other', legacyId: null })).rejects.toThrow('incomplete');
  });
});
