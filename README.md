# Service Gateway

Personnel system for a Roblox group: records, applications, training, access roles, an internal network (MODNET) and an audit log.

- **Website:** React, hosted on GitHub Pages
- **Database and sign-in:** Supabase
- **Roblox checks:** one Supabase server function

This is a fan-made community project. Keep the "not affiliated" notices, and do not use the real Defence Gateway name, crest or web address style.

## Try it on your computer first

1. Install Node.js 22 from https://nodejs.org
2. In this folder, run `npm install`, then `npm run local`
3. Open http://127.0.0.1:5173 and use one of the demo sign-ins it prints

No accounts are needed. Everything stays on your computer in a folder called `.localdb`. Delete that folder to start again.

## Put it online

### 1. Create the Supabase project
1. Sign up at https://supabase.com and create a project. Choose a London or other European region. Save the database password.
2. Copy the **project reference** (the code in the project's address) and the **publishable key** (Project settings > API keys).
3. Create an **access token** at https://supabase.com/dashboard/account/tokens

### 2. Create the GitHub repository
1. Create an empty repository and upload everything in this folder, including the `.github` folder. A public repository is needed for Pages on GitHub's free plan. That is safe here, because no secrets are in the code.
2. Go to **Settings > Pages** and set Source to **GitHub Actions**.
3. Go to **Settings > Secrets and variables > Actions** and add:

| Tab | Name | Value |
|---|---|---|
| Secrets | `SUPABASE_ACCESS_TOKEN` | your access token |
| Secrets | `SUPABASE_DB_PASSWORD` | your database password |
| Variables | `SUPABASE_PROJECT_REF` | your project reference |
| Variables | `SUPABASE_PUBLISHABLE_KEY` | your publishable key |

Never put the Supabase **secret** or `service_role` key in GitHub or on the website. Nothing here needs you to.

4. Open **Actions > Test and deploy > Run workflow**. It tests the code, sets up the database and publishes the site. After this, every change to `main` does the same.

### 3. Set up sign-in emails
In Supabase, under **Authentication > URL Configuration**, set the Site URL to your GitHub Pages address and add the same address (ending in `/`) to Redirect URLs.

Supabase's built-in email only reaches your own project team, so choose one:
- **Before launch (recommended):** connect an email provider under Authentication > Emails > SMTP Settings. Confirmation and password reset emails then work for everyone.
- **While testing:** turn off "Confirm email" under Authentication > Sign In / Providers > Email. People can register, but nobody outside your team can reset a password.

Set the minimum password length to 10 in the same place.

**Discord sign-in:** create an app at https://discord.com/developers/applications, add `https://YOUR-PROJECT-REF.supabase.co/auth/v1/callback` under OAuth2 > Redirects, then enter its Client ID and Client Secret in Supabase under Authentication > Sign In / Providers > Discord.

Turn "Confirm email" on before inviting members. Without it, someone could register another person's email address and share the account when that person signs in with Discord.

### Checking Roblox ownership
Roblox stopped publishing bios in August 2026. Without a key, administrators look for each new member's phrase on their profile and confirm it under **Accounts and access**.

To check automatically, create an API key at https://create.roblox.com/dashboard/credentials and save it in Supabase under Edge Functions > Secrets as `ROBLOX_API_KEY`. Bios that are not visible to everyone still go to an administrator.

### 4. Become the first administrator
1. Register on your site. Nobody can confirm the first account, so run this in the Supabase SQL Editor with your own username: `update public.accounts set verified_at = now(), status = 'pending' where roblox_username = 'YourRobloxName' and verified_at is null;`
2. In Supabase, open the **SQL Editor** and run this once with your Roblox username:

```sql
select app.bootstrap_admin('YourRobloxName');
```

3. Refresh the site. Then use **Settings** and **Structure** to add your group name, regiments, courses and promotion requirements, and **Personnel** to create your own record.

It works once only. After that, assign roles from **Accounts and access**. Give a second trusted person the System Administrator role so you cannot be locked out.

## Who can do what

| Role | Starts with |
|---|---|
| Member | Own record, applications and MODNET |
| NCO | View their unit, record training |
| Regimental Administrator | Create and edit records, promote up to WO1, transfers, applications |
| Regimental Command | The above up to Major, plus medals, discharges, roles, unit notices and audit log |
| Headquarters | Everything except system settings and roles |
| System Administrator | Everything |

Change these under **Roles**. A role can cover the whole organisation or one unit and everything beneath it.

The database enforces the rules, not only the website:
- Members can read their own record and cannot write to any table.
- Nobody except a system administrator can act on their own record, decide their own application or give themselves a role.
- A transfer needs authority over both units.
- Discharging someone removes their access roles.
- Every change is logged, and entries cannot be edited or removed from the site.
- Only a system administrator can permanently delete someone. Their details are taken out of the log, but the entries stay. Copies may remain in Supabase backups until those expire.
- Whoever owns the Supabase project still controls the database, so protect that login with two-factor authentication.

## Running it for real

- **Pausing:** Supabase may pause free projects that see little use over 7 days. The Pro plan prevents that.
- **Backups:** free projects have no downloadable backups. Use Pro, or export regularly with `supabase db dump`.
- **Privacy:** many Roblox players are under 18. The system stores an email address and Roblox details. Do not add real names, ages or locations. As the owner, you are responsible for telling members what you keep and for deleting it when asked.

## Adding features

See `docs/ADDING-FEATURES.md`.
