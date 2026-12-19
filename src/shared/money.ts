import { readDigits } from "./numbers";

/**
 * Money rules shared by the browser and the Worker.
 * Amounts are integer cents. VAT and discounts are integer basis points
 * (2100 = 21%). The server recalculates every total; client totals are
 * previews only.
 */

export interface PricedLine {
  quantity: number;
  unitPriceCents: number;
  vatRateBps: number;
  discountBps?: number;
}

export interface VatGroup {
  rateBps: number;
  baseCents: number;
  vatCents: number;
}

export interface DocumentTotals {
  subtotalCents: number;
  vatCents: number;
  totalCents: number;
  vatGroups: VatGroup[];
}

/**
 * Multiplies whole numbers, divides once and rounds once: half a cent goes up
 * (a minus amount mirrors a plus amount). BigInt, because the largest line is
 * 1e23 before the division, far above Number.MAX_SAFE_INTEGER.
 */
function exactCents(factors: readonly number[], divisor: bigint): number {
  // The editor previews what is being typed, and BigInt(Infinity) would throw.
  if (!factors.every(Number.isFinite)) return NaN;
  const product = factors.reduce((total, factor) => total * BigInt(factor), 1n);
  const half = divisor / 2n;
  return Number((product < 0n ? product - half : product + half) / divisor);
}

/**
 * Net amount of one line after discount, rounded to whole cents. Quantities
 * have at most 4 decimals (`lineInputSchema`), so ten-thousandths are whole.
 */
export function lineSubtotalCents(line: PricedLine): number {
  return exactCents([Math.round(line.quantity * 10_000), line.unitPriceCents, 10_000 - (line.discountBps ?? 0)], 100_000_000n);
}

/**
 * VAT for lines that are already priced, such as those of a stored document.
 * Rounded once per rate group, as most EU invoicing rules expect.
 */
export function vatByRate(lines: ReadonlyArray<{ vatRateBps: number; subtotalCents: number }>): VatGroup[] {
  const groups = new Map<number, number>();
  for (const line of lines) groups.set(line.vatRateBps, (groups.get(line.vatRateBps) ?? 0) + line.subtotalCents);
  return [...groups.entries()]
    .sort(([a], [b]) => b - a)
    .map(([rateBps, baseCents]) => ({ rateBps, baseCents, vatCents: exactCents([baseCents, rateBps], 10_000n) }));
}

/** Prices lines. Not for showing a saved document: that has its own stored amounts. */
export function documentTotals(lines: readonly PricedLine[]): DocumentTotals {
  const priced = lines.map((line) => ({ vatRateBps: line.vatRateBps, subtotalCents: lineSubtotalCents(line) }));
  const subtotalCents = priced.reduce((sum, line) => sum + line.subtotalCents, 0);
  const vatGroups = vatByRate(priced);
  const vatCents = vatGroups.reduce((sum, group) => sum + group.vatCents, 0);
  return { subtotalCents, vatCents, totalCents: subtotalCents + vatCents, vatGroups };
}

export function formatMoney(cents: number, currency: string, locale: string): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(cents / 100);
}

export function formatPercentBps(bps: number, locale: string): string {
  return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 2 }).format(bps / 10_000);
}

/**
 * Reads an amount into cents the way people and the app write it: 1500,
 * 1500.4, 1,500.40, 1.500,40 or 1 500,40, with or without a currency sign. A
 * lone comma before exactly three digits groups thousands (1,500 is 1500.00).
 * Null, never 0, for anything else, such as more than two decimals.
 */
export function parseMoneyInput(value: string): number | null {
  const digits = readDigits(value.trim().replace(/^\p{Sc}|\p{Sc}$/u, ""));
  if (!digits || digits.decimals.length > 2) return null;
  const cents = Number(digits.whole + digits.decimals.padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : null;
}

export function centsToInput(cents: number | null | undefined): string {
  return cents == null ? "" : (cents / 100).toFixed(2);
}

/** 7.5 typed in a percent field → 750 basis points. Null stays null. */
export function percentToBps(percent: number | null): number | null {
  return percent === null ? null : Math.round(percent * 100);
}

/** 750 basis points → 7.5 for a percent field. Null stays null. */
export function bpsToPercent(bps: number | null): number | null {
  return bps === null ? null : bps / 100;
}
