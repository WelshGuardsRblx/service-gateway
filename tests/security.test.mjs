// Runs the real migrations in a real Postgres engine and tries to break the rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../local/db.mjs';
import { handle, UserError } from '../supabase/functions/roblox/core.js';
import { interact, letter, manage, tick, write } from '../supabase/functions/roblox/discord.js';

const d = await openDb();
const one = async (sql, p) => (await d.db.query(sql, p)).rows[0];
const bio = {};
const fakeRoblox = async (url, init) => {
  const j = (x) => new Response(JSON.stringify(x));
  if (url.endsWith('/usernames/users')) { const n = JSON.parse(init.body).usernames[0]; return j({ data: n === 'Nobody' ? [] : [{ id: idOf(n), name: n, displayName: n }] }); }
  if (url.includes('/memberships')) { // two pages, like the real thing
    if (groupStatus !== 200) return new Response('{}', { status: groupStatus });
    const all = [...inGroup], second = url.includes('pageToken=p2');
    return j({ groupMemberships: (second ? all.slice(2) : all.slice(0, 2)).map((x) => ({ user: `users/${x}` })), nextPageToken: second ? '' : 'p2' });
  }
  if (url.includes('avatar-headshot')) return j({ data: [{ imageUrl: 'https://tr.rbxcdn.com/x.png' }] });
  const id = Number(url.split('/').pop());
  if (url.includes('/cloud/v2/')) return init.headers['x-api-key'] === 'good' ? j({ id: String(id), about: bio[id] }) : new Response('{}', { status: 401 });
  return j({ id, name: nameOf(id), displayName: nameOf(id) }); // Roblox leaves the bio out of this one
};
const inGroup = new Set(); let groupStatus = 200;
const names = []; const idOf = (n) => (names.includes(n) || names.push(n), 1000 + names.indexOf(n)); const nameOf = (id) => names[id - 1000];
const svc = (n, a) => d.rpc('service_role', null, n, a);
const rob = (uid, body, key = 'good') => handle(body, uid, svc, fakeRoblox, key);
const as = (uid, name, args) => d.rpc('authenticated', uid, name, args);
const newUser = async (n) => (await one('insert into auth.users (email) values ($1) returning id', [n + '@example.test'])).id;
async function register(n) {
  const uid = await newUser(n);
  const { code } = await rob(uid, { action: 'begin', username: n, robloxId: idOf(n), message: 'hi' });
  bio[idOf(n)] = `my bio ${code}`; await rob(uid, { action: 'verify' }); return uid;
}
const id = async (t, n) => (await one(`select id from ${t} where name = $1`, [n])).id;
const pid = async (u) => (await one('select personnel_id p from accounts where user_id = $1', [u])).p;
const denied = (p, re) => assert.rejects(p, re);

const U = {};
U.boss = await register('Boss');
await d.db.query("select app.bootstrap_admin('boss')");
const save = (t, data, i = null) => as(U.boss, 'save_item', { p_table: t, p_id: i, p_data: data });
const HQ = await id('units', 'Headquarters');
const A = await save('units', { name: 'Alpha Regiment', parent_id: HQ, kind: 'regiment' });
const A1 = await save('units', { name: 'Alpha One', parent_id: A, kind: 'battalion' });
const B = await save('units', { name: 'Bravo Regiment', parent_id: HQ, kind: 'regiment' });
const R = Object.fromEntries((await d.db.query('select name, id from ranks')).rows.map((r) => [r.name, r.id]));
const ROLE = Object.fromEntries((await d.db.query('select name, id from roles')).rows.map((r) => [r.name, r.id]));
async function join(key, rank, unit) { U[key] = await register(key); await as(U.boss, 'review_account', { p_user: U[key], p_decision: 'approve', p_rank: R[rank], p_unit: unit }); }
await join('AlphaPte', 'Private', A1); await join('AlphaAdmin', 'Sergeant', A); await join('BravoPte', 'Private', B); await join('AlphaCO', 'Lieutenant Colonel', A); await join('HQMan', 'Colonel', HQ); await join('AlphaMaj', 'Major', A1);
await as(U.boss, 'assign_role', { p_user: U.AlphaAdmin, p_role: ROLE['Regimental Administrator'], p_unit: A });
await as(U.boss, 'assign_role', { p_user: U.AlphaCO, p_role: ROLE['Regimental Command'], p_unit: A });
await as(U.boss, 'assign_role', { p_user: U.HQMan, p_role: ROLE.Headquarters });

test('ownership check: wrong ID, missing phrase and duplicates are refused', async () => {
  const x = await newUser('faker');
  await denied(rob(x, { action: 'begin', username: 'AlphaPte', robloxId: 5 }), /does not belong/);
  await denied(rob(x, { action: 'begin', username: 'AlphaPte', robloxId: idOf('AlphaPte') }), /already registered/);
  await rob(x, { action: 'begin', username: 'NewGuy', robloxId: idOf('NewGuy') });
  bio[idOf('NewGuy')] = 'nothing useful here';
  await denied(rob(x, { action: 'verify' }), /not in your Roblox/);
  await denied(as(U.boss, 'review_account', { p_user: x, p_decision: 'approve' }), /not yet proved/);
  await denied(rob(x, { action: 'lookup', username: 'Nobody' }), /No active/);
});
test('ownership can be confirmed by an administrator when the bio cannot be read', async () => {
  for (const [name, key] of [['NoKey', ''], ['BadKey', 'bad'], ['HiddenBio', 'good']]) {
    const x = await newUser(name); const { code } = await rob(x, { action: 'begin', username: name, robloxId: idOf(name) });
    assert.deepEqual(await rob(x, { action: 'verify' }, key), { manual: true });
    const seen = async (u) => (await as(u, 'list_accounts', { p_q: name })).rows[0];
    assert.equal((await seen(U.HQMan)).phrase, code);
    await denied(as(U.HQMan, 'review_account', { p_user: x, p_decision: 'approve' }), /not yet proved/);
    for (const u of [x, U.AlphaPte, U.AlphaCO]) await denied(as(u, 'confirm_ownership', { p_user: x, p_found: true }), /permission/);
    await denied(d.rpc('authenticated', x, 'svc_request_ownership_check', { p_user: x }), /permission denied/);
    await as(U.HQMan, 'confirm_ownership', { p_user: x, p_found: false, p_message: 'Not there yet' });
    assert.equal((await d.select(x, 'accounts'))[0].status, 'unverified');
    await rob(x, { action: 'verify' }, key);
    await as(U.HQMan, 'confirm_ownership', { p_user: x, p_found: true });
    await denied(as(U.HQMan, 'confirm_ownership', { p_user: x, p_found: true }), /does not need/);
    assert.equal((await seen(U.HQMan)).phrase, null);
    await as(U.HQMan, 'review_account', { p_user: x, p_decision: 'approve' });
  }
  const own = await newUser('squat'); await d.db.query("insert into accounts (user_id, roblox_id, roblox_username, verify_code, status) values ($1, $2, 'NoKey', 'x', 'pending')", [own, idOf('NoKey')]);
  await denied(as(U.HQMan, 'confirm_ownership', { p_user: own, p_found: true }), /already proved/);
});
test('new accounts see nothing until approved', async () => {
  const p = await register('Pending');
  for (const t of ['units', 'personnel', 'announcements', 'documents', 'audit_log', 'roles']) assert.equal((await d.select(p, t)).length, 0, t);
  assert.equal((await d.select(p, 'accounts')).length, 1);
  assert.equal((await as(p, 'directory', {})).total, 0);
  await denied(as(p, 'submit_application', { p_type: 'enlistment', p_statement: 'Let me in please', p_target: A }), /permission/);
  await as(U.HQMan, 'review_account', { p_user: p, p_decision: 'request_info', p_message: 'Who referred you?' });
  await as(p, 'reply_registration', { p_message: 'A friend' });
  assert.equal((await d.select(p, 'accounts'))[0].status, 'pending');
  await as(U.HQMan, 'review_account', { p_user: p, p_decision: 'approve' });
  const a = await as(p, 'submit_application', { p_type: 'enlistment', p_statement: 'I would like to join', p_target: A1 });
  await as(U.AlphaAdmin, 'decide_application', { p_id: a, p_decision: 'approve' });
  assert.equal((await d.select(p, 'personnel_view'))[0].rank_name, 'Private');
});
test('members see only their own record and cannot write to tables', async () => {
  assert.equal((await d.select(U.AlphaPte, 'personnel')).length, 1);
  assert.equal((await d.select(U.AlphaPte, 'accounts')).length, 1);
  assert.equal((await d.select(U.AlphaPte, 'audit_log')).length, 0);
  for (const sql of ['update personnel set rank_id = 5', 'delete from audit_log', "insert into role_assignments (user_id, role_id) select user_id, 1 from accounts limit 1", "update accounts set status = 'approved'", 'truncate audit_log'])
    await denied(d.as('authenticated', U.AlphaPte, (tx) => tx.query(sql)), /permission denied/);
  for (const [f, a] of [['change_rank', { p_id: await pid(U.AlphaPte), p_rank: R.General }], ['discharge', { p_id: await pid(U.BravoPte), p_date: null, p_reason: 'because' }], ['save_item', { p_table: 'units', p_id: null, p_data: { name: 'Mine' } }], ['assign_role', { p_user: U.AlphaPte, p_role: ROLE.NCO }], ['review_account', { p_user: U.BravoPte, p_decision: 'suspend', p_message: 'haha' }], ['save_role', { p_id: null, p_name: 'xx', p_description: '', p_level: 5, p_max_grade: null, p_permissions: [] }]])
    await denied(as(U.AlphaPte, f, a), /permission|cannot|only/i);
});
test('server-only and internal functions cannot be called by browsers', async () => {
  for (const role of ['anon', 'authenticated']) {
    await denied(d.rpc(role, U.AlphaPte, 'svc_mark_verified', { p_user: U.AlphaPte, p_roblox_id: 1, p_code: 'x' }), /permission denied/);
    await denied(d.as(role, U.AlphaPte, (tx) => tx.query("select app.bootstrap_admin('AlphaPte')")), /permission denied/);
    await denied(d.as(role, U.AlphaPte, (tx) => tx.query("select app.event(1,'note',null,'x')")), /permission denied/);
  }
  await denied(d.rpc('anon', null, 'me', {}), /permission denied/);
  await denied(d.as('anon', null, (tx) => tx.query('select * from units')), /permission denied/);
});
test('regimental staff are confined to their regiment and rank limit', async () => {
  const seen = (await d.select(U.AlphaAdmin, 'personnel_view')).map((p) => p.unit_name);
  assert.ok(seen.includes('Alpha One') && !seen.includes('Bravo Regiment') && !seen.includes('Headquarters'));
  await denied(as(U.AlphaAdmin, 'change_rank', { p_id: await pid(U.BravoPte), p_rank: R.Corporal }), /not found/);
  await as(U.AlphaAdmin, 'change_rank', { p_id: await pid(U.AlphaPte), p_rank: R['Lance Corporal'] });
  await denied(as(U.AlphaAdmin, 'change_rank', { p_id: await pid(U.AlphaPte), p_rank: R.Captain }), /cannot award/);
  await denied(as(U.AlphaAdmin, 'change_rank', { p_id: await pid(U.AlphaMaj), p_rank: R.Private }), /not found/);
  await denied(as(U.AlphaAdmin, 'change_posting', { p_id: await pid(U.AlphaPte), p_unit: B }), /receiving unit/);
  await denied(as(U.AlphaCO, 'save_item', { p_table: 'announcements', p_id: null, p_data: { title: 'Hi all', body: 'x', unit_id: B } }), /units you manage/);
  await as(U.AlphaCO, 'save_item', { p_table: 'announcements', p_id: null, p_data: { title: 'Alpha only', body: 'x', unit_id: A } });
  assert.equal((await d.select(U.AlphaPte, 'announcements')).length, 1);
  assert.equal((await d.select(U.BravoPte, 'announcements')).length, 0);
  const log = await d.select(U.AlphaCO, 'audit_log');
  assert.ok(log.length > 0 && log.every((l) => [A, A1].includes(l.unit_id)));
});
test('nobody can raise their own access', async () => {
  await denied(as(U.AlphaAdmin, 'change_rank', { p_id: await pid(U.AlphaAdmin), p_rank: R['Staff Sergeant'] }), /own record/);
  await denied(as(U.AlphaCO, 'assign_role', { p_user: U.AlphaCO, p_role: ROLE['Regimental Administrator'], p_unit: A }), /below your own/);
  await denied(as(U.AlphaCO, 'assign_role', { p_user: U.AlphaPte, p_role: ROLE['Regimental Command'], p_unit: A }), /below your own/);
  await denied(as(U.AlphaCO, 'assign_role', { p_user: U.AlphaPte, p_role: ROLE.NCO }), /below your own/);
  await denied(as(U.AlphaCO, 'assign_role', { p_user: U.BravoPte, p_role: ROLE.NCO, p_unit: A }), /below your own/);
  await denied(as(U.HQMan, 'assign_role', { p_user: U.AlphaPte, p_role: ROLE['System Administrator'] }), /below your own/);
  await denied(as(U.HQMan, 'save_item', { p_table: 'settings', p_id: 1, p_data: { site_name: 'Hacked' } }), /permission/);
  await denied(as(U.HQMan, 'review_account', { p_user: U.boss, p_decision: 'suspend', p_message: 'coup' }), /at or above/);
  await as(U.AlphaCO, 'assign_role', { p_user: U.AlphaPte, p_role: ROLE.NCO, p_unit: A1 });
  const ra = await one('select id from role_assignments where user_id = $1', [U.boss]);
  await denied(as(U.boss, 'unassign_role', { p_id: ra.id }), /must remain/);
});
test('documents honour rank, appointment and role restrictions', async () => {
  await save('documents', { title: 'Open doc', category: 'policy', body: 'x' });
  await save('documents', { title: 'Officers', category: 'policy', body: 'x', min_grade: 8 });
  await save('documents', { title: 'HQ role', category: 'policy', body: 'x', role_id: ROLE.Headquarters });
  await save('documents', { title: 'Bravo', category: 'policy', body: 'x', unit_id: B });
  const t = async (u) => (await d.select(u, 'documents', { order: 'id' })).map((x) => x.title);
  assert.deepEqual(await t(U.AlphaPte), ['Open doc']);
  assert.deepEqual(await t(U.AlphaMaj), ['Open doc', 'Officers']);
  assert.deepEqual(await t(U.BravoPte), ['Open doc', 'Bravo']);
  await denied(save('documents', { title: 'Bad link', category: 'policy', url: 'javascript:alert(1)' }), /check/);
});
test('applications: scope, own-decision ban, side effects and progression', async () => {
  const c = await save('courses', { code: 'BT', name: 'Basic Training' });
  await save('rank_requirements', { rank_id: R.Corporal, kind: 'course', course_id: c });
  const mine = await pid(U.AlphaPte);
  let pr = await as(U.AlphaPte, 'progression', { p_id: mine });
  assert.equal(pr.next.name, 'Corporal'); assert.equal(pr.requirements[0].met, false);
  await as(U.AlphaAdmin, 'award_training', { p_id: mine, p_course: c });
  pr = await as(U.AlphaPte, 'progression', { p_id: mine }); assert.equal(pr.requirements[0].met, true);
  const a = await as(U.AlphaPte, 'submit_application', { p_type: 'promotion', p_statement: 'I am ready for it', p_target: R.Corporal });
  await denied(as(U.AlphaPte, 'decide_application', { p_id: a, p_decision: 'approve' }), /permission/);
  await denied(as(U.BravoPte, 'comment_application', { p_id: a, p_body: 'nope' }), /permission/);
  await as(U.AlphaAdmin, 'decide_application', { p_id: a, p_decision: 'request_info', p_note: 'More detail?' });
  await as(U.AlphaPte, 'comment_application', { p_id: a, p_body: 'Here you go' });
  await as(U.AlphaAdmin, 'decide_application', { p_id: a, p_decision: 'approve' });
  assert.equal((await d.select(U.AlphaPte, 'personnel_view', { eq: { id: mine } }))[0].rank_name, 'Corporal');
  const own = await as(U.AlphaAdmin, 'submit_application', { p_type: 'promotion', p_statement: 'Promote me please', p_target: R['Staff Sergeant'] });
  await denied(as(U.AlphaAdmin, 'decide_application', { p_id: own, p_decision: 'approve' }), /own application/);
  const tr = await as(U.AlphaPte, 'submit_application', { p_type: 'transfer', p_statement: 'Move me to Bravo', p_target: B });
  await denied(as(U.AlphaAdmin, 'decide_application', { p_id: tr, p_decision: 'approve' }), /receiving unit/);
  await as(U.HQMan, 'decide_application', { p_id: tr, p_decision: 'approve' });
  assert.equal((await d.select(U.AlphaPte, 'personnel_view', { eq: { id: mine } }))[0].unit_name, 'Bravo Regiment');
});
test('discharge strips access roles; suspension closes the door', async () => {
  await as(U.HQMan, 'assign_role', { p_user: U.BravoPte, p_role: ROLE.NCO, p_unit: B });
  await as(U.HQMan, 'discharge', { p_id: await pid(U.BravoPte), p_date: null, p_reason: 'End of service' });
  assert.deepEqual((await as(U.BravoPte, 'me', {})).permissions, {});
  await as(U.HQMan, 'reinstate', { p_id: await pid(U.BravoPte) });
  await as(U.HQMan, 'review_account', { p_user: U.BravoPte, p_decision: 'suspend', p_message: 'Conduct' });
  assert.equal((await d.select(U.BravoPte, 'personnel')).length, 0);
  assert.equal((await d.select(U.BravoPte, 'units')).length, 0);
});
test('discharged people are archived and can return with their training', async () => {
  const x = await register('Returner'); const w = new Date(Date.now() - 100 * 864e5).toISOString().slice(0, 10), v = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
  const id = await as(U.boss, 'create_personnel', { p_roblox_id: idOf('Returner'), p_username: 'Returner', p_rank: R.Corporal, p_unit: A, p_enlisted: w });
  await as(U.HQMan, 'review_account', { p_user: x, p_decision: 'approve' });
  const c = await save('courses', { code: 'ARC', name: 'Archive course' });
  await as(U.HQMan, 'award_training', { p_id: id, p_course: c, p_date: v });
  const ap = await as(x, 'submit_application', { p_type: 'promotion', p_statement: 'Please promote me', p_target: R.Sergeant });
  await denied(as(U.HQMan, 'discharge', { p_id: id, p_date: '2001-01-01', p_reason: 'typo' }), /before they joined/);
  await as(U.HQMan, 'discharge', { p_id: id, p_date: v, p_reason: 'Left' });
  for (const t of ['personnel', 'units', 'announcements', 'training_records']) assert.equal((await d.select(x, t)).length, 0, t);
  assert.equal((await one('select status from applications where id = $1', [ap])).status, 'withdrawn');
  const find = async (s) => (await as(U.HQMan, 'search_personnel', { p_q: 'Returner', p_status: s })).total;
  assert.equal(await find('serving'), 0); assert.equal(await find('discharged'), 1);
  await denied(as(U.AlphaPte, 'request_rejoin', {}), /cannot ask/);
  await as(x, 'request_rejoin', { p_message: 'Back please' });
  await denied(as(U.HQMan, 'review_account', { p_user: x, p_decision: 'approve' }), /served before/);
  await as(U.HQMan, 'review_account', { p_user: x, p_decision: 'approve', p_rank: R.Private, p_unit: B });
  const p = (await d.select(x, 'personnel_view', { eq: { id } }))[0];
  assert.equal(p.rank_name, 'Private'); assert.equal(p.unit_name, 'Bravo Regiment'); assert.equal(p.prior_service_days, 40);
  assert.equal((await d.select(x, 'training_records', { eq: { personnel_id: id } })).length, 1);
  assert.equal((await one('select current_date - service_from as n from personnel_view where id = $1', [id])).n, 40);
  await as(U.HQMan, 'discharge', { p_id: id, p_date: null, p_reason: 'Left again' });
  await denied(as(U.AlphaCO, 'reinstate', { p_id: id }), /not found/);
  await as(U.HQMan, 'reinstate', { p_id: id, p_rank: R.Corporal });
  assert.equal((await d.select(x, 'accounts'))[0].status, 'approved');
  assert.equal((await one('select prior_service_days as n from personnel where id = $1', [id])).n, 40);
  // Suspended, then discharged: lifting the suspension must not reopen access.
  await as(U.HQMan, 'review_account', { p_user: x, p_decision: 'suspend', p_message: 'Conduct' });
  await as(U.HQMan, 'discharge', { p_id: id, p_date: null, p_reason: 'Conduct' });
  await denied(as(x, 'request_rejoin', {}), /cannot ask/);
  await as(U.HQMan, 'review_account', { p_user: x, p_decision: 'approve' });
  assert.equal((await d.select(x, 'accounts'))[0].status, 'discharged');
});
test('permanent delete: system administrators only, archived people only, and no trace left', async () => {
  const x = await register('Forgetme'), p = await as(U.boss, 'create_personnel', { p_roblox_id: idOf('Forgetme'), p_username: 'Forgetme', p_rank: R.Sergeant, p_unit: A });
  await as(U.boss, 'review_account', { p_user: x, p_decision: 'approve' });
  await as(U.boss, 'assign_role', { p_user: x, p_role: ROLE['Regimental Administrator'], p_unit: A });
  const other = await as(U.boss, 'create_personnel', { p_roblox_id: 555123, p_username: 'Bystander', p_rank: R.Private, p_unit: A });
  await as(x, 'add_service_note', { p_id: other, p_summary: 'Good work' });
  const app = await as(x, 'submit_application', { p_type: 'amendment', p_statement: 'Forgetme private words' });
  await as(x, 'comment_application', { p_id: app, p_body: 'Forgetme comment' });
  const del = (u, extra = {}) => as(u, 'delete_person', { p_id: p, p_confirm: 'forgetme', p_reason: 'Asked us to', ...extra });
  await denied(del(U.boss), /Discharge this person first/);
  await denied(as(U.boss, 'delete_person', { p_user: x, p_confirm: 'Forgetme', p_reason: 'Asked us to' }), /from the archive/);
  await as(U.boss, 'discharge', { p_id: p, p_date: null, p_reason: 'Left' });
  for (const u of [U.HQMan, U.AlphaCO, U.AlphaPte, x]) await denied(del(u), /Only a system administrator/);
  await denied(d.rpc('anon', null, 'delete_person', { p_id: p }), /permission denied/);
  await denied(del(U.boss, { p_confirm: 'wrong' }), /exactly/); await denied(del(U.boss, { p_reason: '' }), /reason/);
  const before = (await one('select count(*)::int n from audit_log')).n;
  await del(U.boss);
  assert.equal((await one('select count(*)::int n from audit_log')).n, before + 1);
  const tables = (await d.db.query("select table_schema s, table_name t from information_schema.tables where table_type = 'BASE TABLE' and table_schema in ('public', 'auth')")).rows;
  for (const { s, t } of tables) assert.equal((await one(`select count(*)::int n from ${s}.${t} z where z::text ilike '%forgetme%'`)).n, 0, t);
  assert.equal((await one('select recorded_by_name n from service_events where personnel_id = $1 and summary = $2', [other, 'Good work'])).n, 'Deleted person');
  const last = await one('select * from audit_log order by id desc limit 1'); assert.equal(last.actor_name, 'Boss'); assert.equal(last.new_data.reason, 'Asked us to');
  await denied(d.db.query("update audit_log set subject = 'x'"), /cannot be changed/);
  await denied(d.db.query('delete from audit_log'), /cannot be changed/);
  await as(U.boss, 'add_service_note', { p_id: other, p_summary: 'Still logging' });
  assert.equal((await one('select count(*)::int n from audit_log')).n, before + 2);
  const y = await register('Junkaccount'); await denied(as(U.HQMan, 'delete_person', { p_user: y, p_confirm: 'Junkaccount', p_reason: 'Junk' }), /Only a system/);
  await as(U.boss, 'delete_person', { p_user: y, p_confirm: 'Junkaccount', p_reason: 'Junk' });
  assert.equal((await one("select count(*)::int n from auth.users where email like 'Junk%'")).n, 0);
  await denied(as(U.boss, 'delete_person', { p_user: U.boss, p_confirm: 'Boss', p_reason: 'Oops' }), /Suspend|yourself/);
});
test('service numbers: right format, never repeated, and roll over to the next block', async () => {
  const mk = (n) => as(U.boss, 'create_personnel', { p_roblox_id: 700000 + n, p_username: 'Number_' + n, p_rank: R.Private, p_unit: A });
  const num = async (i) => (await one('select service_number s from personnel where id = $1', [i])).s;
  const first = await mk(1), n1 = await num(first); assert.match(n1, /^3047\d{4}$/);
  // Leave exactly one number free in the 3047 block.
  await d.db.query("insert into issued_service_numbers (number) select '3047' || lpad(g::text, 4, '0') from generate_series(0, 9999) g where g <> 1234 on conflict do nothing");
  await d.db.query("delete from issued_service_numbers where number = '30471234' and personnel_id is null");
  if (!(await one("select 1 x from issued_service_numbers where number = '30471234'"))) assert.equal(await num(await mk(2)), '30471234');
  const next = await mk(3); assert.match(await num(next), /^3048\d{4}$/);
  // A deleted person's number stays retired.
  await as(U.boss, 'discharge', { p_id: first, p_date: null, p_reason: 'Left' });
  await as(U.boss, 'delete_person', { p_id: first, p_confirm: 'Number_1', p_reason: 'Test' });
  await denied(as(U.boss, 'create_personnel', { p_roblox_id: 700009, p_username: 'Number_9', p_rank: R.Private, p_unit: A, p_service_number: n1 }), /already been issued/);
  await denied(as(U.boss, 'edit_personnel', { p_id: next, p_username: 'Number_3', p_service_number: n1, p_enlisted: '2026-01-01', p_status: 'active' }), /already been issued/);
  const own = await num(next);
  for (const s of ['30490001', own]) await as(U.boss, 'edit_personnel', { p_id: next, p_username: 'Number_3', p_service_number: s, p_enlisted: '2026-01-01', p_status: 'active' });
  assert.equal((await one('select count(*) - count(distinct service_number) as n from personnel')).n, 0);
  await denied(d.as('authenticated', U.AlphaPte, (tx) => tx.query('select * from issued_service_numbers')), /permission denied/);
  await denied(save('settings', { service_number_prefix: 'AB' }, 1), /check/);
});
test('medals: permission, scope, ribbon types and catalogue rules', async () => {
  const M = Object.fromEntries((await d.db.query('select name, id from medals')).rows.map((m) => [m.name, m.id]));
  const x = await register('Medalman'); const id = await as(U.boss, 'create_personnel', { p_roblox_id: idOf('Medalman'), p_username: 'Medalman', p_rank: R.Private, p_unit: A });
  await as(U.boss, 'review_account', { p_user: x, p_decision: 'approve' });
  const osm = M['Operational Service Medal for Afghanistan'], mc = M['Military Cross'];
  await denied(as(x, 'award_medal', { p_id: id, p_medal: mc }), /not found/);
  await denied(as(U.AlphaAdmin, 'award_medal', { p_id: id, p_medal: mc }), /not found/);
  await denied(as(U.AlphaCO, 'award_medal', { p_id: await pid(U.AlphaCO), p_medal: mc }), /not found|own record/);
  await as(U.AlphaCO, 'award_medal', { p_id: id, p_medal: osm, p_device: 'mention', p_clasps: 'AFGHANISTAN' });
  await as(U.AlphaCO, 'award_medal', { p_id: id, p_medal: mc, p_citation: 'Outstanding leadership' });
  await denied(as(U.AlphaCO, 'award_medal', { p_id: id, p_medal: osm }), /already hold/);
  await denied(as(U.AlphaCO, 'award_medal', { p_id: id, p_medal: M['George Medal'], p_device: 'bravery' }), /Only deployment/);
  await denied(as(U.AlphaCO, 'award_medal', { p_id: id, p_medal: M['George Medal'], p_date: '2999-01-01' }), /future/);
  assert.equal((await d.select(x, 'medal_awards')).length, 2);
  await as(U.boss, 'award_medal', { p_id: id, p_medal: M['UN Force in Cyprus Medal (UNFICYP)'], p_device: 'bravery' });
  assert.equal((await one("select count(*)::int n from medals where category = 'international'")).n, 34);
  const seen = await d.select(U.BravoPte, 'medal_awards'); assert.equal(seen.length, 0);
  const a = await one('select id from medal_awards where medal_id = $1 and personnel_id = $2', [osm, id]);
  await denied(as(x, 'edit_medal_award', { p_award: a.id, p_device: 'bravery' }), /not found/);
  await as(U.AlphaCO, 'edit_medal_award', { p_award: a.id, p_device: 'bravery', p_clasps: '' });
  assert.equal((await one('select device from medal_awards where id = $1', [a.id])).device, 'bravery');
  await denied(as(U.AlphaCO, 'remove_medal', { p_award: a.id, p_reason: '' }), /reason/);
  await as(U.AlphaCO, 'remove_medal', { p_award: a.id, p_reason: 'Wrong person' });
  await denied(d.as('authenticated', x, (tx) => tx.query('delete from medal_awards')), /permission denied/);
  await denied(save('medals', { name: 'Bad', category: 'campaign', ribbon: '<script>' }), /check/);
  await denied(as(U.AlphaCO, 'save_item', { p_table: 'medals', p_id: null, p_data: { name: 'Mine', category: 'campaign', ribbon: 'ffffff:1' } }), /permission/);
  await save('medals', { name: 'Group Medal', category: 'campaign', ribbon: '16213f:10 b3202c:5' });
  await denied(as(U.boss, 'delete_item', { p_table: 'medals', p_id: mc }), /still in use/);
  await as(U.boss, 'discharge', { p_id: id, p_date: null, p_reason: 'Left' });
  await as(U.boss, 'delete_person', { p_id: id, p_confirm: 'Medalman', p_reason: 'Asked' });
  assert.equal((await one("select count(*)::int n from audit_log l where l::text ilike '%medalman%' or l::text ilike '%Outstanding leadership%'")).n, 0);
});
test('repeat awards add clasps, up to five, only for medals that allow it', async () => {
  const m = async (n) => (await one('select id from medals where name = $1', [n])).id, ls = await m('Long Service and Good Conduct Medal (Military)'), mc = await m('Military Cross');
  const p = await as(U.boss, 'create_personnel', { p_roblox_id: 810001, p_username: 'Longserver', p_rank: R.Private, p_unit: A }), row = () => one('select id, clasp_count c from medal_awards where personnel_id = $1 and medal_id = $2', [p, ls]);
  const give = (medal, x = {}) => as(U.AlphaCO, 'award_medal', { p_id: p, p_medal: medal, ...x });
  await denied(give(ls, { p_count: 6 }), /between 0 and 5/); await denied(give(mc, { p_count: 1 }), /only be awarded once/);
  await give(ls); assert.equal((await row()).c, 0); await give(ls); await give(ls); assert.equal((await row()).c, 2);
  await as(U.AlphaCO, 'edit_medal_award', { p_award: (await row()).id }); assert.equal((await row()).c, 2);
  await as(U.AlphaCO, 'edit_medal_award', { p_award: (await row()).id, p_count: 5 }); await denied(give(ls), /most clasps/);
  await denied(as(U.AlphaAdmin, 'edit_medal_award', { p_award: (await row()).id, p_count: 1 }), /not found/);
  await give(mc); await denied(give(mc), /already hold/);
  await denied(as(U.AlphaCO, 'edit_medal_award', { p_award: (await one('select id from medal_awards where personnel_id = $1 and medal_id = $2', [p, mc])).id, p_count: 1 }), /only be awarded once/);
});
test('course badges: optional, safe formats only, and kept out of the audit log', async () => {
  const c = await save('courses', { code: 'BDG', name: 'Badge course' }), png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
  const set = (u, image) => as(u, 'set_course_badge', { p_course: c, p_image: image });
  await denied(set(U.AlphaCO, png), /permission/); await denied(set(U.AlphaPte, png), /permission/);
  for (const bad of ['data:image/svg+xml;base64,PHN2Zz4=', 'https://example.com/a.png', 'data:text/html;base64,PGI+', 'data:image/png;base64,abc" onerror="x']) await denied(set(U.boss, bad), /PNG, JPG or WebP/);
  await denied(set(U.boss, 'data:image/png;base64,' + 'A'.repeat(130000)), /too large/);
  await set(U.boss, png); await set(U.boss, png.replace('png', 'webp'));
  assert.equal((await d.select(U.AlphaPte, 'course_badges')).length, 1);
  await denied(d.as('authenticated', U.AlphaPte, (tx) => tx.query('delete from course_badges')), /permission denied/);
  assert.equal((await d.select(await newUser('nobadge'), 'course_badges')).length, 0);
  assert.deepEqual((await d.db.query("select action from audit_log where entity = 'course_badges' order by id")).rows.map((r) => r.action), ['insert', 'update']);
  assert.equal((await one("select count(*)::int n from audit_log l where l::text like '%base64%'")).n, 0);
  await set(U.boss, null); assert.equal((await d.select(U.boss, 'course_badges')).length, 0);
  await set(U.boss, png); await as(U.boss, 'delete_item', { p_table: 'courses', p_id: c }); assert.equal((await d.select(U.boss, 'course_badges')).length, 0);
});
test('rank images: optional, safe formats only, managers only', async () => {
  const r = await save('ranks', { name: 'Trainee Guardsman', abbreviation: 'Tr', grade: 90, category: 'Other Ranks' }), png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
  const set = (u, image) => as(u, 'set_rank_badge', { p_rank: r, p_image: image });
  await denied(set(U.AlphaCO, png), /permission/); await denied(set(U.boss, 'data:image/svg+xml;base64,PHN2Zz4='), /PNG, JPG or WebP/);
  await set(U.boss, png); assert.equal((await d.select(U.AlphaPte, 'rank_badges', { eq: { rank_id: r } })).length, 1);
  await denied(d.as('authenticated', U.AlphaPte, (tx) => tx.query('delete from rank_badges')), /permission denied/);
  assert.equal((await one("select count(*)::int n from audit_log l where l::text like '%base64%'")).n, 0);
  await as(U.boss, 'delete_item', { p_table: 'ranks', p_id: r }); assert.equal((await d.select(U.boss, 'rank_badges', { eq: { rank_id: r } })).length, 0);
});
test('course events: pre-requisites deny automatically, directors decide, passing updates the record', async () => {
  await join('Director', 'Sergeant', A); await join('OtherDir', 'Sergeant', B); await join('Trainee', 'Private', A1); await join('Trainee2', 'Private', B); await join('Junior', 'Private', A1);
  const CD = ROLE['Course Director'] ?? await id('roles', 'Course Director'), P = {}; for (const k of ['Director', 'OtherDir', 'Trainee', 'Trainee2', 'Junior', 'AlphaPte']) P[k] = await pid(U[k]);
  for (const k of ['Director', 'OtherDir']) await as(U.boss, 'assign_role', { p_user: U[k], p_role: CD, p_unit: A });
  const basic = await save('courses', { code: 'EV1', name: 'Event basic' }), adv = await save('courses', { code: 'EV2', name: 'Event advanced', valid_days: 90 });
  const soon = new Date(Date.now() + 864e5).toISOString(), ago = new Date(Date.now() - 36e5).toISOString();
  const reqs = [{ kind: 'course', course_id: basic }, { kind: 'rank', rank_id: R.Private }];
  const mk = (u, o = {}) => as(u, 'save_course_event', { p_id: null, p_course: adv, p_starts_at: soon, p_places: 1, p_requirements: JSON.stringify(reqs), ...o });
  const book = (k, e) => as(U[k], 'book_course', { p_event: e }), ev = (k, e) => as(U[k], 'course_event', { p_id: e });
  const bid = async (k, e) => (await one('select id from course_bookings where event_id = $1 and personnel_id = $2', [e, P[k]])).id;
  const decide = (k, b, d2, n = '') => as(U[k], 'decide_booking', { p_id: b, p_decision: d2, p_note: n }), result = (k, b, r) => as(U[k], 'set_course_result', { p_id: b, p_result: r });

  // creating
  await denied(mk(U.AlphaPte), /permission/); await denied(mk(U.AlphaAdmin), /permission/);
  await denied(mk(U.Director, { p_starts_at: ago }), /future/); await denied(mk(U.Director, { p_director: P.Trainee }), /cannot direct/);
  await denied(mk(U.Director, { p_requirements: JSON.stringify([{ kind: 'course' }]) }), /blank/); await denied(mk(U.Director, { p_requirements: JSON.stringify([{ kind: 'course', course_id: adv }]) }), /itself/);
  const e = await mk(U.Director); assert.equal((await ev('Director', e)).director_id, P.Director);
  const edit = (u, o = {}) => as(u, 'save_course_event', { p_id: e, p_course: adv, p_starts_at: soon, p_places: 1, p_requirements: JSON.stringify(reqs), ...o });
  await denied(edit(U.OtherDir), /permission/); await denied(as(U.OtherDir, 'cancel_course_event', { p_id: e, p_reason: 'nope' }), /permission/);

  // automatic denial, then booking again once they qualify
  assert.equal(await book('Trainee', e), 'denied');
  let b = (await ev('Trainee', e)).mine; assert.ok(b.auto_denied && /Holds Event basic/.test(b.note));
  await denied(decide('Director', b.id, 'approve'), /not waiting/);
  for (const k of ['Trainee', 'Trainee2']) await as(U.boss, 'award_training', { p_id: P[k], p_course: basic });
  assert.equal(await book('Trainee', e), 'pending'); assert.equal(await book('Trainee2', e), 'pending'); await denied(book('Trainee', e), /already booked/);
  await denied(book('Director', e), /running this/);

  // members see only their own booking
  assert.equal((await d.select(U.Trainee, 'course_bookings', { eq: { event_id: e } })).length, 1); assert.equal((await ev('Trainee', e)).bookings, null);
  assert.equal((await d.select(U.OtherDir, 'course_bookings', { eq: { event_id: e } })).length, 0); assert.equal((await ev('Director', e)).bookings.length, 2);

  // deciding
  const t1 = await bid('Trainee', e), t2 = await bid('Trainee2', e);
  for (const k of ['Trainee', 'OtherDir', 'AlphaCO']) await denied(decide(k, t1, 'approve'), /permission/);
  await decide('Director', t1, 'approve'); await denied(decide('Director', t2, 'approve'), /Every place/); await denied(edit(U.Director, { p_places: 1, p_course: basic, p_requirements: '[]' }), /already booked/);
  await denied(decide('Director', t2, 'deny'), /reason/); await decide('Director', t2, 'deny', 'Next one please'); await denied(book('Trainee2', e), /turned down/);
  await denied(result('Director', t1, 'passed'), /once the course has started/);

  // tighter rules deny those waiting, not those already approved
  const e2 = await mk(U.Director, { p_places: null }); await book('Trainee', e2); await book('Trainee2', e2); await decide('Director', await bid('Trainee', e2), 'approve');
  await as(U.Director, 'save_course_event', { p_id: e2, p_course: adv, p_starts_at: soon, p_requirements: JSON.stringify([...reqs, { kind: 'days_in_service', days: 500 }]) });
  assert.equal((await ev('Trainee2', e2)).mine.status, 'denied'); assert.equal((await ev('Trainee', e2)).mine.status, 'approved'); assert.equal((await ev('Trainee', e2)).requirements.length, 3);
  await as(U.Trainee, 'withdraw_booking', { p_id: await bid('Trainee', e2) }); await denied(as(U.Junior, 'withdraw_booking', { p_id: t1 }), /no longer/);
  await as(U.Director, 'cancel_course_event', { p_id: e2, p_reason: 'Server down' }); await denied(book('AlphaPte', e2), /cancelled/);

  // role on passing: managers only, below own level, and the director must outrank it
  const passRole = (u, r) => as(u, 'set_course_pass_role', { p_course: adv, p_role: r });
  await denied(passRole(U.Director, ROLE.NCO), /permission/); await denied(passRole(U.boss, ROLE['System Administrator']), /system administrator/); await denied(passRole(U.HQMan, ROLE.Headquarters), /below your own/);
  await denied(save('course_pass_roles', { course_id: adv, role_id: 1 }), /Unknown item/);
  await passRole(U.HQMan, ROLE['Regimental Administrator']); await denied(mk(U.Director), /higher level/); await denied(passRole(U.Director, null), /permission/);
  await d.db.query('update course_events set starts_at = $1 where id = $2', [ago, e]);
  await denied(result('Director', t1, 'passed'), /higher level/); await passRole(U.HQMan, ROLE.NCO);

  // results
  await denied(result('Trainee', t1, 'passed'), /permission/); await denied(result('Director', t2, 'passed'), /with a place/);
  await result('Director', t1, 'passed'); await denied(result('Director', t1, 'failed'), /no result yet/);
  const held = async () => [(await d.select(U.Trainee, 'training_records', { eq: { course_id: adv } })).length, (await one('select count(*)::int n from role_assignments where user_id = $1 and role_id = $2 and unit_id = $3', [U.Trainee, ROLE.NCO, A1])).n];
  assert.deepEqual(await held(), [1, 1]); assert.ok((await d.select(U.Trainee, 'training_records', { eq: { course_id: adv } }))[0].expires_on);
  assert.ok((await d.select(U.Trainee, 'service_events')).some((x) => x.summary === 'Completed Event advanced' && x.recorded_by_name === 'Director'));
  await denied(as(U.OtherDir, 'undo_course_result', { p_id: t1, p_reason: 'Wrong person' }), /permission/);
  await as(U.Director, 'undo_course_result', { p_id: t1, p_reason: 'Wrong person' }); assert.deepEqual(await held(), [0, 0]);
  await result('Director', t1, 'failed'); assert.deepEqual(await held(), [0, 0]); await denied(book('Trainee', e), /closed/);

  // losing the role ends control, managers can step in, discharge gives up places
  await d.db.query('delete from role_assignments where user_id = $1', [U.Director]); await denied(edit(U.Director), /permission/); assert.equal((await ev('HQMan', e)).runs, true);
  const e3 = await mk(U.boss, { p_director: P.OtherDir, p_requirements: '[]' }).catch((x) => x.message); assert.equal(typeof e3, 'number', String(e3));
  await book('Junior', e3); await as(U.boss, 'discharge', { p_id: P.Junior, p_date: null, p_reason: 'Left the group' });
  assert.equal((await one('select status from course_bookings where event_id = $1', [e3])).status, 'withdrawn');
  await as(U.boss, 'delete_person', { p_id: P.Junior, p_confirm: 'Junior', p_reason: 'Asked to be removed' }); assert.equal((await one("select count(*)::int n from audit_log l where l::text like '%Junior%'")).n, 0);
  await denied(d.as('authenticated', U.Trainee, (tx) => tx.query("update course_bookings set status = 'passed'")), /permission denied/);
  const out = await newUser('outsider'); assert.equal((await d.select(out, 'course_events')).length, 0); assert.deepEqual(await as(out, 'list_course_events', {}), []); await denied(as(out, 'book_course', { p_event: e3 }), /permission/);
});
test('course documents: only the director adds them, and restricted ones need a place', async () => {
  const c = await id('courses', 'Event basic'), soon = new Date(Date.now() + 864e5).toISOString();
  const e = await as(U.OtherDir, 'save_course_event', { p_id: null, p_course: c, p_starts_at: soon });
  const put = (u, path) => d.as('authenticated', u, (tx) => tx.query("insert into storage.objects (bucket_id, name) values ('course-files', $1)", [path]));
  const sees = async (u) => (await d.as('authenticated', u, (tx) => tx.query('select name from storage.objects'))).rows.length;
  const add = (u, path, a) => as(u, 'add_course_file', { p_event: e, p_path: path, p_title: 'Brief', p_audience: a });
  for (const u of [U.Trainee, U.Director, U.AlphaCO]) await denied(put(u, `${e}/a.pdf`), /row-level security/);
  for (const bad of ['a.pdf', `${e}/../1/a.pdf`, `${e + 1}/a.pdf`, 'x/a.pdf']) await denied(put(U.OtherDir, bad), /row-level security/);
  await denied(add(U.OtherDir, `${e}/a.pdf`, 'approved'), /did not finish/);
  await put(U.OtherDir, `${e}/a.pdf`); await put(U.OtherDir, `${e}/b.pdf`); await denied(add(U.Trainee, `${e}/a.pdf`, 'everyone'), /permission/);
  assert.equal(await sees(U.Trainee), 0); await add(U.OtherDir, `${e}/a.pdf`, 'approved'); await add(U.OtherDir, `${e}/b.pdf`, 'everyone');
  assert.equal(await sees(U.Trainee), 1); assert.equal((await d.select(U.Trainee, 'course_files')).length, 1); assert.equal(await sees(await newUser('nodocs')), 0);
  await as(U.Trainee, 'book_course', { p_event: e }); assert.equal(await sees(U.Trainee), 1);
  await as(U.OtherDir, 'decide_booking', { p_id: (await one('select id from course_bookings where event_id = $1', [e])).id, p_decision: 'approve' }); assert.equal(await sees(U.Trainee), 2);
  await d.as('authenticated', U.Trainee, (tx) => tx.query('delete from storage.objects')); assert.equal(await sees(U.OtherDir), 2);
  await denied(as(U.Trainee, 'remove_course_file', { p_id: 1 }), /permission/);
  const f = (await d.select(U.OtherDir, 'course_files', { order: 'id' }))[0]; assert.equal(await as(U.OtherDir, 'remove_course_file', { p_id: f.id }), f.path); assert.equal(await sees(U.Trainee), 1);
});
test('calendar events: who can post, booking types, pictures and dates', async () => {
  await as(U.boss, 'assign_role', { p_user: U.Director, p_role: await id('roles', 'Course Director') });
  const day = (n) => new Date(Date.now() + n * 864e5).toISOString(), post = (u, o = {}) => as(u, 'save_course_event', { p_id: null, p_title: 'Drill night', p_category: 'training', p_starts_at: day(3), p_booking: 'none', ...o });
  // the unit rule, and course directors cannot post ordinary events
  for (const u of [U.AlphaPte, U.Director]) await denied(post(u, { p_unit: A }), /permission/);
  await denied(post(U.AlphaAdmin), /units you manage/); await denied(post(U.AlphaAdmin, { p_unit: B }), /units you manage/); await denied(post(U.HQMan, { p_title: ' ' }), /name/); await denied(post(U.HQMan, { p_category: 'rubbish' }), /check constraint/);
  const e = await post(U.AlphaAdmin, { p_unit: A1 }), own = await pid(U.AlphaAdmin);
  assert.equal((await as(U.Trainee2, 'course_event', { p_id: e })).unit, 'Alpha One');
  await denied(as(U.AlphaAdmin, 'save_course_event', { p_id: e, p_title: 'Drill night', p_category: 'training', p_starts_at: day(3), p_unit: null }), /units you manage/);
  await denied(as(U.HQMan, 'save_course_event', { p_id: e, p_course: await id('courses', 'Event basic'), p_starts_at: day(3) }), /cannot be turned/); await denied(post(U.AlphaAdmin, { p_unit: A1, p_director: await pid(U.Director) }), /permission to run events/);
  // booking types
  const book = (u, x) => as(u, 'book_course', { p_event: x }); await denied(book(U.Trainee2, e), /do not need to book/);
  const auto = await post(U.AlphaAdmin, { p_unit: A, p_booking: 'automatic', p_places: 1, p_requirements: JSON.stringify([{ kind: 'rank', rank_id: R.Sergeant }]) });
  assert.equal(await book(U.Trainee2, auto), 'denied'); assert.equal(await book(U.HQMan, auto), 'approved'); await denied(book(U.Director, auto), /Every place/);
  await d.db.query("update course_events set starts_at = now() - interval '1 hour' where id = $1", [auto]);
  await denied(as(U.AlphaAdmin, 'set_course_result', { p_id: (await one("select id from course_bookings where event_id = $1 and status = 'approved'", [auto])).id, p_result: 'passed' }), /Only courses/);
  // dates: a long event shows on every day it touches
  const long = await post(U.HQMan, { p_title: 'Long exercise', p_starts_at: day(40), p_minutes: 2880 }), range = async (a, b, t = null) => (await as(U.Trainee2, 'list_course_events', { p_when: 'range', p_type: t, p_from: day(a), p_to: day(b) })).map((x) => x.id);
  assert.deepEqual(await range(41, 41.5), [long]); assert.deepEqual(await range(43, 45), []); assert.deepEqual(await range(41, 41.5, 'course'), []); assert.ok((await range(0, 10, 'event')).includes(e));
  assert.ok((await as(U.Trainee2, 'list_course_events', { p_when: 'past' })).some((x) => x.id === auto));
  // pictures
  const put = (u, path, bucket = 'event-images') => d.as('authenticated', u, (tx) => tx.query('insert into storage.objects (bucket_id, name) values ($1, $2)', [bucket, path])), img = (u, x, path) => as(u, 'set_event_image', { p_event: x, p_path: path });
  for (const u of [U.Trainee2, U.Director]) await denied(put(u, `${e}/x.jpg`), /row-level security/); await denied(put(U.AlphaAdmin, `${long}/x.jpg`), /row-level security/);
  await denied(img(U.AlphaAdmin, e, `${e}/x.jpg`), /did not finish/); await put(U.AlphaAdmin, `${e}/x.jpg`); await denied(img(U.Trainee2, e, `${e}/x.jpg`), /permission/);
  assert.equal(await img(U.AlphaAdmin, e, `${e}/x.jpg`), null); assert.equal(await img(U.HQMan, long, `${e}/x.jpg`), null);
  assert.equal(await img(U.AlphaAdmin, e, null), null, 'still used by the copy'); assert.equal(await img(U.HQMan, long, null), `${e}/x.jpg`);
  // losing the permission ends control
  assert.equal((await as(U.AlphaAdmin, 'course_event', { p_id: e })).runs, true); assert.equal((await as(U.AlphaAdmin, 'course_event', { p_id: e })).director_id, own);
  await d.db.query("delete from role_permissions where permission = 'events.manage' and role_id = $1", [ROLE['Regimental Administrator']]); await denied(as(U.AlphaAdmin, 'cancel_course_event', { p_id: e, p_reason: 'no longer' }), /permission/);
});
test('battalion personalities: only headquarters and system administrators can change them', async () => {
  await join('Star', 'Sergeant', B); const star = await pid(U.Star), add = (u, o = {}) => as(u, 'save_personality', { p_person: star, ...o }), list = (u) => as(u, 'list_personalities', {});
  const put = (u, path) => d.as('authenticated', u, (tx) => tx.query("insert into storage.objects (bucket_id, name) values ('portraits', $1)", [path]));
  for (const u of [U.AlphaPte, U.AlphaAdmin, U.AlphaCO, U.Trainee2]) { await denied(add(u), /permission/); await denied(put(u, 'a.jpg'), /row-level security/); }
  await add(U.HQMan, { p_appointment: 'Mascot Handler' }); await add(U.boss, { p_person: null, p_rank: R.Sergeant, p_name: 'J Bloggs', p_appointment: 'Honorary Drummer' });
  await denied(add(U.HQMan, { p_person: null, p_name: 'No job' }), /Choose a person/); await denied(add(U.HQMan, { p_portrait: 'a.jpg' }), /did not finish/);
  let l = await list(U.Trainee2); assert.deepEqual(l.map((x) => [x.rank, x.name, x.appointment]), [['Sgt', 'Star', 'Mascot Handler'], ['Sgt', 'J Bloggs', 'Honorary Drummer']]);
  const [a, b] = l.map((x) => x.id);
  await denied(d.select(U.Trainee2, 'personalities'), /permission denied|Unknown/); assert.deepEqual(await list(await newUser('stranger')), []);
  // portraits, order, and following promotions
  await put(U.HQMan, 'a.jpg'); await put(U.HQMan, 'b.jpg'); assert.equal(await add(U.HQMan, { p_id: a, p_portrait: 'a.jpg' }), null); assert.equal(await add(U.HQMan, { p_id: a, p_portrait: 'b.jpg' }), 'a.jpg');
  await denied(as(U.AlphaAdmin, 'move_personality', { p_id: b, p_earlier: true }), /permission/); await as(U.HQMan, 'move_personality', { p_id: b, p_earlier: true }); await as(U.HQMan, 'move_personality', { p_id: b, p_earlier: true });
  assert.deepEqual((await list(U.Trainee2)).map((x) => x.id), [b, a]);
  await d.db.query('update personnel set rank_id = $1 where id = $2', [R['Staff Sergeant'], star]); assert.equal((await list(U.Trainee2))[1].rank, 'SSgt');
  // leaving
  await as(U.boss, 'discharge', { p_id: star, p_date: null, p_reason: 'Left the group' }); assert.equal((await list(U.Trainee2)).length, 1); assert.equal((await list(U.HQMan)).length, 2); await denied(add(U.HQMan), /not currently serving/);
  await as(U.boss, 'delete_person', { p_id: star, p_confirm: 'Star', p_reason: 'Asked to be removed' }); assert.equal((await list(U.HQMan)).length, 1);
  // posts on the chart hold one person each
  await denied(as(U.AlphaAdmin, 'save_personality', { p_name: 'X', p_slot: 'rsm' }), /permission/); await denied(as(U.HQMan, 'save_personality', { p_name: 'X', p_slot: 'king' }), /check constraint/);
  await as(U.HQMan, 'save_personality', { p_name: 'A Post', p_slot: 'rsm' }); await denied(as(U.HQMan, 'save_personality', { p_name: 'B Post', p_slot: 'rsm' }), /already holds/);
  const post = (await list(U.Trainee2)).find((x) => x.slot === 'rsm'); assert.equal(post.appointment, null);
  await as(U.HQMan, 'save_personality', { p_id: post.id, p_name: 'A Post', p_slot: 'pow-csm' }); await as(U.HQMan, 'remove_personality', { p_id: post.id });
  await denied(as(U.AlphaAdmin, 'remove_personality', { p_id: b }), /permission/); await as(U.HQMan, 'remove_personality', { p_id: b }); assert.deepEqual(await list(U.boss), []);
});
test('leave, discipline and suspension', async () => {
  const OC = ROLE['Officer Commanding']; await join('AlphaOC', 'Captain', A1); await join('Rifle', 'Private', A1); await join('Away', 'Private', B); await as(U.boss, 'assign_role', { p_user: U.AlphaOC, p_role: OC, p_unit: A1 });
  const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10), rifle = await pid(U.Rifle), away = await pid(U.Away), oc = await pid(U.AlphaOC), mine = (u) => as(u, 'my_actions', {});
  // leave
  const ask = (u, a, b) => as(u, 'request_leave', { p_from: day(a), p_to: day(b), p_reason: 'Holiday' });
  await denied(ask(U.Rifle, -2, 3), /past/); await denied(ask(U.Rifle, 5, 3), /before the first/); await denied(ask(U.Rifle, 1, 500), /year/); await ask(U.Rifle, 2, 5); await denied(ask(U.Rifle, 5, 9), /already leave/);
  await ask(U.Away, 2, 5); await ask(U.AlphaOC, 0, 3);
  const l = (await mine(U.Rifle)).leave[0], decide = (u, i, ok, n) => as(u, 'decide_leave', { p_id: i, p_approve: ok, p_note: n });
  assert.deepEqual((await as(U.AlphaOC, 'list_leave', {})).map((x) => [x.name, x.can]), [['AlphaOC', false], ['Rifle', true]]);
  for (const u of [U.Rifle, U.Away]) await denied(decide(u, l.id, true), /permission/); await denied(decide(U.AlphaOC, (await mine(U.Away)).leave[0].id, true), /permission/);
  await denied(decide(U.AlphaOC, (await mine(U.AlphaOC)).leave[0].id, true), /own record/); await denied(decide(U.AlphaOC, l.id, false), /reason/); await decide(U.AlphaOC, l.id, true); await denied(decide(U.AlphaOC, l.id, false, 'changed'), /dealt with/);
  assert.equal((await mine(U.Rifle)).leave[0].decided, 'Capt AlphaOC'); await denied(as(U.Away, 'end_leave', { p_id: l.id }), /permission/); await as(U.Rifle, 'end_leave', { p_id: l.id }); assert.equal((await mine(U.Rifle)).leave[0].status, 'withdrawn');
  await as(U.AlphaOC, 'record_leave', { p_id: rifle, p_from: day(-1), p_to: day(4) }); const cur = (await mine(U.Rifle)).leave[0]; await as(U.AlphaOC, 'end_leave', { p_id: cur.id }); assert.deepEqual([(await mine(U.Rifle)).leave[0].status, (await mine(U.Rifle)).leave[0].ends_on], ['approved', day(0)]);
  await denied(d.select(U.boss, 'leave_requests'), /permission denied|Unknown/);
  // discipline
  const add = (u, i, k, o = {}) => as(u, 'add_conduct', { p_id: i, p_kind: k, p_reason: 'Late on parade', ...o });
  for (const u of [U.Rifle, U.AlphaAdmin]) await denied(add(u, rifle, 'fine'), /permission/); await denied(add(U.AlphaOC, away, 'fine'), /permission/); await denied(add(U.AlphaOC, oc, 'fine'), /own record/); await denied(add(U.AlphaOC, await pid(U.AlphaMaj), 'fine'), /permission/);
  await denied(add(U.AlphaOC, rifle, 'flogging'), /check constraint/); await add(U.AlphaOC, rifle, 'fine', { p_penalty: 'Two extra duties' }); await add(U.AlphaOC, rifle, 'suspension', { p_to: day(7) }); await denied(add(U.AlphaOC, rifle, 'suspension'), /already have/);
  // formal warnings: the company can give the first two, command gives the rest
  await denied(add(U.AlphaOC, rifle, 'warning'), /whose warning/); await denied(add(U.AlphaOC, rifle, 'warning', { p_level: 'king' }), /Only command/); for (const p_level of ['rsm', 'adjutant', 'co']) await denied(add(U.AlphaOC, rifle, 'warning', { p_level }), /Only command/);
  await add(U.AlphaOC, rifle, 'warning', { p_level: 'platoon' }); await add(U.AlphaCO, rifle, 'warning', { p_level: 'co' }); assert.deepEqual((await as(U.AlphaOC, 'list_conduct', { p_person: rifle, p_kind: 'warning' })).map((x) => x.level), ['co', 'platoon']);
  for (const w of await as(U.AlphaOC, 'list_conduct', { p_person: rifle, p_kind: 'warning' })) await as(U.AlphaCO, 'close_conduct', { p_id: w.id, p_reason: 'Given in error' });
  // fines: hidden until a second person supports and command approves
  const fine = async (u = U.AlphaOC) => (await as(u, 'list_conduct', { p_person: rifle, p_kind: 'fine' }))[0], settle = async (u, ok, n = '') => as(u, 'decide_fine', { p_id: (await fine()).id, p_yes: ok, p_note: n });
  assert.equal((await mine(U.Rifle)).conduct.some((x) => x.kind === 'fine'), false); assert.equal((await fine()).can_decide, false); for (const u of [U.Rifle, U.AlphaAdmin]) await denied(settle(u, true), /permission/);
  await denied(settle(U.AlphaOC, true), /someone else/); await settle(U.AlphaCO, true); assert.equal((await fine()).supported, 'Lt Col AlphaCO'); await denied(settle(U.AlphaCO, true), /someone else/); await denied(settle(U.AlphaOC, true), /permission|someone else/); await settle(U.HQMan, true); await denied(settle(U.HQMan, true), /dealt with/);
  assert.deepEqual([(await fine()).state, (await fine()).approved], ['approved', 'Col HQMan']); await add(U.AlphaOC, rifle, 'fine'); await denied(settle(U.AlphaCO, false), /reason/); await settle(U.AlphaCO, false, 'Too harsh'); assert.equal((await fine()).state, 'denied');
  // suspensions carry an investigation
  const inv = async (u, o) => as(u, 'update_suspension', { p_id: (await as(U.AlphaOC, 'list_conduct', { p_person: rifle, p_kind: 'suspension' }))[0].id, p_investigation: 'Statements taken', ...o });
  await denied(inv(U.Rifle, {}), /permission/); await denied(inv(U.AlphaOC, { p_deadline: day(-3) }), /before it starts/); await inv(U.AlphaOC, { p_deadline: day(4), p_to: day(7) }); assert.deepEqual((({ investigation, deadline }) => [investigation, deadline])((await mine(U.Rifle)).conduct.find((x) => x.kind === 'suspension')), ['Statements taken', day(4)]);
  let me = await mine(U.Rifle); assert.equal(me.suspended, true); assert.deepEqual(me.conduct.filter((x) => !x.closed_on).map((x) => x.kind).sort(), ['fine', 'suspension']); assert.equal(me.conduct[0].issued_by, undefined);
  assert.deepEqual(await as(U.Away, 'list_conduct', {}), []); assert.deepEqual(await as(U.AlphaAdmin, 'list_conduct', { p_person: rifle }), []); assert.equal((await as(U.AlphaOC, 'list_conduct', { p_person: rifle })).length, 5);
  // a suspended person cannot book or apply, but can ask for a correction
  await denied(as(U.Rifle, 'submit_application', { p_type: 'promotion', p_statement: 'I would like to be promoted', p_target: R.Corporal }), /suspended from duty/); await as(U.Rifle, 'submit_application', { p_type: 'amendment', p_statement: 'My join date is wrong' });
  const ev = await as(U.HQMan, 'save_course_event', { p_id: null, p_title: 'Range day', p_category: 'training', p_booking: 'automatic', p_starts_at: new Date(Date.now() + 9e8).toISOString() }); await denied(as(U.Rifle, 'book_course', { p_event: ev }), /suspended from duty/);
  const s = me.conduct.find((x) => x.kind === 'suspension'); await denied(as(U.AlphaOC, 'close_conduct', { p_id: s.id, p_reason: '' }), /reason/); await denied(as(U.Rifle, 'close_conduct', { p_id: s.id, p_reason: 'please' }), /permission/); await as(U.AlphaOC, 'close_conduct', { p_id: s.id, p_reason: 'Appeal upheld' });
  assert.equal((await mine(U.Rifle)).suspended, false); await as(U.Rifle, 'book_course', { p_event: ev });
});
test('discharge requests go to the company, then command', async () => {
  const rifle = await pid(U.Rifle), away = await pid(U.Away), last = async (u) => (await as(u, 'my_actions', {})).discharge[0], ask = (u, p = null) => as(u, 'request_discharge', { p_reason: 'No time to play', p_person: p, ...(p ? { p_type: 'dishonourable', p_note: 'Recommend it' } : {}) }), decide = (u, i, ok, n = '', t = 'honourable') => as(u, 'decide_discharge', { p_id: i, p_yes: ok, p_note: n, p_type: t });
  await denied(as(U.Rifle, 'request_discharge', { p_reason: '' }), /reason/); await ask(U.Rifle); await denied(ask(U.Rifle), /already an open/); let q = await last(U.Rifle); assert.equal(q.status, 'oc');
  for (const u of [U.Rifle, U.Away, U.AlphaAdmin]) await denied(decide(u, q.id, true), /permission/); await denied(decide(U.AlphaOC, q.id, false), /reason/);
  await denied(decide(U.AlphaOC, q.id, true, '', null), /type of discharge/); await denied(decide(U.AlphaOC, q.id, true, '', 'nasty'), /check constraint/); await decide(U.AlphaOC, q.id, true, 'Good soldier'); assert.equal((await last(U.Rifle)).status, 'co'); await denied(decide(U.AlphaOC, q.id, true), /permission/);
  assert.equal((await as(U.AlphaCO, 'list_discharges', {}))[0].can, true); await decide(U.AlphaCO, q.id, false, 'Short of people'); assert.equal((await last(U.Rifle)).status, 'denied'); await denied(decide(U.AlphaCO, q.id, true), /dealt with/);
  await ask(U.Rifle); await as(U.Rifle, 'withdraw_discharge', { p_id: (await last(U.Rifle)).id });
  // one person cannot do both steps
  await ask(U.Rifle); q = await last(U.Rifle); await decide(U.AlphaCO, q.id, true); await denied(decide(U.AlphaCO, q.id, true), /someone else/); await denied(as(U.Away, 'withdraw_discharge', { p_id: q.id }), /no longer/); await as(U.Rifle, 'withdraw_discharge', { p_id: q.id });
  // on someone's behalf it goes straight to command
  await denied(ask(U.AlphaOC, away), /permission/); await denied(ask(U.Rifle, away), /permission/); await denied(as(U.AlphaOC, 'request_discharge', { p_reason: 'Inactive', p_person: rifle }), /type of discharge/); await ask(U.AlphaOC, rifle); q = await last(U.Rifle); assert.deepEqual([q.status, q.on_behalf], ['co', true]);
  await as(U.Rifle, 'request_leave', { p_from: new Date(Date.now() + 864e6).toISOString().slice(0, 10), p_to: new Date(Date.now() + 9e8).toISOString().slice(0, 10) });
  assert.equal(q.oc_note, 'Recommend it'); await decide(U.AlphaCO, q.id, true, '', null); assert.equal((await one("select summary from service_events where personnel_id = $1 and kind = 'discharge'", [rifle])).summary, 'Dishonourable discharge'); const p = await one('select status from personnel where id = $1', [rifle]); assert.equal(p.status, 'discharged'); assert.equal((await one('select status from discharge_requests where id = $1', [q.id])).status, 'approved');
  assert.equal((await one("select count(*)::int n from leave_requests where personnel_id = $1 and status = 'pending'", [rifle])).n, 0); assert.match((await one("select note from service_events where personnel_id = $1 and kind = 'discharge'", [rifle])).note, /Requested by their company/);
  await as(U.boss, 'delete_person', { p_id: rifle, p_confirm: 'Rifle', p_reason: 'Asked to be removed' }); const left = (await d.db.query("select entity, action, subject, new_data from audit_log l where l::text like '%Rifle%' and entity <> 'appointments'")).rows; assert.deepEqual(left, []);
});
test('vacancies: posting, applying and choosing', async () => {
  const post = (u, o = {}) => as(u, 'save_vacancy', { p_id: null, p_title: 'Section commander', p_unit: A1, ...o }), apply = (u, v) => as(u, 'apply_vacancy', { p_id: v, p_statement: 'I have led a section before' }), see = (u, v) => as(u, 'vacancy', { p_id: v });
  for (const u of [U.Away, U.AlphaOC]) await denied(post(u), /manage/); await denied(post(U.AlphaAdmin, { p_unit: B }), /manage/); await denied(post(U.AlphaAdmin, { p_closes_on: '2020-01-01' }), /past/);
  const appt = await id('appointments', 'Section Commander'), v = await post(U.AlphaAdmin, { p_appointment: appt }), high = await post(U.AlphaAdmin, { p_min_rank: R.Sergeant }); await denied(as(U.Away, 'save_vacancy', { p_id: v, p_title: 'Mine', p_unit: A1 }), /permission/);
  await denied(apply(U.Away, high), /Sergeant or above/); await apply(U.Away, v); await denied(apply(U.Away, v), /already applied/); await apply(U.AlphaPte, v).catch(() => {}); assert.equal((await see(U.Away, v)).applicants, null); assert.equal((await see(U.Away, v)).mine.status, 'pending');
  const a = (await see(U.AlphaAdmin, v)).applicants.find((x) => x.name === 'Away'), decide = (u, o) => as(u, 'decide_vacancy', { p_id: a.id, p_accept: true, ...o });
  await denied(decide(U.Away, {}), /permission/); await denied(decide(U.AlphaAdmin, { p_accept: false }), /reason/); await denied(decide(U.AlphaAdmin, { p_post: true }), /permission/); assert.equal((await see(U.Away, v)).mine.status, 'pending', 'nothing is half done');
  await decide(U.HQMan, { p_post: true, p_close: true }); const p = await one('select unit_id, appointment_id from personnel where id = $1', [await pid(U.Away)]); assert.deepEqual([p.unit_id, p.appointment_id], [A1, appt]);
  await denied(apply(U.AlphaOC, v), /closed/); assert.ok((await as(U.Away, 'list_vacancies', { p_open: false })).some((x) => x.id === v)); assert.deepEqual(await as(await newUser('passerby'), 'list_vacancies', {}), []);
});
test('checking who has left the Roblox group', async () => {
  const check = (u, key) => rob(u, { action: 'check_group' }, key), list = async (u) => (await as(u, 'list_absences', {}))?.people.map((x) => x.name);
  await denied(check(U.boss), /group ID in Settings/); await save('settings', { roblox_group_id: 123 }, 1); await denied(check(U.Away), /permission/); await denied(check(U.boss, ''), /API key/); await denied(check(U.boss), /probably wrong/); assert.deepEqual(await list(U.boss), []);
  for (const x of (await d.db.query("select roblox_id from personnel where status <> 'discharged'")).rows) inGroup.add(Number(x.roblox_id)); inGroup.delete(idOf('Away')); const r = await check(U.AlphaCO); assert.equal(r.absent, 1);
  assert.deepEqual(await list(U.AlphaCO), ['Away']); assert.equal(await list(U.Away), undefined); groupStatus = 500; await denied(check(U.boss), /few minutes/); groupStatus = 403; await denied(check(U.boss), /in the group/); groupStatus = 200; assert.deepEqual(await list(U.boss), ['Away']);
  await denied(d.rpc('authenticated', U.boss, 'svc_save_group_check', { p_checked: [], p_absent: [] }), /permission denied/); await denied(d.rpc('authenticated', U.Away, 'svc_group_targets', { p_user: U.boss }), /permission denied/);
  assert.equal((await as(U.boss, 'action_summary', {})).absent, 1); inGroup.add(idOf('Away')); await check(U.boss); assert.deepEqual(await list(U.boss), []);
});
test('discord bot: connecting, posting, editing and buttons', async () => {
  await d.db.query('update discord_config set dms = false where id = 1'); // private messages have their own test
  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']), hex = (b) => Buffer.from(b).toString('hex'), pub = hex(await crypto.subtle.exportKey('raw', pair.publicKey));
  // refusals from the database arrive as ordinary messages, as they do in index.ts
  const svc = (n, a) => d.rpc('service_role', null, n, a).catch((e) => { throw ['P0001', '42501'].includes(e.code) ? new UserError(e.message) : e; });
  const posts = [], calls = []; let status = 200, guilds = [{ id: '55555', name: 'Test Server' }];
  const discord = async (url, { method, body, headers }) => {
    const j = (x, s = 200) => new Response(JSON.stringify(x), { status: s }), path = url.split('/api/v10')[1]; calls.push(method + ' ' + path); assert.equal(headers.Authorization, 'Bot secret');
    if (url.includes('/memberships')) return fakeRoblox(url, {}); if (path === '/applications/@me') return j({ verify_key: pub }); if (path === '/users/@me/guilds') return j(guilds); if (path.endsWith('/channels')) return j([{ id: '77777', name: 'general', type: 0, position: 1 }, { id: '88888', name: 'voice', type: 2, position: 2 }]);
    if (status !== 200) return j({ retry_after: 9, message: 'no' }, status); const m = JSON.parse(body), id = path.split('/')[4];
    if (method === 'PATCH') { Object.assign(posts.find((p) => p.id === id), m); return j({ id }); } posts.push({ id: String(900 + posts.length), ...m }); return j({ id: posts.at(-1).id }); };
  const adm = (u, body, token = 'secret') => manage(body, u, svc, discord, token, 'https://x.supabase.co/functions/v1/roblox/discord'), setup = () => as(U.boss, 'discord_setup', {}), queue = async () => (await one('select count(*)::int n from discord_outbox')).n;
  const go = () => tick(svc, discord, 'secret', 'good'), again = () => d.db.query("update discord_outbox set not_before = now()"), last = () => posts.at(-1);
  await d.db.query('update settings set roblox_group_id = null');
  // nothing is queued until it is connected and a channel is chosen
  await join('Gunner', 'Private', A1); await join('BigDave_x', 'Captain', A1); const g = await pid(U.Gunner); assert.equal(await queue(), 0);
  await denied(adm(U.HQMan, { action: 'discord_connect', site: 'https://a.test/' }), /permission/); await denied(as(U.HQMan, 'discord_setup', {}), /permission/); await denied(adm(U.boss, { action: 'discord_channels' }), /Connect the bot/); await denied(adm(U.boss, { action: 'discord_connect', site: 'https://a.test/' }, ''), /DISCORD_BOT_TOKEN/);
  guilds = []; await denied(adm(U.boss, { action: 'discord_connect', site: 'https://a.test/' }), /not in a Discord server/); guilds = [{ id: '55555', name: 'Test Server' }, { id: '2', name: 'Other' }]; assert.equal((await adm(U.boss, { action: 'discord_connect', site: 'https://a.test/' })).choose.length, 2);
  await adm(U.boss, { action: 'discord_connect', site: 'https://a.test/', guild: '55555' }); assert.ok(calls.includes('PATCH /applications/@me')); assert.deepEqual((await adm(U.boss, { action: 'discord_channels' })).map((c) => c.name), ['general']);
  await as(U.boss, 'change_rank', { p_id: g, p_rank: R.Corporal }); assert.equal(await queue(), 0);
  const pick = (u, kind, template) => setup().then((s) => as(u, 'save_discord_channel', { p_kind: kind, p_channel: '77777', p_name: 'general', p_template: template ?? s.channels.find((c) => c.kind === kind).template }));
  await denied(pick(U.HQMan, 'movement'), /permission/); await denied(pick(U.boss, 'movement', 'Hi {password}'), /cannot be used/); for (const c of (await setup()).channels) await pick(U.boss, c.kind);
  // movements: a transfer with a new appointment is one message; values never become formatting
  await as(U.boss, 'change_rank', { p_id: g, p_rank: R.Private, p_note: '@everyone *look*\nsecond line' }); await go(); assert.match(last().content, /Receiver: Pte Gunner\n> Submitter: Boss\n> Current Sub Unit: Alpha One\n> New Sub Unit: No change\n> Current Service Rank: Corporal\n> New Service Rank: Private\n> Reason: @everyone \\\*look\\\*\n> second line/); assert.deepEqual(last().allowed_mentions, { parse: [] });
  let n = posts.length; const ap = await id('appointments', 'Section Commander'); await as(U.boss, 'change_posting', { p_id: g, p_unit: B, p_appointment: ap }); await go(); assert.equal(posts.length, n + 1); assert.match(last().content, /Current Sub Unit: Alpha One\n> New Sub Unit: Bravo Regiment\n> Current Service Rank: Private\n> New Service Rank: No change/); await as(U.boss, 'change_posting', { p_id: g, p_unit: A1, p_appointment: ap }); await go();
  const course = await id('courses', 'Event basic'); await as(U.boss, 'award_training', { p_id: g, p_course: course }); await go(); assert.match(last().content, /Awardee: Pte Gunner\n> Awarder: Boss\n> Qualification\/Course: Event basic\n> Date Awarded: .*$/); await as(U.boss, 'award_training', { p_id: g, p_course: await id('courses', 'Event advanced') }); await go(); assert.match(last().content, /\n> Expiry Date: \d+ \w+ \d{4}$/); n = posts.length; await as(U.boss, 'remove_training', { p_record: (await one('select id from training_records where personnel_id = $1 limit 1', [g])).id, p_reason: 'Mistake' }); await go(); assert.equal(posts.length, n);
  // leave only once approved, then the same message is edited
  const soon = new Date(Date.now() + 3e8).toISOString().slice(0, 10); await as(U.Gunner, 'request_leave', { p_from: soon, p_to: soon, p_reason: 'Trip' }); await go(); assert.equal(posts.length, n); const lv = (await as(U.Gunner, 'my_actions', {})).leave[0].id;
  await as(U.boss, 'decide_leave', { p_id: lv, p_approve: true }); await go(); assert.equal(posts.length, n + 1); await as(U.Gunner, 'end_leave', { p_id: lv }); await go(); assert.equal(posts.length, n + 1); assert.match(last().content, /RNR Notice[\s\S]*\*\*Cancelled\*\*$/);
  // fines wait for approval; suspensions and warnings are straight away
  const add = (k, o = {}) => as(U.HQMan, 'add_conduct', { p_id: g, p_kind: k, p_reason: 'Reasons', ...o }); n = posts.length; await add('fine'); await go(); assert.equal(posts.length, n); const f = (await as(U.boss, 'list_conduct', { p_person: g }))[0].id; await as(U.boss, 'decide_fine', { p_id: f, p_yes: true }); await as(U.boss, 'decide_fine', { p_id: f, p_yes: true }); await go(); assert.match(last().content, /\*\*Fine\*\*[\s\S]*Approved By: Boss/);
  await add('warning', { p_level: 'rsm' }); await go(); assert.match(last().content, /\*\*RSM's Warning\*\*/); await add('awol'); await go(); assert.match(last().content, /AWOL/); await add('suspension', { p_investigation: 'Open' }); await go(); assert.match(last().content, /Investigations Status: Open\n> Deadline: None/); n = posts.length;
  await as(U.HQMan, 'close_conduct', { p_id: (await as(U.boss, 'list_conduct', { p_person: g, p_kind: 'suspension' }))[0].id, p_reason: 'Cleared' }); await go(); assert.equal(posts.length, n); assert.match(last().content, /\*\*Lifted .*: Cleared\*\*$/);
  const v = await as(U.HQMan, 'save_vacancy', { p_id: null, p_title: 'Driver', p_unit: A1 }); await go(); assert.match(last().content, new RegExp(`https://a.test/#/vacancies/${v}`)); await as(U.HQMan, 'save_vacancy', { p_id: v, p_title: 'Driver', p_unit: A1, p_open: false }); await go(); assert.match(last().content, /\*\*Closed\*\*$/);
  // buttons
  const press = async (who, type, custom_id, fields = {}, key = pair.privateKey) => { const body = JSON.stringify({ type, member: { user: { id: who } }, data: { custom_id, components: Object.entries(fields).map(([k, x]) => ({ type: 18, component: k === 'type' ? { custom_id: k, values: [x] } : { custom_id: k, value: x } })) } }), t = '1700000000'; return interact(body, hex(await crypto.subtle.sign('Ed25519', key, new TextEncoder().encode(t + body))), t, svc); };
  for (const [u, dc] of [[U.Gunner, '1'], [U.BigDave_x, '2'], [U.HQMan, '3']]) await d.db.query("insert into auth.identities values ($1, 'discord', $2)", [u, dc]);
  await as(U.boss, 'assign_role', { p_user: U.BigDave_x, p_role: ROLE['Officer Commanding'], p_unit: A1 }); await as(U.Gunner, 'request_discharge', { p_reason: 'Moving on' }); await go(); const m = last(), rid = (await one("select id from discharge_requests where personnel_id = $1", [g])).id;
  assert.match(m.content, /Waiting for the OC/); assert.deepEqual(m.components[0].components.map((b) => b.label), ['Support', 'Deny']); const [yes, no] = m.components[0].components.map((b) => b.custom_id);
  const fake = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']); assert.equal(await press('2', 3, yes, {}, fake.privateKey), null); assert.equal(await interact('{"type":1}', 'zz', '1', svc), null);
  assert.match((await press('1', 3, yes)).data.content, /permission/); assert.match((await press('99', 3, yes)).data.content, /not linked/); assert.match((await press('2', 3, `dr:${rid}:co:y`)).data.content, /dealt with/); assert.match((await press('1', 5, yes, { note: 'me', type: 'other' })).data.content, /permission/);
  const form = await press('2', 3, yes); assert.equal(form.type, 9); assert.equal(form.data.components.length, 2); assert.equal((await press('2', 3, no)).data.components.length, 1); assert.match((await press('2', 5, no, { note: '' })).data.content, /reason/);
  const ans = await press('2', 5, yes, { note: 'Good lad', type: 'honourable' }); assert.equal(ans.type, 7); assert.match(ans.data.content, /Supported By: Capt BigDave\\_x\n> Type: Honourable\n> Supporters Recommendation: Good lad\n\*\*Waiting for the CO\*\*/); assert.equal((await one('select oc_by from discharge_requests where id = $1', [rid])).oc_by, U.BigDave_x);
  await go(); assert.match(m.content, /Waiting for the CO/); assert.match((await press('2', 3, yes)).data.content, /dealt with/); const fin = m.components[0].components[0].custom_id; assert.match((await press('2', 3, fin)).data.content, /permission|someone else/); assert.equal((await press('3', 3, fin)).data.components[0].component.options[0].default, true);
  const done = await press('3', 5, fin, { type: 'other' }); assert.match(done.data.content, /Approved by Col HQMan/); assert.deepEqual(done.data.components, []); assert.equal((await one('select status from personnel where id = $1', [g])).status, 'discharged'); await go();
  // trouble: slow down without losing a try, give up after five real failures, then try again
  const t = await pid(U.Away), warn = () => as(U.HQMan, 'add_conduct', { p_id: t, p_kind: 'awol', p_reason: 'Missing' }); n = posts.length; status = 429; await warn(); await go(); assert.deepEqual(await one("select status, attempts from discord_outbox order by id desc limit 1"), { status: 'waiting', attempts: 0 });
  status = 403; for (let i = 0; i < 5; i++) { await again(); await go(); } let s = await setup(); assert.equal(s.failed.length, 1); assert.match(s.failed[0].error, /cannot post/); status = 200; await denied(as(U.HQMan, 'discord_failed', { p_retry: true }), /permission/); await as(U.boss, 'discord_failed', { p_retry: true }); await go(); assert.equal(posts.length, n + 1);
  // the daily group check posts desertions
  await d.db.query('update settings set roblox_group_id = 123'); await d.db.query('update group_check set checked_at = null, tried_at = null'); inGroup.clear(); for (const x of (await d.db.query("select roblox_id from personnel where status <> 'discharged'")).rows) inGroup.add(Number(x.roblox_id)); inGroup.delete(idOf('Away'));
  await tick(svc, (u, o) => (u.includes('/memberships') ? fakeRoblox(u, o) : discord(u, o)), 'secret', 'good'); assert.match(last().content, /\*\*Desertion\*\*\n> Name: Pte Away/); n = posts.length; await go(); assert.equal(posts.length, n);
  // locked down, and forgotten when someone is deleted
  for (const [f, a] of [['svc_discord_decide', { p_discord: '3', p_id: 1, p_stage: 'co', p_yes: true, p_note: '' }], ['svc_discord_claim', {}], ['svc_discord_config', {}]]) await denied(d.rpc('authenticated', U.boss, f, a), /permission denied/);
  await as(U.boss, 'delete_person', { p_id: g, p_confirm: 'Gunner', p_reason: 'Asked to be removed' }); assert.equal((await one("select count(*)::int n from discord_outbox o where o::text like '%Gunner%'")).n, 0);
  await as(U.boss, 'discord_disconnect', {}); n = await queue(); await warn(); assert.equal(await queue(), n); assert.ok(write('{reason}'.repeat(8), { reason: 'x'.repeat(900), footer: 'y'.repeat(900) }).length <= 1990);
});
test('discord private messages: right person, right link, never the reason, and easy to turn off', async () => {
  const svc = (n, a) => d.rpc('service_role', null, n, a), sent = []; let status = 200;
  const discord = async (url, { body }) => { const j = (x, s = 200) => new Response(JSON.stringify(x), { status: s }), b = JSON.parse(body); if (url.endsWith('/users/@me/channels')) return j({ id: 'dm' + b.recipient_id }); if (status !== 200) return j({ retry_after: 4 }, status); sent.push({ to: url.match(/dm(\d+)/)?.[1], text: b.content, mentions: b.allowed_mentions }); return j({ id: '1' }); };
  const go = async () => { sent.length = 0; await tick(svc, discord, 'secret', 'good'); return sent.map((m) => [m.to, m.text]); }, waiting = async () => (await one('select count(*)::int n from discord_dms')).n;
  await d.db.query("update discord_config set dms = true, connected_at = now(), guild_name = 'WG', site_url = 'https://a.test/' where id = 1"); await d.db.query('update discord_channels set channel_id = null'); await d.db.query('update settings set roblox_group_id = null');
  await join('Bugler', 'Private', A1); await join('Quiet', 'Private', A1); await join('Clerk', 'Sergeant', A); const b = await pid(U.Bugler), q = await pid(U.Quiet);
  await d.db.query("insert into auth.identities values ($1, 'discord', '71'), ($2, 'discord', '72')", [U.Bugler, U.Clerk]); await d.db.query('delete from discord_dms'); await as(U.boss, 'assign_role', { p_user: U.Clerk, p_role: ROLE.Headquarters });
  assert.match((await go())[0][1], /given the Headquarters role\.\n<https:\/\/a\.test\/#\/account>/);
  // several changes at once make one message, with each page linked once
  await as(U.boss, 'change_rank', { p_id: b, p_rank: R.Corporal, p_note: 'secret reason' }); await as(U.boss, 'add_conduct', { p_id: b, p_kind: 'awol', p_reason: 'private matter' }); await as(U.boss, 'change_rank', { p_id: q, p_rank: R.Corporal });
  let m = await go(); assert.equal(m.length, 1); assert.equal(m[0][0], '71'); assert.match(m[0][1], /^\*\*WG\*\*\n\nYour service record was updated: Private to Corporal\.\nYou have been given an AWOL notice\.\n<https:\/\/a\.test\/#\/record>\n-# You can turn/); assert.doesNotMatch(m[0][1], /secret|private matter/); assert.deepEqual(sent[0].mentions, { parse: [] }); assert.deepEqual(await go(), []); assert.equal(await waiting(), 0);
  // applications and comments, both ways, and never to the person who did it
  const app1 = await as(U.Bugler, 'submit_application', { p_type: 'amendment', p_statement: 'My join date is wrong' }); assert.deepEqual(await go(), []);
  await as(U.Clerk, 'comment_application', { p_id: app1, p_body: 'hush hush' }); m = await go(); assert.deepEqual(m.map((x) => x[0]), ['71']); assert.match(m[0][1], new RegExp(`Clerk left a message on your application\\.\\n<https://a.test/#/applications/${app1}>`)); assert.doesNotMatch(m[0][1], /hush/);
  await as(U.Bugler, 'comment_application', { p_id: app1, p_body: 'Here you go' }); m = await go(); assert.deepEqual(m.map((x) => x[0]), ['72']); assert.match(m[0][1], /Bugler replied/);
  await as(U.Clerk, 'decide_application', { p_id: app1, p_decision: 'request_info', p_note: 'What date?' }); m = await go(); assert.equal((m[0][1].match(/application/g) || []).length, 2); assert.match(m[0][1], /needs more information/); await as(U.Clerk, 'decide_application', { p_id: app1, p_decision: 'approve' }); assert.match((await go())[0][1], /record correction application was approved/);
  // a fine stays secret until approved; the issuer hears the outcome
  await as(U.Clerk, 'add_conduct', { p_id: b, p_kind: 'fine', p_reason: 'Scruffy' }); assert.deepEqual(await go(), []); const f = (await as(U.boss, 'list_conduct', { p_person: b, p_kind: 'fine' }))[0].id; await as(U.boss, 'decide_fine', { p_id: f, p_yes: true }); assert.deepEqual(await go(), []); await as(U.boss, 'decide_fine', { p_id: f, p_yes: true });
  m = Object.fromEntries(await go()); assert.match(m[71], /You have been given a fine/); assert.match(m[72], /fine you issued to Cpl Bugler was approved/);
  // leave, courses and vacancies
  const day = (n) => new Date(Date.now() + n * 864e5).toISOString(); await as(U.Bugler, 'request_leave', { p_from: day(9).slice(0, 10), p_to: day(10).slice(0, 10) }); await as(U.Clerk, 'decide_leave', { p_id: (await as(U.Bugler, 'my_actions', {})).leave[0].id, p_approve: false, p_note: 'Too busy' }); m = await go(); assert.match(m[0][1], /leave request was denied/); assert.doesNotMatch(m[0][1], /busy/);
  const ev = (o) => as(U.HQMan, 'save_course_event', { p_id: null, p_title: 'Band night', p_category: 'training', p_booking: 'automatic', p_starts_at: day(5), ...o }), e = await ev({}); await as(U.Bugler, 'book_course', { p_event: e }); assert.deepEqual(await go(), []); await ev({ p_id: e, p_starts_at: day(6) }); assert.match((await go())[0][1], /Band night has moved to a new date/); await as(U.HQMan, 'cancel_course_event', { p_id: e, p_reason: 'Rain' }); assert.match((await go())[0][1], /cancelled/);
  const v = await as(U.HQMan, 'save_vacancy', { p_id: null, p_title: 'Drummer', p_unit: A1 }); await as(U.Bugler, 'apply_vacancy', { p_id: v, p_statement: 'I can play the drums' }); await as(U.HQMan, 'decide_vacancy', { p_id: (await as(U.HQMan, 'vacancy', { p_id: v })).applicants[0].id, p_accept: true }); assert.match((await go())[0][1], new RegExp(`Drummer was accepted\\.\\n<https://a.test/#/vacancies/${v}>`));
  await as(U.boss, 'edit_personnel', { p_id: b, p_number: null, p_status: 'active', p_enlisted: '2020-01-01', p_note: '' }).catch(() => d.db.query("update personnel set enlisted_on = '2020-01-01' where id = $1", [b])); assert.match((await go())[0][1], /service details were changed/);
  // Discord trouble: slowed down is tried again, closed DMs are dropped quietly, five failures give up
  const nudge = () => as(U.boss, 'add_service_note', { p_id: b, p_summary: 'Commended', p_note: '', p_date: day(0).slice(0, 10) }); status = 429; await nudge(); await go(); assert.deepEqual(await one('select status, attempts from discord_dms'), { status: 'waiting', attempts: 0 });
  await d.db.query('update discord_dms set not_before = now()'); status = 403; await go(); assert.equal(await waiting(), 0); status = 500; await nudge(); for (let i = 0; i < 5; i++) { await d.db.query('update discord_dms set not_before = now()'); await go(); } assert.equal(await waiting(), 0); status = 200;
  // switches
  await nudge(); await as(U.Bugler, 'set_my_discord_dms', { p_on: false }); assert.equal(await waiting(), 0); await nudge(); assert.deepEqual(await go(), []); await as(U.Bugler, 'set_my_discord_dms', { p_on: true }); await denied(as(U.HQMan, 'set_all_discord_dms', { p_on: false }), /permission/); await as(U.boss, 'set_all_discord_dms', { p_on: false }); await nudge(); assert.equal(await waiting(), 0); await as(U.boss, 'set_all_discord_dms', { p_on: true });
  await denied(d.rpc('authenticated', U.boss, 'svc_discord_dm_claim', {}), /permission denied/); await nudge(); assert.equal(await waiting(), 1); await as(U.boss, 'discharge', { p_id: b, p_date: day(0).slice(0, 10), p_reason: 'Left' }); await as(U.boss, 'delete_person', { p_id: b, p_confirm: 'Bugler', p_reason: 'Asked to be removed' }); assert.equal(await waiting(), 0);
  assert.ok(letter({ server: 'W', site: 'https://a.test/', lines: Array.from({ length: 10 }, (_, i) => ({ body: 'x'.repeat(390), path: '/' + i })) }).content.length < 2000); await as(U.boss, 'discord_disconnect', {});
});
test('leaving the group: discharged for desertion a day later, with safeguards', async () => {
  const check = () => rob(U.boss, { action: 'check_group' }), later = () => d.db.query("update group_absences set noticed_at = now() - interval '25 hours'"), state = async (u) => (await one('select status from personnel where roblox_id = $1', [idOf(u)])).status, out = (...n) => n.forEach((x) => inGroup.delete(idOf(x))), back = (...n) => n.forEach((x) => inGroup.add(idOf(x)));
  const row = async (n) => (await as(U.boss, 'list_absences', {})).people.find((x) => x.name === n);
  for (const n of ['Flit', 'Stay', 'Asked', 'Ghost', 'Mass1', 'Mass2', 'Mass3', 'Mass4']) await join(n, 'Private', A1);
  await save('settings', { roblox_group_id: 555 }, 1); inGroup.clear(); for (const x of (await d.db.query("select roblox_id from personnel where status <> 'discharged'")).rows) inGroup.add(Number(x.roblox_id)); out('Ghost'); await check();
  assert.match((await row('Ghost')).block, /Never seen/); await as(U.Asked, 'request_discharge', { p_reason: 'I am moving on now' }); const sys = Number((await one('select roblox_id from accounts where user_id = $1', [U.boss])).roblox_id); inGroup.delete(sys);
  await d.db.query('update discord_config set connected_at = now(), dms = true where id = 1'); await d.db.query("update discord_channels set channel_id = '100000000000000009' where kind = 'desertion'"); await d.db.query("insert into auth.identities values ($1, 'discord', '81')", [U.Flit]); await d.db.query('delete from discord_dms'); await d.db.query('delete from discord_outbox');
  out('Flit', 'Stay', 'Asked'); let r = await check(); assert.equal(r.discharged, 0); assert.match((await one('select body from discord_dms')).body, /Rejoin within 24 hours/); await d.db.query('delete from discord_outbox'); assert.equal((await row('Flit')).block, null); r = await check(); assert.equal(r.discharged, 0, 'not on the same day'); assert.equal(await state('Flit'), 'active');
  await later(); back('Stay'); r = await check(); assert.equal(r.discharged, 1); assert.deepEqual(await Promise.all(['Flit', 'Stay', 'Asked', 'Ghost'].map(state)), ['discharged', 'active', 'active', 'active']);
  const e = await one("select summary, note from service_events where personnel_id = $1 and kind = 'discharge'", [await pid(U.Flit).catch(() => null) ?? (await one('select id from personnel where roblox_id = $1', [idOf('Flit')])).id]); assert.deepEqual(e, { summary: 'Dishonourable discharge', note: 'Desertion: left the Roblox group' }); assert.equal((await one('select status from accounts where user_id = $1', [U.Flit])).status, 'discharged'); const post = (await one('select fields from discord_outbox')).fields; assert.match(post.receiver, /Flit/); assert.equal(post.footer, 'Dishonourably discharged for desertion'); assert.equal((await one('select count(*)::int n from discord_dms')).n, 2); await d.db.query('update discord_config set connected_at = null where id = 1');
  assert.equal((await one("select status from accounts where user_id = $1", [U.boss])).status, 'approved'); inGroup.add(sys);
  // unusually many at once: nobody goes, staff are told
  const most = Math.max(3, Math.ceil((await one("select count(*)::int n from personnel where status <> 'discharged'")).n * 0.1)); assert.ok(most < 5); back('Asked'); await check(); out('Stay', 'Mass1', 'Mass2', 'Mass3', 'Mass4'); await check(); await later(); r = await check(); assert.equal(r.discharged, 0); assert.equal((await as(U.boss, 'list_absences', {})).held, 5); assert.equal(await state('Mass1'), 'active');
  // turned off: nothing happens; a new group starts afresh
  back('Mass2', 'Mass3', 'Mass4', 'Stay'); await save('settings', { auto_desertion: false }, 1); assert.equal((await check()).discharged, 0); assert.match((await row('Mass1')).block, /turned off/); await save('settings', { auto_desertion: true }, 1);
  await save('settings', { roblox_group_id: 556 }, 1); assert.deepEqual((await as(U.boss, 'list_absences', {})).people, []); await check(); await later(); assert.equal((await check()).discharged, 0); assert.match((await row('Mass1')).block, /Never seen/);
  // brought back: safe until they have rejoined the group; the same person leaving on a system account cannot be triggered by members
  back('Mass1'); await check(); await denied(d.rpc('authenticated', U.boss, 'svc_save_group_check', { p_checked: [], p_absent: [] }), /permission denied/); await save('settings', { roblox_group_id: null }, 1);
});
test('basic access: recruits only reach what they are allowed to', async () => {
  const rank = await save('ranks', { name: 'Recruit', abbreviation: 'Rct', grade: 90, category: 'Other Ranks', basic_access: true }); await join('Newbie', 'Private', A1); await join('Trained', 'Private', A1); const n = await pid(U.Newbie), other = U.Trained;
  const day = (k) => new Date(Date.now() + k * 864e5).toISOString(), e = await as(U.HQMan, 'save_course_event', { p_id: null, p_title: 'Range day', p_category: 'training', p_booking: 'automatic', p_starts_at: day(3) }), v = await as(U.boss, 'save_vacancy', { p_id: null, p_title: 'Storeman', p_unit: A1 }); await save('announcements', { title: 'Hello all', body: 'A notice', priority: 'routine' }); await save('links', { title: 'Site', url: 'https://a.test' });
  const see = async (u) => ({ basic: (await as(u, 'me', {})).basic, notices: (await d.select(u, 'announcements')).length > 0, links: (await d.select(u, 'links')).length > 0, events: (await d.select(u, 'course_events')).length > 0, directory: (await as(u, 'directory', {})).total > 0, vacancies: (await as(u, 'list_vacancies', {})).length > 0, vacancy: Boolean(await as(u, 'vacancy', { p_id: v })), list: (await as(u, 'list_course_events', {})).length > 0, event: Boolean(await as(u, 'course_event', { p_id: e })) });
  const all = (x, b) => assert.deepEqual(new Set(Object.values({ ...x, basic: !b })), new Set([!b])); all(await see(U.Newbie), false);
  await as(U.boss, 'change_rank', { p_id: n, p_rank: rank }); all(await see(U.Newbie), true); all(await see(other), false);
  for (const go of [() => as(U.Newbie, 'submit_application', { p_type: 'amendment', p_statement: 'My join date is wrong' }), () => as(U.Newbie, 'book_course', { p_event: e }), () => as(U.Newbie, 'apply_vacancy', { p_id: v, p_statement: 'I would like this one' })]) await denied(go(), /initial training|gone|exist|no longer/i);
  // what stays open
  assert.ok((await as(U.Newbie, 'list_course_events', { p_when: 'range', p_from: day(0), p_to: day(9) })).some((x) => x.id === e)); assert.ok((await as(U.Newbie, 'chain_of_command', {})).length); assert.ok(Array.isArray(await as(U.Newbie, 'list_personalities', {}))); assert.equal((await d.select(U.Newbie, 'personnel')).length, 1); const doc = await save('documents', { title: 'Officers only', category: 'policy', body: 'x', min_grade: 8 }); assert.ok(!(await d.select(U.Newbie, 'documents')).some((x) => x.id === doc)); await save('ranks', { name: 'Under', abbreviation: 'U', grade: 0, category: 'Other Ranks' }); await as(U.Newbie, 'request_leave', { p_from: day(20).slice(0, 10), p_to: day(21).slice(0, 10) }); await as(U.Newbie, 'progression', { p_id: n });
  await denied(as(U.Newbie, 'save_item', { p_table: 'ranks', p_id: rank, p_data: { basic_access: false } }), /permission/);
  // staff roles and promotion lift it
  await as(U.boss, 'assign_role', { p_user: U.Newbie, p_role: ROLE.Headquarters }); all(await see(U.Newbie), false); await as(U.boss, 'unassign_role', { p_id: (await one('select id from role_assignments where user_id = $1', [U.Newbie])).id }); all(await see(U.Newbie), true); await as(U.boss, 'change_rank', { p_id: n, p_rank: R.Private }); all(await see(U.Newbie), false); assert.equal((await one('select kind from service_events where personnel_id = $1 order by id desc limit 1', [n])).kind, 'promotion'); await as(U.Newbie, 'book_course', { p_event: e });
});
test('every update and delete says which rows it means, because Supabase refuses any that do not', async () => {
  const bad = [];
  for (const f of (await d.db.query("select p.proname as name, p.prosrc as src from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','app')")).rows)
    for (const s of f.src.replace(/--.*$/gm, '').split(';')) for (const m of s.matchAll(/(?<!for |do )\bupdate\s+[a-z_.]+(\s+[a-z])?\s+set\b|\bdelete\s+from\b/gi)) if (!/\bwhere\b/i.test(s.slice(m.index))) bad.push(`${f.name}: ${m[0]}`);
  assert.deepEqual(bad, []);
});
test('every change is logged, the log cannot be altered, and codes stay out of it', async () => {
  const l = await one("select * from audit_log where entity = 'personnel' and action = 'update' and actor_name = 'AlphaAdmin' limit 1");
  assert.ok(l.old_data.rank_id !== l.new_data.rank_id);
  await denied(d.db.query('delete from audit_log'), /cannot be changed/);
  assert.equal((await one("select count(*)::int c from audit_log where new_data ? 'verify_code'")).c, 0);
});
test('units cannot form a loop and items in use cannot be deleted', async () => {
  await denied(save('units', { parent_id: A1 }, A), /beneath itself/);
  await denied(as(U.boss, 'delete_item', { p_table: 'units', p_id: A }), /still in use/);
  await denied(save('personnel', { rank_id: 1 }, 1), /Unknown item/);
});
test('search stays quick with 5,000 personnel', async () => {
  await d.db.exec(`insert into personnel (service_number, roblox_id, roblox_username, rank_id, unit_id) select 'T'||g, 900000+g, 'Load_'||g, 1, ${A1} from generate_series(1,5000) g`);
  const t = performance.now(); const r = await as(U.AlphaAdmin, 'search_personnel', { p_q: 'load_49' }); const ms = performance.now() - t;
  assert.equal(r.total, 111); assert.ok(ms < 1500, `${ms}ms`); console.log(`   search over 5,000 records: ${Math.round(ms)}ms`);
});
