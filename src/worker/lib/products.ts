import type { Db } from "./db";
import { AppError } from "./errors";

/**
 * Checks the products that document lines (quotes, invoices) point to. Call it
 * before a number is used or anything is written: an unknown id is a 422 on
 * its line here, and a broken foreign key (500) in the batch.
 */
export async function assertProducts(db: Db, lines: ReadonlyArray<{ productId: string | null }>): Promise<void> {
  const ids = [...new Set(lines.map((line) => line.productId).filter((id) => id !== null))];
  if (!ids.length) return;
  // One JSON parameter, because a document can have 200 lines and D1 binds at most 100 parameters.
  const rows = await db.all<{ id: string }>("SELECT id FROM products WHERE id IN (SELECT value FROM json_each(?))", [JSON.stringify(ids)]);
  const known = new Set(rows.map((row) => row.id));
  const unknown = lines.flatMap(({ productId }, index) => (productId === null || known.has(productId) ? [] : [index]));
  if (!unknown.length) return;
  const issues = Object.fromEntries(unknown.map((index) => [`lines.${index}.productId`, "This product does not exist."]));
  throw new AppError(422, "validation_failed", `Line ${unknown[0] + 1}: this product does not exist. Pick it again, or describe the line without a product.`, issues);
}
