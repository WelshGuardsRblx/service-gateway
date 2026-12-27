// Stands in for Roblox in automated browser tests (ROBLOX_STUB=1). Every profile contains whatever phrase was last issued.
import { readFileSync } from 'node:fs';
export async function stub(url, init) {
  const j = (x) => new Response(JSON.stringify(x));
  if (url.endsWith('/usernames/users')) { const n = JSON.parse(init.body).usernames[0]; return j({ data: [{ id: 777001, name: n, displayName: n }] }); }
  if (url.includes('avatar-headshot')) return j({ data: [] });
  let description = ''; try { description = readFileSync('/tmp/stub-bio.txt', 'utf8'); } catch { /* no profile text yet */ }
  return j({ id: 777001, name: 'Test_Recruit', displayName: 'Test_Recruit', description });
}
