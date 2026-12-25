import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, StrictMode, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { RouterProvider, type createMemoryRouter, type RouteObject } from "react-router";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/shared/auth";
import { hasWebsite } from "@/shared/site";
import { createTestApp, json, type TestApp } from "./helpers";

// There is no browser here. A screen renders to text, which runs no effects, so the tests watch
// what it asks the real hook for, then let real React set the title of a page that draws nothing.
vi.mock("@/app/lib/page-title", { spy: true });
// The real route table and pages, opened without an address bar.
vi.mock("react-router", async (original) => {
  const real = await original<typeof import("react-router")>();
  return { ...real, createBrowserRouter: real.createMemoryRouter };
});

interface TitleHooks {
  useTabTitle: (part: "route" | "header" | "screen" | "business", text: string | undefined) => void;
  useBusinessName: () => string | undefined;
  titleText: (title: ReactNode) => string;
}
// Browser code, loaded by path: it is typed with the DOM in tsconfig.app.json, which tests do not have.
const { useTabTitle, useBusinessName, titleText } = import.meta.glob<TitleHooks>("/src/app/lib/page-title.ts", { eager: true })["/src/app/lib/page-title.ts"]!;
const { router } = import.meta.glob<{ router: ReturnType<typeof createMemoryRouter> }>("/src/app/router.tsx", { eager: true })["/src/app/router.tsx"]!;

const owner: SessionUser = { id: "usr_1", email: "owner@example.com", name: "Rūta Kazlauskienė", role: "owner", via: "session" };
const page = { nodeType: 9, title: "", addEventListener() {} };
let root: Root;

const show = (screen: ReactNode) => act(async () => root.render(<StrictMode>{screen}</StrictMode>));

function Part({ part, text }: { part: Parameters<TitleHooks["useTabTitle"]>[0]; text: string | undefined }) {
  useTabTitle(part, text);
  return null;
}

/** Goes to an address. `title()` renders the screen as it is now and returns the tab's title; `settle()` waits for its requests. */
async function open(address: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["session"], { user: address.startsWith("/app/login") ? null : owner });
  client.setQueryData(["brand-info"], { name: "Acme" });
  await router.navigate(address);
  const render = () =>
    renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
  return {
    html: render,
    title: async () => {
      vi.mocked(useTabTitle).mockClear();
      render();
      const asked = [...vi.mocked(useTabTitle).mock.calls];
      await show(asked.map(([part, text]) => <Part key={part} part={part} text={text} />));
      return page.title;
    },
    settle: () => Promise.allSettled(client.getQueryCache().findAll({ predicate: (query) => query.state.data === undefined }).map((query) => query.fetch())),
  };
}

beforeEach(() => {
  page.title = "Title in index.html";
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", { HTMLIFrameElement: class {}, location: new URL("http://localhost/app"), addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("fetch", async () => Response.json({ error: { code: "internal_error", message: "Something went wrong on our side. Try again." } }, { status: 500 }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot({ nodeType: 1, tagName: "DIV", ownerDocument: page, addEventListener() {} } as never);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

describe("every admin screen", () => {
  /** Every address in the route table, with "1" for an id. */
  const addresses = (routes: RouteObject[], parent = ""): string[] =>
    routes.flatMap(({ path = "", children }) => {
      const address = path.startsWith("/") ? path : [parent, path].filter(Boolean).join("/");
      return children ? addresses(children, address) : [address.replace(/:\w+/gu, "1")];
    });
  const all = addresses(router.routes);
  /** Titles that do not name a screen: none at all, only the business, or the developer panel's "no notes yet". */
  const nameless = ["Title in index.html", "Acme", "This page · Acme"];

  // Read from the router, so a new screen is covered without a new test.
  it("has a name of its own, also while it loads", async () => {
    expect(all.length).toBeGreaterThan(25);
    const screens = new Map<string, unknown>();
    for (const address of all) {
      const screen = await open(address);
      expect(nameless, `${address} while it loads`).not.toContain(await screen.title());
      await screen.settle();
      const title = await screen.title();
      expect(nameless, address).not.toContain(title);
      // Only routes with the same page may share a name: a new quote and an edited one, both in the editor.
      const { type } = router.state.matches.at(-1)!.route.element as ReactElement;
      expect(screens.get(title) ?? type, `${address} has the name of another screen: ${title}`).toBe(type);
      screens.set(title, type);
    }
  });

  it.each([
    ["/app", "Dashboard · Acme"],
    ["/app/login", "Sign in · Acme"],
    ["/app/crm/leads", "Leads · Acme"],
    ["/app/design", "Design system · Acme"],
    ["/app/no/such/screen", "Page not found · Acme"],
  ])("%s is called %s", async (address, title) => {
    expect(await (await open(address)).title()).toBe(title);
  });

  it("in Settings is named after the open tab", async () => {
    const tabs = all.filter((address) => address.startsWith("/app/settings"));
    expect(tabs).toHaveLength(8);
    for (const address of tabs) {
      const screen = await open(address);
      const [, label] = /aria-current="page"[^>]*>([^<]+)</u.exec(screen.html().split('aria-label="Settings"')[1]!)!;
      expect(await screen.title(), address).toBe(`${label!.replace("&amp;", "&")} · Settings · Acme`);
    }
  });
});

describe("a record", () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.dispose());

  it("names the tab without its status, and never the next screen", async () => {
    const cookie = await t.signIn();
    const post = async <T = { id: string; number: string }>(path: string, body: object = {}) => {
      const response = await t.request(path, { method: "POST", cookie, json: body });
      expect(response.ok, path).toBe(true);
      return json<T>(response);
    };
    const lines = [{ description: "Work", quantity: 1, unitPriceCents: 10_000, vatRateBps: 2100 }];
    const lead = await post("/api/crm/leads", { name: "Baltic Build" });
    const contact = await post("/api/crm/contacts", { name: "Rasa Probaitė" });
    const product = await post("/api/catalog/products", { sku: "OAK-1", name: "Oak table" });
    await post(`/api/catalog/products/${product.id}/archive`);
    const quote = await post("/api/quotes", { contactId: contact.id, lines });
    const draft = await post("/api/invoices", { contactId: contact.id, lines });
    const { id } = await post("/api/invoices", { contactId: contact.id, lines });
    const { invoice } = await post<{ invoice: { number: string } }>(`/api/invoices/${id}/issue`);
    const entry = await post("/api/content/entries", { type: "page", title: "About us" });

    vi.stubGlobal("fetch", (path: string, init: RequestInit) => t.request(path, { ...init, cookie }));
    // One after another in one tab: the title while a record loads follows the record before it.
    for (const [address, loading, loaded] of [
      [`/app/crm/leads/${lead.id}`, "Lead", "Baltic Build"],
      [`/app/crm/contacts/${contact.id}`, "Contact", "Rasa Probaitė"],
      [`/app/catalog/products/${product.id}`, "Product", "Oak table"],
      [`/app/quotes/${quote.id}`, "Quote", `Quote ${quote.number}`],
      [`/app/quotes/${quote.id}/edit`, "Quote editor", `Edit quote ${quote.number}`],
      [`/app/invoices/${draft.id}`, "Invoice", "Draft invoice"],
      [`/app/invoices/${draft.id}/edit`, "Invoice editor", "Edit draft invoice"],
      [`/app/invoices/${id}`, "Invoice", invoice.number],
      ...(hasWebsite ? ([[`/app/content/${entry.id}`, "Page or post editor", "About us"]] as const) : []),
    ] as const) {
      const screen = await open(address);
      expect(await screen.title(), address).toBe(`${loading} · Acme`);
      await screen.settle();
      expect(await screen.title(), address).toBe(`${loaded} · Acme`);
    }
  });
});

describe("the title", () => {
  const Badge = ({ children }: { children: ReactNode }) => <span>{children}</span>;

  it.each([
    ["Invoices", "Invoices"],
    [<span>Quote {"Q-1"} <Badge>Draft</Badge></span>, "Quote Q-1"],
    [<><Badge>Paid</Badge>INV-1{null}</>, "INV-1"],
    [<Badge>Draft</Badge>, ""],
  ])("reads the words of a heading, not the badge beside them (%#)", (title, text) => {
    expect(titleText(title)).toBe(text);
  });

  it("stays as in index.html until something is known", async () => {
    await show(<Part part="screen" text={undefined} />);
    expect(page.title).toBe("Title in index.html");
  });

  it("follows a business name changed in Settings", async () => {
    const client = new QueryClient();
    client.setQueryData(["brand-info"], { name: "Acme" });
    vi.stubGlobal("fetch", async () => Response.json({ name: "Acme Baltic" }));
    const Business = () => <Part part="business" text={useBusinessName()} />;
    await show(
      <QueryClientProvider client={client}>
        <Part part="header" text="Leads" />
        <Business />
      </QueryClientProvider>,
    );
    expect(page.title).toBe("Leads · Acme");
    await act(async () => client.setQueryData(["settings", "business"], { business: { name: "Acme Baltic" } }));
    await vi.waitFor(() => expect(page.title).toBe("Leads · Acme Baltic"));
  });
});
