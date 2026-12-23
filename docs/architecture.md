# Architecture

## One Worker, four surfaces

```text
                         ┌──────────────────────── Cloudflare Worker (src/worker/app.ts) ────────────────────────┐
request ─► securityHeaders ─► contextMiddleware ─► csrfGuard ─► requireSignedIn (API only) ─► route
                                    │
                                    └─ resolves user (API token → session cookie), builds ModuleContext;
                                       a bad token ends here with 401

routes:   /api/auth/*          sign-in link, verify, logout, session          (public)
          /api/public/<mod>/*  module publicApi (forms, quote accept)         (public, rate-limited)
          /api/*               core API + module api                          (signed in)
          /mcp                 MCP JSON-RPC                                    (Bearer token)
          /sitemap.xml /robots.txt /llms.txt /health
          /, /contact, /privacy + module site routes (/products, /q/:t, /i/:t) (SSR, no JS)
          /app, /app/*         SPA shell from static assets                    (noindex)
          anything else        static asset or SSR 404; under /api a JSON 404
```

Static build files under `/assets/*` skip the Worker entirely
(`run_worker_first` in `wrangler.jsonc`).

## ModuleContext

Every request gets one `ModuleContext` (`src/worker/context.ts`). Services take
it as their first argument, which is why the same function serves the REST
route, the MCP tool, event handlers and tests:

| Member | Purpose |
| --- | --- |
| `db` | `Db` wrapper over D1: `all`, `first`, `value`, `run`, `batch`, `prepare`. |
| `user` | `SessionUser` or `null` on public routes. |
| `requireRole(min)` | Throws 401/403; returns the user. |
| `audit(entry)` | Appends to `audit_log`, with the person, the API token and the channel of the request. |
| `auditStatement(entry, onlyIf?)` | The same entry as a statement for `db.batch`, so the change and its audit row are saved together or not at all. `onlyIf` is a condition that holds only when the change took effect. |
| `emit(event, payload)` | Records a delivery per handling module, then calls each handler in module order. Errors are logged, audited and retried by the Cron Trigger, never thrown back. |
| `business()` | Seller profile from Settings (cached per request). |
| `emailCapReached()` | True when this person's hourly email cap is used up. Ask before a write that ends in an email. |
| `sendEmail(email)` | Resend, or console in development; always logged. Returns the status and, if it was not sent, the reason. To tell staff, use `notifyStaff(ctx, message)` from `src/worker/email/staff.ts`. See [email.md](email.md). |
| `waitUntil(promise)` | Work after the response (emails). |

## Modules

A module is a folder with a server half and a client half that implement
`ServerModule` and `ClientModule` (`src/modules/types.server.ts`,
`types.client.ts`). Registries (`src/modules/server.ts`, `client.ts`) map ids to
implementations; `sistemele.config.ts` picks which are enabled and in what order.
`requires` is checked at startup. See [modules.md](modules.md).

## Events instead of imports

```text
quotes ──quote.sent──────► crm: deal → proposal, timeline entry
quotes ──quote.accepted──► crm: deal → won, timeline entry
invoices ─invoice.issued─► catalog: stock "sale" movements · crm: timeline
invoices ─invoice.voided─► catalog: stock "return" movements
invoices ─invoice.paid───► crm: timeline
catalog ──stock.low──────► (yours: notify purchasing, create a task …)
```

Events are typed in `src/modules/events.ts`. Handlers run in the same request,
after the emitting write has committed, and must be idempotent (catalog uses a
unique index on `(product, reference)`).

### Deliveries and retries

`ctx.emit` first writes one row per handling module to `event_deliveries`
(`src/worker/events/deliveries.ts`), then runs the handlers. A handler that
throws does not fail the request: its row stays `pending` and the Cron Trigger
(every 5 minutes, `src/worker/events/process.ts`) retries it after 1, 2, 4 …
up to 60 minutes. After 8 attempts it is `failed` and appears in
Settings → Events, where an admin retries it once the cause is fixed (or an
agent with `core_list_event_deliveries` and `core_retry_event_delivery`).

- **At least once.** A handler may run again after a retry, so it must be idempotent.
- **In order per module.** While a module has a delivery waiting for a retry, its newer deliveries wait behind it, so a void is never applied before the issue it reverses. A delivery that gave up no longer holds the queue.
- **Same person.** Retries run as the person who caused the event (with no more access than they had then or have now), or nobody if they were disabled since.
- **Kept 30 days.** Delivered rows are pruned after 30 days; failed ones stay until retried.
- **Known gap.** The delivery is written right after the emitting write, not in the same transaction: a Worker that dies between the two loses the event. If recording itself fails, handlers still run once, without retries.

## Data

- D1 (SQLite). One migration per module in `migrations/`, applied in filename order by Wrangler.
- Conventions: prefixed TEXT ids, ISO-8601 UTC timestamps, money in cents, VAT in basis points, JSON in TEXT columns only for snapshots and tags.
- Amounts use exact decimals, never floats (`src/shared/money.ts`). A line is its quantity (at most 4 decimals) times the unit price, less the discount, rounded once to whole cents. Half a cent rounds up. VAT is rounded once per rate, on the sum of the lines with that rate.
- Quotes and invoices are priced when their lines are saved. After that every view shows the stored amounts, so the amounts of a sent quote or an issued invoice never change. VAT per rate comes from the stored line amounts (`vatByRate`).
- Multi-statement writes use `db.batch([...])`, which D1 runs as a transaction.
- Derived values (stock on hand, paid amount) are recomputed from their ledger in the same batch rather than incremented.

## Dashboard SPA

React 19 + React Router (lazy routes per module) + TanStack Query. The shell
builds navigation from enabled modules; the dashboard grid (dnd-kit) renders
widgets from the widget registry and saves layouts to `dashboard_layouts`.
See [dashboard.md](dashboard.md).

## Public site

React components rendered to static HTML on the Worker (`renderToStaticMarkup`),
with inline CSS and no client JavaScript. Every page can also return Markdown
when the client sends `Accept: text/markdown`. See [seo.md](seo.md).

## Security model

Sessions are random 256-bit tokens stored hashed; cookies are HttpOnly,
SameSite=Lax and `__Host-` prefixed on HTTPS. Cookie-authenticated writes must
come from the app origin. API tokens are hashed, revocable, and limited to
a role no higher than their owner's, to read or write, to chosen modules and to
a date. See [security.md](security.md).
