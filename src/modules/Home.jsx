import { useState } from 'react';
import { Link } from 'react-router-dom';
import { LayoutGrid, List, Star, Trash2 } from 'lucide-react';
import { rpc, select } from '../lib/api.js';
import { Empty, Load, Page, Panel, SearchBox, date, time, useApp, useAsk, useData } from '../lib/ui.jsx';
import { visible } from './index.js';

export default function Home() {
  const app = useApp(), ask = useAsk(), { me } = app;
  const [q, setQ] = useState(''), [list, setList] = useState(() => { try { return localStorage.getItem('sg-view') === 'list'; } catch { return false; } });
  const news = useData(() => select('announcements', { order: 'created_at', desc: true, limit: 20 })), favs = useData(() => select('favourites')), marks = useData(() => select('bookmarks', { order: 'title' }));
  const view = (l) => { setList(l); try { localStorage.setItem('sg-view', l ? 'list' : 'grid'); } catch { /* not remembered */ } };
  const starred = new Set((favs.data || []).map((f) => f.app_key));
  const apps = visible(app).filter((m) => m.launcher).filter((m) => (m.tile || m.name).toLowerCase().includes(q.toLowerCase()));
  const sorted = [...apps.filter((m) => starred.has(m.key)), ...apps.filter((m) => !starred.has(m.key))];
  const star = async (k) => { try { await rpc('toggle_favourite', { p_key: k }); await favs.reload(); } catch (e) { app.toast(e.message); } };
  return (<Page title={`Welcome, ${me.account.roblox_username}`} intro={me.account.previous_sign_in ? `Last sign-in ${time(me.account.previous_sign_in)}` : 'This is your first sign-in.'}>
    {(news.data || []).filter((n) => n.priority === 'important').slice(0, 3).map((n) => <article className="notice" key={n.id}><h2>{n.title}</h2><p className="prewrap">{n.body}</p><p className="muted">{n.author_name}, {date(n.created_at)}</p></article>)}
    {!me.account.personnel_id && <div className="alert">You do not have a personnel record yet. <Link to="/applications">Apply to enlist</Link> to get started.</div>}
    <Panel title="Apps" actions={<div className="actions"><SearchBox value={q} onChange={setQ} label="Search apps" /><div className="seg" role="group" aria-label="View"><button aria-pressed={!list} onClick={() => view(false)} aria-label="Thumbnails"><LayoutGrid size={17} /></button><button aria-pressed={list} onClick={() => view(true)} aria-label="List"><List size={17} /></button></div></div>}>
      {sorted.length ? <ul className={list ? 'apps list' : 'apps'}>{sorted.map((m) => <li key={m.key}><Link to={m.path}><span className={`tile ${m.launcher}`}><m.icon size={list ? 18 : 30} aria-hidden="true" /></span><span>{m.tile || m.name}</span></Link><button className={`icon star ${starred.has(m.key) ? 'on' : ''}`} aria-pressed={starred.has(m.key)} aria-label={`Favourite ${m.tile || m.name}`} onClick={() => star(m.key)}><Star size={17} /></button></li>)}</ul> : <Empty>No apps match “{q}”.</Empty>}
    </Panel>
    <div className={me.basic ? undefined : 'cols'}>{!me.basic && <Panel title="Latest notices" actions={<Link to="/modnet/notices">All notices</Link>}><Load from={news}>{(rows) => (rows.length ? <ul className="plain">{rows.slice(0, 5).map((n) => <li key={n.id}><Link to="/modnet/notices">{n.title}</Link><span className="muted">{date(n.created_at)}</span></li>)}</ul> : <Empty>No notices yet.</Empty>)}</Load></Panel>}
      <Panel title="My bookmarks" actions={<button className="btn" onClick={() => ask({ title: 'Add a bookmark', submit: 'Add bookmark', done: 'Bookmark added.', fields: [{ name: 'p_title', label: 'Name', required: true, maxLength: 100 }, { name: 'p_url', label: 'Address', type: 'url', required: true, pattern: 'https://.*', default: 'https://' }], onSubmit: async (v) => { await rpc('add_bookmark', v); marks.reload(); } })}>Add</button>}><Load from={marks}>{(rows) => (rows.length ? <ul className="plain">{rows.map((b) => <li key={b.id}><a href={b.url} target="_blank" rel="noreferrer noopener">{b.title}</a><button className="icon" aria-label={`Remove ${b.title}`} onClick={async () => { try { await rpc('delete_bookmark', { p_id: b.id }); marks.reload(); } catch (e) { app.toast(e.message); } }}><Trash2 size={16} /></button></li>)}</ul> : <Empty>Save links here to use them on any device.</Empty>)}</Load></Panel></div>
  </Page>);
}
