import type { SupabaseClient } from '@supabase/supabase-js';
import { dbError, first, isRangeUnsatisfiable, isRow, type Row, row, rows } from '../http.js';
import { mapProofUrls, redactProof } from '../proof-access.js';
import { cairoBoundary, plusDay } from '../reports.js';
import type * as s from '../schemas.js';

export type ScanQuery = {
  room_id?: string;
  user_id?: string;
  staff_id?: string;
  from?: string;
  to?: string;
  page: number;
  limit: number;
};

/** Accept either a raw QR token or a link carrying `?token=`. */
export function qrToken(value: string) {
  const raw = value.trim();
  if (!raw.includes('://')) return raw;
  try {
    return new URL(raw).searchParams.get('token') ?? raw;
  } catch {
    return raw;
  }
}

/** Check the decoded bytes really are the declared image format. */
export function isPhoto(input: Buffer, mime: string) {
  if (input.length < 12) return false;
  if (mime === 'image/jpeg') return input.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
  if (mime === 'image/png') {
    return input.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  }
  return input.toString('ascii', 0, 4) === 'RIFF' && input.toString('ascii', 8, 12) === 'WEBP';
}

export async function confirmScan(db: SupabaseClient, b: s.ScanInput): Promise<Row> {
  const { data, error } = await db.rpc('confirm_cleaning_scan', {
    p_scan_id: b.scan_id,
    p_qr_token: qrToken(b.qr_token),
    p_scanned_at: b.scanned_at,
    p_checklist: b.checklist,
  });
  dbError(error);
  return redactProof(row(first<Row>(data)));
}

export async function scanRoomLabels(db: SupabaseClient, records: Row[], strict = true) {
  const roomIds = [
    ...new Set(
      records.flatMap((record) => (typeof record.room_id === 'string' ? [record.room_id] : [])),
    ),
  ];
  if (!roomIds.length) return new Map<string, Row>();
  const lookup = await db.rpc('cleaning_scan_room_names', { p_rooms: roomIds });
  if (strict) dbError(lookup.error);
  return new Map(rows(lookup.data).map((room) => [String(room.room_id), room]));
}

export function withScanRoom(record: Row, labels: Map<string, Row>) {
  const room = labels.get(String(record.room_id));
  return room ? { ...record, room_name: room.name, floor: room.floor } : record;
}

type ScanPage = {
  items: Row[];
  total: number;
  page: number;
  limit: number;
};

/**
 * Shared scan listing for staff history, the admin proof trail and reports.
 * A page beyond the last row (PostgREST PGRST103 / 416) is an empty page.
 */
export async function listScanRows(
  db: SupabaseClient,
  q: ScanQuery,
  own?: string,
  includeProofLinks = false,
): Promise<ScanPage> {
  const start = (q.page - 1) * q.limit;
  let dataQuery = db
    .from('scans')
    .select('*,staff:profiles!scans_user_id_fkey(name)', { count: 'exact' })
    .order('scanned_at', { ascending: false })
    .order('id')
    .range(start, start + q.limit - 1);
  if (q.room_id) dataQuery = dataQuery.eq('room_id', q.room_id);
  const userId = own ?? q.user_id ?? q.staff_id;
  if (userId) dataQuery = dataQuery.eq('user_id', userId);
  if (q.from) dataQuery = dataQuery.gte('scanned_at', cairoBoundary(q.from));
  if (q.to) dataQuery = dataQuery.lt('scanned_at', cairoBoundary(plusDay(q.to, 1)));
  const result = await dataQuery;
  if (isRangeUnsatisfiable(result.error)) {
    if (q.page <= 1) {
      return { items: [], total: 0, page: q.page, limit: q.limit };
    }
    let countQuery = db.from('scans').select('id', { head: true, count: 'exact' });
    if (q.room_id) countQuery = countQuery.eq('room_id', q.room_id);
    if (userId) countQuery = countQuery.eq('user_id', userId);
    if (q.from) countQuery = countQuery.gte('scanned_at', cairoBoundary(q.from));
    if (q.to) countQuery = countQuery.lt('scanned_at', cairoBoundary(plusDay(q.to, 1)));
    const counted = await countQuery;
    return { items: [], total: counted.count ?? 0, page: q.page, limit: q.limit };
  }
  dbError(result.error);
  const items = rows(result.data);
  const labels = await scanRoomLabels(db, items);
  const links = includeProofLinks ? await mapProofUrls(db, items) : new Map<string, string>();
  const shaped = items.map((item) => {
    const { staff, ...record } = item;
    const details = withScanRoom(redactProof(record), labels);
    const base = {
      room_name: 'Room',
      floor: null,
      ...details,
      staff_name: isRow(staff) ? staff.name : 'Cleaning staff',
    };
    if (!includeProofLinks) return base;
    const path = record.photo_url;
    return {
      ...base,
      photo_signed_url: typeof path === 'string' ? (links.get(path) ?? null) : null,
    };
  });
  return {
    items: shaped,
    total: result.count ?? 0,
    page: q.page,
    limit: q.limit,
  };
}
