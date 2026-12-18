import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { cleanError, HttpError, isRow } from '../http.js';

/** HTTP hardening shared by every route: headers, CORS, rate limits, error shape. */
export async function registerSecurity(app: FastifyInstance, config: Config) {
  await app.register(helmet, {
    // The API only returns JSON and file downloads; no HTML documents to sandbox.
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-site' },
    hsts: { maxAge: 15_552_000, includeSubDomains: true },
    xFrameOptions: { action: 'deny' },
    referrerPolicy: { policy: 'no-referrer' },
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
    if (error instanceof HttpError) {
      return reply.code(error.statusCode).send(cleanError(error.statusCode, error.message));
    }
    if (error instanceof RangeError) {
      return reply.code(400).send(cleanError(400, error.message));
    }
    const reported = isRow(error) ? Number(error.statusCode) : Number.NaN;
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
}
