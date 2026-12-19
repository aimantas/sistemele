/**
 * Reads numbers the way people and the app write them. Quantities, percentages
 * and prices share these rules, so "1,500" means the same in every field.
 */

/** Whole part, then decimals. The first pattern that fits wins. */
const WRITTEN = [
  /^([1-9]\d{0,2}(?:,\d{3})+)(?:\.(\d*))?$/u, // 1,500 and 1,500.40
  /^([1-9]\d{0,2}(?:\.\d{3})+),(\d*)$/u, // 1.500,40
  /^([1-9]\d{0,2}(?:\.\d{3}){2,})$/u, // 1.500.000
  /^([1-9]\d{0,2}(?: \d{3})+)(?:[.,](\d*))?$/u, // 1 500 and 1 500,40
  /^(?=[.,]?\d)(\d*)(?:[.,](\d*))?$/u, // 1500, 1500.4, 1500,4 and .5
];

/**
 * The digits of a written number without its separators: "1 500,4" gives
 * "1500" and "4". Null when the separators are mixed up ("1.500.40").
 */
export function readDigits(text: string): { whole: string; decimals: string } | null {
  const value = text.trim().replace(/\s/gu, " ");
  for (const pattern of WRITTEN) {
    const match = pattern.exec(value);
    if (match) return { whole: match[1].replace(/\D/gu, ""), decimals: match[2] ?? "" };
  }
  return null;
}

/** Reads "2.5", "2,5", "1,500" or "-3". Null when the text is empty or not a number. */
export function parseNumberInput(text: string): number | null {
  const value = text.trim().replace("−", "-");
  const minus = value.startsWith("-") ? "-" : "";
  const digits = readDigits(value.slice(minus.length));
  return digits ? Number(`${minus}${digits.whole}.${digits.decimals}`) : null;
}

/** 2.5 → "2.5" for a field. Empty for null. */
export function numberToInput(value: number | null): string {
  return value === null ? "" : String(value);
}
