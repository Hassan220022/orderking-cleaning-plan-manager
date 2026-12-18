import type { FastifyInstance } from 'fastify';
import type { AuthService } from '../auth.js';
import { dbError, first, parse, row } from '../http.js';
import * as s from '../schemas.js';

export function registerRoomRoutes(app: FastifyInstance, auth: AuthService) {
  app.get('/rooms/my', async (req) => {
    parse(s.empty, req.query);
    const { db } = await auth.requireAuth(req, 'staff');
    const { data, error } = await db.rpc('cleaning_rooms_my');
    dbError(error);
    return { items: Array.isArray(data) ? data : [] };
  });

  app.get('/rooms', async (req) => {
    parse(s.empty, req.query);
    const { db } = await auth.requireAuth(req, 'admin');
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
    const { db } = await auth.requireAuth(req, 'admin');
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
    const { id } = parse(s.idParams, req.params);
    const b = parse(s.roomPatch, req.body);
    const { db } = await auth.requireAuth(req, 'admin');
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

  app.get('/staff', async (req) => {
    parse(s.empty, req.query);
    const { db } = await auth.requireAuth(req, 'admin');
    const { data, error } = await db
      .from('profiles')
      .select('id,name,role')
      .eq('role', 'staff')
      .order('name');
    dbError(error);
    return { items: data ?? [] };
  });
}
