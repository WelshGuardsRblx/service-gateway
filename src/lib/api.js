// The only file that talks to the back end. Pages use select(), rpc(), roblox() and auth.
import { createClient } from '@supabase/supabase-js';
const LOCAL = import.meta.env.MODE === 'localdb';
const { VITE_SUPABASE_URL: url, VITE_SUPABASE_KEY: key } = import.meta.env;
export const configured = LOCAL || Boolean(url && key);
const sb = !LOCAL && configured ? createClient(url, key, { auth: { flowType: 'pkce' } }) : null;

const friendly = (e) => {
  const m = e?.message || String(e);
  if (/duplicate key/.test(m)) return 'Something with those details already exists.';
  if (/violates foreign key/.test(m)) return 'This is still in use. Move or remove what depends on it first.';
  if (/violates check constraint "(\w+)"/.test(m)) return /url/.test(m) ? 'Links must start with https://' : 'One of those values is too short, too long or not allowed.';
  if (/not-null/.test(m)) return 'Fill in all the required fields.';
  if (/Invalid login credentials/i.test(m)) return 'That email and password do not match.';
  if (/Failed to fetch|NetworkError/i.test(m)) return 'Could not reach the server. Check your connection.';
  return m;
};
const fail = (e) => { throw new Error(friendly(e)); };

// ── Local mode ──
let token = LOCAL ? sessionStorage.getItem('sg-token') : null, listener = () => {};
const setToken = (t) => { token = t; t ? sessionStorage.setItem('sg-token', t) : sessionStorage.removeItem('sg-token'); listener(Boolean(t)); };
async function local(route, body) {
  const r = await fetch('/local-api/' + route, { method: 'POST', headers: token ? { Authorization: 'Bearer ' + token } : {}, body: JSON.stringify(body || {}) }).catch(fail);
  const j = await r.json(); if (r.status === 401) setToken(null); if (!r.ok) fail({ message: j.error }); return j;
}

export async function rpc(name, args = {}) {
  if (LOCAL) return local('rpc', { name, args });
  const { data, error } = await sb.rpc(name, args); if (error) fail(error); return data;
}
export async function select(table, options = {}) {
  if (LOCAL) return local('select', { table, options });
  let q = sb.from(table).select('*');
  for (const [k, v] of Object.entries(options.eq || {})) q = q.eq(k, v);
  if (options.order) q = q.order(options.order, { ascending: !options.desc });
  const { data, error } = await q.limit(options.limit || 1000); if (error) fail(error); return data;
}
export async function roblox(action, input = {}) {
  if (LOCAL) return local('roblox', { action, ...input });
  const { data, error } = await sb.functions.invoke('roblox', { body: { action, ...input } });
  if (error) { const b = await error.context?.json?.().catch(() => null); fail({ message: b?.error || 'The Roblox service could not be reached.' }); }
  return data;
}
const redirectTo = () => location.origin + location.pathname;
export const auth = {
  /** cb(signedIn, isPasswordRecovery) */
  watch(cb) {
    if (LOCAL) { listener = (s) => cb(s, false); cb(Boolean(token), false); return () => {}; }
    let last; // token refreshes should not reload the page
    const { data } = sb.auth.onAuthStateChange((ev, s) => { const now = s?.user?.id || null; if (ev === 'PASSWORD_RECOVERY') setTimeout(() => cb(true, true)); else if (now !== last) setTimeout(() => cb(Boolean(s), false)); last = now; });
    return () => data.subscription.unsubscribe();
  },
  async signIn(email, password) {
    if (LOCAL) setToken((await local('signin', { email, password })).token);
    else { const { error } = await sb.auth.signInWithPassword({ email, password }); if (error) fail(error); }
  },
  hasDiscord: !LOCAL,
  /** Leaves the site for Discord, which sends the person back signed in. */
  async signInDiscord() { const { error } = await sb.auth.signInWithOAuth({ provider: 'discord', options: { redirectTo: redirectTo() } }); if (error) fail(error); },
  /** Returns true if the person must confirm their email before signing in. */
  async signUp(email, password) {
    if (LOCAL) { setToken((await local('signup', { email, password })).token); return false; }
    const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: redirectTo() } }); if (error) fail(error); return !data.session;
  },
  async signOut() { if (LOCAL) { await local('signout').catch(() => {}); setToken(null); } else await sb.auth.signOut(); },
  async sendReset(email) { if (LOCAL) throw new Error('Password emails are not available in local mode.'); const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: redirectTo() }); if (error) fail(error); },
  async setPassword(password) { if (LOCAL) return local('password', { password }); const { error } = await sb.auth.updateUser({ password }); if (error) fail(error); },
};
