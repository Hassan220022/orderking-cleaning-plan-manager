import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import bcrypt from 'bcryptjs';

const uid = 'c1ea0000-0000-4000-8000-000000000001';
const adminId = 'c1ea0000-0000-4000-8000-000000000002';
const peerId = 'c1ea0000-0000-4000-8000-000000000003';
const roomId = 'c1ea1000-0000-4000-8000-000000000001';
const scanId = 'a992b469-6fa9-4027-8ac2-01a7d691c9d8';
const anotherId = '74c47b9f-c407-451b-95e0-6983dcce0f73';
const wrongRoleId = '3721da8c-2707-4bb9-b10c-177ffea2ae20';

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

test(
  'Supabase migration: isolated QR secrets, one cleaning per occurrence, ' +
    'one event per retry, private evidence, and verifiable audit',
  async () => {
    const db = new PGlite({ extensions: { pgcrypto } });
    const claims = async (sub: string, role: string) => {
      await db.exec('RESET ROLE; SET ROLE authenticated');
      await db.query('select set_config($1,$2,false)', [
        'request.jwt.claims',
        JSON.stringify({ sub, app_metadata: { role } }),
      ]);
    };
    try {
      await db.exec(base);
      await db.exec(
        await readFile(
          new URL('../supabase/migrations/20261217220424_cleaning_plan.sql', import.meta.url),
          'utf8',
        ),
      );
      const pass = await bcrypt.hash('local-fixture-35c17a', 4);
      const seed = (
        await readFile(new URL('../supabase/seed.template.sql', import.meta.url), 'utf8')
      )
        .replace('__STAFF_PASSWORD_HASH__', () => pass)
        .replace('__ADMIN_PASSWORD_HASH__', () => pass);
      await db.exec(seed);
      const seeded = await db.query<{ n: number }>('select count(*)::int as n from public.scans');
      assert.equal(seeded.rows[0]?.n, 69);
      await db.query(
        "insert into auth.users(id,raw_user_meta_data) values($1,jsonb_build_object('name','Other cleaner','role','admin'))",
        [peerId],
      );
      const { rows: tokens } = await db.query<{ qr_token: string }>(
        'select qr_token from public.rooms where id=$1',
        [roomId],
      );
      const token = tokens[0]?.qr_token;
      assert.ok(token);
      await claims(uid, 'staff');
      const { rows: secret } = await db.query('select qr_token from public.rooms');
      assert.equal(secret.length, 0);
      const { rows: assigned } = await db.query<{ items: Array<Record<string, unknown>> }>(
        'select public.cleaning_rooms_my() as items',
      );
      assert.equal(assigned[0]?.items.length, 10);
      assert.equal(
        assigned[0]?.items.some((row) => 'qr_token' in row),
        false,
      );
      await assert.rejects(
        () => db.query('select public.verify_cleaning_audit()'),
        /Admin role required/,
      );
      await assert.rejects(
        () =>
          db.query('select public.confirm_cleaning_scan($1,$2,now())', [
            wrongRoleId,
            'wrong-token',
          ]),
        /Invalid or inactive room QR/,
      );
      const submitted = await db.query<{ id: string }>(
        'select (public.confirm_cleaning_scan($1,$2,now(),\'{"floor":true}\')).id',
        [scanId, token],
      );
      assert.equal(submitted.rows[0]?.id, scanId);
      // Staff retry safely returns the same record even if the room QR was moved afterward.
      const replay = await db.query<{ id: string }>(
        'select (public.confirm_cleaning_scan($1,$2,now())).id',
        [scanId, 'stale-token'],
      );
      assert.equal(replay.rows[0]?.id, scanId);
      await assert.rejects(
        () => db.query('select public.confirm_cleaning_scan($1,$2,now())', [anotherId, token]),
        /already confirmed/,
      );
      await assert.rejects(
        () => db.query('insert into public.audit_log(scan_id) values($1)', [scanId]),
        /permission denied/,
      );
      const proofPath = `${uid}/${scanId}/proof.png`;
      await db.query("insert into storage.objects(bucket_id,name) values('cleaning-proofs',$1)", [
        proofPath,
      ]);
      await db.query('select public.attach_cleaning_photo($1,$2)', [scanId, proofPath]);
      await db.query('select public.attach_cleaning_photo($1,$2)', [scanId, proofPath]);
      const labels = await db.query<{ name: string }>(
        'select name from public.cleaning_scan_room_names(array[$1::uuid])',
        [roomId],
      );
      assert.equal(labels.rows[0]?.name, 'Main Lobby');

      await claims(peerId, 'admin'); // Forged user metadata/claim still lacks a live admin profile.
      assert.equal((await db.query('select qr_token from public.rooms')).rows.length, 0);
      assert.equal(
        (await db.query('select id from public.scans where id=$1', [scanId])).rows.length,
        0,
      );
      assert.equal((await db.query('select name from storage.objects')).rows.length, 0);
      await assert.rejects(
        () => db.query('select public.confirm_cleaning_scan($1,$2,now())', [scanId, token]),
        /Scan ID not available/,
      );
      await assert.rejects(
        () => db.query('select public.confirm_cleaning_scan($1,$2,now())', [anotherId, token]),
        /No assignment/,
      );

      await claims(adminId, 'admin');
      assert.equal((await db.query('select qr_token from public.rooms')).rows.length, 10);
      const audit = await db.query<{ audit: { valid: boolean; checked: number } }>(
        'select public.verify_cleaning_audit() as audit',
      );
      assert.equal(audit.rows[0]?.audit.valid, true);
      assert.equal(audit.rows[0]?.audit.checked, 71); // 69 seeded, one scan, one photo.
      const log = await db.query<{ action: string }>(
        'select action from public.audit_log where scan_id=$1 order by id',
        [scanId],
      );
      assert.deepEqual(
        log.rows.map((x) => x.action),
        ['scan_confirmed', 'photo_attached'],
      );
      const historic = await db.query<{ items: Array<{ status: string; room_name: string }> }>(
        `select public.cleaning_occurrences(
        (now() at time zone 'Africa/Cairo')::date - 1,
        (now() at time zone 'Africa/Cairo')::date - 1
      ) as items`,
      );
      assert.equal(
        historic.rows[0]?.items.find((x) => x.room_name === 'Meeting Room B')?.status,
        'overdue',
      );
      assert.equal((await db.query('select name from storage.objects')).rows.length, 1);

      await db.exec('RESET ROLE');
      await assert.rejects(
        () => db.exec("update public.audit_log set hash=repeat('a',64) where id=1"),
        /append-only/,
      );
      await db.exec('begin; alter table public.audit_log disable trigger audit_append_only;');
      await db.exec("update public.audit_log set hash=repeat('a',64) where id=1");
      await claims(adminId, 'admin');
      const tampered = await db.query<{ audit: { valid: boolean; first_invalid_id: number } }>(
        'select public.verify_cleaning_audit() as audit',
      );
      assert.equal(tampered.rows[0]?.audit.valid, false);
      assert.equal(tampered.rows[0]?.audit.first_invalid_id, 1);
      await db.exec('rollback');
    } finally {
      await db.close();
    }
  },
);

test('cleaning room grants and audit index migration is idempotent', async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  try {
    await db.exec(base);
    for (const file of [
      '20261217220424_cleaning_plan.sql',
      '20261218030000_cleaning_room_grants_and_audit_index.sql',
      '20261218030000_cleaning_room_grants_and_audit_index.sql',
    ]) {
      await db.exec(
        await readFile(new URL(`../supabase/migrations/${file}`, import.meta.url), 'utf8'),
      );
    }
    const indexes = await db.query<{ indexname: string }>(
      "select indexname from pg_indexes where schemaname='public' and tablename='audit_log' and indexname='audit_created_at_id'",
    );
    assert.equal(indexes.rows.length, 1);
    const privileges = await db.query<{
      name_ok: boolean;
      floor_ok: boolean;
      active_ok: boolean;
    }>(
      "select has_column_privilege('authenticated','public.rooms','name','INSERT') as name_ok, " +
        "has_column_privilege('authenticated','public.rooms','floor','INSERT') as floor_ok, " +
        "has_column_privilege('authenticated','public.rooms','is_active','INSERT') as active_ok",
    );
    assert.deepEqual(privileges.rows[0], { name_ok: true, floor_ok: true, active_ok: true });
  } finally {
    await db.close();
  }
});

test('realtime publication migration is idempotent and publishes rooms, schedules and scans', async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  try {
    await db.exec(base);
    for (const file of [
      '20261217220424_cleaning_plan.sql',
      '20261218020000_cleaning_realtime_publication.sql',
      '20261218020000_cleaning_realtime_publication.sql',
    ]) {
      await db.exec(
        await readFile(new URL(`../supabase/migrations/${file}`, import.meta.url), 'utf8'),
      );
    }
    const published = await db.query<{ tablename: string }>(
      "select tablename from pg_publication_tables where pubname = 'supabase_realtime' order by tablename",
    );
    assert.deepEqual(
      published.rows.map((row) => row.tablename),
      ['cleaning_schedules', 'rooms', 'scans'],
    );
  } finally {
    await db.close();
  }
});
