import { useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { LayoutGrid, List, Star, Trash2 } from 'lucide-react';
import { rpc, select } from '../lib/api.js';
import { Empty, Load, Page, Panel, SearchBox, date, time, useApp, useAsk, useData } from '../lib/ui.jsx';
import { FOLDERS, visible } from './index.js';

const title = (m) => m.tile || m.name;
const toggle = async (app, favs, k) => { try { await rpc('toggle_favourite', { p_key: k }); await favs.reload(); } catch (e) { app.toast(e.message); } };
const Tiles = ({ apps, list, starred, star }) => <ul className={list ? 'apps list' : 'apps'}>{apps.map((m) => <li key={m.key}><Link to={m.path}><span className={`tile ${m.launcher}`}><m.icon size={list ? 18 : 30} aria-hidden="true" /></span><span>{title(m)}</span></Link><button className={`icon star ${starred.has(m.key) ? 'on' : ''}`} aria-pressed={starred.has(m.key)} aria-label={`Favourite ${title(m)}`} onClick={() => star(m.key)}><Star size={17} /></button></li>)}</ul>;

function useView() {
  const [list, set] = useState(() => { try { return localStorage.getItem('sg-view') === 'list'; } catch { return false; } });
  return [list, (l) => { set(l); try { localStorage.setItem('sg-view', l ? 'list' : 'grid'); } catch { /* not remembered */ } }];
}
const ViewButtons = ({ list, view }) => <div className="seg" role="group" aria-label="View"><button aria-pressed={!list} onClick={() => view(false)} aria-label="Thumbnails"><LayoutGrid size={17} /></button><button aria-pressed={list} onClick={() => view(true)} aria-label="List"><List size={17} /></button></div>;

/** Everything in one folder. Staff tools sit under their own heading when a folder has both. */
export function Folder() {
  const app = useApp(), [list, view] = useView(), { key } = useParams(), f = FOLDERS.find((x) => x.key === key), favs = useData(() => select('favourites')), apps = visible(app).filter((m) => m.launcher && m.folder === key);
  if (!f || !apps.length) return <Navigate to="/" replace />;
  const own = apps.filter((m) => m.area !== 'Administration'), staff = apps.filter((m) => m.area === 'Administration'), tiles = { list, starred: new Set((favs.data || []).map((x) => x.app_key)), star: (k) => toggle(app, favs, k) };
  return <Page title={f.name} intro={<><Link to="/">Home</Link>. {f.about}.</>} actions={<ViewButtons list={list} view={view} />}>{own.length > 0 && <Panel title={staff.length ? 'For you' : 'Apps'}><Tiles apps={own} {...tiles} /></Panel>}{staff.length > 0 && <Panel title={own.length ? 'For staff' : 'Apps'}><Tiles apps={staff} {...tiles} /></Panel>}</Page>;
}

export default function Home() {
  const app = useApp(), ask = useAsk(), { me } = app;
  const [q, setQ] = useState(''), [list, view] = useView();
  const news = useData(() => select('announcements', { order: 'created_at', desc: true, limit: 20 })), favs = useData(() => select('favourites')), marks = useData(() => select('bookmarks', { order: 'title' }));
  const apps = visible(app).filter((m) => m.launcher), found = q.trim() ? apps.filter((m) => title(m).toLowerCase().includes(q.trim().toLowerCase())) : null;
  const starred = new Set((favs.data || []).map((f) => f.app_key)), mine = apps.filter((m) => starred.has(m.key));
  const tiles = { list, starred, star: (k) => toggle(app, favs, k) };
  return (<Page title={`Welcome, ${me.account.roblox_username}`} intro={me.account.previous_sign_in ? `Last sign-in ${time(me.account.previous_sign_in)}` : 'This is your first sign-in.'}>
    {(news.data || []).filter((n) => n.priority === 'important').slice(0, 3).map((n) => <article className="notice" key={n.id}><h2>{n.title}</h2><p className="prewrap">{n.body}</p><p className="muted">{n.author_name}, {date(n.created_at)}</p></article>)}
    {!me.account.personnel_id && <div className="alert">You do not have a personnel record yet. <Link to="/applications">Apply to enlist</Link> to get started.</div>}
    <Panel title="Apps" actions={<div className="actions"><SearchBox value={q} onChange={setQ} label="Search apps" />{(found || mine.length > 0) && <ViewButtons list={list} view={view} />}</div>}>
      {found ? (found.length ? <Tiles apps={found} {...tiles} /> : <Empty>No apps match “{q}”.</Empty>) : <>
        {mine.length > 0 && <><h3 className="apps-title">Favourites</h3><Tiles apps={mine} {...tiles} /><h3 className="apps-title">All apps</h3></>}
        <ul className="folders">{FOLDERS.map((f) => ({ ...f, n: apps.filter((m) => m.folder === f.key).length })).filter((f) => f.n).map((f) => <li key={f.key}><Link to={`/apps/${f.key}`}><span className={`tile ${f.colour}`}><f.icon size={28} aria-hidden="true" /></span><span className="grow"><strong>{f.name}</strong><span className="muted">{f.about}</span></span><span className="count">{f.n}<span className="sr"> {f.n === 1 ? 'app' : 'apps'}</span></span></Link></li>)}</ul></>}
    </Panel>
    <div className={me.basic ? undefined : 'cols'}>{!me.basic && <Panel title="Latest notices" actions={<Link to="/modnet/notices">All notices</Link>}><Load from={news}>{(rows) => (rows.length ? <ul className="plain">{rows.slice(0, 5).map((n) => <li key={n.id}><Link to="/modnet/notices">{n.title}</Link><span className="muted">{date(n.created_at)}</span></li>)}</ul> : <Empty>No notices yet.</Empty>)}</Load></Panel>}
      <Panel title="My bookmarks" actions={<button className="btn" onClick={() => ask({ title: 'Add a bookmark', submit: 'Add bookmark', done: 'Bookmark added.', fields: [{ name: 'p_title', label: 'Name', required: true, maxLength: 100 }, { name: 'p_url', label: 'Address', type: 'url', required: true, pattern: 'https://.*', default: 'https://' }], onSubmit: async (v) => { await rpc('add_bookmark', v); marks.reload(); } })}>Add</button>}><Load from={marks}>{(rows) => (rows.length ? <ul className="plain">{rows.map((b) => <li key={b.id}><a href={b.url} target="_blank" rel="noreferrer noopener">{b.title}</a><button className="icon" aria-label={`Remove ${b.title}`} onClick={async () => { try { await rpc('delete_bookmark', { p_id: b.id }); marks.reload(); } catch (e) { app.toast(e.message); } }}><Trash2 size={16} /></button></li>)}</ul> : <Empty>Save links here to use them on any device.</Empty>)}</Load></Panel></div>
  </Page>);
}
