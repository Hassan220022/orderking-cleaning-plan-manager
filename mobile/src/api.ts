import type { Photo, Profile, Room, RoomIdentity, Scan, ScanInput, Session } from './domain';
import { cleanRoom } from './domain';

const BASE = (process.env.EXPO_PUBLIC_API_URL ?? '').replace(/\/+$/, '');
function timeout(value: string | undefined, fallback: number) {
  const ms = Number(value);
  return value && Number.isFinite(ms) ? Math.min(90000, Math.max(5000, ms)) : fallback;
}
const NORMAL_TIMEOUT = timeout(process.env.EXPO_PUBLIC_API_TIMEOUT_MS, 30000);
const SYNC_TIMEOUT = timeout(process.env.EXPO_PUBLIC_SYNC_TIMEOUT_MS, 45000);

/** Difference between the API server clock and the device clock, in milliseconds. */
let serverOffsetMs = 0;

/** Clock-safe "now": compare expiry against the server-adjusted time. */
export function now() {
  return Date.now() + serverOffsetMs;
}

export function resetServerClock() {
  serverOffsetMs = 0;
}

function syncServerClock(response: Response) {
  const header = response.headers.get('date');
  if (!header) return;
  const serverTime = Date.parse(header);
  if (Number.isFinite(serverTime)) serverOffsetMs = serverTime - Date.now();
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}
const asRec = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
const extractArray = (v: unknown, keys: string[]): unknown[] => {
  if (Array.isArray(v)) return v;
  const r = asRec(v);
  for (const k of keys) if (Array.isArray(r[k])) return r[k] as unknown[];
  return [];
};
async function call<T>(path: string, method = 'GET', token?: string, body?: unknown): Promise<T> {
  if (!BASE) throw new ApiError(0, 'Set EXPO_PUBLIC_API_URL before opening the app.');
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    path === '/scans/sync' ? SYNC_TIMEOUT : path === '/scans/resolve' ? 8000 : NORMAL_TIMEOUT,
  );
  try {
    const response = await fetch(BASE + path, {
      method,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    syncServerClock(response);
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      throw new ApiError(
        response.status,
        String(asRec(data).message ?? `Request failed (${response.status})`),
      );
    }
    return data as T;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    if (controller.signal.aborted) {
      throw new ApiError(
        408,
        'The server took too long. Your saved scans will retry automatically.',
      );
    }
    throw new ApiError(0, 'Can’t reach the server. Check your connection and try again.');
  } finally {
    clearTimeout(timer);
  }
}
export const failure = (error: unknown) =>
  error instanceof Error ? error.message : 'Something went wrong.';
export function isRetryable(error: unknown) {
  return (
    error instanceof ApiError &&
    (error.status === 0 ||
      error.status === 408 ||
      error.status === 425 ||
      error.status === 429 ||
      error.status >= 500)
  );
}
/** The server already holds this resource, so replaying the write is a success. */
export function isConflict(error: unknown) {
  return error instanceof ApiError && error.status === 409;
}
function parseProfile(data: unknown): Profile | null {
  const v = asRec(data);
  const p = asRec(v.profile ?? v.user ?? data);
  if (typeof p.id !== 'string') return null;
  return {
    id: p.id,
    name: String(p.name ?? p.full_name ?? p.email ?? 'Cleaning staff'),
    email: typeof p.email === 'string' ? p.email : undefined,
    role: p.role === 'admin' ? 'admin' : 'staff',
  };
}
function optionalToken(...values: unknown[]) {
  return values.find((value): value is string => typeof value === 'string' && value.length > 0);
}
/** Server-adjusted expiry in milliseconds; `expires_at` wins over a relative TTL. */
export function expiryFrom(expiresAt: unknown, expiresIn: unknown) {
  const exp = Number(expiresAt ?? 0);
  if (exp > 0) return exp > 1e12 ? exp : exp * 1000;
  const ttl = Number(expiresIn ?? 3600);
  return now() + ttl * 1000;
}
async function toSession(input: unknown): Promise<Session | null> {
  const r = asRec(input);
  const s = asRec(r.session ?? r);
  const token = optionalToken(s.access_token, s.accessToken, r.token, r.accessToken, r.jwt);
  if (typeof token !== 'string') return null;
  const expiresAt = expiryFrom(
    s.expires_at ?? s.expiresAt ?? r.expires_at,
    s.expires_in ?? r.expires_in,
  );
  const refreshToken = optionalToken(
    s.refresh_token,
    s.refreshToken,
    r.refresh_token,
    r.refreshToken,
  );
  const profile =
    parseProfile(r.profile ?? r.user ?? s.user) ??
    parseProfile(await call('/auth/me', 'GET', token));
  if (!profile) throw new ApiError(500, 'Could not load your profile.');
  return { token, expiresAt, profile, ...(refreshToken ? { refreshToken } : {}) };
}
export const api = {
  signIn: (email: string, password: string) =>
    call('/auth/login', 'POST', undefined, { email, password }).then(toSession),
  refresh: (refreshToken: string) =>
    call('/auth/refresh', 'POST', undefined, { refresh_token: refreshToken }).then(toSession),
  register: (name: string, email: string, password: string) =>
    call('/auth/register', 'POST', undefined, { name, email, password }).then(toSession),
  forgot: (email: string) => call('/auth/forgot-password', 'POST', undefined, { email }),
  reset: (email: string, code: string, password: string) =>
    call('/auth/reset-password', 'POST', undefined, { email, code, password }),
  me: (token: string) => call('/auth/me', 'GET', token).then((v) => parseProfile(v)),
  rooms: async (token: string) =>
    extractArray(await call('/rooms/my', 'GET', token), ['rooms', 'items', 'data'])
      .map(cleanRoom)
      .filter((r): r is Room => r !== null),
  history: async (token: string, page: number) => {
    const data = await call(`/scans/my?page=${page}&limit=20`, 'GET', token);
    const rows = extractArray(data, ['scans', 'items', 'data']) as Scan[];
    const r = asRec(data),
      p = asRec(r.pagination);
    return {
      rows,
      more:
        typeof (r.has_more ?? p.has_more) === 'boolean'
          ? Boolean(r.has_more ?? p.has_more)
          : typeof r.total === 'number'
            ? page * 20 < r.total
            : rows.length >= 20,
    };
  },
  resolveQr: async (token: string, qr_token: string, scanned_at: string) =>
    resolveRoomIdentity(await call('/scans/resolve', 'POST', token, { qr_token, scanned_at })),
  sync: (token: string, input: ScanInput[]) => call('/scans/sync', 'POST', token, { scans: input }),
  photo: (token: string, id: string, photo: Photo) =>
    call(`/scans/${encodeURIComponent(id)}/photo`, 'POST', token, {
      base64: photo.data,
      mime_type: photo.mime,
    }),
};
export function resolveRoomIdentity(
  data: unknown,
  roomNames?: ReadonlyMap<string, string>,
): RoomIdentity | undefined {
  const info = asRec(data);
  const id = info.room_id;
  if (typeof id !== 'string') return undefined;
  const name = typeof info.room_name === 'string' ? info.room_name.trim() : roomNames?.get(id);
  if (!name) return undefined;
  return {
    id,
    name,
    ...(typeof info.floor === 'string' || typeof info.floor === 'number'
      ? { floor: String(info.floor) }
      : {}),
  };
}
export type SyncOutcome = {
  ok: boolean;
  retry: boolean;
  error?: string;
  room?: RoomIdentity;
};
export function syncOutcome(
  response: unknown,
  scanId: string,
  roomNames?: ReadonlyMap<string, string>,
): SyncOutcome {
  const list = extractArray(response, ['results', 'items', 'scans', 'data']);
  const row = list
    .map(asRec)
    .find(
      (v) =>
        v.scan_id === scanId ||
        v.id === scanId ||
        asRec(v.scan).id === scanId ||
        asRec(v.scan).scan_id === scanId,
    );
  if (!row) return { ok: false, retry: true };
  const status = String(row.status ?? '').toLowerCase();
  if (
    row.ok === true ||
    row.success === true ||
    row.duplicate === true ||
    [
      'synced',
      'created',
      'accepted',
      'duplicate',
      'exists',
      'ok',
      'confirmed',
      'already_exists',
    ].includes(status) ||
    (!row.error && asRec(row.scan).id === scanId)
  ) {
    const room = resolveRoomIdentity(row.scan, roomNames);
    return { ok: true, retry: false, ...(room ? { room } : {}) };
  }
  const code = Number(row.statusCode ?? row.status_code ?? asRec(row.error).statusCode ?? 0);
  const message = String(
    row.message ??
      asRec(row.error).message ??
      (typeof row.error === 'string' ? row.error : 'The server did not accept this scan.'),
  );
  return {
    ok: false,
    retry: row.retryable === true || code === 408 || code === 425 || code === 429 || code >= 500,
    error: message,
  };
}
