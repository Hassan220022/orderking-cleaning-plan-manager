import type { SupabaseClient } from '@supabase/supabase-js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AuthService } from '../auth.js';
import { dbError, HttpError, parse, type Row, row, rows } from '../http.js';
import {
  cairoToday,
  countAssignedStaff,
  type ProofRow,
  period,
  plusDay,
  proofCsv,
  proofPdf,
} from '../reports.js';
import * as s from '../schemas.js';
import { listScanRows } from '../services/scans.js';

const MAX_EXPORT_ROWS = 500;
const EXPORT_PAGE_SIZE = 100;

export function registerReportRoutes(app: FastifyInstance, auth: AuthService) {
  async function occurrenceList(db: SupabaseClient, from: string, to: string) {
    const { data, error } = await db.rpc('cleaning_occurrences', { p_from: from, p_to: to });
    dbError(error);
    return rows(data);
  }

  app.get('/reports/overdue', async (req) => {
    const q = parse(s.overdueFilter, req.query);
    const { db } = await auth.requireAuth(req, 'admin');
    const [from, to] = period(q.from, q.to);
    const today = cairoToday();
    const assignee = q.user_id ?? q.staff_id;
    const items = (await occurrenceList(db, from, to))
      .filter(
        (x) =>
          x.status === 'overdue' &&
          (!q.room_id || x.room_id === q.room_id) &&
          (!assignee || x.assigned_to === assignee),
      )
      .map((x) => ({ ...x, missed: String(x.occurrence_date) < today }));
    return { items, from, to };
  });

  app.get('/reports/proof', async (req, reply) => {
    const q = parse(s.proofFilter, req.query);
    const { db } = await auth.requireAuth(req, 'admin');
    const [from, to] = period(q.from, q.to);
    const roomResult = await db.from('rooms').select('id,name').eq('id', q.room_id).single();
    dbError(roomResult.error);
    const roomName = String(row(roomResult.data).name);
    const collected: ProofRow[] = [];
    for (let page = 1; page <= 5; page++) {
      const { items, total } = await listScanRows(
        db,
        { ...q, from, to, page, limit: EXPORT_PAGE_SIZE },
        undefined,
        false,
      );
      if (total > MAX_EXPORT_ROWS) {
        throw new HttpError(
          400,
          'Narrow the report dates to export no more than 500 scans at once.',
        );
      }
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
      if (collected.length >= total || items.length < EXPORT_PAGE_SIZE) break;
    }
    reply.header(
      'Content-Disposition',
      `attachment; filename="cleaning-proof-${from}-to-${to}.${q.format}"`,
    );
    return q.format === 'csv'
      ? reply.type('text/csv; charset=utf-8').send(proofCsv(collected))
      : reply.type('application/pdf').send(await proofPdf(collected, roomName, from, to));
  });

  async function summary(req: FastifyRequest, _reply: FastifyReply) {
    const q = parse(s.dashboardFilter, req.query);
    const { db } = await auth.requireAuth(req, 'admin');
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
}
