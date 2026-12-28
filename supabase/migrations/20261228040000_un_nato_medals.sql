-- UN and NATO medals worn by British forces. They can carry a mention or commendation, like British deployment medals.
alter table public.medals drop constraint medals_category_check;
alter table public.medals add constraint medals_category_check check (category in ('gallantry','order','service','campaign','international','commemorative','long_service'));

create or replace function app.check_medal(p_medal bigint, p_device text, p_date date) returns public.medals language plpgsql security definer set search_path = public, pg_temp as $$
declare m medals;
begin
  select * into m from medals where id = p_medal;
  if m.id is null then raise exception 'Choose a medal.'; end if;
  if p_device not in ('none','mention','bravery') then raise exception 'Choose a ribbon type.'; end if;
  if p_device <> 'none' and m.category not in ('campaign','international') then raise exception 'Only deployment medals can carry a mention or commendation.'; end if;
  if p_date > current_date then raise exception 'The date cannot be in the future.'; end if;
  return m;
end $$;

-- Sorted among the British deployment medals by when the operation took place.
insert into public.medals (name, category, sort, ribbon, mention_metal) values
 ('UN Service Medal for Korea', 'international', 511, '6fa3d4:6 f2f2ee:6 6fa3d4:6 f2f2ee:6 6fa3d4:6 f2f2ee:6 6fa3d4:6 f2f2ee:6 6fa3d4:6 f2f2ee:6 6fa3d4:6 f2f2ee:6 6fa3d4:6 f2f2ee:6 6fa3d4:6 f2f2ee:6 6fa3d4:6', 'bronze'),
 ('UN Truce Supervision Organisation Medal (UNTSO)', 'international', 471, '6fa3d4:14 f2f2ee:6 6fa3d4:60 f2f2ee:6 6fa3d4:14', 'bronze'),
 ('UN Operation in the Congo Medal (ONUC)', 'international', 512, '6fa3d4:15 f2f2ee:4 1f5a36:62 f2f2ee:4 6fa3d4:15', 'bronze'),
 ('UN Force in Cyprus Medal (UNFICYP)', 'international', 521, '6fa3d4:35 1d2c5e:5 f2f2ee:20 1d2c5e:5 6fa3d4:35', 'bronze'),
 ('UN Interim Force in Lebanon Medal (UNIFIL)', 'international', 522, '6fa3d4:28 f2f2ee:3 b3202c:3 f2f2ee:3 1f5a36:26 f2f2ee:3 b3202c:3 f2f2ee:3 6fa3d4:28', 'bronze'),
 ('UN Transition Assistance Group Medal, Namibia (UNTAG)', 'international', 541, '6fa3d4:20 d0b183:20 17171a:4 dfb62e:4 b3202c:4 1f5a36:4 1d2c5e:4 d0b183:20 6fa3d4:20', 'bronze'),
 ('UN Iran/Iraq Military Observer Group Medal (UNIIMOG)', 'international', 542, '1f5a36:5 f2f2ee:5 b3202c:5 6fa3d4:70 b3202c:5 f2f2ee:5 17171a:5', 'bronze'),
 ('UN Angola Verification Mission Medal (UNAVEM)', 'international', 543, 'dfb62e:28 b3202c:3 f2f2ee:3 17171a:3 6fa3d4:26 17171a:3 f2f2ee:3 b3202c:3 dfb62e:28', 'bronze'),
 ('UN Iraq/Kuwait Observation Mission Medal (UNIKOM)', 'international', 551, 'd0b183:44 6fa3d4:12 d0b183:44', 'bronze'),
 ('UN Mission in Western Sahara Medal (MINURSO)', 'international', 552, '6fa3d4:10 d0b183:80 6fa3d4:10', 'bronze'),
 ('UN Transitional Authority in Cambodia Medal (UNTAC)', 'international', 553, '1f5a36:26 1d2c5e:3 6fa3d4:14 b3202c:3 f2f2ee:8 b3202c:3 6fa3d4:14 1d2c5e:3 1f5a36:26', 'bronze'),
 ('UN Protection Force Medal, Yugoslavia (UNPROFOR)', 'international', 554, '6fa3d4:10 1f5a36:15 6fa3d4:10 f2f2ee:3 b3202c:24 f2f2ee:3 6fa3d4:10 4d3b27:15 6fa3d4:10', 'silver'),
 ('UN Assistance Mission for Rwanda Medal (UNAMIR)', 'international', 555, 'b3202c:10 1f5a36:10 17171a:10 f2f2ee:3 6fa3d4:34 f2f2ee:3 17171a:10 1f5a36:10 b3202c:10', 'silver'),
 ('UN Observer Mission in Georgia Medal (UNOMIG)', 'international', 556, '14285a:14 1f5a36:14 f2f2ee:14 6fa3d4:16 f2f2ee:14 1f5a36:14 14285a:14', 'silver'),
 ('UN Mission in Bosnia and Herzegovina Medal (UNMIBH)', 'international', 557, '1f5a36:20 6fa3d4:20 f2f2ee:20 6fa3d4:20 b3202c:20', 'silver'),
 ('UN Mission in Sierra Leone Medal (UNAMSIL)', 'international', 561, '14285a:14 f2f2ee:14 1f5a36:14 6fa3d4:16 1f5a36:14 f2f2ee:14 14285a:14', 'silver'),
 ('UN Mission in Kosovo Medal (UNMIK)', 'international', 562, '6fa3d4:30 f2f2ee:4 14285a:32 f2f2ee:4 6fa3d4:30', 'silver'),
 ('UN Mission in East Timor Medal (UNAMET and UNTAET)', 'international', 563, '6fa3d4:30 7b1026:4 dfb62e:4 f2f2ee:24 dfb62e:4 7b1026:4 6fa3d4:30', 'silver'),
 ('UN Mission in the DR Congo Medal (MONUC)', 'international', 564, '6fa3d4:30 dfb62e:4 14285a:32 dfb62e:4 6fa3d4:30', 'silver'),
 ('UN Mission in Ethiopia and Eritrea Medal (UNMEE)', 'international', 565, '6fa3d4:29 d0b183:18 1f5a36:6 d0b183:18 6fa3d4:29', 'silver'),
 ('UN Mission in Liberia Medal (UNMIL)', 'international', 591, '6fa3d4:18 f2f2ee:14 b3202c:10 14285a:16 b3202c:10 f2f2ee:14 6fa3d4:18', 'silver'),
 ('UN Mission in Sudan Medal (UNMIS)', 'international', 592, '6fa3d4:33 14285a:8 f2f2ee:5 14285a:8 f2f2ee:5 14285a:8 6fa3d4:33', 'silver'),
 ('UN Mission in South Sudan Medal (UNMISS)', 'international', 621, '6fa3d4:20 17171a:2 f2f2ee:16 17171a:2 1f5a36:20 17171a:2 f2f2ee:16 17171a:2 6fa3d4:20', 'silver'),
 ('UN Mission in Mali Medal (MINUSMA)', 'international', 631, '6fa3d4:17 1f5a36:6 dfb62e:6 b3202c:6 14285a:30 c9a877:18 6fa3d4:17', 'silver'),
 ('UN Headquarters Medal', 'international', 658, '6fa3d4:100', 'silver'),
 ('UN Special Service Medal', 'international', 659, 'f2f2ee:14 6fa3d4:72 f2f2ee:14', 'silver'),
 ('NATO Medal for the Former Yugoslavia', 'international', 558, '14285a:12 f2f2ee:8 14285a:60 f2f2ee:8 14285a:12', 'silver'),
 ('NATO Medal for Kosovo', 'international', 559, 'f2f2ee:8 14285a:27 f2f2ee:30 14285a:27 f2f2ee:8', 'silver'),
 ('NATO Medal for Macedonia', 'international', 566, 'f2f2ee:6 14285a:13 f2f2ee:9 14285a:44 f2f2ee:9 14285a:13 f2f2ee:6', 'silver'),
 ('NATO Medal for Operations in the Balkans', 'international', 567, '14285a:42 f2f2ee:6 b9bdc1:4 f2f2ee:6 14285a:42', 'silver'),
 ('NATO Medal for ISAF, Afghanistan', 'international', 571, '14285a:22 f2f2ee:5 b9bdc1:4 f2f2ee:5 14285a:28 f2f2ee:5 b9bdc1:4 f2f2ee:5 14285a:22', 'silver'),
 ('NATO Medal for the Training Mission in Iraq', 'international', 593, '14285a:22 f2f2ee:5 b9bdc1:4 f2f2ee:5 14285a:28 f2f2ee:5 b9bdc1:4 f2f2ee:5 14285a:22', 'silver'),
 ('NATO Medal for Africa', 'international', 622, '14285a:22 f2f2ee:5 b9bdc1:4 f2f2ee:5 14285a:28 f2f2ee:5 b9bdc1:4 f2f2ee:5 14285a:22', 'silver'),
 ('NATO Medal for Resolute Support, Afghanistan', 'international', 632, '14285a:22 f2f2ee:5 b9bdc1:4 f2f2ee:5 14285a:28 f2f2ee:5 b9bdc1:4 f2f2ee:5 14285a:22', 'silver')
on conflict (name) do nothing;
