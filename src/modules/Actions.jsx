// Leave, discharge requests, discipline, vacancies and the Roblox group check.
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { roblox, rpc } from '../lib/api.js';
import { RankImage } from '../lib/badges.jsx';
import { Avatar, Empty, Facts, Load, Page, Panel, date, opts, time, today, useApp, useAsk, useData } from '../lib/ui.jsx';

export const WARNINGS = { platoon: 'Platoon Commander’s warning', company: 'Company Commander’s warning', rsm: 'RSM’s warning', adjutant: 'Adjutant’s warning', co: 'CO’s warning' };
const KINDS = { fine: 'Fine or disciplinary', warning: 'Formal warning', awol: 'AWOL notice', suspension: 'Suspension from duty' };
const kindName = (c) => WARNINGS[c.level] || KINDS[c.kind];
const COMPANY = ['platoon', 'company'];
const TYPES = { honourable: 'Honourable', dishonourable: 'Dishonourable', other: 'Other' };
const typeField = { name: 'p_type', label: 'Type of discharge', type: 'select', required: true, options: Object.entries(TYPES).map(([value, label]) => ({ value, label })) };
const recommend = { name: 'p_note', label: 'Your recommendation', type: 'textarea', rows: 3, required: true, max: 1000, help: 'The CO reads this before deciding, and the person can see it.' };
const LABEL = { support: ['Needs support', 'warn'], approve: ['Needs approval', 'warn'], pending: ['Awaiting decision', 'warn'], oc: ['With the OC', 'warn'], co: ['With the CO', 'warn'], approved: ['Approved', 'good'], accepted: ['Accepted', 'good'], denied: ['Denied', 'bad'], rejected: ['Not selected', 'bad'], withdrawn: ['Withdrawn', ''],
  suspended: ['Suspended now', 'bad'], upcoming: ['Upcoming', 'warn'], finished: ['Finished', ''], lifted: ['Lifted', ''], leave: ['On leave now', 'good'] };
const Tag = ({ value }) => { const [n, t] = LABEL[value] || [value, '']; return <span className={`status ${t}`}>{n}</span>; };
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1;
const range = (l) => `${date(l.starts_on)} to ${date(l.ends_on)} (${days(l.starts_on, l.ends_on)} ${l.starts_on === l.ends_on ? 'day' : 'days'})`;
const leaveState = (l) => (l.status !== 'approved' ? l.status : l.ends_on < today() ? 'finished' : l.starts_on <= today() ? 'leave' : 'approved');
const why = (label = 'Reason', name = 'p_reason') => ({ name, label, type: 'textarea', rows: 3, required: true, max: 1000 });
const extra = { name: 'p_note', label: 'Note', type: 'textarea', rows: 2, blank: '', max: 1000, help: 'They will see this.' };
const leaveFields = [{ name: 'p_from', label: 'First day', type: 'date', future: true, required: true, default: today() }, { name: 'p_to', label: 'Last day', type: 'date', future: true, required: true }, { name: 'p_reason', label: 'Reason', type: 'textarea', rows: 3, blank: '', max: 1000 }];

/** Opens a form, sends it, then refreshes the list it came from. */
function useAct(reload) {
  const ask = useAsk();
  return (title, submit, fields, fn, args, done, more) => ask({ title, submit, fields, done, ...more, onSubmit: async (v) => { await rpc(fn, { ...args, ...v }); await reload(); } });
}
const Row = ({ p, children, side }) => { const app = useApp(); return <li className="badge-row">{p && <Avatar src={p.avatar_url} name={p.name} size={40} />}<div className="grow">{p && <><strong>{app.can('personnel.view') ? <Link to={`/admin/personnel/${p.personnel_id}`}>{p.name}</Link> : p.name}</strong><p className="muted cell"><RankImage id={p.rank_id} width={18} height={26} />{p.rank}, {p.unit}</p></>}{children}</div><div className="side">{side}</div></li>; };
const List = ({ rows, empty, children }) => (rows.length ? <ul>{rows.map(children)}</ul> : <Empty>{empty}</Empty>);
const Tabs = ({ value, onChange, items }) => <div className="tabs" role="group" aria-label="Show">{items.map(([k, n]) => <button key={k} aria-pressed={k === value} onClick={() => onChange(k)}>{n}</button>)}</div>;

// ───────────── Member ─────────────
export function MyActions() {
  const { me } = useApp(), d = useData(() => rpc('my_actions')), act = useAct(d.reload), has = Boolean(me.account.personnel_id);
  return <Page title="Leave and discharge">{!has ? <div className="alert">You need a personnel record first. <Link to="/applications">Apply to enlist</Link></div> : <Load from={d}>{(x) => { const open = x.discharge.find((q) => ['oc', 'co'].includes(q.status)); return <>
    <Panel title="Leave" flush actions={<button className="btn primary" onClick={() => act('Request leave', 'Send request', leaveFields, 'request_leave', {}, 'Leave requested.')}>Request leave</button>}><List rows={x.leave} empty="You have not requested any leave.">{(l) => { const st = leaveState(l); return <Row key={l.id} side={<><Tag value={st} />{['pending', 'approved', 'leave'].includes(st) && <button className="btn" onClick={() => act(st === 'leave' ? 'End your leave today?' : 'Withdraw this leave?', st === 'leave' ? 'End leave' : 'Withdraw', [], 'end_leave', { p_id: l.id }, 'Leave updated.')}>{st === 'leave' ? 'End early' : 'Withdraw'}</button>}</>}><strong>{range(l)}</strong>{l.reason && <p className="prewrap">{l.reason}</p>}{l.decided && <p className="muted">{[l.decided, l.note].filter(Boolean).join(': ')}</p>}</Row>; }}</List></Panel>
    <Panel title="Discharge" flush actions={!open && <button className="btn danger" onClick={() => act('Request a discharge', 'Send request', [why('Why do you want to leave?')], 'request_discharge', {}, 'Request sent.', { danger: true, text: 'Your OC looks at this first, then the CO decides. If it is approved, you are discharged and your access to this site closes.' })}>Request discharge</button>}><List rows={x.discharge} empty="You have not asked to be discharged.">{(q) => <Row key={q.id} side={<><Tag value={q.status} />{q.made_by_me && ['oc', 'co'].includes(q.status) && <button className="btn" onClick={() => act('Withdraw your request?', 'Withdraw', [], 'withdraw_discharge', { p_id: q.id }, 'Request withdrawn.')}>Withdraw</button>}</>}><strong>{date(q.created_at)}{q.on_behalf && ', requested by your company'}</strong><p className="prewrap">{q.reason}</p><Steps q={q} /></Row>}</List></Panel></>; }}</Load>}</Page>;
}
const Steps = ({ q }) => <>{q.type && <p>{TYPES[q.type]} discharge</p>}{q.oc && <p className="muted">{q.on_behalf ? 'Requested by' : q.status === 'denied' && !q.co ? 'Turned down by' : 'Supported by'} {[q.oc, q.oc_note].filter(Boolean).join(': ')}</p>}{q.co && <p className="muted">{q.status === 'approved' ? 'Approved by' : 'Denied by'} {[q.co, q.co_note].filter(Boolean).join(': ')}</p>}</>;

const investigation = [{ name: 'p_investigation', label: 'Investigation status', blank: '', maxLength: 200, help: 'For example: statements being taken.' }, { name: 'p_deadline', label: 'Investigation deadline', type: 'date', future: true }, { name: 'p_to', label: 'Last day of the suspension', type: 'date', future: true, help: 'Leave blank to suspend them until you lift it.' }];
const Conduct = ({ c, p, act }) => { const live = !c.closed_on && c.state !== 'denied' && (!c.ends_on || c.ends_on >= today()); return <Row p={p} side={<>{c.state && <Tag value={c.state} />}{act && c.can_decide && <><button className="btn" onClick={() => act('Deny this fine?', 'Deny', [why('Reason', 'p_note')], 'decide_fine', { p_id: c.id, p_yes: false }, 'Fine denied.', { danger: true })}>Deny</button><button className="btn primary" onClick={() => act(c.state === 'support' ? 'Support this fine?' : 'Approve this fine?', c.state === 'support' ? 'Support' : 'Approve', c.state === 'support' ? [] : [extra], 'decide_fine', { p_id: c.id, p_yes: true }, c.state === 'support' ? 'Supported. Command now decides.' : 'Fine approved.')}>{c.state === 'support' ? 'Support' : 'Approve'}</button></>}
  {act && c.can && live && c.kind === 'suspension' && <button className="btn" onClick={() => act('Update the investigation', 'Save', investigation, 'update_suspension', { p_id: c.id }, 'Suspension updated.', { initial: { p_investigation: c.investigation, p_deadline: c.deadline, p_to: c.ends_on } })}>Update</button>}{act && c.can && live && <button className="btn" onClick={() => act(c.kind === 'suspension' ? 'Lift this suspension?' : `Withdraw this ${c.kind === 'awol' ? 'AWOL notice' : c.kind}?`, c.kind === 'suspension' ? 'Lift suspension' : 'Withdraw', [why()], 'close_conduct', { p_id: c.id }, 'Done.', { text: 'It stays on their record, marked with who did this and why.' })}>{c.kind === 'suspension' ? 'Lift' : 'Withdraw'}</button>}</>}>
  <p><strong className={c.state === 'withdrawn' ? 'struck' : ''}>{kindName(c)}</strong>, {date(c.starts_on)}{c.kind === 'suspension' && (c.ends_on ? ` to ${date(c.ends_on)}` : ' until lifted')}</p><p className="prewrap">{c.reason}</p>{c.penalty && <p>Punishment: {c.penalty}</p>}{c.investigation && <p>Investigation: {c.investigation}</p>}{c.deadline && <p>Deadline: {date(c.deadline)}</p>}{c.review_on && <p>To be reviewed {date(c.review_on)}</p>}<p className="muted">{c.issued && `Issued by ${c.issued}`}{c.supported && `, supported by ${c.supported}`}{c.approved && `, ${c.state === 'denied' ? 'denied' : 'approved'} by ${c.approved}`}{c.stage_note && `: ${c.stage_note}`}{c.closed_on && `. ${c.state === 'lifted' ? 'Lifted' : 'Withdrawn'} ${date(c.closed_on)}${c.closed ? ` by ${c.closed}` : ''}: ${c.closed_reason}`}</p></Row>; };

/** Shown on My Record, and only when there is something to show. */
export function MyConduct({ alert }) {
  const d = useData(() => rpc('my_actions')), x = d.data, now = x?.conduct.find((c) => c.state === 'suspended');
  if (alert) return now ? <div className="alert bad"><strong>You are suspended from duty{now.ends_on ? ` until ${date(now.ends_on)}` : ''}.</strong> You cannot book or apply for anything until it ends.</div> : null;
  return x?.conduct.length ? <Panel title="Discipline" flush><List rows={x.conduct}>{(c) => <Conduct key={c.id} c={c} />}</List></Panel> : null;
}

// ───────────── Staff ─────────────
function conductFields(app, pick) {
  const all = app.sys || app.can('personnel.discharge'), is = (...k) => (v) => k.includes(v.p_kind);
  return [...(pick ? [{ name: 'p_id', label: 'Person', type: 'person', required: true }] : []), { name: 'p_kind', label: 'What is it?', type: 'select', required: true, options: Object.entries(KINDS).map(([value, label]) => ({ value, label })) },
    { name: 'p_level', label: 'Whose warning is it?', type: 'select', required: true, when: is('warning'), options: Object.entries(WARNINGS).filter(([k]) => all || COMPANY.includes(k)).map(([value, label]) => ({ value, label })), help: all ? undefined : 'RSM, Adjutant and CO warnings have to be recorded by command.' },
    { ...why(), max: 2000, help: 'They will see this.' }, { name: 'p_penalty', label: 'Punishment', blank: '', maxLength: 300, when: is('fine'), help: 'For example extra duties.' },
    { name: 'p_from', label: 'Date', type: 'date', required: true, default: today(), when: is('fine', 'warning', 'awol') }, { name: 'from2', label: 'First day', type: 'date', future: true, required: true, default: today(), when: is('suspension') }, ...investigation.map((f) => ({ ...f, when: is('suspension') })), { name: 'p_review_on', label: 'Date of review', type: 'date', future: true, required: true, when: is('warning') },
    { name: 'fine', type: 'info', label: 'Someone else has to support this and command has to approve it before it counts. They cannot see it until then.', when: is('fine') }];
}
function useConductForm(reload) {
  const app = useApp(), ask = useAsk();
  return (id, name) => ask({ title: name ? `Discipline ${name}` : 'New disciplinary record', submit: 'Save record', danger: true, done: 'Recorded.', fields: conductFields(app, !id), onSubmit: async ({ from2, fine, ...v }) => { await rpc('add_conduct', { ...(id ? { p_id: id } : {}), ...v, p_from: v.p_from || from2 }); await reload(); } });
}

/** Buttons and panel for a personnel record. */
export function PersonActions({ p, own }) {
  const app = useApp(), can = (k) => app.can(k), d = useData(() => (can('discipline.manage') ? rpc('list_conduct', { p_person: p.id }) : Promise.resolve([])), [p.id]), act = useAct(d.reload), discipline = useConductForm(d.reload), gone = p.status === 'discharged';
  const show = !own && !gone && (can('discipline.manage') || can('leave.decide') || can('discharge.support'));
  if (!show && !d.data?.length) return null;
  return <Panel title="Discipline and leave" flush actions={show && <div className="actions">{can('leave.decide') && <button className="btn" onClick={() => act(`Record leave for ${p.roblox_username}`, 'Record leave', leaveFields, 'record_leave', { p_id: p.id }, 'Leave recorded.', { text: 'This is approved straight away.' })}>Record leave</button>}{can('discharge.support') && <button className="btn" onClick={() => act(`Request a discharge for ${p.roblox_username}`, 'Send to the CO', [typeField, why(), recommend], 'request_discharge', { p_person: p.id }, 'Sent to the CO.', { text: 'This goes straight to the CO to decide.' })}>Request discharge</button>}{can('discipline.manage') && <button className="btn danger" onClick={() => discipline(p.id, p.roblox_username)}>Discipline</button>}</div>}>
    {can('discipline.manage') && <Load from={d}>{(rows) => <List rows={rows} empty="No disciplinary records.">{(c) => <Conduct key={c.id} c={c} act={act} />}</List>}</Load>}</Panel>;
}

export function Discipline() {
  const [kind, setKind] = useState(''), d = useData(() => rpc('list_conduct', { p_kind: kind || null }), [kind]), act = useAct(d.reload), add = useConductForm(d.reload);
  return <Page title="Discipline" actions={<button className="btn primary" onClick={() => add()}>New record</button>}><Tabs value={kind} onChange={setKind} items={[['', 'All'], ['fine', 'Fines'], ['warning', 'Warnings'], ['awol', 'AWOL'], ['suspension', 'Suspensions']]} />
    <Panel flush><Load from={d}>{(rows) => <List rows={rows} empty="Nothing has been recorded.">{(c) => <Conduct key={c.id} c={c} p={c} act={act} />}</List>}</Load></Panel></Page>;
}

export function LeaveAdmin() {
  const [when, setWhen] = useState('open'), d = useData(() => rpc('list_leave', { p_when: when }), [when]), act = useAct(d.reload);
  return <Page title="Leave"><Tabs value={when} onChange={setWhen} items={[['open', 'Awaiting decision'], ['current', 'Current and upcoming'], ['all', 'All']]} /><Panel flush><Load from={d}>{(rows) => <List rows={rows} empty={when === 'open' ? 'No leave is waiting for a decision.' : 'No leave to show.'}>{(l) => { const st = leaveState(l); return <Row key={l.id} p={l} side={<>{st !== 'pending' && <Tag value={st} />}{l.can && (st === 'pending' ? <><button className="btn" onClick={() => act(`Deny leave for ${l.name}?`, 'Deny', [why('Reason', 'p_note')], 'decide_leave', { p_id: l.id, p_approve: false }, 'Leave denied.', { danger: true })}>Deny</button><button className="btn primary" onClick={() => act(`Approve leave for ${l.name}?`, 'Approve', [extra], 'decide_leave', { p_id: l.id, p_approve: true }, 'Leave approved.')}>Approve</button></>
    : ['approved', 'leave'].includes(st) && <button className="btn" onClick={() => act(st === 'leave' ? `End ${l.name}’s leave today?` : `Cancel ${l.name}’s leave?`, st === 'leave' ? 'End leave' : 'Cancel leave', [], 'end_leave', { p_id: l.id }, 'Leave updated.')}>{st === 'leave' ? 'End early' : 'Cancel'}</button>)}</>}><p><strong>{range(l)}</strong></p>{l.reason && <p className="prewrap">{l.reason}</p>}{l.decided && <p className="muted">{[l.decided, l.note].filter(Boolean).join(': ')}</p>}</Row>; }}</List>}</Load></Panel></Page>;
}

export function DischargeAdmin() {
  const app = useApp(), [open, setOpen] = useState('open'), d = useData(() => rpc('list_discharges', { p_open: open === 'open' }), [open]), act = useAct(d.reload);
  const start = () => act('Request a discharge for someone', 'Send to the CO', [{ name: 'p_person', label: 'Person', type: 'person', required: true }, typeField, why(), recommend], 'request_discharge', {}, 'Sent to the CO.', { text: 'This goes straight to the CO to decide.' });
  return <Page title="Discharge requests" intro="The OC supports or denies a request, then the CO makes the final decision." actions={app.can('discharge.support') && <button className="btn" onClick={start}>Request for someone</button>}><Tabs value={open} onChange={setOpen} items={[['open', 'Open'], ['all', 'All']]} /><Panel flush><Load from={d}>{(rows) => <List rows={rows} empty={open === 'open' ? 'No discharge requests are open.' : 'No discharge requests yet.'}>{(q) => { const last = q.status === 'co', args = { p_id: q.id };
    return <Row key={q.id} p={q} side={<><Tag value={q.status} />{q.can ? <><button className="btn" onClick={() => act(`Deny ${q.name}’s discharge?`, 'Deny', [why('Reason', 'p_note')], 'decide_discharge', { ...args, p_yes: false }, 'Request denied.', { danger: true })}>Deny</button><button className={`btn ${last ? 'danger' : 'primary'}`} onClick={() => act(last ? `Approve ${q.name}’s discharge?` : `Support ${q.name}’s discharge?`, last ? 'Approve and discharge' : 'Support', last ? [typeField, extra] : [typeField, recommend], 'decide_discharge', { ...args, p_yes: true }, last ? 'Discharged.' : 'Sent to the CO.', last ? { danger: true, initial: { p_type: q.type }, text: 'This discharges them now, moves their record to the archive and closes their access to the site.' } : {})}>{last ? 'Approve' : 'Support'}</button></>
      : q.made_by_me && ['oc', 'co'].includes(q.status) && <button className="btn" onClick={() => act('Withdraw this request?', 'Withdraw', [], 'withdraw_discharge', args, 'Request withdrawn.')}>Withdraw</button>}</>}><p className="prewrap">{q.reason}</p><p className="muted">Asked {time(q.created_at)}</p><Steps q={q} /></Row>; }}</List>}</Load></Panel></Page>;
}

export function Desertions() {
  const app = useApp(), d = useData(() => rpc('list_absences')), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const check = async (quiet) => { setBusy(true); setErr(''); try { const r = await roblox('check_group'); await d.reload(); if (!quiet) app.toast(`Checked ${r.checked} people. ${r.absent || 'Nobody'} not in the group.${r.discharged ? ` ${r.discharged} discharged for desertion.` : ''}`); } catch (e) { setErr(e.message); } finally { setBusy(false); } };
  // Checks by itself when the last one is getting old.
  const stale = d.data?.group_id && (!d.data.checked_at || Date.now() - new Date(d.data.checked_at) > 72e6);
  useEffect(() => { if (stale) check(true); }, [stale]); // eslint-disable-line react-hooks/exhaustive-deps
  return <Page title="Desertions" intro="People who are on this website but have left the Roblox group." actions={d.data?.group_id && <button className="btn" disabled={busy} onClick={() => check(false)}>{busy ? 'Checking…' : 'Check now'}</button>}>{err && <div className="alert bad" role="alert">{err}</div>}
    <Load from={d}>{(x) => (!x.group_id ? <div className="alert">{app.sys ? <>Add your Roblox group ID in <Link to="/admin/settings">Settings</Link> to use this.</> : 'A system administrator needs to add the Roblox group ID in Settings first.'}</div>
      : <>{x.held > 0 && <div className="alert bad" role="alert">{x.held} people were due to be discharged at once. That is unusual and could be a Roblox problem, so nobody was. Check the list, then discharge them from their records.</div>}<Panel flush><List rows={x.people} empty={x.checked_at ? 'Everyone on the website is in the group.' : 'Not checked yet.'}>{(p) => <Row key={p.personnel_id} p={p} side={<Link className="btn" to={`/admin/personnel/${p.personnel_id}`}>Open record</Link>}><p className="muted">First noticed {date(p.noticed_on)}. {p.block ? `${p.block}.` : `Discharged after ${time(p.due_at)} if still missing.`}</p></Row>}</List></Panel>{x.checked_at && <p className="muted">Last checked {time(x.checked_at)}. {x.auto ? 'People who leave the group are dishonourably discharged for desertion a day after it is noticed, unless they rejoin.' : 'Nobody is discharged automatically.'}</p>}</>)}</Load></Page>;
}

// ───────────── Vacancies ─────────────
function useVacancyForm() {
  const app = useApp(), ask = useAsk(), { ref } = app;
  return (v, after) => ask({ title: v ? 'Edit vacancy' : 'New vacancy', submit: v ? 'Save changes' : 'Post vacancy', done: v ? 'Changes saved.' : 'Vacancy posted.', initial: v ? { p_title: v.title, p_unit: v.unit_id, p_appointment: v.appointment_id, p_min_rank: v.min_rank_id, p_closes_on: v.closes_on, p_details: v.details, p_open: v.open } : {},
    fields: [{ name: 'p_title', label: 'Job', required: true, maxLength: 100 }, { name: 'p_unit', label: 'Unit', type: 'select', number: true, required: true, options: opts(ref.units) }, { name: 'p_appointment', label: 'Appointment', type: 'select', number: true, empty: 'None', options: opts(ref.appointments), help: 'Given to whoever you choose, if you move them in.' }, { name: 'p_min_rank', label: 'Lowest rank that can apply', type: 'select', number: true, empty: 'Any rank', options: opts(ref.ranks) }, { name: 'p_closes_on', label: 'Closing date', type: 'date', future: true }, { name: 'p_details', label: 'Details', type: 'textarea', rows: 5, blank: '', max: 5000 }, { name: 'p_open', label: 'Open for applications', type: 'checkbox', default: true }],
    onSubmit: async (x) => after(await rpc('save_vacancy', { p_id: v?.id ?? null, ...x })) });
}
export function Vacancies() {
  const app = useApp(), nav = useNavigate(), form = useVacancyForm(), [open, setOpen] = useState('open'), d = useData(() => rpc('list_vacancies', { p_open: open === 'open' }), [open]);
  return <Page title="Vacancies" actions={app.can('vacancies.manage') && <button className="btn primary" onClick={() => form(null, (id) => nav('/vacancies/' + id))}>New vacancy</button>}><Tabs value={open} onChange={setOpen} items={[['open', 'Open'], ['closed', 'Closed']]} /><Panel flush><Load from={d}>{(rows) => <List rows={rows} empty={open === 'open' ? 'There are no vacancies at the moment.' : 'No closed vacancies.'}>{(v) => <Row key={v.id} side={<>{v.waiting > 0 && <span className="status warn">{v.waiting} to decide</span>}{v.mine && <Tag value={v.mine.status} />}</>}><h3><Link to={`/vacancies/${v.id}`}>{v.title}</Link></h3><p>{v.unit}</p><p className="muted">{[v.min_rank && `${v.min_rank} or above`, v.closes_on && `Closes ${date(v.closes_on)}`].filter(Boolean).join('. ')}</p></Row>}</List>}</Load></Panel></Page>;
}
export function VacancyPage() {
  const { id } = useParams(), app = useApp(), d = useData(() => rpc('vacancy', { p_id: Number(id) }), [id]), act = useAct(d.reload), form = useVacancyForm();
  return <Load from={d}>{(v) => { if (!v) return <Page title="Vacancy not found"><p><Link to="/vacancies">Back to vacancies</Link></p></Page>;
    const m = v.mine, again = !m || m.status === 'withdrawn';
    return <Page title={v.title} intro={<Link to="/vacancies">Back to vacancies</Link>} actions={v.manages && <button className="btn" onClick={() => form(v, () => d.reload())}>Edit</button>}>
      <Panel><Facts items={[['Unit', v.unit], v.appointment && ['Appointment', v.appointment], ['Who can apply', v.min_rank ? `${v.min_rank} or above` : 'Any rank'], v.closes_on && ['Closing date', date(v.closes_on)], ['Status', v.taking ? 'Open' : 'Closed']]} />{v.details && <p className="prewrap">{v.details}</p>}</Panel>
      <Panel title="Your application">{m && <><p><Tag value={m.status} /></p><p className="prewrap">{m.statement}</p>{m.note && <p className="muted prewrap">{m.note}</p>}{m.status === 'pending' && <button className="btn note" onClick={() => act('Withdraw your application?', 'Withdraw', [], 'withdraw_vacancy_application', { p_id: v.id }, 'Application withdrawn.')}>Withdraw</button>}</>}
        {again && (!app.me.account.personnel_id ? <p>You need a personnel record before you can apply.</p> : v.taking ? <button className="btn primary" onClick={() => act(`Apply for ${v.title}`, 'Send application', [{ name: 'p_statement', label: 'Why should you get it?', type: 'textarea', rows: 6, required: true, max: 4000, help: 'At least a sentence.' }], 'apply_vacancy', { p_id: v.id }, 'Application sent.')}>Apply</button> : <p>This vacancy is closed.</p>)}</Panel>
      {v.manages && <Panel title="Applicants" flush><List rows={v.applicants} empty="Nobody has applied yet.">{(a) => <Row key={a.id} p={a} side={a.status !== 'pending' ? <Tag value={a.status} /> : a.can && <><button className="btn" onClick={() => act(`Turn down ${a.name}?`, 'Turn down', [why('Reason', 'p_note')], 'decide_vacancy', { p_id: a.id, p_accept: false }, 'Application turned down.', { danger: true })}>Turn down</button><button className="btn primary" onClick={() => act(`Give this to ${a.name}?`, 'Accept', [extra, { name: 'p_post', label: `Move them to ${v.unit}${v.appointment ? ` as ${v.appointment}` : ''} now`, type: 'checkbox', default: app.can('personnel.transfer'), when: () => app.can('personnel.transfer') }, { name: 'p_close', label: 'Close the vacancy', type: 'checkbox', default: true }], 'decide_vacancy', { p_id: a.id, p_accept: true }, 'Application accepted.')}>Accept</button></>}><p className="prewrap">{a.statement}</p><p className="muted">{time(a.created_at)}{a.decided && `. ${[a.decided, a.note].filter(Boolean).join(': ')}`}</p></Row>}</List></Panel>}</Page>; }}</Load>;
}
