import { expect, test } from '@playwright/test';
import type { Page, WebSocketRoute } from '@playwright/test';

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
  await page.routeWebSocket(
    /localhost:4189\/realtime\/v1\/websocket/,
    (socket) => {
      socket.onMessage((raw) => {
        const [joinRef, ref, topic, event, payload] = JSON.parse(
          raw.toString(),
        );
        if (event === 'phx_join') {
          active = socket;
          channel = topic;
          joins++;
          const filters = payload.config.postgres_changes;
          socket.send(
            JSON.stringify([
              joinRef,
              ref,
              topic,
              'phx_reply',
              {
                status: 'ok',
                response: {
                  postgres_changes: filters.map((filter: object) => ({
                    ...filter,
                    id: 17,
                  })),
                },
              },
            ]),
          );
        }
        if (event === 'heartbeat') {
          socket.send(
            JSON.stringify([
              joinRef,
              ref,
              topic,
              'phx_reply',
              { status: 'ok', response: {} },
            ]),
          );
        }
      });
    },
  );
  return {
    joins: () => joins,
    emit() {
      if (!active) throw new Error('Realtime fixture has not joined.');
      active.send(
        JSON.stringify([
          null,
          null,
          channel,
          'postgres_changes',
          {
            ids: [17],
            data: {
              schema: 'public',
              table: 'scans',
              type: 'INSERT',
              commit_timestamp: '2026-12-17T08:12:00Z',
              columns: [],
              record: {},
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
  controls: { scansUnauthorized?: boolean } = {},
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
    const respond = (data: unknown, status = 200) =>
      route.fulfill({ status, headers, json: data });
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
        expires_at: Math.floor(Date.now() / 1000) + 600,
        user: me,
      });
    if (req.headers()['authorization'] !== 'Bearer synthetic-fixture-jwt')
      return respond({ message: 'Login required.' }, 401);
    if (path === '/auth/me') return respond(me);
    if (path === '/dashboard/summary')
      return respond({
        cleanings_today: 8,
        overdue_today: 1,
        missed_rooms: 1,
        staff_on_duty: 3,
      });
    if (path === '/rooms' && method === 'GET') return respond({ items: rooms });
    if (path === '/rooms' && method === 'POST') {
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
      if (body?.regenerate_qr === true)
        room.qr_token = 'new-room-replaced-qr-synthetic';
      Object.assign(
        room,
        Object.fromEntries(
          Object.entries(body ?? {}).filter(([key]) => key !== 'regenerate_qr'),
        ),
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
        : respond({ items: [initialScan], total: 1, page: 1, limit: 15 });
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
      const format = url.searchParams.get('format')!;
      return route.fulfill({
        status: 200,
        headers,
        contentType: format === 'pdf' ? 'application/pdf' : 'text/csv',
        body:
          format === 'pdf'
            ? '%PDF-1.4 fixture'
            : 'room,scan\nLinen room,c0000000',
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
            action: 'scan_confirmed',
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
    return respond({ message: 'Unmocked endpoint: ' + path }, 404);
  });
  return seen;
}
async function signIn(page: Page) {
  await page.goto('/');
  await page.getByTestId('admin-email').fill('fixture@example.com');
  await page.getByTestId('admin-password').fill('fixture password');
  await page.getByTestId('admin-login').click();
}
test('staff account is refused even when the API returns a token', async ({
  page,
}) => {
  await fixture(page, 'staff');
  await signIn(page);
  await expect(page.getByRole('alert')).toContainText(
    'This console is for administrators.',
  );
  await expect(page.getByTestId('nav-overview')).toHaveCount(0);
});
test('overview shows metrics, then creates a room, downloads QR, creates a weekly schedule and regenerates the QR', async ({
  page,
}) => {
  const seen = await fixture(page);
  await signIn(page);
  await expect(
    page.getByRole('heading', { name: 'Cleaning overview' }),
  ).toBeVisible();
  await expect(page.getByText('Cleanings today')).toBeVisible();
  await expect(page.getByText('Staff assigned today')).toBeVisible();
  await page.getByTestId('nav-rooms').click();
  await page.getByRole('button', { name: 'Add room', exact: true }).click();
  await page.getByLabel('Room name').fill('Quiet lobby');
  await page.getByLabel('Floor', { exact: true }).fill('2');
  await page.getByRole('button', { name: 'Create room' }).click();
  await expect(page.getByText('Quiet lobby', { exact: true })).toBeVisible();
  await page
    .getByRole('button', { name: 'Add schedule for Quiet lobby' })
    .click();
  await page.getByLabel('Assigned staff').selectOption(staff.id);
  await page.getByLabel('Frequency').selectOption('weekly');
  await page.getByLabel('Day of week').selectOption('4');
  await page.getByRole('button', { name: 'Create schedule' }).click();
  await expect(
    page.getByText('08:00 – 10:00 · Weekly · Thursday · Samira Hassan'),
  ).toBeVisible();
  expect(
    seen.find((x) => x.path.endsWith('/schedules') && x.method === 'POST')?.body
      ?.weekday,
  ).toBe(4);
  await page.getByRole('button', { name: 'QR code for Quiet lobby' }).click();
  const image = page.getByRole('img', { name: 'Scannable QR for Quiet lobby' });
  await expect(image).toBeVisible();
  const first = await image.getAttribute('src');
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PNG' }).click();
  expect((await dl).suggestedFilename()).toBe('quiet-lobby-qr.png');
  await page.getByRole('button', { name: 'Regenerate QR' }).click();
  await expect(
    page.getByText(/current QR will stop accepting new scans/),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Generate replacement' }).click();
  await expect(image).not.toHaveAttribute('src', first!);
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
    await page.getByTestId('proof-' + format).click();
    expect((await pending).suggestedFilename()).toMatch(
      new RegExp('\\.' + format + '$'),
    );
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
  await expect(
    page.getByText('4 entries checked.', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Audit log' }).click();
  await expect(page.getByText('scan confirmed')).toBeVisible();
  await page.getByRole('button', { name: 'Overdue / missed' }).click();
  await expect(page.getByText('Missed', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 768, height: 900 });
  const layout = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    view: innerWidth,
  }));
  expect(layout.width).toBeLessThanOrEqual(layout.view);
});

test('reload verifies a tab-scoped session and an unauthorized API clears it', async ({
  page,
}) => {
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
    expires: expect.any(Number),
  });
  expect(
    await page.evaluate((key) => localStorage.getItem(key), SESSION_KEY),
  ).toBeNull();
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
  expect(
    seen.filter((x) => x.path === '/auth/login' && x.method === 'POST'),
  ).toHaveLength(1);
  expect(
    seen.filter((x) => x.path === '/auth/me' && x.method === 'GET'),
  ).toHaveLength(2);

  await expect(page.getByText('Confirmed late', { exact: true })).toBeVisible();
  controls.scansUnauthorized = true;
  await page.getByTestId('nav-proof').click();
  await expect(page.getByTestId('admin-login')).toBeVisible();
  expect(
    await page.evaluate((key) => sessionStorage.getItem(key), SESSION_KEY),
  ).toBeNull();
});

test('invalid and expired stored sessions do not reveal protected pages', async ({
  page,
}) => {
  const seen = await fixture(page);
  await page.goto('/');
  for (const value of [
    '{unparseable',
    JSON.stringify({ token: 'synthetic-fixture-jwt', expires: 'tomorrow' }),
    JSON.stringify({ token: 'synthetic-fixture-jwt', expires: 1 }),
  ]) {
    await page.evaluate(
      ([key, invalid]) => sessionStorage.setItem(key, invalid),
      [SESSION_KEY, value],
    );
    await page.reload();
    await expect(page.getByTestId('admin-login')).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate((key) => sessionStorage.getItem(key), SESSION_KEY),
      )
      .toBeNull();
  }
  expect(seen.some((x) => x.path === '/auth/me')).toBe(false);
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
  await expect(
    page.getByRole('button', { name: 'Use light theme' }),
  ).toBeVisible();
  await page.getByTestId('nav-proof').click();
  await expect(page.getByTestId('proof-row')).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});

test('proof and overview use one realtime connection and refresh filtered evidence', async ({
  page,
}) => {
  const realtime = await realtimeFixture(page);
  const seen = await fixture(page, 'admin', false);
  await signIn(page);
  await expect(page.getByText('Live', { exact: true })).toBeVisible();
  await page.getByTestId('nav-proof').click();
  await expect(page.getByText('Live', { exact: true })).toBeVisible();
  await page.getByTestId('proof-room').selectOption(initialRoom.id);
  await expect(page.getByTestId('proof-row')).toBeVisible();
  const requestCount = () =>
    seen.filter(
      (x) =>
        x.path === '/scans' &&
        x.search.includes('room_id=' + initialRoom.id) &&
        x.method === 'GET',
    ).length;
  await expect.poll(requestCount).toBeGreaterThan(0);
  const before = requestCount();
  realtime.emit();
  await expect.poll(requestCount).toBeGreaterThan(before);
  expect(realtime.joins()).toBe(1);
});

test('session expiry while dashboard is open clears protected UI and storage', async ({
  page,
}) => {
  await page.clock.install();
  await fixture(page);
  await signIn(page);
  await expect(page.getByTestId('nav-overview')).toBeVisible();
  await page.clock.fastForward(11 * 60 * 1000);
  await expect(page.getByTestId('admin-login')).toBeVisible();
  await expect(page.getByTestId('nav-overview')).toHaveCount(0);
  expect(
    await page.evaluate((key) => sessionStorage.getItem(key), SESSION_KEY),
  ).toBeNull();
});
