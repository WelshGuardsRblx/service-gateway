-- Optional badge pictures for courses and qualifications. The website shrinks each picture before saving it.
create table public.course_badges (
  course_id bigint primary key references public.courses(id) on delete cascade,
  image text not null check (length(image) <= 120000 and image ~ '^data:image/(png|webp|jpeg);base64,[A-Za-z0-9+/]+=*$'),
  version text not null -- changes with the picture, so the audit log shows a change without storing the picture itself
);
alter table public.course_badges enable row level security;
revoke all on public.course_badges from public, anon, authenticated;
grant select on public.course_badges to authenticated;
create policy read_approved on public.course_badges for select to authenticated using ((select app.is_approved()));

create or replace function app.audit() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare o jsonb; n jsonb; j jsonb; pid bigint; uid bigint;
begin
  if tg_op <> 'INSERT' then o := to_jsonb(old) - 'verify_code' - 'image'; end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new) - 'verify_code' - 'image'; end if;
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
create trigger audit after insert or update or delete on public.course_badges for each row when (app.not_redacting()) execute function app.audit();

-- A null picture removes the badge.
create function public.set_course_badge(p_course bigint, p_image text default null) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform app.need(app.has_global('structure.manage'));
  if not exists (select 1 from courses where id = p_course) then raise exception 'That course no longer exists.'; end if;
  if p_image is null then delete from course_badges where course_id = p_course; return; end if;
  if length(p_image) > 120000 then raise exception 'That picture is too large.'; end if;
  if p_image !~ '^data:image/(png|webp|jpeg);base64,[A-Za-z0-9+/]+=*$' then raise exception 'Use a PNG, JPG or WebP picture.'; end if;
  insert into course_badges (course_id, image, version) values (p_course, p_image, md5(p_image))
  on conflict (course_id) do update set image = excluded.image, version = excluded.version;
end $$;
revoke all on function public.set_course_badge(bigint, text) from public, anon, authenticated;
grant execute on function public.set_course_badge(bigint, text) to authenticated;
