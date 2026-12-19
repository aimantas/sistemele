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

/** Net amount of one line after discount, rounded to whole cents. */
export function lineSubtotalCents(line: PricedLine): number {
  const gross = line.quantity * line.unitPriceCents;
  const discount = (gross * (line.discountBps ?? 0)) / 10_000;
  return Math.round(gross - discount);
}

/** VAT is rounded once per rate group, as most EU invoicing rules expect. */
export function documentTotals(lines: readonly PricedLine[]): DocumentTotals {
  const groups = new Map<number, number>();
  let subtotalCents = 0;
  for (const line of lines) {
    const subtotal = lineSubtotalCents(line);
    subtotalCents += subtotal;
    groups.set(line.vatRateBps, (groups.get(line.vatRateBps) ?? 0) + subtotal);
  }
  const vatGroups = [...groups.entries()]
    .sort(([a], [b]) => b - a)
    .map(([rateBps, baseCents]) => ({ rateBps, baseCents, vatCents: Math.round((baseCents * rateBps) / 10_000) }));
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
