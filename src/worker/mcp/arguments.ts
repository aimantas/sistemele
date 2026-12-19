import { z } from "zod";
import type { ToolDefinition } from "@/modules/types.server";
import { AppError } from "../lib/errors";

type JsonSchema = z.core.JSONSchema.JSONSchema;
type UnknownArgument = { path: string; hint: string };

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Converting every tool takes about 10 ms of CPU time, so each is converted once. */
const schemas = new WeakMap<ToolDefinition, JsonSchema>();

/** The arguments a tool takes, as MCP clients see them. Only listed names are allowed, in nested objects too. */
export function toolInputJsonSchema(tool: ToolDefinition): JsonSchema {
  const known = schemas.get(tool);
  if (known) return known;
  const { $schema: _dialect, ...schema } = z.toJSONSchema(tool.input, {
    io: "input",
    unrepresentable: "any",
    // z.record() and z.looseObject() take any name on purpose and already say so.
    override: ({ jsonSchema }) => {
      if (jsonSchema.properties) jsonSchema.additionalProperties ??= false;
    },
  });
  schemas.set(tool, schema);
  return schema;
}

/**
 * Refuses arguments the tool does not list. Zod would drop them in silence:
 * a misspelled filter would return everything, and a misspelled field would
 * report success and change nothing.
 */
export function refuseUnknownArguments(tool: ToolDefinition, args: Record<string, unknown>): void {
  const schema = toolInputJsonSchema(tool);
  const unknown = findUnknown(schema, args, "", schema);
  if (!unknown.length) return;
  throw new AppError(
    422,
    "validation_failed",
    unknown.map(({ path, hint }) => `Unknown argument "${path}". ${hint}`).join(" "),
    Object.fromEntries(unknown.map(({ path, hint }) => [path, `Unknown argument. ${hint}`])),
  );
}

/** What a value may look like here: the schema itself, or each side of a union (a nullable object is one). */
function shapes(schema: JsonSchema, root: JsonSchema): JsonSchema[] {
  if (schema.$ref) return shapes(schema.$ref === "#" ? root : root.$defs![schema.$ref.slice("#/$defs/".length)], root);
  return (schema.anyOf ?? schema.oneOf)?.flatMap((side) => shapes(side, root)) ?? [schema];
}

/** False for the sides of a discriminated union this value did not pick. A choice that is left out rules nothing out. */
const picked = (side: JsonSchema, value: Record<string, unknown>) =>
  Object.entries(side.properties ?? {}).every(([name, field]) => {
    const choices = isObject(field) ? (field.enum ?? (field.const === undefined ? undefined : [field.const])) : undefined;
    return !choices || value[name] === undefined || choices.some((choice) => choice === value[name]);
  });

/** A union is read one side at a time: the side that knows most of the names is the one that was meant. */
function findUnknown(schema: JsonSchema | boolean | undefined, value: unknown, place: string, root: JsonSchema): UnknownArgument[] {
  if (!isObject(schema) || !(isObject(value) || Array.isArray(value))) return [];
  const sides = shapes(schema, root).filter((side) => side.type === (Array.isArray(value) ? "array" : "object"));
  const meant = sides.length > 1 && !Array.isArray(value) ? sides.filter((side) => picked(side, value)) : sides;
  // No side at all is a wrong type, which is for Zod to explain.
  return meant.map((side) => unknownIn(side, value, place, root)).sort((a, b) => a.length - b.length)[0] ?? [];
}

function unknownIn(shape: JsonSchema, value: Record<string, unknown> | unknown[], place: string, root: JsonSchema): UnknownArgument[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => findUnknown((shape.prefixItems?.[index] ?? shape.items) as JsonSchema, item, `${place}${index}.`, root));
  }
  const listed = (shape.properties ?? {}) as Record<string, JsonSchema>;
  return Object.entries(value).flatMap(([name, inner]) => {
    const field = Object.hasOwn(listed, name) ? listed[name] : shape.additionalProperties;
    return field ? findUnknown(field, inner, `${place}${name}.`, root) : [{ path: `${place}${name}`, hint: hintFor(name, place, listed, root) }];
  });
}

/** Points to the closest name, here or one level down ("phone" belongs in "changes.phone"), or lists what is valid. */
function hintFor(name: string, place: string, listed: Record<string, JsonSchema>, root: JsonSchema): string {
  const names = Object.keys(listed);
  const nested = names.flatMap((parent) => shapes(listed[parent], root).flatMap((shape) => Object.keys(shape.properties ?? {}).map((child) => `${parent}.${child}`)));
  const match = closest(name, [...names, ...nested]);
  if (match) return `Did you mean "${place}${match}"?`;
  return names.length ? `Use one of: ${names.join(", ")}.` : "This tool takes no arguments.";
}

/**
 * The name an agent most likely meant: the same letters (lead_id), a shorter
 * or longer form (q, price, phoneNumber) or a typo. Undefined when nothing is
 * close, because the list of names helps more than a wrong guess.
 */
function closest(name: string, listed: string[]): string | undefined {
  const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const given = letters(name);
  if (!given) return undefined;
  const known = listed.map((path) => ({ path, name: letters(path.slice(path.lastIndexOf(".") + 1)) }));
  const allowed = given.length / 3;
  const match =
    known.find((item) => item.name === given) ??
    known.find((item) => item.name.startsWith(given)) ??
    known.find((item) => given.startsWith(item.name)) ??
    known.find((item) => item.name.endsWith(given) || given.endsWith(item.name)) ??
    known.find((item) => given.length > 2 && item.name.includes(given)) ??
    known
      .filter((item) => Math.abs(item.name.length - given.length) <= allowed)
      .map((item) => ({ path: item.path, edits: edits(given, item.name) }))
      .filter((item) => item.edits <= allowed)
      .sort((a, b) => a.edits - b.edits)[0];
  return match?.path;
}

/** Letters to add, drop, change or swap to turn one name into the other. */
function edits(from: string, to: string): number {
  const table = Array.from({ length: from.length + 1 }, (_, i) => Array.from({ length: to.length + 1 }, (_, j) => Math.max(i, j)));
  for (let i = 1; i <= from.length; i++) {
    for (let j = 1; j <= to.length; j++) {
      table[i][j] = Math.min(table[i - 1][j] + 1, table[i][j - 1] + 1, table[i - 1][j - 1] + (from[i - 1] === to[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && from[i - 1] === to[j - 2] && from[i - 2] === to[j - 1]) table[i][j] = Math.min(table[i][j], table[i - 2][j - 2] + 1);
    }
  }
  return table[from.length][to.length];
}
