-- Synthetic Cleaning Plan Manager fixtures. Do not apply to any other project.
begin;

insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,
  confirmation_token,recovery_token,email_change_token_new,email_change,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
 ('00000000-0000-0000-0000-000000000000','c1ea0000-0000-4000-8000-000000000001','authenticated','authenticated',
  'cleaner@cleaning.example','__STAFF_PASSWORD_HASH__',now(),
  '','','','',jsonb_build_object('provider','email','providers',array['email'],'role','staff'),jsonb_build_object('name','Mariam Adel'),now(),now()),
 ('00000000-0000-0000-0000-000000000000','c1ea0000-0000-4000-8000-000000000002','authenticated','authenticated',
  'admin@cleaning.example','__ADMIN_PASSWORD_HASH__',now(),
  '','','','',jsonb_build_object('provider','email','providers',array['email'],'role','admin'),jsonb_build_object('name','Nour Samir'),now(),now())
on conflict(id) do nothing;

insert into auth.identities(provider_id,user_id,identity_data,provider,last_sign_in_at,created_at,updated_at)
select u.id::text,u.id,jsonb_build_object('sub',u.id::text,'email',u.email,'email_verified',true,'phone_verified',false),'email',now(),now(),now()
from auth.users u where u.id in ('c1ea0000-0000-4000-8000-000000000001','c1ea0000-0000-4000-8000-000000000002')
on conflict(provider_id,provider) do nothing;

update public.profiles set role='admin' where id='c1ea0000-0000-4000-8000-000000000002';

with names(idx,name,floor) as (values
 (1,'Main Lobby','1'),(2,'Reception Desk','1'),(3,'Staff Kitchen','1'),(4,'Meeting Room A','1'),(5,'Washroom A','1'),
 (6,'Training Room','2'),(7,'Meeting Room B','2'),(8,'Operations Office','2'),(9,'Washroom B','2'),(10,'Break Room','2'))
insert into public.rooms(id,name,floor)
select ('c1ea1000-0000-4000-8000-'||lpad(idx::text,12,'0'))::uuid,name,floor from names
on conflict(id) do nothing;

insert into public.cleaning_schedules(id,room_id,assigned_to,frequency,window_start,window_end,starts_on)
select ('c1ea2000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
       ('c1ea1000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
       'c1ea0000-0000-4000-8000-000000000001','daily','00:00','23:59:59',(now() at time zone 'Africa/Cairo')::date-7
from generate_series(1,10) n on conflict(id) do nothing;

with slots as (
 select s.id schedule_id,s.room_id,s.assigned_to,s.starts_on+n occurrence_date,n
 from public.cleaning_schedules s cross join generate_series(0,6) n
 where s.id::text like 'c1ea2000-0000-4000-8000-%'
 and not (s.room_id='c1ea1000-0000-4000-8000-000000000007' and n=6)
), clock_example as (
 select *, (occurrence_date+time '09:30') at time zone 'Africa/Cairo' scan_at from slots
)
insert into public.scans(id,schedule_id,room_id,user_id,occurrence_date,scanned_at,synced_at,checklist)
select md5(schedule_id::text||'/'||occurrence_date::text)::uuid,schedule_id,room_id,assigned_to,occurrence_date,scan_at,scan_at+interval '3 minutes',
       jsonb_build_object('surfaces',true,'floor',true,'bins',true)
from clock_example order by scan_at,room_id on conflict do nothing;

commit;
