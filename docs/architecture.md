# Architecture

## One Worker, four surfaces

```text
                         ┌──────────────────────── Cloudflare Worker (src/worker/app.ts) ────────────────────────┐
request ─► securityHeaders ─► contextMiddleware ─► csrfGuard ─► requireSignedIn (API only) ─► route
                                    │
                                    └─ resolves user (API token → session cookie), builds ModuleContext;
                                       a bad token ends here with 401

routes:   /api/auth/*          sign-in link, verify, logout, session          (public)
          /api/public/<mod>/*  module publicApi (forms), customerLinks.api    (public, rate-limited)
          /api/*               core API + module api                          (signed in)
          /mcp                 MCP JSON-RPC                                    (Bearer token)
          /robots.txt /health
          /q/:t, /i/:t         module customerLinks.pages                     (SSR, no JS, noindex)
          /sitemap.xml /llms.txt
          /, /contact, /privacy, /docs + module site routes (/products, /blog) (SSR, no JS)
          /app, /app/*         SPA shell from static assets                    (noindex)
          anything else        static asset or SSR 404; under /api a JSON 404
```

Static build files under `/assets/*` skip the Worker entirely
(`run_worker_first` in `wrangler.jsonc`).

With `site.mode: "internal"` the website is not mounted: no core pages, no
`/sitemap.xml` or `/llms.txt`, no module `site` or `publicApi`. `/` redirects to
`/app` and every answer of the Worker is `noindex`. See [modules.md](modules.md#without-a-website).

## ModuleContext

Every request gets one `ModuleContext` (`src/worker/context.ts`). Services take
it as their first argument, which is why the same function serves the REST
route, the MCP tool, event handlers and tests:

| Member | Purpose |
| --- | --- |
| `db` | `Db` wrapper over D1: `all`, `first`, `value`, `run`, `batch`, `prepare`. |
| `user` | `SessionUser` or `null` on public routes. |
| `siteMode` | `"public"`, or `"internal"` without a website. |
| `requireRole(min)` | Throws 401/403; returns the user. |
| `audit(entry)` | Appends to `audit_log`, with the person, the API token and the channel of the request. |
| `auditStatement(entry, onlyIf?)` | The same entry as a statement for `db.batch`, so the change and its audit row are saved together or not at all. `onlyIf` is a condition that holds only when the change took effect. |
| `emit(event, payload)` | Records a delivery per handling module, then calls each handler in module order. Errors are logged, audited and retried by the Cron Trigger, never thrown back. |
| `business()` | Seller profile from Settings (cached per request). |
| `emailCapReached()` | True when this person's hourly email cap is used up. Ask before a write that ends in an email. |
| `sendEmail(email)` | Resend, or console in development; always logged. Returns the status and, if it was not sent, the reason. To tell staff, use `notifyStaff(ctx, message)` from `src/worker/email/staff.ts`. See [email.md](email.md). |
| `waitUntil(promise)` | Work after the response (emails). |

## Errors

Throw `AppError` (or a helper such as `notFound`) for what a person can fix.
It becomes `{ error: { code, message, issues? } }`, over REST and in the result
of an MCP tool, and is not logged.

Any other error in a request answers 500 (an `isError` result for a tool) with
a short code in `error.id` and at the end of the message: "Something went wrong
on our side. Try again. If it happens again, tell us this code: k7m2x9q4".
`reportError` (`src/worker/lib/errors.ts`) writes one entry with the same code
to the Worker log. Search for the code in the Worker's logs in the Cloudflare
dashboard:

```text
[sistemele] unhandled error k7m2x9q4 POST /mcp crm_get_contact user=usr_01… Error: … and its stack
```

A screen that shows the server's message shows the code with it. Dashboard
cards and the toasts for saving and resetting the dashboard have their own
sentence and add the code (`withCode` in `src/app/dashboard/WidgetFallback.tsx`).
These failures have no code, or the person does not see it:

- **A metric, a module's search or a module's setup steps.** The request still answers, names them in `failed`, and logs each one.
- **A home page section or a menu.** The page leaves it out and logs it.
- **An invitation or quote email that breaks before it is sent.** The person or the quote is saved, the answer says that the email failed, and the error is logged.
- **Event handlers and work after the response.** Nobody is waiting for an answer. Failed handlers and staff emails are logged under their own names, such as `[events]`. The kit does not catch an error while it writes the sign-in email after the response, or in the Cron Trigger itself.
- **The command palette.** A search that fails is logged with a code, but the palette shows its own sentence without it.
- **The contact form.** It has its own error page, without a code, and its own log line, which prints the error as it is.

A public page that throws, such as a quote link, answers with the JSON above
and not with a page.

To log an error yourself, call `logError(label, error)`, not `console.error`:
it removes email addresses and quoted JSON ([what stays](security.md#request-protection)).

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
- D1 binds at most 100 parameters per statement and a document can have 200 lines. A list that comes from data goes in as one JSON parameter: `WHERE id IN (SELECT value FROM json_each(?))`.
- Derived values (stock on hand, paid amount) are recomputed from their ledger in the same batch rather than incremented.

## Dashboard SPA

React 19 + React Router (lazy routes per module) + TanStack Query. The shell
builds navigation from enabled modules; the dashboard grid (dnd-kit) renders
widgets from the widget registry and saves layouts to `dashboard_layouts`.
See [dashboard.md](dashboard.md).

### When a screen breaks

A screen that crashes, or whose code does not load, shows an error in its own
place (`BrokenScreen` in `src/app/router.tsx`). The menu keeps working, **Try
again** reloads the page, and opening another screen clears the error. In
Settings the tabs stay too. The shell, the sign-in page and `/app/design` show
it on the whole page. People read what happened in plain words; the error itself
is in the browser console. The screens of a new module get this without any code.

A deploy removes the files of the version before it, so a tab that was open can
ask for a screen that is gone. Then the page reloads by itself, to the screen
the person wanted (`src/app/lib/new-version.ts`), but only when:

- **A screen was being opened.** The one before it is closed by then, so the reload closes no form. A dashboard card that does not load never reloads the page: it says so and offers Try again.
- **The server has another version than the tab.** Without a connection, or when the file is really broken, the error screen shows.
- **Nothing is being saved.** The page waits for a change that the screen before was still sending. If that fails, or is not done within five seconds, the error screen says so instead.
- **The tab has not reloaded from this version before.** `sessionStorage` remembers it, so the page cannot reload in a loop.

If a part of a screen loads its own code with `React.lazy`, such as a dialog, put
an error boundary around it, as the dashboard does around every card. Without
one, a failed load takes the place of the whole screen and of what was typed there.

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
