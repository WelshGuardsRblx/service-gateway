-- Battalion personalities as a chart. A slot is a post on it, such as 'rsm' or 'pow-csm'; each holds one person.
-- The names shown for the posts and companies are in src/modules/Personalities.jsx. People with no slot are listed under the chart.
alter table public.personalities add column slot text unique check (slot ~ '^(co|2ic|rsm|adjt|dsgt|opso|to|(pow|no2|no3|no4|hq)-(oc|2ic|csm|cqms))$');
alter table public.personalities drop constraint personalities_check;
alter table public.personalities add constraint named check (personnel_id is not null or (name is not null and (appointment is not null or slot is not null)));

create or replace function public.list_personalities() returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (
    select t.id, t.personnel_id, t.rank_id, t.name as custom_name, t.appointment as custom_appointment, t.portrait_path, t.slot,
      r.abbreviation as rank, coalesce(t.name, p.roblox_username) as name, coalesce(t.appointment, case when t.slot is null then a.name end) as appointment, p.roblox_username, p.avatar_url, coalesce(p.status = 'discharged', false) as discharged
    from personalities t left join personnel p on p.id = t.personnel_id left join ranks r on r.id = coalesce(p.rank_id, t.rank_id) left join appointments a on a.id = p.appointment_id
    where app.is_approved() and (p.status is distinct from 'discharged' or app.edits_personalities()) order by t.sort, t.id) x
$$;

drop function public.save_personality(bigint,bigint,bigint,text,text,text);
-- Returns the portrait this one replaced, if any, so the website can delete it.
create function public.save_personality(p_id bigint default null, p_person bigint default null, p_rank bigint default null, p_name text default null, p_appointment text default null, p_portrait text default null, p_slot text default null) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare t personalities; nm text := nullif(trim(p_name), ''); ap text := nullif(trim(p_appointment), '');
begin
  perform app.need(app.edits_personalities());
  if p_id is not null then
    select * into t from personalities where id = p_id for update;
    if t.id is null then raise exception 'That entry no longer exists.'; end if;
  end if;
  if p_person is null and (nm is null or (ap is null and p_slot is null)) then raise exception 'Choose a person, or type a name and an appointment.'; end if;
  if p_person is not null and p_person is distinct from t.personnel_id and not exists (select 1 from personnel where id = p_person and status <> 'discharged') then raise exception 'That person is not currently serving.'; end if;
  if p_portrait is distinct from t.portrait_path and p_portrait is not null and not exists (select 1 from storage.objects where bucket_id = 'portraits' and name = p_portrait) then
    raise exception 'The portrait did not finish uploading. Try again.'; end if;
  if p_slot is distinct from t.slot and exists (select 1 from personalities where slot = p_slot) then raise exception 'Someone already holds that post. Remove them or move them first.'; end if;
  if p_id is null then
    insert into personalities (personnel_id, rank_id, name, appointment, portrait_path, slot, sort)
    values (p_person, case when p_person is null then p_rank end, nm, ap, p_portrait, p_slot, (select coalesce(max(sort), 0) + 1 from personalities));
    return null;
  end if;
  update personalities set personnel_id = p_person, rank_id = case when p_person is null then p_rank end, name = nm, appointment = ap, portrait_path = p_portrait, slot = p_slot where id = p_id;
  return case when t.portrait_path is distinct from p_portrait then t.portrait_path end;
end $$;

create or replace function public.move_personality(p_id bigint, p_earlier boolean) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare t personalities; o personalities;
begin
  perform app.need(app.edits_personalities());
  lock table personalities in share row exclusive mode;
  select * into t from personalities where id = p_id;
  if p_earlier then select * into o from personalities where slot is null and sort < t.sort order by sort desc limit 1; else select * into o from personalities where slot is null and sort > t.sort order by sort limit 1; end if;
  if t.slot is not null or o.id is null then return; end if;
  update personalities set sort = o.sort where id = t.id; update personalities set sort = t.sort where id = o.id;
end $$;

revoke all on function public.save_personality(bigint,bigint,bigint,text,text,text,text) from public, anon, authenticated;
grant execute on function public.save_personality(bigint,bigint,bigint,text,text,text,text) to authenticated;
