import { Link } from 'react-router-dom';
import { Check, Circle } from 'lucide-react';
import { rpc, select } from '../lib/api.js';
import { MyConduct } from './Actions.jsx';
import { Badge, RankImage, useBadges } from '../lib/badges.jsx';
import { DEVICES, Rack, Ribbon } from '../lib/ribbon.jsx';
import { Avatar, Empty, Facts, Load, Page, Panel, Status, cap, date, serviceLength, useApp, useData } from '../lib/ui.jsx';

export const NoRecord = () => <div className="alert">You do not have a personnel record yet. <Link to="/applications">Apply to enlist</Link> to get started.</div>;
export const useRecord = (id) => useData(async () => {
  if (!id) return null;
  const [p, events, training, progress, awards] = await Promise.all([select('personnel_view', { eq: { id } }), select('service_events', { eq: { personnel_id: id }, order: 'effective_on', desc: true }), select('training_records', { eq: { personnel_id: id }, order: 'awarded_on', desc: true }), rpc('progression', { p_id: Number(id) }), select('medal_awards', { eq: { personnel_id: id } })]);
  return p[0] ? { p: p[0], events: events.sort((a, b) => String(b.effective_on).localeCompare(String(a.effective_on)) || b.id - a.id), training, progress, awards } : null;
}, [id]);

/** Letters after the name, most senior first. */
export const letters = (awards, medals) => [...new Set(medals.filter((m) => m.postnominal && awards.some((a) => a.medal_id === m.id)).map((m) => m.postnominal))].join(' ');
export function Honours({ awards, action }) {
  const { ref } = useApp(), rows = awards.map((a) => ({ ...a, medal: ref.medals.find((m) => m.id === a.medal_id) })).filter((a) => a.medal).sort((a, b) => a.medal.sort - b.medal.sort);
  return <Panel title="Honours and medals" flush={rows.length > 0}>{rows.length ? <><Rack awards={awards} medals={ref.medals} /><ul className="honours">{rows.map((a) => <li key={a.id}><Ribbon medal={a.medal} device={a.device} clasps={a.clasp_count} width={96} label="" /><div className="grow"><strong>{a.medal.name}</strong>{a.medal.postnominal && <span className="tag">{a.medal.postnominal}</span>}{a.device !== 'none' && <p>{DEVICES[a.device]}</p>}{a.clasp_count > 0 && <p>{a.clasp_count} {a.clasp_count === 1 ? 'clasp' : 'clasps'}</p>}{a.clasps && <p>Clasp: {a.clasps}</p>}{a.citation && <p className="prewrap muted">{a.citation}</p>}<p className="muted">{date(a.awarded_on)}</p></div>{action && <span className="right">{action(a)}</span>}</li>)}</ul></> : <Empty>No medals awarded yet.</Empty>}</Panel>;
}

export const Banner = ({ p, post, children }) => (<div className="banner"><Avatar src={p.avatar_url} name={p.roblox_username} size={76} /><RankImage id={p.rank_id} width={72} height={108} onDark /><div><h2>{p.rank_name} {p.roblox_username}{post && <span className="post"> {post}</span>}</h2><p>{[p.appointment_name, p.unit_name].filter(Boolean).join(', ')}</p><Status value={p.status} /></div><div className="num"><span>Service number</span><strong>{p.service_number}</strong></div>{children}</div>);
export function Details({ p }) {
  const { ref } = useApp(), up = []; for (let u = ref.units.find((x) => x.id === p.unit_id); u; u = ref.units.find((x) => x.id === u.parent_id)) up.unshift(u);
  const of = (...k) => up.filter((u) => k.includes(u.kind)).map((u) => u.name).join(', ') || undefined;
  return <Panel title="Service details"><Facts items={[['Rank', `${p.rank_name}${p.rank_code ? ` (${p.rank_code})` : ''}`], ['Time in rank', serviceLength(p.rank_since, p.discharged_on)], ['Regiment', of('regiment')], ['Battalion', of('battalion')], ['Posted to', p.unit_name], ['Appointment', p.appointment_name], ['Enlisted', date(p.enlisted_on)], p.rejoined_on && ['Rejoined', date(p.rejoined_on)], ['Length of service', serviceLength(p.service_from, p.discharged_on)], p.discharged_on && ['Discharged', date(p.discharged_on)], ['Roblox name', <a key="r" href={`https://www.roblox.com/users/${p.roblox_id}/profile`} target="_blank" rel="noreferrer noopener">{p.display_name && p.display_name !== p.roblox_username ? `${p.display_name} (@${p.roblox_username})` : p.roblox_username}</a>], ['Roblox User ID', p.roblox_id]]} /></Panel>;
}
export const History = ({ events, kinds, title = 'Service history' }) => { const rows = kinds ? events.filter((e) => kinds.includes(e.kind)) : events; return <Panel title={title}>{rows.length ? <ol className="timeline">{rows.map((e) => <li key={e.id}><time>{date(e.effective_on)}</time><div><strong>{e.summary}</strong><span className="tag">{cap(e.kind)}</span>{e.note && <p className="prewrap">{e.note}</p>}<p className="muted">Recorded by {e.recorded_by_name}</p></div></li>)}</ol> : <Empty>Nothing recorded yet.</Empty>}</Panel>; };
/** Everything the person has passed, one tile each, qualifications first. Expired ones are marked. */
export function Qualifications({ rows }) {
  const { ref } = useApp(), badges = useBadges(), now = new Date(), latest = new Map();
  for (const t of rows) { const old = latest.get(t.course_id); if (!old || String(t.awarded_on) > String(old.awarded_on)) latest.set(t.course_id, t); }
  const list = [...latest.values()].map((t) => ({ ...t, course: ref.courses.find((c) => c.id === t.course_id) })).filter((t) => t.course).sort((a, b) => b.course.kind.localeCompare(a.course.kind) || a.course.name.localeCompare(b.course.name));
  return <Panel title="Qualifications and courses">{list.length ? <ul className="badges">{list.map((t) => { const old = t.expires_on && new Date(t.expires_on) < now; return <li key={t.id} className={old ? 'expired' : ''}><Badge image={badges[t.course_id]} size={84} /><strong>{t.course.name}</strong><span className={old ? 'late' : 'muted'}>{old ? `Expired ${date(t.expires_on)}` : date(t.awarded_on)}</span></li>; })}</ul> : <Empty>No qualifications yet.</Empty>}</Panel>;
}
export function Training({ rows, action }) {
  const { ref } = useApp(), badges = useBadges(), now = new Date();
  return <Panel title="Training and qualifications" flush={rows.length > 0}>{rows.length ? <div className="table"><table><thead><tr><th>Course</th><th>Type</th><th>Awarded</th><th>Expires</th>{action && <th><span className="sr">Actions</span></th>}</tr></thead><tbody>{rows.map((t) => { const c = ref.courses.find((x) => x.id === t.course_id); return <tr key={t.id}><td><span className="cell">{badges[t.course_id] && <Badge image={badges[t.course_id]} size={34} />}<span><strong>{c?.name}</strong> <span className="muted">{c?.code}</span>{t.note && <div className="muted">{t.note}</div>}</span></span></td><td>{cap(c?.kind)}</td><td>{date(t.awarded_on)}</td><td>{t.expires_on ? <span className={new Date(t.expires_on) < now ? 'late' : ''}>{date(t.expires_on)}{new Date(t.expires_on) < now && ' (expired)'}</span> : 'Does not expire'}</td>{action && <td className="right">{action(t, c)}</td>}</tr>; })}</tbody></table></div> : <Empty>No training recorded yet.</Empty>}</Panel>;
}
export const Progress = ({ progress }) => (<Panel title={progress.next ? `Towards ${progress.next.name}` : 'Progression'} actions={progress.next && <RankImage id={progress.next.id} width={34} height={44} />}>{!progress.next ? <Empty>This is the highest rank.</Empty> : progress.requirements.length ? <><p>{progress.requirements.filter((r) => r.met).length} of {progress.requirements.length} requirements met.</p><ul className="reqs">{progress.requirements.map((r) => <li key={r.label} className={r.met ? 'met' : ''}>{r.met ? <Check size={18} aria-label="Met" /> : <Circle size={18} aria-label="Outstanding" />}<span>{r.label}</span>{!r.met && r.needed && <span className="muted">{r.done} of {r.needed}</span>}</li>)}</ul></> : <Empty>No set requirements for {progress.next.name}. Promotion is at your chain of command’s discretion.</Empty>}</Panel>);

const Mine = ({ title, intro, children }) => { const { me } = useApp(), r = useRecord(me.account.personnel_id); return <Page title={title} intro={intro}><Load from={r}>{(d) => (d ? children(d) : <NoRecord />)}</Load></Page>; };
const MyBanner = ({ d }) => { const { ref } = useApp(); return <Banner p={d.p} post={letters(d.awards, ref.medals)} />; };
const Wrong = () => (useApp().me.basic ? <p className="muted">Something wrong? Tell your training staff.</p> : <p className="muted">Something wrong? <Link to="/applications">Request an amendment</Link>.</p>);
export const MyRecord = () => <Mine title="My Record">{(d) => <><MyConduct alert /><MyBanner d={d} /><Details p={d.p} /><div className="cols profile"><Honours awards={d.awards} /><Qualifications rows={d.training} /></div><MyConduct /><History events={d.events} /><Wrong /></>}</Mine>;
export const MyCareer = () => <Mine title="My Career" intro="Your next rank, and how you got here.">{(d) => <><Progress progress={d.progress} /><History title="Promotions, postings and appointments" events={d.events} kinds={['enlistment', 'promotion', 'demotion', 'transfer', 'appointment', 'discharge', 'reinstatement']} /></>}</Mine>;
export function MyTraining() {
  const { ref, me } = useApp(), badges = useBadges();
  return <Mine title="My Training">{(d) => { const open = ref.courses.filter((c) => c.open_for_applications); return <><Training rows={d.training} />{!me.basic && <Panel title="Courses open for applications" actions={<Link className="btn" to="/applications">Apply</Link>}>{open.length ? <ul className="plain tall">{open.map((c) => <li key={c.id} className="start">{badges[c.id] && <Badge image={badges[c.id]} size={48} />}<div className="grow"><strong>{c.name}</strong> <span className="muted">{c.code}</span><p>{c.description}</p></div></li>)}</ul> : <Empty>No courses are open at the moment.</Empty>}</Panel>}</>; }}</Mine>;
}
