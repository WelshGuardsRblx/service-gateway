// A real Postgres engine (PGlite) with the pieces of Supabase the migrations rely on.
import { PGlite } from '@electric-sql/pglite';
import { readdirSync, readFileSync } from 'node:fs';
const dir = new URL('../supabase/migrations/', import.meta.url);

export async function openDb(path) {
  const db = new PGlite(path);
  await db.waitReady;
  if (!(await db.query("select 1 from pg_namespace where nspname = 'auth'")).rows.length) {
    await db.exec(`
      create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
      create schema auth;
      create table auth.users (id uuid primary key default gen_random_uuid(), email text unique not null, password_hash text);
      create table auth.identities (user_id uuid references auth.users(id) on delete cascade, provider text, provider_id text);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.uid', true), '')::uuid $$;
      grant usage on schema public, auth to anon, authenticated, service_role;
      grant execute on function auth.uid() to anon, authenticated, service_role;
      -- The parts of Supabase Storage that the course documents use. local_data stands in for the file itself.
      create schema storage; grant usage on schema storage to authenticated;
      create table storage.buckets (id text primary key, name text unique not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, local_data text, unique (bucket_id, name));
      alter table storage.objects enable row level security; grant select, insert, update, delete on storage.objects to authenticated;
      -- Supabase grants everything by default, so the migrations must take it away. Reproduce that here.
      alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
      alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
      alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;`);
    for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) await db.exec(readFileSync(new URL(f, dir), 'utf8'));
  }
  const as = (role, uid, fn) => db.transaction(async (tx) => {
    await tx.query("select set_config('request.uid', $1, true)", [uid || '']);
    await tx.exec(`set local role ${role}`);
    return fn(tx);
  });
  const ident = (s) => { if (!/^[a-z_]+$/.test(s)) throw new Error('Bad name'); return s; };
  const rpc = (role, uid, name, args = {}) => as(role, uid, async (tx) => {
    const keys = Object.keys(args).map(ident);
    const vals = keys.map((k) => (args[k] !== null && typeof args[k] === 'object' && !Array.isArray(args[k]) ? JSON.stringify(args[k]) : args[k]));
    return (await tx.query(`select public.${ident(name)}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, vals)).rows[0]?.r;
  });
  const select = (uid, table, { eq = {}, order, desc, limit = 1000 } = {}) => as('authenticated', uid, async (tx) => {
    const keys = Object.keys(eq).map(ident);
    return (await tx.query(`select * from public.${ident(table)} ${keys.length ? 'where ' + keys.map((k, i) => `${k}::text = $${i + 1}`).join(' and ') : ''} ${order ? `order by ${ident(order)} ${desc ? 'desc' : ''}` : ''} limit ${Number(limit)}`, keys.map((k) => String(eq[k])))).rows;
  });
  return { db, as, rpc, select };
}
