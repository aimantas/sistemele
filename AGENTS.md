# Sistemėlė — agent instructions

Applies to the whole repository. Read this file first, then the README of the
module you touch (`src/modules/<id>/README.md`).

Sistemėlė is a practical starter kit and admin panel for AI-native projects
on Cloudflare Workers: one Worker serves the JSON API, an MCP endpoint, a
server-rendered public website and a React dashboard. Data lives in D1. Email
goes through Resend.

**Don't reinvent the wheel.** Before writing code, check what already exists
(core, CRM leads/contacts/pipeline stages, catalog, quotes, invoices, content,
UI kit) and extend it. `docs/extending.md` maps common needs to existing pieces.

## Non-negotiables

- **Money is integer cents. VAT and discounts are integer basis points** (2100 = 21%). Use `src/shared/money.ts`; never use floats for amounts.
- **The server is authoritative** for prices, totals, stock, numbering, statuses and permissions. Client totals are previews; APIs ignore them.
- **Modules never import each other's server code.** React to other modules through events (`src/modules/events.ts`). A module may import another module's `shared/` or `client/` code only if it lists it in `requires`.
- **Every write is validated (Zod), permission-checked (`ctx.requireRole`) and audited (`ctx.audit`).**
- **Invoices are immutable once issued.** Correct with void + new invoice. Numbers are gap-free (`gapFreeNumberStatements`).
- **Never invent business facts** in copy, seeds, structured data or emails: no fake reviews, prices, stock, delivery times, certifications or urgency.
- **Never mutate production from a local task.** `npm run dev` uses a local D1. Remote commands (`--remote`, `wrangler deploy`, `wrangler secret put`) need explicit human approval.
- **No secrets in the repo, logs, seeds, screenshots or memory.** Secrets go to `wrangler secret put`; local values to `.dev.vars` (git-ignored).

## Map

| Path | What |
| --- | --- |
| `sistemele.config.ts` | Enabled modules, locale, currency, business defaults. Start here. |
| `src/worker/app.ts` | Hono app: middleware order, route mounting, SPA and 404 handling. |
| `src/worker/context.ts` | `ModuleContext` (db, user, audit, emit, sendEmail, business, waitUntil). |
| `src/worker/auth/` | Magic-link sign-in, sessions, API tokens. |
| `src/worker/core/routes.ts` | Core API: me, team, settings, setup checklist, API tokens, audit, dashboard layout, metrics, search, email log. |
| `src/worker/core/service.ts` | Metrics, search and the setup checklist across all modules, shared by the core API and the MCP core tools. |
| `src/worker/mcp/` | MCP server (`POST /mcp`) and core tools. |
| `src/worker/events/` | Event deliveries behind `ctx.emit`: recorded per module, retried by the Cron Trigger, listed in Settings → Events. |
| `src/worker/site/` | Public SSR pages, SEO helpers, sitemap/robots/llms.txt, `DocumentView` for quotes/invoices, inline CSS. |
| `src/worker/site/docs/` | `/docs`: renders this file, the agent skill, `DESIGN.md` and `docs/` with diagrams and a tools chart. `site.docs` in the config turns it off. |
| `src/worker/email/` | `renderEmail` layout, `sendEmail` (Resend, logged to `email_log`), `notifyStaff` (who gets staff email) and the test email. |
| `src/worker/lib/` | `Db`, errors, validation, search, slugs, crypto, rate limit, settings, sequences, Turnstile. |
| `src/modules/<id>/` | A module: `shared/` (Zod schemas, types), `server/` (service, routes, tools, index), `client/` (api hooks, pages, widgets, index), `README.md`. |
| `src/modules/server.ts`, `client.ts` | Module registries. |
| `src/modules/types.server.ts`, `types.client.ts`, `events.ts` | Module contracts. |
| `src/app/` | Dashboard SPA: shell, router, dashboard grid, settings, UI kit (`src/app/ui`), developer mode (`src/app/dev`). |
| `src/shared/` | Code used by browser and Worker: money, lines, ids, dates, auth roles, API shapes, branding tokens, `patchSchema`. |
| `migrations/` | D1 migrations, one per module, applied in filename order. |
| `seed/` | Local demo data (`npm run db:seed`). Fictional only. |
| `tests/` | Vitest against a real in-memory D1 with all migrations (`tests/helpers.ts`). |
| `docs/` | Guides: getting started, extending (best practices), architecture, modules, dashboard, design system, AI agents, deployment, email, SEO, security. |
| `skills/sistemele/` | Installable agent skill for this project. |
| `website/` | Marketing site for Sistemėlė itself (static, separate Worker). Delete it in your own project. |

## Commands

```bash
npm run setup          # .dev.vars, local migrations, demo data
npm run dev            # Vite + real Worker in workerd + local D1 at http://localhost:5173
npm run check          # typecheck + lint + tests
npm run build          # production build (client + Worker)
npm run db:migrate     # apply migrations to the LOCAL database
npm run db:reset       # wipe local D1, migrate, seed
npm run module:new <id> "<Name>" "<fields>"   # a working module from its fields, registered
npm run doctor         # config and wiring checks
npm run deploy:demo    # the public demo (sistemele.aimantas.com); needs CLOUDFLARE_ACCOUNT_ID and approval
```

Sign in locally with an address in `ADMIN_EMAILS` (`.dev.vars`). Without `RESEND_API_KEY`
the sign-in page shows the link and the terminal prints every email.

## Recipes

Each recipe lists the files to touch. Follow the CRM module as the reference.

**Add a module** — `npm run module:new bookings "Bookings" "service:text, date:date, price:money?, status:new|confirmed|done, customer:contact"` writes a working one: migration, schemas, services, API, MCP tools, list and form, widget, metric, seed, README and tests. Then add what only you know: rules between fields, roles, events, more screens (with developer panel notes for every route in `client/dev.ts`), a setup step if a new installation has something to do first, and extend `tests/<id>.test.ts`. Field types and details: `docs/modules.md`.

**Add an API endpoint** — add a service function (validate with Zod, `ctx.requireRole`, `ctx.audit` on writes), call it from `server/routes.ts`. Read the body with `readJson` and the query with `readQuery` (`src/worker/lib/validate.ts`), so bad input is a 400 or 422, never a 500. Signed-in routes go in `api`; anonymous ones in `publicApi` (mounted at `/api/public/<id>`; validate and `enforceRateLimit`).

**Add an MCP tool** — `defineTool({ name: "<module>_<verb>_<noun>", title, description, input, readOnly?, destructive?, idempotent?, openWorld?, minRole?, run })` in `server/tools.ts`, wrapping a service. Descriptions are for agents: what it does, when to use it, units. A tool that writes always says `destructive: true` or `false`; one that emails or changes the public website is `openWorld: true`. Details: `docs/extending.md`, section 4.

**Add a dashboard widget** — component in `client/widgets.tsx`, then an entry in the module's `widgets` with a stable `type` (`<module>.<name>`), `defaultSize` and a `React.lazy` component. Recipe and prompts: `docs/dashboard.md`.

**Add a KPI metric** — entry in the server module's `metrics` (`key: "<module>.<name>"`, `format: number|money|percent`, `compute(ctx)`). It appears in Customize → Add card automatically.

**Add a dashboard template** — append to `src/app/dashboard/templates.ts`.

**Add a setup step** — `setup(ctx)` in the server module returns `{ id, done }`, `setupSteps` in the client module has the title, text and link for the same id. Done means the result exists (a first product, a sent quote), not that a page was opened. Recipe: `docs/dashboard.md`.

**Change the sales process** — no code: Pipeline → Stages (owners/admins) or the `crm_create_stage` / `crm_update_stage` tools. Stage ids are permanent slugs; deals store them. A sent quote moves a deal to `proposal` when that stage exists.

**Assign records to people** — `ownerId` columns plus `assertTeamMember` (`src/worker/lib/team.ts`); the dashboard reads `GET /api/team`, agents `core_list_team`.

**React to another module** — add the event to `src/modules/events.ts` if new, `ctx.emit` it after the write, handle it in the other module's `events`. Handlers must be idempotent: a failed delivery is retried by the Cron Trigger (`src/worker/events/`), and admins see what gave up in Settings → Events.

**Add a text page or blog post** — no code: create it in the content module (dashboard Website → Pages/Posts, or the `content_*` MCP tools). Members and member tokens draft; an owner or admin publishes.

**Add a public page in code** — a `site` Hono route that returns `renderPage(c, { meta, body, markdown, edit })` (`edit` names the admin screen and files behind the page; the demo shows it as "Edit this page"). Unique title and description, canonical path, JSON-LD only for visible facts, `noindex` for private pages, add it to `sitemap()`. See `docs/seo.md`.

**Send an email** — to a customer: `renderEmail({...})` then `ctx.sendEmail({ to, subject, template: "<module>.<event>", ...content })`. Use `ctx.waitUntil` when the response must not wait. To tell staff: `notifyStaff(ctx, { subject, template, heading, paragraphs, … })` (`@/worker/email/staff`); it decides who gets it. Never send to `business.email` yourself: it is empty in a new installation.

**Add or change a guide** — edit `docs/<name>.md` (or this file, the skill, `DESIGN.md`); new guides also get a line in `LISTINGS` in `src/worker/site/docs/sources.ts`. `/docs` renders them on the next build.

**Change the schema** — add a new numbered file in `migrations/` (never edit an applied migration), then `npm run db:migrate`. Keep conventions: TEXT ids with prefix, ISO timestamps, cents, bps.

## Conventions

- IDs: `newId("<prefix>")` → `ct_01jd…`. Prefixes: usr, ses, tok, ct, ld, dl, act, prd, mv, qt, ql, inv, il, pay, aud, eml, cnt, evd. Pipeline stages use readable slugs (`qualified`).
- API JSON is camelCase (alias columns in SQL: `company_name AS companyName`). Errors are `{ error: { code, message, issues? } }` via `AppError` helpers.
- PATCH schemas use `patchSchema(createSchema)` from `src/shared/zod.ts` — Zod 4 keeps `.default()` inside `.partial()`, which would reset unsent fields.
- Brand colours and logo come from Settings → Brand (`src/shared/branding.ts`); never hard-code colours in components.
- Validation messages are sentences a customer understands ("Enter a valid email."). `src/shared/zod-messages.ts` writes one, limits included, for every rule without its own; add a message only when you can say more.
- UI copy: direct, short, says what happens next. One primary action per screen. Use the UI kit in `src/app/ui` (shadcn/ui; add pieces with `npx shadcn@latest add <name>`); token classes only; follow `DESIGN.md` and `docs/design-system.md`.
- Query keys start with the module id (`["crm", …]`); invalidate `["metrics"]` after writes that change numbers.
- Public pages ship no client JavaScript.
- Slugs: `slugify` and `SLUG_PATTERN` from `src/shared/slug.ts`; `slugSeries` (`src/worker/lib/slugs.ts`) numbers one that is taken.
- Search: write `search_text` with `searchText`, query it with `textSearch` (`src/worker/lib/search.ts`, `docs/modules.md`). Never `LIKE` on typed text or a slug: D1 refuses patterns over 50 bytes.

## Definition of done

1. The behaviour works end to end (API, UI, MCP tool where relevant) with loading, empty and error states.
2. `npm run check` passes and `npm run build` succeeds; new behaviour has tests in `tests/`.
3. Checked in the browser at desktop and phone widths when the UI changed.
4. Module README and the relevant `docs/` page describe the change.
5. Report what was verified and where: local, committed, pushed, deployed, verified in the deployed environment — never infer a later state from an earlier one.
