import { useCallback, useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { LogOut, Menu, X } from 'lucide-react';
import { auth, configured, roblox, rpc, select } from './lib/api.js';
import { App, Avatar, Form, Modal, Page, Panel, useApp } from './lib/ui.jsx';
import { forgetBadges } from './lib/badges.jsx';
import { ThemeButton, setTheme, useThemeChoice } from './lib/theme.jsx';
import { AREAS, visible } from './modules/index.js';
import { Folder } from './modules/Home.jsx';
import { Onboarding, SignIn } from './Access.jsx';

export default function Root() {
  const [signedIn, setSignedIn] = useState(null), [recovery, setRecovery] = useState(false), [me, setMe] = useState(null), [ref, setRef] = useState(null), [err, setErr] = useState('');
  const [toast, setToast] = useState(null), [dialog, setDialog] = useState(null);
  useEffect(() => (configured ? auth.watch((s, r) => { if (!s) { sessionStorage.removeItem('sg-seen'); forgetBadges(); setMe(null); setRef(null); setDialog(null); } setSignedIn(s); setRecovery(r); }) : undefined), []);
  const reload = useCallback(async () => {
    try {
      if (!sessionStorage.getItem('sg-seen')) { await rpc('record_sign_in'); sessionStorage.setItem('sg-seen', '1'); }
      const m = await rpc('me');
      if (m.account?.status === 'approved') { const [units, ranks, appointments, courses, medals] = await Promise.all([select('units', { order: 'name' }), select('ranks', { order: 'grade' }), select('appointments', { order: 'seniority', desc: true }), select('courses', { order: 'name' }), select('medals', { order: 'sort' })]); setRef({ units, ranks, appointments, courses, medals }); }
      setMe(m); setErr(''); document.title = m.settings.site_name;
    } catch (e) { setErr(e.message); }
  }, []);
  useEffect(() => { if (signedIn) reload(); }, [signedIn, reload]);
  useEffect(() => { if (toast) { const t = setTimeout(() => setToast(null), 4500); return () => clearTimeout(t); } }, [toast]);

  if (!configured) return <div className="gate"><div className="gate-card"><h1>Setup needed</h1><p>This copy is not connected to a database yet. Follow the README to add the Supabase address and key, then deploy again.</p></div></div>;
  if (signedIn === null) return <p className="muted pad">Loading…</p>;
  if (!signedIn) return <SignIn />;
  if (recovery) return <div className="gate"><div className="gate-card"><h1>Choose a new password</h1><Form submit="Save password" fields={[{ name: 'p', label: 'New password', type: 'password', required: true, minLength: 10, autoComplete: 'new-password', help: 'At least 10 characters. Do not use your Roblox password.' }]} onSubmit={async ({ p }) => { await auth.setPassword(p); setRecovery(false); }} /></div></div>;
  if (!me) return <div className="pad">{err ? <div className="alert bad" role="alert">{err} <button className="link" onClick={reload}>Try again</button> <button className="link" onClick={auth.signOut}>Sign out</button></div> : <p className="muted">Loading…</p>}</div>;
  if (me.account?.status !== 'approved') return <Onboarding me={me} reload={reload} />;

  const p = me.permissions, sys = 'system.manage' in p;
  const ctx = { me, ref, reload, sys, can: (k) => sys || k in p, canAll: (k) => sys || p[k] === true, toast: setToast,
    ask: (d) => setDialog({ ...d, key: Date.now() }) };
  return (<App.Provider value={ctx}><Shell />
    {dialog && <Modal key={dialog.key} title={dialog.title} wide={dialog.wide} onClose={() => setDialog(null)}>{dialog.text && <p>{dialog.text}</p>}<Form fields={dialog.fields || []} initial={dialog.initial} submit={dialog.submit} danger={dialog.danger} onSubmit={async (v) => { await dialog.onSubmit(v); setDialog(null); setToast(dialog.done || 'Saved.'); }} /></Modal>}
    <div className="toast-area" role="status">{toast && <div className="toast">{toast}</div>}</div>
  </App.Provider>);
}

function Shell() {
  const app = useApp(), { me } = app, [open, setOpen] = useState(false), loc = useLocation();
  useEffect(() => { setOpen(false); window.scrollTo(0, 0); }, [loc.pathname]);
  const mine = visible(app);
  return (<div className="shell">
    <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main').focus(); }}>Skip to content</a>
    <div className="topbar"><button className="icon" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Menu">{open ? <X /> : <Menu />}</button><strong>{me.settings.site_name}</strong></div>
    <aside className={open ? 'open' : ''}>
      <div className="brand"><img src="./icon.svg" alt="" width="36" height="36" /><div><strong>{me.settings.site_name}</strong><span>{me.settings.group_name}</span></div></div>
      <nav aria-label="Main">{AREAS.map((a) => { const list = mine.filter((m) => m.area === a && !m.hidden); return list.length > 0 && <div key={a}><h2>{a}</h2>{list.map((m) => <NavLink key={m.key} to={m.path} end={m.path === '/' || m.path === '/admin'}><m.icon size={18} aria-hidden="true" />{m.name}</NavLink>)}</div>; })}</nav>
      <div className="whoami"><Avatar src={me.account.avatar_url} name={me.account.roblox_username} /><div><strong>{me.account.roblox_username}</strong><NavLink to="/account">My account</NavLink></div><ThemeButton /><button className="icon" onClick={auth.signOut} aria-label="Sign out" title="Sign out"><LogOut size={18} /></button></div>
    </aside>
    <main id="main" tabIndex={-1}><div className="content"><Routes>
      {mine.flatMap((m) => [m, ...(m.extra || [])].map((r) => <Route key={r.path} path={r.path} element={<r.page />} />))}
      <Route path="/apps/:key" element={<Folder />} /><Route path="/account" element={<Account />} /><Route path="*" element={<Navigate to="/" replace />} />
    </Routes></div><footer>{me.settings.group_name}. A fan-made Roblox group, not affiliated with or endorsed by the Ministry of Defence, the British Armed Forces or Roblox.</footer></main>
  </div>);
}

function Account() {
  const theme = useThemeChoice(), { me, reload, toast } = useApp(), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  return <Page title="My account"><Panel title="Roblox profile" actions={<button className="btn" disabled={busy} onClick={async () => { setBusy(true); setErr(''); try { await roblox('refresh'); await reload(); toast('Profile updated from Roblox.'); } catch (e) { setErr(e.message); } setBusy(false); }}>{busy ? 'Updating…' : 'Update from Roblox'}</button>}>
    <div className="person"><Avatar src={me.account.avatar_url} name={me.account.roblox_username} size={56} /><div><strong>{me.account.roblox_username}</strong><br /><span className="muted">User ID {me.account.roblox_id}</span></div></div>{err && <div className="alert bad" role="alert">{err}</div>}</Panel>
    <Panel title="Access">{me.roles.length ? <ul>{me.roles.map((r, i) => <li key={i}>{r.name}, {r.unit || 'whole organisation'}</li>)}</ul> : <p>Member</p>}</Panel>
    <Panel title="Appearance"><div className="field"><label htmlFor="theme">Colours</label><select id="theme" value={theme} onChange={(e) => setTheme(e.target.value)}><option value="device">Same as my device</option><option value="light">Light</option><option value="dark">Dark</option></select><p className="help">Remembered on this device only.</p></div></Panel>
    <Panel title="Discord messages"><label className="check"><input type="checkbox" checked={me.account.discord_dms} disabled={busy} onChange={async (e) => { const on = e.target.checked; setBusy(true); try { await rpc('set_my_discord_dms', { p_on: on }); await reload(); toast(on ? 'Discord messages turned on.' : 'Discord messages turned off.'); } catch (x) { setErr(x.message); } setBusy(false); }} />Message me on Discord when my record, a request or an application changes</label><p className="help">You need to have signed in with Discord, and to allow direct messages from members of the server.</p></Panel>
    <Panel title="Change password"><Form key={me.account.user_id} submit="Change password" fields={[{ name: 'p', label: 'New password', type: 'password', required: true, minLength: 10, autoComplete: 'new-password', help: 'At least 10 characters. Do not use your Roblox password.' }]} onSubmit={async ({ p }) => { await auth.setPassword(p); toast('Password changed.'); }} /></Panel></Page>;
}
