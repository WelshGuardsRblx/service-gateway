-- Discord bot. Things that happen on the website are queued here, then posted by the server function
-- in supabase/functions/roblox/discord.js. Nothing is queued until the bot is connected and a channel is chosen.
-- The bot token is never stored here. It lives in Supabase secrets.

create table public.discord_config (
  id int primary key default 1 check (id = 1),
  guild_id text, guild_name text, public_key text, function_url text, site_url text, connected_at timestamptz
);
insert into public.discord_config default values;
create table public.discord_channels (
  kind text primary key, label text not null, sort int not null,
  -- The words in {curly brackets} that this kind of message can use.
  words text[] not null,
  template text not null check (length(template) between 1 and 1500), standard text not null,
  channel_id text check (channel_id ~ '^[0-9]{5,25}$'), channel_name text
);
create table public.discord_outbox (
  id bigint generated always as identity primary key,
  kind text not null references public.discord_channels(kind),
  personnel_id bigint references public.personnel(id) on delete cascade,
  -- Either what to post, or the record to look up when posting, so the message always shows the latest.
  fields jsonb, ref_id bigint,
  status text not null default 'waiting' check (status in ('waiting','sending','sent','failed')),
  attempts int not null default 0, error text, not_before timestamptz not null default now(), claimed_at timestamptz, created_at timestamptz not null default now(),
  check ((fields is null) <> (ref_id is null))
);
create index on public.discord_outbox (status, not_before);
-- Where a record was posted, so later changes edit that message instead of posting again.
create table public.discord_messages (kind text, ref_id bigint, personnel_id bigint references public.personnel(id) on delete cascade, channel_id text not null, message_id text not null, primary key (kind, ref_id));
alter table public.group_check add column tried_at timestamptz;

do $$ declare t text; begin
  foreach t in array array['discord_config','discord_channels','discord_outbox','discord_messages'] loop
    execute format('alter table public.%I enable row level security', t); execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop; end $$;

insert into public.discord_channels (kind, label, sort, words, template, standard) select kind, label, sort, words, t, t from (values
  ('movement', 'Movements', 1, array['receiver','issuer','type','current_unit','new_unit','current_rank','new_rank','reason','date'], E'**Movement**\n> Receiver: {receiver}\n> Submitter: {issuer}\n> Current Sub Unit: {current_unit}\n> New Sub Unit: {new_unit}\n> Current Service Rank: {current_rank}\n> New Service Rank: {new_rank}\n> Reason: {reason}'),
  ('vacancy', 'Vacancies', 2, array['title','details','link','company','appointment','rank','closes'], E'**{title}**\n{details}\n{link}'),
  ('certification', 'Certifications', 3, array['receiver','company','issuer','qualification','date','expires','reason'], E'**Certification**\n> Awardee: {receiver}\n> Awarder: {issuer}\n> Qualification/Course: {qualification}\n> Date Awarded: {date}\n> Expiry Date: {expires}'),
  ('leave', 'RNR notices', 4, array['receiver','company','from','until','days','reason','approved_by'], E'**RNR Notice**\n> Submitter: {receiver}\n> Start Date: {from}\n> End Date: {until}\n> Reason: {reason}'),
  ('suspension', 'Suspensions', 5, array['receiver','company','issuer','reason','investigation','deadline','until','date'], E'**Suspension**\n> Receivers Name: {receiver}\n> Issuers Name: {issuer}\n> Reason: {reason}\n> Investigations Status: {investigation}\n> Deadline: {deadline}'),
  ('awol', 'AWOL notices', 6, array['receiver','company','issuer','reason','date'], E'**AWOL Notice**\n> Receivers Name: {receiver}\n> Issuers Name: {issuer}\n> Reason: {reason}\n> Date: {date}'),
  ('discharge', 'Discharge requests', 7, array['receiver','company','issuer','reason','type','supported_by','recommendation','approved_by','date'], E'**Discharge Request**\n> Receivers Name: {receiver}\n> Issuers Name: {issuer}\n> Reason: {reason}\n> Supported By: {supported_by}\n> Type: {type}\n> Supporters Recommendation: {recommendation}'),
  ('desertion', 'Desertions', 8, array['receiver','company','date'], E'**Desertion**\n> Name: {receiver}\n> Company: {company}\n> Date Noticed: {date}'),
  ('warning', 'Warnings', 9, array['receiver','company','level','issuer','reason','review','date'], E'**{level}**\n> Receivers Name: {receiver}\n> Issuers Name: {issuer}\n> Reason: {reason}\n> Date Of Review: {review}'),
  ('fine', 'Fines', 10, array['receiver','company','issuer','reason','penalty','supported_by','approved_by','date'], E'**Fine**\n> Receivers Name: {receiver}\n> Issuers Name: {issuer}\n> Reason: {reason}\n> Punishment: {penalty}\n> Supported By: {supported_by}\n> Approved By: {approved_by}')
) as x(kind, label, sort, words, t);

-- ───────────── Queueing ─────────────
-- Asks the server function to deliver what is waiting. Does nothing if this database has no way to make web requests.
create function app.discord_wake() returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare u text;
begin
  select function_url into u from discord_config where connected_at is not null;
  if u is not null and to_regnamespace('net') is not null then
    execute 'select net.http_post(url := $1, body := ''{"action":"tick"}''::jsonb, headers := ''{"Content-Type":"application/json"}''::jsonb, timeout_milliseconds := 20000)' using u;
  end if;
exception when others then raise warning 'Discord could not be told: %', sqlerrm;
end $$;
create function app.discord_tell(p_kind text, p_person bigint, p_ref bigint, p_fields jsonb default null) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from discord_config where connected_at is not null) or not exists (select 1 from discord_channels where kind = p_kind and channel_id is not null) then return; end if;
  if p_ref is not null and exists (select 1 from discord_outbox where kind = p_kind and ref_id = p_ref and status = 'waiting') then return; end if;
  insert into discord_outbox (kind, personnel_id, ref_id, fields) values (p_kind, p_person, p_ref, p_fields);
  perform app.discord_wake();
end $$;
create function app.day(d date) returns text language sql immutable as $$ select to_char(d, 'FMDD Mon YYYY') $$;
create function app.discord_person(p_id bigint) returns jsonb language sql stable security definer set search_path = public, pg_temp as
$$ select jsonb_build_object('receiver', r.abbreviation || ' ' || p.roblox_username, 'company', u.name) from personnel p join ranks r on r.id = p.rank_id join units u on u.id = p.unit_id where p.id = p_id $$;

-- A problem here must never stop someone using the website, so every error is swallowed and logged.
create function app.discord_on_change() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare p jsonb; now_unit text; now_rank text;
begin
  case tg_table_name
    when 'service_events' then
      if new.kind = 'training' and new.summary like 'Completed %' then
        perform app.discord_tell('certification', new.personnel_id, null, app.discord_person(new.personnel_id) || jsonb_build_object('qualification', substr(new.summary, 11), 'reason', new.note, 'issuer', app.who(auth.uid()), 'date', app.day(new.effective_on),
          'expires', (select app.day(t.expires_on) from training_records t join courses c on c.id = t.course_id where t.personnel_id = new.personnel_id and c.name = substr(new.summary, 11) and t.awarded_on = new.effective_on)));
      elsif new.kind in ('promotion','demotion','transfer') then
        -- The history says "old to new", and the record already holds the new one.
        select jsonb_build_object('receiver', r.abbreviation || ' ' || x.roblox_username), u.name, r.name into p, now_unit, now_rank from personnel x join ranks r on r.id = x.rank_id join units u on u.id = x.unit_id where x.id = new.personnel_id;
        perform app.discord_tell('movement', new.personnel_id, null, p || jsonb_build_object('type', initcap(new.kind), 'reason', new.note, 'issuer', app.who(auth.uid()), 'date', app.day(new.effective_on),
          'current_unit', case when new.kind = 'transfer' then left(new.summary, -length(' to ' || now_unit)) else now_unit end, 'new_unit', case when new.kind = 'transfer' then now_unit else 'No change' end,
          'current_rank', case when new.kind = 'transfer' then now_rank else left(new.summary, -length(' to ' || now_rank)) end, 'new_rank', case when new.kind = 'transfer' then 'No change' else now_rank end));
      end if;
    when 'vacancies' then perform app.discord_tell('vacancy', null, new.id);
    when 'leave_requests' then perform app.discord_tell('leave', new.personnel_id, new.id);
    when 'discharge_requests' then perform app.discord_tell('discharge', new.personnel_id, new.id);
    when 'conduct_records' then perform app.discord_tell(new.kind, new.personnel_id, new.id);
    when 'group_absences' then perform app.discord_tell('desertion', new.personnel_id, null, app.discord_person(new.personnel_id) || jsonb_build_object('date', app.day(new.noticed_on)));
  end case;
  return null;
exception when others then raise warning 'Discord message not queued: %', sqlerrm; return null;
end $$;
create trigger discord after insert on public.service_events for each row execute function app.discord_on_change();
create trigger discord after insert on public.group_absences for each row execute function app.discord_on_change();
do $$ declare t text; begin
  foreach t in array array['vacancies','leave_requests','discharge_requests','conduct_records'] loop
    execute format('create trigger discord after insert or update on public.%I for each row when (app.not_redacting()) execute function app.discord_on_change()', t);
  end loop; end $$;

-- What a message says right now. "footer" is added at the end, "buttons" asks for the discharge buttons.
-- Null means there is nothing to post, for example leave that has not been approved.
create function app.discord_fields(p_kind text, p_ref bigint, p_posted boolean) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare c conduct_records; l leave_requests; q discharge_requests; v vacancies; site text := (select site_url from discord_config);
begin
  if p_kind = 'vacancy' then
    select * into v from vacancies where id = p_ref;
    if v.id is null or not (v.open or p_posted) then return null; end if;
    return jsonb_build_object('title', v.title, 'company', app.unit_name(v.unit_id), 'appointment', (select name from appointments where id = v.appointment_id), 'rank', coalesce((select name from ranks where id = v.min_rank_id), 'Any'),
      'closes', coalesce(app.day(v.closes_on), 'None'), 'details', v.details, 'link', site || '#/vacancies/' || v.id, 'footer', case when not v.open then 'Closed' end);
  elsif p_kind = 'leave' then
    select * into l from leave_requests where id = p_ref;
    if l.id is null or not (l.status = 'approved' or p_posted) then return null; end if;
    return app.discord_person(l.personnel_id) || jsonb_build_object('from', app.day(l.starts_on), 'until', app.day(l.ends_on), 'days', l.ends_on - l.starts_on + 1, 'reason', l.reason, 'approved_by', app.who(l.decided_by), 'footer', case when l.status <> 'approved' then 'Cancelled' end);
  elsif p_kind = 'discharge' then
    select * into q from discharge_requests where id = p_ref;
    if q.id is null or (q.status = 'withdrawn' and not p_posted) then return null; end if;
    return app.discord_person(q.personnel_id) || jsonb_build_object('issuer', app.who(q.requested_by), 'reason', q.reason, 'type', initcap(q.type), 'supported_by', case when q.status <> 'denied' or q.co_by is not null then app.who(q.oc_by) end, 'recommendation', q.oc_note, 'approved_by', case when q.status = 'approved' then app.who(q.co_by) end, 'date', app.day(q.created_at::date),
      'buttons', case when q.status in ('oc','co') then q.status end,
      'footer', case q.status when 'oc' then 'Waiting for the OC' when 'co' then 'Waiting for the CO' when 'approved' then 'Approved by ' || app.who(q.co_by) when 'withdrawn' then 'Withdrawn' else 'Denied by ' || app.who(coalesce(q.co_by, q.oc_by)) || ': ' || coalesce(nullif(q.co_note, ''), q.oc_note) end);
  end if;
  select * into c from conduct_records where id = p_ref;
  if c.id is null or (c.kind = 'fine' and c.stage <> 'approved') or (c.closed_on is not null and not p_posted) then return null; end if;
  return app.discord_person(c.personnel_id) || jsonb_build_object('issuer', app.who(c.issued_by), 'reason', c.reason, 'date', app.day(c.starts_on), 'penalty', c.penalty, 'supported_by', app.who(c.supported_by), 'approved_by', app.who(c.approved_by),
    'investigation', c.investigation, 'deadline', app.day(c.deadline), 'until', coalesce(app.day(c.ends_on), 'Further notice'), 'review', app.day(c.review_on),
    'level', case c.level when 'platoon' then 'Platoon Commander''s Warning' when 'company' then 'Company Commander''s Warning' when 'rsm' then 'RSM''s Warning' when 'adjutant' then 'Adjutant''s Warning' when 'co' then 'CO''s Warning' end,
    'footer', case when c.closed_on is not null then case when c.kind = 'suspension' then 'Lifted ' else 'Withdrawn ' end || app.day(c.closed_on) || ': ' || c.closed_reason end);
end $$;

-- ───────────── For the server function only ─────────────
create function public.svc_discord_config() returns jsonb language sql stable security definer set search_path = public, pg_temp as $$ select to_jsonb(c) from discord_config c $$;
create function public.svc_is_sysadmin(p_user uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from accounts a join role_assignments ra on ra.user_id = a.user_id join role_permissions rp on rp.role_id = ra.role_id where a.user_id = p_user and a.status = 'approved' and rp.permission = 'system.manage')
$$;
create function public.svc_discord_connect(p_guild text, p_name text, p_key text, p_function text, p_site text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_guild is distinct from (select guild_id from discord_config) then update discord_channels set channel_id = null, channel_name = null; end if;
  update discord_config set guild_id = p_guild, guild_name = p_name, public_key = p_key, function_url = p_function, site_url = p_site, connected_at = now();
end $$;
-- Hands out messages to deliver. Only one at a time for the same record, so a change can never be posted twice.
create function public.svc_discord_claim(p_limit int default 10) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare o discord_outbox; m discord_messages; f jsonb; res jsonb := '[]';
begin
  for o in select x.* from discord_outbox x where ((x.status = 'waiting' and x.not_before <= now()) or (x.status = 'sending' and x.claimed_at < now() - interval '3 minutes'))
      and (x.ref_id is null or not exists (select 1 from discord_outbox y where y.kind = x.kind and y.ref_id = x.ref_id and y.id <> x.id and y.status = 'sending')) order by x.id limit p_limit for update skip locked loop
    m := null; if o.ref_id is not null then select * into m from discord_messages where kind = o.kind and ref_id = o.ref_id; end if;
    f := coalesce(o.fields, app.discord_fields(o.kind, o.ref_id, m.message_id is not null));
    if f is null or not exists (select 1 from discord_channels where kind = o.kind and channel_id is not null) then update discord_outbox set status = 'sent' where id = o.id; continue; end if;
    update discord_outbox set status = 'sending', claimed_at = now(), attempts = attempts + 1 where id = o.id;
    res := res || (select jsonb_build_object('id', o.id, 'ref', o.ref_id, 'template', c.template, 'fields', f, 'channel', coalesce(m.channel_id, c.channel_id), 'message', m.message_id) from discord_channels c where c.kind = o.kind);
  end loop;
  return res;
end $$;
create function public.svc_discord_done(p_id bigint, p_channel text, p_message text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare o discord_outbox;
begin
  update discord_outbox set status = 'sent', error = null where id = p_id returning * into o;
  if o.ref_id is not null and p_message is not null then insert into discord_messages values (o.kind, o.ref_id, o.personnel_id, p_channel, p_message) on conflict (kind, ref_id) do nothing; end if;
  delete from discord_outbox where status = 'sent' and created_at < now() - interval '7 days';
end $$;
create function public.svc_discord_retry(p_id bigint, p_error text, p_wait int, p_counts boolean default true) returns void language sql security definer set search_path = public, pg_temp as $$
  update discord_outbox set status = case when p_counts and attempts >= 5 then 'failed' else 'waiting' end, attempts = attempts - case when p_counts then 0 else 1 end, error = left(p_error, 300), not_before = now() + make_interval(secs => p_wait) where id = p_id
$$;
-- Turns a Discord user into their website account, then acts as them. Every ordinary permission check still applies.
create function app.discord_act_as(p_discord text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid;
begin
  select i.user_id into u from auth.identities i join accounts a on a.user_id = i.user_id where i.provider = 'discord' and i.provider_id = p_discord and a.status = 'approved';
  if u is null then raise exception 'Your Discord is not linked to an active account on the website. Sign in there with Discord first.'; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', u, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', u::text, true), set_config('request.uid', u::text, true);
end $$;
create function app.discord_stage(p_id bigint, p_stage text) returns public.discharge_requests language plpgsql security definer set search_path = public, pg_temp as $$
declare q discharge_requests;
begin
  select * into q from discharge_requests where id = p_id;
  if q.id is null or q.status <> p_stage then raise exception 'This request has already been dealt with.'; end if;
  return q;
end $$;
-- Checked when a button is pressed, so people who cannot decide are told before they fill anything in.
create function public.svc_discord_press(p_discord text, p_id bigint, p_stage text) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare q discharge_requests;
begin
  perform app.discord_act_as(p_discord); q := app.discord_stage(p_id, p_stage);
  perform app.guard(case when p_stage = 'oc' then 'discharge.support' else 'personnel.discharge' end, q.personnel_id);
  perform app.need(p_stage = 'oc' or q.oc_by is distinct from auth.uid() or app.is_sysadmin(), 'You supported this request, so someone else has to make the final decision.');
  return jsonb_build_object('name', app.discord_person(q.personnel_id)->>'receiver', 'type', q.type);
end $$;
create function public.svc_discord_decide(p_discord text, p_id bigint, p_stage text, p_yes boolean, p_note text, p_type text default null) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform app.discord_act_as(p_discord); perform app.discord_stage(p_id, p_stage);
  perform public.decide_discharge(p_id, p_yes, p_note, p_type);
  return jsonb_build_object('template', (select template from discord_channels where kind = 'discharge'), 'fields', app.discord_fields('discharge', p_id, true), 'ref', p_id);
end $$;
-- The group check also runs once a day by itself. A failed try waits a few hours.
create or replace function public.svc_group_targets(p_user uuid) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform app.need(p_user is null or exists (select 1 from accounts a join role_assignments ra on ra.user_id = a.user_id join role_permissions rp on rp.role_id = ra.role_id where a.user_id = p_user and a.status = 'approved' and rp.permission in ('personnel.discharge','system.manage')));
  if (select roblox_group_id from settings) is null then raise exception 'Add your Roblox group ID in Settings first.'; end if;
  return jsonb_build_object('group_id', (select roblox_group_id from settings), 'people', coalesce((select jsonb_agg(roblox_id) from personnel where status <> 'discharged'), '[]'));
end $$;
create function public.svc_group_due() returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update group_check set tried_at = now() where coalesce(checked_at, '-infinity') < now() - interval '20 hours' and coalesce(tried_at, '-infinity') < now() - interval '4 hours' and (select roblox_group_id from settings) is not null;
  return found;
end $$;

-- ───────────── Settings page, system administrators only ─────────────
create function public.discord_setup() returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform app.need(app.is_sysadmin());
  return (select jsonb_build_object('guild_name', c.guild_name, 'connected_at', c.connected_at, 'automatic', to_regnamespace('net') is not null,
    'channels', (select jsonb_agg(to_jsonb(x) order by x.sort) from discord_channels x), 'waiting', (select count(*) from discord_outbox where status in ('waiting','sending')),
    'failed', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'kind', o.kind, 'error', o.error, 'created_at', o.created_at) order by o.id desc) from discord_outbox o where o.status = 'failed'), '[]')) from discord_config c);
end $$;
create function public.save_discord_channel(p_kind text, p_channel text, p_name text, p_template text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare c discord_channels; w text;
begin
  perform app.need(app.is_sysadmin());
  select * into c from discord_channels where kind = p_kind;
  if c.kind is null then raise exception 'Unknown message.'; end if;
  if length(trim(coalesce(p_template,''))) < 1 then raise exception 'The format cannot be blank.'; end if;
  if length(p_template) > 1500 then raise exception 'The format is too long.'; end if;
  select x[1] into w from regexp_matches(p_template, '\{([^{}]*)\}', 'g') x where not x[1] = any(c.words) limit 1;
  if w is not null then raise exception '{%} cannot be used here. You can use: %', w, '{' || array_to_string(c.words, '}, {') || '}'; end if;
  update discord_channels set channel_id = nullif(p_channel, ''), channel_name = case when nullif(p_channel, '') is not null then left(p_name, 100) end, template = p_template where kind = p_kind;
end $$;
create function public.discord_failed(p_retry boolean) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform app.need(app.is_sysadmin());
  if p_retry then update discord_outbox set status = 'waiting', attempts = 0, not_before = now() where status = 'failed'; perform app.discord_wake(); else delete from discord_outbox where status = 'failed'; end if;
end $$;
create function public.discord_disconnect() returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin perform app.need(app.is_sysadmin()); update discord_config set connected_at = null; delete from discord_outbox where status <> 'sent'; end $$;

revoke all on function app.discord_wake(), app.discord_tell(text, bigint, bigint, jsonb), app.day(date), app.discord_person(bigint), app.discord_on_change(), app.discord_fields(text, bigint, boolean), app.discord_act_as(text), app.discord_stage(bigint, text) from public;
do $$ declare f text; begin
  foreach f in array array['discord_setup()','save_discord_channel(text,text,text,text)','discord_failed(boolean)','discord_disconnect()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f); execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['svc_discord_config()','svc_is_sysadmin(uuid)','svc_discord_connect(text,text,text,text,text)','svc_discord_claim(int)','svc_discord_done(bigint,text,text)','svc_discord_retry(bigint,text,int,boolean)',
    'svc_discord_press(text,bigint,text)','svc_discord_decide(text,bigint,text,boolean,text,text)','svc_group_due()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f); execute format('grant execute on function public.%s to service_role', f);
  end loop; end $$;

-- Web requests and a five-minute tidy-up, where the database supports them. Failing here must not stop a deployment.
do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then create extension if not exists pg_net with schema extensions; end if;
exception when others then raise warning 'pg_net: %', sqlerrm; end $$;
do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    execute $q$ select cron.schedule('discord', '*/5 * * * *', 'select app.discord_wake()') $q$;
  end if;
exception when others then raise warning 'pg_cron: %', sqlerrm; end $$;
