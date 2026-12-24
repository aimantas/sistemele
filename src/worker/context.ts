import type { Context } from "hono";
import { config } from "../../sistemele.config";
import type { Channel } from "@/shared/audit";
import { roleAtLeast, type Role, type SessionUser } from "@/shared/auth";
import { newId } from "@/shared/ids";
import { configuredMode, type SiteMode } from "@/shared/site";
import type { EventName, SistemeleEvents } from "@/modules/events";
import type { ModuleContext, ServerModule } from "@/modules/types.server";
import { EMAIL_CAP_REASON, recordUnsent, sendEmail } from "./email/send";
import { recordDeliveries, runDelivery } from "./events/deliveries";
import type { AppEnv, Env } from "./env";
import { Db } from "./lib/db";
import { forbidden, logError, tooManyRequests, unauthorized } from "./lib/errors";
import { consumeRateLimit, rateLimitReached } from "./lib/rate-limit";
import { getBusinessProfile } from "./lib/settings";

export interface ContextInput {
  env: Env;
  user: SessionUser | null;
  /** The way in, recorded with every audit entry. Null when it is not known. */
  channel?: Channel | null;
  /** Who the audit log names when that is not `user`: a person who may no longer act, but whose action this still is. */
  author?: { id: string; label: string; token: { id: string; name: string } | null };
  modules: readonly ServerModule[];
  /** Default: `site.mode` in sistemele.config.ts. */
  siteMode?: SiteMode;
  waitUntil?: (promise: Promise<unknown>) => void;
}

/** Without a request to go by, the person says how they came in; with nobody there it is the system. */
function defaultChannel(user: SessionUser | null): Channel {
  if (!user) return "system";
  return user.via === "token" ? "api" : "dashboard";
}

export function createModuleContext(input: ContextInput): ModuleContext {
  const channel = input.channel === undefined ? defaultChannel(input.user) : input.channel;
  const { user } = input;
  const author = input.author ?? (user ? { id: user.id, label: user.name || user.email, token: user.token ?? null } : { id: null, label: channel === "system" ? "System" : "Public", token: null });
  const db = new Db(input.env.DB);
  let businessCache: ReturnType<ModuleContext["business"]> | null = null;
  // A cap per person (and one for email no one signed in triggered, such as
  // website-form notifications) keeps a leaked token or a scripted form from
  // turning the business's domain into a spam relay.
  const emailCap: [key: string, limit: number, windowSeconds: number] = input.user ? [`email:user:${input.user.id}`, 100, 3600] : ["email:system", 300, 3600];

  const ctx: ModuleContext = {
    env: input.env,
    db,
    user: input.user,
    locale: config.locale,
    currency: config.currency,
    timezone: config.timezone,
    siteMode: input.siteMode ?? configuredMode,

    requireRole(minimum: Role): SessionUser {
      if (!input.user) throw unauthorized();
      if (!roleAtLeast(input.user.role, minimum)) throw forbidden();
      return input.user;
    },

    async audit(entry) {
      await ctx.auditStatement(entry).run();
    },

    auditStatement(entry, onlyIf) {
      return db.prepare(
        `INSERT INTO audit_log (id, actor_id, actor_label, channel, token_id, token_name, action, entity_type, entity_id, summary, data)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?${onlyIf ? ` WHERE ${onlyIf.sql}` : ""}`,
        [
          newId("aud"),
          author.id,
          author.label,
          channel,
          author.token?.id ?? null,
          author.token?.name ?? null,
          entry.action,
          entry.entityType,
          entry.entityId ?? null,
          entry.summary.slice(0, 500),
          entry.data === undefined ? null : JSON.stringify(entry.data),
          ...(onlyIf?.params ?? []),
        ],
      );
    },

    async emit<E extends EventName>(event: E, payload: SistemeleEvents[E]): Promise<void> {
      // Recorded first, so a handler that fails (or a Worker that dies) is
      // retried by the Cron Trigger instead of lost. See ./events/deliveries.ts.
      // If the record cannot be written, the handlers still run once, as before the outbox.
      const deliveries = await recordDeliveries(db, { event, payload, modules: input.modules, actor: input.user, author, channel }).catch((error: unknown) => {
        logError(`[events] could not record ${event}; delivering without retries`, error);
        return input.modules.filter((module) => module.events?.[event]).map((module) => ({ id: "", module, deferred: false }));
      });
      for (const delivery of deliveries) {
        if (delivery.deferred) continue;
        await runDelivery(ctx, { id: delivery.id, event, module: delivery.module, payload, attempts: 0 });
      }
    },

    business() {
      businessCache ??= getBusinessProfile(db);
      return businessCache;
    },

    emailCapReached() {
      return rateLimitReached(db, ...emailCap);
    },

    async sendEmail(email) {
      // Sign-in links have their own per-address limits.
      if (!email.template.startsWith("auth.") && !(await consumeRateLimit(db, ...emailCap))) {
        if (input.user) throw tooManyRequests(`${EMAIL_CAP_REASON} Try again later.`);
        return recordUnsent(db, email, "The hourly limit for automatic emails was reached.");
      }
      return sendEmail(input.env, db, email);
    },

    waitUntil(promise) {
      if (input.waitUntil) input.waitUntil(promise);
      else void promise.catch((error) => logError("[waitUntil]", error));
    },
  };
  return ctx;
}

/** The request's ModuleContext. Available in every route after the core middleware. */
export function getContext(c: Context<AppEnv>): ModuleContext {
  const ctx = c.get("moduleContext");
  if (!ctx) throw new Error("Module context middleware is not installed");
  return ctx;
}
