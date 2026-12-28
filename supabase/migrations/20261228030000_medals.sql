-- Honours and medals: a catalogue of ribbons, and what each person holds.

create table public.medals (
  id bigint generated always as identity primary key,
  name text not null unique check (length(name) between 2 and 120),
  postnominal text not null default '' check (length(postnominal) <= 12),
  category text not null check (category in ('gallantry','order','service','campaign','commemorative','long_service')),
  sort int not null default 1000,                         -- order of wear, lowest first
  ribbon text not null check (ribbon ~ '^[0-9a-f]{6}:[1-9][0-9]{0,2}( [0-9a-f]{6}:[1-9][0-9]{0,2}){0,30}$'), -- stripes left to right, colour:width
  mention_metal text not null default 'silver' check (mention_metal in ('bronze','silver')), -- oak leaf: bronze before September 1993, silver since
  emblem text not null default '' check (emblem in ('','cross-bronze','cross-silver'))
);
create table public.medal_awards (
  id bigint generated always as identity primary key,
  personnel_id bigint not null references public.personnel(id) on delete cascade,
  medal_id bigint not null references public.medals(id),
  device text not null default 'none' check (device in ('none','mention','bravery')),
  clasps text not null default '' check (length(clasps) <= 200),
  citation text not null default '' check (length(citation) <= 2000),
  awarded_on date not null default current_date,
  created_at timestamptz not null default now(),
  unique (personnel_id, medal_id)
);
alter table public.medals enable row level security;
alter table public.medal_awards enable row level security;
revoke all on public.medals, public.medal_awards from public, anon, authenticated;
grant select on public.medals, public.medal_awards to authenticated;
create policy read_approved on public.medals for select to authenticated using ((select app.is_approved()));
create policy read_awards on public.medal_awards for select to authenticated using (personnel_id in (select id from public.personnel));

insert into public.medals (name, postnominal, category, sort, ribbon, mention_metal, emblem) values
 ('Victoria Cross', 'VC', 'gallantry', 10, '7b1026:100', 'silver', 'cross-bronze'),
 ('George Cross', 'GC', 'gallantry', 20, '1f3f7a:100', 'silver', 'cross-silver'),
 ('Order of the Garter', 'KG', 'order', 30, '2c4f86:100', 'silver', ''),
 ('Order of the Thistle', 'KT', 'order', 40, '163f27:100', 'silver', ''),
 ('Knight or Dame Grand Cross of the Bath', 'GCB', 'order', 50, '7b1026:100', 'silver', ''),
 ('Order of Merit', 'OM', 'order', 60, '2c4f86:50 7b1026:50', 'silver', ''),
 ('Knight or Dame Grand Cross of St Michael and St George', 'GCMG', 'order', 70, '2a5fa0:33 c8202f:34 2a5fa0:33', 'silver', ''),
 ('Knight or Dame Grand Cross of the Royal Victorian Order', 'GCVO', 'order', 80, 'b3202c:5 f2f2ee:4 b3202c:5 16213f:72 b3202c:5 f2f2ee:4 b3202c:5', 'silver', ''),
 ('Knight or Dame Grand Cross of the British Empire (Military)', 'GBE', 'order', 90, 'a7a9ab:8 cf6a86:38 a7a9ab:8 cf6a86:38 a7a9ab:8', 'silver', ''),
 ('Knight or Dame Grand Cross of the British Empire (Civil)', 'GBE', 'order', 100, 'a7a9ab:9 cf6a86:82 a7a9ab:9', 'silver', ''),
 ('Companion of Honour', 'CH', 'order', 110, 'c9a227:7 a3182f:86 c9a227:7', 'silver', ''),
 ('Knight or Dame Commander of the Bath', 'KCB', 'order', 120, '7b1026:100', 'silver', ''),
 ('Knight or Dame Commander of St Michael and St George', 'KCMG', 'order', 130, '2a5fa0:33 c8202f:34 2a5fa0:33', 'silver', ''),
 ('Knight or Dame Commander of the Royal Victorian Order', 'KCVO', 'order', 140, 'b3202c:5 f2f2ee:4 b3202c:5 16213f:72 b3202c:5 f2f2ee:4 b3202c:5', 'silver', ''),
 ('Knight or Dame Commander of the British Empire (Military)', 'KBE', 'order', 150, 'a7a9ab:8 cf6a86:38 a7a9ab:8 cf6a86:38 a7a9ab:8', 'silver', ''),
 ('Knight or Dame Commander of the British Empire (Civil)', 'KBE', 'order', 160, 'a7a9ab:9 cf6a86:82 a7a9ab:9', 'silver', ''),
 ('Knight Bachelor', '', 'order', 170, 'e8c33a:9 c8202f:82 e8c33a:9', 'silver', ''),
 ('Companion of the Bath', 'CB', 'order', 180, '7b1026:100', 'silver', ''),
 ('Companion of St Michael and St George', 'CMG', 'order', 190, '2a5fa0:33 c8202f:34 2a5fa0:33', 'silver', ''),
 ('Commander of the Royal Victorian Order', 'CVO', 'order', 200, 'b3202c:5 f2f2ee:4 b3202c:5 16213f:72 b3202c:5 f2f2ee:4 b3202c:5', 'silver', ''),
 ('Commander of the British Empire (Military)', 'CBE', 'order', 210, 'a7a9ab:8 cf6a86:38 a7a9ab:8 cf6a86:38 a7a9ab:8', 'silver', ''),
 ('Commander of the British Empire (Civil)', 'CBE', 'order', 220, 'a7a9ab:9 cf6a86:82 a7a9ab:9', 'silver', ''),
 ('Distinguished Service Order', 'DSO', 'gallantry', 230, '1f3f7a:14 7b1026:72 1f3f7a:14', 'silver', ''),
 ('Lieutenant of the Royal Victorian Order', 'LVO', 'order', 240, 'b3202c:5 f2f2ee:4 b3202c:5 16213f:72 b3202c:5 f2f2ee:4 b3202c:5', 'silver', ''),
 ('Officer of the British Empire (Military)', 'OBE', 'order', 250, 'a7a9ab:8 cf6a86:38 a7a9ab:8 cf6a86:38 a7a9ab:8', 'silver', ''),
 ('Officer of the British Empire (Civil)', 'OBE', 'order', 260, 'a7a9ab:9 cf6a86:82 a7a9ab:9', 'silver', ''),
 ('Imperial Service Order', 'ISO', 'order', 270, '7b1026:33 1f3f7a:34 7b1026:33', 'silver', ''),
 ('Member of the Royal Victorian Order', 'MVO', 'order', 280, 'b3202c:5 f2f2ee:4 b3202c:5 16213f:72 b3202c:5 f2f2ee:4 b3202c:5', 'silver', ''),
 ('Member of the British Empire (Military)', 'MBE', 'order', 290, 'a7a9ab:8 cf6a86:38 a7a9ab:8 cf6a86:38 a7a9ab:8', 'silver', ''),
 ('Member of the British Empire (Civil)', 'MBE', 'order', 300, 'a7a9ab:9 cf6a86:82 a7a9ab:9', 'silver', ''),
 ('Conspicuous Gallantry Cross', 'CGC', 'gallantry', 310, '1f3f7a:14 f2f2ee:28 7b1026:16 f2f2ee:28 1f3f7a:14', 'silver', ''),
 ('Distinguished Conduct Medal', 'DCM', 'gallantry', 320, '7b1026:33 16213f:34 7b1026:33', 'silver', ''),
 ('George Medal', 'GM', 'gallantry', 330, '7b1026:14 1f3f7a:4 7b1026:14 1f3f7a:4 7b1026:12 1f3f7a:4 7b1026:12 1f3f7a:4 7b1026:14 1f3f7a:4 7b1026:14', 'silver', ''),
 ('King''s Police Medal for Gallantry', 'KPM', 'gallantry', 340, 'b3202c:4 f2f2ee:20 16213f:17 f2f2ee:7 b3202c:4 f2f2ee:7 16213f:17 f2f2ee:20 b3202c:4', 'silver', ''),
 ('King''s Fire Service Medal for Gallantry', 'KFSM', 'gallantry', 350, '16213f:4 e8c33a:20 b3202c:17 e8c33a:7 16213f:4 e8c33a:7 b3202c:17 e8c33a:20 16213f:4', 'silver', ''),
 ('Royal Red Cross', 'RRC', 'order', 360, '7b1026:14 16213f:72 7b1026:14', 'silver', ''),
 ('Military Cross', 'MC', 'gallantry', 370, 'f2f2ee:33 5b2a72:34 f2f2ee:33', 'silver', ''),
 ('Associate of the Royal Red Cross', 'ARRC', 'order', 380, '7b1026:14 16213f:72 7b1026:14', 'silver', ''),
 ('Order of St John', '', 'order', 390, '17171a:100', 'silver', ''),
 ('Military Medal', 'MM', 'gallantry', 400, '16213f:34 f2f2ee:7 7b1026:6 f2f2ee:6 7b1026:6 f2f2ee:7 16213f:34', 'silver', ''),
 ('King''s Gallantry Medal', 'KGM', 'gallantry', 410, '16213f:33 c9cbcc:13 d8708f:8 c9cbcc:13 16213f:33', 'silver', ''),
 ('Royal Victorian Medal', 'RVM', 'order', 420, 'b3202c:5 f2f2ee:4 b3202c:5 16213f:72 b3202c:5 f2f2ee:4 b3202c:5', 'silver', ''),
 ('British Empire Medal (Military)', 'BEM', 'order', 430, 'a7a9ab:8 cf6a86:38 a7a9ab:8 cf6a86:38 a7a9ab:8', 'silver', ''),
 ('British Empire Medal (Civil)', 'BEM', 'order', 440, 'a7a9ab:9 cf6a86:82 a7a9ab:9', 'silver', ''),
 ('King''s Police Medal for Distinguished Service', 'KPM', 'service', 450, 'f2f2ee:24 16213f:18 f2f2ee:16 16213f:18 f2f2ee:24', 'silver', ''),
 ('King''s Fire Service Medal for Distinguished Service', 'KFSM', 'service', 460, 'e8c33a:24 b3202c:18 e8c33a:16 b3202c:18 e8c33a:24', 'silver', ''),
 ('King''s Ambulance Service Medal', 'KAM', 'service', 470, 'c9cbcc:6 9cc3a0:41 c9cbcc:6 9cc3a0:41 c9cbcc:6', 'silver', ''),
 ('King''s Volunteer Reserves Medal', 'KVRM', 'service', 480, 'e8c33a:20 163f27:20 e8c33a:20 163f27:20 e8c33a:20', 'silver', ''),
 ('Africa General Service Medal', '', 'campaign', 490, '17171a:12 d99a1c:20 163f27:6 d99a1c:24 163f27:6 d99a1c:20 17171a:12', 'bronze', ''),
 ('General Service Medal 1918-62', '', 'campaign', 500, '5b2a72:36 1f5a36:28 5b2a72:36', 'bronze', ''),
 ('Korea Medal', '', 'campaign', 510, 'e8c33a:20 6fa8d6:20 e8c33a:20 6fa8d6:20 e8c33a:20', 'bronze', ''),
 ('General Service Medal 1962', '', 'campaign', 520, '1f5a36:14 5b2a72:72 1f5a36:14', 'bronze', ''),
 ('Rhodesia Medal', '', 'campaign', 530, '7f97ab:38 b3202c:8 f2f2ee:8 16213f:8 7f97ab:38', 'bronze', ''),
 ('South Atlantic Medal', '', 'campaign', 540, '16213f:9 1f3f7a:7 2a5fa0:6 6fa8d6:6 8cc0e0:5 f2f2ee:9 1f5a36:16 f2f2ee:9 8cc0e0:5 6fa8d6:6 2a5fa0:6 1f3f7a:7 16213f:9', 'bronze', ''),
 ('Gulf Medal 1990-91', '', 'campaign', 550, '16213f:7 b3202c:7 6fa8d6:7 d8b98a:58 6fa8d6:7 b3202c:7 16213f:7', 'bronze', ''),
 ('Operational Service Medal for Sierra Leone', '', 'campaign', 560, '1f5a36:12 6fa8d6:12 16213f:13 b3202c:26 16213f:13 6fa8d6:12 1f5a36:12', 'silver', ''),
 ('Operational Service Medal for Afghanistan', '', 'campaign', 570, 'a9825a:12 6fa8d6:12 16213f:13 b3202c:26 16213f:13 6fa8d6:12 a9825a:12', 'silver', ''),
 ('Operational Service Medal for the Democratic Republic of Congo', '', 'campaign', 580, '7d4a2a:12 6fa8d6:12 16213f:13 b3202c:26 16213f:13 6fa8d6:12 7d4a2a:12', 'silver', ''),
 ('Iraq Medal', '', 'campaign', 590, 'd8b98a:38 17171a:8 f2f2ee:8 b3202c:8 d8b98a:38', 'silver', ''),
 ('Iraq Reconstruction Service Medal', '', 'campaign', 600, 'd8b98a:15 16213f:6 d8b98a:15 163f27:28 d8b98a:15 16213f:6 d8b98a:15', 'silver', ''),
 ('Civilian Service Medal (Afghanistan)', '', 'campaign', 610, 'd8b98a:15 c9cbcc:6 d8b98a:15 163f27:28 d8b98a:15 c9cbcc:6 d8b98a:15', 'silver', ''),
 ('General Service Medal 2008', '', 'campaign', 620, '163f27:14 5b2a72:16 163f27:40 5b2a72:16 163f27:14', 'silver', ''),
 ('Ebola Medal for Service in West Africa', '', 'campaign', 630, '1f5a36:9 b3202c:9 1f5a36:9 f2f2ee:9 8cc0e0:10 e8c33a:6 8cc0e0:10 f2f2ee:9 1f5a36:9 b3202c:9 1f5a36:9', 'silver', ''),
 ('Operational Service Medal for Iraq and Syria', '', 'campaign', 640, 'a7a9ab:12 6fa8d6:12 16213f:13 b3202c:26 16213f:13 6fa8d6:12 a7a9ab:12', 'silver', ''),
 ('Wider Service Medal', '', 'campaign', 650, '1f5a36:12 16213f:12 8cc0e0:12 f2f2ee:6 5b2a72:16 f2f2ee:6 8cc0e0:12 16213f:12 1f5a36:12', 'silver', ''),
 ('Humanitarian Medal', '', 'service', 660, '5b2a72:11 16213f:10 6fa8d6:10 b3202c:10 f2f2ee:18 b3202c:10 6fa8d6:10 16213f:10 5b2a72:11', 'silver', ''),
 ('Nuclear Test Medal', '', 'service', 670, '8cc0e0:13 b3202c:16 17171a:4 e8c33a:11 f2f2ee:12 e8c33a:11 17171a:4 b3202c:16 8cc0e0:13', 'silver', ''),
 ('Polar Medal', '', 'service', 680, 'f2f2ee:100', 'silver', ''),
 ('Imperial Service Medal', 'ISM', 'service', 690, '7b1026:33 1f3f7a:34 7b1026:33', 'silver', ''),
 ('Queen Elizabeth II Coronation Medal 1953', '', 'commemorative', 700, 'f2f2ee:7 7b1026:36 16213f:5 7b1026:4 16213f:5 7b1026:36 f2f2ee:7', 'silver', ''),
 ('Queen Elizabeth II Silver Jubilee Medal 1977', '', 'commemorative', 710, '7b1026:7 f2f2ee:31 1f3f7a:9 7b1026:6 1f3f7a:9 f2f2ee:31 7b1026:7', 'silver', ''),
 ('Queen Elizabeth II Golden Jubilee Medal 2002', '', 'commemorative', 720, 'b3202c:5 1f3f7a:36 f2f2ee:6 b3202c:6 f2f2ee:6 1f3f7a:36 b3202c:5', 'silver', ''),
 ('Queen Elizabeth II Diamond Jubilee Medal 2012', '', 'commemorative', 730, '1f3f7a:14 7b1026:27 f2f2ee:7 7b1026:4 f2f2ee:7 7b1026:27 1f3f7a:14', 'silver', ''),
 ('Queen Elizabeth II Platinum Jubilee Medal 2022', '', 'commemorative', 740, 'c9cbcc:11 7b1026:25 1f3f7a:28 7b1026:25 c9cbcc:11', 'silver', ''),
 ('King Charles III Coronation Medal 2023', '', 'commemorative', 750, 'b3202c:6 16213f:29 f2f2ee:6 b3202c:18 f2f2ee:6 16213f:29 b3202c:6', 'silver', ''),
 ('Meritorious Service Medal', '', 'long_service', 760, 'f2f2ee:7 6b1222:40 f2f2ee:6 6b1222:40 f2f2ee:7', 'silver', ''),
 ('Accumulated Campaign Service Medal', '', 'long_service', 770, '1f5a36:14 5b2a72:33 c9a227:6 5b2a72:33 1f5a36:14', 'silver', ''),
 ('Accumulated Campaign Service Medal 2011', '', 'long_service', 780, '1f5a36:14 5b2a72:28 c9a227:6 5b2a72:4 c9a227:6 5b2a72:28 1f5a36:14', 'silver', ''),
 ('Long Service and Good Conduct Medal (Military)', '', 'long_service', 790, 'f2f2ee:7 6b1222:86 f2f2ee:7', 'silver', ''),
 ('Long Service and Good Conduct Medal (Ulster Defence Regiment)', '', 'long_service', 800, 'f2f2ee:7 6b1222:34 163f27:18 6b1222:34 f2f2ee:7', 'silver', ''),
 ('Police Long Service and Good Conduct Medal', '', 'long_service', 810, 'f2f2ee:4 1f3f7a:4 f2f2ee:4 1f3f7a:76 f2f2ee:4 1f3f7a:4 f2f2ee:4', 'silver', ''),
 ('Fire Service Long Service and Good Conduct Medal', '', 'long_service', 820, 'e8c33a:4 b3202c:4 e8c33a:4 b3202c:76 e8c33a:4 b3202c:4 e8c33a:4', 'silver', ''),
 ('Ambulance Service Long Service and Good Conduct Medal', '', 'long_service', 830, 'f2f2ee:4 163f27:4 f2f2ee:4 163f27:76 f2f2ee:4 163f27:4 f2f2ee:4', 'silver', ''),
 ('Prison Services Long Service and Good Conduct Medal', '', 'long_service', 840, 'f2f2ee:4 17171a:4 f2f2ee:4 17171a:76 f2f2ee:4 17171a:4 f2f2ee:4', 'silver', ''),
 ('Royal Ulster Constabulary Service Medal', '', 'long_service', 850, '9cc3a0:38 b3202c:8 17171a:8 163f27:8 9cc3a0:38', 'silver', ''),
 ('Army Emergency Reserve Decoration', 'ERD', 'long_service', 860, '16213f:42 e8c33a:16 16213f:42', 'silver', ''),
 ('Territorial Decoration', 'TD', 'long_service', 870, '163f27:42 e8c33a:16 163f27:42', 'silver', ''),
 ('Efficiency Medal', '', 'long_service', 880, 'e8c33a:7 163f27:86 e8c33a:7', 'silver', ''),
 ('Volunteer Reserves Service Medal', 'VR', 'long_service', 890, '163f27:34 e8c33a:3 16213f:8 b3202c:10 6fa8d6:8 e8c33a:3 163f27:34', 'silver', ''),
 ('Ulster Defence Regiment Medal', 'UD', 'long_service', 900, '163f27:38 b3202c:5 e8c33a:14 b3202c:5 163f27:38', 'silver', ''),
 ('Northern Ireland Home Service Medal', '', 'long_service', 910, '163f27:42 6fa8d6:16 163f27:42', 'silver', ''),
 ('Cadet Forces Medal', '', 'long_service', 920, 'e8c33a:5 1f5a36:33 16213f:8 b3202c:8 6fa8d6:8 1f5a36:33 e8c33a:5', 'silver', ''),
 ('Civil Defence Long Service Medal', '', 'long_service', 930, '1f3f7a:26 e8c33a:5 1f3f7a:15 b3202c:8 1f3f7a:15 1f5a36:5 1f3f7a:26', 'silver', ''),
 ('Elizabeth II Long and Faithful Service Medal', '', 'long_service', 940, '1f3f7a:22 b3202c:6 1f3f7a:19 b3202c:6 1f3f7a:19 b3202c:6 1f3f7a:22', 'silver', ''),
 ('Charles III Long and Faithful Service Medal', '', 'long_service', 950, 'b3202c:12 1f3f7a:23 b3202c:30 1f3f7a:23 b3202c:12', 'silver', ''),
 ('Service Medal of the Order of St John', '', 'long_service', 960, '17171a:30 f2f2ee:10 17171a:20 f2f2ee:10 17171a:30', 'silver', ''),
 ('Voluntary Medical Service Medal', '', 'long_service', 970, 'e8c33a:10 b3202c:36 f2f2ee:8 b3202c:36 e8c33a:10', 'silver', '')
;

create trigger audit after insert or update or delete on public.medals for each row when (app.not_redacting()) execute function app.audit();
create trigger audit after insert or update or delete on public.medal_awards for each row when (app.not_redacting()) execute function app.audit();

insert into public.permissions (key, label, area, sort) values ('medals.award', 'Award and remove medals', 'Personnel', 7);
insert into public.role_permissions select r.id, 'medals.award' from public.roles r where r.is_system or r.name in ('Headquarters','Regimental Command');

alter table public.service_events drop constraint service_events_kind_check;
alter table public.service_events add constraint service_events_kind_check check (kind in ('enlistment','promotion','demotion','transfer','appointment','training','honour','discharge','reinstatement','status','note'));

create function app.device_label(d text) returns text language sql immutable as
$$ select case d when 'mention' then ' with Mention in Despatches' when 'bravery' then ' with King''s Commendation for Bravery' else '' end $$;
create function app.check_medal(p_medal bigint, p_device text, p_date date) returns public.medals language plpgsql security definer set search_path = public, pg_temp as $$
declare m medals;
begin
  select * into m from medals where id = p_medal;
  if m.id is null then raise exception 'Choose a medal.'; end if;
  if p_device not in ('none','mention','bravery') then raise exception 'Choose a ribbon type.'; end if;
  if p_device <> 'none' and m.category <> 'campaign' then raise exception 'Only deployment medals can carry a mention or commendation.'; end if;
  if p_date > current_date then raise exception 'The date cannot be in the future.'; end if;
  return m;
end $$;
revoke all on function app.device_label(text), app.check_medal(bigint, text, date) from public;

create function public.award_medal(p_id bigint, p_medal bigint, p_device text default 'none', p_date date default null, p_clasps text default '', p_citation text default '') returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare m medals; d date := coalesce(p_date, current_date); dv text := coalesce(p_device, 'none');
begin
  perform app.guard('medals.award', p_id);
  m := app.check_medal(p_medal, dv, d);
  if exists (select 1 from medal_awards where personnel_id = p_id and medal_id = p_medal) then raise exception 'They already hold this medal. Edit it to change the ribbon or add a clasp.'; end if;
  insert into medal_awards (personnel_id, medal_id, device, clasps, citation, awarded_on) values (p_id, p_medal, dv, trim(coalesce(p_clasps,'')), trim(coalesce(p_citation,'')), d);
  perform app.event(p_id, 'honour', d, 'Awarded the ' || m.name || app.device_label(dv), p_citation);
end $$;
create function public.edit_medal_award(p_award bigint, p_device text default 'none', p_date date default null, p_clasps text default '', p_citation text default '') returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare a medal_awards; m medals; dv text := coalesce(p_device, 'none');
begin
  select * into a from medal_awards where id = p_award;
  perform app.guard('medals.award', a.personnel_id);
  m := app.check_medal(a.medal_id, dv, p_date);
  update medal_awards set device = dv, clasps = trim(coalesce(p_clasps,'')), citation = trim(coalesce(p_citation,'')), awarded_on = coalesce(p_date, a.awarded_on) where id = p_award;
  if dv <> a.device then perform app.event(a.personnel_id, 'honour', current_date, m.name || case when dv = 'none' then ': ribbon emblem removed' else app.device_label(dv) end); end if;
end $$;
create function public.remove_medal(p_award bigint, p_reason text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare a medal_awards;
begin
  select * into a from medal_awards where id = p_award;
  perform app.guard('medals.award', a.personnel_id);
  if length(trim(coalesce(p_reason,''))) < 3 then raise exception 'Give a reason.'; end if;
  delete from medal_awards where id = p_award;
  perform app.event(a.personnel_id, 'honour', current_date, 'Removed the ' || (select name from medals where id = a.medal_id), p_reason);
end $$;

-- The catalogue is managed with the rest of the structure.
create or replace function app.check_item(t text, d jsonb) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if t in ('units','ranks','appointments','courses','rank_requirements','medals') then perform app.need(app.has_global('structure.manage'));
  elsif t in ('documents','links') then perform app.need(app.has_global('content.manage'));
  elsif t = 'announcements' then perform app.need(case when d->>'unit_id' is null then app.has_global('content.manage') else app.can('content.manage', (d->>'unit_id')::bigint) end, 'You can only publish to units you manage.');
  elsif t = 'settings' then perform app.need(app.has_global('system.manage'));
  else raise exception 'Unknown item type.'; end if;
end $$;

revoke all on function public.award_medal(bigint, bigint, text, date, text, text), public.edit_medal_award(bigint, text, date, text, text), public.remove_medal(bigint, text) from public, anon, authenticated;
grant execute on function public.award_medal(bigint, bigint, text, date, text, text), public.edit_medal_award(bigint, text, date, text, text), public.remove_medal(bigint, text) to authenticated;
