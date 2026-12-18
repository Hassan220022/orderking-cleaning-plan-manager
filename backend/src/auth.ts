import { createClient, type Session, type SupabaseClient, type User } from '@supabase/supabase-js';
import type { FastifyRequest } from 'fastify';
import type { Config } from './config.js';
import { dbError, HttpError, timeoutSignal, upstreamUnavailable } from './http.js';

export type Role = 'staff' | 'admin';
export type Profile = { id: string; email: string; name: string; role: Role };
export type AuthResult = { db: SupabaseClient; profile: Profile };

function jwtToken(req: FastifyRequest) {
  const match = /^Bearer ([A-Za-z0-9_.-]+)$/i.exec(req.headers.authorization ?? '');
  if (!match?.[1]) throw new HttpError(401, 'Sign in to continue.');
  return match[1];
}

/**
 * Central Supabase access: every upstream request gets a hard timeout and only
 * the publishable key and the caller's own access token ever leave the server.
 */
export function createAuthService(config: Config, makeClient = createClient) {
  function client(token?: string): SupabaseClient {
    return makeClient(config.SUPABASE_URL, config.SUPABASE_PUBLISHABLE_KEY, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: {
        ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
        fetch: (input, init) =>
          fetch(input, {
            ...init,
            signal: timeoutSignal(config.SUPABASE_REQUEST_TIMEOUT_MS, init?.signal ?? undefined),
          }),
      },
    });
  }

  async function readProfile(db: SupabaseClient, user: User): Promise<Profile> {
    const { data, error } = await db
      .from('profiles')
      .select('id,name,role')
      .eq('id', user.id)
      .maybeSingle();
    dbError(error);
    if (!data) throw new HttpError(403, 'This account does not have a cleaning profile.');
    const role: Role =
      data.role === 'admin' && user.app_metadata?.role === 'admin' ? 'admin' : 'staff';
    return {
      id: user.id,
      name: String(data.name),
      email: user.email ?? '',
      role,
    };
  }

  async function requireAuth(req: FastifyRequest, role?: Role): Promise<AuthResult> {
    const token = jwtToken(req);
    const db = client(token);
    const { data, error } = await db.auth.getUser(token);
    if (error || !data.user) {
      if (upstreamUnavailable(error)) {
        throw new HttpError(503, 'Authentication service is temporarily unavailable.');
      }
      throw new HttpError(401, 'Sign in again.');
    }
    const profile = await readProfile(db, data.user);
    if (role && profile.role !== role) {
      throw new HttpError(
        403,
        role === 'admin' ? 'Admin access is required.' : 'Cleaning staff access is required.',
      );
    }
    return { db, profile };
  }

  async function sessionPayload(session: Session) {
    return {
      access_token: session.access_token,
      refresh_token: session.refresh_token,
      expires_at: session.expires_at ?? Math.floor(Date.now() / 1000) + session.expires_in,
      user: await readProfile(client(session.access_token), session.user),
    };
  }

  return {
    client,
    readProfile,
    requireAuth,
    sessionPayload,
    timeoutMs: config.SUPABASE_REQUEST_TIMEOUT_MS,
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
