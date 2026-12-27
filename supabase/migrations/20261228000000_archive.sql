-- Discharged people leave the working system: their sign-in is closed and their record moves to the archive.
-- If they return, the same record is brought back with its history and training.

alter table public.accounts drop constraint accounts_status_check;
alter table public.accounts add constraint accounts_status_check check (status in ('unverified','pending','info_requested','approved','rejected','suspended','discharged'));

-- Time away should not count as service.
alter table public.personnel add column rejoined_on date, add column prior_service_days int not null default 0;
drop view public.personnel_view;
create view public.personnel_view with (security_invoker = true) as
  select p.*, coalesce(p.rejoined_on, p.enlisted_on) - p.prior_service_days as service_from,
    r.name as rank_name, r.abbreviation as rank_abbr, r.code as rank_code, r.grade, r.category,
    u.name as unit_name, u.kind as unit_kind, u.parent_id as unit_parent_id, a.name as appointment_name
  from public.personnel p join public.ranks r on r.id = p.rank_id join public.units u on u.id = p.unit_id left join public.appointments a on a.id = p.appointment_id;
revoke all on public.personnel_view from public, anon, authenticated;
grant select on public.personnel_view to authenticated;

create or replace function public.progression(p_id bigint) returns jsonb language sql stable set search_path = public, pg_temp as $$
  with p as (select * from personnel_view where id = p_id),
  n as (select r.* from ranks r, p where r.grade > p.grade order by r.grade limit 1)
  select jsonb_build_object('next', (select to_jsonb(n) from n), 'requirements', coalesce((select jsonb_agg(x order by x.met, x.label) from (
    select case q.kind when 'course' then 'Complete ' || c.name when 'days_in_rank' then q.days || ' days in current rank' else q.days || ' days of service' end as label,
      case q.kind when 'course' then exists (select 1 from training_records t where t.personnel_id = p.id and t.course_id = q.course_id and (t.expires_on is null or t.expires_on >= current_date))
        when 'days_in_rank' then current_date - p.rank_since >= q.days else coalesce(p.discharged_on, current_date) - p.service_from >= q.days end as met,
      case q.kind when 'days_in_rank' then least(current_date - p.rank_since, q.days) when 'days_in_service' then least(coalesce(p.discharged_on, current_date) - p.service_from, q.days) end as done, q.days as needed
    from rank_requirements q join n on q.rank_id = n.id cross join p left join courses c on c.id = q.course_id) x), '[]')) from p
$$;

-- p_status 'serving' = everyone who has not been discharged.
create or replace function public.search_personnel(p_q text default '', p_unit bigint default null, p_rank bigint default null, p_status text default null, p_limit int default 25, p_offset int default 0)
returns jsonb language sql stable set search_path = public, pg_temp as $$
  with f as materialized (select * from personnel_view v where
      (coalesce(p_q,'') = '' or strpos(lower(roblox_username), lower(p_q)) > 0 or strpos(lower(display_name), lower(p_q)) > 0 or strpos(lower(service_number), lower(p_q)) > 0 or roblox_id::text = p_q)
      and (p_unit is null or unit_id in (select app.subtree(p_unit))) and (p_rank is null or rank_id = p_rank)
      and (p_status is null or status = p_status or (p_status = 'serving' and status <> 'discharged')))
  select jsonb_build_object('total', (select count(*) from f), 'rows', coalesce((select jsonb_agg(to_jsonb(x)) from (select * from f order by grade desc, lower(roblox_username) limit least(p_limit, 100) offset p_offset) x), '[]'))
$$;

create or replace function public.discharge(p_id bigint, p_date date, p_reason text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r personnel; u uuid; d date := coalesce(p_date, current_date);
begin
  r := app.guard('personnel.discharge', p_id);
  if r.status = 'discharged' then raise exception 'This person is already discharged.'; end if;
  if length(trim(coalesce(p_reason,''))) < 3 then raise exception 'Give a reason for the discharge.'; end if;
  if d > current_date then raise exception 'The date cannot be in the future.'; end if;
  if d < coalesce(r.rejoined_on, r.enlisted_on) then raise exception 'The discharge date is before they joined.'; end if;
  select user_id into u from accounts where personnel_id = p_id;
  perform app.need(u is null or app.max_level(u) = 0 or app.max_level(u) < app.max_level(auth.uid()), 'You cannot discharge someone at or above your own access level.');
  update personnel set status = 'discharged', discharged_on = d, appointment_id = null where id = p_id;
  update units set commander_id = null where commander_id = p_id;
  update applications set status = 'withdrawn', decision_note = 'Closed on discharge', decided_at = now() where personnel_id = p_id and status in ('submitted','info_requested');
  delete from role_assignments where user_id = u;
  update accounts set status = 'discharged', admin_message = '' where user_id = u and status = 'approved';
  perform app.event(p_id, 'discharge', d, 'Discharged', p_reason);
end $$;

-- Brings an archived record back. Callers check permission first.
create function app.bring_back(p_id bigint, p_rank bigint, p_unit bigint, p_note text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r personnel; rk text;
begin
  select * into r from personnel where id = p_id for update;
  select name into rk from ranks where id = p_rank;
  if rk is null then raise exception 'Choose a rank.'; end if;
  if not exists (select 1 from units where id = p_unit) then raise exception 'Choose a unit.'; end if;
  update personnel set status = 'active', rank_id = p_rank, unit_id = p_unit, appointment_id = null, rank_since = current_date, rejoined_on = current_date,
    prior_service_days = r.prior_service_days + greatest(0, coalesce(r.discharged_on, current_date) - coalesce(r.rejoined_on, r.enlisted_on)), discharged_on = null where id = p_id;
  perform app.event(p_id, 'reinstatement', current_date, 'Rejoined as ' || rk || ', ' || app.unit_name(p_unit), p_note);
end $$;
revoke all on function app.bring_back(bigint, bigint, bigint, text) from public;

drop function public.reinstate(bigint, text);
create function public.reinstate(p_id bigint, p_note text default '', p_rank bigint default null, p_unit bigint default null) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r personnel; rk bigint; un bigint;
begin
  r := app.guard('personnel.discharge', p_id);
  if r.status <> 'discharged' then raise exception 'This person is not discharged.'; end if;
  rk := coalesce(p_rank, r.rank_id); un := coalesce(p_unit, r.unit_id);
  perform app.need(app.can('personnel.discharge', un, (select grade from ranks where id = rk)), 'You cannot bring someone back at that rank or into that unit.');
  perform app.bring_back(p_id, rk, un, p_note);
  update accounts set status = 'approved', admin_message = '' where personnel_id = p_id and verified_at is not null and status in ('discharged','pending','info_requested');
end $$;

create function public.request_rejoin(p_message text default '') returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not (select registration_open from settings) then raise exception 'Registration is currently closed.'; end if;
  update accounts set status = 'pending', applicant_message = left(coalesce(p_message, ''), 2000), admin_message = '' where user_id = auth.uid() and status = 'discharged';
  perform app.need(found, 'You cannot ask to rejoin at the moment.');
end $$;

create or replace function public.review_account(p_user uuid, p_decision text, p_message text default '', p_rank bigint default null, p_unit bigint default null, p_appointment bigint default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare a accounts; rec personnel;
begin
  perform app.need(app.has_global('accounts.review'));
  select * into a from accounts where user_id = p_user for update;
  if a.user_id is null then raise exception 'Account not found.'; end if;
  perform app.need(p_user <> auth.uid(), 'You cannot review your own account.');
  perform app.need(app.max_level(p_user) < app.max_level(auth.uid()) , 'You cannot change an account at or above your own level.');
  if p_decision = 'approve' then
    if a.verified_at is null then raise exception 'This person has not yet proved they own the Roblox account.'; end if;
    if a.status = 'approved' then raise exception 'This account is already approved.'; end if;
    select * into rec from personnel where id = a.personnel_id or (a.personnel_id is null and roblox_id = a.roblox_id);
    if rec.status = 'discharged' then
      if a.status = 'suspended' then -- lifting a suspension does not undo a discharge
        update accounts set status = 'discharged', admin_message = '', reviewed_by = auth.uid(), reviewed_at = now() where user_id = p_user;
        return;
      end if;
      perform app.need(app.can('personnel.create', p_unit, (select grade from ranks where id = p_rank)) and p_rank is not null and p_unit is not null, 'They have served before. Choose the rank and unit they are returning to.');
      perform app.bring_back(rec.id, p_rank, p_unit, '');
    end if;
    update accounts set status = 'approved', admin_message = coalesce(p_message,''), personnel_id = coalesce(a.personnel_id, rec.id), reviewed_by = auth.uid(), reviewed_at = now() where user_id = p_user;
    if rec.id is null and p_rank is not null then
      perform app.new_personnel(a.roblox_id, a.roblox_username, a.display_name, a.avatar_url, p_rank, p_unit, p_appointment, current_date, null);
    end if;
  elsif p_decision in ('reject','request_info') then
    if a.status not in ('pending','info_requested','unverified') then raise exception 'This account has already been reviewed.'; end if;
    if p_decision = 'request_info' and a.verified_at is null then raise exception 'They must verify their Roblox account first.'; end if;
    if length(trim(coalesce(p_message,''))) < 3 then raise exception 'Tell the applicant why, or what you need.'; end if;
    update accounts set status = case p_decision when 'reject' then 'rejected' else 'info_requested' end, admin_message = p_message, reviewed_by = auth.uid(), reviewed_at = now() where user_id = p_user;
  elsif p_decision = 'suspend' then
    if a.status <> 'approved' then raise exception 'Only approved accounts can be suspended.'; end if;
    if length(trim(coalesce(p_message,''))) < 3 then raise exception 'Give a reason for the suspension.'; end if;
    update accounts set status = 'suspended', admin_message = p_message, reviewed_by = auth.uid(), reviewed_at = now() where user_id = p_user;
  elsif p_decision = 'reopen' then
    if a.status <> 'rejected' then raise exception 'Only rejected registrations can be reopened.'; end if;
    update accounts set status = case when a.verified_at is null then 'unverified' else 'pending' end, admin_message = '' where user_id = p_user;
  else raise exception 'Unknown decision.'; end if;
end $$;

create or replace function public.list_accounts(p_q text default '', p_status text default null, p_limit int default 50, p_offset int default 0) returns jsonb language sql stable set search_path = public, pg_temp as $$
  with f as materialized (select a.user_id, a.roblox_id, a.roblox_username, a.display_name, a.avatar_url, a.verified_at, a.status, a.applicant_message, a.admin_message, a.personnel_id, a.created_at,
      case when a.status = 'pending' and a.verified_at is null then a.verify_code end as phrase,
      p.id as existing_record, coalesce(p.status = 'discharged', false) as returning_member, p.rank_id as last_rank, p.unit_id as last_unit
    from accounts a left join personnel p on p.roblox_id = a.roblox_id
    where (coalesce(p_q,'') = '' or strpos(lower(a.roblox_username), lower(p_q)) > 0 or a.roblox_id::text = p_q) and (p_status is null or a.status = p_status))
  select jsonb_build_object('total', (select count(*) from f), 'rows', coalesce((select jsonb_agg(to_jsonb(x) || jsonb_build_object('roles', coalesce((
      select jsonb_agg(jsonb_build_object('id', ra.id, 'name', r.name, 'level', r.level, 'unit', u.name)) from role_assignments ra join roles r on r.id = ra.role_id left join units u on u.id = ra.unit_id where ra.user_id = x.user_id), '[]')))
    from (select * from f order by created_at desc limit least(p_limit,100) offset p_offset) x), '[]'))
$$;

-- Anyone discharged before this change.
update public.accounts a set status = 'discharged' from public.personnel p where p.id = a.personnel_id and p.status = 'discharged' and a.status = 'approved';

revoke all on function public.reinstate(bigint, text, bigint, bigint), public.request_rejoin(text) from public, anon, authenticated;
grant execute on function public.reinstate(bigint, text, bigint, bigint), public.request_rejoin(text) to authenticated;
