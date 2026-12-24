# Getting started

## 1. Install

```bash
npx degit aimantas/sistemele my-business
cd my-business
npm install
npm run setup
```

`npm run setup` copies `.dev.vars.example` to `.dev.vars`, applies migrations to
a local D1 database (in `.wrangler/`) and loads fictional demo data. Use
`npm run setup -- --no-seed` for an empty database.

## 2. Run

```bash
npm run dev
```

- Public site: <http://localhost:5173/>
- Dashboard: <http://localhost:5173/app>

`npm run dev` runs Vite with the Cloudflare plugin: the real Worker runs in
workerd with the local D1, so the API, MCP endpoint and public pages behave as
in production. Nothing touches remote data.

## 3. Sign in

Open `/app/login` and enter `owner@example.com` (the default `ADMIN_EMAILS` in
`.dev.vars`). Without a Resend key the link appears on screen and in the
terminal. The first sign-in of an `ADMIN_EMAILS` address creates an owner.

## 4. Make it yours

The **Getting started** card on the dashboard shows what is left for the modules
you use, from company details to an agent's first call. Beyond it:

1. `sistemele.config.ts` — modules, locale, currency, timezone, defaults.
2. Settings → Company — legal name, codes, address, bank details.
3. Website → Pages — publish a page with the address `home`. Until then, `/` shows the starter home with a get-started guide (`src/worker/site/starter-home.tsx`). Other default copy lives in `src/worker/site/content.ts`.
4. Pipeline → Stages — the steps of your sales process and their win chances.
5. Settings → Brand — logo, colours, corners (no code; [DESIGN.md](../DESIGN.md)).
6. `public/favicon.svg` — your mark.
7. Delete `website/` (the Sistemėlė marketing site) and `seed/` data you do not want.

## 5. Check and deploy

```bash
npm run check     # typecheck + lint + tests
npm run build
```

Then follow [deployment.md](deployment.md). Before adding features, read
[extending.md](extending.md): most needs are already covered by a module.

## Use it as an internal tool only

No public website? Set `site.mode` to `"internal"` in `sistemele.config.ts`
(without that line it is `"public"`):

- `/` opens the dashboard. The contact form, products, pages, blog, sitemap, `llms.txt` and `/docs` answer 404, and so does the API behind the contact form.
- Every answer from the Worker says `noindex`. `robots.txt` closes only the static files that skip the Worker. It is not `Disallow: /`, because search engines drop the pages of an earlier website only when they may open them and see they are gone.
- The quote and invoice links you send still work. Customers see your name and logo, and no menu.
- The dashboard leaves out the Website menu and the website fields of products. Nothing is deleted: set the mode back to `"public"` and the website returns.

The content module only fills the website, so remove `"content"` from `modules`
too. `npm run doctor` reminds you.

For an extra door, put [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/) in front of the Worker, so people pass your company's sign-in before they see this one. [Make public](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/#make-specific-paths-public) what customers open without it (`/q/*`, `/i/*`, `/api/public/*`, `/brand/*`, `/fonts/*` and `/favicon.svg`), and `/mcp` if agents connect with an API token.

## Useful commands

| Command | |
| --- | --- |
| `npm run db:reset` | Wipe the local database, migrate, seed. |
| `npm run module:new <id> "<Name>" "<fields>"` | Make a working module from its fields and register it ([types](modules.md)). |
| `npm run doctor` | Check configuration and wiring. |
| `npm run test:watch` | Tests in watch mode. |
