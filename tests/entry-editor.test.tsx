import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, type ComponentType, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Entry } from "@/modules/content/shared/schema";
import { addUser, createTestApp, json, type TestApp } from "./helpers";

// Two people with the same page open. The editor is mounted for real and talks
// to the real API; Ana works through the API. As in invoice-payments.test.tsx,
// FakeNode is the least that React renders into, and a click calls the handler
// React has for that node.

// Globs, not imports: the pages need browser types, which the tests' tsconfig leaves out.
const { default: EntryEditorPage } = import.meta.glob<{ default: ComponentType }>("/src/modules/content/client/EntryEditorPage.tsx", { eager: true })["/src/modules/content/client/EntryEditorPage.tsx"]!;
const { ToastProvider } = import.meta.glob<{ ToastProvider: ComponentType<{ children: ReactNode }> }>("/src/app/ui/feedback.tsx", { eager: true })["/src/app/ui/feedback.tsx"]!;

// Radix needs a layout engine and focus. Open or not is all that matters here.
vi.mock("@/app/ui/dialog", async () => {
  const { createElement } = await import("react");
  const Part = ({ children }: { children?: ReactNode }) => createElement("div", null, children);
  const DialogRoot = ({ open, children }: { open: boolean; children: ReactNode }) => (open ? createElement("section", { role: "dialog" }, children) : null);
  return { DialogRoot, DialogTrigger: Part, DialogClose: Part, DialogOverlay: Part, DialogContent: Part, DialogHeader: Part, DialogFooter: Part, DialogTitle: Part, DialogDescription: () => null };
});

type Props = Record<string, unknown> & { onClick?: () => void; onSubmit?: (event: object) => void; onChange?: (event: object) => void };

class FakeNode {
  parentNode: FakeNode | null = null;
  childNodes: FakeNode[] = [];
  nodeValue = "";
  namespaceURI = "http://www.w3.org/1999/xhtml";
  style = {};
  options = [];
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
  get props(): Props {
    return (Object.entries(this).find(([key]) => key.startsWith("__reactProps$"))?.[1] ?? {}) as Props;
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
  contains(node: unknown): boolean {
    return node === this || this.all().includes(node as FakeNode);
  }
  scrollIntoView() {
    scrolledTo.push(this.textContent);
  }
  setAttribute() {}
  removeAttribute() {}
  addEventListener() {}
}
const fakeDocument = {
  nodeType: 9,
  createElement: (name: string) => new FakeNode(name),
  createElementNS: (_namespace: string, name: string) => new FakeNode(name),
  createTextNode: (text: string) => Object.assign(new FakeNode("#text", 3), { nodeValue: text }),
  addEventListener() {},
};

let t: TestApp;
let ben: string;
let ana: string;
let opened: Entry;
let page: Awaited<ReturnType<typeof open>>;
let scrolledTo: string[];
/** Set by a test: what happens to a request of the page before the API gets it. */
let onTheWay: ((method: string) => Promise<unknown>) | undefined;

const stored = async () => json<Entry>(await t.request(`/api/content/entries/${opened.id}`, { cookie: ana }));
async function anaSaves(changes: Partial<Entry>): Promise<void> {
  expect((await t.request(`/api/content/entries/${opened.id}`, { method: "PATCH", cookie: ana, json: changes })).status).toBe(200);
}
async function anaDoes(action: string): Promise<void> {
  expect((await t.request(`/api/content/entries/${opened.id}/${action}`, { method: "POST", cookie: ana, json: {} })).status).toBe(200);
}

/** Opens the page in the editor. */
async function open(cookie: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 15_000 } } });
  client.setQueryData(["session"], await json(await t.request("/api/auth/session", { cookie })));
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    await onTheWay?.(init.method!);
    return t.request(url, { method: init.method, headers: init.headers, body: init.body, cookie });
  });
  const router = createMemoryRouter([{ path: "/app/content/:id", element: <EntryEditorPage /> }], { initialEntries: [`/app/content/${opened.id}`] });
  const root = new FakeNode("div");
  const react = createRoot(root as never);
  const tick = () => act(() => new Promise<void>((done) => setTimeout(done, 1)));
  /** Waits for the requests on their way and what they change on the page. */
  const settle = async () => {
    do await tick();
    while (client.isFetching() + client.isMutating() > 0);
    await tick();
  };
  const find = (match: (node: FakeNode) => boolean) => root.all().find(match);
  const dialog = () => find((node) => node.props.role === "dialog");
  const button = (name: string) => (dialog() ?? root).all().find((node) => node.nodeName === "button" && node.textContent === name);
  const field = (label: string) => {
    const id = find((node) => node.nodeName === "label" && node.textContent === label)!.props.htmlFor;
    return find((node) => node.props.id === id)!;
  };
  const click = (name: string) => {
    const { props } = button(name)!;
    if (props.disabled) return;
    props.onClick?.();
    if (props.type === "submit") find((node) => node.nodeName === "form")!.props.onSubmit!({ preventDefault() {} });
  };
  act(() =>
    react.render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </QueryClientProvider>,
    ),
  );
  await settle();
  return {
    tick,
    settle,
    text: () => root.textContent,
    /** What each alert on the page says. */
    alerts: () => root.all().filter((node) => node.props.role === "alert").map((node) => node.textContent),
    has: (name: string) => Boolean(button(name)),
    /** Clicks, without waiting for the answer. */
    click: (name: string) => act(() => click(name)),
    press: async (name: string) => {
      act(() => click(name));
      await settle();
    },
    type: (label: string, value: string) => act(() => field(label).props.onChange!({ target: { value } })),
    value: (label: string) => field(label).props.value,
    unsaved: () => Boolean(button("Discard")),
    messages: () => root.all().filter((node) => node.props["aria-live"] === "polite").flatMap((node) => node.childNodes.map((toast) => toast.textContent)),
    /** What the browser does when the tab gets the focus back. */
    refetch: async () => {
      await act(() => client.invalidateQueries({ queryKey: ["content"] }));
      await settle();
    },
    close: () => act(() => react.unmount()),
  };
}

beforeAll(async () => {
  t = await createTestApp();
  ben = await t.signIn();
  await addUser(t, "Ana@content.test", "admin");
  await addUser(t, "Member@content.test", "member");
  ana = await t.signIn("Ana@content.test");
});
afterAll(() => t.dispose());

beforeEach(async () => {
  scrolledTo = [];
  onTheWay = undefined;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("window", { document: fakeDocument, location: { host: "localhost" }, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("document", fakeDocument);
  opened = await json(await t.request("/api/content/entries", { method: "POST", cookie: ben, json: { type: "page", title: "About us", summary: "Who we are.", body: "Old text" } }));
  page = await open(ben);
});
afterEach(() => {
  page.close();
  vi.unstubAllGlobals();
});

const ANA = "Ana changed this page while you were editing";

it("refuses the second save, says who was first and keeps both texts", async () => {
  await anaSaves({ body: "Ana's text" });
  page.type("Text", "Ben's text");
  await page.press("Save draft");
  expect(page.alerts()).toEqual([expect.stringContaining(ANA)]);
  expect(page.alerts()[0]).toContain("Loading the latest version here deletes your unsaved changes");
  expect(scrolledTo).toEqual(page.alerts());
  expect(page.value("Text")).toBe("Ben's text");
  expect(page.messages()).toEqual([]);
  expect((await stored()).body).toBe("Ana's text");

  // Save once more is not a way around it.
  await page.press("Save draft");
  expect(page.alerts()).toEqual([expect.stringContaining(ANA)]);
  expect((await stored()).body).toBe("Ana's text");

  await page.press("Load the latest version");
  expect(page.alerts()).toEqual([]);
  expect([page.value("Text"), page.unsaved()]).toEqual(["Ana's text", false]);
  page.type("Text", "Both texts");
  await page.press("Save draft");
  expect(page.messages()).toEqual(["Draft saved."]);
  expect((await stored()).body).toBe("Both texts");
});

it("saves over the newer version only on purpose, and only the fields that were changed here", async () => {
  await anaSaves({ title: "About Ana", body: "Ana's text" });
  page.type("Text", "Ben's text");
  await page.press("Save draft");
  await page.press("Save mine over it");
  expect(await stored()).toMatchObject({ title: "About Ana", body: "Ben's text", summary: "Who we are." });
  expect([page.value("Title"), page.value("Text"), page.unsaved()]).toEqual(["About Ana", "Ben's text", false]);
  expect([page.alerts(), page.messages()]).toEqual([[], ["Draft saved."]]);
});

it("asks again when yet another version comes in before the choice", async () => {
  await anaSaves({ body: "Ana's text" });
  page.type("Text", "Ben's text");
  await page.press("Save draft");
  await anaSaves({ body: "Ana's second text" });
  await page.press("Save mine over it");
  expect(page.alerts()).toEqual([expect.stringContaining(ANA)]);
  expect((await stored()).body).toBe("Ana's second text");
  await page.press("Save mine over it");
  expect((await stored()).body).toBe("Ben's text");
});

it("does not take a newer version for the one the form was filled from when the page is loaded again", async () => {
  page.type("Text", "Ben's text");
  await anaSaves({ body: "Ana's text" });
  await page.refetch();
  // Said at once, without moving the page under someone who is typing.
  expect(page.alerts()).toEqual([expect.stringContaining(ANA)]);
  expect(scrolledTo).toEqual([]);
  expect(page.value("Text")).toBe("Ben's text");
  await page.press("Save draft");
  expect((await stored()).body).toBe("Ana's text");
});

it("follows the latest version while nothing is typed", async () => {
  await anaSaves({ body: "Ana's text" });
  await page.refetch();
  expect([page.value("Text"), page.unsaved(), page.alerts()]).toEqual(["Ana's text", false, []]);
  page.type("Text", "Ana's text, and Ben's");
  await page.press("Save draft");
  expect((await stored()).body).toBe("Ana's text, and Ben's");
});

it("publishes what is on screen, or nothing", async () => {
  await anaSaves({ body: "Ana's text" });
  await page.press("Publish now");
  expect(page.alerts()).toEqual(["Ana changed this page after you opened it, so it was not published. Check the latest version, then try again."]);
  expect(page.value("Text")).toBe("Ana's text");
  expect((await stored()).state).toBe("draft");

  // Now it has been seen.
  await page.press("Publish now");
  expect([page.alerts(), page.messages()]).toEqual([[], ["Page published."]]);
  expect(await stored()).toMatchObject({ state: "published", body: "Ana's text" });
});

it("does not publish when the text cannot be saved first", async () => {
  await anaSaves({ body: "Ana's text" });
  page.type("Text", "Ben's text");
  await page.press("Save and publish");
  expect(page.alerts()).toEqual([expect.stringContaining(ANA)]);
  expect(await stored()).toMatchObject({ state: "draft", body: "Ana's text" });

  await page.press("Save mine over it");
  await page.press("Publish now");
  expect(await stored()).toMatchObject({ state: "published", body: "Ben's text" });
});

it("does not call one's own publishing and unpublishing a change by someone else", async () => {
  page.type("Text", "First");
  await page.press("Save and publish");
  page.type("Text", "Second");
  await page.press("Unpublish");
  await page.press("Unpublish page");
  expect([page.alerts(), page.value("Text"), page.unsaved()]).toEqual([[], "Second", true]);
  await page.press("Save draft");
  expect(await stored()).toMatchObject({ status: "draft", body: "Second" });
});

it("keeps what is typed while a save is on its way", async () => {
  let arrive = () => {};
  onTheWay = (method) => (method === "PATCH" ? new Promise<void>((resolve) => (arrive = resolve)) : Promise.resolve());
  page.type("Text", "First");
  page.click("Save draft");
  await page.tick();
  page.type("Text", "First, and more");
  arrive();
  await page.settle();
  expect((await stored()).body).toBe("First");
  expect([page.value("Text"), page.unsaved(), page.alerts()]).toEqual(["First, and more", true, []]);
});

/** Ben's text is refused, he saves it over Ana's version and types `meanwhile` before the answer is there. */
async function typeWhileSavingOver(meanwhile: string) {
  const theirs = { title: "About Ana", slug: `ana-${opened.id.slice(-8)}`, summary: "Ana's summary" };
  await anaSaves({ ...theirs, body: "Ana's text" });
  page.type("Text", "Ben's text");
  await page.press("Save draft");
  let arrive = () => {};
  onTheWay = (method) => (method === "PATCH" ? new Promise<void>((resolve) => (arrive = resolve)) : Promise.resolve());
  page.click("Save mine over it");
  await page.tick();
  page.type("Text", meanwhile);
  onTheWay = undefined;
  arrive();
  await page.settle();
  return theirs;
}

it("does not take the other person's fields back when more is typed while saving over their version", async () => {
  const theirs = await typeWhileSavingOver("Ben's text, and more");
  expect(await stored()).toMatchObject({ ...theirs, body: "Ben's text" });
  expect([page.value("Title"), page.value("Page address"), page.value("Text"), page.unsaved(), page.alerts()]).toEqual([theirs.title, theirs.slug, "Ben's text, and more", true, []]);
  await page.press("Save draft");
  expect(await stored()).toMatchObject({ ...theirs, body: "Ben's text, and more" });
});

it("keeps what was typed while saving over a version also when it is the text from before", async () => {
  await typeWhileSavingOver("Old text");
  expect((await stored()).body).toBe("Ben's text");
  expect([page.value("Title"), page.value("Text"), page.unsaved()]).toEqual(["About Ana", "Old text", true]);
});

it("does not call Ana's text one's own when one's own unpublishing came after it", async () => {
  await page.press("Publish now");
  page.type("Text", "Ben's text");
  await anaSaves({ body: "Ana's text" });
  await page.press("Unpublish");
  await page.press("Unpublish page");
  expect(page.alerts()).toEqual([expect.stringMatching(/^There is a newer version of this page(?!.*your name)/u)]);
  expect(page.value("Text")).toBe("Ben's text");
  expect(await stored()).toMatchObject({ status: "draft", body: "Ana's text" });
});

it("keeps the text when the page cannot be loaded again", async () => {
  await anaSaves({ body: "Ana's text" });
  onTheWay = async (method) => {
    if (method === "GET") throw new TypeError("Failed to fetch");
  };
  page.type("Text", "Ben's text");
  await page.press("Save draft");
  // The latest version did not arrive, so there is no choice yet, but the reason is there.
  expect(page.alerts()).toEqual(["Ana changed this page after you opened it, so nothing was saved. Check the latest version, then try again."]);
  expect(page.value("Text")).toBe("Ben's text");
});

it("offers a member no way over a page that was published meanwhile", async () => {
  page.close();
  page = await open(await t.signIn("Member@content.test"));
  page.type("Text", "The member's text");
  await anaDoes("publish");
  await page.press("Save draft");
  expect(page.text()).toContain("Only owners and admins can change a published page.");
  expect(page.alerts().join()).toContain(ANA);
  expect([page.has("Load the latest version"), page.has("Save mine over it")]).toEqual([true, false]);
  expect(page.value("Text")).toBe("The member's text");
  expect((await stored()).body).toBe("Old text");
});
