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
  if (/Object not found/i.test(m)) return 'That document is no longer available.';
  if (/exceeded the maximum allowed size/i.test(m)) return 'That file is too large. The limit is 10 MB.';
  if (/mime type .* is not supported/i.test(m)) return 'Use a PDF, Word, Excel, PowerPoint, picture or text file.';
  if (/row-level security/.test(m)) return 'You do not have permission to do that.';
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
// Documents attached to course events, kept in a private store.
const TYPES = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', txt: 'text/plain', doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' };
async function put(bucket, path, body) {
  if (LOCAL) return local('upload', { bucket, path, data: await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(body); }) });
  const { error } = await sb.storage.from(bucket).upload(path, body, { contentType: body.type, cacheControl: '31536000' }); if (error) fail(error);
}
async function drop(bucket, path) { if (LOCAL) return local('unupload', { bucket, path }); const { error } = await sb.storage.from(bucket).remove([path]); if (error) fail(error); }
const publicUrl = (bucket, path) => (LOCAL ? `/local-api/image/${bucket}/${path}` : sb.storage.from(bucket).getPublicUrl(path).data.publicUrl);
/** Shrinks a chosen photo so its longest side is at most `max`. */
async function smaller(file, max) {
  let bmp; try { bmp = await createImageBitmap(file); } catch { fail({ message: 'That picture could not be opened. Use a PNG, JPG or WebP.' }); }
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = 'high'; x.drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.82));
}
/** Pictures for the top of event cards. add() stores one and returns where it was put. */
export const pictures = {
  url: (path) => publicUrl('event-images', path),
  async add(event, file) { const path = `${event}/${crypto.randomUUID()}.jpg`; await put('event-images', path, await smaller(file, 1000)); return path; },
  remove: (path) => drop('event-images', path),
};
/** Portraits for Battalion Personalities. */
export const portraits = {
  url: (path) => publicUrl('portraits', path),
  async add(file) { const path = `${crypto.randomUUID()}.jpg`; await put('portraits', path, await smaller(file, 800)); return path; },
  remove: (path) => drop('portraits', path),
};
export const files = {
  accept: Object.keys(TYPES).map((t) => '.' + t).join(','),
  /** Stores a file for an event and returns where it was put. */
  async add(event, file) {
    const ext = file.name.split('.').pop().toLowerCase(), type = TYPES[ext];
    if (!type || !file.name.includes('.')) fail({ message: 'Use a PDF, Word, Excel, PowerPoint, picture or text file.' });
    if (file.size > 10485760) fail({ message: 'That file is too large. The limit is 10 MB.' });
    const path = `${event}/${crypto.randomUUID()}.${ext}`, body = new Blob([file], { type });
    await put('course-files', path, body);
    return path;
  },
  remove: (path) => drop('course-files', path),
  /** Downloads a document, named after its title. */
  async open(path, title) {
    const name = title.replace(/[^\p{L}\p{N} ._()-]/gu, '') + '.' + path.split('.').pop(), a = document.createElement('a');
    if (LOCAL) { a.href = (await local('download', { path })).url; a.download = name; }
    else { const { data, error } = await sb.storage.from('course-files').createSignedUrl(path, 60, { download: name }); if (error) fail(error); a.href = data.signedUrl; }
    document.body.append(a); a.click(); a.remove();
  },
};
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
