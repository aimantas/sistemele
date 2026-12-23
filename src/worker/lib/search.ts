import { TRANSLITERATION } from "@/shared/slug";
import type { SqlValue } from "./db";

/**
 * Search. A table people search has a `search_text` column: one line per
 * field, the title first, folded with foldText. Services write it in the same
 * statement as the record (searchEdit does it for changes) and query it with
 * textSearch, so "savarza" finds "Sąvarža". instr() takes "%" and "_" as they are and text of any length; D1
 * refuses a LIKE pattern over 50 bytes, so never build one from typed text.
 */

/** Lower case without accents, single spaces: "Sąvarža  Ø40" → "savarza o40". */
export function foldText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\P{ASCII}/gu, (letter) => TRANSLITERATION[letter] ?? letter)
    .replace(/\s+/gu, " ")
    .trim();
}

/** Letters that migrations/0011_search_text.sql and seed/99_search_text.sql fold: SQLite alone lowers only A to Z. */
export const SQL_LETTERS = "ĄąČčĘęĖėĮįŠšŲųŪūŽžĀāĒēĢģĪīĶķĻļŅņÄäÖöÕõÜüẞßĆćŁłŃńÓóŚśŹźŻżÅåÆæØøÁáÉéÍíÚúÝýÐðÞþĐđŒœ²³";
const FOLDED_BY_SQL = new RegExp(`[A-Z${SQL_LETTERS}]`, "gu");

/** A word as SQL folds it: rows it filled keep other letters as they were typed until a searched field is saved. */
export function foldLikeSql(word: string): string {
  return word.replace(FOLDED_BY_SQL, (letter) => foldText(letter));
}

/** The value of `search_text`. The title comes first: results that start with the query are listed first. */
export function searchText(title: string, ...otherFields: string[]): string {
  return [title, ...otherFields].map(foldText).join("\n");
}

/** The digits of a phone number. Store them after the number itself, so it is found however either was typed. */
export function phoneDigits(phone: string): string {
  return phone.replace(/\D/gu, "");
}

/**
 * What an edit adds to its UPDATE to keep `search_text` right: nothing, unless
 * it changes one of `fields`. `where` holds only while those fields are as
 * `before` was read. When no row changes, another edit came first: read the
 * record again and repeat, or the text would miss that edit.
 */
export function searchEdit<T extends object, F extends keyof T & string>(before: T, edit: { [K in F]?: T[K] }, fields: readonly F[], columns: Record<string, string>, text: (record: Pick<T, F>) => string) {
  if (fields.every((field) => edit[field] === undefined)) return { set: "", setParams: [], where: "", whereParams: [] };
  return {
    set: ", search_text = ?",
    setParams: [text({ ...before, ...edit })],
    where: fields.map((field) => ` AND ${columns[field]} IS ?`).join(""),
    whereParams: fields.map((field) => before[field] as SqlValue),
  };
}

/** SQL for the title in a `search_text` column, to find a record by another one's name (a quote by its contact). Empty when a LEFT JOIN finds none. */
export function titleIn(column: string): string {
  return `COALESCE(substr(${column}, 1, instr(${column} || char(10), char(10)) - 1), '')`;
}

export interface TextSearch {
  /** Condition for WHERE. Binds `params`; true for every row when nothing was typed, for none when it has no words. */
  where: string;
  params: SqlValue[];
  /** ORDER BY terms: titles that start with the query first, then `order`. Binds `orderParams`. */
  orderBy: (order: string) => string;
  orderParams: SqlValue[];
  /** ORDER BY terms for a list that is cut short: rows with the text as it was typed in one of `columns` first, so looser matches never push them out. Binds `typedParams`. */
  typedFirst: (columns: string[], order: string) => string;
  typedParams: SqlValue[];
}

/**
 * Searches `text`, SQL made of `search_text` columns. Every word must occur, in
 * any order. With `phones`, a phone number also matches by its last digits.
 */
export function textSearch(query: string | undefined, text: string, options: { phones?: boolean } = {}): TextSearch {
  const words = queryWords(query ?? "", options.phones ?? false);
  // Accent marks alone leave no words: that finds nothing, an empty box everything.
  if (!words.length) return { where: query?.trim() ? "FALSE" : "TRUE", params: [], orderBy: (order) => order, orderParams: [], typedFirst: (_columns, order) => order, typedParams: [] };
  return {
    // One JSON parameter for all words: D1 binds at most 100 per query.
    where: `NOT EXISTS (SELECT 1 FROM json_each(?) WHERE instr(${text}, value ->> 0) = 0 AND instr(${text}, value ->> 1) = 0)`,
    params: [JSON.stringify(words)],
    orderBy: (order) => `instr(${text}, ?) <> 1, ${order}`,
    orderParams: [foldText(query ?? "")],
    typedFirst: (columns, order) => `instr(lower(${columns.join(" || char(10) || ")}), ?) = 0, ${order}`,
    // SQLite lowers only A to Z.
    typedParams: [(query ?? "").trim().replace(/[A-Z]+/gu, (letters) => letters.toLowerCase())],
  };
}

/** Four or more digits typed as a phone number: "+370 611 11111", "(8 611) 11-111". */
const PHONE = /(?<!\S)(?:[\s+()./\p{Pd}]*\d){4,}\)?(?!\S)/gu;

/** Each word in the two ways it may be stored. */
function queryWords(query: string, phones: boolean): Array<[string, string]> {
  const numbers = phones ? (query.match(PHONE) ?? []) : [];
  const words = (phones ? query.replace(PHONE, " ") : query).split(/\s+/u);
  return [
    // +370 611 11111, 8 611 11111 and 0037061111111 share their last eight digits.
    ...numbers.map((number): [string, string] => [foldText(number), phoneDigits(number).slice(-8)]),
    ...words.map((word): [string, string] => [foldText(word), foldLikeSql(word)]),
  ].filter(([folded]) => folded);
}
