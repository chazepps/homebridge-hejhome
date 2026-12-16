import { describe, expect, it, vi } from 'vitest';
import { PartnerApiError, PartnerClient } from '../src/partner/client.js';
import { CAPABILITY_TYPES } from '../src/partner/types.js';

const device = { id: 'd/1', name: 'Plug', linkedAccountId: 'acct' };
const space = { id: 'r/1', type: 'ROOM', name: 'Room', linkedAccountId: 'acct' };
const period = { startDateTime: '2026-11-01T00:00:00Z', endDateTime: '2026-11-02T00:00:00Z' };
const state = { deviceId: 'd/1', reported: [{ onOff: { on: false } }, { energyMeter: { powerWatts: 0 } }] };
const cap = { type: 'onOff', access: 'READ_WRITE', writableFields: ['on'] };
const control = { desired: [{ onOff: { on: false } }] };
const command = { capability: 'irKey', command: 'SEND', arguments: { key: 'power' } };
const passcode = { id: 'pc:1', status: 'CREATING' };
const passcodeInput = { name: 'Fixture', type: 'ONE_TIME' as const, passcode: '000000' };
const page = (items: unknown[]) => ({ items, page: {} });
const json = (body: unknown, status = 200) => Response.json(body, { status });
const empty = (status: number) => new Response(null, { status });

describe('Partners Open API v3.0.0 wire contract', () => {
  it('uses all 17 documented operations and preserves the upstream payloads', async () => {
    const transport = vi.fn<typeof fetch>();
    const client = new PartnerClient('fixture-key', { fetch: transport });
    const verify = async (
      path: string, method: string, response: Response, run: () => Promise<unknown>, expected: unknown, body?: unknown,
    ) => {
      transport.mockResolvedValueOnce(response);
      expect(await run()).toEqual(expected);
      const [url, init] = transport.mock.lastCall!;
      expect(String(url)).toBe('https://openapi.goqual.com/v3/' + path);
      expect(init?.method).toBe(method);
      expect(new Headers(init?.headers).get('X-API-Key')).toBe('fixture-key');
      expect(init?.redirect).toBe('error');
      expect(init?.body).toBe(body === undefined ? undefined : JSON.stringify(body));
    };
    const id = 'd/1';
    const accounts = [{ id: 'acct', status: 'UNAVAILABLE', linkedAt: period.startDateTime }];
    await verify('linked-accounts?pageSize=100', 'GET', json(page(accounts)), () => client.listLinkedAccounts(), accounts);
    await verify('spaces?linkedAccountId=acct&type=ROOM&pageSize=100', 'GET', json(page([space])),
      () => client.listSpaces({ linkedAccountId: 'acct', type: 'ROOM' }), [space]);
    await verify('spaces/r%2F1', 'GET', json(space), () => client.getSpace('r/1'), space);
    await verify('devices?spaceId=a&spaceId=b&pageSize=100', 'GET', json(page([device])), () => client.listDevices({ spaceId: ['a','b'] }), [device]);
    const route = 'devices/d%2F1/';
    await verify(route + 'capabilities', 'GET', json({ deviceId: id, capabilities: [cap] }), () => client.listDeviceCapabilities(id), [cap]);
    await verify('devices/states?spaceId=a&pageSize=100', 'GET', json(page([state])), () => client.listDeviceStates({ spaceId: 'a' }), [state]);
    await verify(route + 'state', 'GET', json(state), () => client.getDeviceState(id), state);
    await verify(route + 'control', 'POST', empty(202), () => client.controlDevice(id, control), undefined, control);
    await verify(route + 'commands', 'POST', empty(202), () => client.sendDeviceCommand(id, command), undefined, command);
    const log = { occurredAt: period.startDateTime };
    const query = new URLSearchParams({ ...period, pageSize: '100' }).toString();
    await verify(route + 'access-logs?' + query, 'GET', json(page([log])), () => client.listAccessLogs(id, period), [log]);
    await verify(route + 'alarm-logs?pageSize=100', 'GET', json(page([log])), () => client.listAlarmLogs(id), [log]);
    await verify(route + 'passcodes?includeExpired=true&pageSize=100', 'GET', json(page([passcode])),
      () => client.listPasscodes(id, { includeExpired: true }), [passcode]);
    await verify(route + 'passcodes', 'POST', json(passcode, 201), () => client.createPasscode(id, passcodeInput), passcode, passcodeInput);
    const codeRoute = route + 'passcodes/pc%3A1';
    await verify(codeRoute, 'PUT', json(passcode), () => client.updatePasscode(id, 'pc:1', passcodeInput), passcode, passcodeInput);
    await verify(codeRoute + '/freeze', 'POST', empty(204), () => client.freezePasscode(id, 'pc:1'), undefined);
    await verify(codeRoute + '/unfreeze', 'POST', empty(204), () => client.unfreezePasscode(id, 'pc:1'), undefined);
    await verify(codeRoute, 'DELETE', empty(204), () => client.deletePasscode(id, 'pc:1'), undefined);
    expect(transport).toHaveBeenCalledTimes(17);
    expect(new Set(CAPABILITY_TYPES).size).toBe(40);
  });

  it('continues through an empty page without changing its original filters', async () => {
    const transport = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json({ items: [], page: { nextPageToken: '+/=' } }))
      .mockResolvedValueOnce(json(page([device])));
    const client = new PartnerClient('key', { fetch: transport });
    expect(await client.listDevices({ spaceId: ['a','b'] })).toEqual([device]);
    const url = new URL(String(transport.mock.calls[1]?.[0]));
    expect(url.searchParams.getAll('spaceId')).toEqual(['a','b']);
    expect(url.searchParams.get('pageToken')).toBe('+/=');
    expect(url.searchParams.get('pageSize')).toBe('100');
  });

  it('rejects partial success and repeated tokens before returning an inventory', async () => {
    const first = { items: [device], page: { nextPageToken: 'again' } };
    const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(json(first)).mockResolvedValueOnce(json(first));
    const client = new PartnerClient('key', { fetch: transport });
    await expect(client.listDevices()).rejects.toThrow('Invalid');
    transport.mockResolvedValueOnce(json({ items: [device] }));
    await expect(client.listDevices()).rejects.toThrow('Invalid');
    transport.mockResolvedValueOnce(json(page([{ name: 'Broken' }])));
    await expect(client.listDevices()).rejects.toThrow('Invalid');
  });

  it('reads future capabilities, empty reports and unavailable fields without synthesizing values', async () => {
    const future = { type: 'newType', access: 'NEW_ACCESS', metadata: 12 };
    const payload = { deviceId: 'd', reported: [{ battery: {}, readStatus: 'UNAVAILABLE' }, { unknownType: {} }] };
    const transport = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json({ deviceId: 'd', capabilities: [future] }))
      .mockResolvedValueOnce(json(payload))
      .mockResolvedValueOnce(json({ deviceId: 'd', reported: [] }));
    const client = new PartnerClient('key', { fetch: transport });
    expect(await client.listDeviceCapabilities('d')).toEqual([future]);
    expect(await client.getDeviceState('d')).toEqual(payload);
    expect((await client.getDeviceState('d')).reported).toEqual([]);
  });

  it('rejects malformed device permissions and report metadata instead of broadening access', async () => {
    const invalidCaps = [
      { type: 'onOff', access: 'READ_WRITE', writableFields: 'turn_on' },
      { type: 'irKey', access: 'WRITE', commands: 'SEND', values: ['power'] },
      { type: 'targetTemperature', access: 'READ_WRITE', fieldRanges: { celsius: { min: 'hot' } } },
    ];
    const transport = vi.fn<typeof fetch>();
    const client = new PartnerClient('key', { fetch: transport });
    for (const descriptor of invalidCaps) {
      transport.mockResolvedValueOnce(json({ deviceId: 'd', capabilities: [descriptor] }));
      await expect(client.listDeviceCapabilities('d')).rejects.toThrow('Invalid');
    }
    transport.mockResolvedValueOnce(json({ deviceId: 'd', reported: [{ onOff: 'on' }] }));
    await expect(client.getDeviceState('d')).rejects.toThrow('Invalid');
    transport.mockResolvedValueOnce(json({ deviceId: 'd', reported: [{ onOff: { on: false }, fieldReceivedAt: 'yesterday' }] }));
    await expect(client.getDeviceState('d')).rejects.toThrow('Invalid');
  });

  it('returns safe error metadata and never repeats a command after an ambiguous 503', async () => {
    const response = json({ code: 'DEVICE_OFFLINE', detail: 'private/passcode/000000', instance: 'key-value' }, 503);
    response.headers.set('Retry-After','23');
    const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(response);
    const client = new PartnerClient('key-value', { fetch: transport });
    const result = await client.sendDeviceCommand('d', command).catch(e => e);
    expect(result).toBeInstanceOf(PartnerApiError);
    expect(result).toMatchObject({ status: 503, code: 'DEVICE_OFFLINE', retryAfterMs: 23000 });
    expect(String(result) + JSON.stringify(result)).not.toMatch(/key-value|000000/);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('rejects non-success or mismatched detail responses and invalid request scopes', async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ code: 'RATE_LIMITED' },429))
      .mockResolvedValueOnce(json({ deviceId: 'other', reported: [] }));
    const client = new PartnerClient('key', { fetch: transport });
    await expect(client.listDevices()).rejects.toMatchObject({ status: 429, code: 'RATE_LIMITED' });
    await expect(client.getDeviceState('d')).rejects.toThrow('Invalid');
    expect(() => client.listDevices({ spaceId: Array(21).fill('foo') })).toThrow('filter');
    await expect(client.getSpace('..')).rejects.toThrow('identifier');
  });
});

it('captures concrete HTTP, schema and DNS outcomes without retaining identifiers or payloads', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(json({ code: 'DEVICE_OFFLINE', detail: 'private-error' }, 503))
    .mockResolvedValueOnce(json({ deviceId: 'private-device-id', reported: false }))
    .mockRejectedValueOnce(new TypeError('private-hostname', { cause: { code: 'ENOTFOUND' } }));
  const onDiagnostic = vi.fn();
  const client = new PartnerClient('private-key', { fetch, onDiagnostic });
  await expect(client.controlDevice('private-device-id', control)).rejects.toMatchObject({ status: 503 });
  await expect(client.getDeviceState('private-device-id')).rejects.toThrow('Invalid');
  await expect(client.listSpaces({ linkedAccountId: 'private-account' })).rejects.toThrow();
  expect(onDiagnostic.mock.calls.map(([event]) => event)).toMatchObject([
    { route: 'devices/:device/control', method: 'POST', outcome: 'http-error', status: 503, apiCode: 'DEVICE_OFFLINE' },
    { route: 'devices/:device/state', method: 'GET', outcome: 'invalid-response', status: 200 },
    { route: 'spaces', method: 'GET', outcome: 'network-error', networkCode: 'ENOTFOUND' },
  ]);
  expect(JSON.stringify(onDiagnostic.mock.calls)).not.toContain('private-');
});
