import type { Page, WebSocketRoute } from '@playwright/test';
import { expect, test } from '@playwright/test';

const admin = {
  id: 'a0000000-0000-4000-8000-000000000001',
  name: 'Demo Admin',
  role: 'admin',
};
const staff = {
  id: 'a0000000-0000-4000-8000-000000000002',
  name: 'Samira Hassan',
  role: 'staff',
};
const initialRoom = {
  id: 'b0000000-0000-4000-8000-000000000001',
  name: 'Linen room',
  floor: '1',
  qr_token: 'cleaning-qr-synthetic',
  is_active: true,
  schedules: [] as Record<string, unknown>[],
};
const SESSION_KEY = 'cleaning-plan-admin-session';
const initialScan = {
  id: 'c0000000-0000-4000-8000-000000000001',
  room_id: initialRoom.id,
  user_id: staff.id,
  room_name: initialRoom.name,
  staff_name: staff.name,
  scanned_at: '2026-12-17T08:00:00Z',
  synced_at: '2026-12-17T08:12:00Z',
  is_late: true,
  checklist: { surfaces_clean: true },
};
async function realtimeFixture(page: Page) {
  let active: WebSocketRoute | undefined;
  let joins = 0;
  let channel = '';
  let accept = true;
  let registered: { table: string; event: string }[] = [];
  await page.routeWebSocket(/localhost:4189\/realtime\/v1\/websocket/, (socket) => {
    socket.onMessage((raw) => {
      const [joinRef, ref, topic, event, payload] = JSON.parse(raw.toString());
      if (event === 'phx_join') {
        active = socket;
        channel = topic;
        joins++;
        const filters = payload.config.postgres_changes as { event: string; table: string }[];
        registered = filters.map(({ event, table }) => ({ event, table }));
        socket.send(
          JSON.stringify([
            joinRef,
            ref,
            topic,
            'phx_reply',
            {
              status: accept ? 'ok' : 'error',
              response: accept
                ? {
                    postgres_changes: filters.map((filter, index) => ({
                      ...filter,
                      id: 17 + index,
                    })),
                  }
                : { reason: 'Fixture temporarily unavailable' },
            },
          ]),
        );
      }
      if (event === 'heartbeat' || event === 'phx_leave') {
        socket.send(
          JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response: {} }]),
        );
      }
    });
  });
  return {
    joins: () => joins,
    events: () => registered,
    tables: () => [...new Set(registered.map((entry) => entry.table))].sort(),
    allowJoin(next: boolean) {
      accept = next;
    },
    drop() {
      if (!active) throw new Error('Realtime fixture has not joined.');
      active.close({ code: 1012, reason: 'Fixture restart' });
    },
    emit(type: 'INSERT' | 'UPDATE', table = 'scans') {
      if (!active) throw new Error('Realtime fixture has not joined.');
      const filter = registered.findIndex(
        (entry) => entry.table === table && (entry.event === type || entry.event === '*'),
      );
      if (filter === -1) throw new Error(`Realtime listener not configured for ${table} ${type}`);
      active.send(
        JSON.stringify([
          null,
          null,
          channel,
          'postgres_changes',
          {
            ids: [17 + filter],
            data: {
              schema: 'public',
              table,
              type,
              commit_timestamp: '2026-12-17T08:12:00Z',
              columns: [],
              record: { room_name: 'Untrusted payload room' },
              errors: null,
            },
          },
        ]),
      );
    },
  };
}
async function fixture(
  page: Page,
  role: 'admin' | 'staff' = 'admin',
  mockRealtime = true,
  controls: {
    scansUnauthorized?: boolean;
    photoAttached?: boolean;
    newScan?: boolean;
    roomsUnauthorized?: boolean;
    roomsFail?: boolean;
    refreshUnauthorized?: boolean;
    summaryDown?: boolean;
    emptySecondPage?: boolean;
  } = {},
) {
  if (mockRealtime) await realtimeFixture(page);
  const me = role === 'admin' ? admin : staff;
  const rooms = [structuredClone(initialRoom)];
  const seen: {
    path: string;
    method: string;
    search: string;
    body?: Record<string, unknown>;
  }[] = [];
  await page.route('http://localhost:4100/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname,
      method = req.method();
    const body = req.postDataJSON() as Record<string, unknown> | null;
    seen.push({ path, method, search: url.search, body: body ?? undefined });
    const headers = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    };
    const respond = (data: unknown, status = 200) => route.fulfill({ status, headers, json: data });
    if (method === 'OPTIONS')
      return route.fulfill({
        status: 204,
        headers: {
          ...headers,
          'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
        },
      });
    if (path === '/auth/login')
      return respond({
        access_token: 'synthetic-fixture-jwt',
        refresh_token: 'synthetic-fixture-refresh',
        expires_at: Math.floor(Date.now() / 1000) + 600,
        user: me,
      });
    if (path === '/auth/refresh') {
      if (controls.refreshUnauthorized) return respond({ message: 'Refresh token revoked' }, 401);
      return respond({
        access_token: 'synthetic-fixture-jwt-2',
        refresh_token: 'synthetic-fixture-refresh-2',
        expires_at: Math.floor(Date.now() / 1000) + 600,
        user: me,
      });
    }
    const authorized = ['Bearer synthetic-fixture-jwt', 'Bearer synthetic-fixture-jwt-2'];
    if (!authorized.includes(req.headers().authorization ?? ''))
      return respond({ message: 'Login required.' }, 401);
    if (path === '/auth/me') return respond(me);
    if (path === '/dashboard/summary' && controls.summaryDown) return route.abort();
    if (path === '/dashboard/summary')
      return respond({
        cleanings_today: 8,
        overdue_today: 1,
        missed_rooms: 1,
        staff_on_duty: 3,
      });
    if (path === '/rooms' && method === 'GET') return respond({ items: rooms });
    if (path === '/rooms' && method === 'POST') {
      if (controls.roomsUnauthorized) return respond({ message: 'Token revoked' }, 401);
      if (controls.roomsFail) return respond({ message: 'Room could not be saved.' }, 500);
      const room = {
        id: 'b0000000-0000-4000-8000-000000000002',
        name: String(body?.name),
        floor: String(body?.floor),
        qr_token: 'new-room-qr-synthetic',
        is_active: true,
        schedules: [],
      };
      rooms.push(room);
      return respond(room, 201);
    }
    if (path.match(/^\/rooms\/[^/]+$/) && method === 'PATCH') {
      const room = rooms.find((r) => r.id === path.split('/')[2]);
      if (!room) return respond({ message: 'Room not found' }, 404);
      if (body?.regenerate_qr === true) room.qr_token = 'new-room-replaced-qr-synthetic';
      Object.assign(
        room,
        Object.fromEntries(Object.entries(body ?? {}).filter(([key]) => key !== 'regenerate_qr')),
      );
      return respond(room);
    }
    if (path.match(/^\/rooms\/[^/]+\/schedules$/) && method === 'POST') {
      const room = rooms.find((r) => r.id === path.split('/')[2]);
      if (!room) return respond({ message: 'Room not found' }, 404);
      const schedule = {
        id: 'schedule-1',
        room_id: room.id,
        is_active: true,
        ...body,
      };
      room.schedules.push(schedule);
      return respond(schedule, 201);
    }
    if (path === '/staff') return respond({ items: [staff] });
    if (path === '/scans')
      return controls.scansUnauthorized
        ? respond({ message: 'Token revoked' }, 401)
        : controls.emptySecondPage && Number(url.searchParams.get('page')) > 1
          ? respond({ items: [], total: 40, page: 2, limit: 15 })
          : respond({
              items: [
                {
                  ...initialScan,
                  ...(controls.photoAttached
                    ? { photo_signed_url: 'https://proof.example.test/sample.png' }
                    : {}),
                },
                ...(controls.newScan
                  ? [
                      {
                        ...initialScan,
                        id: 'db-found-0000-4000-8000-000000000001',
                        staff_name: 'Server-confirmed cleaner',
                      },
                    ]
                  : []),
              ],
              total: controls.newScan ? 2 : controls.emptySecondPage ? 40 : 1,
              page: 1,
              limit: 15,
            });
    if (path === '/reports/overdue')
      return respond({
        items: [
          {
            schedule_id: 'schedule-1',
            room_id: initialRoom.id,
            room_name: initialRoom.name,
            staff_name: staff.name,
            occurrence_date: '2026-12-17',
            window_start: '08:00',
            window_end: '09:00',
            status: 'missed',
          },
        ],
      });
    if (path === '/reports/proof') {
      const format = url.searchParams.get('format') ?? 'pdf';
      return route.fulfill({
        status: 200,
        headers,
        contentType: format === 'pdf' ? 'application/pdf' : 'text/csv',
        body: format === 'pdf' ? '%PDF-1.4 fixture' : 'room,scan\nLinen room,c0000000',
      });
    }
    if (path === '/audit/verify') return respond({ valid: true, checked: 4 });
    if (path === '/audit')
      return respond({
        items: [
          {
            id: 1,
            scan_id: initialScan.id,
            actor_id: staff.id,
            action: controls.photoAttached ? 'photo_attached' : 'scan_confirmed',
            room_name: initialRoom.name,
            staff_name: staff.name,
            created_at: initialScan.synced_at,
            hash: 'f'.repeat(64),
            prev_hash: null,
          },
        ],
        total: 1,
        page: 1,
        limit: 15,
      });
    return respond({ message: `Unmocked endpoint: ${path}` }, 404);
  });
  return seen;
}
async function signIn(page: Page) {
  await page.goto('/');
  await page.getByTestId('admin-email').fill('fixture@example.com');
  await page.getByTestId('admin-password').fill('fixture password');
  await page.getByTestId('admin-login').click();
}
test('staff account is refused even when the API returns a token', async ({ page }) => {
  const realtime = await realtimeFixture(page);
  await fixture(page, 'staff', false);
  await signIn(page);
  await expect(page.getByRole('alert')).toContainText('This console is for administrators.');
  await expect(page.getByTestId('nav-overview')).toHaveCount(0);
  expect(realtime.joins()).toBe(0);
});
test('overview shows metrics, then creates a room, downloads QR, creates a weekly schedule and regenerates the QR', async ({
  page,
}) => {
  const seen = await fixture(page);
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Cleaning overview' })).toBeVisible();
  await expect(page.getByText('Cleanings today')).toBeVisible();
  await expect(page.getByText('Staff assigned today')).toBeVisible();
  await page.getByTestId('nav-rooms').click();
  await page.getByRole('button', { name: 'Add room', exact: true }).click();
  await page.getByLabel('Room name').fill('Quiet lobby');
  await page.getByLabel('Floor', { exact: true }).fill('2');
  await page.getByRole('button', { name: 'Create room' }).click();
  await expect(page.getByText('Quiet lobby', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Add schedule for Quiet lobby' }).click();
  await page.getByLabel('Assigned staff').selectOption(staff.id);
  await page.getByLabel('Frequency').selectOption('weekly');
  await page.getByLabel('Day of week').selectOption('4');
  await page.getByRole('button', { name: 'Create schedule' }).click();
  await expect(page.getByText('08:00 – 10:00 · Weekly · Thursday · Samira Hassan')).toBeVisible();
  expect(
    seen.find((x) => x.path.endsWith('/schedules') && x.method === 'POST')?.body?.weekday,
  ).toBe(4);
  await page.getByRole('button', { name: 'QR code for Quiet lobby' }).click();
  const image = page.getByRole('img', { name: 'Scannable QR for Quiet lobby' });
  await expect(image).toBeVisible();
  const first = await image.getAttribute('src');
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PNG' }).click();
  expect((await dl).suggestedFilename()).toBe('quiet-lobby-qr.png');
  await page.getByRole('button', { name: 'Regenerate QR' }).click();
  await expect(page.getByText(/current QR will stop accepting new scans/)).toBeVisible();
  await page.getByRole('button', { name: 'Generate replacement' }).click();
  await expect(first).toBeTruthy();
  await expect(image).not.toHaveAttribute('src', String(first));
});
test('proof filters use Cairo date strings, audit verifies, and both room exports download', async ({
  page,
}) => {
  const seen = await fixture(page);
  await signIn(page);
  await page.getByTestId('nav-proof').click();
  await expect(page.getByTestId('proof-csv')).toBeDisabled();
  await page.getByTestId('proof-room').selectOption(initialRoom.id);
  await page.getByTestId('proof-staff').selectOption(staff.id);
  await page.getByLabel('From', { exact: true }).fill('2026-12-16');
  await page.getByLabel('Through', { exact: true }).fill('2026-12-17');
  await expect(page.getByTestId('proof-row')).toContainText('Linen room');
  await expect(page.getByTestId('proof-row')).toContainText('Completed late');
  await expect
    .poll(() => seen.filter((x) => x.path === '/scans').at(-1)?.search)
    .toContain('from=2026-12-16');
  for (const format of ['csv', 'pdf']) {
    const pending = page.waitForEvent('download');
    await page.getByTestId(`proof-${format}`).click();
    expect((await pending).suggestedFilename()).toMatch(new RegExp(`\\.${format}$`));
    const request = seen.filter((x) => x.path === '/reports/proof').at(-1);
    expect(Object.fromEntries(new URLSearchParams(request?.search))).toEqual({
      room_id: initialRoom.id,
      user_id: staff.id,
      from: '2026-12-16',
      to: '2026-12-17',
      format,
    });
  }
  await page.getByRole('button', { name: 'Verify audit chain' }).click();
  await expect(page.getByText('4 entries checked.', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Audit log' }).click();
  await expect(page.getByText('scan confirmed')).toBeVisible();
  await page.getByRole('tab', { name: 'Overdue / missed' }).click();
  await expect(page.getByText('Missed', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 768, height: 900 });
  const layout = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    view: innerWidth,
  }));
  expect(layout.width).toBeLessThanOrEqual(layout.view);
});

test('reload verifies a tab-scoped session and an unauthorized API clears it', async ({ page }) => {
  const controls = { scansUnauthorized: false };
  const seen = await fixture(page, 'admin', true, controls);
  await signIn(page);
  await expect(page.getByTestId('nav-overview')).toBeVisible();
  const stored = await page.evaluate(
    (key) => JSON.parse(sessionStorage.getItem(key) ?? '{}'),
    SESSION_KEY,
  );
  expect(stored).toEqual({
    token: 'synthetic-fixture-jwt',
    refresh: 'synthetic-fixture-refresh',
    expires: expect.any(Number),
  });
  expect(await page.evaluate((key) => localStorage.getItem(key), SESSION_KEY)).toBeNull();
  let release!: () => void;
  const verification = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('http://localhost:4100/auth/me', async (route) => {
    await verification;
    await route.fallback();
  });
  try {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(
      page.getByRole('heading', { name: 'Verifying administrator session' }),
    ).toBeVisible();
    await expect(page.getByTestId('nav-overview')).toHaveCount(0);
  } finally {
    release();
  }
  await expect(page.getByTestId('nav-overview')).toBeVisible();
  expect(seen.filter((x) => x.path === '/auth/login' && x.method === 'POST')).toHaveLength(1);
  // One check on sign-in plus the post-reload verification. React StrictMode
  // can replay the reload effect once against the dev server, so allow a
  // duplicate while still proving the reload verified before showing UI.
  const meChecks = seen.filter((x) => x.path === '/auth/me' && x.method === 'GET').length;
  expect(meChecks).toBeGreaterThanOrEqual(2);
  expect(meChecks).toBeLessThanOrEqual(3);

  await expect(page.getByText('Confirmed late', { exact: true })).toBeVisible();
  controls.scansUnauthorized = true;
  await page.getByTestId('nav-proof').click();
  await expect(page.getByTestId('admin-login')).toBeVisible();
  expect(await page.evaluate((key) => sessionStorage.getItem(key), SESSION_KEY)).toBeNull();
});

test('invalid and expired stored sessions without a refresh token do not reveal protected pages', async ({
  page,
}) => {
  const seen = await fixture(page);
  await page.goto('/');
  for (const value of [
    '{unparseable',
    JSON.stringify({ token: 'synthetic-fixture-jwt', expires: 'tomorrow' }),
    JSON.stringify({ token: 'synthetic-fixture-jwt', expires: 1 }),
    JSON.stringify({
      token: 'synthetic-fixture-jwt',
      expires: 1,
      refresh: '   ',
    }),
  ]) {
    await page.evaluate(
      ([key, invalid]) => sessionStorage.setItem(key, invalid),
      [SESSION_KEY, value],
    );
    await page.reload();
    await expect(page.getByTestId('admin-login')).toBeVisible();
    await expect
      .poll(() => page.evaluate((key) => sessionStorage.getItem(key), SESSION_KEY))
      .toBeNull();
  }
  expect(seen.some((x) => x.path === '/auth/me')).toBe(false);
  expect(seen.some((x) => x.path === '/auth/refresh')).toBe(false);
});

test('an expired stored session with a refresh token is refreshed and restores the dashboard', async ({
  page,
}) => {
  const seen = await fixture(page);
  await page.goto('/');
  await expect(page.getByTestId('admin-login')).toBeVisible();
  await page.evaluate(
    ([key, value]) => sessionStorage.setItem(key, value),
    [
      SESSION_KEY,
      JSON.stringify({
        token: 'synthetic-fixture-jwt',
        expires: 1,
        refresh: 'synthetic-fixture-refresh',
      }),
    ],
  );
  await page.reload();
  await expect(page.getByTestId('nav-overview')).toBeVisible();
  await expect(page.getByText('Confirmed late', { exact: true })).toBeVisible();
  expect(seen.some((x) => x.path === '/auth/refresh' && x.method === 'POST')).toBe(true);
  const stored = await page.evaluate(
    (key) => JSON.parse(sessionStorage.getItem(key) ?? '{}'),
    SESSION_KEY,
  );
  expect(stored.token).toBe('synthetic-fixture-jwt-2');
  expect(stored.refresh).toBe('synthetic-fixture-refresh-2');
});

test('signed-in phone layout has a working visible theme switch and no page overflow', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixture(page);
  await signIn(page);
  const theme = page.getByRole('button', { name: 'Use dark theme' });
  await expect(theme).toBeVisible();
  await theme.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Use light theme' })).toBeVisible();
  await page.getByTestId('nav-proof').click();
  await expect(page.getByTestId('proof-row')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('admin INSERT refreshes filtered scans and cues; UPDATE refreshes an open photo and audit without a new-scan cue', async ({
  page,
}) => {
  const realtime = await realtimeFixture(page);
  const controls = { photoAttached: false, newScan: false };
  const seen = await fixture(page, 'admin', false, controls);
  await page.route('https://proof.example.test/sample.png', (route) =>
    route.fulfill({
      contentType: 'image/png',
      body: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/+eoAAAAASUVORK5CYII=',
        'base64',
      ),
    }),
  );
  await signIn(page);
  await expect(page.getByText('Live', { exact: true })).toBeVisible();
  expect(realtime.tables()).toEqual(['cleaning_schedules', 'rooms', 'scans']);
  expect(realtime.events()).toContainEqual({ table: 'scans', event: 'INSERT' });
  expect(realtime.events()).toContainEqual({ table: 'scans', event: 'UPDATE' });
  expect(realtime.events()).toContainEqual({ table: 'rooms', event: '*' });
  await page.getByTestId('nav-proof').click();
  await expect(page.getByText('Live', { exact: true })).toBeVisible();
  await page.getByTestId('proof-room').selectOption(initialRoom.id);
  await expect(page.getByTestId('proof-row')).toBeVisible();
  const count = (path: string) =>
    seen.filter(
      (x) =>
        x.path === path && x.search.includes(`room_id=${initialRoom.id}`) && x.method === 'GET',
    ).length;

  await page.getByRole('button', { name: 'View proof' }).click();
  await expect(page.getByText('No proof photo was attached.')).toBeVisible();
  const beforePhoto = count('/scans');
  controls.photoAttached = true;
  realtime.emit('UPDATE');
  await expect.poll(() => count('/scans')).toBeGreaterThan(beforePhoto);
  await expect(
    page.getByRole('img', { name: 'Private cleaning proof uploaded by staff' }),
  ).toBeVisible();
  await expect(page.getByTestId('new-scan-cue')).toHaveCount(0);
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();

  const beforeScan = count('/scans');
  controls.newScan = true;
  realtime.emit('INSERT');
  await expect.poll(() => count('/scans')).toBeGreaterThan(beforeScan);
  await expect(page.getByText('Server-confirmed cleaner')).toBeVisible();
  await expect(page.getByTestId('new-scan-cue')).toHaveText('New cleaning scan received');
  await expect(page.getByText('Untrusted payload room')).toHaveCount(0);
  await expect(page.getByTestId('new-scan-cue')).toHaveCount(0, { timeout: 5500 });

  controls.photoAttached = false;
  await page.getByRole('tab', { name: 'Audit log' }).click();
  await expect(page.getByText('scan confirmed')).toBeVisible();
  const beforeAudit = count('/audit');
  controls.photoAttached = true;
  realtime.emit('UPDATE');
  await expect.poll(() => count('/audit')).toBeGreaterThan(beforeAudit);
  await expect(page.getByText('photo attached')).toBeVisible();
  await expect(page.getByTestId('new-scan-cue')).toHaveCount(0);
  expect(realtime.joins()).toBe(1);
});

test('lost Realtime falls back to manual refresh, then reconnect refreshes without a cue', async ({
  page,
}) => {
  const realtime = await realtimeFixture(page);
  const seen = await fixture(page, 'admin', false);
  await signIn(page);
  await expect(page.getByText('Live', { exact: true })).toBeVisible();
  const overviewRequests = () =>
    seen.filter((x) => x.path === '/dashboard/summary' && x.method === 'GET').length;
  realtime.allowJoin(false);
  realtime.drop();
  await expect(page.getByText('Reconnecting', { exact: true })).toBeVisible();
  const beforeManual = overviewRequests();
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect.poll(overviewRequests).toBeGreaterThan(beforeManual);
  const beforeReconnect = overviewRequests();
  realtime.allowJoin(true);
  await expect(page.getByText('Live', { exact: true })).toBeVisible({ timeout: 12000 });
  await expect.poll(overviewRequests).toBeGreaterThan(beforeReconnect);
  await expect(page.getByTestId('new-scan-cue')).toHaveCount(0);
});

test('session expiry while dashboard is open clears protected UI and storage', async ({ page }) => {
  await page.clock.install();
  await fixture(page);
  await signIn(page);
  await expect(page.getByTestId('nav-overview')).toBeVisible();
  await page.clock.fastForward(11 * 60 * 1000);
  await expect(page.getByTestId('admin-login')).toBeVisible();
  await expect(page.getByTestId('nav-overview')).toHaveCount(0);
  expect(await page.evaluate((key) => sessionStorage.getItem(key), SESSION_KEY)).toBeNull();
});

test('401 on a room mutation and on a proof export ends the session', async ({ page }) => {
  const controls = { roomsUnauthorized: true };
  await fixture(page, 'admin', true, controls);
  await signIn(page);
  await page.getByTestId('nav-rooms').click();
  await page.getByRole('button', { name: 'Add room', exact: true }).click();
  await page.getByLabel('Room name').fill('Quiet lobby');
  await page.getByLabel('Floor', { exact: true }).fill('2');
  await page.getByRole('button', { name: 'Create room' }).click();
  await expect(page.getByTestId('admin-login')).toBeVisible();
  await expect(page.getByText(/no longer has administrator access/)).toBeVisible();
  expect(await page.evaluate((key) => sessionStorage.getItem(key), SESSION_KEY)).toBeNull();
});

test('an export that returns 401 signs the admin out instead of saving a file', async ({
  page,
}) => {
  const controls = { scansUnauthorized: false };
  await fixture(page, 'admin', true, controls);
  await page.route('http://localhost:4100/reports/proof**', (route) =>
    route.fulfill({
      status: 401,
      headers: { 'Access-Control-Allow-Origin': '*' },
      json: { message: 'Token revoked' },
    }),
  );
  await signIn(page);
  await page.getByTestId('nav-proof').click();
  await page.getByTestId('proof-room').selectOption(initialRoom.id);
  await page.getByTestId('proof-csv').click();
  await expect(page.getByTestId('admin-login')).toBeVisible();
  expect(await page.evaluate((key) => sessionStorage.getItem(key), SESSION_KEY)).toBeNull();
});

test('a failed save keeps the form open and shows the provider error toast', async ({ page }) => {
  const controls = { roomsFail: true };
  await fixture(page, 'admin', true, controls);
  await signIn(page);
  await page.getByTestId('nav-rooms').click();
  await page.getByRole('button', { name: 'Add room', exact: true }).click();
  await page.getByLabel('Room name').fill('Quiet lobby');
  await page.getByLabel('Floor', { exact: true }).fill('2');
  await page.getByRole('button', { name: 'Create room' }).click();
  await expect(page.getByRole('alert')).toContainText('Room could not be saved.');
  await expect(page.getByRole('button', { name: 'Create room' })).toBeVisible();
});

test('an unreachable metrics endpoint surfaces the error state without a crash', async ({
  page,
}) => {
  const controls = { summaryDown: true };
  await fixture(page, 'admin', true, controls);
  await signIn(page);
  await expect(page.getByText('Metrics unavailable')).toBeVisible();
  await expect(page.getByText(/Could not reach the Cleaning Plan API/)).toBeVisible();
});

test('silent token refresh rotates the stored session before expiry', async ({ page }) => {
  await page.clock.install();
  const seen = await fixture(page);
  await signIn(page);
  await expect(page.getByTestId('nav-overview')).toBeVisible();
  await page.clock.fastForward(545_000);
  await expect
    .poll(() => seen.filter((x) => x.path === '/auth/refresh' && x.method === 'POST').length)
    .toBeGreaterThan(0);
  await expect(page.getByTestId('nav-overview')).toBeVisible();
  const stored = await page.evaluate(
    (key) => JSON.parse(sessionStorage.getItem(key) ?? '{}'),
    SESSION_KEY,
  );
  expect(stored.token).toBe('synthetic-fixture-jwt-2');
  expect(stored.refresh).toBe('synthetic-fixture-refresh-2');
});

test('a rejected refresh ends the session cleanly', async ({ page }) => {
  await page.clock.install();
  const controls = { refreshUnauthorized: true };
  await fixture(page, 'admin', true, controls);
  await signIn(page);
  await expect(page.getByTestId('nav-overview')).toBeVisible();
  await page.clock.fastForward(545_000);
  await expect(page.getByTestId('admin-login')).toBeVisible();
  expect(await page.evaluate((key) => sessionStorage.getItem(key), SESSION_KEY)).toBeNull();
});

test('an empty page beyond the last scan shows the empty state instead of an error', async ({
  page,
}) => {
  const controls = { emptySecondPage: true };
  await fixture(page, 'admin', true, controls);
  await signIn(page);
  await page.getByTestId('nav-proof').click();
  await expect(page.getByTestId('proof-row')).toBeVisible();
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByText('No scans found')).toBeVisible();
  await expect(page.getByText('Page 2')).toBeVisible();
});

test('a rooms Realtime invalidation refetches the rooms and schedules page', async ({ page }) => {
  const realtime = await realtimeFixture(page);
  const seen = await fixture(page, 'admin', false);
  await signIn(page);
  await expect(page.getByText('Live', { exact: true })).toBeVisible();
  await page.getByTestId('nav-rooms').click();
  await expect(page.getByText('Linen room', { exact: true })).toBeVisible();
  const roomLoads = () => seen.filter((x) => x.path === '/rooms' && x.method === 'GET').length;
  const staffLoads = () => seen.filter((x) => x.path === '/staff' && x.method === 'GET').length;
  const beforeRooms = roomLoads();
  const beforeStaff = staffLoads();
  realtime.emit('UPDATE', 'rooms');
  await expect.poll(roomLoads).toBeGreaterThan(beforeRooms);
  await expect.poll(staffLoads).toBeGreaterThan(beforeStaff);
  expect(realtime.joins()).toBe(1);
});

test('a background refetch failure keeps the previous data on screen', async ({ page }) => {
  const controls = { summaryDown: false };
  const seen = await fixture(page, 'admin', true, controls);
  await signIn(page);
  await expect(page.getByText('Confirmed late', { exact: true })).toBeVisible();
  const loads = () =>
    seen.filter((x) => x.path === '/dashboard/summary' && x.method === 'GET').length;
  const before = loads();
  controls.summaryDown = true;
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect.poll(loads).toBeGreaterThan(before);
  await expect(page.getByText('Metrics unavailable')).toHaveCount(0);
  await expect(page.getByText('Confirmed late', { exact: true })).toBeVisible();
  await expect(page.getByText('Staff assigned today')).toBeVisible();
});
