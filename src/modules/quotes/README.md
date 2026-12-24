# Quotes module

Priced offers for CRM contacts. Staff build a quote from line items, send it,
and the customer opens a private link to accept or decline. Acceptance moves
the linked deal to **won** and, with the invoices module on, turns into an
invoice in one click.

- Requires: `crm` (contacts and deals). Set in `requires`.
- Server: `server/index.ts` (module), `service.ts` (all rules), `routes.ts`
  (REST + public answers), `site.tsx` (`/q/:token`), `tools.ts` (MCP).
- Shared: `shared/schema.ts` (Zod input schemas, types, status helpers).
- Client: `client/index.tsx` (nav, routes, widget, quick action) and lazy pages.
- Developer panel (dev mode): `client/dev.ts` lists each page's files, MCP tools and starter prompts for a coding agent; `tests/dev-panel.test.ts` checks it.
- Tests: `tests/quotes.test.ts`. Demo data: `seed/04_quotes.sql`.

## Statuses

| Status     | Stored? | Meaning                                                                 |
| ---------- | ------- | ----------------------------------------------------------------------- |
| `draft`    | yes     | Being prepared. The only editable and deletable state.                 |
| `sent`     | yes     | Has a private customer link, normally emailed; waiting for the customer. |
| `expired`  | no      | Derived: stored `sent` and `valid_until` is before today (business time zone). Cannot be accepted. |
| `accepted` | yes     | Customer (or staff on their behalf) accepted. Locked.                    |
| `declined` | yes     | Customer (or staff) declined. Locked.                                    |

Transitions: `draft → sent` (send), `sent → sent` (send again: new link, old
one stops working), `sent | expired → draft` (revise: clears the link),
`sent → accepted | declined` (customer link or staff), `draft | expired →
accepted | declined` (staff override only). Accepted and declined quotes are
never edited; duplicate them to make a new offer.

API responses always report the derived status, so `status: "expired"` is
visible everywhere while the row stays `sent`.

## Numbers and money

- Number: `nextDocumentNumber(db, "quotes", business.quotePrefix, year of issue date)`,
  e.g. `Q-2026-0007`. Gaps after a failed write are acceptable for quotes. Quotes
  count in a row of their own (`Q-2026:quotes` in `sequences`), so they never use
  up an invoice number.
- Defaults: issue date = today in `config.timezone`, valid until = issue date
  + 30 days, currency = business currency, line VAT = business
  `defaultVatRateBps` when `vatRateBps` is left out.
- Money is integer cents, VAT and discounts are basis points, and quantities have
  at most 4 decimals. A line is rounded once and VAT once per rate; half a cent
  rounds up (see Data in `docs/architecture.md`). The server prices
  every line with `priceLines` from `src/shared/lines.ts`; any totals a client
  sends are ignored.
- The editor (`src/app/components/LineItemsEditor.tsx`, shared with invoices)
  reads numbers as people type them: `2.5`, `2,5`, `1,500.40`, `1 500,40`. A
  number it cannot read is `null`, shows a message under its field and blocks
  saving: the page sends lines only when `lines.every(lineReady)`. A message
  from the server stays under its field until the value changes.

## Tables (`migrations/0004_quotes.sql`)

- `quotes`: number, contact, optional deal, status, dates, currency, stored
  totals, notes, terms, `public_token_hash` (SHA-256 of the customer link
  token; the token itself is never stored), `sent_at`, `responded_at`.
- `quote_lines`: position, optional product, description, quantity, unit,
  unit price, VAT, discount, computed net.
- `invoices.quote_id` (owned by the invoices module) links an invoice back.

Amounts are computed when the lines are saved and shown as stored after that, so
the amounts of a sent quote never change. An invoice made from the quote copies them.

## REST API (`/api/quotes`, signed in, role member+)

| Method | Path              | Body / query                                                                     | Result |
| ------ | ----------------- | -------------------------------------------------------------------------------- | ------ |
| GET    | `/`               | `status` (draft, sent, accepted, declined, expired, or `awaiting` = sent + expired, oldest sent first), `contactId`, `dealId`, `q` (number or contact name), `limit`, `offset` | `{ items, total }` with `contactName`, `dealTitle` |
| POST   | `/`               | `{ contactId, dealId?, issueDate?, validUntil?, notes, terms, lines }`          | `201` quote detail |
| GET    | `/:id`            |                                                                                  | quote + `lines`, `vatGroups`, `contact`, `seller`, `buyer`, `invoiceId` |
| PATCH  | `/:id`            | any create field, `updatedAt?`; `lines` replaces all lines                                    | detail; `409` unless draft, or if the quote changed while it was being saved |
| DELETE | `/:id`            |                                                                                  | `{ ok }`; `409` unless draft |
| POST   | `/:id/send`       | `{ message?, updatedAt? }`                                                                   | `{ quote, publicUrl, email, summary }`, see Sending; `422` without contact email or with a past valid-until date, `429` at the hourly email cap |
| POST   | `/:id/revise`     |                                                                                  | detail (draft, link cleared) |
| POST   | `/:id/mark`       | `{ status: "accepted" \| "declined", updatedAt? }`                                           | detail; emits the event; `409` if already answered, or if the quote changed while it was being marked |
| POST   | `/:id/duplicate`  |                                                                                  | `201` new draft |

Validation errors are `422` with `error.issues` keyed by path, e.g.
`lines.0.quantity`, `contactId`, `validUntil`. A line whose `productId` is not
in the catalog is `lines.N.productId`, checked before a number is used
(`assertProducts` in `src/worker/lib/products.ts`, shared with invoices).

An edit replaces the lines only while the quote is still the draft that was
read: every statement in the batch checks the status and `updated_at`, so an
edit that loses to a send or to another edit changes nothing. Send, revise and
mark check the same. The customer's answer also checks its own link, so it
never lands on a version that was sent after it.

`PATCH`, `send` and `mark` take an optional `updatedAt`: the version the person
or agent has in front of them. If the quote changed since, the answer is `409`
and nothing happens. The dashboard always sends it; agents should too.
Without it, only a change during the request itself is caught.

## Sending

`sendQuote` runs in this order:

1. Everything that can fail: the checks, the hourly email cap, the email text.
   An error up to here means nothing changed and the previous link still works.
2. One batch: status, link, `sent_at` and the audit row, only for the version
   that was read. An edit or another send in between is a `409`.
3. The `quote.sent` event.
4. The email. From step 2 on the quote is sent and nothing throws, so a failed
   email is part of the result, not an error.

`email.status` is `sent`, `logged` (no email delivery, or the demo) or
`failed`. `email.reason` says why it was not sent, and `summary` says the
outcome in one sentence; the dashboard shows it and agents can repeat it. A
failed email also leaves a `quote.email_failed` audit row, and the typed
message stays in the Send dialog for another try.

`publicUrl` is returned in every case and only by `send`, because only its hash
is stored. The quote page shows it in the Customer link card until staff hide
the card, leave or reload, so they can pass it on themselves when the email did
not go out. "Send again" makes a new one and ends the old one, so the card also
goes away when the quote was sent again elsewhere.

## Customer side (no sign-in)

Both are `customerLinks`: they also work without a website
(`site.mode: "internal"`), where the page has no menu.

- `GET /q/:token`: the quote rendered with `DocumentView` (seller from the
  business profile, buyer from the contact), `noindex` and `no-store`. Sent and
  unexpired quotes show two plain HTML forms (no JavaScript). `?done=accepted|declined`
  shows the result; unknown or revoked tokens get a 404 page. Also answers
  `Accept: text/markdown` for agents.
- `POST /api/public/quotes/:token/accept` and `/decline`: form posts get a
  `303` back to `/q/:token?done=…` (or `?error=closed|rate_limited`), JSON gets
  `{ ok, status, number }`. Rate-limited to 20 answers per IP per hour.
  Repeating the same answer is a no-op; a different answer on a closed quote is
  `409`. An answer that crosses a revision or a new send is `404`, like any
  other use of a replaced link. Sets `responded_at`, emits the event and emails
  staff (`notifyStaff`): the address in Settings → Company or, while it is
  empty, every owner and admin.

The token is the only permission: 32 random bytes, looked up by hash, so one
link never reveals another quote.

## Events (`src/modules/events.ts`)

| Emitted          | When                                  | CRM reaction                                   |
| ---------------- | ------------------------------------- | ---------------------------------------------- |
| `quote.sent`     | every send (including send again)     | deal lead/qualified → proposal, timeline entry |
| `quote.accepted` | customer link or staff mark           | deal → won (value set if 0), timeline entry    |
| `quote.declined` | customer link or staff mark           | timeline entry                                 |

## MCP tools

`quotes_list`, `quotes_get`, `quotes_create` (lines in cents and bps; VAT
optional), `quotes_update_draft`, `quotes_send` (returns the private link and
says whether the email went out), `quotes_mark`. Revise, duplicate and delete
stay in the dashboard on purpose.

## Metrics and widgets

- `quotes.open_value` (money): total of sent, unexpired quotes; hint
  "N awaiting answer".
- `quotes.acceptance_rate_90d` (percent): accepted ÷ (accepted + declined)
  answered in the last 90 days.
- Widget `quotes.awaiting`: sent quotes oldest first with days waiting and
  expiry warnings (3 days or less, or expired). Used by the Sales template.
- Setup step `quotes.first-quote`: done once a quote has been sent. Revising the
  only one makes it a draft again and reopens the step.

## Search and navigation

Search matches words of the quote number and the contact's name; global search links to
`/app/quotes/:id`. Dashboard routes: `/app/quotes` (status tabs, search),
`/app/quotes/new?contactId=&dealId=` (prefilled editor), `/app/quotes/:id`
(preview, send, copy link, revise, mark, duplicate, print, delete draft,
create invoice), `/app/quotes/:id/edit`. Quick action: "New quote".

## Invoices

When the `invoices` module is enabled, an accepted quote shows **Create
invoice**, which calls `POST /api/invoices/from-quote/:quoteId` (owned by the
invoices module) and opens `/app/invoices/:id`. Once a non-void invoice points
at the quote, `GET /api/quotes/:id` returns its `invoiceId` and the button
becomes **Open invoice**.

## Extending

- New statuses: add to `QUOTE_STATUSES`, the migration `CHECK`, the guards in
  `service.ts` and the badge tones in `client/parts.tsx`.
- Per-customer validity or terms: read them from the contact in
  `createQuote` before the defaults.
- Seller/buyer snapshots: quotes print the live business profile and contact.
  If quotes must freeze them like invoices, add `seller`/`buyer` JSON columns
  in a new migration and fill them on send.
- Keep every rule in `service.ts`; routes and tools stay thin wrappers.
