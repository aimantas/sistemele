import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, type ComponentType, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { InvoiceActionResult, InvoiceDetail } from "@/modules/invoices/shared/schema";
import { createTestApp, json, type TestApp } from "./helpers";

// These bugs live between two renders, so the page is mounted for real and
// talks to the real API. There is no browser: FakeNode is the least that React
// renders into, and a click calls the handler React has for that node.

// Globs, not imports: the pages need browser types, which the tests' tsconfig leaves out.
const screens = import.meta.glob<{ default: ComponentType }>("/src/modules/invoices/client/Invoice*Page.tsx", { eager: true });
const { default: InvoiceDetailPage } = screens["/src/modules/invoices/client/InvoiceDetailPage.tsx"]!;
const { default: InvoiceEditorPage } = screens["/src/modules/invoices/client/InvoiceEditorPage.tsx"]!;
const { ToastProvider } = import.meta.glob<{ ToastProvider: ComponentType<{ children: ReactNode }> }>("/src/app/ui/feedback.tsx", { eager: true })["/src/app/ui/feedback.tsx"]!;

// Radix needs a layout engine and focus. Open or not, and Escape, are all that matters here.
vi.mock("@/app/ui/dialog", async () => {
  const { createElement } = await import("react");
  const Part = ({ children }: { children?: ReactNode }) => createElement("div", null, children);
  const DialogRoot = ({ open, onOpenChange, children }: { open: boolean; onOpenChange: (open: boolean) => void; children: ReactNode }) => (open ? createElement("section", { role: "dialog", onKeyDown: () => onOpenChange(false) }, children) : null);
  return { DialogRoot, DialogTrigger: Part, DialogClose: Part, DialogOverlay: Part, DialogContent: Part, DialogHeader: Part, DialogFooter: Part, DialogTitle: Part, DialogDescription: () => null };
});

type Props = Record<string, unknown> & { onClick?: () => void; onSubmit?: (event: object) => void; onChange?: (event: object) => void; onKeyDown?: (event: object) => void };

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
let owner: string;
let contactId: string;
let invoice: InvoiceDetail;
let page: Awaited<ReturnType<typeof open>>;
/** Payments the page sent. */
let sent: number;
/** Set by a test: what happens to a payment before the API gets it. */
let onTheWay: (() => Promise<Response | void>) | undefined;

const path = () => `/api/invoices/${invoice.id}`;
const payments = async () => (await json<InvoiceDetail>(await t.request(path(), { cookie: owner }))).payments.map((payment) => payment.amountCents);
const payElsewhere = (amountCents: number) => t.request(`${path()}/payments`, { method: "POST", cookie: owner, json: { amountCents, paidOn: "2026-03-02" } });

async function createDraft(): Promise<InvoiceDetail> {
  return json(await t.request("/api/invoices", { method: "POST", cookie: owner, json: { contactId, lines: [{ description: "Work", quantity: 1, unitPriceCents: 30_000, vatRateBps: 0 }] } }));
}

async function createIssued(): Promise<InvoiceDetail> {
  const draft = await createDraft();
  return (await json<InvoiceActionResult>(await t.request(`/api/invoices/${draft.id}/issue`, { method: "POST", cookie: owner, json: {} }))).invoice;
}

/** Opens a screen for the owner. */
async function open(url: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 15_000 } } });
  client.setQueryData(["session"], { user: { id: "usr_1", email: "owner@example.com", name: "Owner", role: "owner" } });
  const router = createMemoryRouter(
    [
      { path: "/app/invoices/:id", element: <InvoiceDetailPage /> },
      { path: "/app/invoices/:id/edit", element: <InvoiceEditorPage /> },
    ],
    { initialEntries: [url] },
  );
  const root = new FakeNode("div");
  const react = createRoot(root as never);
  const tick = () => act(() => new Promise<void>((done) => setTimeout(done, 1)));
  /** Waits for the requests on their way and what they change on the page. */
  const settle = async () => {
    do await tick();
    while (client.isFetching() + client.isMutating() > 0);
    await tick();
  };
  const dialog = () => root.all().find((node) => node.props.role === "dialog");
  const button = (name: string, within = dialog() ?? root) => within.all().find((node) => node.nodeName === "button" && (node.textContent === name || node.props["aria-label"] === name))!;
  const field = (label: string) => {
    const id = dialog()!.all().find((node) => node.nodeName === "label" && node.textContent === label)!.props.htmlFor;
    return dialog()!.all().find((node) => node.props.id === id)!;
  };
  const submit = () => (dialog() ?? root).all().find((node) => node.nodeName === "form")?.props.onSubmit?.({ preventDefault() {} });
  const press = (name: string) => {
    const { props } = button(name);
    if (props.disabled) return;
    props.onClick?.();
    if (props.type === "submit") submit();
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
    /** What the open dialog says, or null. */
    dialog: () => dialog()?.textContent ?? null,
    press: (...names: string[]) => act(() => names.forEach(press)),
    enter: () => act(() => void submit()),
    escape: () => act(() => dialog()!.props.onKeyDown!({})),
    type: (label: string, value: string) => act(() => field(label).props.onChange!({ target: { value } })),
    value: (label: string) => field(label).props.value,
    messages: () => root.all().filter((node) => node.props["aria-live"] === "polite").flatMap((node) => node.childNodes.map((toast) => toast.textContent)),
    refetch: async () => {
      await act(() => client.invalidateQueries({ queryKey: ["invoices"] }));
      await settle();
    },
    /** Follows a link, or moves through the history: -1 is Back. */
    go: async (to: string | number) => {
      await act(() => router.navigate(to as string));
      await settle();
    },
    close: () => act(() => react.unmount()),
  };
}

beforeAll(async () => {
  t = await createTestApp();
  owner = await t.signIn();
  contactId = (await json<{ id: string }>(await t.request("/api/crm/contacts", { method: "POST", cookie: owner, json: { name: "Baltic Build", email: "orders@balticbuild.test" } }))).id;
});
afterAll(() => t.dispose());

beforeEach(async () => {
  sent = 0;
  onTheWay = undefined;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("window", { document: fakeDocument, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("document", fakeDocument);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (init.method === "POST" && url.endsWith("/payments")) {
      sent += 1;
      const answer = await onTheWay?.();
      if (answer) return answer;
    }
    return t.request(url, { method: init.method, headers: init.headers, body: init.body, cookie: owner });
  });
  invoice = await createIssued();
  page = await open(`/app/invoices/${invoice.id}`);
  page.press("Record payment");
});
afterEach(() => {
  page.close();
  vi.unstubAllGlobals();
});

it("closes after a part payment, says what was saved and what is due, and starts fresh next time", async () => {
  page.type("Amount", "100");
  page.type("Reference", "Bank 1");
  page.press("Record payment");
  await page.settle();
  expect(page.dialog()).toBeNull();
  expect(page.messages()).toEqual(["Recorded €100.00. €200.00 is still due."]);
  expect(await payments()).toEqual([10_000]);

  page.press("Record payment");
  expect(page.value("Amount")).toBe("200.00");
  expect(page.value("Reference")).toBe("");
});

it("says when the invoice is paid in full, and stays closed when that payment is deleted", async () => {
  page.press("Record payment");
  await page.settle();
  expect(page.dialog()).toBeNull();
  expect(page.messages()).toEqual([`Recorded €300.00. ${invoice.number} is paid in full.`]);

  page.press("Delete payment of €300.00");
  page.press("Delete payment");
  await page.settle();
  expect(await payments()).toEqual([]);
  expect(page.messages().at(-1)).toBe("Payment deleted.");
  expect(page.dialog()).toBeNull();
});

it("keeps what was typed when the payment is not saved", async () => {
  onTheWay = async () => Response.json({ error: { code: "internal_error", message: "Something went wrong on our side. Try again." } }, { status: 500 });
  page.type("Amount", "100");
  page.type("Reference", "Bank 1");
  page.press("Record payment");
  await page.settle();
  expect(page.dialog()).toContain("Something went wrong on our side. Try again.");
  expect([page.value("Amount"), page.value("Reference")]).toEqual(["100", "Bank 1"]);
  expect(page.messages()).toEqual([]);

  onTheWay = undefined;
  page.press("Record payment");
  await page.settle();
  expect(await payments()).toEqual([10_000]);
});

it("says the payment may be saved when the answer is lost, and shows what the invoice says now", async () => {
  onTheWay = async () => {
    await payElsewhere(10_000);
    throw new TypeError("Failed to fetch");
  };
  page.type("Amount", "100");
  page.press("Record payment");
  await page.settle();
  expect(page.dialog()).toContain("the payment may already be saved. Check the payments on this invoice");
  expect(page.value("Amount")).toBe("100");
  expect(page.text()).toContain("€200.00");
  expect(sent).toBe(1);
});

it("sends one payment for two quick clicks, and stays open until the answer", async () => {
  let arrive = () => {};
  onTheWay = () => new Promise((resolve) => (arrive = resolve));
  page.type("Amount", "100");
  page.press("Record payment", "Record payment");
  await page.tick();
  expect(sent).toBe(1);
  page.escape();
  expect(page.dialog()).toContain("Record payment");
  arrive();
  await page.settle();
  expect(page.dialog()).toBeNull();
  expect(await payments()).toEqual([10_000]);
});

it("records nothing on Enter in a field, which may come from the search that was open over the dialog", async () => {
  page.type("Amount", "77");
  page.enter();
  await page.settle();
  expect(sent).toBe(0);
});

it("keeps what was typed when someone else records a payment meanwhile", async () => {
  page.type("Amount", "250");
  page.type("Reference", "Bank 1");
  await payElsewhere(10_000);
  await page.refetch();
  expect([page.value("Amount"), page.value("Reference")]).toEqual(["250", "Bank 1"]);
  page.press("Record payment");
  await page.settle();
  expect(page.dialog()).toContain("Enter at most €200.00.");

  await payElsewhere(20_000);
  await page.refetch();
  expect([page.value("Amount"), page.value("Reference")]).toEqual(["250", "Bank 1"]);
  page.press("Record payment");
  await page.settle();
  expect(page.dialog()).toContain(`${invoice.number} is already paid in full.`);
  expect(await payments()).toEqual([10_000, 20_000]);
});

it("opens the draft after an edit is saved", async () => {
  page.close();
  const draft = await createDraft();
  page = await open(`/app/invoices/${draft.id}/edit`);
  page.press("Save draft");
  await page.settle();
  expect(page.text()).toContain("Preview. The number is assigned when you issue it.");
});

it("issues the draft that is on screen, and shows a colleague's version before it issues that one", async () => {
  page.close();
  invoice = await createDraft();
  page = await open(`/app/invoices/${invoice.id}`);
  page.press("Issue");
  expect(page.dialog()).toContain("€300.00");
  await t.request(path(), { method: "PATCH", cookie: owner, json: { lines: [{ description: "More work", quantity: 1, unitPriceCents: 90_000, vatRateBps: 0 }] } });

  page.press("Issue and email");
  await page.settle();
  expect(page.dialog()).toContain("This invoice changed in the meantime. Check the current version, then try again.");
  expect(page.dialog()).toContain("€900.00");
  expect((await json<InvoiceDetail>(await t.request(path(), { cookie: owner }))).status).toBe("draft");

  page.press("Issue and email");
  await page.settle();
  expect(page.dialog()).toBeNull();
  expect(await json<InvoiceDetail>(await t.request(path(), { cookie: owner }))).toMatchObject({ status: "issued", totalCents: 90_000 });
});

it("does not save an edit over a colleague's newer version", async () => {
  page.close();
  invoice = await createDraft();
  page = await open(`/app/invoices/${invoice.id}/edit`);
  await t.request(path(), { method: "PATCH", cookie: owner, json: { notes: "Deliver on Monday" } });
  page.press("Save draft");
  await page.settle();
  expect(page.text()).toContain("This invoice changed in the meantime.");
  expect((await json<InvoiceDetail>(await t.request(path(), { cookie: owner }))).notes).toBe("Deliver on Monday");
});

/** Shows `other`, which leaves it in the cache, and goes back to the first invoice: Forward opens `other` without a spinner in between. */
async function visit(other: InvoiceDetail) {
  await page.go(`/app/invoices/${other.id}`);
  await page.go(-1);
}

it("starts a payment afresh on another invoice", async () => {
  page.escape();
  const other = await createIssued();
  await visit(other);
  page.press("Record payment");
  page.type("Amount", "77");
  page.type("Reference", "For the first");
  await page.go(1);
  expect(page.text()).toContain(`Invoice ${other.number}`);
  expect(page.dialog()).toBeNull();
  page.press("Record payment");
  expect([page.value("Amount"), page.value("Reference")]).toEqual(["300.00", ""]);
});

it.each([
  ["Void", createIssued],
  ["Issue", createDraft],
  ["Delete draft", createDraft],
])("closes the %s dialog when another invoice opens", async (action, create) => {
  page.close();
  const [first, other] = [await create(), await create()];
  page = await open(`/app/invoices/${first.id}`);
  await visit(other);
  page.press(action);
  expect(page.dialog()).not.toBeNull();
  await page.go(1);
  expect(page.dialog()).toBeNull();
});

it("shows the customer link only on its own invoice", async () => {
  page.escape();
  await visit(await createIssued());
  page.press("Send");
  await page.settle();
  expect(page.text()).toContain("Customer link");
  await page.go(1);
  expect(page.text()).not.toContain("Customer link");
});
