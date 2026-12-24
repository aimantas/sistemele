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
  server/routes.ts       thin Hono routes → services (api, publicApi, site, customerLinks)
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
npm run module:new bookings "Bookings" "service:text, date:date, price:money?, status:new|confirmed|done, customer:contact"
```

The id, the name in the menu, and the fields as `name:type`. That gives you a
working module: the table, the API, five MCP tools (list, get, create, update,
delete), a list with search and a filter, a form, a dashboard card, a metric,
demo data, a README and tests. It is registered in `src/modules/server.ts` and
`client.ts` and switched on in `sistemele.config.ts`. Then `npm run db:migrate`
and `npm run dev`.

| Type | Holds | Stored as |
| --- | --- | --- |
| `text`, `long` | One line (200 characters), or several (5,000) | TEXT |
| `email`, `phone`, `url` | Checked where it can be; `url` is http or https | TEXT |
| `integer`, `number` | A whole number, or one with decimals | INTEGER, REAL |
| `money` | An amount, 0 or more. `price` becomes `priceCents` | INTEGER, cents |
| `percent` | 0–100%. `discount` becomes `discountBps` | INTEGER, basis points |
| `date`, `time` | A calendar date, and a time of day in the company's time zone | `YYYY-MM-DD`, `HH:MM` |
| `boolean` | Yes or no, no at first | 0 or 1 |
| `new\|confirmed\|done` | One of these, the first one at first. The first such field is the filter of the list | TEXT with a CHECK |
| `contact` | A CRM contact. `customer` becomes `customerId`, and answers also have `customerName` | TEXT, references `contacts` |
| `teammate` | A person on the team, the same way | TEXT, references `users` |

- A field is needed unless it ends in `?`: `price:money?`.
- The first needed `text` field is what lists, search and the audit log call a record by, so there must be one.
- The script says what it calls one of them ("booking"). When that is wrong, give both: `"Staff/Employee"`.
- A name the code around it already uses gets another one there: "Cases" becomes `CaseRecord`, because `case` is a JavaScript word. People still read "case".
- Without fields you get `name:text, notes:long?`.
- Everything is checked before the first file is written, and existing files are never overwritten. To start over, delete what the script made and take the module out of the four files it is registered in (`seed/99_search_text.sql` is one); it refuses to run on leftovers.
- The migration gets the number after the highest one in use.

What it does not write is what only you know: rules between fields, who may do
what beyond "members may", events, public pages. What to keep to when you
change or add code:

- **Tables.** TEXT ids (`newId("<prefix>")`), `created_at` and `updated_at` as ISO text with a `strftime('%Y-%m-%dT%H:%M:%fZ','now')` default, cents and bps as integers, CHECK constraints for enums, indexes for list filters, and `search_text TEXT NOT NULL DEFAULT ''` on a table people [search](#search). Then `npm run db:migrate`.
- **Schemas.** `.trim()`, `.max()` and messages a customer understands. Response types in camelCase.
- **Services.** One exported function per use case. Reads check the role, alias columns to camelCase and return `{ items, total }` for lists; search uses `textSearch(q, "search_text")`, never `LIKE` on typed text, and every write keeps `search_text` up to date ([Search](#search)). Multi-row writes go in one `ctx.db.batch([...])`. Errors are `notFound("Booking")`, `conflict("…")`, `badRequest("…")` and `forbidden()` from `@/worker/lib/errors`. A write that could hand the installation to someone else (people, roles, payment details, keys) also calls `requireAccountManager(user)` from `src/worker/auth/token-scope.ts`, so an API token needs an owner's permission. A write looks like this:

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

- **Routes and tools.** Both call services with `getContext(c)` or `ctx` and hold no logic or SQL. Read the body with `readJson` and the query with `readQuery` (`src/worker/lib/validate.ts`), so bad input is a 400 or 422, never a 500. Signed-in routes go in `api`. Anonymous ones go in `publicApi` with `enforceRateLimit`, or in `customerLinks` when a customer reaches them from a link you sent. Tools: [Adding an MCP tool](extending.md#adding-an-mcp-tool).
- **Screens.** The kit in `@/app/ui`, hooks in `client/api.ts`, `fieldError(error, "field")` in forms, a back link on detail pages. Write a note in `client/dev.ts` for every route.
- **Dashboard.** A [widget or metric](dashboard.md) if there is a number or a list worth seeing daily, and a [setup step](dashboard.md#the-setup-checklist) if a new installation has something to do first.
- **Staff email.** `notifyStaff` tells the team what a customer did ([email.md](email.md)). Never send to `business.email` yourself: it is empty in a new installation.
- **Seed, tests, README.** Fictional data with `INSERT OR IGNORE`; a test for every rule you add, as in [testing.md](testing.md); a README with tables, API, tools, metrics, widgets and events.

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

## Search

A table people search has a `search_text` column: one line per field, the title
first, in lower case and without accents, so "savarza" finds "Sąvarža". The
scaffold sets it up. The helpers are in `src/worker/lib/search.ts`.

- **Write** it with `searchText(title, ...otherFields)` in the same INSERT as the record. For a phone number, pass the number and `phoneDigits(phone)`.
- **Edit** it with `searchEdit`, which rewrites it only when a searched field changes. Run the update again when it changed no row: another edit came first, and its text would be lost.
- **Read** it with `textSearch(q, "search_text")`, in the list and in `search()`. Every word must match, in any order, and titles that start with the query come first.
- **Accept** it with `searchQuerySchema` (`src/shared/search.ts`), up to 100 characters, as `q` in routes and `query` in tools.
- **Seed files** leave it out. `seed/99_search_text.sql` runs last and fills it for every demo row; the scaffold adds your table there, so change those two lines when you rename the table or its fields.
- **A table that already has rows** gets the column and its first values in a new migration: copy `migrations/0011_search_text.sql`. Letters it does not know, such as ř, fold when the record is saved again.

## The contract

`ServerModule` (all optional except id, name, description):

| Field | Mounted at / used by |
| --- | --- |
| `requires` | Startup check; also allows importing that module's `shared/` and `client/`. |
| `api` | `/api/<id>/*`, signed-in users and API tokens. A token's limits (read only, modules, expiry) are checked before your route runs, and the same goes for `tools`. |
| `publicApi` | `/api/public/<id>/*`, anonymous. Validate, rate-limit, never leak other records. Off without a website. |
| `site` | Public SSR routes at `/`. Off without a website. |
| `customerLinks` | `pages` at `/` and `api` at `/api/public/<id>/*`, for links you send to one customer (`/q/:token`). They also work without a website, so every address needs an unguessable token and every page `noindex`. |
| `websiteOnly` | `true` when the module only fills the website (content): it is off without one. Set it in both halves. |
| `siteLinks` | Fixed header links on the public site. |
| `siteMenu` | Header links read from data on each page view (e.g. pages placed in the menu). One fast query. |
| `tools` | MCP `tools/list` and `tools/call`; also listed in `llms.txt`. |
| `metrics` | `/api/metrics`, KPI cards, `core_metrics` tool. One that throws is named in `failed`; the others still answer. |
| `events` | Reactions to other modules' events. |
| `search` | Command palette and `core_search` tool. One that throws is named in `failed`; the others still answer. |
| `sitemap` | `/sitemap.xml` entries. |
| `home` | Public home page: an optional hero (headline, lead, description) and sections below it, e.g. the content module's latest posts. Without a hero, `/` is the starter home (`src/worker/site/starter-home.tsx`) and the sections show inside it. |
| `setup` | Which of the module's [setup steps](dashboard.md#the-setup-checklist) are done: the Getting started card, `/api/setup` and the `core_setup_status` tool. One fast query each. One that throws is named in `failed`; the others still answer. |

`ClientModule`: `nav`, `routes` (relative to `/app`, use `lazy`), `widgets`,
`quickActions`, `setupSteps` (the title, text and link of each setup step),
`dev` (developer panel notes: for each route, its files, MCP tools and starter
prompts for a coding agent; required for every route).

### Names

The id decides where a module's API is and what its tools and metrics are
called, so the names are checked when the Worker starts
(`src/worker/lib/validate-modules.ts`). If one does not fit, the Worker refuses
to start and says which module, which name and what to change.

| Name | Rule |
| --- | --- |
| `id` | 2 to 31 lowercase letters and digits, starting with a letter. No two modules share one. Not a name of the core: `auth`, `public`, `core`, `mcp`, or the first part of a core API path, such as `settings`, `team` or `search`. |
| Tools | Start with the id and `_`: `bookings_list_bookings`. No name twice. |
| Metric keys | Start with the id and a dot: `bookings.total`. No key twice. |

`npm run module:new` keeps to these rules.

To rename a module that is already in use, first let its waiting event
deliveries finish (Settings → Events), before you update a kit that did not
check names yet. Afterwards create new API tokens in place of those limited to
that module, and add its number cards to the dashboard again: tokens, deliveries
and saved cards remember the old name.

## Switching modules off

Remove the id from `modules` in `sistemele.config.ts`. Routes, navigation,
widgets, metrics, tools and public pages disappear. Tables stay (migrations are
append-only), so switching back on loses nothing. A module that others
`require` cannot be switched off alone; the Worker refuses to start and says why.

## Without a website

`site.mode: "internal"` in `sistemele.config.ts` switches off the core's public
pages, every module's `site` and `publicApi`, and `websiteOnly` modules.
`customerLinks` stay. A new public page is therefore off in an internal tool
unless you declare it a customer link. `tests/site-mode.test.ts` takes the
addresses from the registry and checks both modes.

A module that stays on cannot require a `websiteOnly` one: the Worker refuses to
start and says what to change.

Code that mentions the website checks first: `ctx.siteMode` while it answers a
request, `hasWebsite` (`src/shared/site.ts`) in the dashboard and in tool
descriptions.

## Boundaries

- Read another module's tables only for snapshots (e.g. invoices copy the contact's details when issuing). Never write them.
- Every public endpoint is rate-limited and returns the same answer whether or not a record exists, where that matters.
