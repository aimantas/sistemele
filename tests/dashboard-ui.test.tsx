import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentType, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WidgetDefinition, WidgetProps } from "@/modules/types.client";
import type { MetricsResponse } from "@/shared/api";

// Globs, not imports: the dashboard needs browser types, which the tests' tsconfig leaves out.
const { coreWidgets } = import.meta.glob<{ coreWidgets: WidgetDefinition[] }>("/src/app/dashboard/core-widgets.tsx", { eager: true })["/src/app/dashboard/core-widgets.tsx"];
const { default: DashboardPage } = import.meta.glob<{ default: ComponentType }>("/src/app/dashboard/DashboardPage.tsx", { eager: true })["/src/app/dashboard/DashboardPage.tsx"];
const widgetFiles = import.meta.glob<Record<string, ComponentType<WidgetProps>>>("/src/modules/*/client/widgets.tsx", { eager: true });

const core = (type: string) => coreWidgets.find((widget) => widget.type === type)!.component;

/** Opens the dashboard or one card for an owner. `html()` renders it as it is now; `settle()` waits for the requests it made and says how many there were. */
function open(element: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["session"], { user: { id: "usr_1", email: "owner@example.com", name: "Owner", role: "owner" } });
  return {
    client,
    html: () =>
      renderToStaticMarkup(
        <MemoryRouter>
          <QueryClientProvider client={client}>{element}</QueryClientProvider>
        </MemoryRouter>,
      ),
    settle: async () => {
      const pending = client.getQueryCache().getAll().filter((query) => query.state.data === undefined);
      await Promise.allSettled(pending.map((query) => query.fetch()));
      return pending.length;
    },
  };
}

const openCard = (Widget: ComponentType<WidgetProps>, config: WidgetProps["config"] = {}) => open(<Widget config={config} size={{ w: 2, h: 1 }} />);

// Every request fails. A test that needs an answer puts it in the cache.
beforeEach(() => {
  vi.stubGlobal("fetch", async () => Response.json({ error: { code: "internal_error", message: "Something went wrong on our side. Try again." } }, { status: 500 }));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the dashboard", () => {
  const count = (html: string, text: string) => html.split(text).length - 1;
  const customize = (html: string) => html.split("<button").find((button) => button.includes("Customize</button>"));

  it("shows its cards when the numbers fail", async () => {
    const page = open(<DashboardPage />);
    page.client.setQueryData(["dashboard-layout"], { layout: null });
    expect(page.html()).toContain('aria-label="Getting started"');
    await page.settle();
    expect(page.html()).toContain('aria-label="Getting started"');
    const kpis = count(page.html(), 'aria-label="KPI"');
    expect(kpis).toBeGreaterThan(0);
    expect(count(page.html(), "Could not load this number.")).toBe(kpis);
  });

  it("keeps Customize off until the saved layout has loaded, so a save cannot replace it", async () => {
    const page = open(<DashboardPage />);
    expect(customize(page.html())).toContain('disabled=""');
    await page.settle();
    expect(page.html()).toContain("Could not load your saved layout.");
    expect(customize(page.html())).toContain('disabled=""');
    page.client.setQueryData(["dashboard-layout"], { layout: null });
    expect(page.html()).not.toContain("Could not load your saved layout.");
    expect(customize(page.html())).not.toContain('disabled=""');
  });
});

describe("a card whose request fails", () => {
  // Every `…Widget` a module exports, so a new one is covered without a new test.
  const cards = [
    { card: "core GettingStartedWidget", Widget: core("core.getting-started") },
    ...Object.entries(widgetFiles).flatMap(([file, exports]) =>
      Object.entries(exports)
        .filter(([name]) => name.endsWith("Widget"))
        .map(([name, Widget]) => ({ card: `${file.split("/")[3]} ${name}`, Widget })),
    ),
  ];

  it.each(cards)("$card: says so and offers Try again instead of loading for good", async ({ Widget }) => {
    const card = openCard(Widget);
    const first = card.html();
    if ((await card.settle()) === 0) return; // A card that asks for nothing has nothing to fail.
    expect(first).toContain("Loading");
    expect(card.html()).toContain("Could not load this card.");
    expect(card.html()).toContain("Try again");
    expect(card.html()).not.toContain("Loading");
  });

  it("KPI: says the number could not load, not that it does not exist", async () => {
    const card = openCard(core("core.metric"), { metric: "invoices.outstanding" });
    expect(card.html()).toContain("Loading");
    await card.settle();
    expect(card.html()).toContain("Could not load this number.");
    expect(card.html()).toContain("Try again");
    expect(card.html()).not.toContain("not available");
  });

  it("Getting started: does not wait for the team list, which a member may not read", () => {
    const card = openCard(core("core.getting-started"));
    card.client.setQueryData(["session"], { user: { id: "usr_2", email: "member@example.com", name: "Member", role: "member" } });
    card.client.setQueryData(["settings", "business"], { business: { iban: "", vatCode: "", email: "" } });
    card.client.setQueryData(["api-tokens"], { items: [] });
    expect(card.html()).toContain("4 of 4 setup steps left.");
  });

  it("starts the same way in a newly scaffolded module", () => {
    const scaffold = readFileSync(resolve(import.meta.dirname, "../scripts/new-module.mjs"), "utf8").split("client/widgets.tsx`]")[1]?.split("\n  [`")[0];
    expect(scaffold).toContain("if (!items.data) return <WidgetFallback query={items} />;");
  });
});

describe("a KPI card when some numbers failed", () => {
  const answer: MetricsResponse = {
    items: [{ key: "crm.open_leads", label: "Open leads", format: "number", value: 7 }],
    failed: [{ key: "invoices.outstanding", label: "Outstanding" }],
    available: [],
  };
  const html = (metric: string) => {
    const card = openCard(core("core.metric"), { metric });
    card.client.setQueryData(["metrics"], answer);
    return card.html();
  };

  it("shows its number when that one worked", () => {
    expect(html("crm.open_leads")).toContain("Open leads");
    expect(html("crm.open_leads")).toContain(">7<");
    expect(html("crm.open_leads")).not.toContain("Try again");
  });

  it("keeps its label and offers Try again when that one failed", () => {
    expect(html("invoices.outstanding")).toContain("Outstanding");
    expect(html("invoices.outstanding")).toContain("Could not load this number.");
    expect(html("invoices.outstanding")).toContain("Try again");
    expect(html("invoices.outstanding")).not.toContain("not available");
  });

  it("is called unavailable only when there is no such metric", () => {
    expect(html("crm.gone")).toContain("This metric is not available.");
    expect(html("crm.gone")).not.toContain("Try again");
  });
});
