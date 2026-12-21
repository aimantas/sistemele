# Modules

A capability is a module: one folder with a clear contract. Before you create
one, check [extending.md](extending.md): the need may already be covered.
`src/modules/crm/` is the reference. Copy its shape.

## Anatomy

```text
src/modules/<id>/
  README.md              what it does, tables, API, tools, metrics, widgets, events
  shared/schema.ts       Zod input schemas + response types (browser and Worker)
  server/service.ts      business logic; every function takes ctx: ModuleContext
  server/routes.ts       thin Hono routes → services (api, publicApi, site)
  server/tools.ts        MCP tools → services
  server/index.ts        export const <id>Module: ServerModule
  client/api.ts          TanStack Query hooks
  client/*Page.tsx       screens (default export, lazy-loaded)
  client/widgets.tsx     dashboard cards
  client/dev.ts          developer panel notes and agent prompts, one per route
  client/index.tsx       export const <id>Client: ClientModule
migrations/NNNN_<id>.sql
seed/NN_<id>.sql
tests/<id>.test.ts
```

A larger module may split its services by entity, as CRM does
(`server/leads.ts`, `server/stages.ts` next to `server/service.ts`). Keep one
direction of imports between them.

## Create one

```bash
npm run module:new bookings "Bookings"
```

The script creates these files with working placeholders, registers the module
in `src/modules/server.ts` and `client.ts`, and enables it in
`sistemele.config.ts`. Replace the placeholders with the real domain:

- **Tables.** TEXT ids (`newId("<prefix>")`), `created_at` and `updated_at` as ISO text with a `strftime('%Y-%m-%dT%H:%M:%fZ','now')` default, cents and bps as integers, CHECK constraints for enums, indexes for list filters. Then `npm run db:migrate`.
- **Schemas.** `.trim()`, `.max()` and messages a customer understands. Response types in camelCase.
- **Services.** One exported function per use case. Reads check the role, alias columns to camelCase and return `{ items, total }` for lists; search uses `likePattern()` with `ESCAPE '\'`. Multi-row writes go in one `ctx.db.batch([...])`. Errors are `notFound("Booking")`, `conflict("…")`, `badRequest("…")` and `forbidden()` from `@/worker/lib/errors`. A write looks like this:

  ```ts
  export async function createBooking(ctx: ModuleContext, raw: BookingInput) {
    const user = ctx.requireRole("member");
    const input = bookingInputSchema.parse(raw);
    const id = newId("bk");
    await ctx.db.run("INSERT INTO bookings (id, …) VALUES (?, …)", [id, …]);
    await ctx.audit({ action: "booking.created", entityType: "booking", entityId: id, summary: `Booked ${input.service}` });
    await ctx.emit("booking.created", { bookingId: id }); // after adding it to events.ts
    return getBooking(ctx, id);
  }
  ```

- **Routes and tools.** Both call services with `getContext(c)` or `ctx` and hold no logic or SQL. Signed-in routes go in `api`. Anonymous ones go in `publicApi` with `enforceRateLimit`. Tools: [Adding an MCP tool](extending.md#adding-an-mcp-tool).
- **Screens.** The kit in `@/app/ui`, hooks in `client/api.ts`, `fieldError(error, "field")` in forms, a back link on detail pages. Write a note in `client/dev.ts` for every route.
- **Dashboard.** A [widget or metric](dashboard.md) if there is a number or a list worth seeing daily.
- **Seed, tests, README.** Fictional data with `INSERT OR IGNORE`; tests as in [testing.md](testing.md); a README with tables, API, tools, metrics, widgets and events.

## Change the schema

Add the next numbered file in `migrations/` and run `npm run db:migrate`. A
migration that production has applied never changes.

SQLite cannot drop a CHECK constraint in place: add a new column, copy, drop
the old one (see `migrations/0007_crm_leads_stages.sql`). Never drop and
recreate a table that others reference with `ON DELETE CASCADE`.

A new field also needs the Zod schema, the SQL aliases, the form, the list
column, the MCP tool's input and a test.

## React to another module

Add the event and its payload to `src/modules/events.ts`, call `ctx.emit` after
the write, and handle it in the other module's `events`. Handlers must be
idempotent, because a failed delivery runs again
([deliveries and retries](architecture.md#deliveries-and-retries)).

## The contract

`ServerModule` (all optional except id, name, description):

| Field | Mounted at / used by |
| --- | --- |
| `requires` | Startup check; also allows importing that module's `shared/` and `client/`. |
| `api` | `/api/<id>/*`, signed-in users and API tokens. |
| `publicApi` | `/api/public/<id>/*`, anonymous. Validate, rate-limit, never leak other records. |
| `site` | Public SSR routes at `/`. |
| `siteLinks` | Fixed header links on the public site. |
| `siteMenu` | Header links read from data on each page view (e.g. pages placed in the menu). One fast query. |
| `tools` | MCP `tools/list` and `tools/call`; also listed in `llms.txt`. |
| `metrics` | `/api/metrics`, KPI cards, `core_metrics` tool. One that throws is named in `failed`; the others still answer. |
| `events` | Reactions to other modules' events. |
| `search` | Command palette and `core_search` tool. One that throws is named in `failed`; the others still answer. |
| `sitemap` | `/sitemap.xml` entries. |
| `home` | Public home page: an optional hero (headline, lead, description) and sections below it, e.g. the content module's latest posts. Without a hero, `/` is the starter home (`src/worker/site/starter-home.tsx`) and the sections show inside it. |

`ClientModule`: `nav`, `routes` (relative to `/app`, use `lazy`), `widgets`,
`quickActions`, `dev` (developer panel notes: for each route, its files, MCP
tools and starter prompts for a coding agent; required for every route).

## Switching modules off

Remove the id from `modules` in `sistemele.config.ts`. Routes, navigation,
widgets, metrics, tools and public pages disappear. Tables stay (migrations are
append-only), so switching back on loses nothing. A module that others
`require` cannot be switched off alone; the Worker refuses to start and says why.

## Boundaries

- Read another module's tables only for snapshots (e.g. invoices copy the contact's details when issuing). Never write them.
- Every public endpoint is rate-limited and returns the same answer whether or not a record exists, where that matters.
