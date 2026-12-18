import { ApiError } from './api';
import type { Staff } from './api';

export const SESSION_KEY = 'cleaning-plan-admin-session';
export type StoredSession = { token: string; expires: number };
export type Session = StoredSession & { user: Staff };

export function isStoredSession(value: unknown): value is StoredSession {
  if (!value || typeof value !== 'object') return false;
  const { token, expires } = value as Partial<StoredSession>;
  return (
    typeof token === 'string' &&
    token.trim().length > 0 &&
    token.length <= 16_384 &&
    Number.isSafeInteger(expires) &&
    (expires ?? 0) > Date.now() / 1000
  );
}

export function readSession(): StoredSession | undefined {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (raw === null) return;
    const value: unknown = JSON.parse(raw);
    if (isStoredSession(value))
      return { token: value.token, expires: value.expires };
  } catch {
    // Storage can be unavailable in a restricted browsing context.
  }
}

export function saveSession(session?: StoredSession) {
  try {
    if (!session) sessionStorage.removeItem(SESSION_KEY);
    else
      sessionStorage.setItem(
        SESSION_KEY,
        JSON.stringify({ token: session.token, expires: session.expires }),
      );
  } catch {
    // Use the current in-memory session when storage is unavailable.
  }
}

export function requireAdmin(value: unknown): Staff {
  if (!value || typeof value !== 'object')
    throw new ApiError(403, 'Could not verify administrator access.');
  const profile = value as Partial<Staff>;
  if (profile.role !== 'admin')
    throw new ApiError(
      403,
      'This console is for administrators. Cleaning staff should use the mobile app.',
    );
  if (
    typeof profile.id !== 'string' ||
    !profile.id.trim() ||
    typeof profile.name !== 'string' ||
    !profile.name.trim()
  ) {
    throw new ApiError(403, 'Could not verify the administrator profile.');
  }
  return { id: profile.id, name: profile.name, role: 'admin' };
}
