# Deployment

Sistemėlė deploys as one Cloudflare Worker with static assets and one D1
database. The Workers free plan is enough to start; check
[Cloudflare's pricing](https://developers.cloudflare.com/workers/platform/pricing/) for limits.

`wrangler.jsonc` adds a Cron Trigger that runs every 5 minutes to retry event
reactions that failed (stock for an issued invoice, CRM timeline entries; see
[architecture](architecture.md#deliveries-and-retries)). Cron Triggers count
toward an account-wide limit, which is small on the free plan: if a deploy is
refused for that, free one up or move to Workers Paid. Without the trigger,
failed reactions wait until an admin retries them in Settings → Events.

## One click: Deploy to Cloudflare

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/aimantas/sistemele)

The button copies the repository to your GitHub or GitLab account, creates the
D1 database (and writes its id into the copy's `wrangler.jsonc`), asks for the
secrets in `.dev.vars.example` — `ADMIN_EMAILS` (your email; it becomes the
owner on first sign-in) and `RESEND_API_KEY` — and deploys with Workers Builds.
The `deploy` script applies D1 migrations before every deploy, and every push
to the copy redeploys. The button asks for every entry in `.dev.vars.example`,
so keep that file to secrets.

After the first deploy: open `<your Worker URL>/app/login`. If `ADMIN_EMAILS` or
`RESEND_API_KEY` is missing, the page names it (so does `/health`). Add it as a
secret in the Worker's Settings → Variables and Secrets; the next deploy removes
a plain-text variable that is set only there. Sign in and follow the
**Getting started** card on the dashboard. Until you verify a domain in Resend,
`EMAIL_FROM` uses Resend's test sender, which only delivers to your Resend
account's email, so use that address in `ADMIN_EMAILS`.

## First deploy from a terminal

```bash
npx wrangler login
```

1. **Configure** `wrangler.jsonc` (the defaults work for a first deploy):
   - `name` — the Worker name (becomes `<name>.<account>.workers.dev`).
   - `vars.APP_URL` — empty uses the address the Worker is served from; set the public origin, e.g. `https://office.example.com`, once you add a custom domain.
   - `vars.EMAIL_FROM` — sender on your verified Resend domain (the default test sender reaches only your Resend account's email).
   - `vars.APP_ENV` — `production` (robots.txt allows indexing only here).
   - `vars.TURNSTILE_SITE_KEY`: empty, or the public key of the [anti-spam check](#anti-spam-check-on-the-contact-form).
2. **Database**: `npm run setup:cloudflare` creates the D1 database, writes its id into `wrangler.jsonc` and applies migrations remotely. Manual equivalent:

   ```bash
   npx wrangler d1 create sistemele          # copy database_id into wrangler.jsonc
   npm run db:migrate:remote
   ```

3. **Secrets**:

   ```bash
   npx wrangler secret put ADMIN_EMAILS           # your email; it becomes the owner on first sign-in
   npx wrangler secret put RESEND_API_KEY
   npx wrangler secret put TURNSTILE_SECRET_KEY   # optional, only with vars.TURNSTILE_SITE_KEY (anti-spam check)
   ```

4. **Deploy**: `npm run deploy` (builds the client and Worker, applies D1 migrations, then `wrangler deploy`).
5. **Sign in** at `<your Worker URL>/app/login` with an `ADMIN_EMAILS` address, then follow the **Getting started** card: company and invoice details, email from your own domain, first records, an agent's first call. No sign-in email? `npx wrangler tail` shows the reason in one line when you ask again (`[email:auth.sign_in_link] not sent: …`).
6. **Check** the deployed URL: `/health` answers without a `missing` list, `/`, `/sitemap.xml` and `/robots.txt` answer, and Settings → Email says Ready and **Send a test email to me** arrives. An [internal tool](getting-started.md#use-it-as-an-internal-tool-only) opens the dashboard at `/` and answers 404 at `/sitemap.xml`.

## Anti-spam check on the contact form

Optional. The form already has a hidden trap field and takes 5 tries an hour
from one address. If spam still gets through, turn on Cloudflare Turnstile:

1. In the Cloudflare dashboard, open Turnstile and add a widget for your domain (mode: Managed).
2. Put its site key in `vars.TURNSTILE_SITE_KEY` in `wrangler.jsonc`. It is public: the page shows it.
3. Store its secret key: `npx wrangler secret put TURNSTILE_SECRET_KEY`.
4. Deploy, then send a message from `/contact`.

The check needs both keys. With one of them the form works without the check;
if only the secret is set, the Worker logs a warning on every request for the
form. `npm run doctor` warns about a missing key. While the check is on, a
script cannot send messages through the JSON API: it gets `400`, and the
Markdown version of `/contact` tells agents to ask a person.

To try it locally, put Cloudflare's
[test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/)
in `.dev.vars`.

## Custom domain

Workers & Pages → your Worker → Settings → Domains & Routes → Add custom
domain. Then set `APP_URL` to it and deploy again (canonical URLs, sitemap,
email links and cookies use it).

## Updates

```bash
npm run deploy   # applies new migrations, then deploys the code that needs them
```

Migrations are append-only. Never edit a migration that production has applied.

Going back to a version from before December 2026, when quotes and invoices
still shared a count: new quotes fail there until a person runs this on the
database. With one prefix for both, it raises the next invoice number too.

```bash
npx wrangler d1 execute DB --remote --command "INSERT INTO sequences (name, value) SELECT substr(name, 1, length(name) - 7), value FROM sequences WHERE name LIKE '%:quotes' ON CONFLICT(name) DO UPDATE SET value = max(sequences.value, excluded.value)"
```

## Previews and environments

Add an environment to `wrangler.jsonc` with its **own D1 database** — never
point a preview at production data:

```jsonc
"env": {
  "preview": {
    "name": "sistemele-preview",
    "vars": { "APP_URL": "https://sistemele-preview.<account>.workers.dev", "APP_ENV": "preview", "EMAIL_FROM": "…", "APP_NAME": "Sistemėlė (preview)" },
    "d1_databases": [{ "binding": "DB", "database_name": "sistemele-preview", "database_id": "…", "migrations_dir": "migrations" }]
  }
}
```

Set its secrets with `npx wrangler secret put ADMIN_EMAILS --env preview` (never in committed `vars`), then deploy with `npx wrangler deploy --env preview` (after `CLOUDFLARE_ENV=preview npx vite build`).
`robots.txt` disallows everything outside production.

## Public demo

A demo is an installation anyone can open without an account. Set `DEMO_MODE` to `"1"` and the Worker:

- shows **Open the demo** on `/app/login` instead of the email form; it signs the visitor in as one shared owner account (`demo@sistemele.invalid`), rate-limited per IP;
- refuses email sign-in and never sends email, even with `RESEND_API_KEY` set (every email is only logged);
- shows a banner in the dashboard and a bar on public pages that say it is sample data;
- sends `X-Robots-Tag: noindex, nofollow` (every non-production `APP_ENV` does) and a disallow-all `robots.txt`;
- on the hourly Cron Trigger (`DEMO_RESET_CRON`), empties every table (users and sessions included) and reloads `seed/*.sql` (`src/worker/demo.ts`). The 5-minute trigger retries event deliveries, as in production.

A demo is kept out of search engines unless you set `ALLOW_INDEXING` to `"1"`. The public demo at sistemele.aimantas.com is also the package's landing page, so it sets it; the dashboard, API and private quote/invoice links stay `noindex` either way.

The `demo` environment in `wrangler.jsonc` defines a separate Worker, D1 database, custom domain and hourly trigger. Before running these commands, set `database_id` to a dedicated demo database and configure `routes` and `APP_URL` for your domain.

```bash
export CLOUDFLARE_ACCOUNT_ID=<account that owns the domain>
npm run db:migrate:demo   # migrations on the demo database
npm run db:seed:demo      # demo data now (the trigger reloads it every hour)
npm run deploy:demo       # CLOUDFLARE_ENV=demo build, then wrangler deploy
```

`db:seed:demo` only ever targets `--remote --env demo`. For your own demo, copy the block with your domain and a **new** database (`npx wrangler d1 create <name>`), or remove it. Never give the demo your production `database_id`: the hourly reset empties every table.

Safeguards: demo mode needs both `DEMO_MODE=1` and `APP_ENV=demo`, and the reset only runs on a database that already holds demo data (the seed's `demo_data` marker or its demo records, written by `db:seed:demo`).

## Continuous deployment

Option A — **Cloudflare Workers Builds**: connect the GitHub repository in the
dashboard (Worker → Settings → Builds). Build command `npm run build`, deploy
command `npx wrangler d1 migrations apply DB --remote && npx wrangler deploy`, so
a new version never starts on an old database. The API token that Cloudflare
makes for builds cannot change D1: add the D1 Edit permission to it first.
Pushes to `main` deploy. Other branches get previews once you configure
[their own bindings](https://developers.cloudflare.com/workers/previews/configuration/).

Option B — **GitHub Actions**: add a workflow that runs `npm ci` and
`npm run check` on `pull_request` (never `pull_request_target`, which exposes
secrets to forks), then a deploy job on `main` with `cloudflare/wrangler-action`
and a `CLOUDFLARE_API_TOKEN` secret scoped to Workers and D1.

`npm run deploy` applies pending migrations, then deploys. Review every new
migration before it reaches `main`: it runs against production on the next
deploy.

## Backups

D1 keeps 30 days of point-in-time recovery (Time Travel):

```bash
npx wrangler d1 time-travel info sistemele
npx wrangler d1 export sistemele --remote --output backup.sql   # store it somewhere private
```

## Checklist before going live

An internal tool (`site.mode: "internal"`) skips the privacy page, `/contact` and the sitemap.

- [ ] `APP_ENV=production` and `EMAIL_FROM` set; `APP_URL` empty or your domain; secrets `ADMIN_EMAILS` and `RESEND_API_KEY` set.
- [ ] Resend domain verified (SPF, DKIM); Settings → Email says Ready and **Send a test email to me** arrives.
- [ ] Settings → Company complete (legal name, codes, address, IBAN, and the email that gets website requests).
- [ ] `src/worker/site/content.ts` rewritten for the business; privacy page checked.
- [ ] A test message sent from `/contact` and seen in Leads. If the form gets spam, both Turnstile keys set.
- [ ] Custom domain attached and `APP_URL` updated.
- [ ] `https://<domain>/sitemap.xml` submitted in Google Search Console.
