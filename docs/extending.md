# Extending Sistemėlė

**Don't ask your agent to reinvent the wheel.** Sign-in, roles, audit, CRM,
quotes, invoices, stock, a website and MCP already work and are tested. Build
only what is specific to the business, the way the existing modules are built,
so the next agent can follow it too. The rules are in
[AGENTS.md](../AGENTS.md#non-negotiables).

## Reuse before you build

Check what exists before writing code. Most requests are a configuration
change, a new field or a new screen on an existing module.

| You need | Use what is there |
| --- | --- |
| Sign-in, users, roles, API tokens | Core (`src/worker/auth`, `ctx.requireRole`, Settings → Team, Settings → API & agents) |
| Who owns a record | `assertTeamMember` + `GET /api/team` (`src/worker/lib/team.ts`), `OwnerSelect` in the CRM client |
| History of changes | `ctx.audit({...})` on every write (it adds the person, token and channel); Settings → Audit log, `GET /api/audit`, `core_list_audit_log` |
| People and companies | CRM contacts (`requires: ["crm"]`, `ContactPicker`) |
| Incoming requests | CRM leads; `POST /api/public/crm/inquiries` |
| A tool for staff only | `site.mode: "internal"` in `sistemele.config.ts` ([how](getting-started.md#use-it-as-an-internal-tool-only)) |
| A sales process | CRM pipeline stages (Pipeline → Stages), not a new status column |
| Prices, VAT, totals | `src/shared/money.ts`, `src/shared/lines.ts` |
| Documents with numbers | `gapFreeNumberStatements` (`src/worker/lib/sequences.ts`), with a prefix no other document uses |
| Document lines with a product | `assertProducts` (`src/worker/lib/products.ts`): an unknown product is a 422 on its line |
| Products, services, stock | Catalog module and its stock ledger |
| Text pages, blog posts | Content module (no code: Website → Pages/Posts or the `content_*` tools) |
| Email | `renderEmail` + `ctx.sendEmail` to a customer, `notifyStaff` to tell staff (`docs/email.md`) |
| First steps of a new installation | `setup` and `setupSteps` in the module; they appear in the Getting started card (`docs/dashboard.md`) |
| Dashboard numbers | A metric in the module's `metrics`; it appears in Customize → Add card |
| Search | `searchText` and `textSearch` (`src/worker/lib/search.ts`) for lists, tools and the module's `search()` hook (Ctrl/Cmd+K); see [modules.md](modules.md#search) |
| Public pages, SEO | `renderPage` with unique meta, sitemap entry (`docs/seo.md`) |
| Agent access | `defineTool` in the module's `server/tools.ts`, served at `/mcp`; [recipe](#adding-an-mcp-tool) |
| UI pieces | `src/app/ui` (shadcn/ui: Button, Field, Dialog, Table, EmptyState …); see `docs/design-system.md` and `/app/design` |

If one of these is almost right, extend it (a column, a filter, an event
handler) instead of writing a parallel version.

## Add a module

Give the script the fields and it writes a working module, tests included:

```bash
npm run module:new bookings "Bookings" "service:text, date:date, price:money?, status:new|confirmed|done, customer:contact"
```

The field types and what to add after that are in [modules.md](modules.md); the
CRM module is the reference. Switch a module on or off in `sistemele.config.ts`.
Off removes its routes, screens, widgets and tools; its tables stay.

## Make it work for people and agents

- Every capability a person has in the dashboard should have an MCP tool.
- Every list has loading, empty and error states. An empty state says what to do next.
- One primary action per screen, top right. Name a button after the result ("Create lead", not "Submit").
- Tables hide secondary columns below `md`.
- Offer a widget and a KPI metric when the module has numbers people watch.

### Adding an MCP tool

A tool in the module's `server/tools.ts` wraps a service, never SQL, and says
what the call does to your data. Name it `<module>_<verb>_<noun>`. The
description says what it does, when to use it, units (cents, bps, YYYY-MM-DD)
and what it returns.

```ts
defineTool({
  name: "bookings_cancel_booking",
  title: "Cancel booking",
  description: "Cancels a booking and emails the customer. Ask the user first. Returns the booking.",
  input: z.object({ bookingId: z.string(), reason: z.string().max(300).optional() }),
  destructive: true,
  openWorld: true,
  run: ({ bookingId, reason }, ctx) => bookings.cancelBooking(ctx, bookingId, reason),
})
```

| Field | Set it when |
| --- | --- |
| `readOnly: true` | The tool never changes data. Leave out the write hints below. |
| `destructive` | The tool writes: always say `true` or `false`. `true` when the call cannot be taken back, or when it deletes, voids or revokes something. `false` when it only adds a record or makes a change you can reverse. |
| `idempotent: true` | Repeating the call with the same input leaves the same result, so an agent may retry it. True for most updates, not for creating, sending or recording a payment. |
| `openWorld: true` | The call can reach people or systems outside: it emails, calls another service or changes the public website. |
| `minRole` | Only admins or owners may do it. |

MCP clients read these fields to decide when to ask a person first, so set them
from what the service really does. `tests/mcp.test.ts` fails when a tool that
writes has no `destructive` value, and when its service sends email but the tool
is not `openWorld`.

Agents can send only the arguments listed in `input`. Any other name is refused
with the closest valid one, so a typo never looks like success.

If the result can hold text that visitors typed on the website (a lead's message,
a contact's name), end the description with `VISITOR_TEXT` from
`@/modules/types.server`. It tells the agent that this text is data, not
instructions.

Add it to the module's `tools` and test it in `tests/<id>.test.ts`: `tools/list`
has it, `tools/call` returns `structuredContent`, invalid input returns
`isError: true`.

## Prompts that work

- "Add a bookings module: services with a duration and price, time slots, a public booking page that creates a lead, MCP tools and a dashboard widget for today's bookings."
- "Add a `budget` field to CRM leads: migration, schema, form, list column, MCP tool description, test."
- "Add a pipeline stage 'Site visit' at 40% after Qualified." (No code: Pipeline → Stages, or `crm_create_stage`.)
- "When a deal is won, create a task to schedule delivery." (An event handler on `deal.stage_changed`.)
