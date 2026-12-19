import type { DashboardLayout, WidgetSize } from "@/shared/api";

/**
 * Dashboard templates. A template is a starting layout a user can apply from
 * Customize → Templates. Cards whose module is disabled are skipped.
 *
 * Agents: to add a template, append an object here. Widget `type` must match
 * a WidgetDefinition.type (see `npm run doctor` or src/app/dashboard/registry.ts).
 * Metric cards use type "core.metric" with config { metric: "<metric key>" }.
 */
export interface DashboardTemplate {
  id: string;
  name: string;
  description: string;
  widgets: Array<{ type: string; size: WidgetSize; config?: Record<string, unknown> }>;
}

const metric = (key: string) => ({ type: "core.metric", size: { w: 1, h: 1 } as WidgetSize, config: { metric: key } });

export const dashboardTemplates: DashboardTemplate[] = [
  {
    id: "owner",
    name: "Owner overview",
    description: "Money in, money owed, pipeline and stock in one view. The default.",
    widgets: [
      { type: "core.getting-started", size: { w: 4, h: 1 } },
      metric("invoices.revenue_30d"),
      metric("invoices.outstanding"),
      metric("crm.open_pipeline_value"),
      metric("quotes.open_value"),
      { type: "crm.pipeline", size: { w: 2, h: 1 } },
      { type: "invoices.overdue", size: { w: 2, h: 1 } },
      { type: "crm.open-tasks", size: { w: 2, h: 2 } },
      { type: "catalog.low-stock", size: { w: 2, h: 1 } },
      { type: "core.quick-actions", size: { w: 2, h: 1 } },
    ],
  },
  {
    id: "sales",
    name: "Sales",
    description: "Leads, deals, quotes waiting for an answer and follow-up tasks.",
    widgets: [
      metric("crm.open_leads"),
      metric("crm.weighted_pipeline_value"),
      metric("crm.lead_conversion_90d"),
      metric("crm.win_rate_90d"),
      { type: "crm.pipeline", size: { w: 4, h: 1 } },
      { type: "crm.leads", size: { w: 2, h: 2 } },
      { type: "crm.open-tasks", size: { w: 2, h: 2 } },
      { type: "quotes.awaiting", size: { w: 2, h: 2 } },
      { type: "core.quick-actions", size: { w: 2, h: 1 } },
    ],
  },
  {
    id: "operations",
    name: "Operations",
    description: "Stock levels, recent movements and invoices to chase.",
    widgets: [
      metric("catalog.low_stock_count"),
      metric("catalog.stock_value"),
      metric("invoices.overdue_amount"),
      metric("invoices.outstanding"),
      { type: "catalog.low-stock", size: { w: 2, h: 2 } },
      { type: "catalog.recent-movements", size: { w: 2, h: 2 } },
      { type: "invoices.overdue", size: { w: 4, h: 1 } },
    ],
  },
  {
    id: "minimal",
    name: "Minimal",
    description: "Three numbers and a note. Build your own from here.",
    widgets: [metric("invoices.revenue_30d"), metric("invoices.outstanding"), metric("crm.open_pipeline_value"), { type: "core.note", size: { w: 1, h: 1 }, config: { text: "Write a note for your team here." } }],
  },
];

/** The cards this installation and this person can have. */
export interface AvailableCards {
  /** Widget types of core and the modules that are on. */
  types: ReadonlySet<string>;
  /** Ids of the modules that are on. */
  modules: ReadonlySet<string>;
  /** Metrics this person may see, once /api/metrics has answered. */
  metrics?: ReadonlySet<string>;
}

function isAvailable(widget: DashboardTemplate["widgets"][number], { types, modules, metrics }: AvailableCards): boolean {
  if (widget.type !== "core.metric") return types.has(widget.type);
  const key = String(widget.config?.metric);
  return metrics ? metrics.has(key) : modules.has(key.split(".")[0]);
}

/** A template's available cards. Ids are the same every time, so a card that stays on screen is never remounted. */
export function layoutFromTemplate(template: DashboardTemplate, available: AvailableCards): DashboardLayout {
  return {
    version: 1,
    widgets: template.widgets.map((widget, index) => ({ id: `${template.id}-${index + 1}`, ...widget })).filter((widget) => isAvailable(widget, available)),
  };
}
