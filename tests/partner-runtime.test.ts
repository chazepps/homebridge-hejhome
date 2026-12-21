import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PartnerRuntime } from '../src/partner/runtime.js';
import type { CapabilityState, CapabilityDescriptor } from '../src/partner/types.js';
import { PartnerApiError } from '../src/partner/client.js';

const account = (id: string) => ({ id, name: id, apiKey: 'secret-' + id, linkedAccountId: id, enabled: true, spaceIds: [] as string[] });
const reported = (on: boolean): CapabilityState[] => [{ onOff: { on } }];
function mock(id: string) {
  const device = { id: 'same', name: id, linkedAccountId: id };
  return {
    listLinkedAccounts: vi.fn(async () => [{ id, status: 'AVAILABLE', linkedAt: '' }]),
    listSpaces: vi.fn(async () => [{ id: 'home', name: '집', type: 'HOME', linkedAccountId: id },
      { id: 'room', type: 'ROOM', name: '방', parentId: 'home', linkedAccountId: id }]),
    listDevices: vi.fn(async () => [device]),
    listDeviceCapabilities: vi.fn(async (): Promise<CapabilityDescriptor[]> => [{ type: 'onOff', access: 'READ_WRITE', writableFields: ['on'] }]),
    listDeviceStates: vi.fn(async () => [{ deviceId: 'same', reported: reported(false) }]),
    getDeviceState: vi.fn(async () => ({ deviceId: 'same', reported: reported(true) })),
    controlDevice: vi.fn(async () => {}), sendDeviceCommand: vi.fn(async () => {}),
  };
}
describe('PartnerRuntime', () => {
  let dir: string, runtime: PartnerRuntime;
  const a = mock('A'), b = mock('B');
  beforeEach(async () => {
    vi.clearAllMocks(); dir = await mkdtemp(path.join(os.tmpdir(), 'hej-partner-runtime-'));
    runtime = new PartnerRuntime(dir, { createClient: key => (key === 'secret-A' ? a : b) as never });
    runtime.configure({ accounts: [account('A'), account('B')], pollIntervalSeconds: 60 });
    await Promise.all([runtime.refresh('A'), runtime.refresh('B')]);
  });
  afterEach(async () => {
    await runtime.stop(); await rm(dir, { recursive: true, force: true });
  });
  it('publishes scoped membership, confirms writes without leaking into the other account or persisting keys', async () => {
    expect(runtime.snapshot().accounts[0]?.devices[0]?.spaceIds.sort()).toEqual(['home', 'room']);
    expect(await runtime.control('B', 'same', [{ onOff: { on: true } }])).toMatchObject({ outcome: 'confirmed' });
    expect(a.controlDevice).not.toHaveBeenCalled();
    expect(runtime.snapshot().accounts[0]?.devices[0]?.reported).toEqual(reported(false));
    await runtime.stop();
    expect(await readFile(path.join(dir, 'hejhome/v4/runtime.json'), 'utf8')).not.toContain('secret-');
  });
  it('reuses device capabilities during periodic discovery and refreshes them on demand', async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 16 * 60_000);
    await runtime.refresh('A');
    expect(a.listDeviceCapabilities).toHaveBeenCalledTimes(1);
    expect(a.listSpaces).toHaveBeenCalledTimes(2);
    await runtime.refresh('A', true);
    expect(a.listDeviceCapabilities).toHaveBeenCalledTimes(2);
    clock.mockReturnValue(now + 77 * 60_000);
    await runtime.refresh('A');
    expect(a.listDeviceCapabilities).toHaveBeenCalledTimes(3);
    clock.mockRestore();
  });

  it('keeps other devices in the same account operational when capability lookup fails', async () => {
    const devices = ['missing', 'same'].map(id => ({ id, name: id, linkedAccountId: 'A' }));
    const rows = devices.map(d => ({ deviceId: d.id, reported: reported(false) }));
    a.listDevices.mockImplementation(async () => devices);
    a.listDeviceStates.mockResolvedValueOnce(rows);
    a.listDeviceCapabilities.mockRejectedValueOnce(new PartnerApiError(404, 'DEVICE_NOT_FOUND'));
    try {
      await runtime.refresh('A', true);
      const view = runtime.snapshot().accounts[0]!;
      expect(view.status).toBe('ready');
      expect(view.devices).toEqual([
        expect.objectContaining({ capabilityRefreshFailed: true, available: false }),
        expect.objectContaining({ capabilityRefreshFailed: false, available: true }),
      ]);
      expect((await runtime.control('A', 'same', [{ onOff: { on: true } }])).outcome).toBe('confirmed');
      await expect(runtime.control('A', 'missing', [{ onOff: { on: true } }])).rejects.toThrow('unavailable');
    } finally {
      a.listDevices.mockImplementation(async () => [devices[1]!]);
    }
  });

  it('retains devices on partial discovery and isolates rate limits', async () => {
    a.listDevices.mockRejectedValueOnce(new PartnerApiError(429, 'RATE_LIMITED', 60000));
    await runtime.refresh('A', true);
    const snapshot = runtime.snapshot().accounts[0]!;
    expect(snapshot.devices).toHaveLength(1);
    expect(snapshot.errorStatus).toBe(429);
    await expect(runtime.control('A', 'same', [{ onOff: { on: true } }])).rejects.toThrow();
    expect((await runtime.control('B', 'same', [{ onOff: { on: true } }])).outcome).toBe('confirmed');
  });
  it('discards a completed poll that began before authorization was refused', async () => {
    let finish!: (value: Awaited<ReturnType<typeof a.listDeviceStates>>) => void;
    a.listDeviceStates.mockImplementationOnce(() => new Promise(resolve => {
      finish = resolve;
    }));
    const poll = runtime.refresh('A');
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    a.controlDevice.mockRejectedValueOnce(new PartnerApiError(403));
    await expect(runtime.control('A', 'same', [{ onOff: { on: true } }])).rejects.toThrow();
    finish([{ deviceId: 'same', reported: reported(true) }]);
    await poll;
    const view = runtime.snapshot().accounts[0]!;
    expect(view.status).toBe('error');
    expect(view.devices[0]?.available).toBe(false);
  });
  it('discards both running and queued control after credential rotation', async () => {
    let complete!: () => void;
    a.controlDevice.mockImplementationOnce(() => new Promise(resolve => {
      complete = resolve;
    }));
    const dispatched = runtime.control('A', 'same', [{ onOff: { on: true } }]);
    const queued = runtime.control('A', 'same', [{ onOff: { on: true } }]);
    const assertions = Promise.all([expect(dispatched).rejects.toThrow(), expect(queued).rejects.toThrow()]);
    await vi.waitFor(() => expect(complete).toBeTypeOf('function'));
    runtime.configure({ accounts: [{ ...account('A'), apiKey: 'rotated' }, account('B')], pollIntervalSeconds: 60 });
    complete();
    await assertions;
    expect(a.controlDevice).toHaveBeenCalledTimes(1);
    expect(a.getDeviceState).not.toHaveBeenCalled();
    expect(runtime.snapshot().accounts[0]?.devices[0]?.available).toBe(false);
  });
  it('orders each field by its own cloud receipt time across slow queries', async () => {
    const date = (n: number) => new Date(n * 1000).toISOString();
    const update = (powerWatts: number, voltageVolts: number, wattsAt: number, voltsAt: number) => {
      a.listDeviceStates.mockResolvedValueOnce([{ deviceId: 'same', reported: [{
        energyMeter: { powerWatts, voltageVolts }, fieldReceivedAt: { powerWatts: date(wattsAt), voltageVolts: date(voltsAt) },
      }] }]);
      return runtime.refresh('A');
    };
    await update(0, 220, 5, 3);
    await update(800, 230, 4, 6);
    const state = runtime.snapshot().accounts[0]?.devices[0]?.reported[0];
    expect(state?.energyMeter).toEqual({ powerWatts: 0, voltageVolts: 230 });
    expect(state?.fieldReceivedAt).toEqual({ powerWatts: date(5), voltageVolts: date(6) });
  });
  it('keeps last-known evidence separate from unreadable current fields and missing state rows', async () => {
    a.listDeviceStates.mockResolvedValueOnce([{ deviceId: 'same', reported: [{ onOff: {}, readStatus: 'UNAVAILABLE' }] }]);
    await runtime.refresh('A');
    const stale = runtime.snapshot().accounts[0]?.devices[0];
    expect(stale?.lastKnownReported).toEqual(reported(false));
    expect(stale?.reported).toEqual([{ onOff: {}, readStatus: 'UNAVAILABLE' }]);
    a.listDeviceStates.mockResolvedValueOnce([]);
    await runtime.refresh('A');
    expect(runtime.snapshot().accounts[0]?.devices[0]).toMatchObject({ reported: [], available: false, lastKnownReported: reported(false) });
  });
  it('does not resurrect an account removed while a discovery was in flight', async () => {
    let finish!: (value: Awaited<ReturnType<typeof a.listDevices>>) => void;
    a.listDevices.mockImplementationOnce(() => new Promise(resolve => {
      finish = resolve;
    }));
    const poll = runtime.refresh('A', true);
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    runtime.configure({ accounts: [account('B')], pollIntervalSeconds: 60 });
    finish([]);
    await poll;
    expect(runtime.snapshot().accounts.map(row => row.connectionId)).toEqual(['B']);
  });
  it('prevalidates all IR digits and stops a serialized sequence when delivery becomes unknown', async () => {
    a.listDeviceCapabilities.mockResolvedValueOnce([{ type: 'irKey', access: 'WRITE', values: ['1', '2', '3'], commands: ['SEND'] }]);
    await runtime.refresh('A', true);
    const key = (digit: string) => ({ capability: 'irKey', command: 'SEND', arguments: { key: digit } });
    await expect(runtime.commandSequence('A', 'same', [key('1'), key('9')])).rejects.toThrow();
    expect(a.sendDeviceCommand).not.toHaveBeenCalled();
    a.sendDeviceCommand.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new PartnerApiError(503));
    expect(await runtime.commandSequence('A', 'same', [key('1'), key('2'), key('3')])).toEqual({ outcome: 'unknown' });
    expect(a.sendDeviceCommand.mock.calls).toEqual([['same', key('1')], ['same', key('2')]]);
  });
  it('resolves a scoped room through its ancestors without fetching devices from unrelated spaces', async () => {
    a.listDevices.mockClear();
    a.listSpaces.mockResolvedValueOnce([
      { id: 'home', type: 'HOME', name: 'Main', linkedAccountId: 'A' },
      { id: 'room', type: 'ROOM', parentId: 'home', name: 'Office', linkedAccountId: 'A' },
      { id: 'other', type: 'HOME', name: 'Other', linkedAccountId: 'A' },
    ]);
    runtime.configure({ accounts: [{ ...account('A'), spaceIds: ['room'] }], pollIntervalSeconds: 60 });
    await runtime.refresh('A');
    expect(a.listDevices).toHaveBeenCalledTimes(1);
    expect(a.listDevices).toHaveBeenCalledWith({ spaceId: ['room'] });
    expect(runtime.snapshot().accounts[0]?.devices[0]?.spaceIds.sort()).toEqual(['home', 'room']);
  });
  it('marks persisted devices unavailable when the host has shut down', async () => {
    await runtime.stop();
    const cached = JSON.parse(await readFile(path.join(dir, 'hejhome/v4/runtime.json'), 'utf8'));
    expect(cached.accounts[0].status).toBe('stopped');
    expect(cached.accounts[0].devices[0].available).toBe(false);
    expect(cached.accounts[0].devices[0].reported).toEqual(reported(false));
  });
  it('refreshes only the affected inventory after repeated device 404s and persists the ordered control trace', async () => {
    a.controlDevice.mockRejectedValueOnce(new PartnerApiError(404, 'DEVICE_NOT_FOUND'))
      .mockRejectedValueOnce(new PartnerApiError(404, 'DEVICE_NOT_FOUND'));
    const folder = path.join(dir, 'hejhome/v4/diagnostics');
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, '2000-01-01.jsonl'), '{}');
    const discoveryCalls = a.listDevices.mock.calls.length;
    const otherCalls = b.listDevices.mock.calls.length;
    const run = () => runtime.control('A', 'same', [{ onOff: { on: true } }]);
    await expect(run()).rejects.toMatchObject({ status: 404 });
    await vi.waitFor(() => expect(a.listDevices.mock.calls.length).toBeGreaterThan(discoveryCalls));
    await runtime.refresh('A', true);
    const refreshedCalls = a.listDevices.mock.calls.length;
    await expect(run()).rejects.toMatchObject({ status: 404 });
    expect(await run()).toEqual({ outcome: 'confirmed' });
    expect(a.listDevices).toHaveBeenCalledTimes(refreshedCalls);
    expect(b.listDevices).toHaveBeenCalledTimes(otherCalls);
    expect(a.controlDevice).toHaveBeenCalledTimes(3);
    await runtime.stop();
    const day = new Date().toISOString().slice(0, 10) + '.jsonl';
    const journal = await readFile(path.join(folder, day), 'utf8');
    const events = journal.trim().split('\n').map(line => JSON.parse(line));
    const result = events.find(e => e.outcome === 'confirmed');
    expect(events.filter(e => e.trace === result.trace).map(e => e.event))
      .toEqual(['control-request', 'control-response', 'control-readback', 'control-result']);
    expect(events.filter(e => e.event === 'inventory-refresh').map(e => e.outcome)).toEqual(['requested', 'completed']);
    expect(journal).not.toContain('secret-A');
    const restored = new PartnerRuntime(dir);
    await restored.stop();
    expect(await readdir(folder)).toEqual([day]);
    expect(await readFile(path.join(folder, day), 'utf8')).toBe(journal);
  });
  it.each([
    { fieldReceivedAt: { on: '2026-11-18T15:29:29.520+09:00' } },
    { reportedAt: '2026-12-21T16:43:50.725+09:00' },
  ])('accepts repeated Matter off with %j only when the same channel stays off across all readbacks', async clock => {
    const off = { instance: '2', onOff: { on: false }, ...clock };
    const row = { deviceId: 'same', reported: [off, { onlineStatus: { online: true } }] };
    a.listDeviceCapabilities.mockResolvedValueOnce([{ type: 'onOff', instance: '2', access: 'READ_WRITE', writableFields: ['on'] }]);
    a.listDeviceStates.mockResolvedValueOnce([row]);
    await runtime.refresh('A', true);
    const send = () => runtime.control('A', 'same', [{ instance: '2', onOff: { on: false } }], 'matter');
    for (let i = 0; i < 2; i++) {
      a.getDeviceState.mockResolvedValueOnce(row);
    }
    expect(await send()).toEqual({ outcome: 'already-matched' });
    expect(a.controlDevice).toHaveBeenCalledTimes(1);
    expect(a.getDeviceState).toHaveBeenCalledTimes(2);
    a.getDeviceState.mockResolvedValueOnce({ deviceId: 'same', reported: [] })
      .mockResolvedValueOnce(row);
    expect(await send()).toEqual({ outcome: 'unconfirmed' });
  }, 8000);
  it('rejects a reported-only power transition when the old timestamp has not advanced', async () => {
    const reportedAt = '2026-12-21T16:43:50.725+09:00';
    const online = { onlineStatus: { online: true } };
    const on = { onOff: { on: true }, reportedAt };
    const off = { onOff: { on: false }, reportedAt };
    a.listDeviceStates.mockResolvedValueOnce([{ deviceId: 'same', reported: [online, on] }]);
    await runtime.refresh('A', true);
    a.getDeviceState.mockResolvedValueOnce({ deviceId: 'same', reported: [online, off] })
      .mockResolvedValueOnce({ deviceId: 'same', reported: [online, off] });
    expect(await runtime.control('A', 'same', [{ onOff: { on: false } }], 'matter')).toEqual({ outcome: 'unconfirmed' });
  });
  it('confirms fresh Matter brightness with unchanged online power and journals both brightness values', async () => {
    const previous = '2026-01-01T00:00:00Z';
    const online = { onlineStatus: { online: true } };
    const on = { onOff: { on: true }, receivedAt: previous };
    const dim = (percent: number, receivedAt = previous) => ({ brightness: { percent }, receivedAt });
    a.listDeviceCapabilities.mockResolvedValueOnce([
      { type: 'onOff', access: 'READ_WRITE', writableFields: ['on'] },
      { type: 'brightness', access: 'READ_WRITE', writableFields: ['percent'] },
    ]);
    a.listDeviceStates.mockResolvedValueOnce([{ deviceId: 'same', reported: [online, on, dim(15)] }]);
    await runtime.refresh('A', true);
    const fresh = new Date().toISOString();
    a.getDeviceState.mockResolvedValueOnce({ deviceId: 'same', reported: [online, on, dim(15)] })
      .mockResolvedValueOnce({ deviceId: 'same', reported: [online, on, dim(40, fresh)] })
      .mockResolvedValueOnce({ deviceId: 'same', reported: [online, on, dim(40, fresh)] });
    expect(await runtime.control('A', 'same', [{ brightness: { percent: 40 } }, { onOff: { on: true } }], 'matter'))
      .toEqual({ outcome: 'confirmed' });
    expect(a.controlDevice).toHaveBeenCalledTimes(1);
    expect(a.getDeviceState).toHaveBeenCalledTimes(3);
    for (let i = 0; i < 3; i++) {
      a.getDeviceState.mockResolvedValueOnce({ deviceId: 'same', reported: [online, on, dim(55, new Date().toISOString())] });
    }
    expect(await runtime.control('A', 'same', [{ brightness: { percent: 60 } }, { onOff: { on: true } }], 'matter'))
      .toEqual({ outcome: 'unconfirmed' });
    await runtime.stop();
    const day = new Date().toISOString().slice(0, 10) + '.jsonl';
    const journal = await readFile(path.join(dir, 'hejhome/v4/diagnostics', day), 'utf8');
    const events = journal.trim().split('\n').map(line => JSON.parse(line));
    expect(events.find(e => e.event === 'control-request').desired[0].brightnessPercent).toBe(40);
    expect(events.filter(e => e.event === 'control-readback').map(e =>
      e.reports.find((row: { type: string }) => row.type === 'brightness').brightnessPercent)).toEqual([15, 40, 40, 55, 55, 55]);
  }, 9000);

  it('confirms delayed Matter off on the second read without resending the write', async () => {
    const on = { onOff: { on: true }, receivedAt: '2026-01-01T00:00:00Z' };
    a.listDeviceStates.mockResolvedValueOnce([{ deviceId: 'same', reported: [on] }]);
    await runtime.refresh('A');
    const start = performance.now();
    a.getDeviceState.mockResolvedValueOnce({ deviceId: 'same', reported: [on] }).mockImplementationOnce(async () => ({
      deviceId: 'same',
      reported: [performance.now() - start >= 2400 ? { onOff: { on: false }, receivedAt: new Date().toISOString() } : on],
    }));
    expect(await runtime.control('A', 'same', [{ onOff: { on: false } }], 'matter')).toEqual({ outcome: 'confirmed' });
    expect(a.controlDevice).toHaveBeenCalledTimes(1);
    expect(a.getDeviceState).toHaveBeenCalledTimes(2);
  });

  it('requires a genuinely new observation when the last report already matched the target', async () => {
    const initial = { onOff: { on: true }, fieldReceivedAt: { on: '2026-01-01T00:00:00Z' } };
    a.listDeviceStates.mockResolvedValueOnce([{ deviceId: 'same', reported: [initial] }]);
    await runtime.refresh('A');
    a.getDeviceState.mockResolvedValue({ deviceId: 'same', reported: [initial] });
    try {
      expect(await runtime.control('A', 'same', [{ onOff: { on: true } }])).toEqual({ outcome: 'unconfirmed' });
      const next = { futureMetadata: {}, onOff: { on: true }, fieldReceivedAt: { on: new Date(Date.now() + 1000).toISOString() } };
      a.getDeviceState.mockResolvedValueOnce({ deviceId: 'same', reported: [next] });
      expect(await runtime.control('A', 'same', [{ onOff: { on: true } }])).toEqual({ outcome: 'confirmed' });
    } finally {
      a.getDeviceState.mockResolvedValue({ deviceId: 'same', reported: reported(true) });
    }
  });
  it('checks the current publication authority for the requesting protocol when a queued write becomes runnable', async () => {
    await runtime.stop();
    const allowed = { hap: false, matter: true, ui: true };
    const authorize = vi.fn(async (_account, _device, origin: keyof typeof allowed) => allowed[origin]);
    runtime = new PartnerRuntime(dir, { authorize, createClient: () => a as never });
    runtime.configure({ accounts: [account('A')], pollIntervalSeconds: 60 });
    await runtime.refresh('A');
    await expect(runtime.control('A', 'same', [{ onOff: { on: true } }], 'hap')).rejects.toThrow();
    expect(a.controlDevice).not.toHaveBeenCalled();
    expect((await runtime.control('A', 'same', [{ onOff: { on: true } }], 'matter')).outcome).toBe('confirmed');
    expect(authorize.mock.calls.map(call => call[2])).toEqual(['hap', 'matter', 'matter']);
  });
  it('does not lose the next retry when a previous poll outlives the backoff timer', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    let finish!: (value: Awaited<ReturnType<typeof a.listDeviceStates>>) => void;
    try {
      a.listDeviceStates.mockImplementationOnce(() => new Promise(resolve => {
        finish = resolve;
      }));
      const reading = runtime.refresh('A');
      await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
      a.controlDevice.mockRejectedValueOnce(new PartnerApiError(403));
      await expect(runtime.control('A', 'same', [{ onOff: { on: true } }])).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(61_000);
      finish([]);
      await reading;
      await vi.waitFor(() => expect(runtime.snapshot().accounts[0]?.status).toBe('ready'));
    } finally {
      vi.useRealTimers();
    }
  });
  it('retains per-capability ordering when an intervening response omits one channel', async () => {
    const poll = async (reported: CapabilityState[]) => {
      a.listDeviceStates.mockResolvedValueOnce([{ deviceId: 'same', reported }]);
      await runtime.refresh('A');
    };
    await poll([{ onOff: { on: true }, receivedAt: '2026-12-01T10:00:00Z' }]);
    await poll([{ energyMeter: { powerWatts: 0 } }]);
    expect(runtime.snapshot().accounts[0]?.devices[0]?.reported.some(r => r.onOff !== undefined)).toBe(false);
    await poll([{ onOff: { on: false }, receivedAt: '2026-12-01T09:00:00Z' }]);
    expect(runtime.snapshot().accounts[0]?.devices[0]?.reported[0]?.onOff?.on).toBe(true);
  });
  it('compares the retained clock of an omitted meter field independently from the voltage report', async () => {
    const timed = async (at: string, energyMeter: { powerWatts?: number; voltageVolts?: number }) => {
      a.listDeviceStates.mockResolvedValueOnce([{ deviceId: 'same', reported: [{ energyMeter, receivedAt: at }] }]);
      await runtime.refresh('A');
    };
    await timed('2026-12-01T10:00:00Z', { powerWatts: 0 });
    await timed('2026-12-01T11:00:00Z', { voltageVolts: 220 });
    expect(runtime.snapshot().accounts[0]?.devices[0]?.reported[0]?.energyMeter).toEqual({ voltageVolts: 220 });
    await timed('2026-12-01T10:30:00Z', { powerWatts: 4, voltageVolts: 200 });
    expect(runtime.snapshot().accounts[0]?.devices[0]?.reported[0]?.energyMeter).toEqual({ powerWatts: 4, voltageVolts: 220 });
    await timed('2026-12-01T10:15:00Z', { powerWatts: 1 });
    expect(runtime.snapshot().accounts[0]?.devices[0]?.reported[0]?.energyMeter).toEqual({ powerWatts: 4 });
  });
  it('does not retry an ambiguous POST or permit an undiscovered capability', async () => {
    a.controlDevice.mockRejectedValueOnce(new PartnerApiError(503));
    expect((await runtime.control('A', 'same', [{ onOff: { on: true } }])).outcome).toBe('unknown');
    await expect(runtime.control('A', 'same', [{ brightness: { percent: 50 } }])).rejects.toThrow();
    expect(a.controlDevice).toHaveBeenCalledTimes(1);
  });
});
