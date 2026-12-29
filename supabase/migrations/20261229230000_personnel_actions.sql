-- Leave, discharge requests, discipline, suspension from duty, vacancies, and checking who has left the Roblox group.
-- These tables cannot be read directly. Everything goes through the functions below, which check permission first.
-- Names are never stored here, only who acted, so permanently deleting someone leaves nothing behind.

insert into public.permissions (key, label, area, sort) values
  ('discharge.support', 'Support discharge requests, and make them for others', 'Personnel', 6),
  ('leave.decide', 'Approve leave', 'Personnel', 7),
  ('discipline.manage', 'Record discipline and suspend people from duty', 'Personnel', 7),
  ('vacancies.manage', 'Post vacancies and choose who gets them', 'Administration', 8);
insert into public.roles (name, description, level, max_grade) values ('Officer Commanding', 'Runs a company: leave, discipline and the first step of discharge requests.', 35, 10) on conflict (name) do nothing;
insert into public.role_permissions select r.id, p.key from public.roles r cross join public.permissions p
  where (p.key in ('discharge.support','leave.decide','discipline.manage','vacancies.manage') and (r.is_system or r.name in ('Headquarters','Regimental Command')))
    or (r.name = 'Regimental Administrator' and p.key in ('leave.decide','vacancies.manage'))
    or (r.name = 'Officer Commanding' and p.key in ('personnel.view','discharge.support','leave.decide','discipline.manage')) on conflict do nothing;

alter table public.settings add column roblox_group_id bigint check (roblox_group_id > 0);

create table public.leave_requests (
  id bigint generated always as identity primary key,
  personnel_id bigint not null references public.personnel(id) on delete cascade,
  starts_on date not null, ends_on date not null, reason text not null default '' check (length(reason) <= 1000),
  status text not null default 'pending' check (status in ('pending','approved','denied','withdrawn')),
  note text not null default '' check (length(note) <= 1000), decided_by uuid, decided_at timestamptz, created_at timestamptz not null default now(),
  check (ends_on >= starts_on and ends_on - starts_on <= 365)
);
create index on public.leave_requests (personnel_id);

create table public.discharge_requests (
  id bigint generated always as identity primary key,
  personnel_id bigint not null references public.personnel(id) on delete cascade,
  reason text not null check (length(reason) between 3 and 1000),
  requested_by uuid,
  on_behalf boolean not null default false,
  -- Chosen by whoever supports it. Command can change it.
  type text check (type in ('honourable','dishonourable','other')),
  -- oc: waiting for the company. co: supported, waiting for command.
  status text not null check (status in ('oc','co','approved','denied','withdrawn')),
  oc_by uuid, oc_note text not null default '' check (length(oc_note) <= 1000), oc_at timestamptz,
  co_by uuid, co_note text not null default '' check (length(co_note) <= 1000), co_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index one_open_discharge on public.discharge_requests (personnel_id) where status in ('oc','co');

create table public.conduct_records (
  id bigint generated always as identity primary key,
  personnel_id bigint not null references public.personnel(id) on delete cascade,
  kind text not null check (kind in ('fine','warning','awol','suspension')),
  -- Whose formal warning it is, lowest first.
  level text check (level in ('platoon','company','rsm','adjutant','co')),
  reason text not null check (length(reason) between 3 and 2000),
  penalty text not null default '' check (length(penalty) <= 300),
  starts_on date not null default current_date,
  ends_on date check (ends_on >= starts_on),
  -- Suspensions: how the investigation is going, and when it has to be finished.
  investigation text not null default '' check (length(investigation) <= 200),
  deadline date,
  -- Warnings: when it will be looked at again.
  review_on date,
  -- Fines need someone else's support, then command's approval, before they count.
  stage text check (stage in ('support','approve','approved','denied')),
  supported_by uuid, approved_by uuid, stage_note text not null default '' check (length(stage_note) <= 1000), decided_at timestamptz,
  issued_by uuid, created_at timestamptz not null default now(),
  -- Lifted early, or withdrawn because it was wrong.
  closed_by uuid, closed_on date, closed_reason text check (length(closed_reason) between 3 and 1000),
  check ((kind = 'warning') = (level is not null) and (kind = 'fine') = (stage is not null))
);
create index on public.conduct_records (personnel_id);

create table public.vacancies (
  id bigint generated always as identity primary key,
  title text not null check (length(title) between 2 and 100),
  unit_id bigint not null references public.units(id),
  appointment_id bigint references public.appointments(id),
  min_rank_id bigint references public.ranks(id),
  details text not null default '' check (length(details) <= 5000),
  closes_on date, open boolean not null default true, created_at timestamptz not null default now()
);
create table public.vacancy_applications (
  id bigint generated always as identity primary key,
  vacancy_id bigint not null references public.vacancies(id) on delete cascade,
  personnel_id bigint not null references public.personnel(id) on delete cascade,
  statement text not null check (length(statement) between 10 and 4000),
  status text not null default 'pending' check (status in ('pending','accepted','rejected','withdrawn')),
  note text not null default '' check (length(note) <= 1000), decided_by uuid, decided_at timestamptz, created_at timestamptz not null default now(),
  unique (vacancy_id, personnel_id)
);
create index on public.vacancy_applications (personnel_id);

-- People on the website who were not in the Roblox group at the last check.
create table public.group_absences (personnel_id bigint primary key references public.personnel(id) on delete cascade, noticed_on date not null default current_date);
create table public.group_check (id int primary key default 1 check (id = 1), checked_at timestamptz);
insert into public.group_check default values;

do $$ declare t text; begin
  foreach t in array array['leave_requests','discharge_requests','conduct_records','vacancies','vacancy_applications','group_absences','group_check'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    if t <> 'group_check' then execute format('create trigger audit after insert or update or delete on public.%I for each row when (app.not_redacting()) execute function app.audit()', t); end if;
  end loop; end $$;

-- ───────────── Helpers ─────────────
create function app.who(u uuid) returns text language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select coalesce(r.abbreviation || ' ', '') || a.roblox_username from accounts a left join personnel p on p.id = a.personnel_id left join ranks r on r.id = p.rank_id where a.user_id = u), case when u is not null then 'A former member' end)
$$;
create function app.covers(p text, p_unit bigint) returns boolean language sql stable security definer set search_path = public, pg_temp as
$$ select app.has_global(p) or p_unit in (select app.scope_units(p)) $$;
-- Name, rank and unit for lists.
create function app.card(p_id bigint) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('name', p.roblox_username, 'avatar_url', p.avatar_url, 'rank_id', p.rank_id, 'rank', r.name, 'unit', u.name) from personnel p join ranks r on r.id = p.rank_id join units u on u.id = p.unit_id where p.id = p_id
$$;
-- Whether the caller could act on this person: right unit, right rank, and not themselves.
create function app.acts_on(p text, p_id bigint) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select app.can(p, x.unit_id, r.grade) and (x.id is distinct from app.my_personnel() or app.is_sysadmin()) from personnel x join ranks r on r.id = x.rank_id where x.id = p_id), false)
$$;
create function app.serving() returns bigint language plpgsql stable security definer set search_path = public, pg_temp as $$
declare me bigint := app.my_personnel();
begin
  perform app.need(app.is_approved());
  if not exists (select 1 from personnel where id = me and status <> 'discharged') then raise exception 'You need an active personnel record first.'; end if;
  return me;
end $$;
create function app.reason(t text) returns text language plpgsql immutable as
$$ begin if length(trim(coalesce(t,''))) < 3 then raise exception 'Give a reason.'; end if; return trim(t); end $$;
create function app.suspended(p_id bigint) returns boolean language sql stable security definer set search_path = public, pg_temp as
$$ select exists (select 1 from conduct_records where personnel_id = p_id and kind = 'suspension' and closed_on is null and starts_on <= current_date and coalesce(ends_on, current_date) >= current_date) $$;

-- While suspended from duty, people cannot book, or apply for anything except a correction to their record.
create function app.not_while_suspended() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.personnel_id = app.my_personnel() and app.suspended(new.personnel_id) then raise exception 'You are suspended from duty, so you cannot do this until the suspension ends.'; end if;
  return new;
end $$;
create trigger not_while_suspended before insert on public.applications for each row when (new.type <> 'amendment') execute function app.not_while_suspended();
create trigger not_while_suspended before insert or update of status on public.course_bookings for each row when (new.status in ('pending','approved')) execute function app.not_while_suspended();
create trigger not_while_suspended before insert or update of status on public.vacancy_applications for each row when (new.status = 'pending') execute function app.not_while_suspended();

-- Leaving closes anything still open.
create function app.close_actions() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update leave_requests set status = 'withdrawn', note = 'Closed on discharge', decided_at = now() where personnel_id = new.id and (status = 'pending' or (status = 'approved' and starts_on > current_date));
  update leave_requests set ends_on = current_date where personnel_id = new.id and status = 'approved' and ends_on > current_date;
  update discharge_requests set status = 'withdrawn' where personnel_id = new.id and status in ('oc','co');
  update conduct_records set stage = 'denied', stage_note = 'Closed on discharge', decided_at = now() where personnel_id = new.id and stage in ('support','approve');
  update vacancy_applications set status = 'withdrawn', note = 'Closed on discharge', decided_at = now() where personnel_id = new.id and status = 'pending';
  update conduct_records set closed_on = current_date, closed_by = auth.uid(), closed_reason = 'Closed on discharge' where personnel_id = new.id and kind = 'suspension' and closed_on is null;
  delete from group_absences where personnel_id = new.id;
  return null;
end $$;
create trigger close_actions after update of status on public.personnel for each row when (new.status = 'discharged' and old.status <> 'discharged') execute function app.close_actions();

-- ───────────── Leave ─────────────
create function app.add_leave(p_id bigint, p_from date, p_to date, p_reason text, p_status text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_from is null or p_to is null then raise exception 'Choose both dates.'; end if;
  if p_to < p_from then raise exception 'The last day is before the first day.'; end if;
  if p_to < current_date then raise exception 'That leave has already finished.'; end if;
  if p_to - p_from > 365 then raise exception 'Leave can be up to a year at a time.'; end if;
  if exists (select 1 from leave_requests where personnel_id = p_id and status in ('pending','approved') and starts_on <= p_to and ends_on >= p_from) then raise exception 'There is already leave booked or requested for some of those days.'; end if;
  insert into leave_requests (personnel_id, starts_on, ends_on, reason, status, decided_by, decided_at)
  values (p_id, p_from, p_to, trim(coalesce(p_reason,'')), p_status, case when p_status = 'approved' then auth.uid() end, case when p_status = 'approved' then now() end);
end $$;
create function public.request_leave(p_from date, p_to date, p_reason text default '') returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare me bigint := app.serving();
begin
  if p_from < current_date then raise exception 'Leave cannot start in the past.'; end if;
  perform 1 from personnel where id = me for update;
  perform app.add_leave(me, p_from, p_to, p_reason, 'pending');
end $$;
-- Staff can record leave for someone who asked another way.
create function public.record_leave(p_id bigint, p_from date, p_to date, p_reason text default '') returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r personnel;
begin
  r := app.guard('leave.decide', p_id);
  if r.status = 'discharged' then raise exception 'This person has been discharged.'; end if;
  perform app.add_leave(p_id, p_from, p_to, p_reason, 'approved');
end $$;
create function public.decide_leave(p_id bigint, p_approve boolean, p_note text default '') returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare l leave_requests;
begin
  select * into l from leave_requests where id = p_id for update;
  perform app.guard('leave.decide', l.personnel_id);
  if l.status <> 'pending' then raise exception 'This request has already been dealt with.'; end if;
  update leave_requests set status = case when p_approve then 'approved' else 'denied' end, note = case when p_approve then trim(coalesce(p_note,'')) else app.reason(p_note) end, decided_by = auth.uid(), decided_at = now() where id = p_id;
end $$;
-- Before it starts this withdraws it. Part-way through, it ends today.
create function public.end_leave(p_id bigint) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare l leave_requests;
begin
  select * into l from leave_requests where id = p_id for update;
  perform app.need(l.id is not null and (l.personnel_id = app.my_personnel() or app.acts_on('leave.decide', l.personnel_id)));
  if l.status not in ('pending','approved') or l.ends_on < current_date then raise exception 'This leave is already over.'; end if;
  if l.status = 'approved' and l.starts_on <= current_date then update leave_requests set ends_on = current_date where id = p_id;
  else update leave_requests set status = 'withdrawn' where id = p_id; end if;
end $$;
-- p_when: open (waiting), current (approved and not finished), or all.
create function public.list_leave(p_when text default 'open') returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(x) - 'decided_by' || app.card(x.personnel_id)), '[]') from (
    select l.*, app.who(l.decided_by) as decided, app.acts_on('leave.decide', l.personnel_id) as can from leave_requests l join personnel p on p.id = l.personnel_id
    where app.covers('leave.decide', p.unit_id) and case p_when when 'open' then l.status = 'pending' when 'current' then l.status = 'approved' and l.ends_on >= current_date else true end
    order by case when p_when = 'all' then l.created_at end desc, l.starts_on, l.id limit 200) x
$$;

-- ───────────── Discharge requests ─────────────
drop function public.discharge(bigint, date, text);
create function public.discharge(p_id bigint, p_date date, p_reason text, p_type text default 'other') returns void language plpgsql security definer set search_path = public, pg_temp as $$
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
  update personnel set status = 'discharged', discharged_on = d, appointment_id = null where id = p_id;
  update units set commander_id = null where commander_id = p_id;
  update applications set status = 'withdrawn', decision_note = 'Closed on discharge', decided_at = now() where personnel_id = p_id and status in ('submitted','info_requested');
  delete from role_assignments where user_id = u;
  update accounts set status = 'discharged', admin_message = '' where user_id = u and status = 'approved';
  perform app.event(p_id, 'discharge', d, case when coalesce(p_type, 'other') = 'other' then 'Discharged' else initcap(p_type) || ' discharge' end, p_reason);
end $$;
revoke all on function public.discharge(bigint, date, text, text) from public, anon, authenticated;
grant execute on function public.discharge(bigint, date, text, text) to authenticated;

-- A member's own request goes to their company first. One made for them has company support already.
create function public.request_discharge(p_reason text, p_person bigint default null, p_type text default null, p_note text default '') returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare who bigint; r personnel; mine boolean;
begin
  mine := p_person is null or p_person is not distinct from app.my_personnel();
  if mine then who := app.serving(); else r := app.guard('discharge.support', p_person); who := r.id; if r.status = 'discharged' then raise exception 'This person has already been discharged.'; end if; end if;
  if exists (select 1 from discharge_requests where personnel_id = who and status in ('oc','co')) then raise exception 'There is already an open discharge request.'; end if;
  if not mine and p_type is null then raise exception 'Choose the type of discharge.'; end if;
  insert into discharge_requests (personnel_id, reason, type, oc_note, requested_by, on_behalf, status, oc_by, oc_at)
  values (who, app.reason(p_reason), case when not mine then p_type end, case when mine then '' else trim(coalesce(p_note,'')) end, auth.uid(), not mine, case when mine then 'oc' else 'co' end, case when not mine then auth.uid() end, case when not mine then now() end);
end $$;
create function public.withdraw_discharge(p_id bigint) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update discharge_requests set status = 'withdrawn' where id = p_id and requested_by = auth.uid() and status in ('oc','co') and app.is_approved();
  perform app.need(found, 'That request can no longer be withdrawn.');
end $$;
-- p_yes supports it at the company step, and discharges them at the command step.
create function public.decide_discharge(p_id bigint, p_yes boolean, p_note text default '', p_type text default null) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare q discharge_requests; n text := case when p_yes then trim(coalesce(p_note,'')) else app.reason(p_note) end;
begin
  select * into q from discharge_requests where id = p_id for update;
  if q.id is not null and q.status not in ('oc','co') then raise exception 'This request has already been dealt with.'; end if;
  if q.status = 'oc' then
    perform app.guard('discharge.support', q.personnel_id);
    if p_yes and p_type is null then raise exception 'Choose the type of discharge.'; end if;
    update discharge_requests set status = case when p_yes then 'co' else 'denied' end, type = case when p_yes then p_type end, oc_by = auth.uid(), oc_note = n, oc_at = now() where id = p_id;
  else
    perform app.guard('personnel.discharge', q.personnel_id);
    perform app.need(q.oc_by is distinct from auth.uid() or app.is_sysadmin(), 'You supported this request, so someone else has to make the final decision.');
    update discharge_requests set status = case when p_yes then 'approved' else 'denied' end, type = coalesce(p_type, q.type), co_by = auth.uid(), co_note = n, co_at = now() where id = p_id;
    if p_yes then perform public.discharge(q.personnel_id, current_date, case when q.on_behalf then 'Requested by their company: ' else 'Own request: ' end || q.reason, coalesce(p_type, q.type)); end if;
  end if;
end $$;
create function public.list_discharges(p_open boolean default true) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(x) - array['requested_by','oc_by','co_by'] || app.card(x.personnel_id)), '[]') from (
    select q.*, app.who(q.requested_by) as requester, app.who(q.oc_by) as oc, app.who(q.co_by) as co, q.requested_by = auth.uid() as made_by_me,
      case q.status when 'oc' then app.acts_on('discharge.support', q.personnel_id) when 'co' then app.acts_on('personnel.discharge', q.personnel_id) and (q.oc_by is distinct from auth.uid() or app.is_sysadmin()) else false end as can
    from discharge_requests q join personnel p on p.id = q.personnel_id
    where (app.covers('discharge.support', p.unit_id) or app.covers('personnel.discharge', p.unit_id)) and (not p_open or q.status in ('oc','co'))
    order by case when p_open then q.created_at end, q.created_at desc limit 200) x
$$;

-- ───────────── Discipline and suspension ─────────────
create function public.add_conduct(p_id bigint, p_kind text, p_reason text, p_penalty text default '', p_from date default null, p_to date default null, p_level text default null,
  p_investigation text default '', p_deadline date default null, p_review_on date default null) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r personnel; f date := coalesce(p_from, current_date);
begin
  r := app.guard('discipline.manage', p_id);
  if r.status = 'discharged' then raise exception 'This person has been discharged.'; end if;
  if p_deadline < f or p_review_on < f then raise exception 'That date is before it starts.'; end if;
  if p_kind = 'warning' then
    if p_level is null then raise exception 'Choose whose warning it is.'; end if;
    -- Battalion-level warnings need command access, the same people who can discharge.
    perform app.need(p_level in ('platoon','company') or app.can('personnel.discharge', r.unit_id), 'Only command can record an RSM, Adjutant or CO warning.');
  end if;
  if p_kind = 'suspension' then
    if p_to < f then raise exception 'The last day is before the first day.'; end if;
    if p_to < current_date then raise exception 'That suspension has already finished.'; end if;
    if exists (select 1 from conduct_records where personnel_id = p_id and kind = 'suspension' and closed_on is null and coalesce(ends_on, 'infinity') >= f and starts_on <= coalesce(p_to, 'infinity')) then raise exception 'They already have a suspension covering those dates.'; end if;
  elsif f > current_date then raise exception 'The date cannot be in the future.'; end if;
  insert into conduct_records (personnel_id, kind, level, reason, penalty, starts_on, ends_on, investigation, deadline, review_on, stage, issued_by) values (p_id, p_kind, case when p_kind = 'warning' then p_level end, app.reason(p_reason), trim(coalesce(p_penalty,'')), f, case when p_kind = 'suspension' then p_to end,
    case when p_kind = 'suspension' then trim(coalesce(p_investigation,'')) else '' end, case when p_kind = 'suspension' then p_deadline end, case when p_kind = 'warning' then p_review_on end, case when p_kind = 'fine' then 'support' end, auth.uid());
end $$;
-- Keeps the investigation up to date while someone is suspended.
create function public.update_suspension(p_id bigint, p_investigation text, p_deadline date default null, p_to date default null) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare c conduct_records;
begin
  select * into c from conduct_records where id = p_id for update;
  perform app.guard('discipline.manage', c.personnel_id);
  if c.kind <> 'suspension' or c.closed_on is not null or c.ends_on < current_date then raise exception 'This suspension is over.'; end if;
  if p_to < current_date then raise exception 'To end it now, lift the suspension instead.'; end if;
  if p_to < c.starts_on or p_deadline < c.starts_on then raise exception 'That date is before it starts.'; end if;
  update conduct_records set investigation = trim(coalesce(p_investigation,'')), deadline = p_deadline, ends_on = p_to where id = p_id;
end $$;
-- A fine is raised by one person, supported by a second and approved by command. Nobody can do two of the three.
create function public.decide_fine(p_id bigint, p_yes boolean, p_note text default '') returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare c conduct_records; n text := case when p_yes then trim(coalesce(p_note,'')) else app.reason(p_note) end;
begin
  select * into c from conduct_records where id = p_id for update;
  perform app.guard(case when c.stage = 'approve' then 'personnel.discharge' else 'discipline.manage' end, c.personnel_id);
  if c.stage is null or c.stage not in ('support','approve') or c.closed_on is not null then raise exception 'This fine has already been dealt with.'; end if;
  perform app.need(app.is_sysadmin() or auth.uid() is distinct from c.issued_by and auth.uid() is distinct from c.supported_by, 'You have already acted on this fine, so someone else has to do this step.');
  if c.stage = 'support' and p_yes then update conduct_records set stage = 'approve', supported_by = auth.uid() where id = p_id;
  else update conduct_records set stage = case when p_yes then 'approved' else 'denied' end, approved_by = auth.uid(), stage_note = n, decided_at = now() where id = p_id; end if;
end $$;
create function public.close_conduct(p_id bigint, p_reason text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare c conduct_records;
begin
  select * into c from conduct_records where id = p_id for update;
  perform app.guard('discipline.manage', c.personnel_id);
  if c.closed_on is not null or c.stage = 'denied' then raise exception 'This has already been closed.'; end if;
  if c.ends_on < current_date then raise exception 'This suspension has already finished.'; end if;
  update conduct_records set closed_on = current_date, closed_by = auth.uid(), closed_reason = app.reason(p_reason) where id = p_id;
end $$;
create function app.conduct_row(c public.conduct_records) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select to_jsonb(c) - array['issued_by','closed_by','supported_by','approved_by'] || jsonb_build_object('supported', app.who(c.supported_by), 'approved', app.who(c.approved_by),
    'issued', app.who(c.issued_by), 'closed', app.who(c.closed_by),
    'state', case when c.closed_on is not null then case when c.kind = 'suspension' then 'lifted' else 'withdrawn' end when c.kind = 'fine' then c.stage when c.kind <> 'suspension' then null when c.starts_on > current_date then 'upcoming' when c.ends_on < current_date then 'finished' else 'suspended' end)
$$;
create function app.decides_fine(c public.conduct_records) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select c.stage in ('support','approve') and c.closed_on is null and app.acts_on(case when c.stage = 'approve' then 'personnel.discharge' else 'discipline.manage' end, c.personnel_id)
    and (app.is_sysadmin() or auth.uid() is distinct from c.issued_by and auth.uid() is distinct from c.supported_by)
$$;
create function public.list_conduct(p_person bigint default null, p_kind text default null) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(app.conduct_row(x) || app.card(x.personnel_id) || jsonb_build_object('can', app.acts_on('discipline.manage', x.personnel_id), 'can_decide', app.decides_fine(x))), '[]') from (
    select c.* from conduct_records c join personnel p on p.id = c.personnel_id
    where app.covers('discipline.manage', p.unit_id) and (p_person is null or c.personnel_id = p_person) and (p_kind is null or c.kind = p_kind) order by c.created_at desc limit 200) x
$$;

-- What a member can see about themselves. Fines stay hidden until they are approved.
create function public.my_actions() returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('suspended', app.suspended(me.id),
    'leave', coalesce((select jsonb_agg(to_jsonb(l) - 'decided_by' || jsonb_build_object('decided', app.who(l.decided_by)) order by l.created_at desc) from leave_requests l where l.personnel_id = me.id), '[]'),
    'discharge', coalesce((select jsonb_agg(to_jsonb(q) - array['requested_by','oc_by','co_by'] || jsonb_build_object('oc', app.who(q.oc_by), 'co', app.who(q.co_by), 'made_by_me', q.requested_by = auth.uid()) order by q.created_at desc) from discharge_requests q where q.personnel_id = me.id), '[]'),
    'conduct', coalesce((select jsonb_agg(app.conduct_row(c) order by c.created_at desc) from conduct_records c where c.personnel_id = me.id and (c.stage is null or c.stage = 'approved')), '[]'))
  from (select app.my_personnel() as id) me
$$;

-- ───────────── Vacancies ─────────────
create function public.save_vacancy(p_id bigint, p_title text, p_unit bigint, p_appointment bigint default null, p_min_rank bigint default null, p_details text default '', p_closes_on date default null, p_open boolean default true) returns bigint language plpgsql security definer set search_path = public, pg_temp as $$
declare v vacancies; rid bigint := p_id;
begin
  if p_id is not null then select * into v from vacancies where id = p_id for update; perform app.need(v.id is not null and app.can('vacancies.manage', v.unit_id)); end if;
  if not exists (select 1 from units where id = p_unit) then raise exception 'Choose a unit.'; end if;
  perform app.need(app.can('vacancies.manage', p_unit), 'You can only post vacancies for units you manage.');
  if length(trim(coalesce(p_title,''))) < 2 then raise exception 'Give the vacancy a name.'; end if;
  if p_closes_on < current_date and p_closes_on is distinct from v.closes_on then raise exception 'The closing date is in the past.'; end if;
  if p_id is null then insert into vacancies (title, unit_id, appointment_id, min_rank_id, details, closes_on, open) values (trim(p_title), p_unit, p_appointment, p_min_rank, trim(coalesce(p_details,'')), p_closes_on, coalesce(p_open, true)) returning id into rid;
  else update vacancies set title = trim(p_title), unit_id = p_unit, appointment_id = p_appointment, min_rank_id = p_min_rank, details = trim(coalesce(p_details,'')), closes_on = p_closes_on, open = coalesce(p_open, true) where id = p_id; end if;
  return rid;
end $$;
create function public.apply_vacancy(p_id bigint, p_statement text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare me bigint := app.serving(); v vacancies; a vacancy_applications;
begin
  select * into v from vacancies where id = p_id for share;
  if v.id is null or not v.open or v.closes_on < current_date then raise exception 'This vacancy is closed.'; end if;
  if app.my_grade() < coalesce((select grade from ranks where id = v.min_rank_id), 0) then raise exception 'You need to be % or above to apply.', (select name from ranks where id = v.min_rank_id); end if;
  if length(trim(coalesce(p_statement,''))) < 10 then raise exception 'Write at least a sentence about why you should get it.'; end if;
  select * into a from vacancy_applications where vacancy_id = p_id and personnel_id = me;
  if a.status = 'pending' then raise exception 'You have already applied.'; end if;
  if a.status in ('accepted','rejected') then raise exception 'A decision has already been made on your application.'; end if;
  insert into vacancy_applications (vacancy_id, personnel_id, statement) values (p_id, me, trim(p_statement))
    on conflict (vacancy_id, personnel_id) do update set statement = excluded.statement, status = 'pending', note = '', created_at = now();
end $$;
create function public.withdraw_vacancy_application(p_id bigint) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update vacancy_applications set status = 'withdrawn' where vacancy_id = p_id and personnel_id = app.my_personnel() and status = 'pending';
  perform app.need(found, 'That application can no longer be withdrawn.');
end $$;
-- p_post also moves them into the unit and appointment, which needs permission to transfer.
create function public.decide_vacancy(p_id bigint, p_accept boolean, p_note text default '', p_post boolean default false, p_close boolean default false) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare a vacancy_applications; v vacancies; ap bigint;
begin
  select * into a from vacancy_applications where id = p_id for update; select * into v from vacancies where id = a.vacancy_id for update;
  perform app.need(a.id is not null and app.can('vacancies.manage', v.unit_id));
  perform app.need(a.personnel_id is distinct from app.my_personnel() or app.is_sysadmin(), 'You cannot decide your own application.');
  if a.status <> 'pending' then raise exception 'This application has already been dealt with.'; end if;
  update vacancy_applications set status = case when p_accept then 'accepted' else 'rejected' end, note = case when p_accept then trim(coalesce(p_note,'')) else app.reason(p_note) end, decided_by = auth.uid(), decided_at = now() where id = p_id;
  if p_accept and p_post then
    select appointment_id into ap from personnel where id = a.personnel_id;
    perform public.change_posting(a.personnel_id, v.unit_id, coalesce(v.appointment_id, ap), current_date, 'Vacancy: ' || v.title);
  end if;
  if p_accept and p_close then update vacancies set open = false where id = v.id; end if;
end $$;
create function app.vacancy_row(v public.vacancies) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select to_jsonb(v) || jsonb_build_object('unit', (select name from units where id = v.unit_id), 'appointment', (select name from appointments where id = v.appointment_id), 'min_rank', (select name from ranks where id = v.min_rank_id),
    'taking', v.open and coalesce(v.closes_on, current_date) >= current_date, 'manages', app.can('vacancies.manage', v.unit_id),
    'mine', (select to_jsonb(a) - 'decided_by' from vacancy_applications a where a.vacancy_id = v.id and a.personnel_id = app.my_personnel()),
    'waiting', case when app.can('vacancies.manage', v.unit_id) then (select count(*) from vacancy_applications a where a.vacancy_id = v.id and a.status = 'pending') end)
$$;
create function public.list_vacancies(p_open boolean default true) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(app.vacancy_row(x)), '[]') from (select v.* from vacancies v
    where app.is_approved() and (v.open and coalesce(v.closes_on, current_date) >= current_date) = p_open order by v.created_at desc limit 200) x
$$;
create function public.vacancy(p_id bigint) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select app.vacancy_row(v) || jsonb_build_object('applicants', case when app.can('vacancies.manage', v.unit_id) then coalesce((select jsonb_agg(to_jsonb(a) - 'decided_by' || app.card(a.personnel_id) || jsonb_build_object('decided', app.who(a.decided_by), 'can', a.personnel_id is distinct from app.my_personnel() or app.is_sysadmin()) order by a.created_at)
    from vacancy_applications a where a.vacancy_id = v.id and a.status <> 'withdrawn'), '[]') end)
  from vacancies v where v.id = p_id and app.is_approved()
$$;

-- ───────────── Who has left the Roblox group ─────────────
create function public.list_absences() returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select case when app.has_global('personnel.discharge') or exists (select 1 from app.scope_units('personnel.discharge')) then jsonb_build_object(
    'group_id', (select roblox_group_id from settings), 'checked_at', (select checked_at from group_check),
    'people', coalesce((select jsonb_agg(to_jsonb(x) || app.card(x.personnel_id) order by x.noticed_on, x.personnel_id) from (
      select g.* from group_absences g join personnel p on p.id = g.personnel_id where p.status <> 'discharged' and app.covers('personnel.discharge', p.unit_id)) x), '[]')) end
$$;
-- Called only by the Roblox server function, which passes on who asked.
create function public.svc_group_targets(p_user uuid) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform app.need(exists (select 1 from accounts a join role_assignments ra on ra.user_id = a.user_id join role_permissions rp on rp.role_id = ra.role_id where a.user_id = p_user and a.status = 'approved' and rp.permission in ('personnel.discharge','system.manage')));
  if (select roblox_group_id from settings) is null then raise exception 'Add your Roblox group ID in Settings first.'; end if;
  return jsonb_build_object('group_id', (select roblox_group_id from settings), 'people', coalesce((select jsonb_agg(roblox_id) from personnel where status <> 'discharged'), '[]'));
end $$;
-- p_checked is everyone looked up, so people added while the check ran are left alone.
create function public.svc_save_group_check(p_checked bigint[], p_absent bigint[]) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from group_absences g using personnel p where p.id = g.personnel_id and p.roblox_id = any(p_checked) and not p.roblox_id = any(p_absent);
  insert into group_absences (personnel_id) select id from personnel where status <> 'discharged' and roblox_id = any(p_absent) on conflict do nothing;
  update group_check set checked_at = now();
end $$;

-- Waiting for the caller's attention.
create function public.action_summary() returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'leave', (select count(*) from leave_requests where status = 'pending' and app.acts_on('leave.decide', personnel_id)),
    'discharges', (select count(*) from jsonb_array_elements(public.list_discharges(true)) x where (x->>'can')::boolean),
    'fines', (select count(*) from conduct_records c where c.stage in ('support','approve') and app.decides_fine(c)),
    'vacancies', (select count(*) from vacancy_applications a join vacancies v on v.id = a.vacancy_id where a.status = 'pending' and app.can('vacancies.manage', v.unit_id)),
    'absent', coalesce(jsonb_array_length(public.list_absences()->'people'), 0))
$$;

revoke all on function app.who(uuid), app.covers(text, bigint), app.card(bigint), app.acts_on(text, bigint), app.serving(), app.reason(text), app.suspended(bigint), app.not_while_suspended(), app.close_actions(),
  app.add_leave(bigint, date, date, text, text), app.conduct_row(public.conduct_records), app.decides_fine(public.conduct_records), app.vacancy_row(public.vacancies) from public;
do $$ declare f text; begin
  foreach f in array array['request_leave(date,date,text)','record_leave(bigint,date,date,text)','decide_leave(bigint,boolean,text)','end_leave(bigint)','list_leave(text)','request_discharge(text,bigint,text,text)','update_suspension(bigint,text,date,date)','decide_fine(bigint,boolean,text)','withdraw_discharge(bigint)',
    'decide_discharge(bigint,boolean,text,text)','list_discharges(boolean)','add_conduct(bigint,text,text,text,date,date,text,text,date,date)','close_conduct(bigint,text)','list_conduct(bigint,text)','my_actions()','save_vacancy(bigint,text,bigint,bigint,bigint,text,date,boolean)',
    'apply_vacancy(bigint,text)','withdraw_vacancy_application(bigint)','decide_vacancy(bigint,boolean,text,boolean,boolean)','list_vacancies(boolean)','vacancy(bigint)','list_absences()','action_summary()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['svc_group_targets(uuid)','svc_save_group_check(bigint[],bigint[])'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop; end $$;
