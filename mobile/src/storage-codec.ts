import type { Session } from './domain';

export type StoredSessionInfo = Pick<Session, 'expiresAt' | 'profile' | 'refreshToken'>;

/** Split the session so only the bearer token lives in its own SecureStore key. */
export function serializeSessionInfo(session: Session): string {
  const info: StoredSessionInfo = {
    expiresAt: session.expiresAt,
    profile: session.profile,
    ...(session.refreshToken ? { refreshToken: session.refreshToken } : {}),
  };
  return JSON.stringify(info);
}

export function parseStoredSession(token: unknown, info: unknown): Session | null {
  if (typeof token !== 'string' || !token || typeof info !== 'string') return null;
  try {
    const parsed = JSON.parse(info) as Partial<StoredSessionInfo>;
    if (
      !parsed ||
      typeof parsed.expiresAt !== 'number' ||
      !Number.isFinite(parsed.expiresAt) ||
      !parsed.profile ||
      typeof parsed.profile.id !== 'string'
    ) {
      return null;
    }
    return {
      token,
      expiresAt: parsed.expiresAt,
      profile: parsed.profile,
      ...(typeof parsed.refreshToken === 'string' && parsed.refreshToken
        ? { refreshToken: parsed.refreshToken }
        : {}),
    };
  } catch {
    return null;
  }
}
