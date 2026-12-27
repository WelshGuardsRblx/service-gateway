-- Everything the website can do. Each function checks permission before acting.

create function app.unit_name(u bigint) returns text language sql stable security definer set search_path = public, pg_temp as $$ select name from units where id = u $$;

-- ───────────── Session ─────────────
create function public.me() returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'settings', (select to_jsonb(s) - 'id' from settings s),
    'account', (select to_jsonb(a) from accounts a where user_id = auth.uid()),
    'level', app.max_level(auth.uid()),
    'roles', coalesce((select jsonb_agg(jsonb_build_object('name', r.name, 'unit', u.name)) from role_assignments ra join roles r on r.id = ra.role_id left join units u on u.id = ra.unit_id where ra.user_id = auth.uid()), '[]'),
    'permissions', case when app.is_approved() then coalesce((select jsonb_object_agg(permission, g) from (
        select rp.permission, bool_or(ra.unit_id is null) g from role_assignments ra join role_permissions rp on rp.role_id = ra.role_id where ra.user_id = auth.uid() group by 1) x), '{}') else '{}' end)
$$;
create function public.record_sign_in() returns void language sql security definer set search_path = public, pg_temp as
$$ update accounts set previous_sign_in = last_sign_in, last_sign_in = now() where user_id = auth.uid() $$;

-- ───────────── Registration (called only by the Roblox server function) ─────────────
create function public.svc_begin_registration(p_user uuid, p_roblox_id bigint, p_username text, p_display text, p_avatar text, p_code text, p_message text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not (select registration_open from settings) then raise exception 'Registration is currently closed.'; end if;
  if exists (select 1 from accounts where roblox_id = p_roblox_id and verified_at is not null and user_id <> p_user) then raise exception 'That Roblox account is already registered.'; end if;
  if exists (select 1 from accounts where user_id = p_user and status <> 'unverified') then raise exception 'Your registration has already been submitted.'; end if;
  insert into accounts (user_id, roblox_id, roblox_username, display_name, avatar_url, verify_code, applicant_message)
  values (p_user, p_roblox_id, p_username, p_display, p_avatar, p_code, p_message)
  on conflict (user_id) do update set roblox_id = excluded.roblox_id, roblox_username = excluded.roblox_username, display_name = excluded.display_name,
    avatar_url = excluded.avatar_url, verify_code = excluded.verify_code, applicant_message = excluded.applicant_message;
end $$;
create function public.svc_mark_verified(p_user uuid, p_roblox_id bigint, p_code text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if exists (select 1 from accounts where roblox_id = p_roblox_id and verified_at is not null and user_id <> p_user) then raise exception 'That Roblox account is already registered.'; end if;
  update accounts set verified_at = now(), status = 'pending' where user_id = p_user and roblox_id = p_roblox_id and verify_code = p_code and status = 'unverified';
  if not found then raise exception 'There is nothing to verify. Start registration again.'; end if;
end $$;
create function public.svc_get_account(p_user uuid) returns jsonb language sql stable security definer set search_path = public, pg_temp as
$$ select to_jsonb(a) from accounts a where user_id = p_user $$;
create function public.svc_update_profile(p_roblox_id bigint, p_username text, p_display text, p_avatar text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update accounts set roblox_username = p_username, display_name = p_display, avatar_url = p_avatar where roblox_id = p_roblox_id and verified_at is not null;
  update personnel set roblox_username = p_username, display_name = p_display, avatar_url = p_avatar where roblox_id = p_roblox_id;
end $$;

create function public.reply_registration(p_message text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if length(trim(p_message)) < 2 then raise exception 'Write a reply first.'; end if;
  update accounts set applicant_message = p_message, status = 'pending' where user_id = auth.uid() and status = 'info_requested';
  perform app.need(found, 'No reply is needed at the moment.');
end $$;

-- ───────────── Account review ─────────────
create function app.new_personnel(p_roblox_id bigint, p_username text, p_display text, p_avatar text, p_rank bigint, p_unit bigint, p_appt bigint, p_enlisted date, p_number text)
returns bigint language plpgsql security definer set search_path = public, pg_temp as $$
declare g int; pid bigint; num text; rec record;
begin
  select * into rec from ranks where id = p_rank; g := rec.grade;
  if g is null then raise exception 'Choose a rank.'; end if;
  if not exists (select 1 from units where id = p_unit) then raise exception 'Choose a unit.'; end if;
  perform app.need(app.can('personnel.create', p_unit, g), 'You cannot create a record at that rank or in that unit.');
  if p_enlisted > current_date then raise exception 'The enlistment date cannot be in the future.'; end if;
  if exists (select 1 from personnel where roblox_id = p_roblox_id) then raise exception 'That Roblox user already has a personnel record.'; end if;
  num := coalesce(nullif(trim(p_number), ''), (select service_number_prefix from settings) || nextval('service_number_seq'));
  if exists (select 1 from personnel where service_number = num) then raise exception 'Service number % is already in use.', num; end if;
  insert into personnel (service_number, roblox_id, roblox_username, display_name, avatar_url, rank_id, unit_id, appointment_id, enlisted_on, rank_since)
  values (num, p_roblox_id, p_username, coalesce(p_display,''), coalesce(p_avatar,''), p_rank, p_unit, p_appt, coalesce(p_enlisted, current_date), coalesce(p_enlisted, current_date)) returning id into pid;
  perform app.event(pid, 'enlistment', p_enlisted, 'Enlisted as ' || rec.name || ', ' || app.unit_name(p_unit));
  update accounts set personnel_id = pid where roblox_id = p_roblox_id and verified_at is not null and personnel_id is null;
  return pid;
end $$;

create function public.review_account(p_user uuid, p_decision text, p_message text default '', p_rank bigint default null, p_unit bigint default null, p_appointment bigint default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare a accounts; pid bigint;
begin
  perform app.need(app.has_global('accounts.review'));
  select * into a from accounts where user_id = p_user for update;
  if a.user_id is null then raise exception 'Account not found.'; end if;
  perform app.need(p_user <> auth.uid(), 'You cannot review your own account.');
  perform app.need(app.max_level(p_user) < app.max_level(auth.uid()) , 'You cannot change an account at or above your own level.');
  if p_decision = 'approve' then
    if a.verified_at is null then raise exception 'This person has not yet proved they own the Roblox account.'; end if;
    if a.status = 'approved' then raise exception 'This account is already approved.'; end if;
    select id into pid from personnel where roblox_id = a.roblox_id;
    update accounts set status = 'approved', admin_message = coalesce(p_message,''), personnel_id = coalesce(a.personnel_id, pid), reviewed_by = auth.uid(), reviewed_at = now() where user_id = p_user;
    if pid is null and p_rank is not null then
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

-- ───────────── Personnel ─────────────
create function public.create_personnel(p_roblox_id bigint, p_username text, p_rank bigint, p_unit bigint, p_appointment bigint default null, p_enlisted date default null, p_service_number text default null)
returns bigint language plpgsql security definer set search_path = public, pg_temp as $$
begin return app.new_personnel(p_roblox_id, p_username, '', '', p_rank, p_unit, p_appointment, coalesce(p_enlisted, current_date), p_service_number); end $$;

create function public.edit_personnel(p_id bigint, p_username text, p_service_number text, p_enlisted date, p_status text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r personnel;
begin
  r := app.guard('personnel.edit', p_id);
  if r.status = 'discharged' then raise exception 'Reinstate this person before editing the record.'; end if;
  if p_status not in ('active','reserve') then raise exception 'Choose active or reserve.'; end if;
  if p_enlisted > current_date then raise exception 'The enlistment date cannot be in the future.'; end if;
  if trim(coalesce(p_service_number,'')) = '' then raise exception 'Enter a service number.'; end if;
  if exists (select 1 from personnel where service_number = p_service_number and id <> p_id) then raise exception 'That service number is already in use.'; end if;
  update personnel set roblox_username = p_username, service_number = trim(p_service_number), enlisted_on = p_enlisted, status = p_status where id = p_id;
  if p_status <> r.status then perform app.event(p_id, 'status', current_date, 'Status changed to ' || p_status); end if;
end $$;

create function public.change_rank(p_id bigint, p_rank bigint, p_date date default null, p_note text default '') returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r personnel; o ranks; n ranks;
begin
  r := app.guard('personnel.promote', p_id);
  if r.status = 'discharged' then raise exception 'This person has been discharged.'; end if;
  select * into o from ranks where id = r.rank_id; select * into n from ranks where id = p_rank;
  if n.id is null or n.id = o.id then raise exception 'Choose a different rank.'; end if;
  if p_date > current_date then raise exception 'The date cannot be in the future.'; end if;
  perform app.need(app.can('personnel.promote', r.unit_id, n.grade), 'Your role cannot award that rank.');
  update personnel set rank_id = n.id, rank_since = coalesce(p_date, current_date) where id = p_id;
  perform app.event(p_id, case when n.grade > o.grade then 'promotion' else 'demotion' end, p_date, o.name || ' to ' || n.name, p_note);
end $$;

create function public.change_posting(p_id bigint, p_unit bigint, p_appointment bigint default null, p_date date default null, p_note text default '') returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r personnel; g int;
begin
  r := app.guard('personnel.transfer', p_id);
  if r.status = 'discharged' then raise exception 'This person has been discharged.'; end if;
  if p_date > current_date then raise exception 'The date cannot be in the future.'; end if;
  if not exists (select 1 from units where id = p_unit) then raise exception 'Choose a unit.'; end if;
  if p_unit = r.unit_id and p_appointment is not distinct from r.appointment_id then raise exception 'Nothing has changed.'; end if;
  select grade into g from ranks where id = r.rank_id;
  perform app.need(app.can('personnel.transfer', p_unit, g), 'You do not manage the receiving unit. Headquarters must process this transfer.');
  update personnel set unit_id = p_unit, appointment_id = p_appointment where id = p_id;
  if p_unit <> r.unit_id then
    update units set commander_id = null where commander_id = p_id and id = r.unit_id;
    perform app.event(p_id, 'transfer', p_date, app.unit_name(r.unit_id) || ' to ' || app.unit_name(p_unit), p_note);
  end if;
  if p_appointment is distinct from r.appointment_id then
    perform app.event(p_id, 'appointment', p_date, coalesce('Appointed ' || (select name from appointments where id = p_appointment), 'Appointment relinquished'), p_note);
  end if;
end $$;

create function public.discharge(p_id bigint, p_date date, p_reason text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r personnel; u uuid;
begin
  r := app.guard('personnel.discharge', p_id);
  if r.status = 'discharged' then raise exception 'This person is already discharged.'; end if;
  if length(trim(coalesce(p_reason,''))) < 3 then raise exception 'Give a reason for the discharge.'; end if;
  if p_date > current_date then raise exception 'The date cannot be in the future.'; end if;
  select user_id into u from accounts where personnel_id = p_id;
  perform app.need(u is null or app.max_level(u) = 0 or app.max_level(u) < app.max_level(auth.uid()), 'You cannot discharge someone at or above your own access level.');
  update personnel set status = 'discharged', discharged_on = coalesce(p_date, current_date), appointment_id = null where id = p_id;
  update units set commander_id = null where commander_id = p_id;
  delete from role_assignments where user_id = u;
  perform app.event(p_id, 'discharge', p_date, 'Discharged', p_reason);
end $$;
create function public.reinstate(p_id bigint, p_note text default '') returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r personnel;
begin
  r := app.guard('personnel.discharge', p_id);
  if r.status <> 'discharged' then raise exception 'This person is not discharged.'; end if;
  update personnel set status = 'active', discharged_on = null, rank_since = current_date where id = p_id;
  perform app.event(p_id, 'reinstatement', current_date, 'Reinstated', p_note);
end $$;
create function public.add_service_note(p_id bigint, p_summary text, p_note text default '', p_date date default null) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform app.guard('personnel.edit', p_id);
  if length(trim(coalesce(p_summary,''))) < 2 then raise exception 'Enter a summary.'; end if;
  perform app.event(p_id, 'note', p_date, p_summary, p_note);
end $$;

create function public.award_training(p_id bigint, p_course bigint, p_date date default null, p_note text default '') returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare c courses; d date := coalesce(p_date, current_date);
begin
  perform app.guard('training.award', p_id);
  select * into c from courses where id = p_course;
  if c.id is null then raise exception 'Choose a course.'; end if;
  if d > current_date then raise exception 'The date cannot be in the future.'; end if;
  if exists (select 1 from training_records where personnel_id = p_id and course_id = p_course and awarded_on = d) then raise exception 'That award is already recorded.'; end if;
  insert into training_records (personnel_id, course_id, awarded_on, expires_on, note) values (p_id, p_course, d, d + c.valid_days, coalesce(p_note,''));
  perform app.event(p_id, 'training', d, 'Completed ' || c.name, p_note);
end $$;
create function public.remove_training(p_record bigint, p_reason text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare t training_records;
begin
  select * into t from training_records where id = p_record;
  perform app.guard('training.award', t.personnel_id);
  if length(trim(coalesce(p_reason,''))) < 3 then raise exception 'Give a reason.'; end if;
  delete from training_records where id = p_record;
  perform app.event(t.personnel_id, 'training', current_date, 'Removed ' || (select name from courses where id = t.course_id), p_reason);
end $$;

create view public.personnel_view with (security_invoker = true) as
  select p.*, r.name as rank_name, r.abbreviation as rank_abbr, r.code as rank_code, r.grade, r.category,
    u.name as unit_name, u.kind as unit_kind, u.parent_id as unit_parent_id, a.name as appointment_name
  from public.personnel p join public.ranks r on r.id = p.rank_id join public.units u on u.id = p.unit_id left join public.appointments a on a.id = p.appointment_id;

create function app.subtree(root bigint) returns setof bigint language sql stable security definer set search_path = public, pg_temp as $$
  with recursive t as (select id from units where id = root union select u.id from units u join t on u.parent_id = t.id) select id from t
$$;
create function public.search_personnel(p_q text default '', p_unit bigint default null, p_rank bigint default null, p_status text default null, p_limit int default 25, p_offset int default 0)
returns jsonb language sql stable set search_path = public, pg_temp as $$
  with f as materialized (select * from personnel_view v where
      (coalesce(p_q,'') = '' or strpos(lower(roblox_username), lower(p_q)) > 0 or strpos(lower(display_name), lower(p_q)) > 0 or strpos(lower(service_number), lower(p_q)) > 0 or roblox_id::text = p_q)
      and (p_unit is null or unit_id in (select app.subtree(p_unit))) and (p_rank is null or rank_id = p_rank) and (p_status is null or status = p_status))
  select jsonb_build_object('total', (select count(*) from f), 'rows', coalesce((select jsonb_agg(to_jsonb(x)) from (select * from f order by grade desc, lower(roblox_username) limit least(p_limit, 100) offset p_offset) x), '[]'))
$$;

create function public.progression(p_id bigint) returns jsonb language sql stable set search_path = public, pg_temp as $$
  with p as (select * from personnel_view where id = p_id),
  n as (select r.* from ranks r, p where r.grade > p.grade order by r.grade limit 1)
  select jsonb_build_object('next', (select to_jsonb(n) from n), 'requirements', coalesce((select jsonb_agg(x order by x.met, x.label) from (
    select case q.kind when 'course' then 'Complete ' || c.name when 'days_in_rank' then q.days || ' days in current rank' else q.days || ' days of service' end as label,
      case q.kind when 'course' then exists (select 1 from training_records t where t.personnel_id = p.id and t.course_id = q.course_id and (t.expires_on is null or t.expires_on >= current_date))
        when 'days_in_rank' then current_date - p.rank_since >= q.days else current_date - p.enlisted_on >= q.days end as met,
      case q.kind when 'days_in_rank' then least(current_date - p.rank_since, q.days) when 'days_in_service' then least(current_date - p.enlisted_on, q.days) end as done, q.days as needed
    from rank_requirements q join n on q.rank_id = n.id cross join p left join courses c on c.id = q.course_id) x), '[]')) from p
$$;

-- ───────────── Applications ─────────────
create view public.applications_view with (security_invoker = true) as
  select a.*, r.name as target_rank, u.name as target_unit, c.name as target_course, p.service_number
  from public.applications a left join public.ranks r on r.id = a.target_rank_id left join public.units u on u.id = a.target_unit_id
  left join public.courses c on c.id = a.target_course_id left join public.personnel p on p.id = a.personnel_id;

create function public.list_applications(p_status text default null, p_type text default null, p_limit int default 50, p_offset int default 0) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  with g as materialized (select app.has_global('applications.review') ok), s as materialized (select app.scope_units('applications.review') id),
  f as materialized (select a.*, ac.roblox_username as applicant, ac.avatar_url, r.name as target_rank, u.name as target_unit, c.name as target_course, cu.name as current_unit, cr.name as current_rank
    from applications a join accounts ac on ac.user_id = a.user_id left join personnel p on p.id = a.personnel_id
    left join ranks r on r.id = a.target_rank_id left join units u on u.id = a.target_unit_id left join courses c on c.id = a.target_course_id
    left join units cu on cu.id = p.unit_id left join ranks cr on cr.id = p.rank_id
    where ((select ok from g) or coalesce(p.unit_id, a.target_unit_id) in (select id from s))
      and (p_status is null or a.status = p_status or (p_status = 'open' and a.status in ('submitted','info_requested'))) and (p_type is null or a.type = p_type))
  select jsonb_build_object('total', (select count(*) from f), 'rows', coalesce((select jsonb_agg(to_jsonb(x)) from (select * from f order by created_at desc limit least(p_limit,100) offset p_offset) x), '[]'))
$$;

create function public.submit_application(p_type text, p_statement text, p_target bigint default null) returns bigint language plpgsql security definer set search_path = public, pg_temp as $$
declare me bigint := app.my_personnel(); r personnel; new_id bigint; g int; tg int;
begin
  perform app.need(app.is_approved());
  if length(trim(coalesce(p_statement,''))) < 10 then raise exception 'Write at least a sentence in support of your application.'; end if;
  if p_type = 'enlistment' then
    if me is not null then raise exception 'You already have a personnel record.'; end if;
    if not exists (select 1 from units where id = p_target) then raise exception 'Choose a unit.'; end if;
  else
    select * into r from personnel where id = me;
    if r.id is null or r.status = 'discharged' then raise exception 'You need an active personnel record first.'; end if;
    if p_type = 'promotion' then
      select grade into g from ranks where id = r.rank_id; select grade into tg from ranks where id = p_target;
      if tg is null or tg <= g then raise exception 'Choose a rank above your own.'; end if;
    elsif p_type = 'transfer' then
      if p_target = r.unit_id or not exists (select 1 from units where id = p_target) then raise exception 'Choose a different unit.'; end if;
    elsif p_type = 'course' then
      if not exists (select 1 from courses where id = p_target and open_for_applications) then raise exception 'That course is not open for applications.'; end if;
    elsif p_type <> 'amendment' then raise exception 'Unknown application type.'; end if;
  end if;
  if exists (select 1 from applications where user_id = auth.uid() and type = p_type and status in ('submitted','info_requested') and (p_type <> 'course' or target_course_id = p_target)) then
    raise exception 'You already have an open application of this type.'; end if;
  insert into applications (user_id, personnel_id, type, statement, target_rank_id, target_unit_id, target_course_id)
  values (auth.uid(), me, p_type, trim(p_statement), case when p_type = 'promotion' then p_target end, case when p_type in ('transfer','enlistment') then p_target end, case when p_type = 'course' then p_target end)
  returning id into new_id;
  return new_id;
end $$;

create function public.comment_application(p_id bigint, p_body text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare a applications;
begin
  select * into a from applications where id = p_id;
  perform app.need(app.is_approved() and a.id is not null and app.sees_application(a));
  if a.status not in ('submitted','info_requested') then raise exception 'This application is closed.'; end if;
  if trim(coalesce(p_body,'')) = '' then raise exception 'Write a message first.'; end if;
  insert into application_comments (application_id, author, author_name, body) values (p_id, auth.uid(), app.my_name(), trim(p_body));
  if a.user_id = auth.uid() and a.status = 'info_requested' then update applications set status = 'submitted' where id = p_id; end if;
end $$;
create function public.withdraw_application(p_id bigint) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update applications set status = 'withdrawn', decided_at = now() where id = p_id and user_id = auth.uid() and status in ('submitted','info_requested') and app.is_approved();
  perform app.need(found, 'That application cannot be withdrawn.');
end $$;

create function public.decide_application(p_id bigint, p_decision text, p_note text default '', p_rank bigint default null) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare a applications; r personnel; ac accounts;
begin
  select * into a from applications where id = p_id for update;
  if a.id is not null then select * into r from personnel where id = a.personnel_id; end if;
  perform app.need(a.id is not null and app.can('applications.review', coalesce(r.unit_id, a.target_unit_id)));
  perform app.need(a.user_id <> auth.uid(), 'You cannot decide your own application.');
  if a.status not in ('submitted','info_requested') then raise exception 'This application is already closed.'; end if;
  if p_decision = 'request_info' then
    if trim(coalesce(p_note,'')) = '' then raise exception 'Say what information you need.'; end if;
    update applications set status = 'info_requested' where id = p_id;
    insert into application_comments (application_id, author, author_name, body) values (p_id, auth.uid(), app.my_name(), trim(p_note));
    return;
  elsif p_decision = 'reject' then
    if length(trim(coalesce(p_note,''))) < 3 then raise exception 'Give a reason for the rejection.'; end if;
  elsif p_decision = 'approve' then
    -- The reviewer also needs the underlying permission; these calls check it.
    if a.type = 'promotion' then perform public.change_rank(a.personnel_id, a.target_rank_id, current_date, 'Application ' || p_id);
    elsif a.type = 'transfer' then perform public.change_posting(a.personnel_id, a.target_unit_id, null, current_date, 'Application ' || p_id);
    elsif a.type = 'enlistment' then
      select * into ac from accounts where user_id = a.user_id;
      if ac.status <> 'approved' then raise exception 'This account is not active.'; end if;
      perform app.new_personnel(ac.roblox_id, ac.roblox_username, ac.display_name, ac.avatar_url, coalesce(p_rank, (select id from ranks order by grade limit 1)), a.target_unit_id, null, current_date, null);
    end if;
  else raise exception 'Unknown decision.'; end if;
  update applications set status = case p_decision when 'approve' then 'approved' else 'rejected' end, decision_note = coalesce(p_note,''), decided_by = auth.uid(), decided_by_name = app.my_name(), decided_at = now() where id = p_id;
end $$;

-- ───────────── Roles ─────────────
create function public.assign_role(p_user uuid, p_role bigint, p_unit bigint default null) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r roles; tu bigint;
begin
  select * into r from roles where id = p_role;
  select p.unit_id into tu from accounts a join personnel p on p.id = a.personnel_id where a.user_id = p_user;
  perform app.need(r.id is not null and (app.is_sysadmin() or (
    case when p_unit is null then app.has_global('roles.assign') else app.can('roles.assign', p_unit) end
    and (app.has_global('roles.assign') or app.can('roles.assign', tu))
    and r.level < app.max_level(auth.uid()) and app.max_level(p_user) < app.max_level(auth.uid()) and p_user <> auth.uid())),
    'You can only assign roles below your own level, within the units you manage.');
  if not exists (select 1 from accounts where user_id = p_user and status = 'approved') then raise exception 'That account is not approved.'; end if;
  if exists (select 1 from accounts a join personnel p on p.id = a.personnel_id where a.user_id = p_user and p.status = 'discharged') then raise exception 'Discharged personnel cannot hold a role.'; end if;
  if p_unit is not null and exists (select 1 from role_permissions where role_id = p_role and permission = 'system.manage') then raise exception 'System administration cannot be limited to one unit.'; end if;
  if exists (select 1 from role_assignments where user_id = p_user and role_id = p_role and unit_id is not distinct from p_unit) then raise exception 'They already hold that role.'; end if;
  insert into role_assignments (user_id, role_id, unit_id, assigned_by) values (p_user, p_role, p_unit, auth.uid());
end $$;
create function public.unassign_role(p_id bigint) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare ra role_assignments; l int;
begin
  select * into ra from role_assignments where id = p_id; select level into l from roles where id = ra.role_id;
  perform app.need(ra.id is not null and (app.is_sysadmin() or (case when ra.unit_id is null then app.has_global('roles.assign') else app.can('roles.assign', ra.unit_id) end
    and l < app.max_level(auth.uid()) and app.max_level(ra.user_id) < app.max_level(auth.uid()))));
  delete from role_assignments where id = p_id;
end $$;
create function public.save_role(p_id bigint, p_name text, p_description text, p_level int, p_max_grade int, p_permissions text[]) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare rid bigint := p_id;
begin
  perform app.need(app.is_sysadmin());
  if exists (select 1 from roles where id = p_id and is_system) then raise exception 'The System Administrator role cannot be changed.'; end if;
  if p_level > 99 then raise exception 'Level 100 is reserved for system administrators.'; end if;
  if 'system.manage' = any(p_permissions) then raise exception 'Only the System Administrator role can hold full system administration.'; end if;
  if rid is null then insert into roles (name, description, level, max_grade) values (p_name, coalesce(p_description,''), p_level, p_max_grade) returning id into rid;
  else update roles set name = p_name, description = coalesce(p_description,''), level = p_level, max_grade = p_max_grade where id = rid; end if;
  delete from role_permissions where role_id = rid and permission <> all(p_permissions);
  insert into role_permissions select rid, x from unnest(p_permissions) x on conflict do nothing;
end $$;
create function public.delete_role(p_id bigint) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform app.need(app.is_sysadmin());
  if exists (select 1 from roles where id = p_id and is_system) then raise exception 'The System Administrator role cannot be deleted.'; end if;
  if exists (select 1 from role_assignments where role_id = p_id) then raise exception 'Remove this role from everyone who holds it first.'; end if;
  delete from roles where id = p_id;
end $$;
create function public.list_accounts(p_q text default '', p_status text default null, p_limit int default 50, p_offset int default 0) returns jsonb language sql stable set search_path = public, pg_temp as $$
  with f as materialized (select a.user_id, a.roblox_id, a.roblox_username, a.display_name, a.avatar_url, a.verified_at, a.status, a.applicant_message, a.admin_message, a.personnel_id, a.created_at,
      (select id from personnel p where p.roblox_id = a.roblox_id) as existing_record from accounts a
    where (coalesce(p_q,'') = '' or strpos(lower(roblox_username), lower(p_q)) > 0 or roblox_id::text = p_q) and (p_status is null or status = p_status))
  select jsonb_build_object('total', (select count(*) from f), 'rows', coalesce((select jsonb_agg(to_jsonb(x) || jsonb_build_object('roles', coalesce((
      select jsonb_agg(jsonb_build_object('id', ra.id, 'name', r.name, 'level', r.level, 'unit', u.name)) from role_assignments ra join roles r on r.id = ra.role_id left join units u on u.id = ra.unit_id where ra.user_id = x.user_id), '[]')))
    from (select * from f order by created_at desc limit least(p_limit,100) offset p_offset) x), '[]'))
$$;

-- ───────────── Structure and MODNET content ─────────────
create function app.check_item(t text, d jsonb) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if t in ('units','ranks','appointments','courses','rank_requirements') then perform app.need(app.has_global('structure.manage'));
  elsif t in ('documents','links') then perform app.need(app.has_global('content.manage'));
  elsif t = 'announcements' then perform app.need(case when d->>'unit_id' is null then app.has_global('content.manage') else app.can('content.manage', (d->>'unit_id')::bigint) end, 'You can only publish to units you manage.');
  elsif t = 'settings' then perform app.need(app.has_global('system.manage'));
  else raise exception 'Unknown item type.'; end if;
end $$;
create function public.save_item(p_table text, p_id bigint, p_data jsonb) returns bigint language plpgsql security definer set search_path = public, pg_temp as $$
declare d jsonb := p_data - array['id','created_at','updated_at','author_name']; cols text; cur jsonb; rid bigint;
begin
  perform app.check_item(p_table, d);
  if p_id is not null then
    execute format('select to_jsonb(t) from public.%I t where id = $1', p_table) into cur using p_id;
    if cur is null then raise exception 'That item no longer exists.'; end if;
    perform app.check_item(p_table, cur);
  end if;
  if p_table = 'announcements' and p_id is null then d := d || jsonb_build_object('author_name', app.my_name()); end if;
  if p_table = 'documents' then d := d || jsonb_build_object('updated_at', now()); end if;
  select string_agg(quote_ident(column_name), ', ') into cols from information_schema.columns where table_schema = 'public' and table_name = p_table and d ? column_name and column_name <> 'id';
  if cols is null then raise exception 'Nothing to save.'; end if;
  if p_id is null then execute format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, $1) returning id', p_table, cols, cols, p_table) into rid using d;
  else execute format('update public.%I set (%s) = (select %s from jsonb_populate_record(null::public.%I, $1)) where id = $2 returning id', p_table, cols, cols, p_table) into rid using d, p_id; end if;
  return rid;
end $$;
create function public.delete_item(p_table text, p_id bigint) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare cur jsonb;
begin
  if p_table = 'settings' then raise exception 'Settings cannot be deleted.'; end if;
  perform app.check_item(p_table, '{"unit_id":0}');
  execute format('select to_jsonb(t) from public.%I t where id = $1', p_table) into cur using p_id;
  if cur is null then raise exception 'That item no longer exists.'; end if;
  perform app.check_item(p_table, cur);
  execute format('delete from public.%I where id = $1', p_table) using p_id;
exception when foreign_key_violation then raise exception 'This is still in use. Move or remove what depends on it first.';
end $$;

create function public.directory(p_q text default '', p_unit bigint default null, p_limit int default 50, p_offset int default 0) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  with f as materialized (select p.id, p.roblox_id, p.roblox_username, p.display_name, p.avatar_url, r.name as rank_name, r.abbreviation as rank_abbr, r.grade, u.name as unit_name, a.name as appointment_name
    from personnel p join ranks r on r.id = p.rank_id join units u on u.id = p.unit_id left join appointments a on a.id = p.appointment_id
    where app.is_approved() and p.status <> 'discharged' and (coalesce(p_q,'') = '' or strpos(lower(p.roblox_username), lower(p_q)) > 0 or strpos(lower(coalesce(a.name,'')), lower(p_q)) > 0)
      and (p_unit is null or p.unit_id in (select app.subtree(p_unit))))
  select jsonb_build_object('total', (select count(*) from f), 'rows', coalesce((select jsonb_agg(to_jsonb(x)) from (select * from f order by grade desc, lower(roblox_username) limit least(p_limit,100) offset p_offset) x), '[]'))
$$;
create function public.chain_of_command() returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'parent_id', u.parent_id, 'name', u.name, 'kind', u.kind,
    'commander', case when p.id is not null then r.abbreviation || ' ' || p.roblox_username end, 'appointment', a.name,
    'strength', (select count(*) from personnel x where x.unit_id = u.id and x.status <> 'discharged')) order by u.sort, u.name), '[]')
  from units u left join personnel p on p.id = u.commander_id left join ranks r on r.id = p.rank_id left join appointments a on a.id = p.appointment_id where app.is_approved()
$$;

create function public.admin_summary() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'personnel', (select count(*) from personnel where status <> 'discharged'),
    'accounts', case when app.has_global('accounts.review') then (select count(*) from accounts where status = 'pending') end,
    'applications', case when app.has_global('applications.review') or exists (select 1 from app.scope_units('applications.review')) then (public.list_applications('submitted', null, 1, 0)->>'total')::int end,
    'joined', (select count(*) from personnel where enlisted_on > current_date - 30),
    'by_unit', coalesce((select jsonb_agg(x) from (select u.name, count(*) as total from personnel p join units u on u.id = p.unit_id where p.status <> 'discharged' group by u.name order by 2 desc, 1 limit 12) x), '[]'))
$$;

-- ───────────── Launcher ─────────────
create function public.toggle_favourite(p_key text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform app.need(app.is_approved());
  delete from favourites where user_id = auth.uid() and app_key = p_key;
  if not found then insert into favourites values (auth.uid(), p_key); end if;
end $$;
create function public.add_bookmark(p_title text, p_url text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform app.need(app.is_approved());
  if p_url !~ '^https://' then raise exception 'Links must start with https://'; end if;
  if (select count(*) from bookmarks where user_id = auth.uid()) >= 50 then raise exception 'You can save up to 50 bookmarks.'; end if;
  insert into bookmarks (user_id, title, url) values (auth.uid(), trim(p_title), trim(p_url));
end $$;
create function public.delete_bookmark(p_id bigint) returns void language sql security definer set search_path = public, pg_temp as
$$ delete from bookmarks where id = p_id and user_id = auth.uid() $$;

-- ───────────── First administrator (run once in the Supabase SQL editor) ─────────────
create function app.bootstrap_admin(p_username text) returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare a accounts; rid bigint;
begin
  select id into rid from roles where is_system;
  if exists (select 1 from role_assignments where role_id = rid) then raise exception 'A system administrator already exists. Assign more from the website.'; end if;
  select * into a from accounts where lower(roblox_username) = lower(p_username) and verified_at is not null;
  if a.user_id is null then raise exception 'No verified registration found for %. Register on the website and verify your Roblox account first.', p_username; end if;
  update accounts set status = 'approved', reviewed_at = now() where user_id = a.user_id;
  insert into role_assignments (user_id, role_id) values (a.user_id, rid);
  return a.roblox_username || ' is now the system administrator.';
end $$;

-- ───────────── Lock down access ─────────────
revoke all on all tables in schema public from public, anon, authenticated;
revoke all on all sequences in schema public from public, anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
revoke all on all functions in schema app from public;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

grant usage on schema app to authenticated;
grant select on all tables in schema public to authenticated;
grant execute on function app.is_approved(), app.my_personnel(), app.has_global(text), app.scope_units(text), app.my_units(), app.my_grade(), app.my_appointment(), app.my_roles(), app.subtree(bigint), app.sees_application(public.applications) to authenticated;

grant execute on function public.me(), public.record_sign_in(), public.reply_registration(text), public.review_account(uuid,text,text,bigint,bigint,bigint),
  public.create_personnel(bigint,text,bigint,bigint,bigint,date,text), public.edit_personnel(bigint,text,text,date,text), public.change_rank(bigint,bigint,date,text),
  public.change_posting(bigint,bigint,bigint,date,text), public.discharge(bigint,date,text), public.reinstate(bigint,text), public.add_service_note(bigint,text,text,date),
  public.award_training(bigint,bigint,date,text), public.remove_training(bigint,text), public.search_personnel(text,bigint,bigint,text,int,int), public.progression(bigint),
  public.list_applications(text,text,int,int), public.submit_application(text,text,bigint), public.comment_application(bigint,text), public.withdraw_application(bigint),
  public.decide_application(bigint,text,text,bigint), public.assign_role(uuid,bigint,bigint), public.unassign_role(bigint), public.save_role(bigint,text,text,int,int,text[]),
  public.delete_role(bigint), public.list_accounts(text,text,int,int), public.save_item(text,bigint,jsonb), public.delete_item(text,bigint), public.directory(text,bigint,int,int),
  public.chain_of_command(), public.admin_summary(), public.toggle_favourite(text), public.add_bookmark(text,text), public.delete_bookmark(bigint) to authenticated;
grant execute on function public.svc_begin_registration(uuid,bigint,text,text,text,text,text), public.svc_mark_verified(uuid,bigint,text), public.svc_get_account(uuid), public.svc_update_profile(bigint,text,text,text) to service_role;
