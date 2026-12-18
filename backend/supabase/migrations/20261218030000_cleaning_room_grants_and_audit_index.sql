-- Support the audit history query's created_at ordering and stable paging.
create index if not exists audit_created_at_id on public.audit_log(created_at, id desc);

-- Allow POST /rooms to insert the optional is_active flag atomically instead of
-- inserting then rotating through update_cleaning_room.
grant insert (name, floor, is_active) on public.rooms to authenticated;
