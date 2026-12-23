import { cutSlug, SLUG_MAX } from "@/shared/slug";
import type { SqlValue } from "./db";

/**
 * Numbers a slug that has to be unique: "steel-gate", then "steel-gate-2",
 * "steel-gate-3" … `where` (binds `params`) selects the ones in use, a range
 * instead of a LIKE pattern, which D1 refuses for a long name.
 */
export function slugSeries(slug: string): { where: string; params: SqlValue[]; firstFree: (taken: Iterable<string>) => string } {
  // Leaves room for "-9999" within the length limit.
  const stem = cutSlug(slug, SLUG_MAX - 5);
  return {
    where: "(slug = ? OR (slug >= ? AND slug < ?))",
    params: [slug, `${stem}-`, `${stem}.`], // "." is the character after "-".
    firstFree(taken) {
      const used = new Set(taken);
      if (!used.has(slug)) return slug;
      for (let n = 2; ; n++) if (!used.has(`${stem}-${n}`)) return `${stem}-${n}`;
    },
  };
}
