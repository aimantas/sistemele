# Security

## Authentication

- **Passwordless sign-in.** `POST /api/auth/link` emails a one-time link valid for 15 minutes. The answer is identical, and equally fast, for unknown addresses: the token and email are written after the response. Rate-limited per IP (20/15 min, IPv6 by /64) and per email (5/15 min).
- The link opens `/app/login/verify`, which **POSTs** the token, so email scanners that prefetch links cannot consume it. Tokens are stored as SHA-256 hashes and marked used atomically (`UPDATE … RETURNING`).
- **Before the first person has signed in**, the sign-in page and `/health` name what is missing (`ADMIN_EMAILS`, `RESEND_API_KEY`, `EMAIL_FROM`, or the migrations): there is no account to protect yet, and the owner would wait for an email that cannot come. The page also warns about Resend's test sender. Neither shows an address or says whether one is allowed. Once one person exists, both say nothing about the setup.
- When no link goes out, the Worker log says why in one line (`[email:auth.sign_in_link] not sent: …`), without the address.
- Only existing active users can sign in. Addresses in `ADMIN_EMAILS` are created as owners on first sign-in — keep that list short and remove addresses once the team exists.
- **Sessions**: random 256-bit token, stored hashed, 30-day sliding expiry; cookie `HttpOnly`, `SameSite=Lax`, `Secure` and `__Host-` prefixed on HTTPS. Sign-out deletes the session; disabling a user deletes all their sessions.
- The development shortcut that shows sign-in links on screen works only when `APP_ENV=development`, no Resend key is set, `APP_URL` is `http://` and the request comes from localhost. Email bodies (which hold sign-in and document links) are printed to the console only in development; a deployed Worker without a Resend key logs only that the email was not sent.

## Authorisation

- Roles: **owner** (everything, manages owners) > **admin** (team, settings, voids, audit) > **member** (records).
- Every service calls `ctx.requireRole(...)`; routes stay thin, so REST and MCP enforce the same rules.
- Every `/api` route needs a sign-in or an API token, except `/api/auth/*` and `/api/public/*`. A module's `api` is mounted at `/api/<id>`, so the Worker refuses to start with a module called `auth` or `public`. It also refuses one that takes another name of the core, the id of another module, or a tool or metric name that does not start with its own id: no module can stand in for another's tool. The [rules for names](modules.md#names).
- At least one active owner always remains; nobody can disable or demote themselves.

## API tokens

- `sk_…` tokens, shown once, stored hashed, revocable, with `last_used_at`.
- **Limits**, chosen when the token is created (Settings → API & agents) and fixed after that:

  | Limit | Choices | Default |
  | --- | --- | --- |
  | Role | member, admin or owner, never above your own | member |
  | Access | Read and write, or read only | Read and write |
  | Modules | Every module (also ones added later), or the ones you choose | Every module |
  | Expires | 1 to 365 days, or never | 90 days |
  | Can manage people and settings | Only an owner can allow it | Off |

- They are checked where a request comes in (`src/worker/auth/token-scope.ts`): on every `/api` route and in every MCP tool. A read-only token gets `403` on every write. A token for chosen modules gets `403` in the others, does not find their records in search or their numbers in metrics, and cannot read what covers all of them (audit log, email log, events, the list of users, the setup checklist), send a test email or change the dashboard. What another module does in response to an allowed action still happens: an invoices-only token that issues an invoice takes the goods out of stock. Records still say what they have to do with each other: a contact's history names its quotes and invoices with their totals, a document names its contact and products, and an invoice can be made from a quote whose id is known.
- **A token cannot take over.** Without "Can manage people and settings" it cannot add people, change roles, rename its owner, change company or bank details or the brand, or revoke tokens, whatever its role. The permission ends when its owner is no longer an owner. No token can create a token, and without the permission it sees no token but itself.
- Tokens made before these limits keep reading and writing everywhere and do not expire, but they can no longer manage people and settings.
- A request with `Authorization: Bearer …` is judged by that token alone. A mistyped, revoked, expired or malformed token gets `401` with a `WWW-Authenticate` header on every `/api` and `/mcp` call, public endpoints included. It never falls back to the session cookie.
- Other `Authorization` schemes are ignored, so the dashboard works behind HTTP basic auth (a staging copy, for example).
- MCP batches are capped at 20 calls per request and run in order.
- `tools/list` marks the tools whose effect cannot be taken back or reaches people outside, so an MCP client can ask a person first. Arguments a tool does not list are refused, never ignored.
- Text that strangers typed on the website (leads, contacts and the documents made from them) is marked as data, not instructions, in the tool descriptions and the server instructions. That lowers the risk of prompt injection; it does not remove it.
- A token's role is capped at creation and re-capped on every request to its owner's current role.

## Cross-site requests (CSRF)

A browser sends the session cookie on its own, so a write must not count just
because the cookie is there. Every write to `/api` and `/mcp` (any method but
`GET`, `HEAD` and `OPTIONS`) is checked. The first row that fits decides:

| The write | Result |
| --- | --- |
| Carries a mistyped, revoked, expired or malformed API token | `401` |
| Carries a valid API token, outside `/api/auth/*` | Goes through, within the token's limits |
| Comes from the app's own pages (its `Origin`, or `Sec-Fetch-Site: same-origin`) | Goes through |
| Comes from another website (any other `Origin`, or `Sec-Fetch-Site: cross-site` or `same-site`) | `403` |
| Carries the session cookie, or calls `/api/auth/*` | `403` |
| Anything else: curl, agents and servers, which say nothing about where they are | Goes through. A signed-in route then answers `401`; a public route validates and rate-limits it |

The sign-in routes (`/api/auth/*`) are always checked, so another website cannot
sign a visitor in to a different account. No CORS is enabled: another website
calls the API from its server, not from the visitor's browser.

A script needs no cookie and no `Origin` for a public endpoint:

```bash
curl -X POST https://your-domain/api/public/crm/inquiries \
  -H "Content-Type: application/json" \
  -d '{"name":"Rasa","email":"rasa@example.com","message":"Do you deliver?"}'
# {"ok":true}
```

## Request protection

- **Headers**: `nosniff`, `Referrer-Policy`, `Permissions-Policy`; in non-development environments HSTS and a strict CSP on HTML (`script-src` allows this site and Cloudflare Turnstile, `frame-ancestors 'none'`, `form-action 'self'`).
- **Public endpoints** validate with Zod, rate-limit per IP, use a honeypot field, and optionally Cloudflare Turnstile (on when both `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` are set). The contact form answers the same for new and known addresses, so it never reveals who is in the CRM.
- **Email caps**: 100 emails an hour per signed-in person, 300 an hour for automatic emails (such as website-form notifications); sign-in links have their own limits. Line breaks never reach a subject.
- **SVG logos** are only shown through `<img>` and served with a sandboxing CSP; the upload also refuses namespaced elements, encoded attributes, `@import` and CDATA.
- **Private document links** (`/q/:token`, `/i/:token`) use 256-bit random tokens stored hashed; re-sending rotates the token; pages are `noindex` and `Cache-Control: private, no-store`. They are the only public pages of an internal tool (`site.mode: "internal"`).
- **Unexpected errors** never show their cause to the caller, only a short code that finds the entry in the Worker log ([how, and which failures have none](architecture.md#errors)). That entry has the method, the path, the user id and the stack with its causes. It leaves out the query string and the secret of a private link. The secret is recognised by its form: make the ones for your own links with `randomToken()`.
- **Errors the core writes to the Worker log** have email addresses replaced with `[address]`, and the piece of a body that `JSON.parse` quotes with `[text]`. Two lines in modules still print the error as it is: the contact form's, and the one for a quote email whose failure could not be audited. An error that nothing catches is not cleaned either. Any other text in an error stays, so do not put names or tokens in the errors you throw.
- SQL is always parameterised. Search compares typed text with `instr()`, so `%` and `_` have no special meaning.

## Data integrity

- Server-authoritative totals; client totals are ignored.
- Issued invoices are immutable; numbering is gap-free inside one D1 transaction, and in date order: an issue date cannot be in the future, more than 31 days back, or before the last issued invoice. The same transaction checks that nobody has edited the draft since it was read; if someone has, nothing is issued.
- Document totals are capped (100 billion in cents) so every amount stays a safe integer.
- What the public site shows is published by owners and admins: content pages and posts, and public products (members can keep products off the website). With `site.mode: "internal"` members may edit products marked for the website, as nobody sees them: review those before you switch a website on.
- Every write in a module and in Settings is in `audit_log` with who did it, how it came in (`channel`) and, for an agent or a script, which API token:

  | Channel | Who | Actor | Token |
  | --- | --- | --- | --- |
  | `dashboard` | A person in the admin panel | The person | – |
  | `api`, `mcp` | An agent or a script | The token's owner | Its id and its name at the time, kept after it is revoked |
  | `public` | A website visitor or a customer with a document link | Public, or the person if they are signed in | – |
  | `system` | The Cron Trigger, when nobody caused it | System | – |

  What another module does in response is recorded like the action that caused it, also when it is retried later. It is recorded under the same name even if that person is disabled by then. Entries from before channels were recorded have none, and the filters leave them out.
  Not in it yet: sign-ins, and the account an `ADMIN_EMAILS` address gets at its first one.

## Public demo

Demo mode (`DEMO_MODE=1`) makes every visitor the shared owner, so it is
fenced in:

- It needs `APP_ENV=demo` as well; one stray variable on a production Worker does nothing.
- The hourly reset wipes a database only if it holds the seed's `demo_data` marker.
- Settings (business, brand) are read-only; email is never sent.
- Pages, posts and products visitors publish are `noindex`, left out of the sitemap, the menu and the home page, and their links are `nofollow ugc`.
- The contact form says that anyone using the demo can read what is sent.

## Security review (21 Nov 2026)

A review of authentication, authorisation, injection and output encoding, and
configuration and dependencies found no critical or high-severity issue in a
normal deployment. Fixed: email bodies in production logs, timing differences
on sign-in, the bearer-header CSRF exemption, demo misconfiguration and abuse,
backdated invoice numbers, member-published products, contact-form address
probing, unbounded MCP batches and email sending, the last-owner race, SVG
sanitiser gaps, unsafe integer totals, unvalidated sign-in redirects, missing
audit entries, rate-limit keys and table growth, and a vulnerable test-only
dependency. `tests/security.test.ts` pins each fix.

Known limits, accepted for now:

- Sessions slide for 30 days with no absolute cap and no "sign out everywhere"; disabling a user is the kill switch.
- `ADMIN_EMAILS` addresses become owners whenever they first sign in: remove them once the team exists (checklist below).
- API tokens made before they had limits read and write everywhere and never expire: replace them with limited ones and revoke them.
- An admin's publish does not check that a member's draft is unchanged since review.
- Members can embed images from any https address in content (tracking pixels).

## Hardening checklist

- [ ] Set `RESEND_API_KEY` before going live (without it, sign-in links cannot reach anyone) and `APP_URL` to your https address.
- [ ] Remove addresses from `ADMIN_EMAILS` once owners exist.
- [ ] Never put `DEMO_MODE` on a production Worker, and never give a demo environment your production `database_id`.
- [ ] Resend key with sending access only; Cloudflare API tokens scoped to the minimum.
- [ ] Turnstile on the contact form if you get spam: [both keys](deployment.md#anti-spam-check-on-the-contact-form).
- [ ] Separate D1 databases for preview and production.
- [ ] Review Settings → Audit log and revoke unused API tokens regularly.
- [ ] Enable Cloudflare WAF/bot rules on the zone for public endpoints if traffic grows.
- [ ] Only staff use it? Set `site.mode` to `"internal"` and put Cloudflare Access in front ([how](getting-started.md#use-it-as-an-internal-tool-only)).
