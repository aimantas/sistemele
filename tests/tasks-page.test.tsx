import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Activity } from "@/modules/crm/shared/schema";
import type { WidgetProps } from "@/modules/types.client";

// There is no browser here to click Done in, so a test says how that request ended.
const done = vi.hoisted(() => ({ error: null as Error | null }));
vi.mock("@/modules/crm/client/api", async (original) => {
  const api = await original<{ useCompleteTask: () => object }>();
  return { ...api, useCompleteTask: () => ({ ...api.useCompleteTask(), isError: done.error !== null, error: done.error }) };
});

// Globs, not imports: the pages need browser types, which the tests' tsconfig leaves out.
const { default: TasksPage } = import.meta.glob<{ default: ComponentType }>("/src/modules/crm/client/TasksPage.tsx", { eager: true })["/src/modules/crm/client/TasksPage.tsx"]!;
const { LeadsWidget, OpenTasksWidget, RecentContactsWidget } = import.meta.glob<Record<string, ComponentType<WidgetProps>>>("/src/modules/crm/client/widgets.tsx", { eager: true })["/src/modules/crm/client/widgets.tsx"]!;
const Card = () => <OpenTasksWidget config={{}} size={{ w: 2, h: 2 }} />;

const openTasks = ["crm", "tasks", "open"];
const task = (n: number, body = `Task number ${n}`): Activity => ({
  id: `act_${n}`,
  contactId: "ct_1",
  dealId: null,
  leadId: null,
  kind: "task",
  body,
  dueAt: "2026-01-02",
  doneAt: null,
  authorName: "Owner",
  contactName: "Baltic Build",
  leadName: null,
  createdAt: "2026-01-01T09:00:00.000Z",
});
const tasks = (count: number) => Array.from({ length: count }, (_, index) => task(index + 1));

function open(Page: ComponentType, data?: unknown, queryKey: unknown[] = openTasks) {
  // retryOnMount: every render here is a first one, and would show a failed request as loading again.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false } } });
  if (data) client.setQueryData(queryKey, data);
  const html = () =>
    renderToStaticMarkup(
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <Page />
        </QueryClientProvider>
      </MemoryRouter>,
    );
  return { client, html };
}
const render = (Page: ComponentType, items: Activity[]) => open(Page, items).html();
const rows = (html: string) => html.split('aria-label="Mark &quot;').length - 1;
const text = (html: string) => html.replace(/<[^>]+>/g, "");
/** The classes of the element that holds exactly this text. */
const classesOf = (html: string, content: string) => new RegExp(`class="([^"]*)">${content}<`).exec(html)?.[1].split(" ");

beforeEach(() => {
  done.error = null;
  vi.stubGlobal("fetch", async () => Response.json({ error: { code: "internal_error", message: "Something went wrong on our side. Try again." } }, { status: 500 }));
});
afterEach(() => vi.unstubAllGlobals());

describe("the Tasks page", () => {
  it("lists every task the API returned", () => {
    const html = render(TasksPage, tasks(15));
    expect(rows(html)).toBe(15);
    expect(html).toContain("Task number 15");
    expect(text(html)).not.toContain("most urgent");
  });

  it("says the list stops when the API returned as many as it can", () => {
    expect(text(render(TasksPage, tasks(99)))).not.toContain("most urgent");
    const html = render(TasksPage, tasks(100));
    expect(rows(html)).toBe(100);
    expect(text(html)).toContain("These are the 100 most urgent open tasks.");
  });

  it("shows the whole text of a long task, which a card cuts to one line", () => {
    const body = "Call about the gate ".repeat(20).trim();
    expect(classesOf(render(TasksPage, [task(1, body)]), body)).not.toContain("truncate");
    expect(classesOf(render(Card, [task(1, body)]), body)).toContain("truncate");
    // Without this class the list grows with the text, past the edge of a phone.
    for (const Page of [TasksPage, Card]) expect(/<ul class="([^"]*)"/.exec(render(Page, [task(1, body)]))?.[1].split(" ")).toContain("grid-cols-1");
  });

  it("shows that it is loading, then what failed with Try again", async () => {
    const page = open(TasksPage);
    expect(page.html()).toContain("Loading");
    await Promise.allSettled(page.client.getQueryCache().getAll().map((query) => query.fetch()));
    expect(page.html()).toContain("Something went wrong on our side.");
    expect(page.html()).toContain(">Try again</button>");
    expect(page.html()).not.toContain("Loading");
  });

  it("says there is nothing to do", () => {
    expect(render(TasksPage, [])).toContain("Nothing to do");
  });
});

describe("the Open tasks card", () => {
  const link = (count: number) => /<a [^>]*href="\/app\/crm\/tasks"[^>]*>(.*?)<\/a>/.exec(render(Card, tasks(count)))?.[1];

  it("stays short, says how many more there are and links to them", () => {
    expect(rows(render(Card, tasks(15)))).toBe(12);
    expect(link(15)).toBe("3 more open tasks");
    expect(link(13)).toBe("1 more open task");
    expect(link(12)).toBeUndefined();
  });

  it("does not claim an exact number when there may be tasks the API left out", () => {
    expect(link(99)).toBe("87 more open tasks");
    expect(link(100)).toBe("At least 88 more open tasks");
  });
});

it("the Leads and Recent contacts cards stay inside a phone when a name is long", () => {
  const name = "Northern Baltic Construction ".repeat(4).trim();
  const at = "2026-01-01T09:00:00.000Z";
  const leads = { items: [{ id: "ld_1", name, company: name, status: "new", followUpOn: null, createdAt: at }] };
  const contacts = { items: [{ id: "ct_1", name, updatedAt: at }] };
  const cards = [
    open(() => <LeadsWidget config={{}} size={{ w: 2, h: 2 }} />, leads, ["crm", "leads", { status: "open", limit: 20 }]),
    open(() => <RecentContactsWidget config={{}} size={{ w: 2, h: 1 }} />, contacts, ["crm", "contacts", { limit: 6 }]),
  ];
  for (const card of cards) {
    expect(card.html()).toContain(name);
    expect(/<ul class="([^"]*)"/.exec(card.html())?.[1].split(" ")).toContain("grid-cols-1");
  }
});

it.each([
  ["the Tasks page", TasksPage],
  ["the card", Card],
])("a failed Done click says so on %s", (_place, Page) => {
  expect(render(Page, [task(1)])).not.toContain("Could not mark this done.");
  done.error = new Error("Something went wrong on our side. Try again.");
  expect(render(Page, [task(1)])).toMatch(/role="alert"[^>]*>Could not mark this done\. Something went wrong on our side\. Try again\.</);
});
