// The Discord bot. It has no program running all the time: Discord calls it when a button is pressed,
// and the database calls it when there is something to post. Used by index.ts and by local mode.
import { UserError, checkGroup } from './core.js';

const API = 'https://discord.com/api/v10', QUIET = { parse: [] }; // nobody is ever pinged
const headers = (token) => ({ Authorization: `Bot ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'DiscordBot (https://github.com/WelshGuardsRblx/service-gateway, 1)' });

class DiscordError extends UserError { constructor(message, status, wait) { super(message); this.status = status; this.wait = wait; } }
async function call(token, fetcher, method, path, body) {
  if (!token) throw new DiscordError('Add the DISCORD_BOT_TOKEN secret in Supabase first.', 401);
  let r; try { r = await fetcher(API + path, { method, headers: headers(token), body: body && JSON.stringify(body), signal: AbortSignal.timeout(10000) }); } catch { throw new DiscordError('Discord is not responding.', 0); }
  const b = await r.json().catch(() => null);
  if (r.ok) return b;
  if (r.status === 429) throw new DiscordError('Discord asked the bot to slow down.', 429, Math.ceil(b?.retry_after || 5));
  if (r.status === 401) throw new DiscordError('Discord did not accept the bot token. Reset it in the Developer Portal and save the new one in Supabase.', 401);
  if (r.status === 403) throw new DiscordError('The bot cannot post in that channel. Allow it View Channel and Send Messages there.', 403);
  if (r.status === 404) throw new DiscordError('That channel or message no longer exists.', 404);
  throw new DiscordError(`Discord refused the request (${r.status}${b?.message ? `: ${b.message}` : ''}).`, r.status);
}

// Names such as big_john_ must not turn into italics.
const plain = (v) => String(v).replace(/([\\*_~`|[\]])/g, '\\$1');
/** Fills in a format. Every value is plain text, and long ones are cut so the message always fits. */
export function write(template, fields) {
  // A line about something that does not apply, such as an expiry date, is left out.
  const text = template.split('\n').filter((line) => !['expires', 'details'].some((k) => line.includes(`{${k}}`) && !String(fields[k] ?? '').trim())).map((line) => {
    const quote = line.match(/^>\s?/)?.[0] || '';
    return line.replace(/\{(\w+)\}/g, (_, k) => { const v = String(fields[k] ?? '').trim() || 'None'; return (k === 'link' ? v : plain(v.length > 500 ? v.slice(0, 497) + '...' : v)).replace(/\r?\n/g, '\n' + quote); });
  }).join('\n');
  const end = fields.footer ? `\n**${plain(fields.footer).slice(0, 400)}**` : '';
  return text.slice(0, 1990 - end.length) + end;
}
const button = (style, label, id) => ({ type: 2, style, label, custom_id: id });
export function message({ template, fields, ref }) {
  const s = fields.buttons;
  return { content: write(template, fields), allowed_mentions: QUIET, components: s ? [{ type: 1, components: [button(3, s === 'oc' ? 'Support' : 'Approve', `dr:${ref}:${s}:y`), button(4, 'Deny', `dr:${ref}:${s}:n`)] }] : [] };
}

/** Delivers everything waiting. */
export async function flush(rpc, fetcher, token) {
  let sent = 0;
  for (let round = 0; round < 6; round++) {
    const items = await rpc('svc_discord_claim', { p_limit: 8 }); if (!items.length) return sent;
    let stop = 0, because = '';
    for (const m of items) {
      if (stop) { await rpc('svc_discord_retry', { p_id: m.id, p_error: because, p_wait: stop, p_counts: false }); continue; }
      try {
        const body = message(m), r = m.message ? await call(token, fetcher, 'PATCH', `/channels/${m.channel}/messages/${m.message}`, body) : await call(token, fetcher, 'POST', `/channels/${m.channel}/messages`, body);
        await rpc('svc_discord_done', { p_id: m.id, p_channel: m.channel, p_message: r?.id || null }); sent++;
      } catch (e) {
        if (!(e instanceof DiscordError)) throw e;
        if (e.status === 404 && m.message) { await rpc('svc_discord_done', { p_id: m.id, p_channel: m.channel, p_message: null }); continue; } // someone deleted the message
        if (e.status === 429) { stop = e.wait; because = e.message; }
        await rpc('svc_discord_retry', { p_id: m.id, p_error: e.message, p_wait: e.wait || 60, p_counts: e.status !== 429 });
      }
    }
    if (stop) return sent;
  }
  return sent;
}
/** One private message holding everything that is new for that person. */
export function letter({ server, site, lines }) {
  const link = (path) => `<${site}#${path}>`, end = `\n-# You can turn these messages off in your account: ${link('/account')}`;
  // Lines that go to the same page share one link.
  const pages = new Map(); for (const l of lines) pages.set(l.path, [...(pages.get(l.path) || []), plain(l.body)]);
  const text = [`**${plain(server)}**`, ...[...pages].map(([path, all]) => `${all.join('\n')}\n${link(path)}`)].join('\n\n');
  return { content: (text.length + end.length > 1990 ? `**${plain(server)}**\n\nThere are ${lines.length} updates for you.\n${link('/')}` : text) + end, allowed_mentions: QUIET };
}
/** Delivers private messages. Someone who blocks messages from the server simply does not get them. */
export async function flushDms(rpc, fetcher, token) {
  let sent = 0;
  for (let round = 0; round < 6; round++) {
    const batch = await rpc('svc_discord_dm_claim', { p_limit: 8 }); if (!batch.length) return sent;
    let stop = 0;
    for (const m of batch) {
      if (stop) { await rpc('svc_discord_dm_retry', { p_ids: m.ids, p_wait: stop, p_counts: false }); continue; }
      try {
        const room = await call(token, fetcher, 'POST', '/users/@me/channels', { recipient_id: m.to });
        await call(token, fetcher, 'POST', `/channels/${room.id}/messages`, letter(m)); await rpc('svc_discord_dm_done', { p_ids: m.ids }); sent++;
      } catch (e) {
        if (!(e instanceof DiscordError)) throw e;
        if ([400, 403, 404].includes(e.status)) { await rpc('svc_discord_dm_done', { p_ids: m.ids }); continue; }
        if (e.status === 429) stop = e.wait;
        await rpc('svc_discord_dm_retry', { p_ids: m.ids, p_wait: e.wait || 60, p_counts: e.status !== 429 });
      }
    }
    if (stop) return sent;
  }
  return sent;
}
/** Called by the database whenever something is queued, and every five minutes. Safe for anyone to call: it only delivers what is already waiting. */
export async function tick(rpc, fetcher, token, robloxKey) {
  if (!(await rpc('svc_discord_config', {})).connected_at) return;
  await flush(rpc, fetcher, token); await flushDms(rpc, fetcher, token);
  if (await rpc('svc_group_due', {})) { try { await checkGroup(rpc, null, robloxKey, fetcher); } catch (e) { if (!(e instanceof UserError)) throw e; console.warn('Group check:', e.message); } await flush(rpc, fetcher, token); }
}

const bytes = (hex) => (/^([0-9a-f]{2})+$/i.test(hex || '') ? Uint8Array.from(hex.match(/../g), (x) => parseInt(x, 16)) : new Uint8Array());
async function genuine(publicKey, signature, timestamp, body) {
  try { const key = await crypto.subtle.importKey('raw', bytes(publicKey), { name: 'Ed25519' }, false, ['verify']); return await crypto.subtle.verify('Ed25519', key, bytes(signature), new TextEncoder().encode(timestamp + body)); } catch { return false; }
}
const TYPES = [['honourable', 'Honourable'], ['dishonourable', 'Dishonourable'], ['other', 'Other']];
const box = (label, component) => ({ type: 18, label, component });
const whisper = (content) => ({ type: 4, data: { content, flags: 64, allowed_mentions: QUIET } });
/** Answers a button press or a filled-in form. Returns null if the request did not really come from Discord. */
export async function interact(body, signature, timestamp, rpc) {
  const { public_key: key } = await rpc('svc_discord_config', {});
  if (!(await genuine(key, signature, timestamp, body))) return null;
  const i = JSON.parse(body); if (i.type === 1) return { type: 1 };
  const [what, ref, stage, answer] = String(i.data?.custom_id || '').split(':'), who = i.member?.user?.id || i.user?.id;
  if (what !== 'dr' || !['oc', 'co'].includes(stage) || !/^\d+$/.test(ref) || !['y', 'n'].includes(answer)) return whisper('That button no longer works.');
  const yes = answer === 'y';
  try {
    if (i.type === 3) {
      const q = await rpc('svc_discord_press', { p_discord: who, p_id: Number(ref), p_stage: stage });
      const note = (label, required) => box(label, { type: 4, custom_id: 'note', style: 2, required, max_length: 1000 });
      return { type: 9, data: { custom_id: i.data.custom_id, title: `${yes ? (stage === 'oc' ? 'Support' : 'Approve') : 'Deny'}: ${q.name}`.slice(0, 45), components: yes
        ? [box('Type of discharge', { type: 3, custom_id: 'type', required: true, options: TYPES.map(([value, label]) => ({ value, label, default: value === q.type })) }), note(stage === 'oc' ? 'Your recommendation' : 'Note', stage === 'oc')] : [note('Reason', true)] } };
    }
    if (i.type === 5) {
      const got = Object.fromEntries((i.data.components || []).map((c) => c.component).filter(Boolean).map((c) => [c.custom_id, c.value ?? c.values?.[0]]));
      return { type: 7, data: message(await rpc('svc_discord_decide', { p_discord: who, p_id: Number(ref), p_stage: stage, p_yes: yes, p_note: got.note || '', p_type: yes ? got.type || null : null })) };
    }
    return whisper('That is not something this bot can do.');
  } catch (e) { if (e instanceof UserError) return whisper(e.message); throw e; }
}

/** The buttons on the website's Discord page. */
export async function manage({ action, ...input }, userId, rpc, fetcher, token, functionUrl) {
  if (!(await rpc('svc_is_sysadmin', { p_user: userId }))) throw new UserError('You do not have permission to do that.');
  const get = (path) => call(token, fetcher, 'GET', path);
  if (action === 'discord_connect') {
    const app = await get('/applications/@me'), guilds = await get('/users/@me/guilds');
    if (!guilds.length) throw new UserError('The bot is not in a Discord server yet. Add it to yours first.');
    const g = guilds.length === 1 ? guilds[0] : guilds.find((x) => x.id === input.guild);
    if (!g) return { choose: guilds.map((x) => ({ id: x.id, name: x.name })) };
    const site = String(input.site || ''); if (!/^https?:\/\/[^\s#?]+\/$/.test(site)) throw new UserError('Refresh the page and try again.');
    // The key has to be saved first, because Discord checks the address straight away.
    await rpc('svc_discord_connect', { p_guild: g.id, p_name: g.name, p_key: app.verify_key, p_function: functionUrl, p_site: site });
    await call(token, fetcher, 'PATCH', '/applications/@me', { interactions_endpoint_url: functionUrl });
    return { guild: g.name };
  }
  const { guild_id: guild, connected_at: on } = await rpc('svc_discord_config', {});
  if (!on) throw new UserError('Connect the bot first.');
  if (action === 'discord_channels') {
    const all = await get(`/guilds/${guild}/channels`), name = Object.fromEntries(all.map((c) => [c.id, c.name]));
    return all.filter((c) => [0, 5].includes(c.type)).sort((a, b) => a.position - b.position).map((c) => ({ id: c.id, name: c.name, group: name[c.parent_id] || '' }));
  }
  if (action === 'discord_test') {
    const list = await get(`/guilds/${guild}/channels`), c = list.find((x) => x.id === input.channel); if (!c) throw new UserError('Choose a channel first.');
    const sample = Object.fromEntries((input.words || []).slice(0, 20).map((w) => [w, w === 'link' ? 'https://example.com' : `example ${w}`]));
    await call(token, fetcher, 'POST', `/channels/${c.id}/messages`, { content: write(String(input.template || '').slice(0, 1500), { ...sample, footer: 'This is a test. Nothing has happened.' }), allowed_mentions: QUIET });
    return { ok: true };
  }
  if (action === 'discord_send') return { sent: (await flush(rpc, fetcher, token)) + (await flushDms(rpc, fetcher, token)) };
  throw new UserError('Unknown request.');
}
