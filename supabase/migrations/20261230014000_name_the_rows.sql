-- Supabase refuses an update that does not say which rows it means, even inside a function.
-- These three are otherwise unchanged.
create or replace function public.svc_save_group_check(p_checked bigint[], p_absent bigint[]) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from group_absences g using personnel p where p.id = g.personnel_id and p.roblox_id = any(p_checked) and not p.roblox_id = any(p_absent);
  insert into group_absences (personnel_id) select id from personnel where status <> 'discharged' and roblox_id = any(p_absent) on conflict do nothing;
  update group_check set checked_at = now() where id = 1;
end $$;
create or replace function public.svc_discord_connect(p_guild text, p_name text, p_key text, p_function text, p_site text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_guild is distinct from (select guild_id from discord_config) then update discord_channels set channel_id = null, channel_name = null where channel_id is not null; end if;
  update discord_config set guild_id = p_guild, guild_name = p_name, public_key = p_key, function_url = p_function, site_url = p_site, connected_at = now() where id = 1;
end $$;
create or replace function public.discord_disconnect() returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin perform app.need(app.is_sysadmin()); update discord_config set connected_at = null where id = 1; delete from discord_outbox where status <> 'sent'; end $$;
