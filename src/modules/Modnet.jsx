import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { rpc, select } from '../lib/api.js';
import { RankImage } from '../lib/badges.jsx';
import { Avatar, Empty, Load, Page, Pager, Panel, SearchBox, cap, date, useApp, useData, useDebounced } from '../lib/ui.jsx';

export function Notices() {
  const { ref } = useApp(), d = useData(() => select('announcements', { order: 'created_at', desc: true, limit: 200 }));
  return <Page title="Notices"><Load from={d}>{(rows) => (rows.length ? rows.map((n) => <article key={n.id} className={n.priority === 'important' ? 'notice' : 'notice plain-notice'}><h2>{n.title}</h2><p className="prewrap">{n.body}</p><p className="muted">{n.author_name}, {date(n.created_at)}{n.unit_id && `. For ${ref.units.find((u) => u.id === n.unit_id)?.name}`}</p></article>) : <Empty>No notices yet.</Empty>)}</Load></Page>;
}
export function Directory() {
  const { ref } = useApp(), [q, setQ] = useState(''), [unit, setUnit] = useState(''), [page, setPage] = useState(0), dq = useDebounced(q);
  const d = useData(() => rpc('directory', { p_q: dq, p_unit: unit ? Number(unit) : null, p_limit: 30, p_offset: page * 30 }), [dq, unit, page]);
  return <Page title="Directory" intro="Everyone currently serving."><div className="filters"><SearchBox value={q} onChange={(v) => { setQ(v); setPage(0); }} label="Name or appointment" /><select aria-label="Unit" value={unit} onChange={(e) => { setUnit(e.target.value); setPage(0); }}><option value="">All units</option>{ref.units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></div>
    <Panel flush><Load from={d}>{(r) => (r.rows.length ? <><div className="table"><table><thead><tr><th>Name</th><th>Rank</th><th>Appointment</th><th>Unit</th></tr></thead><tbody>{r.rows.map((p) => <tr key={p.id}><td><span className="cell"><Avatar src={p.avatar_url} name={p.roblox_username} size={28} /><a href={`https://www.roblox.com/users/${p.roblox_id}/profile`} target="_blank" rel="noreferrer noopener">{p.roblox_username}</a></span></td><td><span className="cell"><RankImage id={ref.ranks.find((r) => r.name === p.rank_name)?.id} />{p.rank_name}</span></td><td>{p.appointment_name || '–'}</td><td>{p.unit_name}</td></tr>)}</tbody></table></div><Pager total={r.total} size={30} page={page} onPage={setPage} /></> : <Empty>Nobody matches that search.</Empty>)}</Load></Panel></Page>;
}
export function Chain() {
  const d = useData(() => rpc('chain_of_command'));
  const Branch = ({ all, parent }) => { const kids = all.filter((u) => (u.parent_id ?? null) === parent); return kids.length > 0 && <ul className="tree">{kids.map((u) => <li key={u.id}><div className="unit"><div><strong>{u.name}</strong><span className="tag">{cap(u.kind)}</span></div><div>{u.commander ? <>{u.commander}{u.appointment && <span className="muted"> {u.appointment}</span>}</> : <span className="muted">No commander set</span>}</div><div className="muted">{u.strength} {u.strength === 1 ? 'person' : 'people'}</div></div><Branch all={all} parent={u.id} /></li>)}</ul>; };
  return <Page title="Chain of Command"><Panel><Load from={d}>{(all) => <Branch all={all} parent={null} />}</Load></Panel></Page>;
}
const CATS = { policy: 'Policies', publication: 'Publications', training: 'Training resources', form: 'Forms' };
export function Publications() {
  const [q, setQ] = useState(''), d = useData(() => select('documents', { order: 'title' }));
  return <Page title="Publications" intro="You see only the documents you are cleared to read."><div className="filters"><SearchBox value={q} onChange={setQ} label="Title or reference" /></div><Load from={d}>{(rows) => { const f = rows.filter((x) => `${x.title} ${x.reference}`.toLowerCase().includes(q.toLowerCase())); return f.length ? Object.entries(CATS).map(([k, name]) => { const l = f.filter((x) => x.category === k); return l.length > 0 && <Panel title={name} key={k}><ul className="plain">{l.map((x) => <li key={x.id}><Link to={`/modnet/publications/${x.id}`}>{x.title}</Link><span className="muted">{[x.reference, date(x.updated_at)].filter(Boolean).join(', ')}</span></li>)}</ul></Panel>; }) : <Empty>No documents to show.</Empty>; }}</Load></Page>;
}
export function PublicationPage() {
  const { id } = useParams(), d = useData(() => select('documents', { eq: { id } }).then((r) => r[0] || null), [id]);
  const back = <Link to="/modnet/publications">Back to publications</Link>;
  return <Load from={d}>{(x) => (x ? <Page title={x.title} intro={back}><Panel>{x.body && <div className="prewrap doc">{x.body}</div>}{x.url && <p><a className="btn" href={x.url} target="_blank" rel="noreferrer noopener">Open document <ExternalLink size={15} aria-hidden="true" /></a></p>}<p className="muted">{x.reference && `${x.reference}. `}Updated {date(x.updated_at)}</p></Panel></Page> : <Page title="Document not available" intro={back}><p>It does not exist, or you are not cleared to read it.</p></Page>)}</Load>;
}
export function Links() {
  const d = useData(() => select('links', { order: 'sort' }));
  return <Page title="Links"><Panel><Load from={d}>{(rows) => (rows.length ? <ul className="plain tall">{rows.map((l) => <li key={l.id}><div><a href={l.url} target="_blank" rel="noreferrer noopener">{l.title}</a>{l.description && <p>{l.description}</p>}</div></li>)}</ul> : <Empty>No links yet.</Empty>)}</Load></Panel></Page>;
}
