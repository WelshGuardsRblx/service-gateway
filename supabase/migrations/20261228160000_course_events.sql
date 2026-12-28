-- Course events: a dated run of a course that people book on to.
-- The course director sets the pre-requisites. Anyone who does not meet them is denied automatically;
-- everyone else waits for the director. Passing records the qualification and can give an access role.

insert into public.permissions (key, label, area, sort) values ('courses.direct', 'Direct courses: run course events and pass or fail people', 'Personnel', 7);
insert into public.roles (name, description, level) values ('Course Director', 'Runs course events and passes or fails the people on them.', 30) on conflict (name) do nothing;
insert into public.role_permissions select id, 'courses.direct' from public.roles
  where is_system or name in ('Headquarters', 'Regimental Command', 'Course Director') on conflict do nothing;

create table public.course_events (
  id bigint generated always as identity primary key,
  course_id bigint not null references public.courses(id),
  director_id bigint references public.personnel(id) on delete set null,
  starts_at timestamptz not null,
  minutes int check (minutes between 5 and 20160),
  location text not null default '' check (length(location) <= 200),
  places int check (places between 1 and 500),
  details text not null default '' check (length(details) <= 5000),
  bookings_open boolean not null default true,
  cancelled_reason text check (length(cancelled_reason) between 3 and 500),
  created_at timestamptz not null default now()
);
create index on public.course_events (starts_at);

create table public.course_requirements (
  id bigint generated always as identity primary key,
  event_id bigint not null references public.course_events(id) on delete cascade,
  kind text not null check (kind in ('course','rank','days_in_rank','days_in_service')),
  course_id bigint references public.courses(id),
  rank_id bigint references public.ranks(id),
  days int check (days between 1 and 10000),
  check ((kind = 'course') = (course_id is not null) and (kind = 'rank') = (rank_id is not null) and (kind in ('days_in_rank','days_in_service')) = (days is not null))
);
create index on public.course_requirements (event_id);

create table public.course_bookings (
  id bigint generated always as identity primary key,
  event_id bigint not null references public.course_events(id) on delete cascade,
  personnel_id bigint not null references public.personnel(id) on delete cascade,
  status text not null check (status in ('pending','approved','denied','withdrawn','passed','failed')),
  auto_denied boolean not null default false,
  message text not null default '' check (length(message) <= 1000),
  note text not null default '' check (length(note) <= 1000),
  decided_by uuid,
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  -- What passing created, so a mistake can be undone exactly.
  training_record_id bigint references public.training_records(id) on delete set null,
  role_assignment_id bigint references public.role_assignments(id) on delete set null,
  unique (event_id, personnel_id)
);
create index on public.course_bookings (personnel_id);

create table public.course_files (
  id bigint generated always as identity primary key,
  event_id bigint not null references public.course_events(id) on delete cascade,
  title text not null check (length(title) between 1 and 150),
  path text not null unique check (path ~ '^[0-9]+/[A-Za-z0-9._-]{1,150}$'),
  audience text not null default 'approved' check (audience in ('approved','everyone')),
  created_at timestamptz not null default now()
);
create index on public.course_files (event_id);

-- Access role given on passing. Kept apart from courses so it cannot be set through the general editor.
create table public.course_pass_roles (
  course_id bigint primary key references public.courses(id) on delete cascade,
  role_id bigint not null references public.roles(id) on delete cascade,
  whole_organisation boolean not null default false
);

do $$ declare t text; begin
  foreach t in array array['course_events','course_requirements','course_bookings','course_files','course_pass_roles'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create trigger audit after insert or update or delete on public.%I for each row when (app.not_redacting()) execute function app.audit()', t);
  end loop; end $$;

-- ───────────── Who can do what ─────────────
create function app.is_course_director() returns boolean language sql stable security definer set search_path = public, pg_temp as
$$ select app.has_global('courses.direct') or exists (select 1 from app.scope_units('courses.direct')) $$;
-- People who manage the organisation's structure can step in on any event.
create function app.manages_courses() returns boolean language sql stable security definer set search_path = public, pg_temp as
$$ select app.has_global('structure.manage') and app.has_global('courses.direct') $$;
create function app.runs_event(p_event bigint) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from course_events where id = p_event and (app.manages_courses() or (director_id = app.my_personnel() and app.is_course_director())))
$$;
create function app.has_place(p_event bigint) returns boolean language sql stable security definer set search_path = public, pg_temp as
$$ select exists (select 1 from course_bookings where event_id = p_event and personnel_id = app.my_personnel() and status in ('approved','passed','failed')) $$;

create policy read_approved on public.course_events for select to authenticated using ((select app.is_approved()));
create policy read_approved on public.course_requirements for select to authenticated using ((select app.is_approved()));
create policy read_approved on public.course_pass_roles for select to authenticated using ((select app.is_approved()));
create policy read_bookings on public.course_bookings for select to authenticated using (personnel_id = (select app.my_personnel()) or app.runs_event(event_id));
create policy read_files on public.course_files for select to authenticated using (
  (select app.is_approved()) and (audience = 'everyone' or app.has_place(event_id) or app.runs_event(event_id)));

-- ───────────── Uploaded documents ─────────────
-- A private store. Files are named <event number>/<file>, and only that event's director can add or remove them.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('course-files', 'course-files', false, 10485760, array[
  'application/pdf','image/png','image/jpeg','image/webp','text/plain','application/msword','application/vnd.ms-excel','application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.openxmlformats-officedocument.presentationml.presentation'])
  on conflict (id) do nothing;
create function app.course_folder(p_path text) returns bigint language sql immutable as
$$ select case when p_path ~ '^[0-9]{1,15}/[A-Za-z0-9._-]{1,150}$' then split_part(p_path, '/', 1)::bigint end $$;
create function app.reads_course_file(p_path text) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select app.is_approved() and (app.runs_event(app.course_folder(p_path)) or exists (select 1 from course_files f where f.path = p_path and (f.audience = 'everyone' or app.has_place(f.event_id))))
$$;
create policy course_files_read on storage.objects for select to authenticated using (bucket_id = 'course-files' and app.reads_course_file(name));
create policy course_files_add on storage.objects for insert to authenticated with check (bucket_id = 'course-files' and app.runs_event(app.course_folder(name)));
create policy course_files_remove on storage.objects for delete to authenticated using (bucket_id = 'course-files' and app.runs_event(app.course_folder(name)));

-- ───────────── Pre-requisites ─────────────
-- Qualifications must still be in date on the day of the course.
create function app.course_checks(p_event bigint, p_person bigint) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('label', label, 'met', met) order by sort, id), '[]') from (
    select q.id, case q.kind when 'rank' then 1 when 'course' then 2 else 3 end as sort,
      case q.kind when 'rank' then k.name || ' or above' when 'course' then 'Holds ' || c.name when 'days_in_rank' then q.days || ' days in current rank' else q.days || ' days of service' end as label,
      coalesce(p.id is not null and case q.kind
        when 'rank' then p.grade >= k.grade
        when 'course' then exists (select 1 from training_records t where t.personnel_id = p.id and t.course_id = q.course_id
          and (t.expires_on is null or t.expires_on >= greatest(current_date, (e.starts_at at time zone 'Europe/London')::date)))
        when 'days_in_rank' then current_date - p.rank_since >= q.days
        else current_date - p.service_from >= q.days end, false) as met
    from course_requirements q join course_events e on e.id = q.event_id left join personnel_view p on p.id = p_person
    left join courses c on c.id = q.course_id left join ranks k on k.id = q.rank_id where q.event_id = p_event) x
$$;
-- What someone is missing, or null if they meet everything.
create function app.course_shortfall(p_event bigint, p_person bigint) returns text language sql stable security definer set search_path = public, pg_temp as
$$ select 'Does not meet the pre-requisites: ' || string_agg(x->>'label', '; ') from jsonb_array_elements(app.course_checks(p_event, p_person)) x where not (x->>'met')::boolean having count(*) > 0 $$;

-- ───────────── Running an event ─────────────
-- A course that gives a role may only be run by someone above that role, the same rule as giving it by hand.
create function app.need_pass_level(p_course bigint, p_level int, p_admin boolean) returns void language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r roles;
begin
  select x.* into r from course_pass_roles c join roles x on x.id = c.role_id where c.course_id = p_course;
  perform app.need(r.id is null or p_admin or r.level < p_level, 'Passing this course gives the ' || r.name || ' role, so its director needs a role with a higher level than that.');
end $$;

create function public.course_directors() returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', r.abbreviation || ' ' || p.roblox_username) order by r.grade desc, lower(p.roblox_username)), '[]')
  from personnel p join ranks r on r.id = p.rank_id join accounts a on a.personnel_id = p.id
  where app.is_course_director() and a.status = 'approved' and p.status <> 'discharged'
    and exists (select 1 from role_assignments ra join role_permissions rp on rp.role_id = ra.role_id where ra.user_id = a.user_id and rp.permission = 'courses.direct')
$$;

create function public.save_course_event(p_id bigint, p_course bigint, p_starts_at timestamptz, p_minutes int default null, p_location text default '', p_places int default null,
  p_details text default '', p_bookings_open boolean default true, p_director bigint default null, p_requirements jsonb default '[]') returns bigint language plpgsql security definer set search_path = public, pg_temp as $$
declare e course_events; dir bigint; du uuid; rid bigint := p_id;
begin
  if p_id is null then perform app.need(app.is_course_director());
  else
    select * into e from course_events where id = p_id for update;
    perform app.need(e.id is not null and app.runs_event(p_id));
    if e.cancelled_reason is not null then raise exception 'This event has been cancelled.'; end if;
  end if;
  if not exists (select 1 from courses where id = p_course) then raise exception 'Choose a course.'; end if;
  if p_starts_at is null then raise exception 'Choose a date and time.'; end if;
  if p_starts_at is distinct from e.starts_at and p_starts_at <= now() then raise exception 'Choose a date and time in the future.'; end if;
  if p_id is not null then
    if p_course <> e.course_id and exists (select 1 from course_bookings where event_id = p_id) then raise exception 'People have already booked, so the course cannot be changed. Cancel this event and create another.'; end if;
    if p_starts_at <> e.starts_at and exists (select 1 from course_bookings where event_id = p_id and status in ('passed','failed')) then raise exception 'Results have been recorded, so the date cannot be changed.'; end if;
    if p_places < (select count(*) from course_bookings where event_id = p_id and status in ('approved','passed','failed')) then raise exception 'More people than that already have a place.'; end if;
  end if;
  dir := coalesce(p_director, e.director_id, app.my_personnel());
  if dir is null then raise exception 'Choose a course director.'; end if;
  if p_id is null or dir is distinct from e.director_id then
    if not exists (select 1 from jsonb_array_elements(public.course_directors()) x where (x->>'id')::bigint = dir) then raise exception 'That person cannot direct courses. Give them the Course Director role first.'; end if;
    if exists (select 1 from course_bookings where event_id = p_id and personnel_id = dir and status in ('pending','approved','passed','failed')) then raise exception 'That person is booked on to this course.'; end if;
  end if;
  select user_id into du from accounts where personnel_id = dir;
  if p_id is null or dir is distinct from e.director_id or p_course <> e.course_id then
    perform app.need_pass_level(p_course, app.max_level(du), app.max_level(du) = 100);
    perform app.need_pass_level(p_course, app.max_level(auth.uid()), app.is_sysadmin());
  end if;
  if p_id is null then
    insert into course_events (course_id, director_id, starts_at, minutes, location, places, details, bookings_open)
    values (p_course, dir, p_starts_at, p_minutes, trim(coalesce(p_location,'')), p_places, trim(coalesce(p_details,'')), coalesce(p_bookings_open, true)) returning id into rid;
  else
    update course_events set course_id = p_course, director_id = dir, starts_at = p_starts_at, minutes = p_minutes, location = trim(coalesce(p_location,'')), places = p_places,
      details = trim(coalesce(p_details,'')), bookings_open = coalesce(p_bookings_open, true) where id = p_id;
  end if;

  if jsonb_typeof(coalesce(p_requirements, '[]')) <> 'array' or jsonb_array_length(coalesce(p_requirements, '[]')) > 20 then raise exception 'Set up to 20 pre-requisites.'; end if;
  if exists (select 1 from jsonb_to_recordset(coalesce(p_requirements, '[]')) as x(kind text, course_id bigint, rank_id bigint, days int)
    where kind is null or coalesce(course_id, rank_id, days) is null) then raise exception 'Finish or remove the blank pre-requisite.'; end if;
  if exists (select 1 from jsonb_to_recordset(coalesce(p_requirements, '[]')) as x(kind text, course_id bigint) where kind = 'course' and course_id = p_course) then raise exception 'A course cannot require itself.'; end if;
  -- Only touch what changed, so the audit log stays readable.
  delete from course_requirements q where q.event_id = rid and not exists (select 1 from jsonb_to_recordset(coalesce(p_requirements, '[]')) as x(kind text, course_id bigint, rank_id bigint, days int)
    where (x.kind, x.course_id, x.rank_id, x.days) is not distinct from (q.kind, q.course_id, q.rank_id, q.days));
  insert into course_requirements (event_id, kind, course_id, rank_id, days)
    select distinct rid, x.kind, x.course_id, x.rank_id, x.days from jsonb_to_recordset(coalesce(p_requirements, '[]')) as x(kind text, course_id bigint, rank_id bigint, days int)
    where not exists (select 1 from course_requirements q where q.event_id = rid and (x.kind, x.course_id, x.rank_id, x.days) is not distinct from (q.kind, q.course_id, q.rank_id, q.days));
  -- New rules also apply to people still waiting. Anyone already approved keeps their place.
  update course_bookings b set status = 'denied', auto_denied = true, note = app.course_shortfall(rid, b.personnel_id), decided_by = null, decided_at = now()
    where b.event_id = rid and b.status = 'pending' and app.course_shortfall(rid, b.personnel_id) is not null;
  return rid;
end $$;

create function public.cancel_course_event(p_id bigint, p_reason text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform app.need(app.runs_event(p_id));
  if length(trim(coalesce(p_reason,''))) < 3 then raise exception 'Give a reason.'; end if;
  if exists (select 1 from course_bookings where event_id = p_id and status in ('passed','failed')) then raise exception 'Results have been recorded, so this event cannot be cancelled.'; end if;
  update course_events set cancelled_reason = trim(p_reason) where id = p_id and cancelled_reason is null;
  if not found then raise exception 'This event is already cancelled.'; end if;
end $$;

-- ───────────── Booking ─────────────
create function public.book_course(p_event bigint, p_message text default '') returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare e course_events; me bigint := app.my_personnel(); b course_bookings; short text; st text;
begin
  perform app.need(app.is_approved());
  if not exists (select 1 from personnel where id = me and status <> 'discharged') then raise exception 'You need an active personnel record first.'; end if;
  select * into e from course_events where id = p_event for update;
  if e.id is null then raise exception 'That event no longer exists.'; end if;
  if e.cancelled_reason is not null then raise exception 'This event has been cancelled.'; end if;
  if not e.bookings_open or e.starts_at <= now() then raise exception 'Bookings are closed for this event.'; end if;
  if e.director_id = me then raise exception 'You are directing this course.'; end if;
  select * into b from course_bookings where event_id = p_event and personnel_id = me;
  if b.status in ('pending','approved') then raise exception 'You have already booked.'; end if;
  if b.status in ('passed','failed') then raise exception 'You already have a result for this event.'; end if;
  if b.status = 'denied' and not b.auto_denied then raise exception 'The course director has already turned down your booking.'; end if;
  short := app.course_shortfall(p_event, me); st := case when short is null then 'pending' else 'denied' end;
  insert into course_bookings (event_id, personnel_id, status, auto_denied, message, note, decided_at)
  values (p_event, me, st, short is not null, trim(coalesce(p_message,'')), coalesce(short,''), case when short is not null then now() end)
  on conflict (event_id, personnel_id) do update set status = excluded.status, auto_denied = excluded.auto_denied, message = excluded.message, note = excluded.note,
    decided_by = null, decided_at = excluded.decided_at, requested_at = now();
  return st;
end $$;
create function public.withdraw_booking(p_id bigint) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update course_bookings b set status = 'withdrawn', decided_at = now() from course_events e
    where b.id = p_id and e.id = b.event_id and b.personnel_id = app.my_personnel() and b.status in ('pending','approved') and e.starts_at > now();
  perform app.need(found, 'That booking can no longer be withdrawn.');
end $$;

-- Loads a booking and checks the caller runs the event. Locks the event so places cannot be oversold.
create function app.booking(p_id bigint) returns public.course_bookings language plpgsql security definer set search_path = public, pg_temp as $$
declare b course_bookings; e course_events;
begin
  select * into b from course_bookings where id = p_id;
  perform app.need(b.id is not null and app.runs_event(b.event_id));
  select * into e from course_events where id = b.event_id for update;
  select * into b from course_bookings where id = p_id for update;
  perform app.need(b.personnel_id is distinct from app.my_personnel() or app.is_sysadmin(), 'You cannot decide your own booking.');
  if e.cancelled_reason is not null then raise exception 'This event has been cancelled.'; end if;
  return b;
end $$;

create function public.decide_booking(p_id bigint, p_decision text, p_note text default '') returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare b course_bookings; short text; n int;
begin
  b := app.booking(p_id);
  if p_decision = 'approve' then
    if b.status <> 'pending' then raise exception 'This booking is not waiting for a decision.'; end if;
    -- Something may have expired since they booked.
    short := app.course_shortfall(b.event_id, b.personnel_id);
    if short is not null then raise exception '%', short; end if;
    select places into n from course_events where id = b.event_id;
    if (select count(*) from course_bookings where event_id = b.event_id and status in ('approved','passed','failed')) >= n then raise exception 'Every place is taken. Add more places or remove someone first.'; end if;
    update course_bookings set status = 'approved', note = coalesce(p_note,''), decided_by = auth.uid(), decided_at = now() where id = p_id;
  elsif p_decision = 'deny' then
    if b.status not in ('pending','approved') then raise exception 'This booking is not waiting for a decision.'; end if;
    if length(trim(coalesce(p_note,''))) < 3 then raise exception 'Give a reason. They will see it.'; end if;
    update course_bookings set status = 'denied', auto_denied = false, note = trim(p_note), decided_by = auth.uid(), decided_at = now() where id = p_id;
  else raise exception 'Unknown decision.'; end if;
end $$;

create function public.set_course_result(p_id bigint, p_result text, p_note text default '') returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare b course_bookings; e course_events; c courses; p personnel; pr course_pass_roles; d date; u uuid; tid bigint; aid bigint; un bigint;
begin
  b := app.booking(p_id);
  if b.status <> 'approved' then raise exception 'Only someone with a place, and no result yet, can be passed or failed.'; end if;
  select * into e from course_events where id = b.event_id;
  if e.starts_at > now() then raise exception 'You can record results once the course has started.'; end if;
  if p_result = 'passed' then
    select * into p from personnel where id = b.personnel_id for update;
    if p.status = 'discharged' then raise exception 'This person has been discharged.'; end if;
    select * into c from courses where id = e.course_id; d := (e.starts_at at time zone 'Europe/London')::date;
    if not exists (select 1 from training_records where personnel_id = p.id and course_id = c.id and awarded_on = d) then
      insert into training_records (personnel_id, course_id, awarded_on, expires_on, note) values (p.id, c.id, d, d + c.valid_days, coalesce(p_note,'')) returning id into tid;
      perform app.event(p.id, 'training', d, 'Completed ' || c.name, p_note);
    end if;
    select * into pr from course_pass_roles where course_id = c.id;
    if pr.role_id is not null then
      perform app.need_pass_level(c.id, app.max_level(auth.uid()), app.is_sysadmin());
      select user_id into u from accounts where personnel_id = p.id and status = 'approved';
      un := case when pr.whole_organisation then null else p.unit_id end;
      if u is not null and not exists (select 1 from role_assignments where user_id = u and role_id = pr.role_id and (unit_id is null or unit_id = un)) then
        insert into role_assignments (user_id, role_id, unit_id, assigned_by) values (u, pr.role_id, un, auth.uid()) returning id into aid;
      end if;
    end if;
  elsif p_result <> 'failed' then raise exception 'Choose pass or fail.'; end if;
  update course_bookings set status = p_result, note = coalesce(p_note,''), decided_by = auth.uid(), decided_at = now(), training_record_id = tid, role_assignment_id = aid where id = p_id;
end $$;

-- For mistakes. Takes back exactly what passing gave them.
create function public.undo_course_result(p_id bigint, p_reason text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare b course_bookings; cname text;
begin
  b := app.booking(p_id);
  if b.status not in ('passed','failed') then raise exception 'There is no result to undo.'; end if;
  if length(trim(coalesce(p_reason,''))) < 3 then raise exception 'Give a reason.'; end if;
  select c.name into cname from course_events e join courses c on c.id = e.course_id where e.id = b.event_id;
  update course_bookings set status = 'approved', note = '', decided_by = auth.uid(), decided_at = now(), training_record_id = null, role_assignment_id = null where id = p_id;
  if b.training_record_id is not null then
    delete from training_records where id = b.training_record_id;
    perform app.event(b.personnel_id, 'training', current_date, 'Removed ' || cname, p_reason);
  end if;
  delete from role_assignments where id = b.role_assignment_id;
end $$;

-- ───────────── Documents ─────────────
create function public.add_course_file(p_event bigint, p_path text, p_title text, p_audience text default 'approved') returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform app.need(app.runs_event(p_event) and app.course_folder(p_path) is not distinct from p_event);
  if (select count(*) from course_files where event_id = p_event) >= 20 then raise exception 'An event can have up to 20 documents.'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'course-files' and name = p_path) then raise exception 'The upload did not finish. Try again.'; end if;
  insert into course_files (event_id, path, title, audience) values (p_event, p_path, trim(p_title), p_audience);
end $$;
-- Returns where the file is stored, so the website can remove it.
create function public.remove_course_file(p_id bigint) returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare f course_files;
begin
  select * into f from course_files where id = p_id;
  perform app.need(f.id is not null and app.runs_event(f.event_id));
  delete from course_files where id = p_id;
  return f.path;
end $$;

-- ───────────── Role given on passing ─────────────
create function public.set_course_pass_role(p_course bigint, p_role bigint default null, p_whole boolean default false) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare old_level int; r roles;
begin
  perform app.need(app.has_global('structure.manage') and app.has_global('roles.assign'));
  if not exists (select 1 from courses where id = p_course) then raise exception 'That course no longer exists.'; end if;
  select x.level into old_level from course_pass_roles c join roles x on x.id = c.role_id where c.course_id = p_course;
  select * into r from roles where id = p_role;
  perform app.need(app.is_sysadmin() or (coalesce(old_level, 0) < app.max_level(auth.uid()) and coalesce(r.level, 0) < app.max_level(auth.uid())), 'You can only use roles below your own level.');
  if p_role is null then delete from course_pass_roles where course_id = p_course; return; end if;
  if r.id is null then raise exception 'Choose a role.'; end if;
  if r.is_system then raise exception 'A course cannot make someone a system administrator.'; end if;
  insert into course_pass_roles values (p_course, p_role, coalesce(p_whole, false)) on conflict (course_id) do update set role_id = excluded.role_id, whole_organisation = excluded.whole_organisation;
end $$;

-- ───────────── Reading ─────────────
create function public.list_course_events(p_when text default 'upcoming') returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (
    select e.id, e.course_id, e.starts_at, e.minutes, e.location, e.places, e.bookings_open, e.cancelled_reason is not null as cancelled, r.abbreviation || ' ' || p.roblox_username as director,
      (select count(*) from course_bookings b where b.event_id = e.id and b.status in ('approved','passed','failed')) as taken, m.status as my_status, x.runs,
      case when x.runs and e.cancelled_reason is null then (select count(*) from course_bookings b where b.event_id = e.id and (b.status = 'pending' and e.starts_at > now() or b.status = 'approved' and e.starts_at <= now())) end as waiting
    from course_events e cross join lateral (select app.runs_event(e.id) as runs) x left join personnel p on p.id = e.director_id left join ranks r on r.id = p.rank_id
    left join course_bookings m on m.event_id = e.id and m.personnel_id = app.my_personnel()
    where app.is_approved() and case p_when
      when 'mine' then m.id is not null
      when 'past' then e.starts_at <= now() and (e.cancelled_reason is null or x.runs)
      else e.starts_at > now() and (e.cancelled_reason is null or x.runs or m.status in ('pending','approved')) end
    order by case when p_when = 'upcoming' then e.starts_at end, e.starts_at desc limit 200) x
$$;

create function public.course_event(p_id bigint) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select to_jsonb(e) || jsonb_build_object(
    'director', r.abbreviation || ' ' || p.roblox_username, 'runs', x.runs, 'started', e.starts_at <= now(),
    'taken', (select count(*) from course_bookings b where b.event_id = e.id and b.status in ('approved','passed','failed')),
    'checks', app.course_checks(e.id, app.my_personnel()),
    'requirements', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'course_id', course_id, 'rank_id', rank_id, 'days', days) order by id) from course_requirements where event_id = e.id), '[]'),
    'pass_role', (select ro.name from course_pass_roles c join roles ro on ro.id = c.role_id where c.course_id = e.course_id),
    'mine', (select to_jsonb(b) - 'decided_by' from course_bookings b where b.event_id = e.id and b.personnel_id = app.my_personnel()),
    'bookings', case when x.runs then coalesce((select jsonb_agg(to_jsonb(b) - 'decided_by' || jsonb_build_object('name', pp.roblox_username, 'avatar_url', pp.avatar_url, 'rank_id', pp.rank_id, 'rank', rr.name, 'unit', u.name) order by b.requested_at, b.id)
      from course_bookings b join personnel pp on pp.id = b.personnel_id join ranks rr on rr.id = pp.rank_id join units u on u.id = pp.unit_id where b.event_id = e.id), '[]') end)
  from course_events e cross join lateral (select app.runs_event(e.id) as runs) x left join personnel p on p.id = e.director_id left join ranks r on r.id = p.rank_id
  where e.id = p_id and app.is_approved()
$$;

-- Leaving also gives up any places they hold.
create function app.release_places() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update course_bookings b set status = 'withdrawn', note = 'Closed on discharge', decided_at = now() from course_events e
    where e.id = b.event_id and b.personnel_id = new.id and b.status in ('pending','approved');
  return null;
end $$;
create trigger release_places after update of status on public.personnel for each row when (new.status = 'discharged' and old.status <> 'discharged') execute function app.release_places();

revoke all on function app.is_course_director(), app.manages_courses(), app.runs_event(bigint), app.has_place(bigint), app.course_folder(text), app.reads_course_file(text), app.course_checks(bigint, bigint),
  app.course_shortfall(bigint, bigint), app.need_pass_level(bigint, int, boolean), app.booking(bigint), app.release_places() from public;
grant execute on function app.runs_event(bigint), app.has_place(bigint), app.course_folder(text), app.reads_course_file(text) to authenticated;
do $$ declare f text; begin
  foreach f in array array['course_directors()','save_course_event(bigint,bigint,timestamptz,int,text,int,text,boolean,bigint,jsonb)','cancel_course_event(bigint,text)','book_course(bigint,text)','withdraw_booking(bigint)',
    'decide_booking(bigint,text,text)','set_course_result(bigint,text,text)','undo_course_result(bigint,text)','add_course_file(bigint,text,text,text)','remove_course_file(bigint)','set_course_pass_role(bigint,bigint,boolean)',
    'list_course_events(text)','course_event(bigint)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop; end $$;
