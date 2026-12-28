-- Optional pictures for ranks, shown on profiles. Stored and checked the same way as course badges.
create table public.rank_badges (
  rank_id bigint primary key references public.ranks(id) on delete cascade,
  image text not null check (length(image) <= 120000 and image ~ '^data:image/(png|webp|jpeg);base64,[A-Za-z0-9+/]+=*$'),
  version text not null
);
alter table public.rank_badges enable row level security;
revoke all on public.rank_badges from public, anon, authenticated;
grant select on public.rank_badges to authenticated;
create policy read_approved on public.rank_badges for select to authenticated using ((select app.is_approved()));
create trigger audit after insert or update or delete on public.rank_badges for each row when (app.not_redacting()) execute function app.audit();

-- A null picture removes it.
create function public.set_rank_badge(p_rank bigint, p_image text default null) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform app.need(app.has_global('structure.manage'));
  if not exists (select 1 from ranks where id = p_rank) then raise exception 'That rank no longer exists.'; end if;
  if p_image is null then delete from rank_badges where rank_id = p_rank; return; end if;
  if length(p_image) > 120000 then raise exception 'That picture is too large.'; end if;
  if p_image !~ '^data:image/(png|webp|jpeg);base64,[A-Za-z0-9+/]+=*$' then raise exception 'Use a PNG, JPG or WebP picture.'; end if;
  insert into rank_badges (rank_id, image, version) values (p_rank, p_image, md5(p_image))
  on conflict (rank_id) do update set image = excluded.image, version = excluded.version;
end $$;
revoke all on function public.set_rank_badge(bigint, text) from public, anon, authenticated;
grant execute on function public.set_rank_badge(bigint, text) to authenticated;
