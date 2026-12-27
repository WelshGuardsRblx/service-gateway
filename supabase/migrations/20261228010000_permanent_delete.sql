-- Permanent deletion, for system administrators only. Removes the person, their sign-in and their details from the audit log.
-- One log entry remains, saying who did it, when and why.

-- The audit log stays locked except while delete_person removes someone's details from it.
create or replace function app.immutable() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and current_setting('app.redacting', true) = 'on' then return new; end if;
  raise exception 'The audit log cannot be changed.';
end $$;

create function app.not_redacting() returns boolean language sql stable as $$ select coalesce(current_setting('app.redacting', true), '') <> 'on' $$;
do $$ declare t record; begin
  for t in select c.relname from pg_trigger g join pg_class c on c.oid = g.tgrelid join pg_namespace n on n.oid = c.relnamespace where g.tgname = 'audit' and n.nspname = 'public' loop
    execute format('drop trigger audit on public.%I', t.relname);
    execute format('create trigger audit after insert or update or delete on public.%I for each row when (app.not_redacting()) execute function app.audit()', t.relname);
  end loop; end $$;

create function public.delete_person(p_id bigint default null, p_user uuid default null, p_confirm text default '', p_reason text default '') returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare r personnel; a accounts; uid uuid; uname text; label text; gone constant text := 'Deleted person';
begin
  perform app.need(app.is_sysadmin(), 'Only a system administrator can permanently delete someone.');
  if (p_id is null) = (p_user is null) then raise exception 'Choose one person to delete.'; end if;
  if p_id is not null then
    select * into r from personnel where id = p_id for update;
    if r.id is null then raise exception 'That record no longer exists.'; end if;
    if r.status <> 'discharged' then raise exception 'Discharge this person first. Only archived records can be deleted.'; end if;
    select * into a from accounts where personnel_id = p_id or (roblox_id = r.roblox_id and verified_at is not null) for update;
    uname := r.roblox_username; label := 'Record ' || r.service_number;
  else
    select * into a from accounts where user_id = p_user for update;
    if a.user_id is null then raise exception 'That account no longer exists.'; end if;
    if a.personnel_id is not null then raise exception 'This person has a personnel record. Delete them from the archive.'; end if;
    if a.status = 'approved' then raise exception 'Suspend this account before deleting it.'; end if;
    uname := a.roblox_username; label := 'Account with no record';
  end if;
  uid := a.user_id;
  perform app.need(uid is distinct from auth.uid(), 'You cannot delete yourself.');
  perform app.need(uid is null or app.max_level(uid) = 0, 'Remove this person''s roles before deleting them.');
  if lower(trim(coalesce(p_confirm, ''))) <> lower(uname) then raise exception 'Type the Roblox username exactly to confirm.'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Give a reason.'; end if;

  perform set_config('app.redacting', 'on', true);
  update audit_log l set subject = gone, old_data = null, new_data = null
    where (p_id is not null and l.personnel_id = p_id)
       or (p_id is not null and coalesce(l.new_data, l.old_data)->>'roblox_id' = r.roblox_id::text)
       or (uid is not null and (coalesce(l.new_data, l.old_data)->>'user_id' = uid::text
           or (l.entity = 'application_comments' and coalesce(l.new_data, l.old_data)->>'application_id' in (select id::text from applications where user_id = uid))));
  if uid is not null then
    -- Their name where they acted on other people's records.
    update audit_log set actor_name = gone where actor = uid;
    update audit_log set new_data = new_data || jsonb_build_object('recorded_by_name', gone) where new_data->>'recorded_by' = uid::text;
    update audit_log set old_data = old_data || jsonb_build_object('recorded_by_name', gone) where old_data->>'recorded_by' = uid::text;
    update audit_log set new_data = new_data || jsonb_build_object('decided_by_name', gone) where new_data->>'decided_by' = uid::text;
    update audit_log set old_data = old_data || jsonb_build_object('decided_by_name', gone) where old_data->>'decided_by' = uid::text;
    update audit_log set new_data = new_data || jsonb_build_object('author_name', gone) where new_data->>'author' = uid::text;
    update audit_log set old_data = old_data || jsonb_build_object('author_name', gone) where old_data->>'author' = uid::text;
    update service_events set recorded_by_name = gone where recorded_by = uid;
    update applications set decided_by_name = gone where decided_by = uid;
    update application_comments set author_name = gone where author = uid;
  end if;
  update announcements set author_name = gone where author_name = uname;
  update audit_log set new_data = new_data || jsonb_build_object('author_name', gone) where entity = 'announcements' and new_data->>'author_name' = uname;
  update audit_log set old_data = old_data || jsonb_build_object('author_name', gone) where entity = 'announcements' and old_data->>'author_name' = uname;
  if uid is not null then delete from auth.users where id = uid; end if; -- also removes the account, applications, roles and bookmarks
  if p_id is not null then delete from personnel where id = p_id; end if; -- also removes history and training
  perform set_config('app.redacting', '', true);

  insert into audit_log (actor, actor_name, action, entity, subject, new_data)
  values (auth.uid(), app.my_name(), 'delete', case when p_id is null then 'accounts' else 'personnel' end, label || ', permanently deleted', jsonb_build_object('reason', trim(p_reason)));
end $$;
revoke all on function public.delete_person(bigint, uuid, text, text) from public, anon, authenticated;
grant execute on function public.delete_person(bigint, uuid, text, text) to authenticated;
