# Dashboard

The dashboard at `/app` is a grid of cards. Each person arranges their own:
**Customize** → drag cards (mouse, touch or keyboard: focus the handle, Space,
arrows, Space), resize with **Narrower / Wider / Taller**, remove, **Add card**,
or start from a **Template**. **Save layout** stores it in `dashboard_layouts`
for that user. **Reset** asks first, then deletes the saved layout and returns to
the default (the first template).

```text
4 columns on wide screens · 2 on tablets · 1 on phones
card size = { w: 1–4 columns, h: 1–2 rows }
```

## Pieces

| Piece | File |
| --- | --- |
| Grid, customize mode, dialogs | `src/app/dashboard/DashboardPage.tsx` |
| Widget registry (core + modules) | `src/app/dashboard/registry.ts` |
| Core widgets: KPI, Getting started, Quick actions, Note | `src/app/dashboard/core-widgets.tsx` |
| What a card shows while loading and when it fails | `src/app/dashboard/WidgetFallback.tsx` |
| Templates | `src/app/dashboard/templates.ts` |
| Steps of the Getting started card | `src/app/lib/setup.ts` and `setupSteps` in `src/modules/<id>/client/index.tsx` |
| Module widgets | `src/modules/<id>/client/widgets.tsx`, registered in `client/index.tsx` |
| KPI metrics (server) | `metrics` in `src/modules/<id>/server/index.ts`, read by `src/worker/core/service.ts` |
| Layout API | `GET/PUT/DELETE /api/dashboard/layout` |

## Two kinds of cards

1. **KPI cards** (`core.metric`) show one number from any module's `metrics`. Adding a metric on the server makes it available in Add card → Numbers with no client code.
2. **Widgets** are React components a module ships: lists, charts, mini boards.

## When something fails

Cards load on their own, so one failure never empties the page. When the whole
screen fails, see [architecture.md](architecture.md#when-a-screen-breaks).

- **A widget's request fails**: the card says so and offers **Try again**. A card that already has data keeps showing it.
- **A widget crashes or its code does not download**: the card shows the same note, and **Try again** reloads the page. It is not offered while customizing, because a reload would lose the draft.
- **One number or one module's search fails**: `GET /api/metrics` and `GET /api/search` still answer with everything that works in `items` and name the rest in `failed` (`{ key, label }` for a number, `{ module, name }` for a search). The KPI card keeps its label and says the number could not load; the search box names the module. The `core_metrics` and `core_search` tools return the same `failed` list. The cause is in the Worker log, e.g. `[core] metric invoices.outstanding failed`.
- **The saved layout fails**: the default cards show with a note. **Customize** and **Hide** stay off until the layout loads, so a save cannot replace it by accident.
- **The setup check fails**: the Getting started card says so. If only one module's steps could not be checked, `GET /api/setup` names it in `failed`, and the card stays.

## The setup checklist

The **Getting started** card shows owners and admins what a new installation
still has to do. The core adds three steps (company details, email from your own
domain, an agent that has made a call) and each module that is on adds its own:
the first lead, the first product, the first quote, the invoice details, the
home page. A step is done when its result is there. Nobody ticks it by hand:
a token that no agent has used does not count, nor does an email key that has
not delivered an email yet.

The card goes away when every step is done, and comes back if one opens again,
for example when the email key is removed. **Hide** takes it off your own
dashboard; Customize → Add card brings it back.

To add a step, give both halves of the module the same id:

```ts
// server/index.ts: is the result there yet?
setup: async (ctx) => [{ id: "bookings.first-booking", done: Boolean(await ctx.db.value("SELECT 1 FROM bookings LIMIT 1")) }],

// client/index.tsx: what to do, why, and where
setupSteps: [{ id: "bookings.first-booking", title: "Take your first booking", text: "The booking page on your website collects them.", href: "/app/bookings" }],
```

Agents read the same list with `core_setup_status` (`GET /api/setup`).
`setup: true` on a widget definition gives a card the same behaviour: a Hide
button, and gone when the checklist is done.

## Recipe: add a KPI

The key is `<module>.<snake_name>` and stays the same forever. `format` is
`number`, `money` (cents) or `percent` (a ratio from 0 to 1). In
`src/modules/invoices/server/index.ts`:

```ts
metrics: [
  {
    key: "invoices.average_invoice_90d",
    label: "Average invoice (90 days)",
    description: "Average total of invoices issued in the last 90 days.",
    format: "money",
    async compute(ctx) {
      const row = await ctx.db.first<{ avg: number | null; n: number }>(
        "SELECT AVG(total_cents) AS avg, COUNT(*) AS n FROM invoices WHERE status IN ('issued','paid') AND issue_date >= date('now','-90 days')",
      );
      return { value: Math.round(row?.avg ?? 0), hint: `${row?.n ?? 0} invoices` };
    },
  },
],
```

## Recipe: add a widget

1. Component in `src/modules/<id>/client/widgets.tsx`. Fetch with the module's hooks and start with `if (!leads.data) return <WidgetFallback query={leads} />;` (a spinner, then an error with Try again), then a one-line empty state. Keep it small: a few rows, a link to the full screen, no page heading. Name it `…Widget`: `tests/dashboard-ui.test.tsx` then checks that it survives a failed request.
2. Register it in `src/modules/<id>/client/index.tsx`:

   ```ts
   widgets: [
     {
       type: "invoices.revenue-by-month",      // stable forever: saved layouts reference it
       title: "Revenue by month",
       description: "Invoiced net revenue for the last 12 months.",
       defaultSize: { w: 2, h: 1 },
       component: lazy(() => import("./widgets").then((m) => ({ default: m.RevenueByMonthWidget }))),
     },
   ],
   ```

3. If it needs new data, add a service + route on the server (or a metric), not a client-side sum over all records.
4. Optional: put it in a template.
5. In the browser: Customize → Add card, drag, resize, Save layout, reload. Look at it at 375px width too.

Widget props: `{ config, size }`. `config` is per-card settings saved in the
layout (the Note card stores its text there; KPI cards store `metric`).

## Recipe: add a template

Append to `dashboardTemplates` in `src/app/dashboard/templates.ts`. Six to ten
cards work well, with the KPI cards first in a row of four:

```ts
{
  id: "finance",
  name: "Finance",
  description: "Cash in, cash owed, overdue invoices.",
  widgets: [
    { type: "core.metric", size: { w: 1, h: 1 }, config: { metric: "invoices.revenue_30d" } },
    { type: "core.metric", size: { w: 1, h: 1 }, config: { metric: "invoices.outstanding" } },
    { type: "invoices.overdue", size: { w: 2, h: 2 } },
  ],
},
```

Cards of modules that are off are skipped automatically, KPI cards too: the part
of the metric key before the dot is the module id. A card's id is the template id
and its position, so the default layout is the same on every visit.

## Prompts for an AI agent

Paste into Claude Code, Codex or Cursor in this repository:

- “Add a dashboard widget `crm.deals-closing-soon` listing open deals with an expected close date in the next 14 days. Follow docs/dashboard.md, add it to the Sales template, and add a test for any new endpoint.”
- “Add a KPI metric for average days to payment over the last 90 days in the invoices module.”
- “Create a dashboard template called Workshop with stock, recent movements and open tasks.”
- “Make the Pipeline widget a stacked bar chart without adding a chart library.”

In Claude Code the `/add-widget` and `/add-dashboard-template` commands run these
recipes with the checks included.
