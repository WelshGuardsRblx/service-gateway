// `npm run local` – runs the whole system on this computer with a private database in .localdb
// For trying things out only. It listens on this machine alone and is never deployed.
import http from 'node:http';
import { scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer } from 'vite';
import { openDb } from './db.mjs';
import { seedDemo } from './demo.mjs';
import { handle, UserError } from '../supabase/functions/roblox/core.js';
import { manage, tick } from '../supabase/functions/roblox/discord.js';
import { posts, stub as discord } from './discord-stub.mjs';

const fresh = !existsSync('.localdb');
const d = await openDb('.localdb');
const hash = (p, s = randomBytes(16).toString('hex')) => s + ':' + scryptSync(p, s, 32).toString('hex');
const matches = (p, h) => timingSafeEqual(Buffer.from(hash(p, h.split(':')[0])), Buffer.from(h));
if (fresh) await seedDemo(d, hash);
const sessions = new Map();
const fetcher = process.env.ROBLOX_STUB ? (await import('./roblox-stub.mjs')).stub : fetch;

const svc = (n, a) => d.rpc('service_role', null, n, a).catch((e) => { throw ['P0001', '42501'].includes(e.code) ? new UserError(e.message) : e; }), BOT = 'local';
const deliver = () => tick(svc, discord, BOT, process.env.ROBLOX_API_KEY).catch((e) => console.error('Discord:', e.message));
const routes = {
  async signup({ email, password }) {
    if (!/^\S+@\S+\.\S+$/.test(email || '') || (password || '').length < 10) throw new UserError('Enter an email and a password of at least 10 characters.');
    if ((await d.db.query('select 1 from auth.users where email = lower($1)', [email])).rows.length) throw new UserError('That email is already registered.');
    await d.db.query('insert into auth.users (email, password_hash) values (lower($1), $2)', [email, hash(password)]);
    return routes.signin({ email, password });
  },
  async signin({ email, password }) {
    const u = (await d.db.query('select * from auth.users where email = lower($1)', [email || ''])).rows[0];
    if (!u || !matches(password || '', u.password_hash)) throw new UserError('Invalid login credentials');
    const token = randomBytes(24).toString('hex'); sessions.set(token, u.id); return { token };
  },
  async signout(_, uid, token) { sessions.delete(token); return {}; },
  async password({ password }, uid) { if (!uid || (password || '').length < 10) throw new UserError('Use at least 10 characters.'); await d.db.query('update auth.users set password_hash = $1 where id = $2', [hash(password), uid]); return {}; },
  async rpc({ name, args }, uid) { const r = await d.rpc(uid ? 'authenticated' : 'anon', uid, name, args); if (!/^(list_|my_|me$)/.test(name)) deliver(); return r; },
  discord_posts: () => posts,
  select: ({ table, options }, uid) => (uid ? d.select(uid, table, options) : []),
  upload: ({ path, data, bucket }, uid) => d.as('authenticated', uid, async (tx) => { await tx.query("insert into storage.objects (bucket_id, name, local_data) values ($3, $1, $2)", [path, data, bucket]); return {}; }),
  download: ({ path }, uid) => d.as('authenticated', uid, async (tx) => { const r = (await tx.query("select local_data from storage.objects where bucket_id = 'course-files' and name = $1", [path])).rows[0]; if (!r) throw new UserError('Object not found'); return { url: r.local_data }; }),
  unupload: ({ path, bucket }, uid) => d.as('authenticated', uid, async (tx) => { await tx.query("delete from storage.objects where bucket_id = $2 and name = $1", [path, bucket]); return {}; }),
  roblox(body, uid) { if (!uid) throw new UserError('Sign in first.'); if (String(body.action).startsWith('discord_')) return manage(body, uid, svc, discord, BOT, 'http://127.0.0.1:8787/discord'); return handle(body, uid, (n, a) => d.rpc('service_role', null, n, a), fetcher, process.env.ROBLOX_API_KEY); },
};
http.createServer(async (req, res) => {
  const send = (s, b) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(b ?? null)); };
  try {
    if (req.method === 'GET' && req.url.startsWith('/local-api/image/')) { const [bucket, ...rest] = req.url.slice(17).split('/'); // pictures are public, as they are on Supabase
      const f = (await d.db.query("select local_data from storage.objects where bucket_id = $1 and bucket_id in (select id from storage.buckets where public) and name = $2", [bucket, rest.join('/')])).rows[0]; if (!f) return send(404, {});
      const [head, body] = f.local_data.split(','); res.writeHead(200, { 'Content-Type': head.slice(5).split(';')[0] }); return res.end(Buffer.from(body, 'base64'));
    }
    let raw = ''; for await (const c of req) raw += c;
    const token = (req.headers.authorization || '').slice(7), route = req.url.split('/').pop();
    if (req.method !== 'POST' || !Object.hasOwn(routes, route)) return send(404, { error: 'Not found' });
    if (token && !sessions.has(token) && route !== 'signin' && route !== 'signup') return send(401, { error: 'Session ended' });
    send(200, await routes[route](JSON.parse(raw || '{}'), sessions.get(token), token));
  } catch (e) { if (!(e instanceof UserError) && !['P0001', '42501'].includes(e.code)) console.error(e.message); send(400, { error: e.message, code: e.code }); }
}).listen(8787, '127.0.0.1');
const vite = await createServer({ mode: 'localdb' });
await vite.listen(); vite.printUrls();
console.log('\n  Demo sign-ins (this computer only), password: demo-password\n    admin@demo.test   System Administrator\n    adjutant@demo.test   Regimental Administrator\n    oc@demo.test   Officer Commanding, A Company\n    member@demo.test   Ordinary member\n    recruit@demo.test   Waiting for approval\n\n  Delete the .localdb folder to start again. Press Ctrl+C to stop.\n');
