import assert from 'node:assert/strict';
import { test } from 'node:test';

test('sign-in captures the refresh token and computes expiry from the server clock', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:4100';
  const { api, now, resetServerClock } = await import('../src/api');
  const savedFetch = globalThis.fetch;
  // Server clock is one hour ahead of this device.
  const serverTime = new Date(Date.now() + 3_600_000).toUTCString();
  let calls = 0;
  globalThis.fetch = async (url) => {
    calls++;
    assert.equal(String(url), 'http://localhost:4100/auth/login');
    return new Response(
      JSON.stringify({
        access_token: 'access-1',
        refresh_token: 'refresh-1',
        expires_in: 3600,
        user: { id: 'staff-1', name: 'Mariam', role: 'staff' },
      }),
      { status: 200, headers: { date: serverTime, 'content-type': 'application/json' } },
    );
  };
  try {
    resetServerClock();
    const session = await api.signIn('cleaner@cleaning.example', 'a password');
    assert.equal(calls, 1);
    assert.equal(session?.token, 'access-1');
    assert.equal(session?.refreshToken, 'refresh-1');
    assert.equal(session?.profile.role, 'staff');
    // Expiry uses the server-adjusted clock, not the raw device clock.
    assert.ok(session && session.expiresAt > now() + 3_500_000);
    assert.ok(session && session.expiresAt < now() + 3_700_000);
  } finally {
    globalThis.fetch = savedFetch;
    resetServerClock();
  }
});

test('refresh exchanges the refresh token and keeps the rotated token', async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:4100';
  const { api, resetServerClock } = await import('../src/api');
  const savedFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    assert.equal(String(url), 'http://localhost:4100/auth/refresh');
    assert.equal(options?.method, 'POST');
    assert.deepEqual(JSON.parse(String(options?.body)), { refresh_token: 'refresh-1' });
    return Response.json({
      access_token: 'access-2',
      refresh_token: 'refresh-2',
      expires_at: 1_900_000_000,
      user: { id: 'staff-1', name: 'Mariam', role: 'staff' },
    });
  };
  try {
    resetServerClock();
    const session = await api.refresh('refresh-1');
    assert.equal(session?.token, 'access-2');
    assert.equal(session?.refreshToken, 'refresh-2');
    assert.equal(session?.expiresAt, 1_900_000_000_000);
  } finally {
    globalThis.fetch = savedFetch;
    resetServerClock();
  }
});

test('expiry without a session or refresh token is still derived from a relative TTL', async () => {
  const { expiryFrom } = await import('../src/api');
  assert.equal(expiryFrom(1_900_000_000, 100), 1_900_000_000_000);
  const before = Date.now();
  const derived = expiryFrom(0, 120);
  assert.ok(derived >= before + 119_000 && derived <= before + 121_000);
});
