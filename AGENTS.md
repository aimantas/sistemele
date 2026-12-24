# Sistemėlė: agent instructions

Sistemėlė is a starter kit and admin panel for AI-native projects. One
Cloudflare Worker (Hono) serves the JSON API, an MCP endpoint, a
server-rendered public website and a React dashboard. Data lives in D1. Email
goes through Resend.

**Reuse before you build.** Sign-in, roles, audit, CRM, catalog, quotes,
invoices, content, the dashboard and a UI kit already work.
[docs/extending.md](docs/extending.md) maps common needs to them. The CRM
module is the reference for a new one.

## Non-negotiables

- **Money is integer cents. VAT and discounts are integer basis points** (2100 = 21%). Use `src/shared/money.ts`, never floats.
- **The server is authoritative** for prices, totals, stock, numbering, statuses and permissions. Client totals are previews.
- **Every write is validated (Zod), permission-checked (`ctx.requireRole`) and audited (`ctx.audit`)** in a service. Routes and MCP tools only call services.
- **Modules never import each other's server code.** They react through events (`src/modules/events.ts`) with idempotent handlers. Importing another module's `shared/` or `client/` needs it in `requires`.
- **Invoices are immutable once issued.** Correct with void + new invoice. Numbers are gap-free (`gapFreeNumberStatements`).
- **Migrations are append-only.** Add the next numbered file; never edit an applied one.
- **Never invent business facts** in copy, seeds, structured data or emails: no fake reviews, prices, stock, delivery times, certifications or urgency.
- **Remote commands need a person's approval.** They change live data: anything with `--remote`, `wrangler deploy`, `wrangler secret put`, `npm run deploy`, `npm run setup:cloudflare` and the `:demo` and `:remote` scripts. One approval covers one command on one target.
- **No secrets in the repo, logs, seeds or screenshots.** Local values go in `.dev.vars` (git-ignored), deployed ones in `wrangler secret put`.

Everything local is yours to do without asking: edit, install, run the commands
below, use the dev server and its database. Commit, push or open a pull request
when the task asks for it.

## Map

| Path | What |
| --- | --- |
| `sistemele.config.ts` | Enabled modules, public website or internal tool (`site.mode`), locale, currency, business defaults |
| `src/worker/` | The Worker: `app.ts` (middleware, mounting), `context.ts` (`ModuleContext`), `auth/`, `core/`, `mcp/`, `events/`, `site/` (public pages and `/docs`), `email/`, `lib/` |
| `src/modules/<id>/` | A module: `shared/`, `server/`, `client/`, `README.md`. Next to them the registries (`server.ts`, `client.ts`) and contracts (`types.server.ts`, `types.client.ts`, `events.ts`) |
| `src/app/` | The dashboard: shell, `dashboard/`, `pages/`, UI kit `ui/`, developer mode `dev/` |
| `src/shared/` | Code for browser and Worker: money, lines, ids, dates, roles, branding, `patchSchema` |
| `migrations/`, `seed/`, `tests/` | D1 migrations, fictional demo data, Vitest against a real D1 |
| `website/` | Marketing site of Sistemėlė itself, a separate Worker. Delete it in your own project |

## Commands

```bash
npm run setup       # .dev.vars, local migrations, demo data
npm run dev         # the real Worker and a local D1 at http://localhost:5173
npm run check       # typecheck, lint, tests
npm run build       # production build
npm run db:migrate  # apply migrations to the local D1
npm run db:reset    # wipe the local D1, migrate, seed
npm run module:new <id> "<Name>" "<fields>"   # a working module from its fields
npm run doctor      # config and wiring checks
npx vitest run tests/crm.test.ts   # one test file
```

Sign in locally with an address from `ADMIN_EMAILS` in `.dev.vars`; the sign-in
page shows the link.

## Recipes

Open the row that matches the task. There is no need to read the others.

| Task | Read |
| --- | --- |
| Change a module | Its `README.md` in `src/modules/<id>/`: tables, API, tools, rules |
| New module, endpoint, table, field or event | [docs/modules.md](docs/modules.md) |
| MCP tool | [docs/extending.md](docs/extending.md#adding-an-mcp-tool) |
| Dashboard card, KPI metric, template or setup step | [docs/dashboard.md](docs/dashboard.md) |
| Screen or component | [DESIGN.md](DESIGN.md) for the look, [docs/design-system.md](docs/design-system.md) for the kit |
| Public page | [docs/seo.md](docs/seo.md) |
| Email to a customer or to staff | [docs/email.md](docs/email.md) |
| Sign-in, tokens or a public endpoint | [docs/security.md](docs/security.md) |
| Request flow, event retries, data rules | [docs/architecture.md](docs/architecture.md) |
| Tests | [docs/testing.md](docs/testing.md) |
| Deploy, secrets, the public demo | [docs/deployment.md](docs/deployment.md) |
| Guides and agent files | [docs/ai-agents.md](docs/ai-agents.md#keeping-the-agent-files-short) |

No code needed: pipeline stages (Pipeline → Stages), text pages and blog posts
(Website), colours and logo (Settings → Brand).

## Conventions

- Ids are `newId("<prefix>")` → `ct_01jd…`. Taken: usr, tok, ct, ld, dl, act, prd, mv, qt, ql, inv, il, pay, aud, eml, cnt, evd. Pipeline stages use permanent slugs (`qualified`).
- API JSON is camelCase; alias columns in SQL (`company_name AS companyName`). Errors are `{ error: { code, message, issues?, id? } }` through the `AppError` helpers. Log one you catch with `logError`, not `console.error` ([why](docs/architecture.md#errors)).
- PATCH schemas use `patchSchema(createSchema)` from `src/shared/zod.ts`: Zod 4 keeps `.default()` inside `.partial()`, which would reset unsent fields.
- Validation messages are sentences a customer understands ("Enter a valid email."). `src/shared/zod-messages.ts` writes one for every rule without its own; add a message only when you can say more.
- Query keys start with the module id (`["crm", …]`). Invalidate `["metrics"]` after a write that changes a number.
- UI comes from `src/app/ui` with token classes; colours are settings, never hard-coded.
- Public pages ship no client JavaScript.
- Slugs use `slugify` and `SLUG_PATTERN` from `src/shared/slug.ts`; `slugSeries` (`src/worker/lib/slugs.ts`) numbers one that is taken.
- Search goes through `searchText` and `textSearch` ([docs/modules.md](docs/modules.md#search)). Never `LIKE` on typed text or a slug: D1 refuses patterns over 50 bytes.

## Definition of done

1. It works end to end: API, screen and MCP tool where they apply, with loading, empty and error states.
2. New behaviour has a test. `npm run check` and `npm run build` pass once at the end; while you work, run only the tests you affect.
3. A changed screen was looked at in the browser at desktop and 375px width.
4. The module README and the guide that covers the change are still true.
5. The report says what was verified and where: local, committed, pushed, deployed, checked on the deployed URL. One state never implies the next.
