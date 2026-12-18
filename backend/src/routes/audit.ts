import type { FastifyInstance } from 'fastify';
import type { AuthService } from '../auth.js';
import { dbError, isRangeUnsatisfiable, isRow, parse, row, rows } from '../http.js';
import { cairoBoundary, plusDay } from '../reports.js';
import * as s from '../schemas.js';

export function registerAuditRoutes(app: FastifyInstance, auth: AuthService) {
  app.get('/audit', async (req) => {
    const q = parse(s.listFilter, req.query);
    const { db } = await auth.requireAuth(req, 'admin');
    const start = (q.page - 1) * q.limit;
    let query = db
      .from('audit_log')
      .select(
        '*,' +
          'actor:profiles!audit_log_actor_id_fkey(name),' +
          'scan:scans!inner(room_id,user_id,room:rooms(name),staff:profiles!scans_user_id_fkey(name))',
        { count: 'exact' },
      )
      .order('id', { ascending: false })
      .range(start, start + q.limit - 1);
    if (q.from) query = query.gte('created_at', cairoBoundary(q.from));
    if (q.to) query = query.lt('created_at', cairoBoundary(plusDay(q.to, 1)));
    if (q.room_id) query = query.eq('scan.room_id', q.room_id);
    if (q.user_id ?? q.staff_id) {
      query = query.eq('scan.user_id', q.user_id ?? q.staff_id);
    }
    const result = await query;
    // A page past the last audit row is empty rather than a provider error.
    if (isRangeUnsatisfiable(result.error)) {
      if (q.page <= 1) {
        return { items: [], total: 0, page: q.page, limit: q.limit };
      }
      let countQuery = db
        .from('audit_log')
        .select('id,scan:scans!inner(room_id,user_id)', { head: true, count: 'exact' });
      if (q.from) countQuery = countQuery.gte('created_at', cairoBoundary(q.from));
      if (q.to) countQuery = countQuery.lt('created_at', cairoBoundary(plusDay(q.to, 1)));
      if (q.room_id) countQuery = countQuery.eq('scan.room_id', q.room_id);
      if (q.user_id ?? q.staff_id) {
        countQuery = countQuery.eq('scan.user_id', q.user_id ?? q.staff_id);
      }
      const counted = await countQuery;
      return { items: [], total: counted.count ?? 0, page: q.page, limit: q.limit };
    }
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
    const { db } = await auth.requireAuth(req, 'admin');
    const { data, error } = await db.rpc('verify_cleaning_audit');
    dbError(error);
    return row(data);
  });
}
