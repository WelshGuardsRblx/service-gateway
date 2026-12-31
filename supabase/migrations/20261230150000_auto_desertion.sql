-- Someone who leaves the Roblox group is dishonourably discharged for desertion, a day after it is first noticed.
-- Safeguards: they must have been seen in the group before, still be missing on a later check, and not be a system
-- administrator or waiting for a discharge decision. If unusually many are due at once, nobody is discharged.

alter table public.settings add column auto_desertion boolean not null default true;
alter table public.group_absences add column noticed_at timestamptz not null default now();
alter table public.group_check add column held int not null default 0;
create table public.group_seen (personnel_id bigint primary key references public.personnel(id) on delete cascade, seen_at timestamptz not null default now());
alter table public.group_seen enable row level security;
revoke all on public.group_seen from public, anon, authenticated;

-- What a discharge does, for the staff button and for desertion. Checks belong to the caller.
create function app.discharge_now(p_id bigint, p_date date, p_reason text, p_type text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid;
begin
  select user_id into u from accounts where personnel_id = p_id;
  update personnel set status = 'discharged', discharged_on = p_date, appointment_id = null where id = p_id;
  update units set commander_id = null where commander_id = p_id;
  update applications set status = 'withdrawn', decision_note = 'Closed on discharge', decided_at = now() where personnel_id = p_id and status in ('submitted','info_requested');
  delete from role_assignments where user_id = u;
  update accounts set status = 'discharged', admin_message = '' where user_id = u and status = 'approved';
  -- Coming back starts afresh, so they are not discharged again before they have rejoined the group.
  delete from group_seen where personnel_id = p_id;
  perform app.event(p_id, 'discharge', p_date, case when coalesce(p_type, 'other') = 'other' then 'Discharged' else initcap(p_type) || ' discharge' end, p_reason);
end $$;
create or replace function public.discharge(p_id bigint, p_date date, p_reason text, p_type text default 'other') returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r personnel; u uuid; d date := coalesce(p_date, current_date);
begin
  r := app.guard('personnel.discharge', p_id);
  if r.status = 'discharged' then raise exception 'This person is already discharged.'; end if;
  if length(trim(coalesce(p_reason,''))) < 3 then raise exception 'Give a reason for the discharge.'; end if;
  if p_type not in ('honourable','dishonourable','other') then raise exception 'Choose the type of discharge.'; end if;
  if d > current_date then raise exception 'The date cannot be in the future.'; end if;
  if d < coalesce(r.rejoined_on, r.enlisted_on) then raise exception 'The discharge date is before they joined.'; end if;
  select user_id into u from accounts where personnel_id = p_id;
  perform app.need(u is null or app.max_level(u) = 0 or app.max_level(u) < app.max_level(auth.uid()), 'You cannot discharge someone at or above your own access level.');
  perform app.discharge_now(p_id, d, p_reason, p_type);
end $$;

-- Why someone missing from the group is left for staff to deal with. Null means it happens by itself.
create function app.desertion_block(p_id bigint) returns text language sql stable security definer set search_path = public, pg_temp as $$
  select case when not (select auto_desertion from settings) then 'Automatic discharge is turned off'
    when not exists (select 1 from group_seen where personnel_id = p_id) then 'Never seen in the group, so not discharged automatically'
    when exists (select 1 from accounts a join role_assignments ra on ra.user_id = a.user_id join role_permissions rp on rp.role_id = ra.role_id where a.personnel_id = p_id and rp.permission = 'system.manage') then 'System administrator, so not discharged automatically'
    when exists (select 1 from discharge_requests where personnel_id = p_id and status in ('oc','co')) then 'Has a discharge request waiting for a decision' end
$$;

drop function public.svc_save_group_check(bigint[], bigint[]);
-- p_checked is everyone looked up, so people added while the check ran are left alone.
create function public.svc_save_group_check(p_checked bigint[], p_absent bigint[]) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare x record; due bigint[]; most int; done int := 0; waiting int := 0;
begin
  delete from group_absences g using personnel p where p.id = g.personnel_id and p.roblox_id = any(p_checked) and not p.roblox_id = any(p_absent);
  insert into group_seen (personnel_id) select id from personnel where status <> 'discharged' and roblox_id = any(p_checked) and not roblox_id = any(p_absent) on conflict do nothing;
  for x in insert into group_absences (personnel_id) select id from personnel where status <> 'discharged' and roblox_id = any(p_absent) on conflict do nothing returning personnel_id loop
    if app.desertion_block(x.personnel_id) is null then
      begin perform app.discord_dm(app.user_of(x.personnel_id), 'You are no longer in the Roblox group. Rejoin within 24 hours or you will be dishonourably discharged for desertion.', '/record');
      exception when others then raise warning 'Discord DM not queued: %', sqlerrm; end;
    end if;
  end loop;
  select array_agg(g.personnel_id) into due from group_absences g join personnel p on p.id = g.personnel_id
    where p.status <> 'discharged' and p.roblox_id = any(p_absent) and g.noticed_at <= now() - interval '24 hours' and app.desertion_block(p.id) is null;
  -- A wrong answer from Roblox looks like a lot of people leaving together.
  select greatest(3, ceil(count(*) * 0.1)) into most from personnel where status <> 'discharged';
  if cardinality(due) > most then waiting := cardinality(due);
  elsif due is not null then
    for x in select g.personnel_id, app.discord_person(g.personnel_id) || jsonb_build_object('date', app.day(g.noticed_on), 'footer', 'Dishonourably discharged for desertion') as fields from group_absences g where g.personnel_id = any(due) loop
      begin
        perform app.discharge_now(x.personnel_id, current_date, 'Desertion: left the Roblox group', 'dishonourable'); done := done + 1;
        begin perform app.discord_tell('desertion', x.personnel_id, null, x.fields); exception when others then raise warning 'Discord message not queued: %', sqlerrm; end;
      exception when others then raise warning 'Desertion discharge failed for %: %', x.personnel_id, sqlerrm; end;
    end loop;
  end if;
  update group_check set checked_at = now(), held = waiting where id = 1;
  return jsonb_build_object('discharged', done, 'held', waiting);
end $$;
-- A different group means starting again, or everyone would look like a deserter.
create function app.group_changed() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from group_seen where personnel_id > 0; delete from group_absences where personnel_id > 0;
  update group_check set checked_at = null, tried_at = null, held = 0 where id = 1; return null;
end $$;
create trigger group_changed after update of roblox_group_id on public.settings for each row when (old.roblox_group_id is distinct from new.roblox_group_id) execute function app.group_changed();

create or replace function public.list_absences() returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select case when app.has_global('personnel.discharge') or exists (select 1 from app.scope_units('personnel.discharge')) then jsonb_build_object(
    'group_id', (select roblox_group_id from settings), 'checked_at', (select checked_at from group_check), 'held', (select held from group_check), 'auto', (select auto_desertion from settings),
    'people', coalesce((select jsonb_agg(to_jsonb(x) || app.card(x.personnel_id) || jsonb_build_object('due_at', x.noticed_at + interval '24 hours', 'block', app.desertion_block(x.personnel_id)) order by x.noticed_on, x.personnel_id) from (
      select g.* from group_absences g join personnel p on p.id = g.personnel_id where p.status <> 'discharged' and app.covers('personnel.discharge', p.unit_id)) x), '[]')) end
$$;

revoke all on function app.discharge_now(bigint, date, text, text), app.desertion_block(bigint), app.group_changed() from public;
revoke all on function public.svc_save_group_check(bigint[], bigint[]) from public, anon, authenticated;
grant execute on function public.svc_save_group_check(bigint[], bigint[]) to service_role;
