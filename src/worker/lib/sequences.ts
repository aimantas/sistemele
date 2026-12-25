import { samePrefix, type BusinessProfile } from "@/shared/business";
import type { Db } from "./db";
import { AppError } from "./errors";

/** Series name per prefix and year, e.g. "INV-2026". Numbers look like INV-2026-0001. */
export function seriesName(prefix: string, year: number): string {
  return `${prefix}-${year}`;
}

/**
 * Next number in a series via one atomic UPSERT … RETURNING. Use for documents
 * where a gap after a failed write is acceptable (quotes).
 *
 * `kind` counts in a row of its own ("Q-2026:quotes"), so it never uses up an
 * invoice number. The row without a kind, where quotes counted before, is only
 * read: a number is always above both.
 */
export async function nextDocumentNumber(db: Db, kind: string, prefix: string, year: number): Promise<string> {
  const name = seriesName(prefix, year);
  const row = await db.first<{ value: number }>(
    `INSERT INTO sequences (name, value) VALUES (?, COALESCE((SELECT value FROM sequences WHERE name = ?), 0) + 1)
     ON CONFLICT(name) DO UPDATE SET value = max(sequences.value + 1, excluded.value)
     RETURNING value`,
    [`${name}:${kind}`, name],
  );
  return `${name}-${String(row?.value ?? 1).padStart(4, "0")}`;
}

/**
 * Gap-free numbering for legal documents (invoices): put both statements in
 * the same `db.batch([...])` as the status change. D1 runs a batch as one
 * transaction, so a number is consumed only when the document is issued.
 */
export function gapFreeNumberStatements(
  db: Db,
  table: "invoices" | "quotes",
  id: string,
  prefix: string,
  year: number,
): D1PreparedStatement[] {
  const name = seriesName(prefix, year);
  return [
    db.prepare(
      `INSERT INTO sequences (name, value) VALUES (?, 1)
       ON CONFLICT(name) DO UPDATE SET value = sequences.value + 1`,
      [name],
    ),
    db.prepare(
      `UPDATE ${table} SET number = ? || '-' || printf('%04d', (SELECT value FROM sequences WHERE name = ?)) WHERE id = ?`,
      [name, name, id],
    ),
  ];
}

/** The prefixes a table has numbers with. Cut from the end, because a prefix can hold dashes and digits too. */
async function usedPrefixes(db: Db, table: "invoices" | "quotes"): Promise<string[]> {
  const rows = await db.all<{ prefix: string }>(
    `SELECT DISTINCT substr(start, 1, length(start) - 6) AS prefix FROM (SELECT rtrim(number, '0123456789') AS start FROM ${table})
     WHERE start GLOB '*-[0-9][0-9][0-9][0-9]-'`,
  );
  return rows.map((row) => row.prefix);
}

/**
 * Refuses a new prefix that the other kind of document already has numbers
 * with. A prefix that stays as it was is not checked, so an installation where
 * both have the same one can still change the other.
 */
export async function assertNewPrefixes(db: Db, before: BusinessProfile, after: BusinessProfile): Promise<void> {
  const issues: Record<string, string> = {};
  for (const [field, own, other, table] of [
    ["invoicePrefix", "invoices", "Quotes", "quotes"],
    ["quotePrefix", "quotes", "Invoices", "invoices"],
  ] as const) {
    if (after[field] === before[field]) continue;
    const used = (await usedPrefixes(db, table)).find((prefix) => samePrefix(prefix, after[field]));
    if (used !== undefined) issues[field] = `${other} already have numbers that start with ${used}. Choose another prefix for ${own}.`;
  }
  if (Object.keys(issues).length) throw new AppError(422, "validation_failed", "Check the highlighted fields.", issues);
}
