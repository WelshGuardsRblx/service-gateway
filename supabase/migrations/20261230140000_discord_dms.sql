-- Private Discord messages: tells someone when their record, a request or a comment changes, with a link.
-- They never include reasons or comments, only what happened. The details stay on the website.
-- Nobody is messaged about something they did themselves, and anyone can turn these off.

alter table public.accounts add column discord_dms boolean not null default true;
alter table public.discord_config add column dms boolean not null default true;
create table public.discord_dms (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.accounts(user_id) on delete cascade,
  body text not null check (length(body) <= 400),
  path text not null,
  status text not null default 'waiting' check (status in ('waiting','sending')),
  attempts int not null default 0, not_before timestamptz not null default now(), claimed_at timestamptz, created_at timestamptz not null default now()
);
create index on public.discord_dms (user_id);
alter table public.discord_dms enable row level security;
revoke all on public.discord_dms from public, anon, authenticated;

create function app.discord_dm(p_user uuid, p_body text, p_path text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_user is null or p_user is not distinct from auth.uid() or not exists (select 1 from discord_config where connected_at is not null and dms)
    or not exists (select 1 from accounts a join auth.identities i on i.user_id = a.user_id and i.provider = 'discord' where a.user_id = p_user and a.discord_dms) then return; end if;
  insert into discord_dms (user_id, body, path) values (p_user, left(p_body, 400), p_path);
  perform app.discord_wake();
end $$;
create function app.user_of(p_person bigint) returns uuid language sql stable security definer set search_path = public, pg_temp as $$ select user_id from accounts where personnel_id = p_person $$;

-- As with the channel posts, a problem here is logged and never stops the change itself.
create function app.discord_dm_on_change() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid; x record; t text; o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end; changed boolean;
begin
  if tg_op = 'UPDATE' and o = to_jsonb(new) then return null; end if;
  case tg_table_name
    when 'service_events' then perform app.discord_dm(app.user_of(new.personnel_id), 'Your service record was updated: ' || new.summary || '.', '/record');
    when 'personnel' then
      -- Rank, unit and status changes already add a line of history. This is for the details that do not.
      if (new.service_number, new.enlisted_on) is distinct from (o->>'service_number', (o->>'enlisted_on')::date) then perform app.discord_dm(app.user_of(new.id), 'Your service details were changed.', '/record'); end if;
    when 'applications' then
      if new.status is distinct from o->>'status' and new.status in ('approved','rejected') then perform app.discord_dm(new.user_id, 'Your ' || case new.type when 'amendment' then 'record correction' else new.type end || ' application was ' || new.status || '.', '/applications/' || new.id); end if;
    when 'application_comments' then
      select a.user_id, a.type, a.status into x from applications a where a.id = new.application_id;
      if new.author <> x.user_id then perform app.discord_dm(x.user_id, new.author_name || case when x.status = 'info_requested' then ' needs more information about' else ' left a message on' end || ' your application.', '/applications/' || new.application_id);
      else -- the applicant replied, so tell the staff already in the conversation
        for u in select distinct author from application_comments where application_id = new.application_id and author <> x.user_id loop perform app.discord_dm(u, new.author_name || ' replied on their application.', '/applications/' || new.application_id); end loop;
      end if;
    when 'leave_requests' then
      u := app.user_of(new.personnel_id);
      if new.status is distinct from o->>'status' then
        if new.status = 'approved' then perform app.discord_dm(u, 'Your leave from ' || app.day(new.starts_on) || ' to ' || app.day(new.ends_on) || ' was approved.', '/leave');
        elsif new.status = 'denied' then perform app.discord_dm(u, 'Your leave request was denied.', '/leave');
        elsif new.status = 'withdrawn' then perform app.discord_dm(u, 'Your leave was cancelled.', '/leave'); end if;
      elsif new.ends_on is distinct from (o->>'ends_on')::date then perform app.discord_dm(u, 'Your leave now ends on ' || app.day(new.ends_on) || '.', '/leave'); end if;
    when 'discharge_requests' then
      u := app.user_of(new.personnel_id);
      if tg_op = 'INSERT' then if new.on_behalf then perform app.discord_dm(u, 'Your company has requested your discharge. The CO will decide.', '/leave'); end if;
      elsif new.status is distinct from o->>'status' then
        t := case new.status when 'co' then 'was supported and is now with the CO' when 'approved' then 'was approved' when 'denied' then 'was denied' end;
        if t is not null then
          perform app.discord_dm(u, 'Your discharge request ' || t || '.', '/leave');
          if new.on_behalf then perform app.discord_dm(new.requested_by, 'The discharge request you made for ' || (app.discord_person(new.personnel_id)->>'receiver') || ' ' || t || '.', '/admin/discharges'); end if;
        end if;
      end if;
    when 'conduct_records' then
      u := app.user_of(new.personnel_id); t := case new.kind when 'fine' then 'fine' when 'warning' then 'formal warning' when 'awol' then 'AWOL notice' else 'suspension from duty' end;
      if new.kind = 'fine' then
        -- They are not told about a fine until it counts.
        if new.stage is distinct from o->>'stage' and new.stage in ('approved','denied') then
          if new.stage = 'approved' then perform app.discord_dm(u, 'You have been given a fine.', '/record'); end if;
          perform app.discord_dm(new.issued_by, 'The fine you issued to ' || (app.discord_person(new.personnel_id)->>'receiver') || ' was ' || new.stage || '.', '/admin/discipline');
        end if;
        if new.stage <> 'approved' then return null; end if;
      elsif tg_op = 'INSERT' then perform app.discord_dm(u, case when new.kind = 'suspension' then 'You have been suspended from duty.' else 'You have been given ' || case new.kind when 'awol' then 'an ' else 'a ' end || t || '.' end, '/record'); end if;
      if tg_op = 'UPDATE' then
        if new.closed_on is not null and o->>'closed_on' is null then perform app.discord_dm(u, 'Your ' || t || case when new.kind = 'suspension' then ' was lifted.' else ' was withdrawn.' end, '/record');
        elsif new.kind = 'suspension' and (new.investigation, new.deadline, new.ends_on) is distinct from (o->>'investigation', (o->>'deadline')::date, (o->>'ends_on')::date) then perform app.discord_dm(u, 'Your suspension was updated.', '/record'); end if;
      end if;
    when 'vacancy_applications' then
      if new.status is distinct from o->>'status' and new.status in ('accepted','rejected') then perform app.discord_dm(app.user_of(new.personnel_id), 'Your application for ' || (select title from vacancies where id = new.vacancy_id) || ' was ' || case new.status when 'accepted' then 'accepted' else 'turned down' end || '.', '/vacancies/' || new.vacancy_id); end if;
    when 'course_bookings' then
      -- Passing already shows up as a change to their record.
      if new.status is distinct from o->>'status' and new.status in ('approved','denied','failed') then
        select coalesce(e.title, c.name) as name into x from course_events e left join courses c on c.id = e.course_id where e.id = new.event_id;
        perform app.discord_dm(app.user_of(new.personnel_id), case when new.status = 'approved' and o->>'status' in ('passed','failed') then 'Your result for ' || x.name || ' was undone.' when new.status = 'approved' then 'Your place on ' || x.name || ' is confirmed.' when new.status = 'failed' then 'Your result for ' || x.name || ' is in. You did not pass this time.' else 'Your booking for ' || x.name || ' was turned down.' end, '/courses/' || new.event_id);
      end if;
    when 'course_events' then
      select coalesce(new.title, (select name from courses where id = new.course_id)) as name into x;
      t := case when new.cancelled_reason is not null and o->>'cancelled_reason' is null then x.name || ' has been cancelled.' when new.starts_at is distinct from (o->>'starts_at')::timestamptz then x.name || ' has moved to a new date or time.' when new.location is distinct from o->>'location' then x.name || ' has moved to a new place.' end;
      if t is not null then for u in select app.user_of(personnel_id) from course_bookings where event_id = new.id and status in ('pending','approved') loop perform app.discord_dm(u, t, '/courses/' || new.id); end loop; end if;
    when 'accounts' then
      t := case new.status when 'approved' then case when o->>'status' = 'suspended' then 'Your access to the website has been restored.' else 'Your account has been approved. Welcome!' end when 'rejected' then 'Your registration was not approved.' when 'info_requested' then 'Staff need more information about your registration.' when 'suspended' then 'Your access to the website has been suspended.' end;
      if t is not null then perform app.discord_dm(new.user_id, t, '/'); end if;
    when 'role_assignments' then
      perform app.discord_dm(new.user_id, 'You have been given the ' || (select name from roles where id = new.role_id) || ' role.', '/account');
  end case;
  return null;
exception when others then raise warning 'Discord DM not queued: %', sqlerrm; return null;
end $$;
do $$ declare t text; begin
  foreach t in array array['service_events','role_assignments','application_comments'] loop execute format('create trigger discord_dm after insert on public.%I for each row execute function app.discord_dm_on_change()', t); end loop;
  foreach t in array array['personnel','applications','course_events'] loop execute format('create trigger discord_dm after update on public.%I for each row when (app.not_redacting()) execute function app.discord_dm_on_change()', t); end loop;
  foreach t in array array['leave_requests','discharge_requests','conduct_records','vacancy_applications','course_bookings'] loop execute format('create trigger discord_dm after insert or update on public.%I for each row when (app.not_redacting()) execute function app.discord_dm_on_change()', t); end loop; end $$;
create trigger discord_dm after update of status on public.accounts for each row when (old.status is distinct from new.status and app.not_redacting()) execute function app.discord_dm_on_change();

-- ───────────── For the server function only ─────────────
-- One batch per person, so several changes at once arrive as a single message.
create function public.svc_discord_dm_claim(p_limit int default 8) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid; d text; ids bigint[]; res jsonb := '[]'; conf discord_config;
begin
  select * into conf from discord_config;
  for u in select user_id from discord_dms where (status = 'waiting' and not_before <= now()) or (status = 'sending' and claimed_at < now() - interval '3 minutes') group by user_id order by min(id) limit p_limit loop
    select i.provider_id into d from auth.identities i join accounts a on a.user_id = i.user_id where i.user_id = u and i.provider = 'discord' and a.discord_dms and conf.dms limit 1;
    if d is null then delete from discord_dms where user_id = u; continue; end if;
    select array_agg(id order by id) into ids from (select id from discord_dms where user_id = u and ((status = 'waiting' and not_before <= now()) or (status = 'sending' and claimed_at < now() - interval '3 minutes')) order by id limit 10 for update skip locked) x;
    if ids is null then continue; end if;
    update discord_dms set status = 'sending', claimed_at = now(), attempts = attempts + 1 where id = any(ids);
    res := res || jsonb_build_object('ids', ids, 'to', d, 'server', conf.guild_name, 'site', conf.site_url, 'lines', (select jsonb_agg(jsonb_build_object('body', body, 'path', path) order by id) from discord_dms where id = any(ids)));
  end loop;
  return res;
end $$;
-- Sent, or not worth trying again. Nothing is kept afterwards.
create function public.svc_discord_dm_done(p_ids bigint[]) returns void language sql security definer set search_path = public, pg_temp as $$ delete from discord_dms where id = any(p_ids) $$;
create function public.svc_discord_dm_retry(p_ids bigint[], p_wait int, p_counts boolean default true) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_counts then delete from discord_dms where id = any(p_ids) and attempts >= 5; end if;
  update discord_dms set status = 'waiting', attempts = attempts - case when p_counts then 0 else 1 end, not_before = now() + make_interval(secs => p_wait) where id = any(p_ids);
end $$;

-- ───────────── Switches ─────────────
create function public.set_my_discord_dms(p_on boolean) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform app.need(auth.uid() is not null);
  update accounts set discord_dms = p_on where user_id = auth.uid(); if not p_on then delete from discord_dms where user_id = auth.uid(); end if;
end $$;
create function public.set_all_discord_dms(p_on boolean) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin perform app.need(app.is_sysadmin()); update discord_config set dms = p_on where id = 1; if not p_on then delete from discord_dms where id > 0; end if; end $$;
create or replace function public.discord_setup() returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform app.need(app.is_sysadmin());
  return (select jsonb_build_object('guild_name', c.guild_name, 'connected_at', c.connected_at, 'automatic', to_regnamespace('net') is not null, 'dms', c.dms,
    'linked', (select count(distinct a.user_id) from accounts a join auth.identities i on i.user_id = a.user_id and i.provider = 'discord' where a.status = 'approved'), 'members', (select count(*) from accounts where status = 'approved'),
    'channels', (select jsonb_agg(to_jsonb(x) order by x.sort) from discord_channels x), 'waiting', (select count(*) from discord_outbox where status in ('waiting','sending')) + (select count(*) from discord_dms),
    'failed', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'kind', o.kind, 'error', o.error, 'created_at', o.created_at) order by o.id desc) from discord_outbox o where o.status = 'failed'), '[]')) from discord_config c);
end $$;

revoke all on function app.discord_dm(uuid, text, text), app.user_of(bigint), app.discord_dm_on_change() from public;
do $$ declare f text; begin
  foreach f in array array['set_my_discord_dms(boolean)','set_all_discord_dms(boolean)'] loop execute format('revoke all on function public.%s from public, anon, authenticated', f); execute format('grant execute on function public.%s to authenticated', f); end loop;
  foreach f in array array['svc_discord_dm_claim(int)','svc_discord_dm_done(bigint[])','svc_discord_dm_retry(bigint[],int,boolean)'] loop execute format('revoke all on function public.%s from public, anon, authenticated', f); execute format('grant execute on function public.%s to service_role', f); end loop; end $$;
