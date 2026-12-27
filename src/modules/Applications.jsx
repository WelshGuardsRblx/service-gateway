import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { rpc, select } from '../lib/api.js';
import { Avatar, Empty, Facts, Form, Load, Page, Pager, Panel, Status, cap, date, opts, time, useApp, useAsk, useData } from '../lib/ui.jsx';

const target = (a) => a.target_rank || a.target_unit || a.target_course || (a.type === 'amendment' ? 'Record correction' : '');
export function MyApplications() {
  const { me, ref } = useApp(), ask = useAsk(), nav = useNavigate(), has = Boolean(me.account.personnel_id);
  const list = useData(() => select('applications_view', { eq: { user_id: me.account.user_id }, order: 'created_at', desc: true }));
  const rec = useData(() => (has ? select('personnel_view', { eq: { id: me.account.personnel_id } }).then((r) => r[0]) : Promise.resolve(null)));
  const apply = () => {
    const p = rec.data, grade = p?.grade || 0, is = (t) => (v) => v.type === t;
    ask({ title: 'New application', submit: 'Submit application', done: 'Application submitted.', fields: [
      { name: 'type', label: 'Type of application', type: 'select', required: true, options: (p ? ['promotion', 'transfer', 'course', 'amendment'] : ['enlistment']).map((t) => ({ value: t, label: t === 'amendment' ? 'Correct my record' : cap(t) })) },
      { name: 'rank', label: 'Rank applied for', type: 'select', number: true, required: true, when: is('promotion'), options: opts(ref.ranks.filter((r) => r.grade > grade)) },
      { name: 'unit', label: 'Unit', type: 'select', number: true, required: true, when: (v) => ['transfer', 'enlistment'].includes(v.type), options: opts(ref.units.filter((u) => u.id !== p?.unit_id)) },
      { name: 'course', label: 'Course', type: 'select', number: true, required: true, when: is('course'), options: opts(ref.courses.filter((c) => c.open_for_applications)) },
      { name: 'statement', label: 'Supporting statement', type: 'textarea', rows: 6, max: 4000, required: true, help: 'At least a sentence. For a correction, say what is wrong and what it should be.' },
    ], onSubmit: async (v) => { const id = await rpc('submit_application', { p_type: v.type, p_statement: v.statement, p_target: v.rank || v.unit || v.course }); nav('/applications/' + id); } });
  };
  return <Page title="My Applications" actions={<button className="btn primary" disabled={rec.data === undefined || rec.data?.status === 'discharged'} onClick={apply}>New application</button>}><Panel flush><Load from={list}>{(rows) => (rows.length ? <div className="table"><table><thead><tr><th>Application</th><th>For</th><th>Submitted</th><th>Status</th></tr></thead><tbody>{rows.map((a) => <tr key={a.id}><td><Link to={`/applications/${a.id}`}>{cap(a.type)} #{a.id}</Link></td><td>{target(a)}</td><td>{date(a.created_at)}</td><td><Status value={a.status} /></td></tr>)}</tbody></table></div> : <Empty>You have not applied for anything yet.</Empty>)}</Load></Panel></Page>;
}

export function ApplicationPage() {
  const { id } = useParams(), app = useApp(), ask = useAsk();
  const d = useData(async () => { const [a, c] = await Promise.all([select('applications_view', { eq: { id } }), select('application_comments', { eq: { application_id: id }, order: 'created_at' })]); if (!a[0]) return null; const p = a[0].personnel_id ? await select('personnel_view', { eq: { id: a[0].personnel_id } }) : []; return { a: a[0], c, p: p[0] }; }, [id]);
  return <Load from={d}>{(x) => {
    if (!x) return <Page title="Application not found"><p>It does not exist, or you cannot view it. <Link to="/applications">Back to my applications</Link></p></Page>;
    const { a, c, p } = x, mine = a.user_id === app.me.account.user_id, open = ['submitted', 'info_requested'].includes(a.status), review = !mine && app.can('applications.review');
    const decide = (p_decision, title, fields, submit, danger, done) => ask({ title, submit, danger, done, fields, onSubmit: async (v) => { await rpc('decide_application', { p_id: a.id, p_decision, ...v }); await app.reload(); d.reload(); } });
    const note = (label, required) => ({ name: 'p_note', label, type: 'textarea', required, blank: '', max: 2000 });
    return <Page title={`${cap(a.type)} application #${a.id}`} intro={<Link to={mine ? '/applications' : '/admin/applications'}>Back to applications</Link>} actions={open && <>
      {mine && <button className="btn danger" onClick={() => ask({ title: 'Withdraw this application?', submit: 'Withdraw', danger: true, done: 'Application withdrawn.', onSubmit: async () => { await rpc('withdraw_application', { p_id: a.id }); d.reload(); } })}>Withdraw</button>}
      {review && <><button className="btn" onClick={() => decide('request_info', 'Request information', [note('What do you need to know?', true)], 'Send request', false, 'Request sent.')}>Request information</button><button className="btn danger" onClick={() => decide('reject', 'Reject application', [note('Reason', true)], 'Reject', true, 'Application rejected.')}>Reject</button><button className="btn primary" onClick={() => decide('approve', 'Approve application', [...(a.type === 'enlistment' ? [{ name: 'p_rank', label: 'Starting rank', type: 'select', number: true, required: true, options: opts(app.ref.ranks), default: app.ref.ranks[0]?.id }] : []), note('Note to applicant')], 'Approve', false, 'Application approved.')}>Approve</button></>}</>}>
      <Panel title="Details"><Facts items={[['Status', <Status key="s" value={a.status} />], ['For', target(a)], ['Submitted', time(a.created_at)], p && ['Applicant', app.can('personnel.view') && !mine ? <Link key="p" to={`/admin/personnel/${p.id}`}>{p.rank_name} {p.roblox_username}</Link> : `${p.rank_name} ${p.roblox_username}`], p && ['Current unit', p.unit_name], a.decided_by_name && ['Decided by', `${a.decided_by_name}, ${date(a.decided_at)}`], a.decision_note && ['Decision note', a.decision_note]]} /><h3>Statement</h3><p className="prewrap">{a.statement}</p>
        {open && review && <p className="muted">{{ promotion: 'Approving changes their rank straight away.', transfer: 'Approving posts them to the new unit straight away.', enlistment: 'Approving creates their personnel record.', course: 'Approving confirms their place. Record the award on their file when they finish.', amendment: 'Make the correction on their record, then approve.' }[a.type]}</p>}</Panel>
      <Panel title="Messages">{c.length ? <ul className="chat">{c.map((m) => <li key={m.id}><strong>{m.author_name}</strong> <span className="muted">{time(m.created_at)}</span><p className="prewrap">{m.body}</p></li>)}</ul> : <Empty>No messages.</Empty>}{open && (mine || review) && <Form key={c.length} submit="Send message" fields={[{ name: 'b', label: 'Message', type: 'textarea', rows: 3, required: true, max: 2000 }]} onSubmit={async ({ b }) => { await rpc('comment_application', { p_id: a.id, p_body: b }); d.reload(); }} />}</Panel>
    </Page>;
  }}</Load>;
}

export function ReviewApplications() {
  const [status, setStatus] = useState('open'), [type, setType] = useState(''), [page, setPage] = useState(0);
  const d = useData(() => rpc('list_applications', { p_status: status || null, p_type: type || null, p_limit: 25, p_offset: page * 25 }), [status, type, page]);
  const pick = (f) => (e) => { f(e.target.value); setPage(0); };
  return <Page title="Applications"><div className="filters"><select aria-label="Status" value={status} onChange={pick(setStatus)}><option value="open">Open</option><option value="approved">Approved</option><option value="rejected">Rejected</option><option value="withdrawn">Withdrawn</option><option value="">All</option></select><select aria-label="Type" value={type} onChange={pick(setType)}><option value="">All types</option>{['enlistment', 'promotion', 'transfer', 'course', 'amendment'].map((t) => <option key={t} value={t}>{cap(t)}</option>)}</select></div>
    <Panel flush><Load from={d}>{(r) => (r.rows.length ? <><div className="table"><table><thead><tr><th>Applicant</th><th>Application</th><th>For</th><th>Unit</th><th>Submitted</th><th>Status</th></tr></thead><tbody>{r.rows.map((a) => <tr key={a.id}><td><span className="cell"><Avatar src={a.avatar_url} name={a.applicant} size={28} />{a.applicant}</span></td><td><Link to={`/applications/${a.id}`}>{cap(a.type)} #{a.id}</Link></td><td>{target(a)}</td><td>{a.current_unit || 'Not enlisted'}</td><td>{date(a.created_at)}</td><td><Status value={a.status} /></td></tr>)}</tbody></table></div><Pager total={r.total} size={25} page={page} onPage={setPage} /></> : <Empty>Nothing to show here.</Empty>)}</Load></Panel></Page>;
}
