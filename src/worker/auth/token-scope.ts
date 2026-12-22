import type { MiddlewareHandler } from "hono";
import { roleAtLeast, type SessionUser } from "@/shared/auth";
import type { ToolDefinition } from "@/modules/types.server";
import type { AppEnv } from "../env";
import { forbidden } from "../lib/errors";

/**
 * The limits of an API token, on top of its role. They are checked where a
 * request comes in: each module's API in app.ts, each tool in mcp/routes.ts,
 * and the core services that cover every module. Module services do not check
 * them, so a reaction in another module, such as stock taken out by an issued
 * invoice, still runs for a token that works in invoices only.
 */

export function allowsModule(user: SessionUser | null, moduleId: string): boolean {
  return !user?.token?.modules || user.token.modules.includes(moduleId);
}

const READ_ONLY = "This API token can only read. Use one that can read and write.";
const notIn = (name: string) => `This API token does not work in ${name}. Create one that does in Settings → API & agents.`;
const NOT_EVERY_MODULE = "This API token works in some modules only, and this covers all of them.";

/** Refuses every write of a read-only token. */
export const enforceTokenAccess: MiddlewareHandler<AppEnv> = async (c, next) => {
  const reads = ["GET", "HEAD", "OPTIONS"].includes(c.req.method);
  if (!reads && c.get("user")?.token?.access === "read") throw forbidden(READ_ONLY);
  await next();
};

/** Mounted in front of one module's API. */
export const enforceTokenModule =
  (module: { id: string; name: string }): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    if (!allowsModule(c.get("user") ?? null, module.id)) throw forbidden(notIn(module.name));
    await next();
  };

/** For what covers the whole installation: the audit log, the email log, event deliveries, the team's addresses, the dashboard. */
export function requireEveryModule(user: SessionUser): void {
  // An event that is retried later knows it came from a token, not from which one: then nothing is allowed.
  if (user.via === "token" && (!user.token || user.token.modules)) throw forbidden(NOT_EVERY_MODULE);
}

/**
 * For what could hand the installation to someone else: people and roles,
 * company and bank details, brand, tokens. A signed-in person passes (their
 * role is checked as always); a token only when an owner allowed it.
 */
export function requireAccountManager(user: SessionUser): void {
  if (user.via === "token" && !user.token?.canManage) throw forbidden("This API token cannot manage people, settings or tokens. An owner can allow it when they create a token.");
}

/** Why this person or token cannot use a tool, or null. `module` is null for core tools. */
export function toolRefusal(user: SessionUser | null, tool: ToolDefinition, module: { id: string; name: string } | null): string | null {
  if (!user || !roleAtLeast(user.role, tool.minRole ?? "member")) return "You do not have access to this action.";
  if (user.token?.access === "read" && !tool.readOnly) return READ_ONLY;
  if (module) return allowsModule(user, module.id) ? null : notIn(module.name);
  // Core tools for admins show or change what belongs to every module.
  return user.token?.modules && tool.minRole ? NOT_EVERY_MODULE : null;
}
