import { z } from "zod";

/** Longest text a search box, a list or a tool accepts. */
export const SEARCH_MAX = 100;

/** Search text: `q` in list queries, `query` in tools. `textSearch` in `src/worker/lib/search.ts` finds it. */
export const searchQuerySchema = z
  .string()
  .trim()
  .max(SEARCH_MAX, `Shorten the search to ${SEARCH_MAX} characters or fewer.`)
  .describe("Every word must match, in any order; capitals and accents do not matter. Titles that start with this text come first.");
