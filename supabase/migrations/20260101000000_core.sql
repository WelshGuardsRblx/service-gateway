-- Service Gateway: core schema.
-- Rules of the house:
--   * Browsers may only READ tables, and only the rows row level security allows.
--   * Every WRITE goes through a function that checks permission first.
--   * Every change to a managed table is written to audit_log by a trigger.

create schema if not exists app;

-- ───────────── Reference data ─────────────
create table public.settings (
  id int primary key default 1 check (id = 1),
  site_name text not null default 'Service Gateway' check (length(site_name) between 2 and 60),
  group_name text not null default 'British Armed Forces Roblox Community' check (length(group_name) between 2 and 100),
  service_number_prefix text not null default 'RB' check (service_number_prefix ~ '^[A-Z]{0,4}$'),
  registration_open boolean not null default true
);
create table public.units (
  id bigint generated always as identity primary key,
  parent_id bigint references public.units(id),
  name text not null unique check (length(name) between 2 and 100),
  short_name text not null default '' check (length(short_name) <= 20),
  kind text not null default 'regiment' check (kind in ('headquarters','formation','regiment','battalion','company','platoon','department')),
  commander_id bigint,
  sort int not null default 0
);
create table public.ranks (
  id bigint generated always as identity primary key,
  name text not null unique check (length(name) between 2 and 60),
  abbreviation text not null check (length(abbreviation) between 1 and 12),
  code text not null default '',
  grade int not null unique check (grade between 1 and 99),
  category text not null check (category in ('Other Ranks','NCO','Warrant Officer','Officer'))
);
create table public.appointments (
  id bigint generated always as identity primary key,
  name text not null unique check (length(name) between 2 and 80),
  seniority int not null default 0
);
create table public.courses (
  id bigint generated always as identity primary key,
  code text not null unique check (length(code) between 1 and 20),
  name text not null check (length(name) between 2 and 100),
  kind text not null default 'course' check (kind in ('course','qualification')),
  description text not null default '',
  open_for_applications boolean not null default true,
  valid_days int check (valid_days > 0)
);

-- ───────────── People ─────────────
create sequence public.service_number_seq start 100001;
create table public.personnel (
  id bigint generated always as identity primary key,
  service_number text not null unique,
  roblox_id bigint not null unique check (roblox_id > 0),
  roblox_username text not null check (roblox_username ~ '^[A-Za-z0-9_]{3,20}$'),
  display_name text not null default '',
  avatar_url text not null default '',
  rank_id bigint not null references public.ranks(id),
  rank_since date not null default current_date,
  unit_id bigint not null references public.units(id),
  appointment_id bigint references public.appointments(id),
  status text not null default 'active' check (status in ('active','reserve','discharged')),
  enlisted_on date not null default current_date,
  discharged_on date,
  created_at timestamptz not null default now()
);
create index on public.personnel (unit_id);
create index on public.personnel (rank_id);
create index on public.personnel (lower(roblox_username));
alter table public.units add constraint units_commander_fk foreign key (commander_id) references public.personnel(id) on delete set null;

create table public.accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  roblox_id bigint not null,
  roblox_username text not null,
  display_name text not null default '',
  avatar_url text not null default '',
  verify_code text not null,
  verified_at timestamptz,
  status text not null default 'unverified' check (status in ('unverified','pending','info_requested','approved','rejected','suspended')),
  applicant_message text not null default '' check (length(applicant_message) <= 2000),
  admin_message text not null default '' check (length(admin_message) <= 2000),
  personnel_id bigint unique references public.personnel(id),
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  last_sign_in timestamptz,
  previous_sign_in timestamptz
);
-- A Roblox account can only be claimed once its owner has proved it.
create unique index accounts_verified_roblox on public.accounts (roblox_id) where verified_at is not null;
create index on public.accounts (status);

create table public.service_events (
  id bigint generated always as identity primary key,
  personnel_id bigint not null references public.personnel(id) on delete cascade,
  kind text not null check (kind in ('enlistment','promotion','demotion','transfer','appointment','training','discharge','reinstatement','status','note')),
  effective_on date not null default current_date,
  summary text not null check (length(summary) between 1 and 300),
  note text not null default '' check (length(note) <= 2000),
  recorded_by uuid,
  recorded_by_name text not null default '',
  created_at timestamptz not null default now()
);
create index on public.service_events (personnel_id, effective_on desc);

create table public.training_records (
  id bigint generated always as identity primary key,
  personnel_id bigint not null references public.personnel(id) on delete cascade,
  course_id bigint not null references public.courses(id),
  awarded_on date not null default current_date,
  expires_on date,
  note text not null default '' check (length(note) <= 1000),
  created_at timestamptz not null default now(),
  unique (personnel_id, course_id, awarded_on)
);

create table public.rank_requirements (
  id bigint generated always as identity primary key,
  rank_id bigint not null references public.ranks(id) on delete cascade,
  kind text not null check (kind in ('course','days_in_rank','days_in_service')),
  course_id bigint references public.courses(id),
  days int check (days > 0),
  check ((kind = 'course' and course_id is not null and days is null) or (kind <> 'course' and days is not null and course_id is null))
);

create table public.applications (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.accounts(user_id) on delete cascade,
  personnel_id bigint references public.personnel(id) on delete cascade,
  type text not null check (type in ('enlistment','promotion','transfer','course','amendment')),
  target_rank_id bigint references public.ranks(id),
  target_unit_id bigint references public.units(id),
  target_course_id bigint references public.courses(id),
  statement text not null check (length(statement) between 10 and 4000),
  status text not null default 'submitted' check (status in ('submitted','info_requested','approved','rejected','withdrawn')),
  decision_note text not null default '',
  decided_by uuid,
  decided_by_name text not null default '',
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index on public.applications (status, created_at);
create index on public.applications (user_id);
create table public.application_comments (
  id bigint generated always as identity primary key,
  application_id bigint not null references public.applications(id) on delete cascade,
  author uuid not null,
  author_name text not null,
  body text not null check (length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);

-- ───────────── Roles ─────────────
create table public.permissions (key text primary key, label text not null, area text not null, sort int not null);
create table public.roles (
  id bigint generated always as identity primary key,
  name text not null unique check (length(name) between 2 and 60),
  description text not null default '',
  level int not null check (level between 1 and 100),
  max_grade int check (max_grade between 1 and 99),   -- highest rank grade this role may manage; null = no limit
  is_system boolean not null default false
);
create table public.role_permissions (
  role_id bigint references public.roles(id) on delete cascade,
  permission text references public.permissions(key),
  primary key (role_id, permission)
);
create table public.role_assignments (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.accounts(user_id) on delete cascade,
  role_id bigint not null references public.roles(id),
  unit_id bigint references public.units(id),          -- null = whole organisation
  assigned_by uuid,
  created_at timestamptz not null default now(),
  unique nulls not distinct (user_id, role_id, unit_id)
);

-- ───────────── MODNET ─────────────
create table public.announcements (
  id bigint generated always as identity primary key,
  title text not null check (length(title) between 2 and 150),
  body text not null check (length(body) between 1 and 10000),
  priority text not null default 'routine' check (priority in ('routine','important')),
  unit_id bigint references public.units(id),
  author_name text not null default '',
  created_at timestamptz not null default now()
);
create table public.documents (
  id bigint generated always as identity primary key,
  title text not null check (length(title) between 2 and 150),
  reference text not null default '',
  category text not null check (category in ('policy','publication','training','form')),
  body text not null default '' check (length(body) <= 100000),
  url text not null default '' check (url = '' or url ~ '^https://'),
  min_grade int check (min_grade between 1 and 99),
  appointment_id bigint references public.appointments(id),
  role_id bigint references public.roles(id) on delete restrict,
  unit_id bigint references public.units(id),
  updated_at timestamptz not null default now(),
  check (body <> '' or url <> '')
);
create table public.links (
  id bigint generated always as identity primary key,
  title text not null check (length(title) between 2 and 100),
  url text not null check (url ~ '^https://'),
  description text not null default '',
  sort int not null default 0
);

-- ───────────── Per-user launcher ─────────────
create table public.favourites (
  user_id uuid references public.accounts(user_id) on delete cascade,
  app_key text check (app_key ~ '^[a-z-]{2,40}$'),
  primary key (user_id, app_key)
);
create table public.bookmarks (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.accounts(user_id) on delete cascade,
  title text not null check (length(title) between 1 and 100),
  url text not null check (url ~ '^https://')
);

create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor uuid,
  actor_name text not null,
  action text not null,
  entity text not null,
  entity_id text,
  subject text not null default '',
  personnel_id bigint,
  unit_id bigint,
  old_data jsonb,
  new_data jsonb
);
create index on public.audit_log (at desc);
create index on public.audit_log (personnel_id);

-- ───────────── Permission engine ─────────────
create function app.is_approved() returns boolean language sql stable security definer set search_path = public, pg_temp as
$$ select exists (select 1 from accounts where user_id = auth.uid() and status = 'approved') $$;

create function app.my_personnel() returns bigint language sql stable security definer set search_path = public, pg_temp as
$$ select personnel_id from accounts where user_id = auth.uid() and status = 'approved' $$;

create function app.my_name() returns text language sql stable security definer set search_path = public, pg_temp as
$$ select coalesce((select roblox_username from accounts where user_id = auth.uid()), 'System') $$;

-- Holds the permission across the whole organisation.
create function app.has_global(p text) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from accounts a join role_assignments ra on ra.user_id = a.user_id
    join role_permissions rp on rp.role_id = ra.role_id
    where a.user_id = auth.uid() and a.status = 'approved' and ra.unit_id is null and rp.permission in (p, 'system.manage'))
$$;
-- Every unit in which the permission is held (assigned unit plus everything beneath it).
create function app.scope_units(p text) returns setof bigint language sql stable security definer set search_path = public, pg_temp as $$
  with recursive t as (
    select ra.unit_id as id from accounts a join role_assignments ra on ra.user_id = a.user_id
    join role_permissions rp on rp.role_id = ra.role_id
    where a.user_id = auth.uid() and a.status = 'approved' and ra.unit_id is not null and rp.permission = p
    union select u.id from units u join t on u.parent_id = t.id)
  select id from t
$$;
create function app.is_sysadmin() returns boolean language sql stable security definer set search_path = public, pg_temp as
$$ select app.has_global('system.manage') $$;

-- Permission for a given unit and, optionally, a rank grade.
create function app.can(p text, p_unit bigint, p_grade int default null) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  with recursive up as (
    select id, parent_id from units where id = p_unit
    union select u.id, u.parent_id from units u join up on u.id = up.parent_id)
  select app.is_sysadmin() or exists (
    select 1 from accounts a join role_assignments ra on ra.user_id = a.user_id
    join roles r on r.id = ra.role_id join role_permissions rp on rp.role_id = r.id
    where a.user_id = auth.uid() and a.status = 'approved' and rp.permission = p
      and (ra.unit_id is null or ra.unit_id in (select id from up))
      and (p_grade is null or r.max_grade is null or p_grade <= r.max_grade))
$$;
create function app.max_level(p_user uuid) returns int language sql stable security definer set search_path = public, pg_temp as
$$ select coalesce(max(r.level), 0) from role_assignments ra join roles r on r.id = ra.role_id where ra.user_id = p_user $$;

create function app.need(ok boolean, msg text default 'You do not have permission to do that.') returns void language plpgsql as
$$ begin if ok is not true then raise exception '%', msg using errcode = '42501'; end if; end $$;

-- Loads a person and checks the caller may act on them. Nobody but a system administrator may act on their own record.
create function app.guard(p text, pid bigint) returns public.personnel language plpgsql security definer set search_path = public, pg_temp as $$
declare rec personnel; g int;
begin
  select * into rec from personnel where id = pid for update;
  if rec.id is null then raise exception 'That record was not found, or you do not have permission to manage it.' using errcode = '42501'; end if;
  select grade into g from ranks where id = rec.rank_id;
  perform app.need(app.can(p, rec.unit_id, g), 'That record was not found, or you do not have permission to manage it.');
  perform app.need(rec.id is distinct from app.my_personnel() or app.is_sysadmin(), 'You cannot administer your own record. Ask another administrator.');
  return rec;
end $$;

create function app.event(pid bigint, k text, d date, s text, n text default '') returns void language sql security definer set search_path = public, pg_temp as $$
  insert into service_events (personnel_id, kind, effective_on, summary, note, recorded_by, recorded_by_name)
  values (pid, k, coalesce(d, current_date), s, coalesce(n, ''), auth.uid(), app.my_name())
$$;

-- ───────────── Audit ─────────────
create function app.audit() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare o jsonb; n jsonb; j jsonb; pid bigint; uid bigint;
begin
  if tg_op <> 'INSERT' then o := to_jsonb(old) - 'verify_code'; end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new) - 'verify_code'; end if;
  if tg_op = 'UPDATE' and (o - array['last_sign_in','previous_sign_in']) = (n - array['last_sign_in','previous_sign_in']) then return null; end if;
  j := coalesce(n, o);
  pid := case when tg_table_name = 'personnel' then (j->>'id')::bigint else (j->>'personnel_id')::bigint end;
  uid := coalesce((j->>'unit_id')::bigint, (select unit_id from personnel where id = pid));
  insert into audit_log (actor, actor_name, action, entity, entity_id, subject, personnel_id, unit_id, old_data, new_data)
  values (auth.uid(), app.my_name(), lower(tg_op), tg_table_name, coalesce(j->>'id', j->>'user_id', j->>'role_id'),
    concat_ws(', ', coalesce(j->>'roblox_username', (select roblox_username from personnel where id = pid), (select roblox_username from accounts where user_id = (j->>'user_id')::uuid)),
      case when tg_table_name in ('role_assignments','role_permissions') then (select name from roles where id = (j->>'role_id')::bigint) end,
      (select label from permissions where key = j->>'permission'), j->>'name', j->>'title', j->>'summary'), pid, uid, o, n);
  return null;
end $$;
do $$ declare t text; begin
  foreach t in array array['settings','units','ranks','appointments','courses','personnel','accounts','service_events','training_records','rank_requirements','applications','application_comments','roles','role_permissions','role_assignments','announcements','documents','links'] loop
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function app.audit()', t);
  end loop; end $$;

create function app.immutable() returns trigger language plpgsql as
$$ begin raise exception 'The audit log cannot be changed.'; end $$;
create trigger audit_immutable before update or delete on public.audit_log for each row execute function app.immutable();
create trigger audit_no_truncate before truncate on public.audit_log for each statement execute function app.immutable();

create function app.check_unit_tree() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.parent_id is not null and exists (
    with recursive up as (select id, parent_id from units where id = new.parent_id
      union select u.id, u.parent_id from units u join up on u.id = up.parent_id)
    select 1 from up where id = new.id) then
    raise exception 'A unit cannot sit beneath itself.';
  end if;
  return new;
end $$;
create trigger unit_tree before update of parent_id on public.units for each row execute function app.check_unit_tree();

create function app.keep_sysadmin() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from role_assignments ra join role_permissions rp on rp.role_id = ra.role_id join accounts a on a.user_id = ra.user_id
    where rp.permission = 'system.manage' and ra.unit_id is null and a.status = 'approved') then
    raise exception 'At least one active system administrator must remain.';
  end if;
  return null;
end $$;
create trigger keep_sysadmin after delete on public.role_assignments for each statement execute function app.keep_sysadmin();

-- ───────────── Row level security ─────────────
do $$ declare t record; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
  end loop; end $$;

do $$ declare t text; begin
  foreach t in array array['units','ranks','appointments','courses','rank_requirements','roles','links'] loop
    execute format('create policy read_approved on public.%I for select to authenticated using ((select app.is_approved()))', t);
  end loop; end $$;

create policy read_personnel on public.personnel for select to authenticated using (
  id = (select app.my_personnel()) or (select app.has_global('personnel.view')) or unit_id in (select app.scope_units('personnel.view')));
create policy read_events on public.service_events for select to authenticated using (personnel_id in (select id from public.personnel));
create policy read_training on public.training_records for select to authenticated using (personnel_id in (select id from public.personnel));

create policy read_accounts on public.accounts for select to authenticated using (
  user_id = auth.uid() or (select app.has_global('accounts.review')) or (select app.has_global('roles.assign'))
  or personnel_id in (select id from public.personnel p where p.unit_id in (select app.scope_units('roles.assign'))));

create function app.sees_application(a public.applications) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select a.user_id = auth.uid() or app.can('applications.review', coalesce((select unit_id from personnel where id = a.personnel_id), a.target_unit_id))
$$;
create policy read_applications on public.applications for select to authenticated using (app.sees_application(applications));
create policy read_comments on public.application_comments for select to authenticated using (application_id in (select id from public.applications));

create policy read_permissions on public.permissions for select to authenticated using ((select app.has_global('system.manage')));
create policy read_role_permissions on public.role_permissions for select to authenticated using ((select app.has_global('system.manage')));
create policy read_assignments on public.role_assignments for select to authenticated using (user_id in (select user_id from public.accounts));

-- Own unit: unit you belong to, plus the units above it.
create function app.my_units() returns setof bigint language sql stable security definer set search_path = public, pg_temp as $$
  with recursive up as (select u.id, u.parent_id from units u join personnel p on p.unit_id = u.id where p.id = app.my_personnel()
    union select u.id, u.parent_id from units u join up on u.id = up.parent_id) select id from up
$$;
create policy read_announcements on public.announcements for select to authenticated using (
  (select app.is_approved()) and (unit_id is null or unit_id in (select app.my_units()) or (select app.has_global('content.manage')) or unit_id in (select app.scope_units('content.manage'))));

create function app.my_grade() returns int language sql stable security definer set search_path = public, pg_temp as
$$ select coalesce((select r.grade from personnel p join ranks r on r.id = p.rank_id where p.id = app.my_personnel() and p.status <> 'discharged'), 0) $$;
create function app.my_appointment() returns bigint language sql stable security definer set search_path = public, pg_temp as
$$ select appointment_id from personnel where id = app.my_personnel() and status <> 'discharged' $$;
create function app.my_roles() returns setof bigint language sql stable security definer set search_path = public, pg_temp as
$$ select role_id from role_assignments where user_id = auth.uid() $$;
-- Every restriction set on a document must be met. Content managers for the whole organisation can see all.
create policy read_documents on public.documents for select to authenticated using (
  (select app.is_approved()) and ((select app.has_global('content.manage')) or (
    (min_grade is null or min_grade <= (select app.my_grade()))
    and (appointment_id is null or appointment_id = (select app.my_appointment()))
    and (role_id is null or role_id in (select app.my_roles()))
    and (unit_id is null or unit_id in (select app.my_units())))));

create policy own_favourites on public.favourites for select to authenticated using (user_id = auth.uid());
create policy own_bookmarks on public.bookmarks for select to authenticated using (user_id = auth.uid());
create policy read_audit on public.audit_log for select to authenticated using (
  (select app.has_global('audit.view')) or unit_id in (select app.scope_units('audit.view')));

-- ───────────── Starting data ─────────────
insert into public.settings default values;
insert into public.permissions (key, label, area, sort) values
 ('personnel.view','View personnel records','Personnel',1),
 ('personnel.create','Create personnel records','Personnel',2),
 ('personnel.edit','Edit record details and service history','Personnel',3),
 ('personnel.promote','Change ranks','Personnel',4),
 ('personnel.transfer','Change units and appointments','Personnel',5),
 ('personnel.discharge','Discharge and reinstate','Personnel',6),
 ('training.award','Record and remove training','Personnel',7),
 ('applications.review','Review applications','Administration',8),
 ('accounts.review','Review new accounts (organisation-wide only)','Administration',9),
 ('roles.assign','Assign roles below own level','Administration',10),
 ('structure.manage','Manage units, ranks, appointments and courses (organisation-wide only)','Administration',11),
 ('content.manage','Publish MODNET content','Administration',12),
 ('audit.view','View the audit log','Administration',13),
 ('system.manage','Full system administration (organisation-wide only)','System',14);

insert into public.ranks (name, abbreviation, code, grade, category) values
 ('Private','Pte','OR-2',1,'Other Ranks'),('Lance Corporal','LCpl','OR-3',2,'NCO'),('Corporal','Cpl','OR-4',3,'NCO'),
 ('Sergeant','Sgt','OR-6',4,'NCO'),('Staff Sergeant','SSgt','OR-7',5,'NCO'),
 ('Warrant Officer Class 2','WO2','OR-8',6,'Warrant Officer'),('Warrant Officer Class 1','WO1','OR-9',7,'Warrant Officer'),
 ('Second Lieutenant','2Lt','OF-1',8,'Officer'),('Lieutenant','Lt','OF-1',9,'Officer'),('Captain','Capt','OF-2',10,'Officer'),
 ('Major','Maj','OF-3',11,'Officer'),('Lieutenant Colonel','Lt Col','OF-4',12,'Officer'),('Colonel','Col','OF-5',13,'Officer'),
 ('Brigadier','Brig','OF-6',14,'Officer'),('Major General','Maj Gen','OF-7',15,'Officer'),
 ('Lieutenant General','Lt Gen','OF-8',16,'Officer'),('General','Gen','OF-9',17,'Officer');
insert into public.units (name, short_name, kind) values ('Headquarters','HQ','headquarters');
insert into public.appointments (name, seniority) values
 ('Commanding Officer',100),('Second in Command',90),('Adjutant',80),('Regimental Sergeant Major',75),('Officer Commanding',70),
 ('Company Sergeant Major',60),('Platoon Commander',50),('Platoon Sergeant',40),('Section Commander',30),('Instructor',20),('Rifleman',0);

insert into public.roles (name, description, level, max_grade, is_system) values
 ('System Administrator','Full control of the system.',100,null,true),
 ('Headquarters','Organisation-wide personnel and content management.',80,null,false),
 ('Regimental Command','Commands a regiment, including discharges and role assignment.',60,11,false),
 ('Regimental Administrator','Keeps a regiment''s records and reviews applications.',40,7,false),
 ('NCO','Views their unit''s records and logs training.',20,3,false);
insert into public.role_permissions select r.id, p.key from public.roles r cross join public.permissions p
 where (r.name = 'System Administrator')
  or (r.name = 'Headquarters' and p.key <> 'system.manage')
  or (r.name = 'Regimental Command' and p.key in ('personnel.view','personnel.create','personnel.edit','personnel.promote','personnel.transfer','personnel.discharge','training.award','applications.review','roles.assign','content.manage','audit.view'))
  or (r.name = 'Regimental Administrator' and p.key in ('personnel.view','personnel.create','personnel.edit','personnel.promote','personnel.transfer','training.award','applications.review'))
  or (r.name = 'NCO' and p.key in ('personnel.view','training.award'));
