-- Battalion personalities: a page of portraits with rank, name and appointment.
-- Only System Administrators and Headquarters can change it.
insert into public.permissions (key, label, area, sort) values ('personalities.manage', 'Edit Battalion Personalities (organisation-wide only)', 'Administration', 12);
insert into public.role_permissions select id, 'personalities.manage' from public.roles where is_system or name = 'Headquarters' on conflict do nothing;

-- Linked to a record, the rank and name follow that record. Without one, both are typed in.
create table public.personalities (
  id bigint generated always as identity primary key,
  personnel_id bigint references public.personnel(id) on delete cascade,
  rank_id bigint references public.ranks(id),
  name text check (length(name) between 1 and 80),
  appointment text check (length(appointment) between 1 and 120),
  portrait_path text check (portrait_path ~ '^[A-Za-z0-9-]{1,80}\.jpg$'),
  sort int not null,
  check (personnel_id is not null or (name is not null and appointment is not null))
);
alter table public.personalities enable row level security;
revoke all on public.personalities from public, anon, authenticated;
create trigger audit after insert or update or delete on public.personalities for each row when (app.not_redacting()) execute function app.audit();

create function app.edits_personalities() returns boolean language sql stable security definer set search_path = public, pg_temp as
$$ select app.has_global('personalities.manage') $$;

-- Portraits can be seen by anyone who has the exact address, like event pictures.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('portraits', 'portraits', true, 1048576, array['image/jpeg']) on conflict (id) do nothing;
create policy portraits_read on storage.objects for select to authenticated using (bucket_id = 'portraits' and app.edits_personalities());
create policy portraits_add on storage.objects for insert to authenticated with check (bucket_id = 'portraits' and app.edits_personalities());
create policy portraits_remove on storage.objects for delete to authenticated using (bucket_id = 'portraits' and app.edits_personalities());

-- Discharged people are hidden from everyone except those who can edit the page.
create function public.list_personalities() returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (
    select t.id, t.personnel_id, t.rank_id, t.name as custom_name, t.appointment as custom_appointment, t.portrait_path,
      r.abbreviation as rank, coalesce(t.name, p.roblox_username) as name, coalesce(t.appointment, a.name) as appointment, p.roblox_username, p.avatar_url, coalesce(p.status = 'discharged', false) as discharged
    from personalities t left join personnel p on p.id = t.personnel_id left join ranks r on r.id = coalesce(p.rank_id, t.rank_id) left join appointments a on a.id = p.appointment_id
    where app.is_approved() and (p.status is distinct from 'discharged' or app.edits_personalities()) order by t.sort, t.id) x
$$;

-- Returns the portrait this one replaced, if any, so the website can delete it.
create function public.save_personality(p_id bigint default null, p_person bigint default null, p_rank bigint default null, p_name text default null, p_appointment text default null, p_portrait text default null) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare t personalities; nm text := nullif(trim(p_name), ''); ap text := nullif(trim(p_appointment), '');
begin
  perform app.need(app.edits_personalities());
  if p_id is not null then
    select * into t from personalities where id = p_id for update;
    if t.id is null then raise exception 'That entry no longer exists.'; end if;
  end if;
  if p_person is null and (nm is null or ap is null) then raise exception 'Choose a person, or type a name and an appointment.'; end if;
  if p_person is not null and p_person is distinct from t.personnel_id and not exists (select 1 from personnel where id = p_person and status <> 'discharged') then raise exception 'That person is not currently serving.'; end if;
  if p_portrait is distinct from t.portrait_path and p_portrait is not null and not exists (select 1 from storage.objects where bucket_id = 'portraits' and name = p_portrait) then
    raise exception 'The portrait did not finish uploading. Try again.'; end if;
  if p_id is null then
    insert into personalities (personnel_id, rank_id, name, appointment, portrait_path, sort)
    values (p_person, case when p_person is null then p_rank end, nm, ap, p_portrait, (select coalesce(max(sort), 0) + 1 from personalities));
    return null;
  end if;
  update personalities set personnel_id = p_person, rank_id = case when p_person is null then p_rank end, name = nm, appointment = ap, portrait_path = p_portrait where id = p_id;
  return case when t.portrait_path is distinct from p_portrait then t.portrait_path end;
end $$;

create function public.move_personality(p_id bigint, p_earlier boolean) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare t personalities; o personalities;
begin
  perform app.need(app.edits_personalities());
  lock table personalities in share row exclusive mode;
  select * into t from personalities where id = p_id;
  if p_earlier then select * into o from personalities where sort < t.sort order by sort desc limit 1; else select * into o from personalities where sort > t.sort order by sort limit 1; end if;
  if o.id is null then return; end if;
  update personalities set sort = o.sort where id = t.id; update personalities set sort = t.sort where id = o.id;
end $$;

create function public.remove_personality(p_id bigint) returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare old text;
begin
  perform app.need(app.edits_personalities());
  delete from personalities where id = p_id returning portrait_path into old;
  return old;
end $$;

revoke all on function app.edits_personalities() from public;
grant execute on function app.edits_personalities() to authenticated;
do $$ declare f text; begin
  foreach f in array array['list_personalities()','save_personality(bigint,bigint,bigint,text,text,text)','move_personality(bigint,boolean)','remove_personality(bigint)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop; end $$;
