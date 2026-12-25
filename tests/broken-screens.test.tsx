import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider, type createMemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientModule } from "@/modules/types.client";

// The real route table and shell, mounted for real: only a mounted page has error boundaries.
// There is no browser. FakeNode is the least that React renders into, as in tests/invoice-payments.test.tsx.

/** Downloads the code of the Rooms screen and of the Rooms card. Set by a test. */
const code = vi.hoisted(() => ({ download: (): Promise<never> => Promise.reject(new Error("not set")) }));
// The real modules and one more, with a screen and a card for each way to break.
vi.mock("@/modules/client", async (original) => {
  const { useMutation } = await import("@tanstack/react-query");
  const { createElement, lazy } = await import("react");
  const { clientModules } = await original<{ clientModules: ClientModule[] }>();
  const Crash = () => {
    throw new TypeError("Cannot read properties of undefined (reading 'map')");
  };
  /** Sends a change, as a field does that saves when it is left. */
  const Editor = () => {
    const save = useMutation({ mutationFn: () => fetch("/api/bookings/1", { method: "PATCH" }) });
    return createElement("button", { onClick: () => save.mutate() }, "Save");
  };
  const page = (path: string, title: string) => ({ path, title, summary: "", files: [], prompts: [] });
  const card = { description: "", defaultSize: { w: 2, h: 1 } } as const;
  const bookings: ClientModule = {
    id: "bookings",
    name: "Bookings",
    nav: [],
    routes: [
      { path: "bookings", lazy: async () => ({ Component: () => createElement("p", null, "Every booking") }) },
      { path: "bookings/1", lazy: async () => ({ Component: Editor }) },
      { path: "bookings/calendar", lazy: async () => ({ Component: Crash }) },
      { path: "bookings/rooms", lazy: () => code.download() },
    ],
    widgets: [
      { ...card, type: "bookings.today", title: "Today", component: () => createElement("p", null, "Two bookings") },
      { ...card, type: "bookings.calendar", title: "Calendar", component: Crash },
      { ...card, type: "bookings.rooms", title: "Rooms", component: lazy(() => code.download()) },
    ],
    dev: [page("bookings", "Bookings"), page("bookings/1", "Booking"), page("bookings/calendar", "Calendar"), page("bookings/rooms", "Rooms")],
  };
  return { clientModules: [...clientModules, bookings] };
});
vi.mock("@/app/pages/DesignSystemPage", () => code.download());
vi.mock("react-router", async (original) => {
  const real = await original<typeof import("react-router")>();
  return { ...real, createBrowserRouter: real.createMemoryRouter };
});
// Browser code, loaded by path: it is typed with the DOM in tsconfig.app.json, which tests do not have.
const { router } = import.meta.glob<{ router: ReturnType<typeof createMemoryRouter> }>("/src/app/router.tsx", { eager: true })["/src/app/router.tsx"]!;

class FakeNode {
  parentNode: FakeNode | null = null;
  childNodes: FakeNode[] = [];
  children = [];
  nodeValue = "";
  namespaceURI = "http://www.w3.org/1999/xhtml";
  style = {};
  constructor(
    readonly nodeName: string,
    readonly nodeType = 1,
  ) {}
  get ownerDocument() {
    return fakeDocument;
  }
  get tagName() {
    return this.nodeName;
  }
  get firstChild(): FakeNode | null {
    return this.childNodes[0] ?? null;
  }
  get lastChild(): FakeNode | null {
    return this.childNodes.at(-1) ?? null;
  }
  get textContent(): string {
    return this.nodeType === 3 ? this.nodeValue : this.childNodes.map((node) => node.textContent).join("");
  }
  set textContent(text: string) {
    this.childNodes = [];
    if (text) this.appendChild(fakeDocument.createTextNode(text));
  }
  /** What React last rendered for this node. */
  get props(): Record<string, unknown> & { onClick?: () => void } {
    return Object.entries(this).find(([key]) => key.startsWith("__reactProps$"))?.[1] ?? {};
  }
  insertBefore(node: FakeNode, before: FakeNode | null) {
    node.parentNode?.removeChild(node);
    node.parentNode = this;
    this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, node);
  }
  appendChild(node: FakeNode) {
    this.insertBefore(node, null);
  }
  removeChild(node: FakeNode) {
    this.childNodes = this.childNodes.filter((child) => child !== node);
    node.parentNode = null;
  }
  all(): FakeNode[] {
    return this.childNodes.flatMap((node) => [node, ...node.all()]);
  }
  querySelector() {
    return null;
  }
  focus() {}
  setAttribute() {}
  removeAttribute() {}
  addEventListener() {}
  removeEventListener() {}
}
const fakeDocument = {
  nodeType: 9,
  title: "",
  createElement: (name: string) => new FakeNode(name),
  createElementNS: (_namespace: string, name: string) => new FakeNode(name),
  createTextNode: (text: string) => Object.assign(new FakeNode("#text", 3), { nodeValue: text }),
  querySelector: (selector: string) => select(built(running), selector),
  addEventListener() {},
  removeEventListener() {},
};

/** index.html as a build writes it, with the start file of that version. */
const built = (start: string) =>
  readFileSync(resolve(import.meta.dirname, "../index.html"), "utf8")
    .replace(/\s*<script type="module" src="\/src\/app\/main\.tsx"><\/script>/u, "")
    .replace("</head>", `  <script type="module" crossorigin src="${start}"></script>\n    <link rel="stylesheet" crossorigin href="/assets/index-dddd4444.css">\n  </head>`);

/** The first tag in the markup that fits a selector such as `script[type="module"][src]`. */
function select(html: string, selector: string) {
  const [, tag, conditions = ""] = /^(\w+)((?:\[[^\]]+\])*)$/u.exec(selector)!;
  const wanted = [...conditions.matchAll(/\[(\w+)(?:="([^"]*)")?\]/gu)];
  for (const [, name, text = ""] of html.matchAll(/<(\w+)([^>]*)>/gu)) {
    const attributes = new Map([...text.matchAll(/([\w-]+)(?:="([^"]*)")?/gu)].map(([, key, value = ""]) => [key, value]));
    if (name === tag && wanted.every(([, key, value]) => attributes.has(key) && (value === undefined || attributes.get(key) === value))) return { getAttribute: (key: string) => attributes.get(key) ?? null };
  }
  return null;
}

const V1 = "/assets/index-aaaa1111.js";
const V2 = "/assets/index-bbbb2222.js";
/** The version open in the tab, and the one on the server. */
let running: string;
let deployed: string;
/** What the server says when asked for the page. A test that is offline, or slow, replaces it. */
let askForPage: (signal: AbortSignal) => Promise<Response>;
/** What the server says to a change. */
let save: () => Promise<Response>;
const reload = vi.fn();
const owner = { id: "usr_1", email: "owner@example.com", name: "Rūta", role: "owner", via: "session" };
const missing = () => Promise.reject(new TypeError("Failed to fetch dynamically imported module: /assets/RoomsPage-cccc3333.js"));
const wait = () => new Promise<void>((done) => setTimeout(done, 1));

/** Opens the panel at an address. `data` is what the server would have answered, by query key. */
async function open(address: string, data: Record<string, unknown> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  for (const [key, value] of Object.entries({ session: { user: owner }, "brand-info": { name: "Acme" }, ...data })) client.setQueryData(key.split("/"), value);
  const root = new FakeNode("div");
  // React says which errors a boundary caught; the tests look at the page instead.
  const react = createRoot(root as never, { onCaughtError() {} });
  const settle = () =>
    act(async () => {
      do await wait();
      while (router.state.navigation.state !== "idle" || client.isFetching() > 0);
      await wait();
    });
  const go = async (to: string) => {
    await act(async () => void router.navigate(to));
    await settle();
  };
  const find = (tag: string, name: string) => root.all().find((node) => node.nodeName === tag && node.textContent === name);
  await go(address);
  await act(async () =>
    react.render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    ),
  );
  await settle();
  close = () => act(async () => react.unmount());
  return {
    go,
    settle,
    text: () => root.textContent,
    menu: () => root.all().some((node) => node.props["aria-label"] === "Main"),
    link: (name: string) => find("a", name)?.props.href,
    button: (name: string) => Boolean(find("button", name)),
    press: (name: string) => act(async () => find("button", name)!.props.onClick!()),
    card: (name: string) => root.all().find((node) => node.nodeName === "section" && node.props["aria-label"] === name)?.textContent,
    heading: () => root.all().find((node) => node.nodeName === "h1")?.textContent,
  };
}
let close: () => Promise<void>;
let logged: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  running = V1;
  deployed = V1;
  askForPage = async () => new Response(built(deployed));
  save = async () => Response.json({});
  code.download = missing;
  reload.mockClear();
  logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const stored = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value) });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("document", fakeDocument);
  // The settings tabs watch their width.
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("window", {
    document: fakeDocument,
    HTMLIFrameElement: class {},
    location: Object.assign(new URL("http://localhost/app"), { reload }),
    matchMedia: () => fakeDocument,
    addEventListener() {},
    removeEventListener() {},
  });
  vi.stubGlobal("fetch", async (path: string, { signal }: { signal: AbortSignal }) => {
    if (path === "/app") return askForPage(signal);
    if (path === "/api/bookings/1") return save();
    return Response.json({ error: { code: "internal_error", message: "Something went wrong." } }, { status: 500 });
  });
});
afterEach(async () => {
  await close();
  vi.useRealTimers();
  logged.mockRestore();
  vi.unstubAllGlobals();
});

describe("a screen that breaks", () => {
  it("says so in plain words next to a menu that still works", async () => {
    const page = await open("/app/bookings/calendar");
    expect(page.menu()).toBe(true);
    expect(page.heading()).toBe("This screen is not working");
    expect(page.text()).toContain("Something on it broke. What you saved is safe.");
    expect(page.text()).not.toMatch(/Unexpected|TypeError|Cannot read| at /u);
    expect(fakeDocument.title).toBe("Calendar · Acme");
    expect(page.link("Back to the dashboard")).toBe("/app");
    expect(logged.mock.calls.flat().map(String).join()).toContain("Cannot read properties of undefined");
    expect(reload).not.toHaveBeenCalled();
    await page.press("Try again");
    expect(reload).toHaveBeenCalledOnce();

    await page.go("/app/bookings");
    expect(page.text()).toContain("Every booking");
    expect(page.text()).not.toContain("not working");
    expect(fakeDocument.title).toBe("Bookings · Acme");
  });

  it("in Settings keeps the tabs, so the other settings stay in reach", async () => {
    const page = await open("/app/settings/team", { users: { items: null } });
    expect(page.heading()).toBe("Settings");
    expect(page.text()).toContain("This screen is not working");
    expect(page.link("Brand")).toBe("/app/settings/brand");
    expect(fakeDocument.title).toBe("Team · Settings · Acme");
  });

  it("on the dashboard has no link to the dashboard", async () => {
    const page = await open("/app", { "dashboard-layout": { layout: { version: 1, widgets: null } } });
    expect(page.menu()).toBe(true);
    expect(page.heading()).toBe("This screen is not working");
    expect(page.link("Back to the dashboard")).toBeUndefined();
    expect(fakeDocument.title).toBe("Dashboard · Acme");
  });

  // Answers of the wrong shape, which these screens cannot read.
  it.each([
    ["the shell", "/app/bookings", { session: { user: { id: "usr_1", role: "owner" } } }, "Bookings · Acme"],
    ["the sign-in page", "/app/login", { session: { user: null, setup: { missing: null } } }, "Sign in · Acme"],
    ["the design system, which did not download", "/app/design", {}, "Design system · Acme"],
  ])("takes the whole page when it is %s", async (_name, address, data, title) => {
    const page = await open(address, data);
    expect(page.menu()).toBe(false);
    expect(page.heading()).toBe("This screen is not working");
    expect(page.text()).toContain("Try again");
    expect(page.text()).not.toMatch(/Unexpected|TypeError|Failed to fetch/u);
    expect(page.link("Back to the dashboard")).toBe("/app");
    expect(fakeDocument.title).toBe(title);
  });
});

describe("a screen whose code does not download", () => {
  it("after a new version reloads once, to that screen, without showing an error", async () => {
    deployed = V2;
    const page = await open("/app/bookings");
    await page.go("/app/bookings/rooms");
    expect(reload).toHaveBeenCalledOnce();
    expect(router.state.location.pathname).toBe("/app/bookings/rooms");
    expect(page.text()).toContain("Opening…");
    expect(page.text()).not.toContain("not working");
    expect(fakeDocument.title).toBe("Rooms · Acme");
  });

  it("does not reload in a loop, also when the server keeps changing between two versions", async () => {
    for (let round = 0; round < 6; round += 1) {
      deployed = running === V1 ? V2 : V1;
      const page = await open("/app/bookings/rooms");
      if (page.text().includes("not working")) break;
      await close();
      running = deployed; // What a reload does.
    }
    expect(reload.mock.calls.length).toBe(2);
  });

  it.each([
    ["the version is the same", () => undefined],
    ["there is no connection", () => (askForPage = () => Promise.reject(new TypeError("Failed to fetch")))],
    ["the server is down", () => (askForPage = async () => new Response("Bad gateway", { status: 502 }))],
    ["the browser cannot remember a reload", () => ((deployed = V2), vi.stubGlobal("sessionStorage", undefined))],
  ])("shows the error screen and does not reload when %s", async (_name, arrange) => {
    arrange();
    const page = await open("/app/bookings/rooms");
    expect(page.menu()).toBe(true);
    expect(page.text()).toContain("It did not load. Check your connection.");
    expect(page.text()).not.toMatch(/Unexpected|Failed to fetch|RoomsPage/u);
    expect(logged.mock.calls.flat().map(String).join()).toContain("RoomsPage-cccc3333.js");
    expect(reload).not.toHaveBeenCalled();
    await page.press("Try again");
    expect(reload).toHaveBeenCalledOnce();
  });

  it("shows the error screen when the server does not answer within five seconds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    deployed = V2;
    askForPage = (signal) => new Promise((_done, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
    const page = await open("/app/bookings/rooms");
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(page.text()).toContain("Opening…");
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(page.text()).toContain("It did not load. Check your connection.");
    expect(reload).not.toHaveBeenCalled();
  });

  describe("while the screen before it is still saving", () => {
    let answer: (response: Response | Promise<Response>) => void;
    const leaveWhileSaving = async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      deployed = V2;
      save = () => new Promise((done) => (answer = done));
      const page = await open("/app/bookings/1");
      await page.press("Save");
      await page.go("/app/bookings/rooms");
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(page.text()).toContain("Opening…");
      expect(reload).not.toHaveBeenCalled();
      return page;
    };
    const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

    it("reloads after the change is saved", async () => {
      const page = await leaveWhileSaving();
      answer(Response.json({}));
      await later(100);
      expect(reload).toHaveBeenCalledOnce();
      expect(page.text()).not.toContain("not working");
    });

    it("says so when the change is not saved, instead of reloading over it", async () => {
      const page = await leaveWhileSaving();
      answer(Promise.reject(new Error("Could not reach the server.")));
      await later(100);
      expect(page.text()).toContain("Your last change was not saved. Go back to check it.");
      await later(10_000);
      expect(reload).not.toHaveBeenCalled();
      await page.press("Try again");
      expect(reload).toHaveBeenCalledOnce();
    });

    it("does not reload after five seconds, and offers it only when the save is over", async () => {
      const page = await leaveWhileSaving();
      await later(5000);
      expect(page.text()).toContain("Your last change is still being saved.");
      expect(page.button("Try again")).toBe(false);
      answer(Response.json({}));
      await later(100);
      expect(page.text()).toContain("It did not load. Check your connection.");
      expect(page.button("Try again")).toBe(true);
      expect(reload).not.toHaveBeenCalled();
    });
  });

  it("never reloads under a person who has gone to another screen meanwhile", async () => {
    deployed = V2;
    // Before the code has failed.
    let fail = () => {};
    code.download = () => new Promise((_done, reject) => (fail = () => reject(new TypeError("Load failed"))));
    const page = await open("/app/bookings");
    await act(async () => void router.navigate("/app/bookings/rooms"));
    await page.go("/app/settings/modules");
    fail();
    await page.settle();
    // Before the server has said which version it has.
    code.download = missing;
    let answer = () => {};
    askForPage = () => new Promise((done) => (answer = () => done(new Response(built(deployed)))));
    await page.go("/app/bookings/rooms");
    await page.go("/app/bookings");
    answer();
    await page.settle();
    expect(page.text()).toContain("Every booking");
    expect(reload).not.toHaveBeenCalled();
  });
});

it("a card that crashes or does not download says so, and the rest of the dashboard stays", async () => {
  deployed = V2;
  const card = (id: string) => ({ id, type: `bookings.${id}`, size: { w: 2, h: 1 } });
  const page = await open("/app", { "dashboard-layout": { layout: { version: 1, widgets: ["today", "calendar", "rooms"].map(card) } } });
  expect(page.menu()).toBe(true);
  expect(page.card("Today")).toContain("Two bookings");
  for (const name of ["Calendar", "Rooms"]) expect(page.card(name)).toBe(`${name}Could not load this card.Try again`);
  // The person may be in the middle of something here: only opening a screen reloads by itself.
  expect(reload).not.toHaveBeenCalled();
});
