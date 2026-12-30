import { createClient } from 'npm:@supabase/supabase-js@2';
import { handle, UserError } from './core.js';
import { interact, manage, tick } from './discord.js';

const env = (k: string) => Deno.env.get(k) ?? '';
const secret = env('SUPABASE_SECRET_KEYS') ? JSON.parse(env('SUPABASE_SECRET_KEYS')).default : env('SUPABASE_SERVICE_ROLE_KEY');
const admin = createClient(env('SUPABASE_URL'), secret, { auth: { persistSession: false } });
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });

const rpc = async (name: string, args: Record<string, unknown>) => {
  const r = await admin.rpc(name, args);
  if (r.error) throw r.error.code === 'P0001' || r.error.code === '42501' ? new UserError(r.error.message) : r.error;
  return r.data;
};
const botUrl = `${env('SUPABASE_URL')}/functions/v1/roblox/discord`;

/** Discord's button presses, and the database saying there is something to post. */
async function discord(req: Request) {
  const body = await req.text(), signature = req.headers.get('X-Signature-Ed25519');
  if (signature) {
    const answer = await interact(body, signature, req.headers.get('X-Signature-Timestamp') ?? '', rpc);
    return answer ? Response.json(answer) : new Response('Bad signature', { status: 401 });
  }
  // Answer at once and carry on delivering in the background.
  // deno-lint-ignore no-explicit-any
  (globalThis as any).EdgeRuntime.waitUntil(tick(rpc, fetch, env('DISCORD_BOT_TOKEN'), env('ROBLOX_API_KEY')).catch(console.error));
  return Response.json({ ok: true });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    if (req.method === 'POST' && new URL(req.url).pathname.endsWith('/discord')) return await discord(req);
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer /, '');
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data.user) return reply({ error: 'Sign in first.' }, 401);
    const input = await req.json();
    if (String(input.action).startsWith('discord_')) {
      try { return reply(await manage(input, data.user.id, rpc, fetch, env('DISCORD_BOT_TOKEN'), botUrl)); } catch (e) {
        if (e instanceof UserError) throw e;
        console.error(e); // only system administrators get this far, so say what went wrong
        return reply({ error: `Something went wrong: ${String((e as { message?: string })?.message ?? e).slice(0, 200)}` }, 500);
      }
    }
    return reply(await handle(input, data.user.id, rpc, fetch, env('ROBLOX_API_KEY')));
  } catch (e) {
    if (e instanceof UserError) return reply({ error: e.message }, 400);
    console.error(e);
    return reply({ error: 'Something went wrong. Try again shortly.' }, 500);
  }
});
