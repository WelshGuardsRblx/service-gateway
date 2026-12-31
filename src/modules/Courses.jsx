import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, FileText, X } from 'lucide-react';
import { files, pictures, rpc, select } from '../lib/api.js';
import { Badge, RankImage, useBadges } from '../lib/badges.jsx';
import { Avatar, Empty, Facts, Load, Page, Panel, Status, opts, time, useApp, useAsk, useData } from '../lib/ui.jsx';

const length = (m) => { const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), r = m % 60; return [d && `${d} ${d === 1 ? 'day' : 'days'}`, h && `${h} ${h === 1 ? 'hour' : 'hours'}`, r && `${r} minutes`].filter(Boolean).join(' '); };
const places = (e) => (e.places ? `${e.taken} of ${e.places} places taken` : `${e.taken} ${e.taken === 1 ? 'place' : 'places'} taken`);
const forInput = (d) => { const x = new Date(d); return new Date(x - x.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
const ends = (e) => new Date(new Date(e.starts_at).getTime() + (e.minutes || 0) * 6e4);
const clock = (d) => new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const sameDay = (a, b) => a.toDateString() === b.toDateString();
/** "1 Jan 2027, 19:00 to 20:30", or both dates when it runs over more than one day. */
const span = (e) => (!e.minutes ? time(e.starts_at) : sameDay(new Date(e.starts_at), ends(e)) ? `${time(e.starts_at)} to ${clock(ends(e))}` : `${time(e.starts_at)} to ${time(ends(e))}`);
const TYPES = { training: 'Training', parade: 'Parade', operation: 'Operation', ceremonial: 'Ceremonial', meeting: 'Meeting', social: 'Social', other: 'Other event' };
const typeName = (e) => (e.course_id ? (e.category === 'qualification' ? 'Qualification course' : 'Course') : TYPES[e.category]);

/** The form for a new event or course, an edit, or a repeat of an old one with everything but the dates filled in. */
function useEventForm() {
  const app = useApp(), { ref, me } = app, ask = useAsk();
  return async (course, title, from, id, after) => {
    const people = await rpc('course_directors', { p_events: !course }), mine = people.some((d) => d.id === me.account.personnel_id) ? me.account.personnel_id : null, whole = course || app.canAll('events.manage');
    if (from?.director_id && !people.some((d) => d.id === from.director_id)) people.push({ id: from.director_id, name: from.director });
    let saved = id, picture = from?.image_path || null, stored = id ? picture : null; // remembered so that trying again never makes a second copy
    const books = (v) => course || v.p_booking !== 'none';
    ask({ title, submit: id ? 'Save changes' : course ? 'Create course' : 'Create event', done: id ? 'Changes saved.' : 'Added to the calendar.',
      initial: from ? { image: picture, p_course: from.course_id, p_title: from.title, p_category: from.category, p_booking: from.booking, p_unit: from.unit_id, p_starts_at: id ? forInput(from.starts_at) : null, ends: id && from.minutes ? forInput(ends(from)) : null, p_location: from.location, p_places: from.places, p_details: from.details, p_bookings_open: id ? from.bookings_open : true, p_director: from.director_id, p_requirements: from.requirements.map((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null))) } : { p_director: mine },
      fields: [...(course ? [{ name: 'p_course', label: 'Course', type: 'select', number: true, required: true, options: opts(ref.courses) }] : [{ name: 'p_title', label: 'Name', required: true, maxLength: 100 }, { name: 'p_category', label: 'Type', type: 'select', required: true, options: Object.entries(TYPES).map(([value, label]) => ({ value, label })) }]),
        { name: 'image', label: 'Header picture', type: 'photo', help: 'Shown across the top of the card. A wide picture works best.' },
        { name: 'p_starts_at', label: 'Starts', type: 'datetime-local', required: true, help: 'In your own time zone. Everyone else sees it in theirs.' }, { name: 'ends', label: 'Ends', type: 'datetime-local' },
        { name: 'p_unit', label: 'Unit', type: 'select', number: true, required: !whole, empty: whole ? 'Whole organisation' : 'Choose…', options: opts(ref.units), help: 'Who is hosting it. Everyone can still see it.' }, { name: 'p_location', label: 'Where', blank: '', maxLength: 200, help: 'For example the training server.' },
        { name: 'p_director', label: course ? 'Course director' : 'Organiser', type: 'select', number: true, required: true, options: opts(people) }, { name: 'p_details', label: 'Details', type: 'textarea', rows: 5, blank: '', max: 5000 },
        ...(course ? [] : [{ name: 'p_booking', label: 'Booking', type: 'select', required: true, default: 'none', options: [{ value: 'none', label: 'No booking needed' }, { value: 'automatic', label: 'People book and get a place straight away' }, { value: 'approval', label: 'People book and the organiser approves them' }] }]),
        { name: 'p_places', label: 'Places', type: 'number', min: 1, max: 500, help: 'Leave blank for no limit.', when: books },
        { name: 'p_requirements', label: 'Pre-requisites', type: 'requirements', default: [], when: books, help: 'Anyone who does not meet all of these is denied automatically. Qualifications must be in date on the day.' }, { name: 'p_bookings_open', label: 'Open for bookings', type: 'checkbox', default: true, when: books }],
      onSubmit: async ({ image, ends: end, ...v }) => {
        const minutes = end ? Math.round((new Date(end) - new Date(v.p_starts_at)) / 6e4) : null;
        if (minutes !== null && (minutes < 5 || minutes > 20160)) throw new Error('The end must be after the start, and within 14 days of it.');
        saved = await rpc('save_course_event', { p_id: saved, ...v, p_requirements: v.p_requirements || [], p_bookings_open: v.p_booking === 'none' || v.p_bookings_open, p_minutes: minutes, p_starts_at: new Date(v.p_starts_at).toISOString() });
        if (image !== stored) {
          if (image instanceof File) { if (picture?.file !== image) picture = { file: image, path: await pictures.add(saved, image) }; } else picture = { path: image };
          const old = await rpc('set_event_image', { p_event: saved, p_path: picture.path }); stored = image; if (old) await pictures.remove(old).catch(() => {});
        }
        await after(saved);
      } });
  };
}
function NewButtons({ after }) {
  const app = useApp(), form = useEventForm(), go = (course) => form(course, course ? 'New course' : 'New event', null, null, after).catch((e) => app.toast(e.message));
  return <>{app.can('courses.direct') && <button className="btn" onClick={() => go(true)}>New course</button>}{app.can('events.manage') && <button className="btn primary" onClick={() => go(false)}>New event</button>}</>;
}

/** The picture across the top, or a plain band with the course badge if there is none. */
function Header({ e, badge, size = 64 }) {
  const [bad, setBad] = useState(false);
  return e.image_path && !bad ? <img src={pictures.url(e.image_path)} alt="" loading="lazy" onError={() => setBad(true)} /> : <div className={`no-photo ${e.course_id ? 'course' : ''}`}>{badge ? <Badge image={badge} size={size} /> : <CalendarDays size={size * 0.7} aria-hidden="true" />}</div>;
}
function EventStatus({ e }) {
  const over = ends(e) <= new Date(), begun = new Date(e.starts_at) <= new Date();
  if (e.cancelled) return <Status value="cancelled" />;
  if (e.my_status && e.my_status !== 'withdrawn') return <BookingStatus value={e.my_status} />;
  if (over) return <span className="status">Finished</span>;
  if (begun) return <span className="status">Under way</span>;
  if (e.booking === 'none') return <span className="status">No booking</span>;
  if (!e.bookings_open) return <span className="status">Closed</span>;
  return e.places && e.taken >= e.places ? <span className="status warn">Full</span> : <span className="status good">Open</span>;
}
/** Links to an event, or just shows it to people with basic access, who cannot open event pages. */
const Open = ({ id, ...p }) => (useApp().me.basic ? <div className="card" {...p} /> : <Link to={`/courses/${id}`} {...p} />);
function Cards({ rows }) {
  const badges = useBadges();
  return <ul className="event-cards">{rows.map((e) => <li key={e.id}><Open id={e.id}><div className="photo"><Header e={e} badge={badges[e.course_id]} /></div>
    <div className="head"><span className={`dot ${e.course_id ? 'course' : ''}`} aria-hidden="true">{e.course_id ? 'C' : 'E'}</span><div className="grow"><h3>{e.name}</h3><p className="muted">{typeName(e)}</p></div><EventStatus e={e} /></div>
    <div className="info">{e.summary && <p className="summary">{e.summary}</p>}{e.waiting > 0 && <p><span className="status warn">{e.waiting} {new Date(e.starts_at) > new Date() ? 'to approve' : e.waiting === 1 ? 'result due' : 'results due'}</span></p>}<p className="muted foot">{span(e)}<br />{[e.unit || (e.course_id ? null : 'Whole organisation'), e.location].filter(Boolean).join(', ') || (e.director && `Run by ${e.director}`)}</p></div></Open></li>)}</ul>;
}

export function Courses() {
  const { me } = useApp(), nav = useNavigate(), [when, setWhen] = useState('upcoming'), [type, setType] = useState('');
  const d = useData(() => rpc('list_course_events', { p_when: when, p_type: type || null }), [when, type]);
  const empty = { upcoming: 'Nothing is planned at the moment.', mine: 'You have not booked on to anything yet.', past: 'Nothing has finished yet.' };
  return <Page title="Events and courses" intro="Open one to see the details or book a place." actions={<NewButtons after={(id) => nav('/courses/' + id)} />}>
    {!me.account.personnel_id && <div className="alert">You need a personnel record before you can book. <Link to="/applications">Apply to enlist</Link></div>}
    <div className="event-bar"><div className="tabs" role="group" aria-label="Show">{[['upcoming', 'Upcoming'], ['mine', 'My bookings'], ['past', 'Past']].map(([k, n]) => <button key={k} aria-pressed={k === when} onClick={() => setWhen(k)}>{n}</button>)}</div><TypeFilter value={type} onChange={setType} /></div>
    <Load from={d}>{(rows) => (rows.length ? <Cards rows={rows} /> : <Panel><Empty>{empty[when]}</Empty></Panel>)}</Load></Page>;
}
const TypeFilter = ({ value, onChange }) => <select aria-label="Type" value={value} onChange={(e) => onChange(e.target.value)}><option value="">Events and courses</option><option value="event">Events only</option><option value="course">Courses only</option></select>;

export function CalendarPage() {
  const now = new Date(), [day, setDay] = useState(() => new Date(now.getFullYear(), now.getMonth(), now.getDate())), [month, setMonth] = useState(() => new Date(now.getFullYear(), now.getMonth(), 1)), [type, setType] = useState('');
  const y = month.getFullYear(), m = month.getMonth(), lead = (month.getDay() + 6) % 7, weeks = Math.ceil((lead + new Date(y, m + 1, 0).getDate()) / 7);
  const days = Array.from({ length: weeks * 7 }, (_, i) => new Date(y, m, 1 - lead + i)), stop = new Date(y, m, 1 - lead + weeks * 7);
  const d = useData(() => rpc('list_course_events', { p_when: 'range', p_type: type || null, p_from: days[0].toISOString(), p_to: stop.toISOString() }), [y, m, type]);
  // Something that ends at midnight belongs to the day before.
  const on = (x) => (d.data || []).filter((e) => { const a = new Date(e.starts_at), b = ends(e), next = new Date(x.getFullYear(), x.getMonth(), x.getDate() + 1); return a < next && (b > x || a >= x); });
  const move = (n) => { const t = new Date(y, m + n, 1); setMonth(t); setDay(t.getFullYear() === now.getFullYear() && t.getMonth() === now.getMonth() ? new Date(now.getFullYear(), now.getMonth(), now.getDate()) : t); };
  const long = (x) => x.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }), chosen = on(day);
  return <Page title="Calendar" actions={<NewButtons after={() => d.reload()} />}>
    <div className="event-bar"><div className="month"><button className="btn" aria-label="Previous month" onClick={() => move(-1)}><ChevronLeft size={18} /></button><h2 aria-live="polite">{month.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</h2><button className="btn" aria-label="Next month" onClick={() => move(1)}><ChevronRight size={18} /></button><button className="btn" onClick={() => { setMonth(new Date(now.getFullYear(), now.getMonth(), 1)); setDay(new Date(now.getFullYear(), now.getMonth(), now.getDate())); }}>Today</button></div><TypeFilter value={type} onChange={setType} /></div>
    {d.error && <div className="alert bad" role="alert">{d.error} <button className="link" onClick={d.reload}>Try again</button></div>}
    <div className="calendar"><div className="week-days" aria-hidden="true">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((n) => <span key={n}>{n}</span>)}</div>
      <div className="days">{days.map((x) => { const list = on(x), n = list.length; return <div key={x.getTime()} className={['day', x.getMonth() !== m && 'other', sameDay(x, now) && 'today', sameDay(x, day) && 'on'].filter(Boolean).join(' ')}>
        <button className="pick-day" aria-pressed={sameDay(x, day)} aria-label={`${long(x)}, ${n ? `${n} planned` : 'nothing planned'}`} onClick={() => setDay(x)}><span>{x.getDate()}</span></button>
        {n > 0 && <ul>{list.slice(0, n > 3 ? 2 : 3).map((e) => <li key={e.id}><Open id={e.id} className={`chip ${e.course_id ? 'course' : ''} ${e.cancelled ? 'off' : ''}`} title={`${e.name}, ${span(e)}`}>{sameDay(new Date(e.starts_at), x) && <b>{clock(e.starts_at)}</b>} {e.name}</Open></li>)}{n > 3 && <li><button className="link more" onClick={() => setDay(x)}>{n - 2} more</button></li>}</ul>}</div>; })}</div></div>
    <p className="key muted"><span className="swatch" /> Event <span className="swatch course" /> Course</p>
    <h2 className="day-title">{long(day)}</h2>{chosen.length ? <Cards rows={chosen} /> : <Panel><Empty>{d.data ? 'Nothing planned for this day.' : 'Loading…'}</Empty></Panel>}</Page>;
}

const BookingStatus = ({ value }) => (value === 'approved' ? <span className="status good">Place confirmed</span> : value === 'pending' ? <span className="status warn">Awaiting approval</span> : <Status value={value} />);

export function CoursePage() {
  const { id } = useParams(), app = useApp(), ask = useAsk(), nav = useNavigate(), badges = useBadges(), form = useEventForm(), { ref, me } = app;
  const d = useData(async () => { const [e, docs] = await Promise.all([rpc('course_event', { p_id: Number(id) }), select('course_files', { eq: { event_id: id }, order: 'title' })]); return e && { e, docs }; }, [id]);
  return <Load from={d}>{(x) => {
    if (!x) return <Page title="Event not found"><p>It may have been removed. <Link to="/courses">Back to events and courses</Link></p></Page>;
    const { e, docs } = x, c = ref.courses.find((y) => y.id === e.course_id), course = Boolean(e.course_id), label = course ? c?.name : e.title, b = e.mine, off = Boolean(e.cancelled_reason), held = b && ['pending', 'approved'].includes(b.status);
    const mineToRun = e.director_id === me.account.personnel_id && Boolean(me.account.personnel_id), unmet = e.checks.filter((q) => !q.met);
    const again = !b || b.status === 'withdrawn' || (b.status === 'denied' && b.auto_denied), can = me.account.personnel_id && !mineToRun && !off && !e.started && e.bookings_open && again, full = e.places && e.taken >= e.places;
    const edit = (title, eid) => form(course, title, e, eid, async (n) => { if (eid) await d.reload(); else nav('/courses/' + n); }).catch((err) => app.toast(err.message));
    const book = () => ask({ title: `Book on to ${label}`, submit: e.booking === 'automatic' ? 'Book a place' : 'Request a place', fields: [{ name: 'p_message', label: course ? 'Message to the course director' : 'Message to the organiser', type: 'textarea', rows: 3, blank: '', max: 1000 }], done: unmet.length ? 'Denied automatically.' : e.booking === 'automatic' ? 'You have a place.' : 'Booking sent.', onSubmit: async (v) => { await rpc('book_course', { p_event: e.id, ...v }); await d.reload(); } });
    return <Page title={label} intro={<><Link to="/calendar">Calendar</Link> or <Link to="/courses">all events and courses</Link></>} actions={e.runs && <>{!off && <button className="btn" onClick={() => edit(course ? 'Edit course' : 'Edit event', e.id)}>Edit</button>}<button className="btn" onClick={() => edit(course ? 'Run this course again' : 'Run this event again', null)}>Run again</button>{!off && !e.bookings.some((y) => ['passed', 'failed'].includes(y.status)) && <button className="btn danger" onClick={() => ask({ title: 'Cancel this event?', text: 'Everyone who booked will see that it is cancelled, and why.', submit: 'Cancel event', danger: true, done: 'Event cancelled.', fields: [{ name: 'p_reason', label: 'Reason', required: true, maxLength: 500 }], onSubmit: async (v) => { await rpc('cancel_course_event', { p_id: e.id, ...v }); await d.reload(); } })}>Cancel event</button>}</>}>
      {off && <div className="alert bad"><strong>Cancelled.</strong> {e.cancelled_reason}</div>}
      <section className="panel event-top"><div className="photo"><Header key={e.image_path} e={e} badge={badges[e.course_id]} size={96} /></div><div className="body"><div className="person">{e.image_path && badges[e.course_id] && <Badge image={badges[e.course_id]} size={76} />}<div className="grow">{c?.description && <p>{c.description}</p>}{e.details && <p className="prewrap">{e.details}</p>}</div></div>
        <Facts items={[['Type', typeName({ ...e, category: course ? c?.kind : e.category })], ['Starts', time(e.starts_at)], e.minutes && ['Ends', time(ends(e))], e.minutes && ['Length', length(e.minutes)], (e.unit || !course) && ['Unit', e.unit || 'Whole organisation'], e.location && ['Where', e.location], [course ? 'Course director' : 'Organiser', e.director], e.booking !== 'none' && ['Places', places(e)], course && ['On passing', [`${c?.name} on your record`, e.pass_role && `the ${e.pass_role} role`].filter(Boolean).join(' and ')]]} /></div></section>
      {e.booking === 'none' ? <Panel title="Booking"><p>You do not need to book. Just turn up.</p></Panel> : <div className="cols"><Panel title="Pre-requisites">{e.checks.length ? <ul className="reqs flat">{e.checks.map((q) => <li key={q.label} className={q.met ? 'met' : 'unmet'}>{mineToRun || !me.account.personnel_id ? null : q.met ? <Check size={18} aria-label="Met" /> : <X size={18} aria-label="Not met" />}<span>{q.label}</span></li>)}</ul> : <Empty>None. Anyone can ask for a place.</Empty>}</Panel>
        <Panel title="Your booking">{mineToRun ? <p>{course ? 'You are directing this course.' : 'You are organising this event.'}</p> : <>{b && <><p><BookingStatus value={b.status} /></p>{b.note && <p className="prewrap note">{b.note}</p>}</>}
          {!b && !can && <p>{off ? 'This event has been cancelled.' : !me.account.personnel_id ? 'You need a personnel record before you can book.' : 'Bookings are closed.'}</p>}
          {can && <>{unmet.length > 0 ? <p className="note">You do not meet {unmet.length === 1 ? 'one of the pre-requisites' : `${unmet.length} of the pre-requisites`}, so {b ? 'booking again' : 'a booking'} will be denied automatically.</p> : <p className="note">{full ? (e.booking === 'automatic' ? 'Every place is taken.' : 'Every place is taken, but you can ask in case one comes free.') : e.booking === 'automatic' ? 'You will get a place straight away.' : `You can ask for a place. The ${course ? 'course director' : 'organiser'} decides.`}</p>}{!(full && e.booking === 'automatic') && <button className="btn primary" onClick={book}>Book on</button>}</>}
          {held && !off && !e.started && <button className="btn danger note" onClick={() => ask({ title: 'Withdraw your booking?', submit: 'Withdraw', danger: true, done: 'Booking withdrawn.', onSubmit: async () => { await rpc('withdraw_booking', { p_id: b.id }); await d.reload(); } })}>Withdraw</button>}</>}</Panel></div>}
      <Attachments e={e} docs={docs} reload={d.reload} />
      {e.runs && (e.booking !== 'none' || e.bookings.length > 0) && <Attendees e={e} off={off} reload={d.reload} />}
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
    if (b.status === 'approved') return e.started ? e.course_id && <><button className="btn danger" onClick={() => act(`Fail ${b.name}?`, 'Fail', note('Feedback'), 'set_course_result', { p_id: b.id, p_result: 'failed' }, 'Result recorded.', { danger: true })}>Fail</button><button className="btn primary" onClick={() => act(`Pass ${b.name}?`, 'Pass', note('Feedback'), 'set_course_result', { p_id: b.id, p_result: 'passed' }, 'Passed. Their record is updated.', { text: `The course goes on their record${e.pass_role ? `, and they are given the ${e.pass_role} role` : ''}.` })}>Pass</button></> : <button className="btn" onClick={() => deny(b, `Remove ${b.name}?`, 'Remove')}>Remove</button>;
    if (['passed', 'failed'].includes(b.status)) return <button className="link" onClick={() => act(`Undo ${b.name}’s result?`, 'Undo result', [{ name: 'p_reason', label: 'Reason', required: true, maxLength: 500 }], 'undo_course_result', { p_id: b.id }, 'Result undone.', { danger: true, text: b.status === 'passed' ? 'This takes back the qualification and any role that passing gave them.' : undefined })}>Undo result</button>;
    return null; };
  const groups = [['Waiting for your decision', of('pending')], [e.started && e.course_id ? 'Waiting for a result' : 'Confirmed places', of('approved')], ['Results', of('passed', 'failed')], ['Turned down or withdrawn', of('denied', 'withdrawn')]].filter(([, r]) => r.length);
  return <Panel title="People" flush>{groups.length ? groups.map(([n, rows]) => <section key={n}><h3 className="group">{n} ({rows.length})</h3><ul>{rows.map((b) => <li className="badge-row" key={b.id}><Avatar src={b.avatar_url} name={b.name} size={40} /><div className="grow"><strong>{app.can('personnel.view') ? <Link to={`/admin/personnel/${b.personnel_id}`}>{b.name}</Link> : b.name}</strong><p className="muted cell"><RankImage id={b.rank_id} width={18} height={26} />{b.rank}, {b.unit}</p>{b.message && <p className="prewrap">“{b.message}”</p>}{b.note && <p className="prewrap muted">{b.note}</p>}</div><div className="side">{['denied', 'withdrawn', 'passed', 'failed'].includes(b.status) && <span className={`status ${b.status === 'passed' ? 'good' : b.status === 'withdrawn' ? '' : 'bad'}`}>{b.status === 'denied' ? (b.auto_denied ? 'Denied automatically' : 'Turned down') : b.status === 'passed' ? 'Passed' : b.status === 'failed' ? 'Failed' : 'Withdrawn'}</span>}{buttons(b)}</div></li>)}</ul></section>) : <Empty>Nobody has booked yet.</Empty>}</Panel>;
}
