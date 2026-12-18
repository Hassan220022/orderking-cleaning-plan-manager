import type { FastifyInstance } from 'fastify';
import type { AuthService } from '../auth.js';
import { dbError, parse, row } from '../http.js';
import * as s from '../schemas.js';

export function registerScheduleRoutes(app: FastifyInstance, auth: AuthService) {
  app.post('/rooms/:id/schedules', async (req, reply) => {
    const { id } = parse(s.idParams, req.params);
    const b = parse(s.newSchedule, req.body);
    const { db } = await auth.requireAuth(req, 'admin');
    const { data, error } = await db
      .from('cleaning_schedules')
      .insert({ ...b, room_id: id, weekday: b.weekday ?? null })
      .select()
      .single();
    dbError(error);
    return reply.code(201).send(row(data));
  });

  app.patch('/schedules/:id', async (req) => {
    const { id } = parse(s.idParams, req.params);
    const b = parse(s.schedulePatch, req.body);
    const { db } = await auth.requireAuth(req, 'admin');
    const prior = await db
      .from('cleaning_schedules')
      .select('assigned_to,frequency,weekday,window_start,window_end,is_active')
      .eq('id', id)
      .single();
    dbError(prior.error);
    const next = { ...row(prior.data), ...b };
    if (b.frequency && b.frequency !== 'weekly' && b.weekday === undefined) {
      next.weekday = null;
    }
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
}
