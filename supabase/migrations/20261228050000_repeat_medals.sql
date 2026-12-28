-- Medals that can be awarded more than once. Each award after the first is a clasp, shown as a silver cross on the ribbon.
alter table public.medals add column repeatable boolean not null default false;
alter table public.medal_awards add column clasp_count int not null default 0 check (clasp_count between 0 and 5);
update public.medals set repeatable = true where category = 'long_service' and name like '%Long Service and Good Conduct%';

drop function public.award_medal(bigint, bigint, text, date, text, text);
create function public.award_medal(p_id bigint, p_medal bigint, p_device text default 'none', p_date date default null, p_clasps text default '', p_citation text default '', p_count int default 0) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare m medals; a medal_awards; d date := coalesce(p_date, current_date); dv text := coalesce(p_device, 'none'); n int := coalesce(p_count, 0);
begin
  perform app.guard('medals.award', p_id);
  m := app.check_medal(p_medal, dv, d);
  select * into a from medal_awards where personnel_id = p_id and medal_id = p_medal for update;
  if a.id is not null then
    if not m.repeatable then raise exception 'They already hold this medal. Edit it to change the ribbon or add a clasp.'; end if;
    if a.clasp_count >= 5 then raise exception 'They already have the most clasps this medal can show.'; end if;
    update medal_awards set clasp_count = a.clasp_count + 1 where id = a.id;
    perform app.event(p_id, 'honour', d, 'Awarded clasp ' || (a.clasp_count + 1) || ' to the ' || m.name, p_citation);
    return;
  end if;
  if n not between 0 and 5 then raise exception 'Choose between 0 and 5 clasps.'; end if;
  if n > 0 and not m.repeatable then raise exception 'This medal can only be awarded once.'; end if;
  insert into medal_awards (personnel_id, medal_id, device, clasps, citation, awarded_on, clasp_count) values (p_id, p_medal, dv, trim(coalesce(p_clasps,'')), trim(coalesce(p_citation,'')), d, n);
  perform app.event(p_id, 'honour', d, 'Awarded the ' || m.name || app.device_label(dv) || case n when 0 then '' when 1 then ' and 1 clasp' else ' and ' || n || ' clasps' end, p_citation);
end $$;

drop function public.edit_medal_award(bigint, text, date, text, text);
create function public.edit_medal_award(p_award bigint, p_device text default 'none', p_date date default null, p_clasps text default '', p_citation text default '', p_count int default null) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare a medal_awards; m medals; dv text := coalesce(p_device, 'none'); n int;
begin
  select * into a from medal_awards where id = p_award;
  perform app.guard('medals.award', a.personnel_id);
  m := app.check_medal(a.medal_id, dv, p_date);
  n := coalesce(p_count, a.clasp_count);
  if n not between 0 and 5 then raise exception 'Choose between 0 and 5 clasps.'; end if;
  if n > a.clasp_count and not m.repeatable then raise exception 'This medal can only be awarded once.'; end if;
  update medal_awards set device = dv, clasps = trim(coalesce(p_clasps,'')), citation = trim(coalesce(p_citation,'')), awarded_on = coalesce(p_date, a.awarded_on), clasp_count = n where id = p_award;
  if dv <> a.device then perform app.event(a.personnel_id, 'honour', current_date, m.name || case when dv = 'none' then ': ribbon emblem removed' else app.device_label(dv) end); end if;
  if n <> a.clasp_count then perform app.event(a.personnel_id, 'honour', current_date, m.name || ': clasps changed from ' || a.clasp_count || ' to ' || n); end if;
end $$;
revoke all on function public.award_medal(bigint, bigint, text, date, text, text, int), public.edit_medal_award(bigint, text, date, text, text, int) from public, anon, authenticated;
grant execute on function public.award_medal(bigint, bigint, text, date, text, text, int), public.edit_medal_award(bigint, text, date, text, text, int) to authenticated;
