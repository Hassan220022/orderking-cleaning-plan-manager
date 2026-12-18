import assert from 'node:assert/strict';
import test from 'node:test';
import type { createClient, SupabaseClient } from '@supabase/supabase-js';
import { createApp } from '../src/app.js';
import { createAuthService } from '../src/auth.js';
import { parseConfig } from '../src/config.js';
import { mapProofUrls, redactProof } from '../src/proof-access.js';
import { countAssignedStaff } from '../src/reports.js';

const env = {
  SUPABASE_URL: 'https://cleaning-test.example',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_only_a_fixture',
  LOG_LEVEL: 'silent',
};

test('reset requires a verified recovery-only OTP instead of a bearer token and does not expose a recovery session', async () => {
  const opts = parseConfig({ ...env, PASSWORD_RESET_ENABLED: 'true' });
  const calls: unknown[] = [];
  const makeClient = (() => ({
    auth: {
      verifyOtp: async (args: { email: string; token: string; type: string }) => {
        calls.push(['verifyOtp', args]);
        return args.token === '123456'
          ? {
              data: {
                session: { access_token: 'private-auth-token' },
                user: { email: 'cleaner@cleaning.example' },
              },
              error: null,
            }
          : { data: { session: null, user: null }, error: { status: 403 } };
      },
      updateUser: async (args: unknown) => {
        calls.push(['updateUser', args]);
        return { error: null };
      },
      signOut: async (args: unknown) => {
        calls.push(['signOut', args]);
        return { error: null };
      },
    },
  })) as unknown as typeof createClient;
  const app = await createApp(opts, makeClient);
  const request = {
    method: 'POST' as const,
    url: '/auth/reset-password',
    payload: {
      email: 'cleaner@cleaning.example',
      code: '123456',
      password: 'change-me-in-test',
    },
  };
  try {
    const withBearer = await app.inject({
      ...request,
      headers: { authorization: 'Bearer arbitrary-signed-token' },
    });
    assert.equal(withBearer.statusCode, 400);
    assert.deepEqual(calls, []);
    const invalid = await app.inject({
      ...request,
      payload: { ...request.payload, code: '423422' },
    });
    assert.equal(invalid.statusCode, 401);
    assert.equal(calls.length, 1);
    const corrected = await app.inject(request);
    assert.equal(corrected.statusCode, 200);
    assert.deepEqual(corrected.json(), { message: 'Password updated.' });
    assert.deepEqual(calls.slice(1), [
      [
        'verifyOtp',
        {
          email: 'cleaner@cleaning.example',
          token: '123456',
          type: 'recovery',
        },
      ],
      ['updateUser', { password: 'change-me-in-test' }],
      ['signOut', { scope: 'global' }],
    ]);
  } finally {
    await app.close();
  }
});

test('recovery is disabled until opted in and proxy addresses must be exact IPs', async () => {
  const config = parseConfig(env);
  assert.equal(config.PASSWORD_RESET_ENABLED, false);
  assert.deepEqual(config.TRUSTED_PROXY_IPS, []);
  for (const unsafe of ['true', '10.0.0.0/8', 'localhost', '*', 'fe80::1%eth0']) {
    assert.throws(() => parseConfig({ ...env, TRUSTED_PROXY_IPS: unsafe }), /exact proxy IP/);
  }
  assert.deepEqual(
    parseConfig({ ...env, TRUSTED_PROXY_IPS: '192.0.2.10, ::1,192.0.2.10' }).TRUSTED_PROXY_IPS,
    ['192.0.2.10', '::1'],
  );
  const app = await createApp(config, (() => {
    throw new Error('Disabled recovery must not call the provider');
  }) as typeof createClient);
  try {
    for (const url of ['/auth/forgot-password', '/auth/reset-password']) {
      const resp = await app.inject({ method: 'POST', url, payload: {} });
      assert.equal(resp.statusCode, 503);
      assert.match(resp.json().message, /not configured/);
    }
  } finally {
    await app.close();
  }
});

test('untrusted forwarded headers cannot change Fastify client IP; configured proxy can forward it', async () => {
  for (const spec of [
    { ips: '', remote: '10.0.0.2', expected: '10.0.0.2' },
    { ips: '10.0.0.2', remote: '10.0.0.2', expected: '192.0.2.7' },
    { ips: '10.0.0.2', remote: '10.0.0.3', expected: '10.0.0.3' },
  ]) {
    const app = await createApp(parseConfig({ ...env, TRUSTED_PROXY_IPS: spec.ips }));
    app.get('/observed-client-ip', async (req) => ({ ip: req.ip }));
    try {
      const response = await app.inject({
        url: '/observed-client-ip',
        remoteAddress: spec.remote,
        headers: { 'x-forwarded-for': '192.0.2.7' },
      });
      assert.deepEqual(response.json(), { ip: spec.expected });
    } finally {
      await app.close();
    }
  }
});

test('admin proof helper batches unique paths once; the mobile shape removes paths and URLs', async () => {
  const seen: unknown[] = [];
  const client = {
    storage: {
      from: (bucket: string) => ({
        createSignedUrls: async (paths: string[], lifetime: number) => {
          seen.push([bucket, paths, lifetime]);
          return {
            data: [
              { path: 'a', signedUrl: 'https://example.com/protected' },
              { path: 'b', error: 'not found', signedUrl: null },
            ],
          };
        },
      }),
    },
  } as unknown as SupabaseClient;
  assert.deepEqual(await mapProofUrls(client, [{ id: '1' }]), new Map());
  assert.deepEqual(
    await mapProofUrls(client, [
      { id: '1', photo_url: 'a' },
      { id: '2', photo_url: 'b' },
      { id: '3', photo_url: 'a' },
      { id: '4', photo_url: null },
    ]),
    new Map([['a', 'https://example.com/protected']]),
  );
  assert.deepEqual(seen, [['cleaning-proofs', ['a', 'b'], 300]]);
  assert.deepEqual(
    redactProof({
      id: '1',
      photo_url: 'a',
      photo_signed_url: 'signed',
      is_late: true,
    }),
    { id: '1', has_photo: true, is_late: true },
  );
});

test('staff-on-duty count is schedule-date based and distinct independent of clock time', () => {
  const records = [
    {
      occurrence_date: '2026-12-18',
      assigned_to: 'a',
      window_starts_at: '2026-12-18T23:00:00Z',
    },
    {
      occurrence_date: '2026-12-18',
      assigned_to: 'a',
      window_starts_at: '2026-12-18T09:00:00Z',
    },
    {
      occurrence_date: '2026-12-18',
      assigned_to: 'b',
      window_starts_at: '2026-12-18T15:00:00Z',
    },
    {
      occurrence_date: '2026-12-17',
      assigned_to: 'c',
      window_starts_at: '2026-12-17T23:00:00Z',
    },
  ];
  assert.equal(countAssignedStaff(records, '2026-12-18'), 2);
  assert.equal(countAssignedStaff(records, '2026-12-17'), 1);
  assert.equal(countAssignedStaff(records, '2026-12-16'), 0);
});

test('admin scan list signs one batch; staff history and resolver do not expose proof links or storage paths', async () => {
  const seen: unknown[] = [];
  const scans = [
    {
      id: 's1',
      room_id: 'r1',
      photo_url: 'protected/proof.png',
      is_late: true,
      staff: { name: 'Cleaner' },
    },
  ];
  const makeClient = ((
    _url: string,
    _key: string,
    options: { global: { headers: { Authorization: string } } },
  ) => {
    const isAdmin = options.global.headers.Authorization === 'Bearer admin';
    const db = {
      auth: {
        getUser: async () => ({
          error: null,
          data: {
            user: {
              id: isAdmin ? 'a1' : 'staff1',
              email: 'cleaner@cleaning.example',
              app_metadata: { role: isAdmin ? 'admin' : 'staff' },
            },
          },
        }),
      },
      from: (table: string) => {
        const result = { data: scans, error: null, count: 1 };
        const builder = {
          select: () => builder,
          eq: () => builder,
          order: () => builder,
          range: () => builder,
          maybeSingle: async () => ({
            data: { name: 'Cleaner', role: isAdmin ? 'admin' : 'staff' },
            error: null,
          }),
          // biome-ignore lint/suspicious/noThenProperty: the fake PostgREST builder must be awaitable like the real client
          then: (resolve: (result: unknown) => void) => Promise.resolve(result).then(resolve),
        };
        if (table !== 'profiles' && table !== 'scans') throw new Error('Unexpected table');
        return builder;
      },
      rpc: async (name: string, body: unknown) => {
        if (name === 'cleaning_scan_room_names')
          return {
            data: [{ room_id: 'r1', name: 'Lobby', floor: '1' }],
            error: null,
          };
        if (name === 'resolve_cleaning_qr') {
          seen.push([name, body]);
          return {
            data: { room_id: 'r1', room_name: 'Lobby', floor: '1' },
            error: null,
          };
        }
        throw new Error('Unexpected RPC');
      },
      storage: {
        from: () => ({
          createSignedUrls: async (paths: string[]) => {
            seen.push(['sign', paths]);
            return {
              data: [
                {
                  path: 'protected/proof.png',
                  signedUrl: 'https://example.com/temporary',
                },
              ],
              error: null,
            };
          },
        }),
      },
    };
    return db;
  }) as unknown as typeof createClient;
  const app = await createApp(parseConfig(env), makeClient);
  const headers = { authorization: 'Bearer staff' };
  try {
    const staff = await app.inject({ url: '/scans/my', headers });
    assert.equal(staff.statusCode, 200);
    assert.deepEqual(staff.json().items, [
      {
        id: 's1',
        room_id: 'r1',
        room_name: 'Lobby',
        floor: '1',
        has_photo: true,
        is_late: true,
        staff_name: 'Cleaner',
      },
    ]);
    const denied = await app.inject({ url: '/scans', headers });
    assert.equal(denied.statusCode, 403);
    assert.equal(seen.length, 0);
    const resolution = await app.inject({
      method: 'POST',
      url: '/scans/resolve',
      headers,
      payload: {
        qr_token: 'legitimate-test-code',
        scanned_at: '2026-12-17T22:00:00Z',
      },
    });
    assert.deepEqual(resolution.json(), {
      room_id: 'r1',
      room_name: 'Lobby',
      floor: '1',
    });
    const admin = await app.inject({
      url: '/scans',
      headers: { authorization: 'Bearer admin' },
    });
    assert.equal(admin.statusCode, 200);
    assert.equal(admin.json().items[0].photo_signed_url, 'https://example.com/temporary');
    assert.equal('photo_url' in admin.json().items[0], false);
    assert.deepEqual(
      seen.filter((x) => Array.isArray(x) && x[0] === 'sign'),
      [['sign', ['protected/proof.png']]],
    );
  } finally {
    await app.close();
  }
});

test('TRUST_PROXY accepts bounded hops or trusted CIDRs and rejects catch-all values', () => {
  assert.equal(parseConfig(env).TRUST_PROXY, false);
  assert.equal(parseConfig({ ...env, TRUST_PROXY: '1' }).TRUST_PROXY, 1);
  assert.deepEqual(parseConfig({ ...env, TRUST_PROXY: '10.0.0.0/8, 192.168.1.10' }).TRUST_PROXY, [
    '10.0.0.0/8',
    '192.168.1.10',
  ]);
  for (const unsafe of [
    'true',
    'false',
    '*',
    'localhost',
    '0.0.0.0/0',
    '::/0',
    '0',
    '11',
    '10.0.0.0/33',
  ]) {
    assert.throws(() => parseConfig({ ...env, TRUST_PROXY: unsafe }), /TRUST_PROXY/);
  }
  // TRUST_PROXY wins over the deprecated exact-IP alias.
  assert.equal(
    parseConfig({ ...env, TRUST_PROXY: '2', TRUSTED_PROXY_IPS: '10.0.0.2' }).TRUST_PROXY,
    2,
  );
});

test('a configured hop count forwards the client IP from the expected proxy chain', async () => {
  const app = await createApp(parseConfig({ ...env, TRUST_PROXY: '1' }));
  app.get('/observed-client-ip', async (req) => ({ ip: req.ip }));
  try {
    const forwarded = await app.inject({
      url: '/observed-client-ip',
      remoteAddress: '10.0.0.2',
      headers: { 'x-forwarded-for': '192.0.2.7' },
    });
    assert.deepEqual(forwarded.json(), { ip: '192.0.2.7' });
  } finally {
    await app.close();
  }
});

test('startup rejects secret and service-role keys', () => {
  assert.throws(
    () => parseConfig({ ...env, SUPABASE_PUBLISHABLE_KEY: 'sb_secret_abcdefghijklmnopqrstuv' }),
    /secret/,
  );
  const payload = Buffer.from(JSON.stringify({ role: 'service_role', iss: 'supabase' })).toString(
    'base64url',
  );
  assert.throws(
    () => parseConfig({ ...env, SUPABASE_PUBLISHABLE_KEY: `eyJhbGciOiJIUzI1NiJ9.${payload}.sig` }),
    /service-role/,
  );
  const anon = Buffer.from(JSON.stringify({ role: 'anon' })).toString('base64url');
  const accepted = parseConfig({
    ...env,
    SUPABASE_PUBLISHABLE_KEY: `eyJhbGciOiJIUzI1NiJ9.${anon}.sig`,
  });
  assert.equal(accepted.SUPABASE_URL, env.SUPABASE_URL);
});

test('API responses carry security headers', async () => {
  const app = await createApp(parseConfig(env));
  try {
    const response = await app.inject('/health');
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['x-content-type-options'], 'nosniff');
    assert.equal(response.headers['x-frame-options'], 'DENY');
    assert.match(String(response.headers['strict-transport-security']), /max-age=/);
    assert.equal(response.headers['cache-control'], undefined);
  } finally {
    await app.close();
  }
});

test('upstream Supabase calls receive a timeout signal combined with the caller signal', async () => {
  let captured: ((input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) | undefined;
  const makeClient = ((
    _url: string,
    _key: string,
    options: { global: { fetch: typeof captured } },
  ) => {
    captured = options.global.fetch;
    return {};
  }) as unknown as typeof createClient;
  createAuthService(parseConfig(env), makeClient).client();
  assert.ok(captured, 'client configuration must provide a fetch wrapper');
  const previous = globalThis.fetch;
  let seen: AbortSignal | undefined;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    seen = init?.signal ?? undefined;
    return Response.json({ ok: true });
  }) as typeof fetch;
  try {
    await captured('https://example.test/rest/v1', {});
    assert.ok(seen instanceof AbortSignal);
    assert.equal(seen.aborted, false);
    const aborted = new AbortController();
    aborted.abort();
    await captured('https://example.test/rest/v1', { signal: aborted.signal });
    assert.equal(seen?.aborted, true);
  } finally {
    globalThis.fetch = previous;
  }
});

test('PGRST103 out-of-range pages return an empty page for scans and audit', async () => {
  const makeClient = ((
    _url: string,
    _key: string,
    options: { global: { headers: { Authorization: string } } },
  ) => {
    const isAdmin = options.global.headers.Authorization === 'Bearer admin';
    const makeBuilder = () => {
      let headCount = false;
      const builder = {
        select: (_columns?: unknown, opts?: { head?: boolean; count?: string }) => {
          if (opts?.head && opts.count === 'exact') headCount = true;
          return builder;
        },
        eq: () => builder,
        order: () => builder,
        gt: () => builder,
        gte: () => builder,
        lt: () => builder,
        range: () => builder,
        maybeSingle: async () => ({
          data: { name: 'Admin', role: isAdmin ? 'admin' : 'staff' },
          error: null,
        }),
        // biome-ignore lint/suspicious/noThenProperty: the fake PostgREST builder must be awaitable like the real client
        then: (resolve: (value: unknown) => void) =>
          Promise.resolve(
            headCount
              ? { data: null, error: null, count: 9 }
              : {
                  data: null,
                  error: {
                    code: 'PGRST103',
                    status: 416,
                    message: 'Requested range not satisfiable',
                  },
                  count: null,
                },
          ).then(resolve),
      };
      return builder;
    };
    return {
      auth: {
        getUser: async () => ({
          error: null,
          data: {
            user: {
              id: isAdmin ? 'a1' : 'staff1',
              email: 'admin@cleaning.example',
              app_metadata: { role: isAdmin ? 'admin' : 'staff' },
            },
          },
        }),
      },
      from: () => makeBuilder(),
    };
  }) as unknown as typeof createClient;
  const app = await createApp(parseConfig(env), makeClient);
  const headers = { authorization: 'Bearer admin' };
  try {
    for (const url of ['/scans?page=99&limit=25', '/audit?page=99&limit=25']) {
      const response = await app.inject({ url, headers });
      assert.equal(response.statusCode, 200, url);
      assert.deepEqual(response.json(), { items: [], total: 9, page: 99, limit: 25 });
    }
    for (const url of ['/scans?page=1&limit=25', '/audit?page=1&limit=25']) {
      const response = await app.inject({ url, headers });
      assert.equal(response.statusCode, 200, url);
      assert.deepEqual(response.json(), { items: [], total: 0, page: 1, limit: 25 });
    }
  } finally {
    await app.close();
  }
});

test('reset-password signs out the local recovery session when updateUser fails', async () => {
  const opts = parseConfig({ ...env, PASSWORD_RESET_ENABLED: 'true' });
  const calls: unknown[] = [];
  const makeClient = (() => ({
    auth: {
      verifyOtp: async () => ({
        data: {
          session: { access_token: 'private-auth-token' },
          user: { email: 'cleaner@cleaning.example' },
        },
        error: null,
      }),
      updateUser: async (args: unknown) => {
        calls.push(['updateUser', args]);
        return { error: { status: 422, message: 'weak password' } };
      },
      signOut: async (args: unknown) => {
        calls.push(['signOut', args]);
        return { error: null };
      },
    },
  })) as unknown as typeof createClient;
  const app = await createApp(opts, makeClient);
  try {
    const response = await app.inject({
      method: 'POST',
      url: '/auth/reset-password',
      payload: {
        email: 'cleaner@cleaning.example',
        code: '123456',
        password: 'change-me-in-test',
      },
    });
    assert.equal(response.statusCode, 400);
    assert.deepEqual(calls, [
      ['updateUser', { password: 'change-me-in-test' }],
      ['signOut', { scope: 'local' }],
    ]);
  } finally {
    await app.close();
  }
});

test('session refresh exchanges a refresh token and rejects invalid tokens', async () => {
  const makeClient = (() => ({
    auth: {
      refreshSession: async ({ refresh_token }: { refresh_token: string }) =>
        refresh_token === 'valid-refresh-token-value'
          ? {
              data: {
                session: {
                  access_token: 'new-access-token',
                  refresh_token: 'rotated-refresh-token-value',
                  expires_at: 1_900_000_000,
                  expires_in: 3600,
                  user: {
                    id: 'a1',
                    email: 'admin@cleaning.example',
                    app_metadata: { role: 'admin' },
                  },
                },
              },
              error: null,
            }
          : { data: { session: null }, error: { status: 400, message: 'Invalid refresh token' } },
    },
    from: () => {
      const builder = {
        select: () => builder,
        eq: () => builder,
        maybeSingle: async () => ({ data: { name: 'Admin', role: 'admin' }, error: null }),
      };
      return builder;
    },
  })) as unknown as typeof createClient;
  const app = await createApp(parseConfig(env), makeClient);
  try {
    const ok = await app.inject({
      method: 'POST',
      url: '/auth/refresh',
      payload: { refresh_token: 'valid-refresh-token-value' },
    });
    assert.equal(ok.statusCode, 200);
    assert.deepEqual(ok.json(), {
      access_token: 'new-access-token',
      refresh_token: 'rotated-refresh-token-value',
      expires_at: 1_900_000_000,
      user: { id: 'a1', email: 'admin@cleaning.example', name: 'Admin', role: 'admin' },
    });
    const bad = await app.inject({
      method: 'POST',
      url: '/auth/refresh',
      payload: { refresh_token: 'another-invalid-refresh-token' },
    });
    assert.equal(bad.statusCode, 401);
  } finally {
    await app.close();
  }
});

test('passwords shorter than eight characters are rejected by validation', async () => {
  const app = await createApp(parseConfig({ ...env, PASSWORD_RESET_ENABLED: 'true' }), (() => {
    throw new Error('Validation must run before any provider call');
  }) as unknown as typeof createClient);
  try {
    const registration = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { name: 'Cleaner', email: 'cleaner@cleaning.example', password: 'short12' },
    });
    assert.equal(registration.statusCode, 400);
    assert.match(registration.json().message, /at least 8/);
    const reset = await app.inject({
      method: 'POST',
      url: '/auth/reset-password',
      payload: { email: 'cleaner@cleaning.example', code: '123456', password: 'short12' },
    });
    assert.equal(reset.statusCode, 400);
    assert.match(reset.json().message, /at least 8/);
  } finally {
    await app.close();
  }
});
