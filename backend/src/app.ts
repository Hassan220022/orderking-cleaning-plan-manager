import Fastify, {
  LogController,
  type FastifyRequest,
  type FastifyReply,
} from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { type createClient, type SupabaseClient } from '@supabase/supabase-js';
import { type Config } from './config.js';
import * as s from './schemas.js';
import {
  cairoBoundary,
  cairoToday,
  period,
  plusDay,
  countAssignedStaff,
  proofCsv,
  proofPdf,
  type ProofRow,
} from './reports.js';

import { registerAuth } from './auth.js';
import {
  cleanError,
  dbError,
  first,
  HttpError,
  isRow,
  parse,
  row,
  rows,
  timedLimits,
  type ProviderError,
  type Row,
} from './http.js';
import { mapProofUrls, redactProof } from './proof-access.js';

type QueryFilter = {
  room_id?: string;
  user_id?: string;
  staff_id?: string;
  from?: string;
  to?: string;
};

export { HttpError } from './http.js';

function qrToken(value: string) {
  const raw = value.trim();
  if (!raw.includes('://')) return raw;
  try {
    return new URL(raw).searchParams.get('token') ?? raw;
  } catch {
    return raw;
  }
}
function isPhoto(input: Buffer, mime: string) {
  if (input.length < 12) return false;
  if (mime === 'image/jpeg')
    return input.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
  if (mime === 'image/png')
    return input
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  return (
    input.toString('ascii', 0, 4) === 'RIFF' &&
    input.toString('ascii', 8, 12) === 'WEBP'
  );
}

export async function createApp(
  config: Config,
  provider?: typeof createClient,
) {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      redact: [
        'req.headers.authorization',
        'req.headers.cookie',
        'res.headers.set-cookie',
      ],
    },
    bodyLimit: 1_048_576,
    trustProxy: config.TRUSTED_PROXY_IPS.length
      ? config.TRUSTED_PROXY_IPS
      : false,
    logController: new LogController({ disableRequestLogging: true }),
  });
  await app.register(cors, {
    origin: config.CORS_ORIGINS.split(',')
      .map((x) => x.trim())
      .filter(Boolean),
    methods: ['GET', 'POST', 'PATCH', 'OPTIONS'],
  });
  await app.register(rateLimit, { max: 180, timeWindow: '1 minute' });
  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff');
    if (req.url !== '/health') reply.header('cache-control', 'no-store');
    return payload;
  });
  app.setNotFoundHandler((_req, reply) =>
    reply.code(404).send(cleanError(404, 'Route not found.')),
  );
  app.setErrorHandler((error, req, reply) => {
    if (error instanceof HttpError)
      return reply
        .code(error.statusCode)
        .send(cleanError(error.statusCode, error.message));
    if (error instanceof RangeError)
      return reply.code(400).send(cleanError(400, error.message));
    const reported = isRow(error) ? Number(error.statusCode) : NaN;
    const status = reported >= 400 && reported < 500 ? reported : 500;
    if (status === 500) req.log.error({ error }, 'Unhandled backend error');
    const message =
      status === 500
        ? 'Something went wrong.'
        : status === 413
          ? 'Proof photo is too large.'
          : status === 429
            ? 'Too many requests; try again later.'
            : 'Invalid request.';
    return reply.code(status).send(cleanError(status, message));
  });
  const requireAuth = registerAuth(app, config, provider);
  async function confirm(db: SupabaseClient, b: s.ScanInput): Promise<Row> {
    const { data, error } = await db.rpc('confirm_cleaning_scan', {
      p_scan_id: b.scan_id,
      p_qr_token: qrToken(b.qr_token),
      p_scanned_at: b.scanned_at,
      p_checklist: b.checklist,
    });
    dbError(error);
    return redactProof(row(first<Row>(data)));
  }

  async function scanRoomLabels(
    db: SupabaseClient,
    records: Row[],
    strict = true,
  ) {
    const roomIds = [
      ...new Set(
        records.flatMap((record) =>
          typeof record.room_id === 'string' ? [record.room_id] : [],
        ),
      ),
    ];
    if (!roomIds.length) return new Map<string, Row>();
    const lookup = await db.rpc('cleaning_scan_room_names', {
      p_rooms: roomIds,
    });
    if (strict) dbError(lookup.error);
    return new Map(
      rows(lookup.data).map((room) => [String(room.room_id), room]),
    );
  }

  function withScanRoom(record: Row, labels: Map<string, Row>) {
    const room = labels.get(String(record.room_id));
    return room
      ? { ...record, room_name: room.name, floor: room.floor }
      : record;
  }

  app.get('/health', async (req) => {
    parse(s.empty, req.query);
    return { status: 'ok' };
  });
  app.get('/rooms/my', async (req) => {
    parse(s.empty, req.query);
    const { db } = await requireAuth(req, 'staff');
    const { data, error } = await db.rpc('cleaning_rooms_my');
    dbError(error);
    return { items: rows(data) };
  });
  app.get('/rooms', async (req) => {
    parse(s.empty, req.query);
    const { db } = await requireAuth(req, 'admin');
    const { data, error } = await db
      .from('rooms')
      .select('*,schedules:cleaning_schedules(*)')
      .order('floor')
      .order('name');
    dbError(error);
    return { items: data ?? [] };
  });
  app.post('/rooms', async (req, reply) => {
    const b = parse(s.newRoom, req.body);
    const { db } = await requireAuth(req, 'admin');
    const { data, error } = await db
      .from('rooms')
      .insert({ name: b.name, floor: b.floor })
      .select()
      .single();
    dbError(error);
    if (b.is_active === false && data) {
      const changed = await db.rpc('update_cleaning_room', {
        p_id: data.id,
        p_active: false,
      });
      dbError(changed.error);
      return reply.code(201).send(row(first(changed.data)));
    }
    return reply.code(201).send(row(data));
  });
  app.patch('/rooms/:id', async (req) => {
    const { id } = parse(s.idParams, req.params),
      b = parse(s.roomPatch, req.body);
    const { db } = await requireAuth(req, 'admin');
    const { data, error } = await db.rpc('update_cleaning_room', {
      p_id: id,
      p_name: b.name,
      p_floor: b.floor,
      p_active: b.is_active,
      p_rotate: b.regenerate_qr ?? false,
    });
    dbError(error);
    return row(first(data));
  });
  app.post('/rooms/:id/schedules', async (req, reply) => {
    const { id } = parse(s.idParams, req.params),
      b = parse(s.newSchedule, req.body);
    const { db } = await requireAuth(req, 'admin');
    const { data, error } = await db
      .from('cleaning_schedules')
      .insert({ ...b, room_id: id, weekday: b.weekday ?? null })
      .select()
      .single();
    dbError(error);
    return reply.code(201).send(row(data));
  });
  app.patch('/schedules/:id', async (req) => {
    const { id } = parse(s.idParams, req.params),
      b = parse(s.schedulePatch, req.body);
    const { db } = await requireAuth(req, 'admin');
    const prior = await db
      .from('cleaning_schedules')
      .select('assigned_to,frequency,weekday,window_start,window_end,is_active')
      .eq('id', id)
      .single();
    dbError(prior.error);
    const next = { ...row(prior.data), ...b };
    if (b.frequency && b.frequency !== 'weekly' && b.weekday === undefined)
      next.weekday = null;
    const values = parse(s.newSchedule, next);
    const { data, error } = await db
      .from('cleaning_schedules')
      .update(values)
      .eq('id', id)
      .select()
      .single();
    dbError(error);
    return row(data);
  });
  app.get('/staff', async (req) => {
    parse(s.empty, req.query);
    const { db } = await requireAuth(req, 'admin');
    const { data, error } = await db
      .from('profiles')
      .select('id,name,role')
      .eq('role', 'staff')
      .order('name');
    dbError(error);
    return { items: data ?? [] };
  });

  app.post('/scans/resolve', { config: timedLimits(25) }, async (req) => {
    const b = parse(s.resolveScan, req.body);
    const { db } = await requireAuth(req, 'staff');
    const { data, error } = await db.rpc('resolve_cleaning_qr', {
      p_qr_token: qrToken(b.qr_token),
      p_scanned_at: b.scanned_at,
    });
    dbError(error);
    return row(data);
  });

  app.post('/scans', async (req) => {
    const b = parse(s.scan, req.body);
    const { db } = await requireAuth(req, 'staff');
    const record = await confirm(db, b);
    return withScanRoom(record, await scanRoomLabels(db, [record], false));
  });
  app.post('/scans/sync', async (req) => {
    const batch = parse(s.scanBatch, req.body);
    const { db } = await requireAuth(req, 'staff');
    const items = [];
    for (const b of batch.scans) {
      try {
        items.push({
          scan_id: b.scan_id,
          ok: true,
          scan: await confirm(db, b),
        });
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        items.push({
          scan_id: b.scan_id,
          ok: false,
          error: cleanError(error.statusCode, error.message),
        });
      }
    }
    const labels = await scanRoomLabels(
      db,
      items.flatMap((item) => (item.scan ? [item.scan] : [])),
      false,
    );
    return {
      items: items.map((item) =>
        item.scan ? { ...item, scan: withScanRoom(item.scan, labels) } : item,
      ),
    };
  });
  app.post(
    '/scans/:id/photo',
    { bodyLimit: 7_100_000, config: timedLimits(30) },
    async (req) => {
      const { id } = parse(s.idParams, req.params),
        b = parse(s.photo, req.body);
      const { db, profile } = await requireAuth(req, 'staff');
      const decoded = Buffer.from(b.base64, 'base64');
      if (decoded.length > 5242880)
        throw new HttpError(413, 'Proof photo must be at most 5 MiB.');
      if (
        decoded.toString('base64').replace(/=+$/, '') !==
          b.base64.replace(/=+$/, '') ||
        !isPhoto(decoded, b.mime_type)
      ) {
        throw new HttpError(
          400,
          'File bytes do not match the declared image format.',
        );
      }
      const result = await db
        .from('scans')
        .select('*')
        .eq('id', id)
        .eq('user_id', profile.id)
        .single();
      dbError(result.error);
      const previous = row(result.data);
      if (previous.photo_url) return redactProof(previous);
      const ext =
        b.mime_type === 'image/jpeg'
          ? 'jpg'
          : b.mime_type === 'image/png'
            ? 'png'
            : 'webp';
      const path = `${profile.id}/${id}/proof.${ext}`;
      const upload = await db.storage
        .from('cleaning-proofs')
        .upload(path, decoded, { contentType: b.mime_type, upsert: false });
      if (upload.error) {
        const info = upload.error as ProviderError;
        if (
          !['409', 'Duplicate'].includes(
            String(info.statusCode ?? info.code),
          ) &&
          !/already exists/i.test(info.message ?? '')
        ) {
          throw new HttpError(
            502,
            'Photo storage is temporarily unavailable; retry the saved scan.',
          );
        }
      }
      const attachment = await db.rpc('attach_cleaning_photo', {
        p_scan: id,
        p_path: path,
      });
      dbError(attachment.error);
      return redactProof(row(first<Row>(attachment.data)));
    },
  );

  async function listScanRows(
    db: SupabaseClient,
    q: QueryFilter & { page: number; limit: number },
    own?: string,
    includeProofLinks = false,
  ) {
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
    if (q.to)
      dataQuery = dataQuery.lt('scanned_at', cairoBoundary(plusDay(q.to, 1)));
    const result = await dataQuery;
    dbError(result.error);
    const items = rows(result.data);
    const labels = await scanRoomLabels(db, items);
    const links = includeProofLinks
      ? await mapProofUrls(db, items)
      : new Map<string, string>();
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
        photo_signed_url:
          typeof path === 'string' ? (links.get(path) ?? null) : null,
      };
    });
    return {
      items: shaped,
      total: result.count ?? 0,
      page: q.page,
      limit: q.limit,
    };
  }
  app.get('/scans/my', async (req) => {
    const b = parse(s.myFilter, req.query);
    const { db, profile } = await requireAuth(req, 'staff');
    return listScanRows(db, b, profile.id);
  });
  app.get('/scans', async (req) => {
    const b = parse(s.listFilter, req.query);
    const { db } = await requireAuth(req, 'admin');
    return listScanRows(db, b, undefined, true);
  });
  app.get('/audit', async (req) => {
    const q = parse(s.listFilter, req.query);
    const { db } = await requireAuth(req, 'admin');
    const start = (q.page - 1) * q.limit;
    let query = db
      .from('audit_log')
      .select(
        '*,actor:profiles!audit_log_actor_id_fkey(name),scan:scans!inner(room_id,user_id,room:rooms(name),staff:profiles!scans_user_id_fkey(name))',
        { count: 'exact' },
      )
      .order('id', { ascending: false })
      .range(start, start + q.limit - 1);
    if (q.from) query = query.gte('created_at', cairoBoundary(q.from));
    if (q.to) query = query.lt('created_at', cairoBoundary(plusDay(q.to, 1)));
    if (q.room_id) query = query.eq('scan.room_id', q.room_id);
    if (q.user_id ?? q.staff_id)
      query = query.eq('scan.user_id', q.user_id ?? q.staff_id);
    const result = await query;
    dbError(result.error);
    const items = rows(result.data).map(({ scan, actor, ...entry }) => {
      const related = isRow(scan) ? scan : {};
      const room = isRow(related.room) ? related.room : {};
      const staff = isRow(related.staff) ? related.staff : {};
      return {
        ...entry,
        room_id: related.room_id,
        room_name: room.name ?? 'Room',
        staff_name: staff.name ?? 'Cleaning staff',
        actor_name: isRow(actor) ? (actor.name ?? null) : null,
      };
    });
    return { items, total: result.count ?? 0, page: q.page, limit: q.limit };
  });
  app.get('/audit/verify', async (req) => {
    parse(s.empty, req.query);
    const { db } = await requireAuth(req, 'admin');
    const { data, error } = await db.rpc('verify_cleaning_audit');
    dbError(error);
    return row(data);
  });
  async function occurrenceList(db: SupabaseClient, from: string, to: string) {
    const { data, error } = await db.rpc('cleaning_occurrences', {
      p_from: from,
      p_to: to,
    });
    dbError(error);
    return rows(data);
  }
  app.get('/reports/overdue', async (req) => {
    const q = parse(s.overdueFilter, req.query);
    const { db } = await requireAuth(req, 'admin');
    const [from, to] = period(q.from, q.to),
      today = cairoToday();
    const items = (await occurrenceList(db, from, to))
      .filter(
        (x) =>
          x.status === 'overdue' &&
          (!q.room_id || x.room_id === q.room_id) &&
          (!(q.user_id ?? q.staff_id) ||
            x.assigned_to === (q.user_id ?? q.staff_id)),
      )
      .map((x) => ({ ...x, missed: String(x.occurrence_date) < today }));
    return { items, from, to };
  });
  app.get('/reports/proof', async (req, reply) => {
    const q = parse(s.proofFilter, req.query);
    const { db } = await requireAuth(req, 'admin');
    const [from, to] = period(q.from, q.to);
    const roomResult = await db
      .from('rooms')
      .select('id,name')
      .eq('id', q.room_id)
      .single();
    dbError(roomResult.error);
    const roomName = String(row(roomResult.data).name);
    const collected: ProofRow[] = [];
    for (let page = 1; page <= 5; page++) {
      const { items, total } = await listScanRows(
        db,
        { ...q, from, to, page, limit: 100 },
        undefined,
        false,
      );
      if (total > 500)
        throw new HttpError(
          400,
          'Narrow the report dates to export no more than 500 scans at once.',
        );
      for (const entry of items) {
        const x: Row = entry;
        collected.push({
          id: String(x.id),
          room_name: roomName,
          staff_name: String(x.staff_name),
          scanned_at: String(x.scanned_at),
          synced_at: String(x.synced_at),
          checklist: x.checklist,
          has_photo: x.has_photo === true,
        });
      }
      if (collected.length >= total || items.length < 100) break;
    }
    reply.header(
      'Content-Disposition',
      `attachment; filename="cleaning-proof-${from}-to-${to}.${q.format}"`,
    );
    return q.format === 'csv'
      ? reply.type('text/csv; charset=utf-8').send(proofCsv(collected))
      : reply
          .type('application/pdf')
          .send(await proofPdf(collected, roomName, from, to));
  });
  async function summary(req: FastifyRequest, _reply: FastifyReply) {
    const q = parse(s.dashboardFilter, req.query);
    const { db } = await requireAuth(req, 'admin');
    const today = q.date ?? cairoToday();
    const dayRows = await occurrenceList(db, plusDay(today, -6), today);
    const todayRows = dayRows.filter((x) => x.occurrence_date === today);
    const overdue = todayRows.filter((x) => x.status === 'overdue');
    const missed = dayRows.filter(
      (x) => x.status === 'overdue' && String(x.occurrence_date) < today,
    );
    return {
      date: today,
      cleanings_today: todayRows.filter((x) => x.status === 'done').length,
      overdue_today: overdue.length,
      missed_rooms: new Set(missed.map((x) => x.room_id)).size,
      staff_on_duty: countAssignedStaff(todayRows, today),
    };
  }
  app.get('/dashboard/summary', summary);
  app.get('/dashboard', summary);
  return app;
}
