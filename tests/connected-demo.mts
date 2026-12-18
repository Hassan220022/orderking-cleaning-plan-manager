/**
 * Actual browser integration; not a native camera or airplane-mode test.
 * Runs against already started, loopback-only apps connected to the dedicated
 * Cleaning Plan Manager project and synthetic credentials.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Locator, Page } from '../dashboard/node_modules/playwright/index.js';

const need = (key: string) => {
  const val = process.env[key];
  if (!val) throw Error(`Missing required private environment input: ${key}`);
  return val;
};
const local = (value: string) => {
  const u = new URL(value);
  if (
    u.protocol !== 'http:' ||
    !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) ||
    u.username ||
    u.password
  )
    throw Error('QA endpoints must point to loopback services.');
  return u.origin;
};
if (
  process.env.CLEANING_QA_MUTATE !== '1' ||
  process.env.CLEANING_QA_CONFIRM !== 'cleaning-plan-manager'
) {
  throw Error(
    'This creates one demo scan. Set both CLEANING_QA_MUTATE=1 and ' +
      'CLEANING_QA_CONFIRM=cleaning-plan-manager after confirming the new isolated project.',
  );
}
const apiBase = local(process.env.CLEANING_QA_API ?? 'http://127.0.0.1:4100');
const mobileBase = local(process.env.CLEANING_QA_MOBILE ?? 'http://127.0.0.1:5175');
const adminBase = local(process.env.CLEANING_QA_DASHBOARD ?? 'http://127.0.0.1:5174');
const cleaner = {
  email: process.env.CLEANING_QA_STAFF_EMAIL ?? 'cleaner@cleaning.example',
  password: need('CLEANING_QA_STAFF_PASSWORD'),
};
const admin = {
  email: process.env.CLEANING_QA_ADMIN_EMAIL ?? 'admin@cleaning.example',
  password: need('CLEANING_QA_ADMIN_PASSWORD'),
};
assert.match(cleaner.email, /@cleaning\.example$/i);
assert.match(admin.email, /@cleaning\.example$/i);
const dir = resolve(need('CLEANING_QA_ARTIFACTS'));
await mkdir(dir, { recursive: true, mode: 0o700 });
const require = createRequire(fileURLToPath(new URL('../dashboard/package.json', import.meta.url)));
const { chromium } =
  require('playwright') as typeof import('../dashboard/node_modules/playwright/index.js');
const qr = require('qrcode') as {
  toBuffer(text: string, options: { width: number; margin: number }): Promise<Buffer>;
};

type Session = { access_token: string; user: { id: string; name: string; role: string } };
type Due = {
  id: string;
  room_id?: string;
  name: string;
  status: string;
  scan_id?: string;
  occurrence_date: string;
  window_starts_at?: string;
  window_ends_at?: string;
};
type Room = { id: string; name: string; qr_token: string; is_active: boolean };
type Scan = { id: string; room_id: string; user_id: string; scanned_at: string; synced_at: string };
type Sync = { items: { scan_id: string; ok: boolean; scan?: Scan }[] };
const cleanError = (error: unknown) =>
  error instanceof Error
    ? error.message
        .split('\n')
        .slice(0, 6)
        .join('\n')
        .replace(/Bearer\s+[\w.-]+/gi, 'Bearer [redacted]')
    : 'Unknown QA error.';
async function request<T>(
  path: string,
  cfg: { token?: string; body?: unknown; status?: number } = {},
): Promise<T> {
  const opts = {
    method: cfg.body === undefined ? 'GET' : 'POST',
    headers: {
      ...(cfg.token && { Authorization: `Bearer ${cfg.token}` }),
      ...(cfg.body !== undefined && { 'Content-Type': 'application/json' }),
    },
    body: cfg.body === undefined ? undefined : JSON.stringify(cfg.body),
    signal: AbortSignal.timeout(15_000),
  };
  const res = await fetch(apiBase + path, opts);
  if (cfg.status) assert.equal(res.status, cfg.status, `Unexpected status for ${path}`);
  else assert(res.ok, `Unexpected HTTP ${res.status} for ${path}`);
  return res.json() as Promise<T>;
}
async function firstVisible(selectors: Locator[], name: string): Promise<Locator> {
  const stop = Date.now() + 12_000;
  while (Date.now() < stop) {
    for (const loc of selectors) {
      if (
        await loc
          .first()
          .isVisible()
          .catch(() => false)
      )
        return loc.first();
    }
    await new Promise((r) => setTimeout(r, 125));
  }
  throw Error(`Could not locate ${name}`);
}
const roleButton = (p: Page, n: RegExp) => p.getByRole('button', { name: n });
const txt = (p: Page, n: RegExp) => p.getByText(n);
async function loginPage(
  p: Page,
  which: 'staff' | 'admin',
  value: { email: string; password: string },
) {
  const email = await firstVisible(
    [
      p.getByTestId(`${which}-email`),
      p.getByRole('textbox', { name: /email/i }),
      p.getByPlaceholder(/email/i),
      p.locator('input[type="email"]'),
    ],
    `${which} email`,
  );
  const pw = await firstVisible(
    [
      p.getByTestId(`${which}-password`),
      p.getByLabel(/password/i),
      p.getByPlaceholder(/password/i),
      p.locator('input[type="password"]'),
    ],
    `${which} password`,
  );
  await email.fill(value.email);
  await pw.fill(value.password);
  const response = p.waitForResponse(
    (r) => r.url() === `${apiBase}/auth/login` && r.request().method() === 'POST',
    { timeout: 20_000 },
  );
  await (
    await firstVisible(
      [
        p.getByTestId(`${which}-login`),
        roleButton(p, /^(?:sign|log)\s?in$/i),
        txt(p, /^(?:sign|log)\s?in$/i),
      ],
      `${which} sign in`,
    )
  ).click();
  assert((await response).ok(), `${which} sign in rejected`);
}
const pageStart = new WeakMap<Page, { label: string; at: number }>();
const timeline: { page: string; checkpoint: string; seconds: number }[] = [];
async function checkpoint(p: Page, name: string) {
  const marker = pageStart.get(p);
  const cue = {
    page: marker?.label ?? 'unknown',
    checkpoint: name,
    seconds: Number(((performance.now() - (marker?.at ?? performance.now())) / 1000).toFixed(3)),
  };
  timeline.push(cue);
  await writeFile(join(dir, 'timeline.json'), `${JSON.stringify(timeline, null, 2)}\n`, {
    mode: 0o600,
  });
  await p.screenshot({ path: join(dir, `${name}.png`), animations: 'disabled' });
  console.log(`Recorded checkpoint: ${JSON.stringify(cue)}`);
  const seconds = Number(process.env.CLEANING_QA_HOLD_SECONDS ?? 0);
  if (Number.isFinite(seconds) && seconds > 0)
    await new Promise((r) => setTimeout(r, Math.min(20, seconds) * 1000));
}

const staffSession = await request<Session>('/auth/login', { body: cleaner });
const adminSession = await request<Session>('/auth/login', { body: admin });
assert.equal(staffSession.user.role, 'staff');
assert.equal(adminSession.user.role, 'admin');
await request('/rooms', { token: staffSession.access_token, status: 403 });
const [assignment, rooms] = await Promise.all([
  request<{ items: Due[] }>('/rooms/my', { token: staffSession.access_token }),
  request<{ items: Room[] }>('/rooms', { token: adminSession.access_token }),
]);
assert(rooms.items.length >= 10, 'Seed must include at least ten rooms');
assert(
  rooms.items.every((r) => r.qr_token),
  'Admin rooms must contain QR tokens',
);
assert(
  assignment.items.every((r) => !('qr_token' in r)),
  'Staff list must not expose QR tokens',
);
const now = Date.now();
const due = assignment.items.find(
  (r) =>
    r.status === 'due' &&
    !r.scan_id &&
    (!r.window_starts_at || Date.parse(r.window_starts_at) <= now) &&
    (!r.window_ends_at || Date.parse(r.window_ends_at) >= now),
);
assert(
  due,
  'No unused due synthetic assignment is currently in its window; refresh seed or select an unused due fixture.',
);
const room = rooms.items.find((r) => r.id === (due.room_id ?? due.id) && r.is_active);
assert(room, 'Could not match the assignment to an active admin QR');
const qrBytes = await qr.toBuffer(room.qr_token, { width: 384, margin: 4 });

const browser = await chromium.launch({
  executablePath: process.env.CLEANING_QA_CHROMIUM || undefined,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const record = process.env.CLEANING_QA_RECORD === '1';
const mobile = await browser.newContext({
  viewport: { width: 430, height: 864 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 1,
  ...(record && { recordVideo: { dir, size: { width: 430, height: 864 } } }),
});
const desktop = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  acceptDownloads: true,
  ...(record && { recordVideo: { dir, size: { width: 1440, height: 900 } } }),
});
const mobileStart = performance.now();
const mp = await mobile.newPage();
pageStart.set(mp, { label: 'mobile', at: mobileStart });
const routeEvents: { path: string; status: number | string; method: string }[] = [];
mp.on('response', (r) => {
  const u = new URL(r.url());
  if (u.origin === apiBase)
    routeEvents.push({ path: u.pathname, status: r.status(), method: r.request().method() });
});
mp.on('requestfailed', (r) => {
  const u = new URL(r.url());
  if (u.origin === apiBase)
    routeEvents.push({
      path: u.pathname,
      status: r.failure()?.errorText ?? 'failed',
      method: r.method(),
    });
});
let syncId: string | undefined;
try {
  await mp.goto(mobileBase, { waitUntil: 'domcontentloaded' });
  await loginPage(mp, 'staff', cleaner);
  await firstVisible([mp.getByText(room.name, { exact: true })], 'assigned room');
  await checkpoint(mp, '01-mobile-room');
  await (
    await firstVisible(
      [
        mp.getByTestId('scan-tab'),
        mp.getByTestId('nav-scan'),
        roleButton(mp, /^scan$/i),
        txt(mp, /^scan$/i),
      ],
      'Scan tab',
    )
  ).click();
  const upload = mp.locator('input[type=file]').filter({ visible: false });
  const filePicker = (await mp.getByTestId('scan-qr-file').count())
    ? mp.getByTestId('scan-qr-file')
    : (await upload.count()) === 1
      ? upload
      : mp.locator('input[type=file]');
  await filePicker.first().waitFor({ state: 'attached' });
  await mobile.setOffline(true);
  assert.equal(
    await mp.evaluate(() => navigator.onLine),
    false,
    'Browser must be offline before the QR is presented',
  );
  await filePicker
    .first()
    .setInputFiles({ name: 'synthetic-assigned-room.png', mimeType: 'image/png', buffer: qrBytes });
  await (
    await firstVisible(
      [
        mp.getByTestId('scan-confirm'),
        roleButton(mp, /^(confirm|save|queue)\b/i),
        txt(mp, /^(confirm|save|queue)\b/i),
      ],
      'QR confirmation',
    )
  ).click();
  await firstVisible(
    [
      mp.getByTestId('scan-pending-count').filter({ hasText: /1 scan pending sync/i }),
      txt(mp, /^1 scan pending sync$/i),
    ],
    'the durable queue count of 1',
  );
  assert.equal(await mp.evaluate(() => navigator.onLine), false);
  await checkpoint(mp, '02-qr-queued-offline');

  const sync = mp.waitForResponse(
    (r) => r.url() === `${apiBase}/scans/sync` && r.request().method() === 'POST' && r.ok(),
    { timeout: 40_000 },
  );
  await mobile.setOffline(false);
  assert.equal(
    await mp.evaluate(() => navigator.onLine),
    true,
    'Browser network must be restored to sync',
  );
  const syncResponse = await sync;
  const payload = syncResponse.request().postDataJSON() as {
    scans: {
      scan_id: string;
      qr_token: string;
      scanned_at: string;
      checklist?: Record<string, boolean>;
    }[];
  };
  assert.equal(
    payload.scans.length,
    1,
    'Expected exactly one queued item from the fresh browser context',
  );
  const pending = payload.scans[0];
  assert.match(pending.scan_id, /^[\da-f-]{36}$/i);
  assert.equal(pending.qr_token, room.qr_token, 'Decoded QR must be the assigned room QR');
  const synced = ((await syncResponse.json()) as Sync).items.find(
    (r) => r.scan_id === pending.scan_id,
  );
  assert(synced?.ok, 'Server rejected the queued item');
  assert.equal(synced.scan?.id, pending.scan_id);
  assert.equal(synced.scan?.room_id, room.id);
  assert.equal(synced.scan?.user_id, staffSession.user.id);
  assert.equal(
    Date.parse(synced.scan?.scanned_at),
    Date.parse(pending.scanned_at),
    'Scan time must survive offline',
  );
  syncId = pending.scan_id;
  const history = await request<{ items: Scan[] }>('/scans/my?page=1&limit=20', {
    token: staffSession.access_token,
  });
  assert.equal(history.items.filter((s) => s.id === syncId).length, 1);
  await (
    await firstVisible(
      [
        mp.getByTestId('scan-history-tab'),
        mp.getByTestId('nav-history'),
        roleButton(mp, /^history$/i),
        txt(mp, /^history$/i),
      ],
      'History tab',
    )
  ).click();
  await firstVisible([mp.getByText(room.name, { exact: true })], 'synced room in history');
  await checkpoint(mp, '03-mobile-confirmed-history');

  const replay = await request<Sync>('/scans/sync', {
    token: staffSession.access_token,
    body: { scans: [pending] },
  });
  assert.equal(replay.items[0]?.ok, true);
  assert.equal(replay.items[0]?.scan?.id, syncId);
  const desktopStart = performance.now();
  const dp = await desktop.newPage();
  pageStart.set(dp, { label: 'dashboard', at: desktopStart });
  await dp.goto(adminBase, { waitUntil: 'domcontentloaded' });
  await loginPage(dp, 'admin', admin);
  await (
    await firstVisible(
      [
        dp.getByTestId('nav-proof'),
        dp.getByRole('link', { name: /proof trail/i }),
        roleButton(dp, /proof trail/i),
        txt(dp, /^proof trail$/i),
      ],
      'Proof Trail nav',
    )
  ).click();
  const filter = await firstVisible(
    [
      dp.getByTestId('proof-room'),
      dp.getByLabel(/filter.*room|^room$/i),
      dp.getByRole('combobox', { name: /room/i }),
    ],
    'proof room filter',
  );
  await filter.selectOption({ label: room.name });
  const date = due.occurrence_date;
  assert.match(date, /^\d{4}-\d{2}-\d{2}$/, 'Expected Cairo occurrence date');
  await dp.getByLabel('From', { exact: true }).fill(date);
  await dp.getByLabel('Through', { exact: true }).fill(date);
  const claims = new URLSearchParams({
    room_id: room.id,
    user_id: staffSession.user.id,
    from: date,
    to: date,
    page: '1',
    limit: '100',
  });
  const proofRows = await request<{ items: Scan[] }>(`/scans?${claims}`, {
    token: adminSession.access_token,
  });
  assert.equal(
    proofRows.items.filter((s) => s.id === syncId).length,
    1,
    'Exactly one admin proof row after replay',
  );
  const targetRow = dp
    .getByTestId('proof-row')
    .filter({ hasText: room.name })
    .filter({ hasText: syncId.slice(0, 8) });
  await firstVisible([targetRow], 'proof table row for this exact scan');
  assert.equal(await targetRow.count(), 1, 'Visible proof trail should show the scan exactly once');
  await checkpoint(dp, '04-admin-proof-trail');

  for (const kind of ['csv', 'pdf'] as const) {
    const button = await firstVisible(
      [dp.getByTestId(`proof-${kind}`), roleButton(dp, new RegExp(kind, 'i'))],
      `${kind} export button`,
    );
    const [dl] = await Promise.all([
      dp.waitForEvent('download', { timeout: 20_000 }),
      button.click(),
    ]);
    const dest = join(dir, `proof.${kind}`);
    await dl.saveAs(dest);
    const bytes = await readFile(dest);
    assert(bytes.length > 40, 'Export must not be empty');
    if (kind === 'csv') {
      const csv = bytes.toString('utf8');
      assert(csv.includes(room.name), 'CSV does not identify the scanned room');
      assert.equal(csv.split(syncId).length - 1, 1, 'CSV should include the exact scan ID once');
    } else {
      assert.match(bytes.toString('ascii', 0, 8), /^%PDF-/);
      try {
        const pdfText = execFileSync('pdftotext', [dest, '-'], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        assert.equal(
          pdfText.split(syncId).length - 1,
          1,
          'PDF should include the exact scan ID once',
        );
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        console.log('PDF text extraction unavailable; only PDF header/size verified.');
      }
    }
    console.log(
      `${kind.toUpperCase()} export checksum: ${createHash('sha256').update(bytes).digest('hex')}`,
    );
  }
  const audit = await request<{ valid: boolean; checked: number }>('/audit/verify', {
    token: adminSession.access_token,
  });
  assert.equal(audit.valid, true);
  assert(audit.checked > 0);
  await (
    await firstVisible([roleButton(dp, /verify audit chain/i)], 'audit verifier button')
  ).click();
  await firstVisible([txt(dp, /^audit chain verified$/i)], 'audit verification banner');
  await checkpoint(dp, '05-proof-export');
  await writeFile(
    join(dir, 'evidence.json'),
    `${JSON.stringify(
      {
        result: 'passed',
        runtime:
          'browser (Chromium), real QR image decoding and browser network isolation; not physical iOS',
        scan_id: syncId,
        room: room.name,
        scanned_at: synced.scan?.scanned_at,
        synced_at: synced.scan?.synced_at,
        verified: [
          'staff isolation',
          'offline scan',
          'automatic retry',
          'same scan in history/proof',
          'CSV/PDF export',
          'audit chain',
        ],
      },
      null,
      2,
    )}\n`,
    { mode: 0o600 },
  );
  console.log('PASS: one queued QR scan synchronized and appeared in admin proof.');
} catch (error) {
  console.error(`FAIL: ${cleanError(error)}`);
  const connectivity = await mp
    .evaluate(() => ({
      online: navigator.onLine,
      queued: Object.keys(localStorage).filter((k) => k.startsWith('cleanplan:v1:queue:')).length,
    }))
    .catch(() => null);
  await writeFile(
    join(dir, 'failure.json'),
    `${JSON.stringify({ connectivity, routeEvents }, null, 2)}\n`,
    { mode: 0o600 },
  );
  if (await mp.locator('body').count())
    await mp
      .screenshot({ path: join(dir, 'failure-mobile.png'), animations: 'disabled' })
      .catch(() => {});
  console.error(JSON.stringify({ connectivity, routeEvents }));
  process.exitCode = 1;
} finally {
  const videoPaths: Record<string, string[]> = { mobile: [], dashboard: [] };
  const pages = [
    ...mobile.pages().map((p) => ({ label: 'mobile', video: p.video() })),
    ...desktop.pages().map((p) => ({ label: 'dashboard', video: p.video() })),
  ];
  await mobile.close();
  await desktop.close();
  for (const p of pages) {
    if (p.video) {
      const path = await p.video.path();
      videoPaths[p.label].push(path);
    }
  }
  await writeFile(join(dir, 'recordings.json'), `${JSON.stringify(videoPaths, null, 2)}\n`, {
    mode: 0o600,
  });
  await browser.close();
}
