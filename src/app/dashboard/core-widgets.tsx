import { useQuery } from "@tanstack/react-query";
import { clsx } from "clsx";
import { CheckCircle2, Circle } from "lucide-react";
import { Link } from "react-router";
import type { MetricsResponse } from "@/shared/api";
import { clientModules } from "@/modules/client";
import type { WidgetDefinition, WidgetProps } from "@/modules/types.client";
import { api } from "../lib/api";
import { useFormat } from "../lib/format";
import { setupChecklist, useSetup } from "../lib/setup";
import { WidgetError, WidgetFallback } from "./WidgetFallback";

/** All metrics in one request; every KPI card reads from this cache. */
export function useMetrics() {
  return useQuery({ queryKey: ["metrics"], queryFn: () => api.get<MetricsResponse>("/api/metrics"), staleTime: 60_000 });
}

function MetricWidget({ config }: WidgetProps) {
  const metrics = useMetrics();
  const format = useFormat();
  if (!metrics.data) return <WidgetFallback query={metrics} message="Could not load this number." />;
  const failed = metrics.data.failed.find((item) => item.key === config.metric);
  if (failed) {
    return (
      <div className="grid gap-3">
        <p className="text-sm font-medium text-foreground/80">{failed.label}</p>
        <WidgetError message="Could not load this number." retry={() => metrics.refetch()} retrying={metrics.isFetching} />
      </div>
    );
  }
  const metric = metrics.data.items.find((item) => item.key === config.metric);
  if (!metric) return <p className="text-sm text-muted-foreground">This metric is not available. Remove the card or pick another.</p>;
  const value = metric.format === "money" ? format.money(metric.value) : metric.format === "percent" ? format.percent(metric.value) : format.number(metric.value);
  return (
    <div className="flex h-full flex-col justify-between gap-2">
      <p className="text-sm font-medium text-foreground/80">{metric.label}</p>
      <p className="tabular text-3xl font-semibold tracking-tight">{value}</p>
      {metric.hint ? <p className="text-sm text-muted-foreground">{metric.hint}</p> : <span />}
    </div>
  );
}

function NoteWidget({ config }: WidgetProps) {
  return <p className="text-sm whitespace-pre-line text-foreground/80">{String(config.text ?? "Empty note. Edit it in Customize.")}</p>;
}

function QuickActionsWidget() {
  const actions = clientModules.flatMap((module) => module.quickActions ?? []);
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {actions.map((action) => (
        <Link key={action.to} to={action.to} className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm font-medium hover:border-input hover:bg-background">
          <action.icon className="size-4 text-primary" />
          {action.label}
        </Link>
      ))}
      {actions.length === 0 ? <p className="text-sm text-muted-foreground">Enable a module to get quick actions.</p> : null}
    </div>
  );
}

/** The setup checklist: what is left to do, then what is done. The dashboard drops the card when nothing is left. */
function GettingStartedWidget({ size }: WidgetProps) {
  const setup = useSetup();
  if (!setup.data) return <WidgetFallback query={setup} />;
  const steps = setupChecklist(setup.data);
  const done = steps.filter((step) => step.done);
  return (
    <div className="grid gap-3">
      <p className="text-sm text-foreground/80">
        {done.length} of {steps.length} steps done
      </p>
      <ul className={clsx("grid", size.w > 2 && "lg:grid-cols-2 lg:gap-x-8")}>
        {steps
          .filter((step) => !step.done)
          .map((step) => (
            <li key={step.id} className="border-t border-border">
              <Link to={step.href} className="group flex items-start gap-3 py-2.5 text-sm">
                <Circle className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0">
                  <span className="block font-medium group-hover:text-primary">{step.title}</span>
                  <span className="block text-muted-foreground">{step.text}</span>
                </span>
              </Link>
            </li>
          ))}
      </ul>
      {done.length ? (
        <ul aria-label="Done" className="grid gap-y-1.5 border-t border-border pt-3 text-sm text-muted-foreground sm:flex sm:flex-wrap sm:gap-x-5">
          {done.map((step) => (
            <li key={step.id} className="flex items-center gap-3 sm:gap-1.5">
              <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden />
              {step.title}
            </li>
          ))}
        </ul>
      ) : null}
      {setup.data.failed.length ? <WidgetError message="Some steps could not be checked." retry={() => setup.refetch()} retrying={setup.isFetching} /> : null}
    </div>
  );
}

export const coreWidgets: WidgetDefinition[] = [
  { type: "core.metric", title: "KPI", description: "One number from any module, e.g. revenue or open pipeline.", defaultSize: { w: 1, h: 1 }, bare: true, component: MetricWidget },
  { type: "core.getting-started", title: "Getting started", description: "What is left to set up in a new installation.", defaultSize: { w: 4, h: 1 }, minRole: "admin", setup: true, component: GettingStartedWidget },
  { type: "core.quick-actions", title: "Quick actions", description: "Shortcuts to create contacts, quotes, invoices and products.", defaultSize: { w: 2, h: 1 }, component: QuickActionsWidget },
  { type: "core.note", title: "Note", description: "A short pinned note for the team.", defaultSize: { w: 1, h: 1 }, component: NoteWidget },
];
