// Stands in for Discord in local mode, so nothing is ever really posted.
export const posts = [];
const channels = ['movements', 'vacancies', 'certifications', 'rnr-notices', 'suspensions', 'awol-notices', 'discharge-request', 'desertions', 'warnings', 'fines'].map((name, i) => ({ id: String(700000 + i), name, type: 0, position: i, parent_id: '600000' }));
export async function stub(url, { method, body }) {
  const j = (x, status = 200) => new Response(JSON.stringify(x), { status }), path = url.split('/api/v10')[1];
  if (path === '/applications/@me') return j({ id: '1', verify_key: '00'.repeat(32) });
  if (path === '/users/@me/guilds') return j([{ id: '500000', name: 'Demo Server' }]);
  if (path === '/users/@me/channels') return j({ id: 'dm-' + JSON.parse(body).recipient_id });
  if (path.endsWith('/channels')) return j([{ id: '600000', name: 'Admin', type: 4, position: 0 }, ...channels]);
  const [, , channel, , id] = path.split('/'), m = JSON.parse(body);
  if (method === 'PATCH') { Object.assign(posts.find((p) => p.id === id), m); return j({ id }); }
  if (channel === '700009') return j({ message: 'Missing Access' }, 403);
  posts.push({ id: String(posts.length + 1), channel: channels.find((c) => c.id === channel)?.name || channel, ...m }); return j({ id: String(posts.length) });
}
