import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PartnerAccountStore, publicAccount, verifyPartnerKey } from '../src/partner/accounts.js';

let dir: string;
let store: PartnerAccountStore;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'partners-accounts-'));
  store = new PartnerAccountStore(dir);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await fs.rm(dir, { recursive: true, force: true });
});
test('private atomic storage retains connection identity on key rotation and refuses a different owner', async () => {
  await store.connect('initial', { linkedAccountId: 'owner-a', apiKey: 'key-a' }, '집');
  const first = await store.load();
  const id = first.accounts[0]!.id;
  expect((await fs.stat(store.filePath)).mode & 0o777).toBe(0o600);
  expect(JSON.stringify(publicAccount(first.accounts[0]!))).not.toContain('key-a');
  await expect(store.connect(first.revision, { linkedAccountId: 'owner-b', apiKey: 'key-b' }, '집', id)).rejects.toThrow();
  await expect(store.connect(first.revision, { linkedAccountId: 'owner-a', apiKey: 'extra' }, '중복')).rejects.toThrow();
  expect(await store.load()).toEqual(first);
  await store.connect(first.revision, { linkedAccountId: 'owner-a', apiKey: 'rotated' }, '우리 집', id);
  expect((await store.load()).accounts[0]).toMatchObject({ id, linkedAccountId: 'owner-a', apiKey: 'rotated' });
});
test('concurrent editors using the same revision cannot overwrite one another', async () => {
  const result = await Promise.allSettled(['a', 'b'].map(name =>
    new PartnerAccountStore(dir).connect('initial', { linkedAccountId: name, apiKey: name }, name)));
  expect(result.filter(s => s.status === 'fulfilled')).toHaveLength(1);
  expect((await store.load()).accounts).toHaveLength(1);
});
test('owner-specific preferences survive another connection being removed', async () => {
  for (const ownerId of ['a','b']) {
    await store.connect((await store.load()).revision, { linkedAccountId: ownerId, apiKey: ownerId }, ownerId);
  }
  const [a, b] = (await store.load()).accounts;
  await store.setPreference((await store.load()).revision, a!.id, 'shared', { visibility: 'hap' });
  await store.setPreference((await store.load()).revision, b!.id, 'shared', { visibility: 'matter' });
  await store.remove((await store.load()).revision, a!.id);
  expect(Object.values((await store.load()).preferences)).toEqual([{ visibility: 'matter' }]);
});
test('API key probe requires an available linked owner and does not save rejected keys', async () => {
  const mock = vi.fn().mockResolvedValueOnce(Response.json({ items: [], page: {} }))
    .mockResolvedValueOnce(Response.json({ items: [{ id: 'other', linkedAt: 'now', status: 'AVAILABLE' }], page: {} }))
    .mockResolvedValueOnce(Response.json({ items: [{ id: 'owner', linkedAt: 'now', status: 'UNAVAILABLE' }], page: {} }));
  vi.stubGlobal('fetch', mock);
  for (let i = 0; i < 3; i++) {
    await expect(verifyPartnerKey('sensitive-key', 'owner')).rejects.toThrow();
  }
  expect((await store.load()).accounts).toEqual([]);
});
test('power ratings preserve zero and unrelated display edits; explicit null clears inherited ratings', async () => {
  await store.connect('initial', { linkedAccountId: 'owner', apiKey: 'key' }, '집');
  const id = (await store.load()).accounts[0]!.id;
  const save = async (values: object) => store.setPreference((await store.load()).revision, id, 'plug', { visibility: 'both', ...values });
  await save({ powerSpec: { activeWatts: 50, standbyWatts: 0 } });
  await save({ visibility: 'matter' });
  expect(Object.values((await store.load()).preferences)[0]?.powerSpec).toEqual({ activeWatts: 50, standbyWatts: 0 });
  await expect(save({ powerSpec: { activeWatts: Infinity } })).rejects.toThrow();
  await save({ powerSpec: null });
  expect(Object.values((await store.load()).preferences)[0]?.powerSpec).toBeNull();
});
