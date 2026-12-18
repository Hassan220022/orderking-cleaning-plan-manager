import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const base = (process.env.CLEAN_API_URL || 'http://127.0.0.1:4100').replace(/\/$/, '');
const required = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} without committing it.`);
  return value;
};
const send = async (path, options = {}) => {
  const response = await fetch(base + path, {
    method: options.method ?? (options.body ? 'POST' : 'GET'),
    headers: {
      ...(options.body && { 'content-type': 'application/json' }),
      ...(options.token && { authorization: `Bearer ${options.token}` }),
    },
    body: options.body && JSON.stringify(options.body),
    signal: AbortSignal.timeout(20000),
  });
  return response;
};
const json = async (path, options = {}) => {
  const res = await send(path, options);
  assert.ok(
    res.ok,
    `${path}: HTTP ${res.status} ${(res.ok ? '' : await res.text()).slice(0, 350)}`,
  );
  return res.json();
};
const login = async (prefix) => {
  const payload = await json('/auth/login', {
    body: { email: required(`${prefix}_EMAIL`), password: required(`${prefix}_PASSWORD`) },
  });
  assert.ok(payload.access_token, `${prefix}: access token missing`);
  return payload.access_token;
};
const staff = await login('CLEAN_STAFF');
const admin = await login('CLEAN_ADMIN');
const staffMe = await json('/auth/me', { token: staff });
const adminMe = await json('/auth/me', { token: admin });
assert.equal((staffMe.user ?? staffMe).role, 'staff');
assert.equal((adminMe.user ?? adminMe).role, 'admin');
assert.equal((await send('/rooms', { token: staff })).status, 403);
assert.equal((await send('/audit/verify', { token: staff })).status, 403);
const rooms = await json('/rooms/my', { token: staff });
assert.ok(Array.isArray(rooms.items));
assert.ok(rooms.items.every((room) => !room.qr_token));
const adminRooms = await json('/rooms', { token: admin });
assert.ok(adminRooms.items.length >= 10);
assert.ok(new Set(adminRooms.items.map((room) => room.floor)).size >= 2);
assert.ok(adminRooms.items.every((room) => room.qr_token));
const audit = await json('/audit/verify', { token: admin });
assert.equal(audit.valid, true);
assert.ok(audit.checked > 0);
console.log(
  `Verified staff/admin separation, redacted assigned-room records, ${adminRooms.items.length} rooms, and ${audit.checked} audit events.`,
);

if (process.env.CLEAN_SMOKE_MUTATE !== '1') process.exit(0);
const room = adminRooms.items.find((room) => room.id === required('CLEAN_SMOKE_ROOM_ID'));
assert.ok(
  room,
  'Use a dedicated test room with an active staff assignment and no existing scan for its current window.',
);
const scan = {
  scan_id: randomUUID(),
  qr_token: room.qr_token,
  scanned_at: new Date().toISOString(),
  checklist: { surfaces: true },
};
const [first, retry] = await Promise.all([
  json('/scans/sync', { token: staff, body: { scans: [scan] } }),
  json('/scans/sync', { token: staff, body: { scans: [scan] } }),
]);
for (const result of [first, retry]) {
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].ok, true);
  assert.equal(result.items[0].scan.id, scan.scan_id);
}
const history = await json('/scans/my', { token: staff });
assert.equal(history.items.filter((s) => s.id === scan.scan_id).length, 1);
const after = await json('/audit/verify', { token: admin });
assert.equal(after.valid, true);
console.log(
  'Verified concurrent retries return the same persisted scan and the audit chain remains valid.',
);
const samplePng =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2ZkAAAAASUVORK5CYII=';
const photo = await json(`/scans/${scan.scan_id}/photo`, {
  token: staff,
  body: { base64: samplePng, mime_type: 'image/png' },
});
assert.equal(photo.has_photo, true, 'Staff should receive acknowledgement that proof was saved.');
assert.ok(
  !photo.photo_url && !photo.photo_signed_url,
  'Only admins should receive proof access URLs.',
);
const auditWithPhoto = await json('/audit/verify', { token: admin });
assert.equal(auditWithPhoto.valid, true);
assert.equal(
  auditWithPhoto.checked,
  audit.checked + 2,
  'Expected one scan event and one photo event.',
);
const records = await json(`/scans?room_id=${room.id}`, { token: admin });
const visible = records.items.find((row) => row.id === scan.scan_id);
assert.ok(visible?.photo_signed_url && visible.has_photo);
const dateParts = Object.fromEntries(
  new Intl.DateTimeFormat('en-GB', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'Africa/Cairo',
  })
    .formatToParts(new Date(scan.scanned_at))
    .map(({ type, value }) => [type, value]),
);
const day = `${dateParts.year}-${dateParts.month}-${dateParts.day}`;
const report = `/reports/proof?room_id=${room.id}&from=${day}&to=${day}&format=`;
const csv = await send(`${report}csv`, { token: admin });
assert.equal(csv.status, 200);
assert.ok((await csv.text()).includes(scan.scan_id));
const pdf = await send(`${report}pdf`, { token: admin });
assert.equal(pdf.status, 200);
assert.equal(
  Buffer.from(await pdf.arrayBuffer())
    .subarray(0, 5)
    .toString(),
  '%PDF-',
);
console.log(
  'Verified private photo attachment, signed photo entries, audit continuity, and scoped CSV/PDF exports.',
);
