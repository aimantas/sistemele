import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { changedFields } from "@/app/lib/changed-fields";
import { dropPosition, dropTarget, movedSince, undoMove } from "@/modules/crm/client/board";
import type { Contact, Deal, DealInput, DealMove, Stage } from "@/modules/crm/shared/schema";
import type { ClientModule } from "@/modules/types.client";
import { createTestApp, json, type TestApp } from "./helpers";

// Globs, not imports: these need browser types, which the tests' tsconfig leaves out.
const { default: PipelinePage } = import.meta.glob<{ default: ComponentType }>("/src/modules/crm/client/PipelinePage.tsx", { eager: true })["/src/modules/crm/client/PipelinePage.tsx"];
const { crmClient } = import.meta.glob<{ crmClient: ClientModule }>("/src/modules/crm/client/index.tsx", { eager: true })["/src/modules/crm/client/index.tsx"];

describe("dropping a deal", () => {
  const column = [
    { id: "a", position: 1 },
    { id: "b", position: 2 },
    { id: "c", position: 3 },
  ];
  /** The column's order after the drop. */
  const drop = (dealId: string, overId: string) => {
    const position = dropPosition(column, dealId, overId);
    if (position === null) return "stays";
    const after = [...column.filter((deal) => deal.id !== dealId), { id: dealId, position }];
    return after
      .sort((a, b) => a.position - b.position)
      .map((deal) => deal.id)
      .join(" ");
  };

  it("takes the place of the card under it, up and down the column", () => {
    expect(drop("a", "b")).toBe("b a c");
    expect(drop("a", "c")).toBe("b c a");
    expect(drop("c", "b")).toBe("a c b");
    expect(drop("c", "a")).toBe("c a b");
  });

  it("goes above the card under it when it comes from another stage", () => {
    expect(drop("new", "a")).toBe("new a b c");
    expect(drop("new", "c")).toBe("a b new c");
  });

  it("goes to the end when dropped on the column itself", () => {
    expect(drop("new", "won")).toBe("a b c new");
    expect(drop("a", "won")).toBe("b c a");
    expect(dropPosition([], "new", "won")).toBe(1);
  });

  it("does not move when it is put back", () => {
    expect(drop("b", "b")).toBe("stays");
    expect(drop("c", "won")).toBe("stays");
  });
});

describe("what a dragged card is over", () => {
  const box = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height });
  // Two columns of 660px. The first is full, the second holds one card at the top.
  const boxes = { full: box(0, 0, 210, 660), f1: box(12, 60, 186, 90), f2: box(12, 460, 186, 90), short: box(226, 0, 210, 660), s1: box(238, 60, 186, 90) };
  const stageOf = (id: string) => ({ id: id.startsWith("f") ? "full" : "short" });
  /** Drags a card so that its left top corner is at x, y; the pointer holds it near the right edge. */
  const over = (x: number, y: number, pointer: boolean) => {
    const args = {
      active: { id: "f2" },
      collisionRect: box(x, y, 186, 90),
      droppableRects: new Map(Object.entries(boxes)),
      droppableContainers: Object.keys(boxes).map((id) => ({ id })),
      pointerCoordinates: pointer ? { x: x + 170, y: y + 45 } : null,
    } as unknown as Parameters<ReturnType<typeof dropTarget>>[0];
    return String(dropTarget([{ id: "full" }, { id: "short" }], stageOf)(args)[0]?.id);
  };

  it("is the stage under the pointer, also where that column is empty and the next one is not", () => {
    expect(over(110, 440, true)).toBe("short");
    expect(over(150, 70, true)).toBe("s1");
  });

  it("is the nearest card with the keyboard and outside the columns", () => {
    expect(over(110, 440, false)).toBe("f2");
    expect(over(300, 70, true)).toBe("s1");
  });
});

describe("undoing a move", () => {
  let t: TestApp;
  let owner: string;
  let contactId: string;
  beforeAll(async () => {
    t = await createTestApp();
    owner = await t.signIn();
    contactId = (await json<Contact>(await t.request("/api/crm/contacts", { method: "POST", cookie: owner, json: { name: "Undo Co" } }))).id;
  });
  afterAll(() => t.dispose());

  const post = async (path: string, body: object) => json<Deal>(await t.request(`/api/crm/deals${path}`, { method: "POST", cookie: owner, json: body }));
  const create = (input: Partial<DealInput>) => post("", { contactId, title: "Garden gate", valueCents: 85_000, ...input });
  const move = (deal: Deal, to: DealMove) => post(`/${deal.id}/move`, to);
  const withoutTime = ({ updatedAt: _, ...deal }: Deal) => deal;

  it.each([
    { stage: "won", position: 7 },
    { stage: "lost", position: 7, lostReason: "Too expensive" },
    { stage: "negotiation", position: 7 },
  ])("puts an open deal back as it was after a move to $stage", async (to) => {
    const before = await create({ stage: "proposal" });
    const moved = await move(before, to);
    expect(moved.stage).toBe(to.stage);
    const undo = undoMove(before, to.stage);
    expect(withoutTime(await move(moved, undo!))).toEqual(withoutTime(before));
  });

  it("puts a closed deal back in its place in the same column", async () => {
    const before = await create({ stage: "lost", lostReason: "Too expensive" });
    const moved = await move(before, { stage: "lost", position: before.position + 5 });
    expect(withoutTime(await move(moved, undoMove(before, "lost")!))).toEqual(withoutTime(before));
  });

  it("is not offered when a deal leaves Won or Lost, because closing it again would change its closing date", async () => {
    const won = await create({ stage: "won" });
    expect(undoMove(won, "proposal")).toBeNull();
    expect(undoMove(won, "lost")).toBeNull();
  });

  it("sees that someone else has moved the deal since, but not that they changed something else", async () => {
    const before = await create({ stage: "proposal" });
    const left = await move(before, { stage: "negotiation", position: 7.25 });
    const change = async (patch: object) => json<Deal>(await t.request(`/api/crm/deals/${left.id}`, { method: "PATCH", cookie: owner, json: patch }));
    expect(movedSince(left, await change({ title: "Garden gate and fence" }))).toBe(false);
    expect(movedSince(left, await move(left, { stage: "negotiation", position: 3 }))).toBe(true);
    expect(movedSince(left, await change({ stage: "won" }))).toBe(true);
  });
});

describe("saving a deal", () => {
  const opened = { title: "Garden gate", valueCents: 85_000, expectedCloseDate: "2027-01-10", ownerId: "usr_1" as string | null };

  it("sends only what changed, so the rest keeps what others saved meanwhile", () => {
    expect(changedFields(opened, { ...opened })).toEqual({});
    expect(changedFields(opened, { ...opened, title: "Garden gate and fence" })).toEqual({ title: "Garden gate and fence" });
  });

  it("sends a field that was emptied", () => {
    expect(changedFields(opened, { ...opened, valueCents: 0, expectedCloseDate: "", ownerId: null })).toEqual({ valueCents: 0, expectedCloseDate: "", ownerId: null });
  });
});

describe("the board", () => {
  const stage = (id: string, label: string, kind: Stage["kind"], probabilityBps: number) => ({ id, label, kind, probabilityBps });
  const stages = [stage("qualified", "Qualified", "open", 2000), stage("proposal", "Proposal", "open", 5000), stage("negotiation", "Negotiation", "open", 8000), stage("won", "Won", "won", 10_000), stage("lost", "Lost", "lost", 0)];
  const deal: Partial<Deal> = { id: "dl_1", contactId: "ct_1", contactName: "Ona", title: "Garden gate", valueCents: 85_000, stage: "won", stageLabel: "Won", stageKind: "won", probabilityBps: 10_000, position: 1 };

  const client = new QueryClient();
  client.setQueryData(["session"], { user: { id: "usr_1", email: "owner@example.com", name: "Owner", role: "owner" } });
  client.setQueryData(["crm", "stages"], stages);
  client.setQueryData(["crm", "deals", {}], [deal]);
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <PipelinePage />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  const classes = (tag: string) => new RegExp(`<${tag}[^>]* class="([^"]*)"`).exec(html)![1].split(" ");

  it("starts a deal from the header and from the quick actions", () => {
    expect(html).toContain("New deal</button>");
    const action = crmClient.quickActions!.find(({ label }) => label === "New deal")!;
    const [path, query] = action.to.split("?");
    expect(crmClient.routes.map((route) => `/app/${route.path}`)).toContain(path);
    expect(query).toBe("new=1");
  });

  it("leaves a swipe that starts on a card to the browser, so it scrolls the board", () => {
    const card = classes("li");
    expect(card).toContain("touch-manipulation");
    expect(card).not.toContain("touch-none");
  });

  it("shares the width between the stages, which fit five to a 1440px window", () => {
    expect([...html.matchAll(/<section aria-label="([^"]*)"/g)].map(([, label]) => label)).toEqual(["Qualified", "Proposal", "Negotiation", "Won", "Lost"]);
    const column = classes("section");
    expect(column).toContain("sm:flex-1");
    const [, rem4] = /^sm:min-w-(\d+)$/.exec(column.find((name) => name.startsWith("sm:min-w-"))!)!;
    // 1440 less the sidebar (240) and the page's padding (2 × 40), with four gaps of 16.
    expect(5 * Number(rem4) * 4 + 4 * 16).toBeLessThanOrEqual(1440 - 240 - 80);
  });
});
