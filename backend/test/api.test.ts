import assert from 'node:assert/strict';
import test from 'node:test';
import type { createClient } from '@supabase/supabase-js';
import { createApp } from '../src/app.js';
import { parseConfig } from '../src/config.js';
import {
  cairoBoundary,
  cairoToday,
  formatCairoProofInstant,
  plusDay,
  proofCsv,
  proofPdf,
} from '../src/reports.js';

test('API validation and authentication are consistent, without making provider requests', async () => {
  const app = await createApp(
    parseConfig({
      SUPABASE_URL: 'https://cleaning-test.example',
      SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_only_a_fixture',
      LOG_LEVEL: 'silent',
    }),
  );
  try {
    assert.deepEqual((await app.inject('/health')).json(), { status: 'ok' });
    const empty = await app.inject('/auth/me');
    assert.equal(empty.statusCode, 401);
    assert.deepEqual(Object.keys(empty.json()).sort(), ['error', 'message', 'statusCode']);
    const body = await app.inject({
      method: 'POST',
      url: '/scans',
      payload: { scan_id: 'nope', qr_token: 'abc', scanned_at: 'not a date' },
    });
    assert.equal(body.statusCode, 400);
    assert.match(body.json().message, /scan_id/);
    const proof = await app.inject('/reports/proof?format=pdf');
    assert.equal(proof.statusCode, 400);
    const report = await app.inject('/reports/overdue?from=2026-12-20&to=2026-12-01');
    assert.equal(report.statusCode, 400);
    const notFound = await app.inject('/never-exists');
    assert.equal(notFound.statusCode, 404);
    assert.equal(empty.headers['cache-control'], 'no-store');
  } finally {
    await app.close();
  }
});
test('Cairo business dates and DST-safe date windows', () => {
  assert.equal(cairoToday(new Date('2026-12-17T22:01:00Z')), '2026-12-18');
  assert.equal(cairoBoundary('2026-12-18'), '2026-12-17T22:00:00.000Z');
  const spring = '2026-04-24';
  assert.equal(cairoToday(new Date(cairoBoundary(spring))), spring);
  assert.equal(plusDay('2026-12-31', 1), '2027-01-01');
});
test('CSV protects against formula interpretation; PDF has the expected signature', async () => {
  const rows = [
    {
      id: 'abc',
      room_name: '=HYPERLINK("https://example.com")',
      staff_name: 'Mariam',
      scanned_at: '2026-12-17T12:00:00Z',
      synced_at: '2026-12-17T12:01:00Z',
      checklist: { floor: true },
      has_photo: false,
    },
  ];
  const csv = proofCsv(rows);
  assert.match(csv, /"'=HYPERLINK/);
  const pdf = await proofPdf(rows, 'Main Lobby', '2026-12-17', '2026-12-18');
  assert.equal(pdf.toString('ascii', 0, 5), '%PDF-');
});

test('Temporary provider transport failures return 503 rather than invalid credentials', async () => {
  const config = parseConfig({
    SUPABASE_URL: 'https://cleaning-test.example',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_only_a_fixture',
    LOG_LEVEL: 'silent',
  });
  const fake = (() => ({
    auth: {
      signInWithPassword: async () => ({
        data: { session: null },
        error: { name: 'AuthRetryableFetchError', status: 0 },
      }),
    },
  })) as unknown as typeof createClient;
  const app = await createApp(config, fake);
  try {
    const result = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'cleaner@cleaning.example', password: 'valid-password' },
    });
    assert.equal(result.statusCode, 503);
  } finally {
    await app.close();
  }
});

test('proof export resolves Cairo midnight and DST from the instant, while CSV normalizes to UTC', () => {
  assert.equal(formatCairoProofInstant('2026-12-17T21:59:00Z'), '2026-12-17 23:59 UTC+02:00');
  assert.equal(formatCairoProofInstant('2026-12-17T22:00:00Z'), '2026-12-18 00:00 UTC+02:00');
  assert.equal(formatCairoProofInstant('2026-04-23T22:00:00Z'), '2026-04-24 01:00 UTC+03:00');
  // The same Cairo date and clock time occurs twice when daylight saving ends.
  assert.equal(formatCairoProofInstant('2026-10-29T20:30:00Z'), '2026-10-29 23:30 UTC+03:00');
  assert.equal(formatCairoProofInstant('2026-10-29T21:30:00Z'), '2026-10-29 23:30 UTC+02:00');
  assert.equal(formatCairoProofInstant('2026-12-18T00:00:00+02:00'), '2026-12-18 00:00 UTC+02:00');
  assert.equal(formatCairoProofInstant('2026-12-18T00:00:00'), 'Unavailable');
  const csv = proofCsv([
    {
      id: 'utc-normalized',
      room_name: 'Main Lobby',
      staff_name: 'Mariam',
      scanned_at: '2026-12-18T00:00:00+02:00',
      synced_at: '2026-12-18T00:03:00+02:00',
      checklist: {},
      has_photo: false,
    },
  ]);
  assert.match(csv, /"Scanned at \(UTC\)","Synced at \(UTC\)"/);
  assert.match(csv, /"2026-12-17T22:00:00.000Z","2026-12-17T22:03:00.000Z"/);
});
