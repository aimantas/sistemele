import type { Context } from "hono";
import type { z } from "zod";
import { badRequest } from "./errors";

/**
 * Parse a JSON body. A missing or malformed one is a 400. With a schema it is
 * validated too (Zod errors become 422 responses); leave the schema out when
 * the service validates.
 */
export async function readJson<S extends z.ZodType = z.ZodAny>(c: Context, schema?: S): Promise<z.infer<S>> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw badRequest("Send a JSON body.");
  }
  return schema ? schema.parse(body) : (body as z.infer<S>);
}

/** Parse and validate query parameters (all values arrive as strings). */
export function readQuery<S extends z.ZodType>(c: Context, schema: S): z.infer<S> {
  return schema.parse(c.req.query());
}
