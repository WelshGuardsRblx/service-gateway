// Roblox lookups and ownership checks. Used by the hosted function (index.ts) and by local mode.
const WORDS = 'apple anchor autumn badge basket bridge candle castle cedar cloud copper coral dawn delta eagle ember falcon fern field flint forest garden granite harbour hazel horizon island ivory jasmine kettle lantern lemon maple marble meadow mirror needle ocean olive orchid paper pebble pepper pine planet prairie quartz rabbit ribbon river saddle sailor silver spruce summit sunset timber tulip valley velvet violet walnut willow winter'.split(' ');

export class UserError extends Error {}

async function call(url, init, fetcher) {
  let r;
  try { r = await fetcher(url, { ...init, signal: AbortSignal.timeout(10000) }); } catch { throw new UserError('Roblox is not responding. Try again shortly.'); }
  if (r.status === 429) throw new UserError('Roblox is busy. Wait a minute and try again.');
  if (r.status === 404) throw new UserError('That Roblox user was not found.');
  if (!r.ok) throw new UserError('Roblox could not answer that request. Try again shortly.');
  return r.json();
}

export async function lookup(username, fetcher = fetch) {
  if (!/^[A-Za-z0-9_]{3,20}$/.test(username || '')) throw new UserError('Enter a valid Roblox username.');
  const found = (await call('https://users.roblox.com/v1/usernames/users', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usernames: [username], excludeBannedUsers: true }),
  }, fetcher)).data?.[0];
  if (!found) throw new UserError('No active Roblox user has that username.');
  return { id: found.id, username: found.name, display: found.displayName, avatar: await avatar(found.id, fetcher) };
}
async function avatar(id, fetcher) {
  try {
    const url = (await call(`https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${id}&size=150x150&format=Png&isCircular=false`, {}, fetcher)).data?.[0]?.imageUrl || '';
    return url.startsWith('https://') ? url : '';
  } catch { return ''; } // an avatar is nice to have, never a reason to fail
}
const profile = (id, fetcher) => call(`https://users.roblox.com/v1/users/${Number(id)}`, {}, fetcher);

/** The person's bio, or null if it cannot be read (no key, a rejected key, or a bio that is not visible to everyone). */
async function bio(id, key, fetcher) {
  if (!key) return null;
  try {
    const r = await fetcher(`https://apis.roblox.com/cloud/v2/users/${Number(id)}`, { headers: { 'x-api-key': key }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) { console.error('Roblox API key check failed with status', r.status); return null; }
    return (await r.json()).about?.trim() || null;
  } catch { return null; }
}
const words = (t) => String(t).toLowerCase().split(/[^a-z]+/).filter(Boolean).join(' ');

function makeCode() {
  const n = crypto.getRandomValues(new Uint32Array(6));
  return Array.from(n, (x) => WORDS[x % WORDS.length]).join(' ');
}

/** rpc(name, args) must run as the service role. userId must already be authenticated. */
export async function handle({ action, ...input }, userId, rpc, fetcher = fetch, key = '') {
  if (action === 'lookup') return lookup(input.username, fetcher);
  if (action === 'begin') {
    const u = await lookup(input.username, fetcher);
    if (Number(input.robloxId) !== u.id) throw new UserError('That User ID does not belong to that username.');
    const code = makeCode();
    await rpc('svc_begin_registration', { p_user: userId, p_roblox_id: u.id, p_username: u.username, p_display: u.display, p_avatar: u.avatar, p_code: code, p_message: String(input.message || '').slice(0, 2000) });
    return { code };
  }
  const account = await rpc('svc_get_account', { p_user: userId });
  if (!account) throw new UserError('Start registration first.');
  if (action === 'verify') {
    if (account.status !== 'unverified') throw new UserError('This has already been sent. Refresh the page.');
    const text = await bio(account.roblox_id, key, fetcher);
    // Cannot be read: an administrator looks at the profile instead.
    if (text === null) { await rpc('svc_request_ownership_check', { p_user: userId }); return { manual: true }; }
    if (!` ${words(text)} `.includes(` ${words(account.verify_code)} `)) throw new UserError('The phrase is not in your Roblox About section yet. Save your profile, wait a few minutes and try again.');
    await rpc('svc_mark_verified', { p_user: userId, p_roblox_id: account.roblox_id, p_code: account.verify_code });
    return { ok: true };
  }
  if (action === 'refresh') {
    if (account.status !== 'approved') throw new UserError('Your account is not active.');
    const p = await profile(account.roblox_id, fetcher);
    await rpc('svc_update_profile', { p_roblox_id: account.roblox_id, p_username: p.name, p_display: p.displayName, p_avatar: await avatar(p.id, fetcher) });
    return { ok: true };
  }
  throw new UserError('Unknown request.');
}
