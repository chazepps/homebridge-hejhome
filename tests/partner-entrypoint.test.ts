import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import * as hap from '@homebridge/hap-nodejs';
import type { API, Logging, PlatformAccessory } from 'homebridge';
import { expect, test, vi } from 'vitest';

import register from '../src/index.js';
import { PartnerAccountStore } from '../src/partner/accounts.js';
import { PartnerUiRpcServer } from '../src/partner/ui-rpc.js';
import { PartnerPlatform } from '../src/partner/platform.js';

test('registered platform discovers a Mini and sends HAP writes through the Partners HTTP contract', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hej-v4-entry-'));
  const store = new PartnerAccountStore(dir);
  const vendorId = 'vendor-account';
  const device = { id: 'mini', name: 'Desk plug', linkedAccountId: vendorId };
  await store.connect('initial', { apiKey: 'test-key', linkedAccountId: vendorId }, 'Test home');
  let on = false;
  const controls: unknown[] = [];
  const reported = () => ({ deviceId: device.id, reported: [{ onOff: { on } }, { energyMeter: { powerWatts: on ? 22 : 0 } }] });
  const page = (items: unknown[]) => Response.json({ items, page: {} });
  const requests = vi.fn(async (input: URL | string, init: RequestInit) => {
    const url = new URL(input);
    expect(url.origin).toBe('https://openapi.goqual.com');
    expect(new Headers(init.headers).get('X-API-Key')).toBe('test-key');
    switch (url.pathname) {
      case '/v3/linked-accounts':
        return page([{ id: vendorId, status: 'AVAILABLE', linkedAt: '2026-01-01T00:00:00Z' }]);
      case '/v3/spaces':
        return page([{ id: 'home', name: 'Home', type: 'HOME', linkedAccountId: vendorId }]);
      case '/v3/devices':
        return page([device]);
      case '/v3/devices/mini/capabilities':
        return Response.json({ deviceId: 'mini', capabilities: [
          { type: 'onOff', access: 'READ_WRITE', writableFields: ['on'] }, { type: 'energyMeter', access: 'READ' },
        ] });
      case '/v3/devices/states':
        return page([reported()]);
      case '/v3/devices/mini/control': {
        const body = JSON.parse(String(init.body));
        controls.push(body);
        on = body.desired[0].onOff.on;
        return new Response(null, { status: 202 });
      }
      case '/v3/devices/mini/state':
        return Response.json(reported());
      default:
        throw new Error('Unexpected Partners request');
    }
  });
  vi.stubGlobal('fetch', requests);
  const events = new Map<string, () => unknown>();
  let registered!: PlatformAccessory;
  const log = Object.assign(vi.fn(), { info: vi.fn(), error: vi.fn(), warn: vi.fn() }) as unknown as Logging;
  const api = {
    user: { storagePath: () => dir }, hap,
    platformAccessory: class extends hap.Accessory {
      context = {};
    },
    on: (event: string, listener: () => unknown) => events.set(event, listener),
    registerPlatformAccessories: vi.fn((_plugin, _alias, list: PlatformAccessory[]) => {
      registered = list[0]!;
    }),
    unregisterPlatformAccessories: vi.fn(), updatePlatformAccessories: vi.fn(),
    registerPlatform: (_alias: string, Platform: typeof PartnerPlatform) => new Platform(log, { name:'Hejhome', platform:'Hejhome' }, api as unknown as API),
  };
  try {
    register(api as unknown as API);
    events.get('didFinishLaunching')!();
    await vi.waitFor(() => expect(registered).toBeDefined(), { timeout: 5000 });
    const outlet = registered.getService(hap.Service.Outlet)!;
    const power = outlet.getCharacteristic(hap.Characteristic.On);
    expect(await power.handleGetRequest()).toBe(false);
    await power.handleSetRequest(true);
    expect(controls).toEqual([{ desired: [{ onOff: { on: true } }] }]);
    await vi.waitFor(async () => expect(await power.handleGetRequest()).toBe(true));
    expect(await outlet.getCharacteristic(hap.Characteristic.OutletInUse).handleGetRequest()).toBe(true);
    expect(api.registerPlatformAccessories).toHaveBeenCalledTimes(1);
  } finally {
    await events.get('shutdown')?.();
    vi.unstubAllGlobals();
    await rm(dir, { recursive:true, force:true });
  }
});


test('settings RPC recovers when the previous child bridge releases its startup lock', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hej-v4-handoff-'));
  const endpoint = path.join(dir, 'hejhome/v4/rpc.json');
  const previous = new PartnerUiRpcServer(dir, async () => ({}));
  const events = new Map<string, () => unknown>();
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const api = {
    user: { storagePath: () => dir },
    on: (event: string, fn: () => unknown) => events.set(event, fn),
  };
  try {
    await previous.start();
    const original = await readFile(endpoint, 'utf8');
    new PartnerPlatform(log as unknown as Logging, { name: 'Hejhome', platform: 'Hejhome' }, api as unknown as API);
    events.get('didFinishLaunching')!();
    await vi.waitFor(() => expect(log.error).toHaveBeenCalled());
    await previous.stop();
    await vi.waitFor(async () => {
      expect(await readFile(endpoint, 'utf8')).not.toBe(original);
    }, { timeout: 6500, interval: 50 });
  } finally {
    await events.get('shutdown')?.();
    await previous.stop();
    await rm(dir, { recursive: true, force: true });
  }
}, 10000);
