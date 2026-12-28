-- Calendar: ordinary events alongside courses, a host unit, and a picture for the top of each card.
insert into public.permissions (key, label, area, sort) values ('events.manage', 'Post events on the calendar and manage their bookings', 'Administration', 12);
insert into public.role_permissions select id, 'events.manage' from public.roles
  where is_system or name in ('Headquarters', 'Regimental Command', 'Regimental Administrator') on conflict do nothing;

-- An event with no course is an ordinary event, with its own name and type.
alter table public.course_events alter column course_id drop not null,
  add column title text check (length(title) between 2 and 100),
  add column category text check (category in ('training','parade','operation','ceremonial','meeting','social','other')),
  add column booking text not null default 'approval' check (booking in ('none','automatic','approval')),
  add column unit_id bigint references public.units(id) on delete set null,
  add column image_path text check (image_path ~ '^[0-9]+/[A-Za-z0-9._-]{1,150}$'),
  add constraint course_or_event check ((course_id is null) = (title is not null) and (course_id is null) = (category is not null) and (course_id is null or booking = 'approval'));

create function app.posts_events() returns boolean language sql stable security definer set search_path = public, pg_temp as
$$ select app.has_global('events.manage') or exists (select 1 from app.scope_units('events.manage')) $$;
create or replace function app.runs_event(p_event bigint) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from course_events where id = p_event and (app.manages_courses()
    or (director_id = app.my_personnel() and case when course_id is null then app.posts_events() else app.is_course_director() end)))
$$;

-- ───────────── Pictures ─────────────
-- Kept apart from documents. A picture can be seen by anyone who has its exact address, which lets browsers remember it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('event-images', 'event-images', true, 1048576, array['image/webp','image/jpeg','image/png']) on conflict (id) do nothing;
create policy event_images_read on storage.objects for select to authenticated using (bucket_id = 'event-images' and app.runs_event(app.course_folder(name)));
create policy event_images_add on storage.objects for insert to authenticated with check (bucket_id = 'event-images' and app.runs_event(app.course_folder(name)));
create policy event_images_remove on storage.objects for delete to authenticated using (bucket_id = 'event-images' and app.runs_event(app.course_folder(name)));

-- Sets or clears an event's picture. A repeat of an event can share the first one's picture.
-- Returns the old picture's address if nothing uses it any more, so the website can delete it.
create function public.set_event_image(p_event bigint, p_path text default null) returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare old text;
begin
  perform app.need(app.runs_event(p_event));
  if p_path is not null and not exists (select 1 from course_events where image_path = p_path)
    and not (app.course_folder(p_path) is not distinct from p_event and exists (select 1 from storage.objects where bucket_id = 'event-images' and name = p_path)) then
    raise exception 'The picture did not finish uploading. Try again.'; end if;
  select image_path into old from course_events where id = p_event for update;
  update course_events set image_path = p_path where id = p_event;
  return (select old where old is not null and not exists (select 1 from course_events where image_path = old));
end $$;

-- ───────────── Saving ─────────────
drop function public.save_course_event(bigint,bigint,timestamptz,int,text,int,text,boolean,bigint,jsonb);
drop function public.course_directors();
-- People who can run a course, or an ordinary event.
create function public.course_directors(p_events boolean default false) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', r.abbreviation || ' ' || p.roblox_username) order by r.grade desc, lower(p.roblox_username)), '[]')
  from personnel p join ranks r on r.id = p.rank_id join accounts a on a.personnel_id = p.id
  where (app.is_course_director() or app.posts_events()) and a.status = 'approved' and p.status <> 'discharged'
    and exists (select 1 from role_assignments ra join role_permissions rp on rp.role_id = ra.role_id where ra.user_id = a.user_id and rp.permission = case when p_events then 'events.manage' else 'courses.direct' end)
$$;
create function public.save_course_event(p_id bigint, p_course bigint default null, p_starts_at timestamptz default null, p_minutes int default null, p_location text default '', p_places int default null,
  p_details text default '', p_bookings_open boolean default true, p_director bigint default null, p_requirements jsonb default '[]',
  p_title text default null, p_category text default null, p_booking text default 'approval', p_unit bigint default null) returns bigint language plpgsql security definer set search_path = public, pg_temp as $$
declare e course_events; dir bigint; du uuid; rid bigint := p_id; plain constant boolean := p_course is null; bk text := case when p_course is null then coalesce(p_booking, 'none') else 'approval' end;
begin
  if p_id is null then perform app.need(case when plain then app.posts_events() else app.is_course_director() end);
  else
    select * into e from course_events where id = p_id for update;
    perform app.need(e.id is not null and app.runs_event(p_id));
    if e.cancelled_reason is not null then raise exception 'This event has been cancelled.'; end if;
  end if;
  if p_id is not null and plain <> (e.course_id is null) then raise exception 'An event cannot be turned into a course, or a course into an event.'; end if;
  if plain then
    if length(trim(coalesce(p_title,''))) < 2 then raise exception 'Give the event a name.'; end if;
    if p_category is null then raise exception 'Choose what type of event it is.'; end if;
    -- The same rule as notices: post for the units you manage, or for everyone if you cover the whole organisation.
    if p_id is null or p_unit is distinct from e.unit_id then
      perform app.need(case when p_unit is null then app.has_global('events.manage') else app.can('events.manage', p_unit) end, 'You can only post events for units you manage.');
    end if;
  elsif not exists (select 1 from courses where id = p_course) then raise exception 'Choose a course.'; end if;
  if p_starts_at is null then raise exception 'Choose a date and time.'; end if;
  if p_starts_at is distinct from e.starts_at and p_starts_at <= now() then raise exception 'Choose a date and time in the future.'; end if;
  if p_id is not null then
    if p_course <> e.course_id and exists (select 1 from course_bookings where event_id = p_id) then raise exception 'People have already booked, so the course cannot be changed. Cancel this event and create another.'; end if;
    if p_starts_at <> e.starts_at and exists (select 1 from course_bookings where event_id = p_id and status in ('passed','failed')) then raise exception 'Results have been recorded, so the date cannot be changed.'; end if;
    if p_places < (select count(*) from course_bookings where event_id = p_id and status in ('approved','passed','failed')) then raise exception 'More people than that already have a place.'; end if;
  end if;
  dir := coalesce(p_director, e.director_id, app.my_personnel());
  if dir is null then raise exception 'Choose who is running it.'; end if;
  if p_id is null or dir is distinct from e.director_id then
    if not exists (select 1 from jsonb_array_elements(public.course_directors(plain)) x where (x->>'id')::bigint = dir) then
      raise exception '%', case when plain then 'That person does not have permission to run events.' else 'That person cannot direct courses. Give them the Course Director role first.' end; end if;
    if exists (select 1 from course_bookings where event_id = p_id and personnel_id = dir and status in ('pending','approved','passed','failed')) then raise exception 'That person has booked a place.'; end if;
  end if;
  select user_id into du from accounts where personnel_id = dir;
  if p_id is null or dir is distinct from e.director_id or p_course <> e.course_id then
    perform app.need_pass_level(p_course, app.max_level(du), app.max_level(du) = 100);
    perform app.need_pass_level(p_course, app.max_level(auth.uid()), app.is_sysadmin());
  end if;
  if p_id is null then
    insert into course_events (course_id, title, category, booking, unit_id, director_id, starts_at, minutes, location, places, details, bookings_open)
    values (p_course, case when plain then trim(p_title) end, case when plain then p_category end, bk, p_unit, dir, p_starts_at, p_minutes, trim(coalesce(p_location,'')), p_places, trim(coalesce(p_details,'')), coalesce(p_bookings_open, true)) returning id into rid;
  else
    update course_events set course_id = p_course, title = case when plain then trim(p_title) end, category = case when plain then p_category end, booking = bk, unit_id = p_unit, director_id = dir, starts_at = p_starts_at, minutes = p_minutes, location = trim(coalesce(p_location,'')), places = p_places,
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

-- ───────────── Booking and results ─────────────
create or replace function public.book_course(p_event bigint, p_message text default '') returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare e course_events; me bigint := app.my_personnel(); b course_bookings; short text; st text;
begin
  perform app.need(app.is_approved());
  if not exists (select 1 from personnel where id = me and status <> 'discharged') then raise exception 'You need an active personnel record first.'; end if;
  select * into e from course_events where id = p_event for update;
  if e.id is null then raise exception 'That event no longer exists.'; end if;
  if e.cancelled_reason is not null then raise exception 'This event has been cancelled.'; end if;
  if e.booking = 'none' then raise exception 'You do not need to book for this event.'; end if;
  if not e.bookings_open or e.starts_at <= now() then raise exception 'Bookings are closed for this event.'; end if;
  if e.director_id = me then raise exception 'You are running this event.'; end if;
  select * into b from course_bookings where event_id = p_event and personnel_id = me;
  if b.status in ('pending','approved') then raise exception 'You have already booked.'; end if;
  if b.status in ('passed','failed') then raise exception 'You already have a result for this event.'; end if;
  if b.status = 'denied' and not b.auto_denied then raise exception 'The organiser has already turned down your booking.'; end if;
  short := app.course_shortfall(p_event, me); st := case when short is not null then 'denied' when e.booking = 'automatic' then 'approved' else 'pending' end;
  if st = 'approved' and (select count(*) from course_bookings where event_id = p_event and status in ('approved','passed','failed')) >= e.places then raise exception 'Every place is taken.'; end if;
  insert into course_bookings (event_id, personnel_id, status, auto_denied, message, note, decided_at)
  values (p_event, me, st, short is not null, trim(coalesce(p_message,'')), coalesce(short,''), case when st <> 'pending' then now() end)
  on conflict (event_id, personnel_id) do update set status = excluded.status, auto_denied = excluded.auto_denied, message = excluded.message, note = excluded.note,
    decided_by = null, decided_at = excluded.decided_at, requested_at = now();
  return st;
end $$;
create or replace function public.set_course_result(p_id bigint, p_result text, p_note text default '') returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare b course_bookings; e course_events; c courses; p personnel; pr course_pass_roles; d date; u uuid; tid bigint; aid bigint; un bigint;
begin
  b := app.booking(p_id);
  if b.status <> 'approved' then raise exception 'Only someone with a place, and no result yet, can be passed or failed.'; end if;
  select * into e from course_events where id = b.event_id;
  if e.course_id is null then raise exception 'Only courses have results.'; end if;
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

-- ───────────── Reading ─────────────
drop function public.list_course_events(text);
-- p_when: upcoming, past, mine, or range (anything touching p_from to p_to). p_type: event, course or null for both.
create function public.list_course_events(p_when text default 'upcoming', p_type text default null, p_from timestamptz default null, p_to timestamptz default null) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (
    select e.id, e.course_id, coalesce(e.title, c.name) as name, coalesce(e.category, c.kind) as category, e.starts_at, e.minutes, e.location, e.places, e.booking, e.bookings_open, e.image_path, u.name as unit,
      left(coalesce(nullif(e.details, ''), c.description, ''), 180) as summary, e.cancelled_reason is not null as cancelled, r.abbreviation || ' ' || p.roblox_username as director,
      (select count(*) from course_bookings b where b.event_id = e.id and b.status in ('approved','passed','failed')) as taken, m.status as my_status, x.runs,
      case when x.runs and e.cancelled_reason is null then (select count(*) from course_bookings b where b.event_id = e.id and (b.status = 'pending' and e.starts_at > now() or b.status = 'approved' and e.starts_at <= now() and e.course_id is not null)) end as waiting
    from course_events e cross join lateral (select app.runs_event(e.id) as runs, e.starts_at + make_interval(mins => coalesce(e.minutes, 0)) as ends) x
    left join courses c on c.id = e.course_id left join units u on u.id = e.unit_id left join personnel p on p.id = e.director_id left join ranks r on r.id = p.rank_id
    left join course_bookings m on m.event_id = e.id and m.personnel_id = app.my_personnel()
    where app.is_approved() and (p_type is null or (p_type = 'course') = (e.course_id is not null))
      and case p_when
        when 'mine' then m.id is not null
        when 'past' then x.ends <= now() and (e.cancelled_reason is null or x.runs)
        when 'range' then e.starts_at < p_to and (x.ends > p_from or e.starts_at >= p_from) and (e.cancelled_reason is null or x.runs or m.status in ('pending','approved'))
        else x.ends > now() and (e.cancelled_reason is null or x.runs or m.status in ('pending','approved')) end
    order by case when p_when in ('upcoming','range') then e.starts_at end, e.starts_at desc limit 300) x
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
  where e.id = p_id and app.is_approved()
$$;


revoke all on function app.posts_events() from public;
do $$ declare f text; begin
  foreach f in array array['course_directors(boolean)','save_course_event(bigint,bigint,timestamptz,int,text,int,text,boolean,bigint,jsonb,text,text,text,bigint)','set_event_image(bigint,text)','list_course_events(text,text,timestamptz,timestamptz)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop; end $$;
