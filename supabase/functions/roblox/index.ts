import { createClient } from 'npm:@supabase/supabase-js@2';
import { handle, UserError } from './core.js';

const env = (k: string) => Deno.env.get(k) ?? '';
const secret = env('SUPABASE_SECRET_KEYS') ? JSON.parse(env('SUPABASE_SECRET_KEYS')).default : env('SUPABASE_SERVICE_ROLE_KEY');
const admin = createClient(env('SUPABASE_URL'), secret, { auth: { persistSession: false } });
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer /, '');
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data.user) return reply({ error: 'Sign in first.' }, 401);
    const rpc = async (name: string, args: Record<string, unknown>) => {
      const r = await admin.rpc(name, args);
      if (r.error) throw r.error.code === 'P0001' || r.error.code === '42501' ? new UserError(r.error.message) : r.error;
      return r.data;
    };
    return reply(await handle(await req.json(), data.user.id, rpc, fetch, env('ROBLOX_API_KEY')));
  } catch (e) {
    if (e instanceof UserError) return reply({ error: e.message }, 400);
    console.error(e);
    return reply({ error: 'Something went wrong. Try again shortly.' }, 500);
  }
});
