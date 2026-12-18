import type { FastifyInstance } from 'fastify';
import type { AuthService } from '../auth.js';
import type { Config } from '../config.js';
import { HttpError, parse, timedLimits, upstreamUnavailable } from '../http.js';
import * as s from '../schemas.js';

export function registerAuthRoutes(app: FastifyInstance, config: Config, auth: AuthService) {
  function requireRecoveryEnabled() {
    if (!config.PASSWORD_RESET_ENABLED) {
      throw new HttpError(503, 'Password reset is not configured for this deployment.');
    }
  }

  app.post('/auth/register', { config: timedLimits(8) }, async (req, reply) => {
    const b = parse(s.register, req.body);
    const { data, error } = await auth.client().auth.signUp({
      email: b.email,
      password: b.password,
      options: { data: { name: b.name } },
    });
    if (error) {
      if (upstreamUnavailable(error)) {
        throw new HttpError(503, 'Registration service is temporarily unavailable.');
      }
      if (Number(error.status) === 429) {
        throw new HttpError(429, 'Too many registration attempts.');
      }
      throw new HttpError(400, 'Unable to register with those details.');
    }
    return reply.code(201).send(
      data.session
        ? await auth.sessionPayload(data.session)
        : {
            access_token: null,
            refresh_token: null,
            expires_at: null,
            user: null,
            confirmation_required: true,
          },
    );
  });

  app.post('/auth/login', { config: timedLimits(15) }, async (req) => {
    const b = parse(s.login, req.body);
    const { data, error } = await auth.client().auth.signInWithPassword(b);
    if (error || !data.session) {
      if (upstreamUnavailable(error)) {
        throw new HttpError(503, 'Authentication service is temporarily unavailable.');
      }
      if (Number(error?.status) === 429) {
        throw new HttpError(429, 'Too many sign-in attempts.');
      }
      throw new HttpError(401, 'Email or password is incorrect, or the email is not confirmed.');
    }
    return auth.sessionPayload(data.session);
  });

  app.post('/auth/refresh', { config: timedLimits(30) }, async (req) => {
    const b = parse(s.refresh, req.body);
    const { data, error } = await auth.client().auth.refreshSession({
      refresh_token: b.refresh_token,
    });
    if (error || !data.session) {
      if (upstreamUnavailable(error)) {
        throw new HttpError(503, 'Authentication service is temporarily unavailable.');
      }
      if (Number(error?.status) === 429) {
        throw new HttpError(429, 'Too many session refresh attempts.');
      }
      throw new HttpError(401, 'Your session expired. Sign in again.');
    }
    return auth.sessionPayload(data.session);
  });

  app.post('/auth/forgot-password', { config: timedLimits(5) }, async (req) => {
    requireRecoveryEnabled();
    const b = parse(s.forgot, req.body);
    const { error } = await auth.client().auth.resetPasswordForEmail(b.email);
    if (upstreamUnavailable(error)) {
      throw new HttpError(503, 'Password reset is temporarily unavailable.');
    }
    // Never distinguish nonexistent accounts, provider cooldowns or allowlisted recipients.
    return {
      message: 'If the account exists and can receive email, a reset code is on its way.',
    };
  });

  app.post('/auth/reset-password', { config: timedLimits(5) }, async (req) => {
    requireRecoveryEnabled();
    // A normal sign-in token can change a password without proving inbox access.
    if (req.headers.authorization !== undefined) {
      throw new HttpError(400, 'Use the emailed recovery code, not a sign-in token.');
    }
    const b = parse(s.reset, req.body);
    // Use a fresh server-only Auth session. verifyOtp consumes a recovery OTP;
    // only that verified session can call updateUser in this request.
    const authClient = auth.client().auth;
    const verified = await authClient.verifyOtp({
      email: b.email,
      token: b.code,
      type: 'recovery',
    });
    if (upstreamUnavailable(verified.error)) {
      throw new HttpError(503, 'Authentication service is temporarily unavailable.');
    }
    if (Number(verified.error?.status) === 429) {
      throw new HttpError(429, 'Too many recovery attempts; try again later.');
    }
    if (
      verified.error ||
      !verified.data.session ||
      !verified.data.user ||
      verified.data.user.email?.toLowerCase() !== b.email
    ) {
      throw new HttpError(401, 'That recovery code is invalid or expired.');
    }
    const changed = await authClient.updateUser({ password: b.password });
    if (upstreamUnavailable(changed.error)) {
      throw new HttpError(503, 'Password reset is temporarily unavailable.');
    }
    if (changed.error) {
      await authClient.signOut({ scope: 'local' }).catch(() => undefined);
      throw new HttpError(
        400,
        'Password could not be changed. Request a fresh code and choose another password.',
      );
    }
    // The SDK keeps the recovery session in memory. Revoke it and other
    // refresh sessions after a successful reset; never return it to callers.
    await authClient.signOut({ scope: 'global' }).catch(() => undefined);
    return { message: 'Password updated.' };
  });

  app.get('/auth/me', async (req) => {
    parse(s.empty, req.query);
    return (await auth.requireAuth(req)).profile;
  });
}
