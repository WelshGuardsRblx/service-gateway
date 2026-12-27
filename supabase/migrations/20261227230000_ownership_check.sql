-- Roblox no longer publishes bios, so ownership is confirmed either automatically (with a Roblox API key)
-- or by an administrator looking for the phrase on the person's profile.

-- Sends a registration to the administrators with ownership still to be confirmed.
create function public.svc_request_ownership_check(p_user uuid) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update accounts set status = 'pending', admin_message = '' where user_id = p_user and status = 'unverified';
  if not found then raise exception 'There is nothing to check. Refresh the page.'; end if;
end $$;

create function public.confirm_ownership(p_user uuid, p_found boolean, p_message text default '') returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare a accounts;
begin
  perform app.need(app.has_global('accounts.review'));
  perform app.need(p_user <> auth.uid(), 'You cannot confirm your own account.');
  select * into a from accounts where user_id = p_user for update;
  if a.user_id is null or a.verified_at is not null or a.status <> 'pending' then raise exception 'This account does not need an ownership check.'; end if;
  if p_found then
    if exists (select 1 from accounts where roblox_id = a.roblox_id and verified_at is not null) then raise exception 'Another account has already proved it owns this Roblox user.'; end if;
    update accounts set verified_at = now(), reviewed_by = auth.uid(), reviewed_at = now() where user_id = p_user;
  else
    if length(trim(coalesce(p_message, ''))) < 3 then raise exception 'Tell them what to fix.'; end if;
    update accounts set status = 'unverified', admin_message = trim(p_message), reviewed_by = auth.uid(), reviewed_at = now() where user_id = p_user;
  end if;
end $$;

-- As before, plus the phrase to look for while ownership is unconfirmed.
create or replace function public.list_accounts(p_q text default '', p_status text default null, p_limit int default 50, p_offset int default 0) returns jsonb language sql stable set search_path = public, pg_temp as $$
  with f as materialized (select a.user_id, a.roblox_id, a.roblox_username, a.display_name, a.avatar_url, a.verified_at, a.status, a.applicant_message, a.admin_message, a.personnel_id, a.created_at,
      case when a.status = 'pending' and a.verified_at is null then a.verify_code end as phrase,
      (select id from personnel p where p.roblox_id = a.roblox_id) as existing_record from accounts a
    where (coalesce(p_q,'') = '' or strpos(lower(roblox_username), lower(p_q)) > 0 or roblox_id::text = p_q) and (p_status is null or status = p_status))
  select jsonb_build_object('total', (select count(*) from f), 'rows', coalesce((select jsonb_agg(to_jsonb(x) || jsonb_build_object('roles', coalesce((
      select jsonb_agg(jsonb_build_object('id', ra.id, 'name', r.name, 'level', r.level, 'unit', u.name)) from role_assignments ra join roles r on r.id = ra.role_id left join units u on u.id = ra.unit_id where ra.user_id = x.user_id), '[]')))
    from (select * from f order by created_at desc limit least(p_limit,100) offset p_offset) x), '[]'))
$$;

revoke all on function public.svc_request_ownership_check(uuid), public.confirm_ownership(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.svc_request_ownership_check(uuid) to service_role;
grant execute on function public.confirm_ownership(uuid, boolean, text) to authenticated;
