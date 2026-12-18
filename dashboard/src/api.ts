export type Staff = { id: string; name: string; role: string; email?: string };
export type Room = {
  id: string;
  name: string;
  floor: string | number;
  qr_token: string;
  is_active: boolean;
  schedules?: Schedule[];
};
export type Schedule = {
  id: string;
  room_id: string;
  assigned_to: string;
  frequency: string;
  window_start: string;
  window_end: string;
  is_active: boolean;
  weekday?: number | null;
};
export type Scan = {
  id: string;
  room_id: string;
  user_id: string;
  scanned_at: string;
  synced_at: string;
  is_late?: boolean;
  checklist?: Record<string, boolean | string | number | null> | null;
  photo_signed_url?: string | null;
  room_name?: string;
  staff_name?: string;
};
export type Miss = {
  schedule_id: string;
  room_id: string;
  room_name?: string;
  assigned_to?: string;
  staff_name?: string;
  date?: string;
  occurrence_date?: string;
  window_start?: string;
  window_end?: string;
  status?: string;
  missed?: boolean;
};
export type AuditEntry = {
  id: string | number;
  scan_id: string;
  actor_id: string;
  action: string;
  created_at: string;
  hash: string;
  prev_hash: string | null;
  room_name?: string;
  staff_name?: string;
  actor_name?: string | null;
};
export type Audit = {
  valid: boolean;
  checked?: number;
  count?: number;
  first_invalid_id?: string | number | null;
  head_hash?: string | null;
};
export type Summary = {
  cleanings_today: number;
  overdue_today: number;
  missed_rooms: number;
  staff_on_duty: number;
};
export type AuthResponse = {
  access_token?: unknown;
  refresh_token?: unknown;
  expires_at?: unknown;
};
export type List<T> =
  | T[]
  | {
      items?: T[];
      data?: T[];
      rows?: T[];
      rooms?: T[];
      schedules?: T[];
      scans?: T[];
      staff?: T[];
      overdue?: T[];
      entries?: T[];
      total?: number;
      page?: number;
      page_size?: number;
      next_page?: number | null;
    };
export function list<T>(value: List<T>): T[] {
  return Array.isArray(value)
    ? value
    : (value.items ??
        value.data ??
        value.rows ??
        value.rooms ??
        value.schedules ??
        value.scans ??
        value.staff ??
        value.overdue ??
        value.entries ??
        []);
}
const BASE = (import.meta.env.VITE_API_URL || 'http://localhost:4100').replace(/\/$/, '');
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}
/** 401 means the access token expired; 403 means the admin role was revoked. */
export const isUnauthorized = (error: unknown) =>
  error instanceof ApiError && (error.status === 401 || error.status === 403);
export async function api<T>(
  path: string,
  token?: string,
  options: {
    method?: 'POST' | 'PATCH';
    body?: object;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const response = await request(path, token, options);
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}
async function request(
  path: string,
  token?: string,
  options: { method?: string; body?: object; signal?: AbortSignal } = {},
) {
  let response: Response;
  try {
    response = await fetch(BASE + path, {
      method: options.method,
      signal: options.signal,
      cache: 'no-store',
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') throw e;
    throw new ApiError(
      0,
      'Could not reach the Cleaning Plan API. Check your connection and try again.',
    );
  }
  if (!response.ok) {
    const detail: { message?: string } = await response.json().catch(() => ({}));
    throw new ApiError(
      response.status,
      detail.message ||
        (response.status === 401
          ? 'Your session expired. Sign in again.'
          : response.status === 403
            ? 'Administrator access is required.'
            : 'The service returned an error.'),
    );
  }
  return response;
}
export function query(values: Record<string, string | number | undefined>) {
  const result = new URLSearchParams();
  Object.entries(values).forEach(([key, value]) => {
    if (value !== '' && value !== undefined) result.set(key, String(value));
  });
  return result.size ? `?${result.toString()}` : '';
}
export async function getProof(
  token: string,
  filters: { room_id: string; user_id?: string; from?: string; to?: string },
  format: 'csv' | 'pdf',
) {
  return (await request(`/reports/proof${query({ ...filters, format })}`, token)).blob();
}
export async function refreshAccessToken(refreshToken: string): Promise<AuthResponse> {
  return api<AuthResponse>('/auth/refresh', undefined, {
    method: 'POST',
    body: { refresh_token: refreshToken },
  });
}
export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
