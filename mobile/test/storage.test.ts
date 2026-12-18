import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseStoredSession, serializeSessionInfo } from '../src/storage-codec';

const profile = { id: 'staff-1', name: 'Mariam', role: 'staff' as const };
const session = {
  token: 'header.payload.signature',
  refreshToken: 'refresh-token-value-0001',
  expiresAt: 1_800_000_000_000,
  profile,
};

test('stored session info keeps the refresh token alongside the profile and expiry', () => {
  const info = serializeSessionInfo(session);
  assert.equal(info.includes(session.token), false, 'bearer token is stored separately');
  const restored = parseStoredSession(session.token, info);
  assert.deepEqual(restored, session);
});

test('a session without a refresh token still round-trips', () => {
  const legacy = { token: 'header.payload.signature', expiresAt: 1_800_000_000_000, profile };
  assert.deepEqual(parseStoredSession(legacy.token, serializeSessionInfo(legacy)), legacy);
});

test('corrupt or incomplete stored sessions are ignored', () => {
  assert.equal(parseStoredSession(null, '{}'), null);
  assert.equal(parseStoredSession('', '{}'), null);
  assert.equal(parseStoredSession('token', 'not json'), null);
  assert.equal(parseStoredSession('token', JSON.stringify({ expiresAt: 'soon', profile })), null);
  assert.equal(parseStoredSession('token', JSON.stringify({ expiresAt: 1, profile: {} })), null);
});
