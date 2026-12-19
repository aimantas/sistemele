import { z } from "zod";
import { documentTotals, lineSubtotalCents, type DocumentTotals } from "./money";

/**
 * Line items shared by quotes and invoices (and any future document module).
 * Quantities may be fractional (2.5 h), with at most 4 decimals: that is what
 * `lineSubtotalCents` prices exactly. Money in cents, VAT/discount in bps.
 */
export const lineInputSchema = z.object({
  productId: z.string().nullable().default(null),
  description: z.string().trim().min(1, "Describe the line.").max(500),
  quantity: z
    .number()
    .positive("Quantity must be more than 0.")
    .max(1_000_000, "Quantity cannot exceed 1,000,000.")
    .refine((value) => Number(value.toFixed(4)) === value, "Use at most 4 decimals.")
    .describe("At most 4 decimals, such as 2.5."),
  unit: z.string().trim().min(1, "Enter a unit.").max(20, "Keep the unit to 20 characters.").default("pcs"),
  unitPriceCents: z.number().int().min(0, "Price cannot be negative.").max(1_000_000_000, "Price cannot exceed 10,000,000.00."),
  vatRateBps: z.number().int().min(0, "VAT cannot be negative.").max(10_000, "VAT cannot exceed 100%."),
  discountBps: z.number().int().min(0, "Discount cannot be negative.").max(10_000, "Discount cannot exceed 100%.").default(0),
});
export type LineInput = z.input<typeof lineInputSchema>;
export type Line = z.output<typeof lineInputSchema>;

/**
 * Largest document before discounts and VAT: 100 billion in cents. Keeps every
 * total far inside JavaScript's safe integers (lines alone allow ~2e17).
 */
export const MAX_DOCUMENT_CENTS = 10_000_000_000_000;

export function withinDocumentLimit(lines: ReadonlyArray<{ quantity: number; unitPriceCents: number }>): boolean {
  return lines.reduce((sum, line) => sum + line.quantity * line.unitPriceCents, 0) <= MAX_DOCUMENT_CENTS;
}

export const DOCUMENT_TOO_LARGE = "The total is too large for one document. Split it into several.";

export const linesSchema = z.array(lineInputSchema).min(1, "Add at least one line.").max(200).refine(withinDocumentLimit, DOCUMENT_TOO_LARGE);

export interface StoredLine extends Line {
  id: string;
  position: number;
  subtotalCents: number;
}

/** Server-side: validated lines with computed subtotals, plus document totals. */
export function priceLines(lines: Line[]): { lines: Array<Line & { position: number; subtotalCents: number }>; totals: DocumentTotals } {
  const priced = lines.map((line, index) => ({ ...line, position: index + 1, subtotalCents: lineSubtotalCents(line) }));
  return { lines: priced, totals: documentTotals(lines) };
}

/** What the line editor needs from the catalog module (GET /api/catalog/products?q=). */
export interface ProductSummary {
  id: string;
  sku: string;
  name: string;
  unit: string;
  priceCents: number | null;
  vatRateBps: number;
  kind: "product" | "service";
  trackStock: boolean;
  stockOnHand: number;
}

/** Seller/buyer snapshot printed on documents. */
export interface PartySnapshot {
  name: string;
  companyCode: string;
  vatCode: string;
  address: string;
  email: string;
  phone: string;
}
