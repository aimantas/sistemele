import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { priceLines, type Line } from "@/shared/lines";

type Draft = Record<keyof Line, string | number | null>;
interface EditorModule {
  LineItemsEditor: ComponentType<{ lines: Draft[]; onChange: () => void; defaultVatRateBps: number; errors?: Record<string, string>; blockedSaves?: number }>;
  emptyLine: (vatRateBps: number) => Draft;
  lineReady: (line: Draft) => boolean;
  errorFor: (errors: Record<string, string>, saved: { keys: number[]; lines: Draft[] }, key: number, line: Draft, field: keyof Line) => string | undefined;
}
// Through a glob: tests are type-checked without the browser types this component needs.
const [{ LineItemsEditor, emptyLine, lineReady, errorFor }] = Object.values(import.meta.glob<EditorModule>("/src/app/components/LineItemsEditor.tsx", { eager: true }));

const welding: Draft = { ...emptyLine(2100), description: "Welding", unitPriceCents: 5000 };

function render(lines: Draft[], props: { errors?: Record<string, string>; blockedSaves?: number } = {}): string {
  const editor = createElement(LineItemsEditor, { lines, onChange: () => {}, defaultVatRateBps: 2100, ...props });
  return renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, editor));
}

/** What a field shows, whether it is marked, and the message it points at. */
function field(html: string, label: string): { value?: string; marked: boolean; message?: string } {
  const input = new RegExp(`<input[^>]*aria-label="${label}"[^>]*>`, "u").exec(html)![0];
  const attribute = (name: string) => new RegExp(`${name}="([^"]*)"`, "u").exec(input)?.[1];
  const described = attribute("aria-describedby");
  const message = described && new RegExp(`<p id="${described}"[^>]*>([^<]*)</p>`, "u").exec(html)?.[1];
  return { value: attribute("value"), marked: attribute("aria-invalid") === "true", message: message || undefined };
}

describe("line editor", () => {
  it("shows the server's message under each field", () => {
    const errors = {
      "lines.0.description": "Describe the line.",
      "lines.0.quantity": "Quantity must be more than 0.",
      "lines.0.unit": "Enter a unit.",
      "lines.0.unitPriceCents": "Price cannot exceed 10,000,000.00.",
      "lines.0.discountBps": "Discount cannot exceed 100%.",
      "lines.0.vatRateBps": "VAT cannot exceed 100%.",
    };
    const html = render([welding], { errors });
    const labels = ["Description", "Quantity", "Unit", "Unit price", "Discount percent", "VAT percent"];
    expect(labels.map((label) => field(html, label).message)).toEqual(Object.values(errors));
    expect(labels.every((label) => field(html, label).marked)).toBe(true);
    expect(labels.some((label) => field(render([welding]), label).marked)).toBe(false);
  });

  it("keeps a server message with the line and the value it is about", () => {
    const refused = { ...welding, quantity: 0 };
    const saved = { keys: [0, 1], lines: [refused, welding] };
    const message = (key: number, line: Draft) => errorFor({ "lines.0.quantity": "Quantity must be more than 0." }, saved, key, line, "quantity");
    expect(message(0, refused)).toBe("Quantity must be more than 0.");
    // Edited since, the line that moves up when the first is removed, and a line added later.
    expect(message(0, { ...refused, quantity: 5 })).toBeUndefined();
    expect(message(1, welding)).toBeUndefined();
    expect(message(2, refused)).toBeUndefined();
  });

  it("asks for a price it cannot read once a save was blocked", () => {
    const lines = [{ ...welding, unitPriceCents: null }];
    expect(lines.every(lineReady)).toBe(false);
    expect(field(render(lines), "Unit price").marked).toBe(false);
    expect(field(render(lines, { blockedSaves: 1 }), "Unit price")).toEqual({ value: "", marked: true, message: "Enter a price like 1,500.40." });
    expect(field(render(lines, { blockedSaves: 1 }), "Quantity").marked).toBe(false);
    expect([welding].every(lineReady)).toBe(true);
  });

  it("marks a percentage over 100 at once", () => {
    expect(field(render([{ ...welding, vatRateBps: 95_000 }]), "VAT percent")).toEqual({ value: "950", marked: true, message: "Enter 0 to 100." });
    expect(field(render([{ ...welding, discountBps: 750, vatRateBps: 950 }]), "Discount percent")).toEqual({ value: "7.5", marked: false, message: undefined });
  });

  it("previews the net amount the server will store", () => {
    const line = { productId: null, description: "Offcut", quantity: 0.5, unit: "pcs", unitPriceCents: 500, vatRateBps: 2100, discountBps: 3300 };
    expect(priceLines([line]).lines[0].subtotalCents).toBe(168);
    expect(render([line])).toContain(">€1.68</td>");
  });

  it("leaves a line without a price out of the totals", () => {
    const html = render([welding, { ...welding, unitPriceCents: null }]);
    expect(html).toContain(">—</td>");
    expect(html).toMatch(/Total<\/dt><dd[^>]*>€60\.50<\/dd>/u);
  });
});
