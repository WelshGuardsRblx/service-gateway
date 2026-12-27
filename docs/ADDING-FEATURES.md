# Adding features

A feature is a database migration plus a page.

1. **Migration.** Add a new file to `supabase/migrations/` with a later date in its name. Never edit one that has already been deployed.
   - Create the table and run `enable row level security` on it.
   - Add a `for select` policy, then `grant select` to `authenticated`.
   - Attach the audit trigger: `create trigger audit after insert or update or delete on public.your_table for each row when (app.not_redacting()) execute function app.audit();`
   - Write a `security definer` function for each change. Start it with `app.guard('permission', person_id)` or `app.need(app.can(...))`.
   - Functions are callable by everyone by default, so finish with `revoke all on function ... from public, anon, authenticated;` and then `grant execute ... to authenticated;`
   - Add a new permission with an insert into `public.permissions`. It then appears on the Roles page. Also add it to the System Administrator role in `role_permissions`.
   - If the table holds personal details, make sure `delete_person` clears it. Linking it to `personnel` or `accounts` with `on delete cascade` is enough.
2. **Page.** Add it in `src/modules/` and list it in `src/modules/index.js`. That creates the sidebar entry, launcher tile and address.
3. **Test.** Add cases to `tests/security.test.mjs`, especially what should be refused. Deployment stops if a test fails.

## Notes on the planned features

| Feature | Where it fits |
|---|---|
| Awards and honours | Same shape as `training_records`, plus `app.event()` for the history |
| Disciplinary records | New table with its own, tighter permission. Do not reuse `personnel.view` |
| Leave of absence | A new application type, or its own table if it needs start and end dates |
| Service certificates | A printable page built from `useRecord()` |
| Duty and activity | New table. A Roblox game server can send entries to a new server function using its own secret |
| Recruitment | Builds on `accounts` and enlistment applications |
| Discord notifications | A database webhook on `applications` and `accounts` that calls a server function holding the Discord webhook address |
| Roblox group rank sync | A server function using a Roblox Open Cloud key stored as a Supabase secret. Never put the key in the website |
