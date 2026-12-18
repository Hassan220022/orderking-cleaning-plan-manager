import assert from 'node:assert/strict';
import test from 'node:test';
import type { createClient, SupabaseClient } from '@supabase/supabase-js';
import { createApp } from '../src/app.js';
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
      verifyOtp: async (args: {
        email: string;
        token: string;
        type: string;
      }) => {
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
  for (const unsafe of [
    'true',
    '10.0.0.0/8',
    'localhost',
    '*',
    'fe80::1%eth0',
  ]) {
    assert.throws(
      () => parseConfig({ ...env, TRUSTED_PROXY_IPS: unsafe }),
      /exact proxy IP/,
    );
  }
  assert.deepEqual(
    parseConfig({ ...env, TRUSTED_PROXY_IPS: '192.0.2.10, ::1,192.0.2.10' })
      .TRUSTED_PROXY_IPS,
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
    const app = await createApp(
      parseConfig({ ...env, TRUSTED_PROXY_IPS: spec.ips }),
    );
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
          then: (resolve: (result: unknown) => void) =>
            Promise.resolve(result).then(resolve),
        };
        if (table !== 'profiles' && table !== 'scans')
          throw new Error('Unexpected table');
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
    assert.equal(
      admin.json().items[0].photo_signed_url,
      'https://example.com/temporary',
    );
    assert.equal('photo_url' in admin.json().items[0], false);
    assert.deepEqual(
      seen.filter((x) => Array.isArray(x) && x[0] === 'sign'),
      [['sign', ['protected/proof.png']]],
    );
  } finally {
    await app.close();
  }
});
