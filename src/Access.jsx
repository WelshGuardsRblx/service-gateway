import { useState } from 'react';
import { auth, roblox, rpc } from './lib/api.js';
import { ThemeButton } from './lib/theme.jsx';
import { Avatar, Form } from './lib/ui.jsx';

const Gate = ({ children }) => (<div className="gate"><ThemeButton className="gate-theme" /><div className="gate-card"><div className="gate-brand"><img src="./icon.svg" alt="" width="44" height="44" /><span>Service Gateway<small>Roblox group personnel system</small></span></div>{children}</div>
  <p className="gate-note">A fan-made Roblox community site. Not a government website and not affiliated with the Ministry of Defence, the British Armed Forces or Roblox. Never enter real service details here.</p></div>);
const email = { name: 'email', label: 'Email', type: 'email', required: true, autoComplete: 'email' };

// If Discord sign-in is cancelled or fails, the reason comes back in the address.
function returnError() {
  const q = [location.search, location.hash.replace(/^#\/?/, '?')].map((x) => new URLSearchParams(x)).find((x) => x.get('error'));
  if (!q) return '';
  if (q.get('error') === 'access_denied') return 'Discord sign-in was cancelled.';
  return /email/i.test(q.get('error_description') || '') ? 'Discord did not share a verified email address. Verify your email in Discord, then try again.' : 'Discord sign-in did not work. Try again, or tell an administrator.';
}
function Discord() {
  const [err, setErr] = useState(returnError), [busy, setBusy] = useState(false);
  if (!auth.hasDiscord) return null;
  return (<><button className="btn discord" disabled={busy} onClick={async () => { setBusy(true); setErr(''); try { await auth.signInDiscord(); } catch (e) { setErr(e.message); setBusy(false); } }}>{busy ? 'Opening Discord…' : 'Continue with Discord'}</button>{err && <div className="alert bad" role="alert">{err}</div>}<p className="or"><span>or use email</span></p></>);
}

export function SignIn() {
  const [mode, setMode] = useState('in'), [sent, setSent] = useState('');
  if (sent) return <Gate><h1>Check your email</h1><p>{sent}</p><button className="btn" onClick={() => { setSent(''); setMode('in'); }}>Back to sign in</button></Gate>;
  if (mode === 'reset') return <Gate><h1>Reset password</h1><Form key="r" fields={[email]} submit="Send reset link" onSubmit={async (v) => { await auth.sendReset(v.email); setSent('If that address has an account, a reset link is on its way. Open it in this browser.'); }} /><button className="link" onClick={() => setMode('in')}>Back to sign in</button></Gate>;
  if (mode === 'up') return <Gate><h1>Create an account</h1><Discord /><Form key="u" submit="Continue" fields={[email, { name: 'password', label: 'Password', type: 'password', required: true, minLength: 10, autoComplete: 'new-password', help: 'At least 10 characters. Do not use your Roblox password.' }]} onSubmit={async (v) => { if (await auth.signUp(v.email, v.password)) setSent('Confirm your email address, then come back and sign in to continue.'); }} /><p>Already registered? <button className="link" onClick={() => setMode('in')}>Sign in</button></p></Gate>;
  return <Gate><h1>Sign in</h1><Discord /><Form key="i" submit="Sign in" fields={[email, { name: 'password', label: 'Password', type: 'password', required: true, autoComplete: 'current-password' }]} onSubmit={(v) => auth.signIn(v.email, v.password)} /><p><button className="link" onClick={() => setMode('reset')}>Forgotten your password?</button></p><p>New here? <button className="link" onClick={() => setMode('up')}>Create an account</button></p></Gate>;
}

export function Onboarding({ me, reload }) {
  const a = me.account, [user, setUser] = useState(null), [again, setAgain] = useState(false), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const out = <p><button className="link" onClick={auth.signOut}>Sign out</button></p>;
  if (a && a.status === 'unverified' && !again) return (<Gate><h1>Prove the account is yours</h1><p>Put this phrase in the <strong>About</strong> section of <strong>{a.roblox_username}</strong>’s Roblox profile, save it, then press the button below.</p>{a.admin_message && <><p>An administrator said:</p><blockquote>{a.admin_message}</blockquote></>}<p className="phrase">{a.verify_code}</p><p className="muted">Keep it there until you are told it has been checked. If your profile lets you choose who sees your bio, set it to Everyone until then. We never ask for your Roblox password.</p>
    {err && <div className="alert bad" role="alert">{err}</div>}<button className="btn primary" disabled={busy} onClick={async () => { setBusy(true); setErr(''); try { await roblox('verify'); await reload(); } catch (e) { setErr(e.message); } setBusy(false); }}>{busy ? 'Checking…' : 'I have added the phrase'}</button><p><button className="link" onClick={() => setAgain(true)}>Use a different Roblox account</button></p>{out}</Gate>);
  if (!a || again) {
    if (!me.settings.registration_open) return <Gate><h1>Registration is closed</h1><p>New registrations are not being accepted at the moment.</p>{out}</Gate>;
    if (!user) return <Gate><h1>Link your Roblox account</h1><Form key="find" submit="Find my account" fields={[{ name: 'username', label: 'Roblox username', required: true, minLength: 3, maxLength: 20 }]} onSubmit={async (v) => setUser(await roblox('lookup', v))} />{out}</Gate>;
    return <Gate><h1>Is this you?</h1><div className="person"><Avatar src={user.avatar} name={user.username} size={64} /><div><strong>{user.username}</strong><br /><span className="muted">User ID {user.id}</span></div></div><Form key="confirm" submit="Yes, continue" fields={[{ name: 'message', label: 'Message to the administrators', type: 'textarea', max: 2000, help: 'For example, who invited you or your current rank. Do not include personal details.' }]} onSubmit={async (v) => { await roblox('begin', { username: user.username, robloxId: user.id, message: v.message }); setAgain(false); setUser(null); await reload(); }} /><p><button className="link" onClick={() => setUser(null)}>No, search again</button></p>{out}</Gate>;
  }
  const refresh = <p><button className="btn" onClick={reload}>Check again</button></p>;
  if (a.status === 'pending') return <Gate><h1>Waiting for approval</h1>{a.verified_at ? <p>Your Roblox account is verified, so you can remove the phrase. An administrator will review your registration before you can get in.</p> : <><p>An administrator will look for this phrase on your Roblox profile. <strong>Leave it there until you are approved.</strong></p><p className="phrase">{a.verify_code}</p></>}{refresh}{out}</Gate>;
  if (a.status === 'info_requested') return <Gate><h1>More information needed</h1><p>An administrator asked:</p><blockquote>{a.admin_message}</blockquote><Form submit="Send reply" fields={[{ name: 'm', label: 'Your reply', type: 'textarea', required: true, max: 2000 }]} onSubmit={async ({ m }) => { await rpc('reply_registration', { p_message: m }); await reload(); }} />{out}</Gate>;
  if (a.status === 'discharged') return <Gate><h1>You have been discharged</h1><p>Your access to this site has ended. Your service history and training have been kept, and will come back with you if you rejoin.</p>{me.settings.registration_open ? <Form submit="Ask to rejoin" fields={[{ name: 'm', label: 'Message to the administrators', type: 'textarea', max: 2000, blank: '' }]} onSubmit={async ({ m }) => { await rpc('request_rejoin', { p_message: m }); await reload(); }} /> : <p>New requests are not being accepted at the moment.</p>}{out}</Gate>;
  return <Gate><h1>{a.status === 'suspended' ? 'Account suspended' : 'Registration declined'}</h1>{a.admin_message && <><p>Reason given:</p><blockquote>{a.admin_message}</blockquote></>}<p>Contact your administrators if you think this is a mistake.</p>{refresh}{out}</Gate>;
}
