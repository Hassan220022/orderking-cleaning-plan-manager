import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  createClient,
  type Session,
  type SupabaseClient,
  type User,
} from '@supabase/supabase-js';
import type { Config } from './config.js';
import {
  dbError,
  HttpError,
  parse,
  timedLimits,
  upstreamUnavailable,
} from './http.js';
import * as s from './schemas.js';

type Role = 'staff' | 'admin';
type Profile = { id: string; email: string; name: string; role: Role };
type AuthResult = { db: SupabaseClient; profile: Profile };

function jwtToken(req: FastifyRequest) {
  const match = /^Bearer ([A-Za-z0-9_.-]+)$/i.exec(
    req.headers.authorization ?? '',
  );
  if (!match?.[1]) throw new HttpError(401, 'Sign in to continue.');
  return match[1];
}

export function registerAuth(
  app: FastifyInstance,
  config: Config,
  makeClient = createClient,
) {
  function client(token?: string): SupabaseClient {
    return makeClient(config.SUPABASE_URL, config.SUPABASE_PUBLISHABLE_KEY, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: {
        ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
        fetch: (input, init) => {
          const limit = AbortSignal.timeout(10_000);
          const signal = init?.signal
            ? AbortSignal.any([init.signal, limit])
            : limit;
          return fetch(input, { ...init, signal });
        },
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
    if (!data)
      throw new HttpError(
        403,
        'This account does not have a cleaning profile.',
      );
    const role: Role =
      data.role === 'admin' && user.app_metadata?.role === 'admin'
        ? 'admin'
        : 'staff';
    return {
      id: user.id,
      name: String(data.name),
      email: user.email ?? '',
      role,
    };
  }

  async function requireAuth(
    req: FastifyRequest,
    role?: Role,
  ): Promise<AuthResult> {
    const token = jwtToken(req);
    const db = client(token);
    const { data, error } = await db.auth.getUser(token);
    if (error || !data.user) {
      if (upstreamUnavailable(error))
        throw new HttpError(
          503,
          'Authentication service is temporarily unavailable.',
        );
      throw new HttpError(401, 'Sign in again.');
    }
    const profile = await readProfile(db, data.user);
    if (role && profile.role !== role) {
      throw new HttpError(
        403,
        role === 'admin'
          ? 'Admin access is required.'
          : 'Cleaning staff access is required.',
      );
    }
    return { db, profile };
  }

  async function loginPayload(session: Session) {
    return {
      access_token: session.access_token,
      expires_at:
        session.expires_at ??
        Math.floor(Date.now() / 1000) + session.expires_in,
      user: await readProfile(client(session.access_token), session.user),
    };
  }

  function requireRecoveryEnabled() {
    if (!config.PASSWORD_RESET_ENABLED) {
      throw new HttpError(
        503,
        'Password reset is not configured for this deployment.',
      );
    }
  }

  app.post('/auth/register', { config: timedLimits(8) }, async (req, reply) => {
    const b = parse(s.register, req.body);
    const { data, error } = await client().auth.signUp({
      email: b.email,
      password: b.password,
      options: { data: { name: b.name } },
    });
    if (error) {
      if (upstreamUnavailable(error))
        throw new HttpError(
          503,
          'Registration service is temporarily unavailable.',
        );
      if (Number(error.status) === 429)
        throw new HttpError(429, 'Too many registration attempts.');
      throw new HttpError(400, 'Unable to register with those details.');
    }
    return reply.code(201).send(
      data.session
        ? await loginPayload(data.session)
        : {
            access_token: null,
            expires_at: null,
            user: null,
            confirmation_required: true,
          },
    );
  });

  app.post('/auth/login', { config: timedLimits(15) }, async (req) => {
    const b = parse(s.login, req.body);
    const { data, error } = await client().auth.signInWithPassword(b);
    if (error || !data.session) {
      if (upstreamUnavailable(error))
        throw new HttpError(
          503,
          'Authentication service is temporarily unavailable.',
        );
      if (Number(error?.status) === 429)
        throw new HttpError(429, 'Too many sign-in attempts.');
      throw new HttpError(
        401,
        'Email or password is incorrect, or the email is not confirmed.',
      );
    }
    return loginPayload(data.session);
  });

  app.post('/auth/forgot-password', { config: timedLimits(5) }, async (req) => {
    requireRecoveryEnabled();
    const b = parse(s.forgot, req.body);
    const { error } = await client().auth.resetPasswordForEmail(b.email);
    if (upstreamUnavailable(error))
      throw new HttpError(503, 'Password reset is temporarily unavailable.');
    // Never distinguish nonexistent accounts, provider cooldowns or allowlisted recipients.
    return {
      message:
        'If the account exists and can receive email, a reset code is on its way.',
    };
  });

  app.post('/auth/reset-password', { config: timedLimits(5) }, async (req) => {
    requireRecoveryEnabled();
    if (req.headers.authorization !== undefined) {
      throw new HttpError(
        400,
        'Use the emailed recovery code, not a sign-in token.',
      );
    }
    const b = parse(s.reset, req.body);
    // Use a fresh server-only Auth session. verifyOtp consumes a recovery OTP;
    // only that verified session can call updateUser in this request.
    const auth = client().auth;
    const verified = await auth.verifyOtp({
      email: b.email,
      token: b.code,
      type: 'recovery',
    });
    if (upstreamUnavailable(verified.error))
      throw new HttpError(
        503,
        'Authentication service is temporarily unavailable.',
      );
    if (Number(verified.error?.status) === 429)
      throw new HttpError(429, 'Too many recovery attempts; try again later.');
    if (
      verified.error ||
      !verified.data.session ||
      !verified.data.user ||
      verified.data.user.email?.toLowerCase() !== b.email
    ) {
      throw new HttpError(401, 'That recovery code is invalid or expired.');
    }
    const changed = await auth.updateUser({ password: b.password });
    if (upstreamUnavailable(changed.error))
      throw new HttpError(503, 'Password reset is temporarily unavailable.');
    if (changed.error)
      throw new HttpError(
        400,
        'Password could not be changed. Request a fresh code and choose another password.',
      );
    // The SDK keeps the recovery session in memory. Revoke it and other
    // refresh sessions after a successful reset; never return it to callers.
    await auth.signOut({ scope: 'global' }).catch(() => undefined);
    return { message: 'Password updated.' };
  });

  app.get('/auth/me', async (req) => {
    parse(s.empty, req.query);
    return (await requireAuth(req)).profile;
  });

  return requireAuth;
}
