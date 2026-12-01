import { diagnosticApiCode, diagnosticNetworkCode, diagnosticRoute, type PartnerDiagnostic } from './diagnostics.js';
import { CAPABILITY_TYPES } from './types.js';
import type {
  AccessLog, AlarmLog, CapabilityDescriptor, ControlRequest, CreatePasscodeRequest,
  Device, DeviceCommandRequest, DeviceStateResponse, LinkedAccount, Space,
  TemporaryPasscode, UpdatePasscodeRequest,
} from './types.js';

const API_ROOT = 'https://openapi.goqual.com/v3/';
const PAGE_SIZE = 100;

export interface PartnerClientOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
  onDiagnostic?: (event: PartnerDiagnostic) => void;
}

export interface DeviceFilter {
  spaceId?: string | readonly string[];
}

export interface SpaceFilter {
  linkedAccountId?: string;
  type?: string;
}

export interface LogPeriod {
  startDateTime: string;
  endDateTime: string;
}

export class PartnerApiError extends Error {
  constructor(
    readonly status: number,
    readonly code?: string,
    readonly retryAfterMs?: number,
  ) {
    // Responses and request URLs may contain private identifiers or passcode details.
    super(`Hejhome Partners request failed (HTTP ${status}).`);
    this.name = 'PartnerApiError';
  }
}

function parseRetryAfter(header: string | null): number | undefined {
  if (!header) {
    return undefined;
  }
  const ms = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(ms) ? Math.max(0, ms) : undefined;
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function invalid(): never {
  throw new Error('Invalid Hejhome Partners response.');
}

function pathId(value: string): string {
  if (!value || value === '.' || value === '..') {
    throw new Error('Invalid Partners resource identifier.');
  }
  return encodeURIComponent(value);
}

function deviceRoute(id: string, resource: string): string {
  return `devices/${pathId(id)}/${resource}`;
}

function passcodeRoute(deviceId: string, passcodeId: string): string {
  return deviceRoute(deviceId, 'passcodes/' + pathId(passcodeId));
}

function spaceQuery({ spaceId }: DeviceFilter): URLSearchParams {
  const ids = spaceId === undefined ? [] : typeof spaceId === 'string' ? [spaceId] : spaceId;
  if (ids.length > 20 || ids.some(id => !id)) {
    throw new Error('Invalid Partners space filter.');
  }
  const params = new URLSearchParams();
  for (const id of ids) {
    params.append('spaceId', id);
  }
  return params;
}

function logQuery(period?: LogPeriod): URLSearchParams {
  return period ? new URLSearchParams({ startDateTime: period.startDateTime, endDateTime: period.endDateTime }) : new URLSearchParams();
}

function optionalStrings(value: Record<string, unknown>, ...keys: string[]): boolean {
  return keys.every(key => value[key] === undefined || typeof value[key] === 'string');
}

function isDevice(value: unknown): value is Device {
  return object(value) && typeof value.id === 'string' && typeof value.name === 'string'
    && typeof value.linkedAccountId === 'string' && optionalStrings(value, 'connection');
}

function isSpace(value: unknown): value is Space {
  return object(value) && typeof value.id === 'string' && typeof value.name === 'string' && typeof value.linkedAccountId === 'string'
    && typeof value.type === 'string' && optionalStrings(value, 'parentId');
}

function isAccount(value: unknown): value is LinkedAccount {
  return object(value) && typeof value.id === 'string' && typeof value.status === 'string' && typeof value.linkedAt === 'string'
    && optionalStrings(value, 'username');
}

const reportedTypes = new Set<string>(CAPABILITY_TYPES);

function isReport(value: unknown): boolean {
  if (!object(value) || !optionalStrings(value, 'instance', 'receivedAt', 'reportedAt', 'readStatus')) {
    return false;
  }
  for (const key of ['fieldReportedAt', 'fieldReceivedAt']) {
    const clocks = value[key];
    if (clocks !== undefined && (!object(clocks) || !Object.values(clocks).every(stamp => typeof stamp === 'string'))) {
      return false;
    }
  }
  return Object.entries(value).every(([name, fields]) => !reportedTypes.has(name) || object(fields));
}

function isState(value: unknown): value is DeviceStateResponse {
  return object(value) && typeof value.deviceId === 'string' && Array.isArray(value.reported) && value.reported.every(isReport);
}

function isRange(value: unknown): boolean {
  return object(value) && optionalStrings(value, 'unit') &&
    ['min', 'max', 'step'].every(key => value[key] === undefined || Number.isFinite(value[key]));
}

function isDescriptor(value: unknown): value is CapabilityDescriptor {
  if (!object(value) || typeof value.type !== 'string' || typeof value.access !== 'string' || !optionalStrings(value, 'instance')) {
    return false;
  }
  for (const key of ['writableFields', 'commands', 'values']) {
    const list = value[key];
    if (list !== undefined && (!Array.isArray(list) || !list.every(v => typeof v === 'string'))) {
      return false;
    }
  }
  return (value.range === undefined || isRange(value.range))
    && (value.fieldRanges === undefined || (object(value.fieldRanges) && Object.values(value.fieldRanges).every(isRange)));
}

function isPasscode(value: unknown): value is TemporaryPasscode {
  return object(value) && typeof value.id === 'string' && typeof value.status === 'string';
}

function isLog(value: unknown): value is AccessLog | AlarmLog {
  return object(value) && typeof value.occurredAt === 'string';
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

export class PartnerClient {
  readonly #key: string;
  readonly #fetch: typeof fetch;
  readonly #timeout: number;
  readonly #onDiagnostic: PartnerClientOptions['onDiagnostic'];
  readonly #signal: AbortSignal | undefined;

  constructor(apiKey: string, options: PartnerClientOptions = {}) {
    this.#key = apiKey.trim();
    if (!this.#key) {
      throw new Error('A Hejhome Partners API key is required.');
    }
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#timeout = options.timeoutMs ?? 15000;
    this.#signal = options.signal;
    this.#onDiagnostic = options.onDiagnostic;
  }

  #request(path: string, query: URLSearchParams, method: Method, expected: number, body?: unknown): Promise<void>;
  #request<T>(path: string, query: URLSearchParams, method: Method, expected: number, body: unknown,
    decode: (data: unknown) => T): Promise<T>;
  async #request<T>(path: string, query: URLSearchParams, method: Method, expected: number, body?: unknown,
    decode?: (data: unknown) => T): Promise<T | undefined> {
    const url = new URL(path, API_ROOT);
    url.search = query.toString();
    const timeout = AbortSignal.timeout(this.#timeout);
    const started = performance.now();
    let status: number | undefined;
    let detail: Omit<PartnerDiagnostic, 'at' | 'route' | 'method' | 'durationMs' | 'status'> = { outcome: 'ok' };
    try {
      const response = await this.#fetch(url, {
        method, redirect: 'error',
        signal: this.#signal ? AbortSignal.any([this.#signal, timeout]) : timeout,
        headers: { 'X-API-Key': this.#key, Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      status = response.status;
      if (status !== expected) {
        const problem: unknown = await response.json().catch(() => undefined);
        const code = object(problem) && typeof problem.code === 'string' && /^[A-Z][A-Z0-9_]{0,79}$/.test(problem.code)
          && !problem.code.includes(this.#key) ? problem.code : undefined;
        throw new PartnerApiError(status, code, parseRetryAfter(response.headers.get('Retry-After')));
      }
      if (!decode) {
        return;
      }
      const data: unknown = await response.json();
      const decoded = decode(data);
      if (object(data) && Array.isArray(data.items)) {
        detail.items = data.items.length;
      }
      return decoded;
    } catch (error) {
      if (error instanceof PartnerApiError) {
        detail = { outcome: 'http-error', apiCode: diagnosticApiCode(error.code), retryAfterMs: error.retryAfterMs };
      } else if (timeout.aborted || this.#signal?.aborted) {
        detail = { outcome: this.#signal?.aborted ? 'aborted' : 'timeout' };
      } else if (status !== undefined && (error instanceof SyntaxError ||
          error instanceof Error && error.message === 'Invalid Hejhome Partners response.')) {
        detail = { outcome: 'invalid-response' };
        invalid();
      } else {
        detail = { outcome: 'network-error', networkCode: diagnosticNetworkCode(error) };
      }
      throw error;
    } finally {
      const route = diagnosticRoute(path);
      if (route && this.#onDiagnostic) {
        this.#onDiagnostic({ at: new Date().toISOString(), route, method, durationMs: Math.round(performance.now() - started), status, ...detail });
      }
    }
  }

  async #list<T>(path: string, query: URLSearchParams, valid: (value: unknown) => value is T): Promise<T[]> {
    const result: T[] = [];
    const seen = new Set<string>();
    query.set('pageSize', String(PAGE_SIZE));
    while (true) {
      const data = await this.#request(path, query, 'GET', 200, undefined, data => {
        if (!object(data) || !Array.isArray(data.items) || !data.items.every(valid) || !object(data.page)) {
          invalid();
        }
        const token = data.page.nextPageToken;
        if (token !== undefined && (typeof token !== 'string' || !token || seen.has(token))) {
          invalid();
        }
        return { items: data.items as T[], token };
      });
      result.push(...data.items);
      const token = data.token;
      if (token === undefined) {
        return result;
      }
      seen.add(token);
      query.set('pageToken', token);
    }
  }

  listLinkedAccounts(): Promise<LinkedAccount[]> {
    return this.#list('linked-accounts', new URLSearchParams(), isAccount);
  }

  listSpaces(filter: SpaceFilter = {}): Promise<Space[]> {
    const query = new URLSearchParams();
    if (filter.linkedAccountId !== undefined) {
      query.set('linkedAccountId', filter.linkedAccountId);
    }
    if (filter.type !== undefined) {
      query.set('type', filter.type);
    }
    return this.#list('spaces', query, isSpace);
  }

  async getSpace(id: string): Promise<Space> {
    return this.#request('spaces/' + pathId(id), new URLSearchParams(), 'GET', 200, undefined,
      data => isSpace(data) && data.id === id ? data : invalid());
  }

  listDevices(filter: DeviceFilter = {}): Promise<Device[]> {
    return this.#list('devices', spaceQuery(filter), isDevice);
  }

  async listDeviceCapabilities(id: string): Promise<CapabilityDescriptor[]> {
    return this.#request(deviceRoute(id, 'capabilities'), new URLSearchParams(), 'GET', 200, undefined, data => {
      if (!object(data) || data.deviceId !== id || !Array.isArray(data.capabilities) || !data.capabilities.every(isDescriptor)) {
        invalid();
      }
      return data.capabilities as CapabilityDescriptor[];
    });
  }

  listDeviceStates(filter: DeviceFilter = {}): Promise<DeviceStateResponse[]> {
    return this.#list('devices/states', spaceQuery(filter), isState);
  }

  async getDeviceState(id: string): Promise<DeviceStateResponse> {
    return this.#request(deviceRoute(id, 'state'), new URLSearchParams(), 'GET', 200, undefined,
      data => isState(data) && data.deviceId === id ? data : invalid());
  }

  async controlDevice(id: string, body: ControlRequest): Promise<void> {
    await this.#request(deviceRoute(id, 'control'), new URLSearchParams(), 'POST', 202, body);
  }

  async sendDeviceCommand(id: string, body: DeviceCommandRequest): Promise<void> {
    await this.#request(deviceRoute(id, 'commands'), new URLSearchParams(), 'POST', 202, body);
  }

  listAccessLogs(id: string, period: LogPeriod): Promise<AccessLog[]> {
    return this.#list(deviceRoute(id, 'access-logs'), logQuery(period), isLog);
  }

  listAlarmLogs(id: string, period?: LogPeriod): Promise<AlarmLog[]> {
    return this.#list(deviceRoute(id, 'alarm-logs'), logQuery(period), isLog);
  }

  listPasscodes(id: string, options: { includeExpired?: boolean } = {}): Promise<TemporaryPasscode[]> {
    const query = new URLSearchParams();
    if (options.includeExpired !== undefined) {
      query.set('includeExpired', String(options.includeExpired));
    }
    return this.#list(deviceRoute(id, 'passcodes'), query, isPasscode);
  }

  async createPasscode(id: string, body: CreatePasscodeRequest): Promise<TemporaryPasscode> {
    return this.#request(deviceRoute(id, 'passcodes'), new URLSearchParams(), 'POST', 201, body,
      data => isPasscode(data) ? data : invalid());
  }

  async updatePasscode(id: string, passcodeId: string, body: UpdatePasscodeRequest): Promise<TemporaryPasscode> {
    return this.#request(passcodeRoute(id, passcodeId), new URLSearchParams(), 'PUT', 200, body,
      data => isPasscode(data) && data.id === passcodeId ? data : invalid());
  }

  async deletePasscode(id: string, passcodeId: string): Promise<void> {
    await this.#request(passcodeRoute(id, passcodeId), new URLSearchParams(), 'DELETE', 204);
  }

  async freezePasscode(id: string, passcodeId: string): Promise<void> {
    await this.#request(passcodeRoute(id, passcodeId) + '/freeze', new URLSearchParams(), 'POST', 204);
  }

  async unfreezePasscode(id: string, passcodeId: string): Promise<void> {
    await this.#request(passcodeRoute(id, passcodeId) + '/unfreeze', new URLSearchParams(), 'POST', 204);
  }
}
