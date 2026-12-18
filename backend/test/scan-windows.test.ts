import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const base = `
create role anon;
create role authenticated;
create schema auth;
create schema storage;
create table auth.users(
  instance_id uuid,
  id uuid primary key,
  aud text,
  role text,
  email text,
  encrypted_password text,
  email_confirmed_at timestamptz,
  confirmation_token text,
  recovery_token text,
  email_change_token_new text,
  email_change text,
  raw_app_meta_data jsonb,
  raw_user_meta_data jsonb,
  created_at timestamptz,
  updated_at timestamptz
);
create table auth.identities(
  id uuid default gen_random_uuid() primary key,
  provider_id text,
  user_id uuid,
  identity_data jsonb,
  provider text,
  last_sign_in_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz,
  unique(provider_id, provider)
);
create function auth.jwt() returns jsonb language sql stable
  as $$select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb$$;
create function auth.uid() returns uuid language sql stable
  as $$select (auth.jwt()->>'sub')::uuid$$;
create table storage.buckets(
  id text primary key,
  name text,
  public boolean,
  file_size_limit bigint,
  allowed_mime_types text[]
);
create table storage.objects(name text, bucket_id text, primary key(bucket_id, name));
alter table storage.objects enable row level security;
grant select, insert, update, delete on storage.objects to authenticated;
grant usage on schema auth, storage to authenticated, anon;
create function storage.foldername(text) returns text[] language sql immutable
  as $$select (string_to_array($1, '/'))[1:array_length(string_to_array($1, '/'), 1)-1]$$;
create function storage.filename(text) returns text language sql immutable
  as $$select reverse(split_part(reverse($1), '/', 1))$$;
create publication supabase_realtime;
`;

const staff = 'c1ea0000-0000-4000-8000-000000000001';
const admin = 'c1ea0000-0000-4000-8000-000000000002';
const other = 'c1ea0000-0000-4000-8000-000000000003';
const room = 'c1ea1000-0000-4000-8000-000000000001';
const closedRoom = 'c1ea1000-0000-4000-8000-000000000002';
const overnightRoom = 'c1ea1000-0000-4000-8000-000000000003';
const first = 'c1ea2000-0000-4000-8000-000000000001';
const next = 'c1ea2000-0000-4000-8000-000000000002';
const overnight = 'c1ea2000-0000-4000-8000-000000000003';
const priorId = 'c1ea3000-0000-4000-8000-000000000001';
const lateId = 'c1ea3000-0000-4000-8000-000000000002';
const activeId = 'c1ea3000-0000-4000-8000-000000000003';
const conflictId = 'c1ea3000-0000-4000-8000-000000000004';
const overnightId = 'c1ea3000-0000-4000-8000-000000000005';
const newerLateId = 'c1ea3000-0000-4000-8000-000000000006';
const midnightId = 'c1ea3000-0000-4000-8000-000000000007';

test('forward migration: matching, Cairo midnight, readonly QR preview, stable evidence and permissions', async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  const sql = async (file: string) =>
    db.exec(await readFile(new URL(`../supabase/${file}`, import.meta.url), 'utf8'));
  const claims = async (sub: string, role: string) => {
    await db.exec('RESET ROLE; SET ROLE authenticated');
    await db.query('select set_config($1,$2,false)', [
      'request.jwt.claims',
      JSON.stringify({ sub, app_metadata: { role } }),
    ]);
  };
  const fixtureDay = (offset: number) =>
    db
      .query<{ day: string }>(
        "select ((now() at time zone 'Africa/Cairo')::date-$1::int)::text as day",
        [offset],
      )
      .then((r) => r.rows[0]?.day);
  const at = (local: string) => `(($${local}::timestamp) at time zone 'Africa/Cairo')`;
  const preview = (when: string, token = 'room-qr') =>
    db
      .query<{ result: Record<string, unknown> }>(
        `select public.resolve_cleaning_qr($1,${at('2')}) as result`,
        [token, when],
      )
      .then((r) => r.rows[0]?.result);
  const confirm = (id: string, when: string, token = 'room-qr') =>
    db
      .query<{ id: string; schedule_id: string; occurrence_date: string; is_late: boolean }>(
        'select c.id,c.schedule_id,c.occurrence_date::text,c.is_late from public.confirm_cleaning_scan($1,$2,' +
          at('3') +
          ') c',
        [id, token, when],
      )
      .then((r) => {
        const row = r.rows[0];
        if (!row) throw new Error('Expected a row from confirm_cleaning_scan');
        return row;
      });
  try {
    await db.exec(base);
    await sql('migrations/20261217220424_cleaning_plan.sql');
    for (const id of [staff, admin, other])
      await db.query('insert into auth.users(id) values ($1)', [id]);
    await db.query("update public.profiles set role='admin' where id=$1", [admin]);
    await db.query(
      'insert into public.rooms(id,name,floor,qr_token,is_active) values' +
        "($1,'Room One','3','room-qr',true)," +
        "($2,'Closed','3','closed-qr',false)," +
        "($3,'Overnight','3','overnight-qr',true)",
      [room, closedRoom, overnightRoom],
    );
    const day = await fixtureDay(2),
      previous = await fixtureDay(3),
      nextDay = await fixtureDay(1);
    await db.query(
      `insert into public.cleaning_schedules(id,room_id,assigned_to,frequency,window_start,window_end,starts_on) values
      ($1,$2,$3,'daily','07:00','08:00',$4),($5,$2,$3,'daily','09:00','10:00',$4),($6,$7,$3,'daily','22:00','02:00',$4)`,
      [first, room, staff, previous, next, overnight, overnightRoom],
    );
    // A previously stored scan and its immutable audit hash survive migration unchanged.
    await db.query("select set_config('request.jwt.claims',$1,false)", [
      JSON.stringify({ sub: staff, app_metadata: { role: 'staff' } }),
    ]);
    await db.query(`select public.confirm_cleaning_scan($1,$2,${at('3')})`, [
      priorId,
      'room-qr',
      `${previous} 07:30`,
    ]);
    const old = await db.query<{ hash: string }>(
      'select hash from public.audit_log where scan_id=$1',
      [priorId],
    );
    await sql('migrations/20261218012214_cleaning_scan_windows.sql');
    const preserved = await db.query<{ hash: string; is_late: boolean }>(
      'select a.hash,s.is_late from public.audit_log a join public.scans s on s.id=a.scan_id where s.id=$1',
      [priorId],
    );
    assert.deepEqual(preserved.rows, [{ hash: old.rows[0]?.hash, is_late: false }]);

    await db.exec('RESET ROLE; SET ROLE anon');
    await assert.rejects(() => preview(`${day} 07:30`), /permission denied/);
    await claims(admin, 'admin');
    await assert.rejects(() => preview(`${day} 07:30`), /Cleaning staff role required/);
    await claims(other, 'staff');
    await assert.rejects(() => preview(`${day} 07:30`), /No assignment/);
    await claims(staff, 'staff');
    await assert.rejects(() => preview(`${day} 06:59:59.999999`), /No assignment/);
    await assert.rejects(() => preview(`${day} 07:30`, 'closed-qr'), /Invalid or inactive room QR/);
    const weekOld = await fixtureDay(8);
    await assert.rejects(
      () => preview(`${weekOld} 07:30`),
      /outside the 7-day offline sync window/,
    );
    await assert.rejects(
      () => db.query("select public.resolve_cleaning_qr('room-qr',now()+interval '3 minutes')"),
      /outside the 7-day offline sync window/,
    );
    await assert.rejects(
      () =>
        db.query("select * from cleaning_private.match_cleaning_scan($1,'room-qr',now())", [other]),
      /permission denied/,
    );
    for (const when of [
      `${day} 07:00`,
      `${day} 08:00`,
      `${day} 09:00`,
      `${nextDay} 23:59:59.999999`,
    ]) {
      assert.deepEqual(await preview(when), { room_id: room, room_name: 'Room One', floor: '3' });
    }
    assert.equal(
      (await db.query('select id from public.scans')).rows.length,
      1,
      'preview must not create scans',
    );
    await assert.rejects(() => confirm(midnightId, `${nextDay} 00:00`), /No assignment/);
    await assert.rejects(
      () => confirm(midnightId, `${day} 02:00`, 'overnight-qr'),
      /No assignment/,
    );
    const overnightProof = await confirm(overnightId, `${day} 01:59:59.999999`, 'overnight-qr');
    assert.equal(overnightProof.schedule_id, overnight);
    assert.equal(overnightProof.occurrence_date, previous);
    assert.equal(overnightProof.is_late, false);

    const active = await confirm(activeId, `${day} 09:15`);
    assert.equal(active.schedule_id, next, 'active occurrence preferred to earlier overdue');
    assert.equal(active.is_late, false);
    const late = await confirm(lateId, `${day} 08:00`);
    assert.equal(late.schedule_id, first);
    assert.equal(late.is_late, true, 'exact end is late');
    assert.deepEqual(await confirm(lateId, `${day} 08:01`, 'stale-token'), late);
    const proofPath = `${staff}/${lateId}/proof.png`;
    await db.query("insert into storage.objects(bucket_id,name) values('cleaning-proofs',$1)", [
      proofPath,
    ]);
    const photo = await db.query<{ is_late: boolean; photo_url: string }>(
      'select a.is_late,a.photo_url from public.attach_cleaning_photo($1,$2) a',
      [lateId, proofPath],
    );
    assert.deepEqual(photo.rows, [{ is_late: true, photo_url: proofPath }]);
    assert.deepEqual(await confirm(lateId, `${day} 08:01`, 'stale-token'), late);
    await assert.rejects(() => confirm(conflictId, `${day} 10:00`), /already confirmed/);
    const finalMoment = await confirm(newerLateId, `${nextDay} 23:59:59.999999`);
    assert.equal(finalMoment.schedule_id, next, 'most recent ended on actual occurrence date');
    assert.equal(finalMoment.occurrence_date, nextDay);
    assert.equal(finalMoment.is_late, true);

    await claims(admin, 'admin');
    const report = await db.query<{
      result: Array<{ scan_id: string; status: string; is_late: boolean }>;
    }>('select public.cleaning_occurrences($1,$1) as result', [day]);
    assert.deepEqual(
      report.rows[0]?.result.filter((x) => x.scan_id === lateId).map((x) => [x.status, x.is_late]),
      [['done', true]],
    );
    assert.deepEqual(
      report.rows[0]?.result
        .filter((x) => x.scan_id === activeId)
        .map((x) => [x.status, x.is_late]),
      [['done', false]],
    );
    assert.equal(report.rows[0]?.result.find((x) => !x.scan_id)?.is_late, false);
    const events = await db.query<{ payload: { is_late: boolean } }>(
      "select payload from public.audit_log where scan_id=$1 and action='scan_confirmed'",
      [lateId],
    );
    assert.deepEqual(
      events.rows.map((x) => x.payload.is_late),
      [true],
      'only one audit event, with persisted late flag after replay',
    );
    const chain = await db.query<{ result: { valid: boolean; checked: number } }>(
      'select public.verify_cleaning_audit() as result',
    );
    assert.equal(chain.rows[0]?.result.valid, true);
    assert.equal(chain.rows[0]?.result.checked, 6);
  } finally {
    await db.close();
  }
});
