import type { createClient } from '@supabase/supabase-js';
import Fastify, { type FastifyServerOptions, LogController } from 'fastify';
import { createAuthService } from './auth.js';
import type { Config } from './config.js';
import { parse } from './http.js';
import { registerSecurity } from './middleware/security.js';
import { registerAuditRoutes } from './routes/audit.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerReportRoutes } from './routes/reports.js';
import { registerRoomRoutes } from './routes/rooms.js';
import { registerScanRoutes } from './routes/scans.js';
import { registerScheduleRoutes } from './routes/schedules.js';
import * as s from './schemas.js';

export { HttpError } from './http.js';

/** Translate the validated TRUST_PROXY setting into a Fastify trustProxy value. */
export function trustProxySetting(config: Config): FastifyServerOptions['trustProxy'] {
  const value = config.TRUST_PROXY;
  if (value === false) return false;
  if (typeof value === 'number') {
    // Trust exactly the configured number of proxy hops in front of the API.
    return (_address: string, hop: number) => hop < value;
  }
  return value;
}

export async function createApp(config: Config, provider?: typeof createClient) {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers.set-cookie'],
    },
    bodyLimit: 1_048_576,
    trustProxy: trustProxySetting(config),
    logController: new LogController({ disableRequestLogging: true }),
  });
  await registerSecurity(app, config);
  const auth = createAuthService(config, provider);

  app.get('/health', async (req) => {
    parse(s.empty, req.query);
    return { status: 'ok' };
  });
  registerAuthRoutes(app, config, auth);
  registerRoomRoutes(app, auth);
  registerScheduleRoutes(app, auth);
  registerScanRoutes(app, auth);
  registerAuditRoutes(app, auth);
  registerReportRoutes(app, auth);
  return app;
}
