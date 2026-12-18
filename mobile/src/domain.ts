export type Role = 'staff' | 'admin';
export type Profile = { id: string; name: string; email?: string; role: Role };
export type Session = { token: string; expiresAt: number; profile: Profile };
export type RoomStatus = 'due' | 'done' | 'overdue';
export type Room = {
  id: string;
  name: string;
  floor: string;
  status: RoomStatus;
  window_start: string;
  window_end: string;
  description?: string;
  checklist?: string[];
};
export type Scan = {
  id: string;
  room_id: string;
  scanned_at: string;
  synced_at?: string;
  room_name?: string;
  room?: { name: string };
  checklist?: unknown;
  photo_url?: string | null;
  photo_signed_url?: string | null;
  has_photo?: boolean;
};
export type ScanInput = {
  scan_id: string;
  qr_token: string;
  scanned_at: string;
  checklist?: Record<string, boolean>;
};
export type Photo = { data: string; mime: 'image/jpeg' };
export type RoomIdentity = { id: string; name: string; floor?: string };
export type Pending = {
  input: ScanInput;
  photo?: Photo;
  scanSynced?: boolean;
  error?: string;
  room?: RoomIdentity;
};
export type Receipt = {
  id: string;
  scannedAt: string;
  room?: RoomIdentity;
  state: 'queued' | 'proof-pending' | 'synced' | 'rejected' | 'proof-rejected';
  error?: string;
};

const tokenPattern = /^[\w~.-]{16,256}$/;
export function parseQR(raw: string): string | null {
  const s = raw.trim();
  if (tokenPattern.test(s)) return s;
  try {
    const u = new URL(s);
    if (u.hash || u.search) return null;
    if (!['cleaningplan:', 'cleaning-plan:'].includes(u.protocol)) return null;
    const m =
      u.hostname === 'room' || u.hostname === 'scan'
        ? /^\/([^/]+)$/.exec(u.pathname)
        : /^\/(?:room|scan)\/([^/]+)$/.exec(u.pathname);
    return m?.[1] && tokenPattern.test(m[1]) ? m[1] : null;
  } catch {
    return null;
  }
}
export function matches(
  room: Room,
  query: string,
  floor: string,
  status: string,
): boolean {
  return (
    (floor === 'All' || room.floor === floor) &&
    (status === 'All' || status.toLowerCase() === room.status) &&
    (query.trim() === '' ||
      `${room.name} ${room.floor}`
        .toLowerCase()
        .includes(query.trim().toLowerCase()))
  );
}
export function labelTime(input: string) {
  if (!input) return '—';
  if (/^\d{2}:\d{2}/.test(input)) {
    const h = Number(input.slice(0, 2)),
      m = input.slice(3, 5);
    return `${h % 12 || 12}:${m} ${h < 12 ? 'AM' : 'PM'}`;
  }
  const d = new Date(input);
  return Number.isNaN(d.valueOf())
    ? '—'
    : new Intl.DateTimeFormat('en-EG', {
        timeZone: 'Africa/Cairo',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      }).format(d);
}
export function formatScanTime(input: string) {
  const d = new Date(input);
  if (Number.isNaN(d.valueOf())) return 'Unknown time';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(d);
}
export function cleanRoom(input: unknown): Room | null {
  if (!input || typeof input !== 'object') return null;
  const r = input as Record<string, unknown>;
  const src =
    r.room && typeof r.room === 'object'
      ? (r.room as Record<string, unknown>)
      : r;
  const v = String(r.status ?? r.due_status ?? 'due').toLowerCase();
  const id = src.id ?? r.room_id;
  if (typeof id !== 'string' || typeof src.name !== 'string') return null;
  return {
    id,
    name: src.name,
    floor: String(src.floor ?? '—'),
    status:
      v === 'done' || v === 'completed'
        ? 'done'
        : v === 'overdue' || v === 'missed'
          ? 'overdue'
          : 'due',
    window_start: String(
      r.window_starts_at ?? r.window_start ?? r.planned_start ?? '',
    ),
    window_end: String(r.window_ends_at ?? r.window_end ?? r.planned_end ?? ''),
    ...(typeof src.description === 'string'
      ? { description: src.description }
      : {}),
  };
}
export function dayKey(now = new Date()): string {
  const pts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  return ['year', 'month', 'day']
    .map((k) => pts.find((p) => p.type === k)?.value || '')
    .join('-');
}
export function previewChecklists() {
  return ['Surfaces wiped', 'Bins emptied', 'Floor cleaned'] as const;
}
