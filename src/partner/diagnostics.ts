const routes = [
  'linked-accounts', 'spaces', 'spaces/:space', 'devices', 'devices/states',
  'devices/:device/capabilities', 'devices/:device/state', 'devices/:device/control',
  'devices/:device/commands', 'devices/:device/access-logs', 'devices/:device/alarm-logs',
  'devices/:device/passcodes', 'devices/:device/passcodes/:passcode',
  'devices/:device/passcodes/:passcode/freeze', 'devices/:device/passcodes/:passcode/unfreeze',
] as const;

type Route = typeof routes[number];
const networkCodes = [
  'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH',
  'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET', 'CERT_HAS_EXPIRED', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'SELF_SIGNED_CERT_IN_CHAIN',
] as const;
const apiCodes = [
  'ABORTED', 'API_KEY_IP_NOT_ALLOWED', 'DEVICE_COMMAND_FAILED', 'DEVICE_NOT_FOUND', 'DEVICE_NOT_READY', 'DEVICE_OFFLINE',
  'INTERNAL_ERROR', 'INVALID_ARGUMENT', 'INVALID_PASSCODE', 'NOT_IMPLEMENTED', 'NOT_SUPPORTED', 'ORGANIZATION_INACTIVE',
  'PASSCODE_DUPLICATE', 'PERMISSION_DENIED', 'SERVICE_UNAVAILABLE',
] as const;
export const diagnosticLimit = 50;
const outcomes = ['ok', 'http-error', 'invalid-response', 'timeout', 'aborted', 'network-error'] as const;

export interface PartnerDiagnostic {
  at: string;
  route: Route;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  durationMs: number;
  outcome: typeof outcomes[number];
  status?: number | undefined;
  apiCode?: typeof apiCodes[number] | undefined;
  networkCode?: typeof networkCodes[number] | undefined;
  retryAfterMs?: number | undefined;
  items?: number;
}

export function diagnosticRoute(path: string): Route | undefined {
  const actual = path.split('/');
  return routes.find(route => {
    const parts = route.split('/');
    return parts.length === actual.length && parts.every((part, index) => part.startsWith(':') || part === actual[index]);
  });
}

export function diagnosticApiCode(code: unknown): PartnerDiagnostic['apiCode'] {
  return apiCodes.find(known => known === code);
}

export function diagnosticNetworkCode(error: unknown): PartnerDiagnostic['networkCode'] {
  const code = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
  return networkCodes.find(known => known === code);
}

export function diagnosticTimestamp(value: unknown): string | undefined {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) ? value : undefined;
}

export function formatPartnerDiagnostic(value: unknown): string | undefined {
  const entry = value as Partial<PartnerDiagnostic> | null;
  if (!entry?.route || !routes.includes(entry.route) || !entry.method ||
      !['GET', 'POST', 'PUT', 'DELETE'].includes(entry.method) || !entry.outcome ||
      !outcomes.includes(entry.outcome) || !diagnosticTimestamp(entry.at) ||
      typeof entry.durationMs !== 'number' || !Number.isSafeInteger(entry.durationMs) || entry.durationMs < 0) {
    return;
  }
  const parts = [entry.at, 'Cloud', entry.method, '/v3/' + entry.route, entry.outcome];
  if (typeof entry.status === 'number' && Number.isInteger(entry.status) && entry.status >= 100 && entry.status <= 599) {
    parts.push('HTTP ' + entry.status);
  }
  parts.push(entry.durationMs + ' ms');
  if (diagnosticApiCode(entry.apiCode)) {
    parts.push(String(entry.apiCode));
  }
  if (entry.networkCode && networkCodes.includes(entry.networkCode)) {
    parts.push(entry.networkCode);
  }
  if (typeof entry.retryAfterMs === 'number' && Number.isSafeInteger(entry.retryAfterMs) && entry.retryAfterMs >= 0) {
    parts.push('Retry-After ' + entry.retryAfterMs + ' ms');
  }
  if (typeof entry.items === 'number' && Number.isSafeInteger(entry.items) && entry.items >= 0 && entry.items <= 100) {
    parts.push('items=' + entry.items);
  }
  return parts.join(' · ');
}
