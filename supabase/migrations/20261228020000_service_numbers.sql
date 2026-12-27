-- Service numbers: a four-digit block (3047) followed by four random digits, for example 30473923.
-- When every number in a block has been issued, the next block (3048) is used.

-- Every number ever issued. It outlives the person's record, so a number is never given to someone else.
create table public.issued_service_numbers (
  number text primary key,
  personnel_id bigint references public.personnel(id) on delete set null
);
alter table public.issued_service_numbers enable row level security;
revoke all on public.issued_service_numbers from public, anon, authenticated;

create function app.record_service_number() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into issued_service_numbers (number, personnel_id) values (new.service_number, new.id)
  on conflict (number) do update set personnel_id = excluded.personnel_id where issued_service_numbers.personnel_id = excluded.personnel_id;
  if not found then raise exception 'Service number % has already been issued to someone else.', new.service_number; end if;
  return null;
end $$;
create trigger record_service_number after insert or update of service_number on public.personnel for each row execute function app.record_service_number();

alter table public.settings drop constraint settings_service_number_prefix_check;
update public.settings set service_number_prefix = '3047';
alter table public.settings alter column service_number_prefix set default '3047';
alter table public.settings add constraint settings_service_number_prefix_check check (service_number_prefix ~ '^[0-9]{4}$');

create function app.next_service_number() returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare block int; num text;
begin
  perform pg_advisory_xact_lock(30470000); -- one at a time, so two people can never be given the same number
  for block in (select service_number_prefix::int from settings) .. 9999 loop
    select c.n into num from (select lpad(block::text, 4, '0') || lpad(g::text, 4, '0') as n from generate_series(0, 9999) g) c
      where not exists (select 1 from issued_service_numbers i where i.number = c.n) order by random() limit 1;
    if num is not null then return num; end if;
  end loop;
  raise exception 'There are no service numbers left. Choose a lower starting block in Settings.';
end $$;
revoke all on function app.next_service_number(), app.record_service_number() from public;

create or replace function app.new_personnel(p_roblox_id bigint, p_username text, p_display text, p_avatar text, p_rank bigint, p_unit bigint, p_appt bigint, p_enlisted date, p_number text)
returns bigint language plpgsql security definer set search_path = public, pg_temp as $$
declare g int; pid bigint; num text; rec record;
begin
  select * into rec from ranks where id = p_rank; g := rec.grade;
  if g is null then raise exception 'Choose a rank.'; end if;
  if not exists (select 1 from units where id = p_unit) then raise exception 'Choose a unit.'; end if;
  perform app.need(app.can('personnel.create', p_unit, g), 'You cannot create a record at that rank or in that unit.');
  if p_enlisted > current_date then raise exception 'The enlistment date cannot be in the future.'; end if;
  if exists (select 1 from personnel where roblox_id = p_roblox_id) then raise exception 'That Roblox user already has a personnel record.'; end if;
  num := coalesce(nullif(trim(p_number), ''), app.next_service_number());
  if exists (select 1 from personnel where service_number = num) then raise exception 'Service number % is already in use.', num; end if;
  insert into personnel (service_number, roblox_id, roblox_username, display_name, avatar_url, rank_id, unit_id, appointment_id, enlisted_on, rank_since)
  values (num, p_roblox_id, p_username, coalesce(p_display,''), coalesce(p_avatar,''), p_rank, p_unit, p_appt, coalesce(p_enlisted, current_date), coalesce(p_enlisted, current_date)) returning id into pid;
  perform app.event(pid, 'enlistment', p_enlisted, 'Enlisted as ' || rec.name || ', ' || app.unit_name(p_unit));
  update accounts set personnel_id = pid where roblox_id = p_roblox_id and verified_at is not null and personnel_id is null;
  return pid;
end $$;

-- Give everyone already on the system, including the archive, a number in the new style.
do $$ declare p record; begin
  for p in select id from public.personnel order by id loop
    update public.personnel set service_number = app.next_service_number() where id = p.id;
  end loop; end $$;
drop sequence public.service_number_seq;
