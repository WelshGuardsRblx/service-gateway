-- Basic access, for people still in training. Tick it on a rank in Structure. While someone holds that rank and has no staff
-- role, they only get their own record, career, training, the calendar, leave and discharge, the chain of command, personalities
-- and publications. It lifts by itself when they are promoted. The rules are here in the database, not only in the menu.

alter table public.ranks add column basic_access boolean not null default false;
update public.ranks set basic_access = true where name ~* '\m(recruit|officer cadet)\M';

create function app.basic() returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from accounts a join personnel p on p.id = a.personnel_id join ranks r on r.id = p.rank_id where a.user_id = auth.uid() and r.basic_access and not exists (select 1 from role_assignments ra where ra.user_id = a.user_id))
$$;
revoke all on function app.basic() from public;
grant execute on function app.basic() to authenticated;

-- Adds to the rules already on each table, so both have to be met.
do $$ declare t text; begin
  foreach t in array array['announcements','links','course_events','course_requirements','course_pass_roles','course_files'] loop
    execute format('create policy full_access on public.%I as restrictive for select to authenticated using (not (select app.basic()))', t); end loop; end $$;
create policy course_files_full_access on storage.objects as restrictive for select to authenticated using (bucket_id <> 'course-files' or not (select app.basic()));

create function app.not_with_basic() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.personnel_id = app.my_personnel() and app.basic() then raise exception 'You cannot do this until you have finished your initial training.' using errcode = '42501'; end if;
  return new;
end $$;
revoke all on function app.not_with_basic() from public;
do $$ declare t text; begin
  foreach t in array array['applications','course_bookings','vacancy_applications'] loop execute format('create trigger not_with_basic before insert on public.%I for each row execute function app.not_with_basic()', t); end loop; end $$;
create trigger not_with_basic_again before update of status on public.course_bookings for each row when (new.status in ('pending','approved') and old.status not in ('pending','approved')) execute function app.not_with_basic();

-- Otherwise unchanged. The calendar still lists what is on, but the event pages are closed.
create or replace function public.me() returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'settings', (select to_jsonb(s) - 'id' from settings s),
    'account', (select to_jsonb(a) from accounts a where user_id = auth.uid()),
    'basic', app.basic(),
    'level', app.max_level(auth.uid()),
    'roles', coalesce((select jsonb_agg(jsonb_build_object('name', r.name, 'unit', u.name)) from role_assignments ra join roles r on r.id = ra.role_id left join units u on u.id = ra.unit_id where ra.user_id = auth.uid()), '[]'),
    'permissions', case when app.is_approved() then coalesce((select jsonb_object_agg(permission, g) from (
        select rp.permission, bool_or(ra.unit_id is null) g from role_assignments ra join role_permissions rp on rp.role_id = ra.role_id where ra.user_id = auth.uid() group by 1) x), '{}') else '{}' end)
$$;
create or replace function public.directory(p_q text default '', p_unit bigint default null, p_limit int default 50, p_offset int default 0) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  with f as materialized (select p.id, p.roblox_id, p.roblox_username, p.display_name, p.avatar_url, r.name as rank_name, r.abbreviation as rank_abbr, r.grade, u.name as unit_name, a.name as appointment_name
    from personnel p join ranks r on r.id = p.rank_id join units u on u.id = p.unit_id left join appointments a on a.id = p.appointment_id
    where app.is_approved() and not (select app.basic()) and p.status <> 'discharged' and (coalesce(p_q,'') = '' or strpos(lower(p.roblox_username), lower(p_q)) > 0 or strpos(lower(coalesce(a.name,'')), lower(p_q)) > 0)
      and (p_unit is null or p.unit_id in (select app.subtree(p_unit))))
  select jsonb_build_object('total', (select count(*) from f), 'rows', coalesce((select jsonb_agg(to_jsonb(x)) from (select * from f order by grade desc, lower(roblox_username) limit least(p_limit,100) offset p_offset) x), '[]'))
$$;
create or replace function public.course_event(p_id bigint) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select to_jsonb(e) || jsonb_build_object(
    'unit', app.unit_name(e.unit_id), 'director', r.abbreviation || ' ' || p.roblox_username, 'runs', x.runs, 'started', e.starts_at <= now(),
    'taken', (select count(*) from course_bookings b where b.event_id = e.id and b.status in ('approved','passed','failed')),
    'checks', app.course_checks(e.id, app.my_personnel()),
    'requirements', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'course_id', course_id, 'rank_id', rank_id, 'days', days) order by id) from course_requirements where event_id = e.id), '[]'),
    'pass_role', (select ro.name from course_pass_roles c join roles ro on ro.id = c.role_id where c.course_id = e.course_id),
    'mine', (select to_jsonb(b) - 'decided_by' from course_bookings b where b.event_id = e.id and b.personnel_id = app.my_personnel()),
    'bookings', case when x.runs then coalesce((select jsonb_agg(to_jsonb(b) - 'decided_by' || jsonb_build_object('name', pp.roblox_username, 'avatar_url', pp.avatar_url, 'rank_id', pp.rank_id, 'rank', rr.name, 'unit', u.name) order by b.requested_at, b.id)
      from course_bookings b join personnel pp on pp.id = b.personnel_id join ranks rr on rr.id = pp.rank_id join units u on u.id = pp.unit_id where b.event_id = e.id), '[]') end)
  from course_events e cross join lateral (select app.runs_event(e.id) as runs) x left join personnel p on p.id = e.director_id left join ranks r on r.id = p.rank_id
  where e.id = p_id and app.is_approved() and not (select app.basic())
$$;
create or replace function public.list_vacancies(p_open boolean default true) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(app.vacancy_row(x)), '[]') from (select v.* from vacancies v
    where app.is_approved() and not (select app.basic()) and (v.open and coalesce(v.closes_on, current_date) >= current_date) = p_open order by v.created_at desc limit 200) x
$$;
create or replace function public.vacancy(p_id bigint) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select app.vacancy_row(v) || jsonb_build_object('applicants', case when app.can('vacancies.manage', v.unit_id) then coalesce((select jsonb_agg(to_jsonb(a) - 'decided_by' || app.card(a.personnel_id) || jsonb_build_object('decided', app.who(a.decided_by), 'can', a.personnel_id is distinct from app.my_personnel() or app.is_sysadmin()) order by a.created_at)
    from vacancy_applications a where a.vacancy_id = v.id and a.status <> 'withdrawn'), '[]') end)
  from vacancies v where v.id = p_id and app.is_approved() and not (select app.basic())
$$;
create or replace function public.list_course_events(p_when text default 'upcoming', p_type text default null, p_from timestamptz default null, p_to timestamptz default null) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (
    select e.id, e.course_id, coalesce(e.title, c.name) as name, coalesce(e.category, c.kind) as category, e.starts_at, e.minutes, e.location, e.places, e.booking, e.bookings_open, e.image_path, u.name as unit,
      left(coalesce(nullif(e.details, ''), c.description, ''), 180) as summary, e.cancelled_reason is not null as cancelled, r.abbreviation || ' ' || p.roblox_username as director,
      (select count(*) from course_bookings b where b.event_id = e.id and b.status in ('approved','passed','failed')) as taken, m.status as my_status, x.runs,
      case when x.runs and e.cancelled_reason is null then (select count(*) from course_bookings b where b.event_id = e.id and (b.status = 'pending' and e.starts_at > now() or b.status = 'approved' and e.starts_at <= now() and e.course_id is not null)) end as waiting
    from course_events e cross join lateral (select app.runs_event(e.id) as runs, e.starts_at + make_interval(mins => coalesce(e.minutes, 0)) as ends) x
    left join courses c on c.id = e.course_id left join units u on u.id = e.unit_id left join personnel p on p.id = e.director_id left join ranks r on r.id = p.rank_id
    left join course_bookings m on m.event_id = e.id and m.personnel_id = app.my_personnel()
    where app.is_approved() and (p_when = 'range' or not (select app.basic())) and (p_type is null or (p_type = 'course') = (e.course_id is not null))
      and case p_when
        when 'mine' then m.id is not null
        when 'past' then x.ends <= now() and (e.cancelled_reason is null or x.runs)
        when 'range' then e.starts_at < p_to and (x.ends > p_from or e.starts_at >= p_from) and (e.cancelled_reason is null or x.runs or m.status in ('pending','approved'))
        else x.ends > now() and (e.cancelled_reason is null or x.runs or m.status in ('pending','approved')) end
    order by case when p_when in ('upcoming','range') then e.starts_at end, e.starts_at desc limit 300) x
$$;

-- Rank-restricted publications stay closed to them whatever grade number their rank was given, and finishing training is always a promotion.
create or replace function app.my_grade() returns int language sql stable security definer set search_path = public, pg_temp as
$$ select case when app.basic() then 0 else coalesce((select r.grade from personnel p join ranks r on r.id = p.rank_id where p.id = app.my_personnel() and p.status <> 'discharged'), 0) end $$;
create or replace function public.change_rank(p_id bigint, p_rank bigint, p_date date default null, p_note text default '') returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r personnel; o ranks; n ranks;
begin
  r := app.guard('personnel.promote', p_id);
  if r.status = 'discharged' then raise exception 'This person has been discharged.'; end if;
  select * into o from ranks where id = r.rank_id; select * into n from ranks where id = p_rank;
  if n.id is null or n.id = o.id then raise exception 'Choose a different rank.'; end if;
  if p_date > current_date then raise exception 'The date cannot be in the future.'; end if;
  perform app.need(app.can('personnel.promote', r.unit_id, n.grade), 'Your role cannot award that rank.');
  update personnel set rank_id = n.id, rank_since = coalesce(p_date, current_date) where id = p_id;
  perform app.event(p_id, case when n.grade > o.grade or (o.basic_access and not n.basic_access) then 'promotion' else 'demotion' end, p_date, o.name || ' to ' || n.name, p_note);
end $$;
-- Room for a rank below Private.
alter table public.ranks drop constraint ranks_grade_check, add constraint ranks_grade_check check (grade between 0 and 99);
alter table public.documents drop constraint documents_min_grade_check, add constraint documents_min_grade_check check (min_grade between 0 and 99);
alter table public.roles drop constraint roles_max_grade_check, add constraint roles_max_grade_check check (max_grade between 0 and 99);
