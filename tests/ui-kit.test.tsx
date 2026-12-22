import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentType, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { QuoteDetail } from "@/modules/quotes/shared/schema";

// Fields sit side by side in grid rows, and a row is as tall as its tallest
// cell: the one with a hint or an error. There is no layout engine here, so
// these tests hold on to the classes that keep such a row in line.

interface Kit {
  Field: ComponentType<{ label: string; className?: string; children: (props: { id: string }) => ReactNode }>;
  Select: ComponentType<{ className?: string }>;
}
// A glob, not an import: the kit needs browser types, which the tests' tsconfig leaves out.
const { Field, Select } = import.meta.glob<Kit>("/src/app/ui/field.tsx", { eager: true })["/src/app/ui/field.tsx"];
const { PageHeader } = import.meta.glob<{ PageHeader: ComponentType<{ title: string }> }>("/src/app/ui/layout.tsx", { eager: true })["/src/app/ui/layout.tsx"];
const { QuoteDocument } = import.meta.glob<{ QuoteDocument: ComponentType<{ quote: QuoteDetail }> }>("/src/modules/quotes/client/QuoteDocument.tsx", { eager: true })["/src/modules/quotes/client/QuoteDocument.tsx"];

const classes = (element: ReactNode, slot: string) => new RegExp(`data-slot="${slot}" class="([^"]*)"`).exec(renderToStaticMarkup(element))?.[1].split(" ") ?? [];

describe("Field", () => {
  const field = (className?: string) =>
    classes(
      <Field label="Company" className={className}>
        {(props) => <input {...props} />}
      </Field>,
      "field",
    );

  it("keeps label and control at the top of a taller cell", () => {
    expect(field()).toContain("content-start");
  });

  it("shrinks with its column, so long content does not widen a phone layout", () => {
    // Both: min-w-0 frees the field in its row, grid-cols-1 frees the control inside the field.
    expect(field()).toEqual(expect.arrayContaining(["min-w-0", "grid-cols-1"]));
  });

  it("lets a caller ask for a minimum width", () => {
    expect(field("min-w-56 flex-1")).toContain("min-w-56");
    expect(field("min-w-56 flex-1")).not.toContain("min-w-0");
  });
});

describe("Select", () => {
  it("is never taller than its control, so the chevron stays centred in a taller cell", () => {
    expect(classes(<Select />, "native-select-wrapper")).toContain("h-fit");
    expect(classes(<Select className="w-32" />, "native-select-wrapper")).toEqual(expect.arrayContaining(["h-fit", "w-32"]));
  });
});

describe("a page on a phone", () => {
  // min-w-0 lets it be narrower than its content, break-words cuts a name or an address that is longer than the line.
  const shrinks = expect.arrayContaining(["min-w-0", "break-words"]) as string[];

  it("is not widened by a long name in its header", () => {
    const html = renderToStaticMarkup(<PageHeader title="Donaudampfschifffahrtsgesellschaft" />);
    expect(/<div class="([^"]*)"><h1/.exec(html)?.[1].split(" ")).toEqual(shrinks);
  });

  it("is not widened by the lines of a quote, which scroll inside the document", () => {
    const party = { name: "Baltic Build" };
    const quote = { number: "Q-2026-0001", issueDate: "2026-01-02", validUntil: "2026-02-01", seller: party, buyer: party, lines: [], vatGroups: [], currency: "EUR", subtotalCents: 0, vatCents: 0, totalCents: 0 };
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <QuoteDocument quote={quote as unknown as QuoteDetail} />
      </QueryClientProvider>,
    );
    expect(/<article[^>]* class="([^"]*)"/.exec(html)?.[1].split(" ")).toEqual(shrinks);
    expect(html).toMatch(/<div class="[^"]*overflow-x-auto[^"]*"><table/);
  });
});
