-- Preserve historical evidence. Previously the scan RPC accepted only on-time
-- scans, so its existing rows default to false without changing audit payloads.
alter table public.scans add column is_late boolean not null default false;

create schema if not exists cleaning_private;
revoke all on schema cleaning_private from public, anon, authenticated;

create function cleaning_private.require_staff_actor() returns uuid
language plpgsql stable set search_path=''
as $$
declare actor uuid:=auth.uid();
begin
  if actor is null or not exists(select 1 from public.profiles p where p.id=actor and p.role='staff') then
    raise exception using errcode='42501',message='Cleaning staff role required';
  end if;
  return actor;
end $$;
revoke all on function cleaning_private.require_staff_actor() from public, anon, authenticated;

-- Called only from the authenticated scan and preview wrappers, never exposed
-- as a PostgREST function. Assignment time is always the actual captured time,
-- including when the device queues a request for a later sync.
create function cleaning_private.match_cleaning_scan(p_actor uuid,p_qr_token text,p_scanned_at timestamptz)
returns table(room_id uuid,room_name text,floor text,schedule_id uuid,occurrence_date date,is_late boolean)
language plpgsql stable set search_path=''
as $$
declare match_room public.rooms; local_day date;
begin
  if p_scanned_at is null or p_scanned_at > now()+interval '2 minutes' or p_scanned_at < now()-interval '7 days' then
    raise exception using errcode='22023',message='Scan timestamp outside the 7-day offline sync window';
  end if;
  select * into match_room from public.rooms r where r.qr_token=p_qr_token and r.is_active;
  if not found then raise exception using errcode='P0002',message='Invalid or inactive room QR'; end if;
  local_day:=(p_scanned_at at time zone 'Africa/Cairo')::date;
  return query
    select match_room.id,match_room.name,match_room.floor,s.id,d.day,p_scanned_at>=w.ends_at
    from public.cleaning_schedules s
    cross join lateral (values (local_day-1),(local_day)) d(day)
    cross join lateral (values (
      (d.day+s.window_start) at time zone 'Africa/Cairo',
      ((d.day+case when s.window_end<s.window_start then 1 else 0 end)+s.window_end) at time zone 'Africa/Cairo'
    )) w(starts_at,ends_at)
    where s.room_id=match_room.id and s.assigned_to=p_actor and s.is_active and d.day>=s.starts_on
      and (s.frequency='daily' or (s.frequency='weekdays' and extract(isodow from d.day) between 1 and 5)
        or (s.frequency='weekly' and extract(isodow from d.day)=s.weekday))
      and p_scanned_at>=w.starts_at
      and (p_scanned_at<w.ends_at or d.day=local_day)
    -- Keep the existing ordering of active windows. Only when none is active
    -- prefer the most recently ended occurrence on the scan's local date.
    -- Do not skip completed matches: a second ID must conflict, not consume an
    -- older assignment. Overnight windows can still match while active only.
    order by (p_scanned_at>=w.ends_at),d.day desc,
      case when p_scanned_at<w.ends_at then w.starts_at end,
      case when p_scanned_at>=w.ends_at then w.ends_at end desc,s.id
    limit 1;
  if not found then
    raise exception using errcode='22023',message='No assignment is active for this room, staff member and time';
  end if;
end $$;
revoke all on function cleaning_private.match_cleaning_scan(uuid,text,timestamptz) from public, anon, authenticated;

create or replace function public.confirm_cleaning_scan(p_scan_id uuid,p_qr_token text,p_scanned_at timestamptz,p_checklist jsonb default '{}')
returns public.scans language plpgsql security definer set search_path=''
as $$
declare actor uuid:=cleaning_private.require_staff_actor(); existing public.scans; candidate record;
begin
  if p_scan_id is null then raise exception using errcode='22023',message='A scan ID is required'; end if;
  perform pg_advisory_xact_lock(218382,hashtext(p_scan_id::text));
  select * into existing from public.scans where id=p_scan_id;
  if found then
    if existing.user_id<>actor then raise exception using errcode='42501',message='Scan ID not available'; end if;
    return existing;
  end if;
  if p_checklist is null or jsonb_typeof(p_checklist)<>'object' or octet_length(p_checklist::text)>8192 then
    raise exception using errcode='22023',message='An invalid checklist was supplied';
  end if;
  select * into strict candidate from cleaning_private.match_cleaning_scan(actor,p_qr_token,p_scanned_at);
  insert into public.scans(id,room_id,user_id,schedule_id,occurrence_date,scanned_at,checklist,is_late)
    values(p_scan_id,candidate.room_id,actor,candidate.schedule_id,candidate.occurrence_date,p_scanned_at,p_checklist,candidate.is_late)
    returning * into existing;
  return existing;
exception when unique_violation then
  raise exception using errcode='23505',message='This scheduled cleaning is already confirmed';
end $$;
revoke all on function public.confirm_cleaning_scan(uuid,text,timestamptz,jsonb) from public, anon;
grant execute on function public.confirm_cleaning_scan(uuid,text,timestamptz,jsonb) to authenticated;

create function public.resolve_cleaning_qr(p_qr_token text,p_scanned_at timestamptz) returns jsonb
language plpgsql stable security definer set search_path=''
as $$
declare actor uuid:=cleaning_private.require_staff_actor(); candidate record;
begin
  select * into strict candidate from cleaning_private.match_cleaning_scan(actor,p_qr_token,p_scanned_at);
  return jsonb_build_object('room_id',candidate.room_id,'room_name',candidate.room_name,'floor',candidate.floor);
end $$;
revoke all on function public.resolve_cleaning_qr(text,timestamptz) from public, anon;
grant execute on function public.resolve_cleaning_qr(text,timestamptz) to authenticated;

create or replace function public.audit_cleaning_scan() returns trigger
language plpgsql security definer set search_path=''
as $$
begin
  if TG_OP='INSERT' then
    perform public.append_cleaning_audit(new.id,new.user_id,'scan_confirmed',
      jsonb_build_object('room_id',new.room_id,'schedule_id',new.schedule_id,'occurrence_date',new.occurrence_date,
        'scanned_at',extract(epoch from new.scanned_at),'synced_at',extract(epoch from new.synced_at),
        'checklist',new.checklist,'is_late',new.is_late));
  elsif new.photo_url is distinct from old.photo_url then
    perform public.append_cleaning_audit(new.id,coalesce(auth.uid(),new.user_id),'photo_attached',jsonb_build_object('photo_path',new.photo_url));
  end if;
  return new;
end $$;
revoke all on function public.audit_cleaning_scan() from public, anon, authenticated;

create or replace function public.cleaning_rooms_my() returns jsonb
language sql stable security definer set search_path=''
as $$select coalesce(jsonb_agg(to_jsonb(o)||jsonb_build_object('is_late',coalesce(scan.is_late,false))
             order by o.window_starts_at,o.room_name,o.schedule_id),'[]'::jsonb)
from public.cleaning_occurrence_rows(
       (now() at time zone 'Africa/Cairo')::date-1,(now() at time zone 'Africa/Cairo')::date,auth.uid()
     ) o
left join public.scans scan on scan.id=o.scan_id
where auth.uid() is not null and (o.occurrence_date=(now() at time zone 'Africa/Cairo')::date or o.window_ends_at>now()) $$;
revoke all on function public.cleaning_rooms_my() from public, anon;
grant execute on function public.cleaning_rooms_my() to authenticated;

create or replace function public.cleaning_occurrences(p_from date,p_to date) returns jsonb
language plpgsql stable security definer set search_path=''
as $$
begin
  if not public.is_cleaning_admin() then raise exception using errcode='42501',message='Admin role required'; end if;
  if p_from is null or p_to is null or p_to<p_from or p_to-p_from>31 then
    raise exception using errcode='22023',message='Report period must cover no more than 32 days';
  end if;
  return (select coalesce(jsonb_agg(to_jsonb(o)||jsonb_build_object('is_late',coalesce(scan.is_late,false))
                     order by o.occurrence_date desc,o.window_start,o.floor,o.room_name,o.schedule_id),'[]'::jsonb)
          from public.cleaning_occurrence_rows(p_from,p_to) o left join public.scans scan on scan.id=o.scan_id);
end $$;
revoke all on function public.cleaning_occurrences(date,date) from public, anon;
grant execute on function public.cleaning_occurrences(date,date) to authenticated;
