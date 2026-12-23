import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { MOVEMENT_REASON_LABELS, MOVEMENT_REASONS, type Movement, type Product, type ProductInput } from "@/modules/catalog/shared/schema";
import { formatDateTime } from "@/shared/dates";
import { config } from "../sistemele.config";

type StockAction = "receive" | "adjust" | "count";
type ProductForm = Record<string, string | boolean>;
type FieldsProps = { form: ProductForm; set: () => void; errors: () => undefined };

interface ClientFiles {
  MovementsPage: { default: ComponentType };
  StockDialog: {
    quantityProblem: (action: StockAction, value: number | null) => string | undefined;
    StockAfter: ComponentType<{ product: Pick<Product, "stockOnHand" | "unit">; action: StockAction; value: number }>;
  };
  ProductForm: {
    emptyProductForm: ProductForm;
    productToForm: (product: Product) => ProductForm;
    formToInput: (form: ProductForm) => { input: ProductInput | null; errors: Record<string, string> | null };
    ProductBasicFields: ComponentType<FieldsProps>;
    ProductMoreFields: ComponentType<FieldsProps>;
  };
  parts: { parseDecimal: (text: string) => number | null };
}

// A glob, not imports: the screens need browser types, which the tests' tsconfig leaves out.
const files = import.meta.glob("/src/modules/catalog/client/{MovementsPage,StockDialog,ProductForm,parts}.tsx", { eager: true });
const file = <Name extends keyof ClientFiles>(name: Name) => files[`/src/modules/catalog/client/${name}.tsx`] as ClientFiles[Name];

const { default: MovementsPage } = file("MovementsPage");
const { quantityProblem, StockAfter } = file("StockDialog");
const { emptyProductForm, productToForm, formToInput, ProductBasicFields, ProductMoreFields } = file("ProductForm");
const { parseDecimal } = file("parts");

/** What a reader sees: no tags, and a line for each cell, paragraph and button. */
const text = (html: string) =>
  html
    .replace(/<\/?(?:h1|p|th|td|button)\b[^>]*>/gu, "\n")
    .replace(/<[^>]+>/gu, "")
    .replace(/\n+/gu, "\n")
    .trim();

const product: Product = {
  id: "prd_bracket",
  sku: "BRK-40",
  slug: "wall-bracket",
  name: "Wall bracket",
  description: "",
  kind: "product",
  unit: "pcs",
  priceCents: 450,
  costCents: null,
  vatRateBps: 2100,
  trackStock: true,
  stockOnHand: 20,
  reorderPoint: 0,
  isPublic: false,
  imageUrl: "",
  status: "active",
  createdAt: "2026-11-01T08:00:00.000Z",
  updatedAt: "2026-11-01T08:00:00.000Z",
};
const movement: Movement = {
  id: "mv_1",
  productId: product.id,
  productName: product.name,
  productSku: product.sku,
  unit: product.unit,
  quantity: 20,
  reason: "receipt",
  referenceType: null,
  referenceId: null,
  note: "",
  createdByName: null,
  createdAt: "2026-12-16T14:48:00.000Z",
};

describe("the stock ledger", () => {
  /** The page with these movements. A filter is a product, or the id of one that does not exist. */
  async function ledger(movements: Movement[], filter?: Product | string): Promise<string> {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false } } });
    const productId = typeof filter === "object" ? filter.id : filter;
    client.setQueryData(["catalog", "movements", { productId, limit: 200 }], movements);
    if (productId) {
      await client.prefetchQuery({
        queryKey: ["catalog", "product", productId],
        queryFn: () => (typeof filter === "object" ? { product: filter, movements } : Promise.reject(new Error("Product was not found."))),
      });
    }
    return renderToStaticMarkup(
      <MemoryRouter initialEntries={[`/app/catalog/movements${productId ? `?productId=${productId}` : ""}`]}>
        <QueryClientProvider client={client}>
          <MovementsPage />
        </QueryClientProvider>
      </MemoryRouter>,
    );
  }

  it.each(MOVEMENT_REASONS)("prints the label for %s, in the Reason column and in the phone row", async (reason) => {
    const rows = text((await ledger([{ ...movement, reason }])).split("<tbody>")[1]);
    expect(rows.split("\n").filter((line) => line === MOVEMENT_REASON_LABELS[reason])).toHaveLength(2);
    expect(rows).not.toContain(reason);
  });

  it("keeps the date next to the SKU in the phone row", async () => {
    expect(text(await ledger([movement]))).toContain(`\nWall bracket\n${formatDateTime(movement.createdAt, config.locale)} · BRK-40\n`);
  });

  it("never cuts a name or a SKU, whose last letters tell a left gate from a right one", async () => {
    const rows = (await ledger([{ ...movement, productSku: "GATE-1000-ZN-RAL7016-R" }])).split("<tbody>")[1];
    expect(rows).toContain("GATE-1000-ZN-RAL7016-R");
    expect(rows).not.toMatch(/truncate|line-clamp/u);
  });

  it("names the product it is filtered to and offers every movement", async () => {
    const page = text(await ledger([movement], product));
    expect(page).toContain("Product: Wall bracket\nShow all movements\n");
    expect(page).not.toContain(product.id);
  });

  it("names the product when it has no movements and says what to do", async () => {
    const page = text(await ledger([], product));
    expect(page).toContain("Product: Wall bracket\nShow all movements\n");
    expect(page).toContain("No stock movements for Wall bracket\nReceive stock on its page.");
    expect(page).not.toContain(product.id);
  });

  it("says when stock is not tracked, and does not tell people to receive it", async () => {
    const page = text(await ledger([], { ...product, trackStock: false }));
    expect(page).toContain("Stock is not tracked for this product. Turn on “Track stock” on its page to count it.");
    expect(page).not.toContain("Receive stock");
  });

  it("does not suggest stock for a service", async () => {
    const page = text(await ledger([], { ...product, name: "Welding work", kind: "service", trackStock: false }));
    expect(page).toContain("No stock movements for Welding work\nStock is not tracked for this service.\n");
    expect(page).not.toContain("Track stock");
  });

  it("does not print the id of a product that does not exist", async () => {
    const page = text(await ledger([], "prd_gone"));
    expect(page).toContain("Product: unknown\nShow all movements\n");
    expect(page).toContain("No stock movements for this product\nProduct was not found.");
    expect(page).not.toContain("prd_gone");
  });

  it("without a filter, says how movements start", async () => {
    const page = text(await ledger([]));
    expect(page).toContain("No stock movements yet\n");
    expect(page).not.toContain("Show all movements");
  });
});

describe("the stock dialog", () => {
  /** The preview for a product with 1 pcs on hand. */
  const preview = (action: StockAction, value: number) => text(renderToStaticMarkup(<StockAfter product={{ stockOnHand: 1, unit: "pcs" }} action={action} value={value} />));

  it("saves an adjustment below zero, but no negative delivery or count", () => {
    expect(quantityProblem("adjust", -9)).toBeUndefined();
    expect(quantityProblem("receive", -9)).toBe("Enter a quantity above 0.");
    expect(quantityProblem("count", -9)).toBe("A count cannot be below 0.");
  });

  it("warns below zero in words, with a minus sign", () => {
    expect(preview("adjust", -9)).toBe("Stock after: −8 pcs\nThis is below zero. You can still save it and correct the stock later.");
  });

  it("does not warn at zero or above", () => {
    expect(preview("adjust", -1)).toBe("Stock after: 0 pcs");
    expect(preview("receive", 2)).toBe("Stock after: 3 pcs");
  });

  it("shows how far a count is off", () => {
    expect(preview("count", 0)).toBe("Stock after: 0 pcs · difference −1");
    expect(preview("count", 4)).toBe("Stock after: 4 pcs · difference +3");
    expect(preview("count", 1)).toBe("Stock after: 1 pcs · difference 0");
  });

  it("reads a number copied from the page, minus sign included", () => {
    expect(parseDecimal("−8")).toBe(-8);
  });
});

describe("price and cost in the product form", () => {
  const read = (price: string, cost = "") => formToInput({ ...emptyProductForm, name: "Shelf bracket", sku: "SHELF-1", price, cost });

  it("reads amounts into cents, and an empty field as no amount", () => {
    expect(read("12.50", "7,2").input).toMatchObject({ priceCents: 1250, costCents: 720 });
    expect(read("", " ").input).toMatchObject({ priceCents: null, costCents: null });
  });

  it.each(["12.345", "-5", "abc"])("puts a message on the field for %s instead of saving no amount", (typed) => {
    expect(read(typed)).toEqual({ input: null, errors: { priceCents: "Enter a price like 12.50, or leave it empty." } });
    expect(read("12.50", typed)).toEqual({ input: null, errors: { costCents: "Enter a cost like 12.50, or leave it empty." } });
  });

  /** The field as it looks once it is left: nothing is being typed in it. */
  const field = (Fields: ComponentType<FieldsProps>, label: string, typed: ProductForm) => {
    const html = renderToStaticMarkup(<Fields form={{ ...emptyProductForm, ...typed }} set={() => {}} errors={() => undefined} />);
    const id = new RegExp(`for="([^"]*)"[^>]*>${label}`, "u").exec(html)![1];
    const input = html.split("<input").find((tag) => tag.includes(`id="${id}"`))!;
    return { value: /value="([^"]*)"/u.exec(input)?.[1], marked: /^[^>]*aria-invalid="true"/u.test(input), message: new RegExp(`id="${id}-error"[^>]*>([^<]*)`, "u").exec(html)?.[1] };
  };
  const left = (typed: string) => [field(ProductBasicFields, "Price per unit", { price: typed }), field(ProductMoreFields, "Cost per unit", { cost: typed })];

  it("shows how an amount was understood once the field is left", () => {
    // 12,345 is twelve thousand here, which someone who meant 12.345 has to see before saving.
    for (const amount of left("12,345")) expect(amount).toEqual({ value: "12345.00", marked: false });
    for (const amount of left("")) expect(amount).toEqual({ value: "", marked: false });
  });

  it("keeps an amount it cannot read and marks it before any save", () => {
    for (const amount of left("12.345")) expect(amount).toMatchObject({ value: "12.345", marked: true, message: expect.stringMatching(/^Enter a (price|cost) like 12\.50, or leave it empty\.$/u) });
  });

  it("shows saved amounts and gives them back unchanged", () => {
    const form = productToForm({ ...product, priceCents: 1205, costCents: 0 });
    expect(form).toMatchObject({ price: "12.05", cost: "0.00" });
    expect(formToInput(form).input).toMatchObject({ priceCents: 1205, costCents: 0 });
    expect(formToInput(productToForm({ ...product, priceCents: null })).input).toMatchObject({ priceCents: null, costCents: null });
  });
});
