import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Check, ChevronDown, FileText, X } from 'lucide-react';
import { files, rpc, select } from '../lib/api.js';
import { Badge, RankImage, useBadges } from '../lib/badges.jsx';
import { Avatar, Empty, Facts, Load, Page, Panel, Status, opts, time, useApp, useAsk, useData } from '../lib/ui.jsx';

const length = (m) => { const h = Math.floor(m / 60), r = m % 60; return [h && `${h} ${h === 1 ? 'hour' : 'hours'}`, r && `${r} minutes`].filter(Boolean).join(' '); };
const places = (e) => (e.places ? `${e.taken} of ${e.places} places taken` : `${e.taken} ${e.taken === 1 ? 'place' : 'places'} taken`);
const forInput = (d) => { const x = new Date(d); return new Date(x - x.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };

/** The form for a new event, an edit, or a repeat of an old one with everything but the date filled in. */
function useEventForm() {
  const { ref, me } = useApp(), ask = useAsk();
  return async (title, from, id, after) => {
    const directors = await rpc('course_directors'), mine = directors.some((d) => d.id === me.account.personnel_id) ? me.account.personnel_id : null;
    if (from?.director_id && !directors.some((d) => d.id === from.director_id)) directors.push({ id: from.director_id, name: from.director });
    ask({ title, wide: true, submit: id ? 'Save changes' : 'Create event', done: id ? 'Changes saved.' : 'Course event created.',
      initial: from ? { p_course: from.course_id, p_starts_at: id ? forInput(from.starts_at) : null, p_minutes: from.minutes, p_location: from.location, p_places: from.places, p_details: from.details, p_bookings_open: id ? from.bookings_open : true, p_director: from.director_id, p_requirements: from.requirements.map((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null))) } : { p_director: mine },
      fields: [{ name: 'p_course', label: 'Course', type: 'select', number: true, required: true, options: opts(ref.courses) }, { name: 'p_starts_at', label: 'Starts', type: 'datetime-local', required: true, help: 'In your own time zone. Everyone else sees it in theirs.' },
        { name: 'p_minutes', label: 'Length in minutes', type: 'number', min: 5, max: 20160 }, { name: 'p_location', label: 'Where', blank: '', maxLength: 200, help: 'For example the training server.' }, { name: 'p_places', label: 'Places', type: 'number', min: 1, max: 500, help: 'Leave blank for no limit.' },
        { name: 'p_director', label: 'Course director', type: 'select', number: true, required: true, options: opts(directors) }, { name: 'p_details', label: 'Details', type: 'textarea', rows: 5, blank: '', max: 5000 },
        { name: 'p_requirements', label: 'Pre-requisites', type: 'requirements', default: [], help: 'Anyone who does not meet all of these is denied automatically. Qualifications must be in date on the day of the course.' }, { name: 'p_bookings_open', label: 'Open for bookings', type: 'checkbox', default: true }],
      onSubmit: async (v) => after(await rpc('save_course_event', { p_id: id, ...v, p_starts_at: new Date(v.p_starts_at).toISOString() })) });
  };
}

export function Courses() {
  const app = useApp(), nav = useNavigate(), badges = useBadges(), form = useEventForm(), { ref, me } = app, [when, setWhen] = useState('upcoming');
  const d = useData(() => rpc('list_course_events', { p_when: when }), [when]);
  const empty = { upcoming: 'No courses are planned at the moment.', mine: 'You have not booked on to a course yet.', past: 'No courses have run yet.' };
  const create = () => form('New course event', null, null, (id) => nav('/courses/' + id)).catch((e) => app.toast(e.message));
  return <Page title="Courses" intro="Book on to a course. The course director approves each booking." actions={app.can('courses.direct') && <button className="btn primary" onClick={create}>New course event</button>}>
    {!me.account.personnel_id && <div className="alert">You need a personnel record before you can book. <Link to="/applications">Apply to enlist</Link></div>}
    <div className="tabs" role="group" aria-label="Show">{[['upcoming', 'Upcoming'], ['mine', 'My bookings'], ['past', 'Past']].map(([k, n]) => <button key={k} aria-pressed={k === when} onClick={() => setWhen(k)}>{n}</button>)}</div>
    <Panel flush><Load from={d}>{(rows) => (rows.length ? <ul>{rows.map((e) => { const c = ref.courses.find((x) => x.id === e.course_id); return <li className="badge-row" key={e.id}><Badge image={badges[e.course_id]} size={52} /><div className="grow"><h3><Link to={`/courses/${e.id}`}>{c?.name}</Link></h3><p>{time(e.starts_at)}{e.minutes && `, ${length(e.minutes)}`}</p><p className="muted">{[e.director && `Directed by ${e.director}`, e.location, places(e)].filter(Boolean).join('. ')}</p></div>
      <div className="side">{e.waiting > 0 && <span className="status warn">{e.waiting} {new Date(e.starts_at) > new Date() ? 'to approve' : e.waiting === 1 ? 'result due' : 'results due'}</span>}{e.cancelled ? <Status value="cancelled" /> : e.my_status ? <BookingStatus value={e.my_status} /> : when === 'upcoming' && !e.bookings_open && <span className="status">Bookings closed</span>}</div></li>; })}</ul> : <Empty>{empty[when]}</Empty>)}</Load></Panel></Page>;
}

const BookingStatus = ({ value }) => (value === 'approved' ? <span className="status good">Place confirmed</span> : value === 'pending' ? <span className="status warn">Awaiting approval</span> : <Status value={value} />);

export function CoursePage() {
  const { id } = useParams(), app = useApp(), ask = useAsk(), nav = useNavigate(), badges = useBadges(), form = useEventForm(), { ref, me } = app;
  const d = useData(async () => { const [e, docs] = await Promise.all([rpc('course_event', { p_id: Number(id) }), select('course_files', { eq: { event_id: id }, order: 'title' })]); return e && { e, docs }; }, [id]);
  return <Load from={d}>{(x) => {
    if (!x) return <Page title="Course not found"><p>It may have been removed. <Link to="/courses">Back to courses</Link></p></Page>;
    const { e, docs } = x, c = ref.courses.find((y) => y.id === e.course_id), b = e.mine, off = Boolean(e.cancelled_reason), held = b && ['pending', 'approved'].includes(b.status);
    const mineToRun = e.director_id === me.account.personnel_id && Boolean(me.account.personnel_id), unmet = e.checks.filter((q) => !q.met);
    const again = !b || b.status === 'withdrawn' || (b.status === 'denied' && b.auto_denied), can = me.account.personnel_id && !mineToRun && !off && !e.started && e.bookings_open && again;
    const edit = (title, eid) => form(title, e, eid, async (n) => { if (eid) await d.reload(); else nav('/courses/' + n); }).catch((err) => app.toast(err.message));
    const book = () => ask({ title: `Book on to ${c?.name}`, submit: 'Request a place', fields: [{ name: 'p_message', label: 'Message to the course director', type: 'textarea', rows: 3, blank: '', max: 1000 }], done: unmet.length ? 'Denied automatically.' : 'Booking sent.', onSubmit: async (v) => { await rpc('book_course', { p_event: e.id, ...v }); await d.reload(); } });
    return <Page title={c?.name} intro={<Link to="/courses">Back to courses</Link>} actions={e.runs && <>{!off && <button className="btn" onClick={() => edit('Edit course event', e.id)}>Edit</button>}<button className="btn" onClick={() => edit('Run this course again', null)}>Run again</button>{!off && !e.bookings.some((y) => ['passed', 'failed'].includes(y.status)) && <button className="btn danger" onClick={() => ask({ title: 'Cancel this event?', text: 'Everyone who booked will see that it is cancelled, and why.', submit: 'Cancel event', danger: true, done: 'Event cancelled.', fields: [{ name: 'p_reason', label: 'Reason', required: true, maxLength: 500 }], onSubmit: async (v) => { await rpc('cancel_course_event', { p_id: e.id, ...v }); await d.reload(); } })}>Cancel event</button>}</>}>
      {off && <div className="alert bad"><strong>Cancelled.</strong> {e.cancelled_reason}</div>}
      <Panel><div className="person">{badges[e.course_id] && <Badge image={badges[e.course_id]} size={76} />}<div className="grow">{c?.description && <p>{c.description}</p>}{e.details && <p className="prewrap">{e.details}</p>}</div></div>
        <Facts items={[['Starts', time(e.starts_at)], e.minutes && ['Length', length(e.minutes)], e.location && ['Where', e.location], ['Course director', e.director], ['Places', places(e)], ['On passing', [`${c?.name} on your record`, e.pass_role && `the ${e.pass_role} role`].filter(Boolean).join(' and ')]]} /></Panel>
      <div className="cols"><Panel title="Pre-requisites">{e.checks.length ? <ul className="reqs flat">{e.checks.map((q) => <li key={q.label} className={q.met ? 'met' : 'unmet'}>{mineToRun || !me.account.personnel_id ? null : q.met ? <Check size={18} aria-label="Met" /> : <X size={18} aria-label="Not met" />}<span>{q.label}</span></li>)}</ul> : <Empty>None. Anyone can ask for a place.</Empty>}</Panel>
        <Panel title="Your booking">{mineToRun ? <p>You are directing this course.</p> : <>{b && <><p><BookingStatus value={b.status} /></p>{b.note && <p className="prewrap note">{b.note}</p>}</>}
          {!b && !can && <p>{off ? 'This event has been cancelled.' : !me.account.personnel_id ? 'You need a personnel record before you can book.' : 'Bookings are closed.'}</p>}
          {can && <>{unmet.length > 0 ? <p className="note">You do not meet {unmet.length === 1 ? 'one of the pre-requisites' : `${unmet.length} of the pre-requisites`}, so {b ? 'booking again' : 'a booking'} will be denied automatically.</p> : <p className="note">{e.places && e.taken >= e.places ? 'Every place is taken, but you can ask in case one comes free.' : 'You can ask for a place. The course director decides.'}</p>}<button className="btn primary" onClick={book}>Book on</button></>}
          {held && !off && !e.started && <button className="btn danger note" onClick={() => ask({ title: 'Withdraw your booking?', submit: 'Withdraw', danger: true, done: 'Booking withdrawn.', onSubmit: async () => { await rpc('withdraw_booking', { p_id: b.id }); await d.reload(); } })}>Withdraw</button>}</>}</Panel></div>
      <Attachments e={e} docs={docs} reload={d.reload} />
      {e.runs && <Attendees e={e} off={off} reload={d.reload} />}
    </Page>;
  }}</Load>;
}

function Attachments({ e, docs, reload }) {
  const app = useApp(), ask = useAsk();
  const add = () => ask({ title: 'Add a document', submit: 'Upload', done: 'Document added.', fields: [{ name: 'file', label: 'File', type: 'file', required: true, accept: files.accept, help: 'PDF, Word, Excel, PowerPoint, picture or text. Up to 10 MB.' }, { name: 'title', label: 'Name', blank: '', maxLength: 150, help: 'Leave blank to use the file name.' }, { name: 'audience', label: 'Who can open it', type: 'select', required: true, default: 'approved', options: [{ value: 'approved', label: 'Only people with a confirmed place' }, { value: 'everyone', label: 'All members' }] }],
    onSubmit: async (v) => { const path = await files.add(e.id, v.file); try { await rpc('add_course_file', { p_event: e.id, p_path: path, p_title: v.title || v.file.name.replace(/\.[^.]+$/, '').slice(0, 150), p_audience: v.audience }); } catch (x) { await files.remove(path).catch(() => {}); throw x; } await reload(); } });
  return <details className="panel drop"><summary><ChevronDown size={18} aria-hidden="true" />Attachments ({docs.length})</summary><div className="body">
    {docs.length ? <ul className="plain">{docs.map((f) => <li key={f.id}><span className="cell"><FileText size={18} aria-hidden="true" /><button className="link" onClick={() => files.open(f.path, f.title).catch((x) => app.toast(x.message))}>{f.title}</button><span className="muted">{f.path.split('.').pop().toUpperCase()}</span></span>{e.runs && <span className="cell"><span className="muted">{f.audience === 'everyone' ? 'All members' : 'Confirmed places only'}</span><button className="link bad" onClick={() => ask({ title: `Remove ${f.title}?`, submit: 'Remove', danger: true, done: 'Document removed.', onSubmit: async () => { const p = await rpc('remove_course_file', { p_id: f.id }); await files.remove(p).catch(() => {}); await reload(); } })}>Remove</button></span>}</li>)}</ul>
      : <Empty>{e.runs ? 'No documents yet.' : ['approved', 'passed', 'failed'].includes(e.mine?.status) ? 'No documents have been added.' : 'No documents to show. Some may appear once your place is confirmed.'}</Empty>}
    {e.runs && <button className="btn note" onClick={add}>Add document</button>}</div></details>;
}

function Attendees({ e, off, reload }) {
  const app = useApp(), ask = useAsk();
  const of = (...s) => e.bookings.filter((b) => s.includes(b.status));
  const act = (title, submit, fields, fn, args, done, extra) => ask({ title, submit, fields, done, ...extra, onSubmit: async (v) => { await rpc(fn, { ...args, ...v }); await reload(); } });
  const note = (label, required) => [{ name: 'p_note', label, type: 'textarea', rows: 3, blank: '', required, max: 1000, help: 'They will see this.' }];
  const deny = (b, title, submit) => act(title, submit, note('Reason', true), 'decide_booking', { p_id: b.id, p_decision: 'deny' }, 'Done.', { danger: true });
  const buttons = (b) => { const own = b.personnel_id === app.me.account.personnel_id && !app.sys; if (off || own) return null;
    if (b.status === 'pending') return <><button className="btn" onClick={() => deny(b, `Turn down ${b.name}?`, 'Turn down')}>Turn down</button><button className="btn primary" onClick={() => act(`Give ${b.name} a place?`, 'Approve', note('Message'), 'decide_booking', { p_id: b.id, p_decision: 'approve' }, 'Place confirmed.')}>Approve</button></>;
    if (b.status === 'approved') return e.started ? <><button className="btn danger" onClick={() => act(`Fail ${b.name}?`, 'Fail', note('Feedback'), 'set_course_result', { p_id: b.id, p_result: 'failed' }, 'Result recorded.', { danger: true })}>Fail</button><button className="btn primary" onClick={() => act(`Pass ${b.name}?`, 'Pass', note('Feedback'), 'set_course_result', { p_id: b.id, p_result: 'passed' }, 'Passed. Their record is updated.', { text: `The course goes on their record${e.pass_role ? `, and they are given the ${e.pass_role} role` : ''}.` })}>Pass</button></> : <button className="btn" onClick={() => deny(b, `Remove ${b.name}?`, 'Remove')}>Remove</button>;
    if (['passed', 'failed'].includes(b.status)) return <button className="link" onClick={() => act(`Undo ${b.name}’s result?`, 'Undo result', [{ name: 'p_reason', label: 'Reason', required: true, maxLength: 500 }], 'undo_course_result', { p_id: b.id }, 'Result undone.', { danger: true, text: b.status === 'passed' ? 'This takes back the qualification and any role that passing gave them.' : undefined })}>Undo result</button>;
    return null; };
  const groups = [['Waiting for your decision', of('pending')], [e.started ? 'Waiting for a result' : 'Confirmed places', of('approved')], ['Results', of('passed', 'failed')], ['Turned down or withdrawn', of('denied', 'withdrawn')]].filter(([, r]) => r.length);
  return <Panel title="People" flush>{groups.length ? groups.map(([n, rows]) => <section key={n}><h3 className="group">{n} ({rows.length})</h3><ul>{rows.map((b) => <li className="badge-row" key={b.id}><Avatar src={b.avatar_url} name={b.name} size={40} /><div className="grow"><strong>{app.can('personnel.view') ? <Link to={`/admin/personnel/${b.personnel_id}`}>{b.name}</Link> : b.name}</strong><p className="muted cell"><RankImage id={b.rank_id} width={18} height={26} />{b.rank}, {b.unit}</p>{b.message && <p className="prewrap">“{b.message}”</p>}{b.note && <p className="prewrap muted">{b.note}</p>}</div><div className="side">{['denied', 'withdrawn', 'passed', 'failed'].includes(b.status) && <span className={`status ${b.status === 'passed' ? 'good' : b.status === 'withdrawn' ? '' : 'bad'}`}>{b.status === 'denied' ? (b.auto_denied ? 'Denied automatically' : 'Turned down') : b.status === 'passed' ? 'Passed' : b.status === 'failed' ? 'Failed' : 'Withdrawn'}</span>}{buttons(b)}</div></li>)}</ul></section>) : <Empty>Nobody has booked yet.</Empty>}</Panel>;
}
