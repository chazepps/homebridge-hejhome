import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { acquireStartupLock } from '../storage/fileLock.js';
import { PartnerAccountStore, PartnerSettingsError, assertSettingsRevision, getConnection } from './accounts.js';
import { PartnerApiError, type LogPeriod, type PartnerClient } from './client.js';
import type { PartnerRuntime } from './runtime.js';
import type { CapabilityCommand, CapabilityDescriptor, CreatePasscodeRequest, DeviceCommandRequest, TemporaryPasscode } from './types.js';

type Fields = Record<string, unknown>;
export interface PartnerUiRequest extends Fields {
  kind: string;
  revision: string;
  accountId: string;
  deviceId?: string;
  linkedAccountId?: string;
}
const unavailable = 'Homebridge 실행 상태를 확인해 주세요.';
const uncertain = '요청 결과를 확인할 수 없습니다. 상태를 다시 조회해 주세요.';
const invalid = () => new PartnerSettingsError('요청 값과 기기 지원 범위를 확인해 주세요.');
function object(value: unknown): value is Fields {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
export function publicPartnerError(error: unknown): string {
  if (error instanceof PartnerSettingsError) {
    return error.message;
  }
  if (error instanceof PartnerApiError) {
    const known: Record<number, string> = { 400: '요청 값을 확인해 주세요.', 401: 'API 키를 확인해 주세요.',
      403: '허용 IP와 접근 권한을 확인해 주세요.', 404: '대상을 찾을 수 없습니다.', 409: '현재 기기 상태에서 요청을 적용할 수 없습니다.',
      422: '기기가 지원하지 않는 요청입니다.', 429: '호출 한도를 초과했습니다. 잠시 후 다시 시도해 주세요.' };
    return (known[error.status] ?? uncertain) + ' (HTTP ' + error.status + ')';
  }
  return uncertain;
}
function doorPeriod(raw: unknown, required: boolean): LogPeriod | undefined {
  if (!required && (!raw || (object(raw) && !Object.keys(raw).length))) {
    return;
  }
  if (!object(raw) || typeof raw.startDateTime !== 'string' || typeof raw.endDateTime !== 'string') {
    throw invalid();
  }
  const seconds = (Date.parse(raw.endDateTime) - Date.parse(raw.startDateTime)) / 1000;
  if (![raw.startDateTime, raw.endDateTime].every(x => /(?:Z|[+-]\d\d:\d\d)$/i.test(x)) || !Number.isFinite(seconds) || seconds <= 0 || seconds > 14*86400) {
    throw invalid();
  }
  return { startDateTime: raw.startDateTime, endDateTime: raw.endDateTime };
}
function publicPasscode(value: TemporaryPasscode): TemporaryPasscode {
  const { id, status, name, type, startDateTime, endDateTime, schedules } = value;
  return { id, status, ...(name !== undefined && { name }), ...(type !== undefined && { type }),
    ...(startDateTime !== undefined && { startDateTime }), ...(endDateTime !== undefined && { endDateTime }),
    ...(schedules !== undefined && { schedules: schedules.map(({ days, startTime, endTime }) => ({
      ...(days !== undefined && { days }), ...(startTime !== undefined && { startTime }), ...(endTime !== undefined && { endTime }),
    })) }) };
}
const pinActions = new Map([
  ['createPasscode', 'CREATE'], ['updatePasscode', 'UPDATE'], ['deletePasscode', 'DELETE'],
  ['freezePasscode', 'FREEZE'], ['unfreezePasscode', 'UNFREEZE'],
]);
async function door(client: PartnerClient, id: string, descriptors: CapabilityDescriptor[], message: PartnerUiRequest): Promise<unknown> {
  const { operation, passcodeId, query, body } = message;
  if (typeof operation !== 'string') {
    throw invalid();
  }
  const capability = operation === 'listAccessLogs' ? 'accessLog' : operation === 'listAlarmLogs' ? 'alarmLog' : 'passcodeManagement';
  const descriptor = descriptors.find(d => d.type === capability);
  if (!descriptor) {
    throw invalid();
  }
  switch (operation) {
    case 'listAccessLogs':
      return client.listAccessLogs(id, doorPeriod(query, true)!);
    case 'listAlarmLogs':
      return client.listAlarmLogs(id, doorPeriod(query, false));
    case 'listPasscodes':
      return (await client.listPasscodes(id, { includeExpired: object(query) && query.includeExpired === true })).map(publicPasscode);
  }
  const action = pinActions.get(operation);
  if (!action || !descriptor.commands?.includes(action)) {
    throw invalid();
  }
  if (operation !== 'createPasscode' && (typeof passcodeId !== 'string' || !passcodeId)) {
    throw invalid();
  }
  if (operation === 'createPasscode' || operation === 'updatePasscode') {
    if (!object(body) || typeof body.name !== 'string' || !body.name.trim() || typeof body.passcode !== 'string'
      || !/^[0-9]{6}$/.test(body.passcode) || (body.type !== 'MULTIPLE' && body.type !== 'ONE_TIME')) {
      throw invalid();
    }
    const value = body as unknown as CreatePasscodeRequest;
    const result = operation === 'createPasscode' ? await client.createPasscode(id, value) : await client.updatePasscode(id, passcodeId as string, value);
    return publicPasscode(result);
  }
  if (operation === 'deletePasscode') {
    await client.deletePasscode(id, passcodeId as string);
  } else if (operation === 'freezePasscode') {
    await client.freezePasscode(id, passcodeId as string);
  } else {
    await client.unfreezePasscode(id, passcodeId as string);
  }
  return { ok: true, accepted: true };
}
function directory(storagePath: string): string {
  return path.join(storagePath, 'hejhome', 'v4');
}
const endpoint = (storagePath: string) => path.join(directory(storagePath), 'rpc.json');
async function readBody(message: http.IncomingMessage, limit: number): Promise<unknown> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of message) {
    const bytes = Buffer.from(chunk);
    length += bytes.length;
    if (length > limit) {
      throw invalid();
    }
    chunks.push(bytes);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export class PartnerUiRpcServer {
  private readonly secret = randomUUID();
  private server: http.Server | undefined;
  private scratch: string | undefined;
  private release: (() => Promise<void>) | undefined;
  private starting: Promise<void> | undefined;

  constructor(private readonly storagePath: string, private readonly run: (payload: PartnerUiRequest) => Promise<unknown>) {}
  start(): Promise<void> {
    this.starting ??= this.listen().catch(error => {
      this.starting = undefined;
      throw error;
    });
    return this.starting;
  }
  private async listen(): Promise<void> {
    const dir = directory(this.storagePath);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    this.release = await acquireStartupLock(path.join(dir, 'rpc.lock'));
    if (!this.release) {
      throw new PartnerSettingsError('이미 실행 중인 설정 연결이 있습니다.');
    }
    const temp = path.join(dir, this.secret + '.tmp');
    try {
      let address: string;
      if (process.platform === 'win32') {
        address = '\\\\.\\pipe\\hejhome-' + randomUUID();
      } else {
        this.scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'hej-rpc-'));
        address = path.join(this.scratch, 's');
        // macOS supports only 103 bytes even when TMPDIR is longer.
        if (Buffer.byteLength(address) > 100) {
          await fs.rmdir(this.scratch);
          this.scratch = await fs.mkdtemp('/tmp/hej-rpc-');
          address = path.join(this.scratch, 's');
        }
      }
      this.server = http.createServer(async (request, response) => {
        if (request.method !== 'POST' || request.url !== '/' || request.headers.authorization !== 'Bearer ' + this.secret) {
          response.writeHead(403).end();
          return;
        }
        try {
          const data = await readBody(request, 65536);
          if (!object(data) || typeof data.accountId !== 'string' || typeof data.revision !== 'string' || typeof data.kind !== 'string') {
            throw invalid();
          }
          const result = await this.run(data as PartnerUiRequest);
          response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ result: result ?? { ok: true } }));
        } catch (error) {
          response.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: publicPartnerError(error) }));
        }
      });
      this.server.requestTimeout = 30_000;
      await new Promise<void>((resolve, reject) => {
        const failed = (error: Error) => reject(error);
        this.server!.once('error', failed);
        this.server!.listen(address, () => {
          this.server!.removeListener('error', failed);
          resolve();
        });
      });
      await fs.writeFile(temp, JSON.stringify({ address, secret: this.secret }), { flag: 'wx', mode: 0o600 });
      await fs.rename(temp, endpoint(this.storagePath));
    } catch (error) {
      await this.cleanup();
      throw error;
    } finally {
      await fs.rm(temp, { force: true });
    }
  }
  async stop(): Promise<void> {
    await this.starting?.catch(() => {});
    await this.cleanup();
    this.starting = undefined;
  }
  private async cleanup(): Promise<void> {
    if (this.release) {
      await fs.rm(endpoint(this.storagePath), { force: true });
      if (this.server?.listening) {
        const server = this.server;
        const closed = new Promise<void>(resolve => server.close(() => resolve()));
        server.closeAllConnections();
        await closed;
      }
      if (this.scratch) {
        await fs.rm(this.scratch, { recursive: true, force: true });
      }
      await this.release();
      this.release = undefined;
    }
  }
}

export async function sendPartnerRequest(storagePath: string, payload: PartnerUiRequest): Promise<unknown> {
  let credentials;
  try {
    credentials = JSON.parse(await fs.readFile(endpoint(storagePath), 'utf8')) as { address: string; secret: string };
  } catch {
    throw new PartnerSettingsError(unavailable);
  }
  return new Promise((resolve, reject) => {
    const req = http.request({ socketPath: credentials.address, path: '/', method: 'POST', agent: false,
      headers: { authorization: 'Bearer ' + credentials.secret, 'content-type': 'application/json' } }, async response => {
      try {
        const body = await readBody(response, 8 * 1024 * 1024);
        if (!object(body)) {
          throw new PartnerSettingsError(uncertain);
        }
        if (response.statusCode !== 200) {
          throw new PartnerSettingsError(typeof body.error === 'string' ? body.error : uncertain);
        }
        resolve(body.result);
      } catch (error) {
        reject(error);
      }
    });
    req.setTimeout(45_000, () => req.destroy(new PartnerSettingsError(uncertain)));
    req.on('error', () => reject(new PartnerSettingsError(uncertain)));
    req.end(JSON.stringify(payload));
  });
}

export function createPartnerUiRpcServer(storagePath: string, runtime: PartnerRuntime): PartnerUiRpcServer {
  const store = new PartnerAccountStore(storagePath);
  return new PartnerUiRpcServer(storagePath, async request => {
    const settings = await store.load();
    assertSettingsRevision(settings, request.revision);
    const account = getConnection(settings, request.accountId);
    if (!account.enabled || (request.linkedAccountId !== undefined && request.linkedAccountId !== account.linkedAccountId)) {
      throw invalid();
    }
    if (request.kind === 'refresh') {
      await runtime.refresh(account.id, true);
      const view = runtime.snapshot().accounts.find(a => a.connectionId === account.id);
      if (view?.status !== 'ready') {
        if (view?.errorStatus) {
          throw new PartnerApiError(view.errorStatus);
        }
        throw new PartnerSettingsError('계정의 기기 목록을 갱신하지 못했습니다. 연결 상태를 확인해 주세요.');
      }
      return { ok: true };
    }
    const id = request.deviceId;
    if (typeof id !== 'string' || !id.length) {
      throw invalid();
    }
    if (request.kind === 'control' && Array.isArray(request.desired) && request.desired.length > 0) {
      return runtime.control(account.id, id, request.desired as CapabilityCommand[]);
    }
    if (request.kind === 'command' && object(request.command)) {
      return runtime.command(account.id, id, request.command as unknown as DeviceCommandRequest);
    }
    if (request.kind === 'door') {
      return runtime.withDevice(account.id, id, (client, device) => door(client, id, device.descriptors, request));
    }
    if (request.kind === 'verifyDevice') {
      return runtime.withDevice(account.id, id, async (client) => {
        await client.getDeviceState(id);
        return { ok: true };
      });
    }
    throw invalid();
  });
}
