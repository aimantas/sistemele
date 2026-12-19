import type { ComponentType, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

// Fields sit side by side in grid rows, and a row is as tall as its tallest
// cell: the one with a hint or an error. There is no layout engine here, so
// these tests hold on to the classes that keep such a row in line.

interface Kit {
  Field: ComponentType<{ label: string; className?: string; children: (props: { id: string }) => ReactNode }>;
  Select: ComponentType<{ className?: string }>;
}
// A glob, not an import: the kit needs browser types, which the tests' tsconfig leaves out.
const { Field, Select } = import.meta.glob<Kit>("/src/app/ui/field.tsx", { eager: true })["/src/app/ui/field.tsx"];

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
