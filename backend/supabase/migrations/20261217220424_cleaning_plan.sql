create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete restrict,
  name text not null check (char_length(name) between 1 and 120),
  role text not null default 'staff' check(role in ('staff','admin')),
  created_at timestamptz not null default now()
);
create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  floor text not null check (char_length(floor) between 1 and 50),
  qr_token text unique not null default encode(extensions.gen_random_bytes(24),'hex'),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique(name,floor)
);
create table public.cleaning_schedules (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id),
  assigned_to uuid not null references public.profiles(id),
  frequency text not null check (frequency in ('daily','weekdays','weekly')),
  weekday smallint check (weekday between 1 and 7),
  window_start time not null,
  window_end time not null,
  is_active boolean not null default true,
  starts_on date not null default ((now() at time zone 'Africa/Cairo')::date),
  created_at timestamptz not null default now(),
  check (window_start <> window_end),
  check ((frequency='weekly' and weekday is not null) or (frequency<>'weekly' and weekday is null))
);
create index schedules_staff_room on public.cleaning_schedules(assigned_to, room_id) where is_active;
create index schedules_room on public.cleaning_schedules(room_id);
create table public.scans (
  id uuid primary key,
  room_id uuid not null references public.rooms(id),
  user_id uuid not null references public.profiles(id),
  schedule_id uuid not null references public.cleaning_schedules(id),
  occurrence_date date not null,
  scanned_at timestamptz not null,
  synced_at timestamptz not null default now(),
  checklist jsonb not null default '{}',
  photo_url text,
  constraint scans_schedule_occurrence_key unique(schedule_id, occurrence_date),
  check (jsonb_typeof(checklist)='object' and octet_length(checklist::text)<=8192)
);
create index scans_room_scanned on public.scans(room_id, scanned_at desc);
create index scans_user_scanned on public.scans(user_id, scanned_at desc);
create index scans_scanned on public.scans(scanned_at desc);
create table public.audit_log (
  id bigint generated always as identity primary key,
  scan_id uuid not null references public.scans(id),
  actor_id uuid not null references public.profiles(id),
  action text not null check(action in ('scan_confirmed','photo_attached')),
  payload jsonb not null default '{}',
  created_at timestamptz not null,
  prev_hash text not null check(length(prev_hash)=64),
  hash text not null check(length(hash)=64)
);
create index audit_scan_id on public.audit_log(scan_id);

alter table public.profiles enable row level security;
alter table public.rooms enable row level security;
alter table public.cleaning_schedules enable row level security;
alter table public.scans enable row level security;
alter table public.audit_log enable row level security;
revoke all on public.profiles, public.rooms, public.cleaning_schedules, public.scans, public.audit_log from public, anon, authenticated;
grant select on public.profiles, public.rooms, public.cleaning_schedules, public.scans, public.audit_log to authenticated;
grant insert (name,floor) on public.rooms to authenticated;
grant update (name,floor,is_active) on public.rooms to authenticated;
grant insert (room_id,assigned_to,frequency,weekday,window_start,window_end,is_active) on public.cleaning_schedules to authenticated;
grant update (assigned_to,frequency,weekday,window_start,window_end,is_active) on public.cleaning_schedules to authenticated;

create function public.is_cleaning_admin() returns boolean
language sql stable security definer set search_path=''
as $$select coalesce((auth.jwt()->'app_metadata'->>'role') = 'admin',false)
and exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin')$$;
revoke all on function public.is_cleaning_admin() from public, anon;
grant execute on function public.is_cleaning_admin() to authenticated;
create policy select_profiles on public.profiles for select to authenticated using (id=(select auth.uid()) or (select public.is_cleaning_admin()));
create policy select_rooms on public.rooms for select to authenticated using ((select public.is_cleaning_admin()));
create policy insert_rooms on public.rooms for insert to authenticated with check ((select public.is_cleaning_admin()));
create policy update_rooms on public.rooms for update to authenticated using ((select public.is_cleaning_admin())) with check ((select public.is_cleaning_admin()));
create policy select_schedules on public.cleaning_schedules for select to authenticated using ((select public.is_cleaning_admin()));
create policy insert_schedules on public.cleaning_schedules for insert to authenticated with check ((select public.is_cleaning_admin()));
create policy update_schedules on public.cleaning_schedules for update to authenticated using ((select public.is_cleaning_admin())) with check ((select public.is_cleaning_admin()));
create policy select_scans on public.scans for select to authenticated using (user_id=(select auth.uid()) or (select public.is_cleaning_admin()));
create policy select_audit on public.audit_log for select to authenticated using ((select public.is_cleaning_admin()));

create function public.prepare_cleaning_profile() returns trigger
language plpgsql security definer set search_path=''
as $$
begin
  insert into public.profiles(id,name,role)
    values(new.id,left(coalesce(nullif(btrim(new.raw_user_meta_data->>'name'),''),'Cleaning staff'),120),'staff');
  return new;
end $$;
revoke all on function public.prepare_cleaning_profile() from public, anon, authenticated;
create trigger create_cleaning_profile after insert on auth.users for each row execute function public.prepare_cleaning_profile();

create function public.enforce_cleaning_schedule_staff() returns trigger
language plpgsql security definer set search_path=''
as $$
begin
  if not exists(select 1 from public.profiles p where p.id=new.assigned_to and p.role='staff') then
    raise exception using errcode='22023', message='Schedules must be assigned to a cleaning staff profile';
  end if;
  return new;
end $$;
revoke all on function public.enforce_cleaning_schedule_staff() from public, anon, authenticated;
create trigger cleaning_schedule_staff before insert or update of assigned_to on public.cleaning_schedules for each row execute function public.enforce_cleaning_schedule_staff();

create function public.rotate_cleaning_qr(p_room uuid) returns public.rooms
language plpgsql security definer set search_path=''
as $$
declare result public.rooms;
begin
  if not public.is_cleaning_admin() then raise exception using errcode='42501',message='Admin role required'; end if;
  update public.rooms set qr_token=encode(extensions.gen_random_bytes(24),'hex') where id=p_room returning * into result;
  if not found then raise exception using errcode='P0002',message='Room not found'; end if;
  return result;
end $$;
revoke all on function public.rotate_cleaning_qr(uuid) from public, anon;
grant execute on function public.rotate_cleaning_qr(uuid) to authenticated;

-- The chain is serialized under one transaction lock. Allocate identity after acquiring
-- the lock so committed IDs and predecessor order agree even under concurrent scans.
create function public.cleaning_hash(p_prev text,p_scan uuid,p_actor uuid,p_action text,p_payload jsonb,p_at timestamptz)
returns text language sql immutable set search_path=''
as $$select encode(extensions.digest(convert_to(jsonb_build_array(
 p_prev,p_scan,p_actor,p_action,p_payload,extract(epoch from p_at)
 )::text,'UTF8'),'sha256'),'hex')$$;
revoke all on function public.cleaning_hash(text,uuid,uuid,text,jsonb,timestamptz) from public, anon, authenticated;
create function public.append_cleaning_audit(p_scan uuid,p_actor uuid,p_action text,p_payload jsonb) returns void
language plpgsql security definer set search_path=''
as $$
declare prev text; at_time timestamptz;
begin
  perform pg_advisory_xact_lock(218381,1);
  select a.hash into prev from public.audit_log a order by a.id desc limit 1;
  prev:=coalesce(prev,repeat('0',64));
  at_time:=clock_timestamp();
  insert into public.audit_log(scan_id,actor_id,action,payload,created_at,prev_hash,hash)
    values(p_scan,p_actor,p_action,p_payload,at_time,prev,public.cleaning_hash(prev,p_scan,p_actor,p_action,p_payload,at_time));
end $$;
revoke all on function public.append_cleaning_audit(uuid,uuid,text,jsonb) from public, anon, authenticated;
create function public.block_cleaning_audit_mutation() returns trigger
language plpgsql set search_path=''
as $$begin raise exception using errcode='42501',message='Audit log is append-only'; end$$;
revoke all on function public.block_cleaning_audit_mutation() from public, anon, authenticated;
create trigger audit_append_only before update or delete or truncate on public.audit_log for each statement execute function public.block_cleaning_audit_mutation();

create function public.audit_cleaning_scan() returns trigger
language plpgsql security definer set search_path=''
as $$
begin
  if TG_OP='INSERT' then
    perform public.append_cleaning_audit(new.id,new.user_id,'scan_confirmed',
      jsonb_build_object('room_id',new.room_id,'schedule_id',new.schedule_id,'occurrence_date',new.occurrence_date,
        'scanned_at',extract(epoch from new.scanned_at),'synced_at',extract(epoch from new.synced_at),'checklist',new.checklist));
  elsif new.photo_url is distinct from old.photo_url then
    perform public.append_cleaning_audit(new.id,coalesce(auth.uid(),new.user_id),'photo_attached',jsonb_build_object('photo_path',new.photo_url));
  end if;
  return new;
end $$;
revoke all on function public.audit_cleaning_scan() from public, anon, authenticated;
create trigger cleaning_scan_evidence after insert or update of photo_url on public.scans for each row execute function public.audit_cleaning_scan();

create function public.confirm_cleaning_scan(p_scan_id uuid,p_qr_token text,p_scanned_at timestamptz,p_checklist jsonb default '{}')
returns public.scans language plpgsql security definer set search_path=''
as $$
declare actor uuid:=auth.uid(); existing public.scans; match_room uuid; match_schedule uuid; local_ts timestamp; matched_date date;
begin
  if actor is null or not exists(select 1 from public.profiles p where p.id=actor and p.role='staff') then
    raise exception using errcode='42501',message='Cleaning staff role required';
  end if;
  if p_scan_id is null then raise exception using errcode='22023',message='A scan ID is required'; end if;
  perform pg_advisory_xact_lock(218382,hashtext(p_scan_id::text));
  select * into existing from public.scans where id=p_scan_id;
  if found then
    if existing.user_id<>actor then raise exception using errcode='42501',message='Scan ID not available'; end if;
    return existing;
  end if;
  if p_scanned_at is null or p_scanned_at > now()+interval '2 minutes' or p_scanned_at < now()-interval '7 days' then
    raise exception using errcode='22023',message='Scan timestamp outside the 7-day offline sync window';
  end if;
  if p_checklist is null or jsonb_typeof(p_checklist)<>'object' or octet_length(p_checklist::text)>8192 then
    raise exception using errcode='22023',message='An invalid checklist was supplied';
  end if;
  select r.id into match_room from public.rooms r where r.qr_token=p_qr_token and r.is_active;
  if match_room is null then raise exception using errcode='P0002',message='Invalid or inactive room QR'; end if;
  local_ts:=p_scanned_at at time zone 'Africa/Cairo';
  select s.id, d.day into match_schedule, matched_date
  from public.cleaning_schedules s
  cross join lateral (values (local_ts::date-1),(local_ts::date)) d(day)
  where s.room_id=match_room and s.assigned_to=actor and s.is_active and d.day>=s.starts_on
    and (s.frequency='daily' or (s.frequency='weekdays' and extract(isodow from d.day) between 1 and 5)
      or (s.frequency='weekly' and extract(isodow from d.day)=s.weekday))
    and local_ts>=d.day+s.window_start
    and local_ts < (d.day+case when s.window_end<s.window_start then 1 else 0 end)+s.window_end
  order by d.day desc,s.window_start,s.id limit 1;
  if match_schedule is null then
    raise exception using errcode='22023',message='No assignment is active for this room, staff member and time';
  end if;
  insert into public.scans(id,room_id,user_id,schedule_id,occurrence_date,scanned_at,checklist)
    values(p_scan_id,match_room,actor,match_schedule,matched_date,p_scanned_at,p_checklist)
    returning * into existing;
  return existing;
exception when unique_violation then
  raise exception using errcode='23505',message='This scheduled cleaning is already confirmed';
end $$;
revoke all on function public.confirm_cleaning_scan(uuid,text,timestamptz,jsonb) from public, anon;
grant execute on function public.confirm_cleaning_scan(uuid,text,timestamptz,jsonb) to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('cleaning-proofs','cleaning-proofs',false,5242880,array['image/jpeg','image/png','image/webp']);
create policy read_cleaning_proof on storage.objects for select to authenticated using (
  bucket_id='cleaning-proofs' and
  ((select public.is_cleaning_admin()) or (storage.foldername(name))[1]=(select auth.uid())::text)
);
create policy store_cleaning_proof on storage.objects for insert to authenticated with check (
  bucket_id='cleaning-proofs' and (storage.foldername(name))[1]=(select auth.uid())::text
  and cardinality(storage.foldername(name))=2
  and storage.filename(name) ~ '^proof\.(jpg|png|webp)$'
  and exists(select 1 from public.scans s where s.user_id=(select auth.uid()) and s.id::text=(storage.foldername(name))[2] and s.photo_url is null)
);
create function public.attach_cleaning_photo(p_scan uuid,p_path text) returns public.scans
language plpgsql security definer set search_path=''
as $$
declare actor uuid:=auth.uid(); found_scan public.scans;
begin
  if actor is null then raise exception using errcode='42501',message='Authentication required'; end if;
  select * into found_scan from public.scans where id=p_scan and user_id=actor for update;
  if not found then raise exception using errcode='P0002',message='Scan not found'; end if;
  if found_scan.photo_url=p_path then return found_scan; end if;
  if found_scan.photo_url is not null then raise exception using errcode='23505',message='This scan already has proof'; end if;
  if p_path is null or p_path not in (actor||'/'||p_scan||'/proof.jpg',actor||'/'||p_scan||'/proof.png',actor||'/'||p_scan||'/proof.webp') or
    not exists(select 1 from storage.objects o where o.bucket_id='cleaning-proofs' and o.name=p_path) then
    raise exception using errcode='22023', message='Invalid proof object path';
  end if;
  update public.scans set photo_url=p_path where id=p_scan returning * into found_scan;
  return found_scan;
end $$;
revoke all on function public.attach_cleaning_photo(uuid,text) from public, anon;
grant execute on function public.attach_cleaning_photo(uuid,text) to authenticated;

-- Only redacted room info is emitted to staff. The QR token never leaves admin queries.
create function public.cleaning_occurrence_rows(p_from date,p_to date,p_user uuid default null)
returns table(schedule_id uuid,id uuid,room_id uuid,name text,room_name text,floor text,assigned_to uuid,staff_name text,
  frequency text,window_start time,window_end time,occurrence_date date,window_starts_at timestamptz,
  window_ends_at timestamptz,status text,scan_id uuid)
language sql stable security definer set search_path=''
as $$
select s.id,r.id,r.id,r.name,r.name,r.floor,s.assigned_to,p.name,s.frequency,s.window_start,s.window_end,
  d.day, (d.day+s.window_start) at time zone 'Africa/Cairo',
  ((d.day+case when s.window_end<s.window_start then 1 else 0 end)+s.window_end) at time zone 'Africa/Cairo',
  case when scan.id is not null then 'done'
       when (((d.day+case when s.window_end<s.window_start then 1 else 0 end)+s.window_end) at time zone 'Africa/Cairo')<=now() then 'overdue'
       else 'due' end, scan.id
from public.cleaning_schedules s
join public.rooms r on r.id=s.room_id and r.is_active
join public.profiles p on p.id=s.assigned_to
cross join lateral (select p_from+i as day from generate_series(0,p_to-p_from) i) d
left join public.scans scan on scan.schedule_id=s.id and scan.occurrence_date=d.day
where s.is_active and d.day>=s.starts_on and (p_user is null or s.assigned_to=p_user)
and (s.frequency='daily' or (s.frequency='weekdays' and extract(isodow from d.day) between 1 and 5)
      or (s.frequency='weekly' and extract(isodow from d.day)=s.weekday))
order by d.day desc,s.window_start,r.floor,r.name
$$;
revoke all on function public.cleaning_occurrence_rows(date,date,uuid) from public, anon, authenticated;

create function public.cleaning_rooms_my() returns jsonb
language sql stable security definer set search_path=''
as $$ select coalesce(jsonb_agg(to_jsonb(o) order by o.window_starts_at,o.room_name),'[]'::jsonb)
from public.cleaning_occurrence_rows(
       (now() at time zone 'Africa/Cairo')::date-1,(now() at time zone 'Africa/Cairo')::date,auth.uid()
     ) o where auth.uid() is not null and (o.occurrence_date=(now() at time zone 'Africa/Cairo')::date or o.window_ends_at>now()) $$;
revoke all on function public.cleaning_rooms_my() from public, anon;
grant execute on function public.cleaning_rooms_my() to authenticated;
create function public.cleaning_occurrences(p_from date,p_to date) returns jsonb
language plpgsql stable security definer set search_path=''
as $$
begin
  if not public.is_cleaning_admin() then raise exception using errcode='42501',message='Admin role required'; end if;
  if p_from is null or p_to is null or p_to<p_from or p_to-p_from>31 then
    raise exception using errcode='22023',message='Report period must cover no more than 32 days';
  end if;
  return (select coalesce(jsonb_agg(to_jsonb(o)),'[]'::jsonb) from public.cleaning_occurrence_rows(p_from,p_to) o);
end $$;
revoke all on function public.cleaning_occurrences(date,date) from public, anon;
grant execute on function public.cleaning_occurrences(date,date) to authenticated;

create function public.verify_cleaning_audit() returns jsonb
language plpgsql stable security definer set search_path=''
as $$
declare evt public.audit_log; previous text:=repeat('0',64); checked bigint:=0;
begin
  if not public.is_cleaning_admin() then raise exception using errcode='42501',message='Admin role required'; end if;
  for evt in select * from public.audit_log order by id loop
    checked:=checked+1;
    if evt.prev_hash<>previous or evt.hash<>public.cleaning_hash(previous,evt.scan_id,evt.actor_id,evt.action,evt.payload,evt.created_at) then
      return jsonb_build_object('valid',false,'checked',checked,'first_invalid_id',evt.id);
    end if;
    previous:=evt.hash;
  end loop;
  return jsonb_build_object('valid',true,'checked',checked,'first_invalid_id',null,'head_hash',previous);
end $$;
revoke all on function public.verify_cleaning_audit() from public, anon;
grant execute on function public.verify_cleaning_audit() to authenticated;

do $$begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    alter publication supabase_realtime add table public.scans;
  end if;
end$$;

create function public.cleaning_scan_room_names(p_rooms uuid[]) returns table(room_id uuid,name text,floor text)
language sql stable security definer set search_path=''
as $$ select r.id,r.name,r.floor from public.rooms r where r.id=any(p_rooms)
 and (public.is_cleaning_admin() or exists(select 1 from public.scans s where s.room_id=r.id and s.user_id=auth.uid())) $$;
revoke all on function public.cleaning_scan_room_names(uuid[]) from public, anon;
grant execute on function public.cleaning_scan_room_names(uuid[]) to authenticated;

create function public.update_cleaning_room(p_id uuid,p_name text default null,p_floor text default null,
  p_active boolean default null,p_rotate boolean default false) returns public.rooms
language plpgsql security definer set search_path=''
as $$
declare result public.rooms;
begin
  if not public.is_cleaning_admin() then raise exception using errcode='42501',message='Admin role required'; end if;
  update public.rooms set name=coalesce(p_name,name), floor=coalesce(p_floor,floor),
    is_active=coalesce(p_active,is_active),
    qr_token=case when p_rotate then encode(extensions.gen_random_bytes(24),'hex') else qr_token end
    where id=p_id returning * into result;
  if not found then raise exception using errcode='P0002',message='Room not found'; end if;
  return result;
end $$;
revoke all on function public.update_cleaning_room(uuid,text,text,boolean,boolean) from public, anon;
grant execute on function public.update_cleaning_room(uuid,text,text,boolean,boolean) to authenticated;
