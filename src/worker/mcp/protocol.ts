import { z } from "zod";

/** Protocol revisions this server speaks, newest first. */
export const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];

/** JSON-RPC: the message itself is wrong, so nothing ran. */
export const INVALID_REQUEST = -32600;

const messageSchema = z
  .object(
    {
      jsonrpc: z.literal("2.0", 'Set "jsonrpc" to "2.0".'),
      id: z.union([z.string(), z.number()], 'Give "id" a string or a number.').optional(),
      method: z.string('Name the "method" to run, such as "tools/list".'),
      params: z.record(z.string(), z.unknown(), 'Pass "params" as an object.').nullish(),
    },
    'A message is a JSON object, such as {"jsonrpc":"2.0","id":1,"method":"tools/list"}.',
  )
  // MCP names every notification "notifications/…". Any other method without an id would run nothing, and nobody would hear about it.
  .refine((message) => message.id !== undefined || message.method.startsWith("notifications/"), 'Add an "id". Without one the message is a notification, and nothing runs.');

type JsonRpcMessage = z.infer<typeof messageSchema>;
type MessageId = string | number | null;

interface JsonRpcFailure {
  jsonrpc: "2.0";
  id: MessageId;
  error: { code: number; message: string };
}

export type JsonRpcResponse = { jsonrpc: "2.0"; id: MessageId; result: unknown } | JsonRpcFailure;

export const failure = (id: MessageId, code: number, message: string): JsonRpcFailure => ({ jsonrpc: "2.0", id, error: { code, message } });

/** Reads one JSON-RPC message, or returns the answer that says what is wrong with it. */
export function parseMessage(value: unknown): JsonRpcMessage | JsonRpcFailure {
  const { success, data, error } = messageSchema.safeParse(value);
  if (success) return data;
  const id = (value as { id?: unknown } | null)?.id;
  return failure(typeof id === "string" || typeof id === "number" ? id : null, INVALID_REQUEST, error.issues.map((issue) => issue.message).join(" "));
}
