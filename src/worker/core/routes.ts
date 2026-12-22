import { Hono } from "hono";
import { z } from "zod";
import { config } from "../../../sistemele.config";
import type { DashboardLayout, SearchResponse } from "@/shared/api";
import { ROLES, roleAtLeast, TOKEN_ACCESS, type ApiToken, type TokenAccess } from "@/shared/auth";
import { brandingSchema } from "@/shared/branding";
import { businessProfileSchema } from "@/shared/business";
import type { InviteResult } from "@/shared/email";
import { newId } from "@/shared/ids";
import { describeScope } from "@/shared/token-scope";
import type { ServerModule } from "@/modules/types.server";
import { requireAccountManager, requireEveryModule } from "../auth/token-scope";
import { getContext } from "../context";
import { renderEmail } from "../email/layout";
import { emailSetup, type EmailResult } from "../email/send";
import { sendTestEmail, whyNotSent } from "../email/test-email";
import { listDeliveries, retryDelivery } from "../events/process";
import { appOrigin, isDemo, type AppEnv } from "../env";
import { randomToken, sha256Hex } from "../lib/crypto";
import { AppError, badRequest, conflict, forbidden, notFound } from "../lib/errors";
import { parseJsonColumn } from "../lib/db";
import { getBranding, putSetting } from "../lib/settings";
import { sanitizeSvg } from "../lib/svg";
import { listTeam } from "../lib/team";
import { logoUrl } from "../site/brand";
import { readJson, readQuery } from "../lib/validate";
import { readMetrics, readSetup, searchModules } from "./service";

const userInviteSchema = z.object({
  email: z.email().max(254).transform((value) => value.trim().toLowerCase()),
  name: z.string().trim().max(120).default(""),
  role: z.enum(ROLES).default("member"),
});
const userUpdateSchema = z.object({
  name: z.string().trim().max(120).optional(),
  role: z.enum(ROLES).optional(),
  status: z.enum(["active", "disabled"]).optional(),
});
const tokenCreateSchema = z.object({
  name: z.string().trim().min(1, "Give the token a name.").max(80),
  role: z.enum(ROLES).default("member"),
  access: z.enum(TOKEN_ACCESS).default("write"),
  /** Module ids; null for every module, also ones added later. */
  modules: z.array(z.string().max(80)).min(1, "Choose at least one module.").max(100).nullable().default(null),
  /** Null: it never expires. Left out, it lasts 90 days. */
  expiresInDays: z.number().int().min(1, "Choose at least one day.").max(365, "Choose at most 365 days, or no expiry.").nullable().default(90),
  canManage: z.boolean().default(false),
});
const layoutSchema = z.object({
  version: z.literal(1),
  widgets: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        type: z.string().min(1).max(80),
        size: z.object({ w: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]), h: z.union([z.literal(1), z.literal(2)]) }),
        config: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .max(40),
});

/** Authenticated core API: profile, team, settings, setup checklist, tokens, audit, event deliveries, dashboard, metrics, search. */
export function coreRoutes(modules: readonly ServerModule[]) {
  return new Hono<AppEnv>()
    .get("/app", (c) =>
      c.json({
        appName: c.env.APP_NAME,
        environment: c.env.APP_ENV,
        locale: config.locale,
        currency: config.currency,
        modules: modules.map(({ id, name, description, requires }) => ({ id, name, description, requires: requires ?? [] })),
        email: emailSetup(c.env),
      }),
    )

    .get("/me", (c) => c.json({ user: getContext(c).requireRole("member") }))
    .patch("/me", async (c) => {
      const ctx = getContext(c);
      const user = ctx.requireRole("member");
      requireAccountManager(user);
      const { name } = await readJson(c, z.object({ name: z.string().trim().min(1).max(120) }));
      await ctx.db.run("UPDATE users SET name = ? WHERE id = ?", [name, user.id]);
      await ctx.audit({ action: "user.renamed", entityType: "user", entityId: user.id, summary: `Changed their name to ${name}` });
      return c.json({ user: { ...user, name } });
    })

    // Team
    .get("/team", async (c) => {
      const ctx = getContext(c);
      ctx.requireRole("member");
      return c.json({ items: await listTeam(ctx.db) });
    })
    .get("/users", async (c) => {
      const ctx = getContext(c);
      requireEveryModule(ctx.requireRole("admin"));
      const users = await ctx.db.all("SELECT id, email, name, role, status, created_at AS createdAt, last_login_at AS lastLoginAt FROM users ORDER BY created_at");
      return c.json({ items: users });
    })
    .post("/users", async (c) => {
      const ctx = getContext(c);
      const actor = ctx.requireRole("admin");
      requireAccountManager(actor);
      const input = await readJson(c, userInviteSchema);
      if (input.role === "owner" && actor.role !== "owner") throw forbidden("Only an owner can add another owner.");
      const exists = await ctx.db.value("SELECT id FROM users WHERE email = ?", [input.email]);
      if (exists) throw conflict("A user with this email already exists.");
      const id = newId("usr");
      await ctx.db.run("INSERT INTO users (id, email, name, role) VALUES (?, ?, ?, ?)", [id, input.email, input.name, input.role]);
      const business = await ctx.business();
      const content = renderEmail({
        preheader: `${actor.name || actor.email} added you to ${business.name}.`,
        heading: `You have access to ${c.env.APP_NAME}`,
        paragraphs: [`${actor.name || actor.email} added you to ${business.name}. Sign in with this email address; we will send you a one-time link.`],
        action: { label: "Open sign-in page", url: `${appOrigin(c.env)}/app/login` },
        footer: `${c.env.APP_NAME} · ${appOrigin(c.env)}`,
      });
      await ctx.audit({ action: "user.created", entityType: "user", entityId: id, summary: `Added ${input.email} as ${input.role}` });
      // The person is on the team now, so an email that fails is part of the answer, not an error.
      const email = await ctx
        .sendEmail({ to: input.email, subject: `You have access to ${c.env.APP_NAME}`, template: "core.user_invited", ...content })
        .catch((error: unknown): EmailResult => ({ status: "failed", id: "", error: error instanceof AppError ? `hourly limit: ${error.message}` : String(error) }));
      return c.json({ id, email: { status: email.status, reason: whyNotSent(c.env, email) } } satisfies InviteResult, 201);
    })
    .patch("/users/:id", async (c) => {
      const ctx = getContext(c);
      const actor = ctx.requireRole("admin");
      requireAccountManager(actor);
      const input = await readJson(c, userUpdateSchema);
      const target = await ctx.db.first<{ id: string; role: string; email: string }>("SELECT id, role, email FROM users WHERE id = ?", [c.req.param("id")]);
      if (!target) throw notFound("User");
      if ((target.role === "owner" || input.role === "owner") && actor.role !== "owner") throw forbidden("Only an owner can change owners.");
      if (target.id === actor.id && (input.status === "disabled" || (input.role && input.role !== actor.role))) {
        throw badRequest("You cannot disable or demote yourself. Ask another owner.");
      }
      const removesOwner = target.role === "owner" && ((input.role && input.role !== "owner") || input.status === "disabled");
      if (removesOwner) {
        const owners = await ctx.db.value<number>("SELECT COUNT(*) FROM users WHERE role = 'owner' AND status = 'active'");
        if ((owners ?? 0) <= 1) throw badRequest("Keep at least one active owner.");
      }
      // The last-owner rule is also part of the UPDATE itself, so two owners
      // removing each other at the same moment cannot leave none.
      const keepsAnOwner = removesOwner ? " AND (SELECT COUNT(*) FROM users WHERE role = 'owner' AND status = 'active' AND id <> ?) >= 1" : "";
      const [update] = await ctx.db.batch([
        ctx.db.prepare(`UPDATE users SET name = COALESCE(?, name), role = COALESCE(?, role), status = COALESCE(?, status) WHERE id = ?${keepsAnOwner}`, [input.name ?? null, input.role ?? null, input.status ?? null, target.id, ...(removesOwner ? [target.id] : [])]),
        ...(input.status === "disabled" ? [ctx.db.prepare("DELETE FROM sessions WHERE user_id = ? AND EXISTS (SELECT 1 FROM users WHERE id = ? AND status = 'disabled')", [target.id, target.id])] : []),
      ]);
      if (removesOwner && !update?.meta.changes) throw badRequest("Keep at least one active owner.");
      await ctx.audit({ action: "user.updated", entityType: "user", entityId: target.id, summary: `Updated ${target.email}`, data: input });
      return c.json({ ok: true });
    })

    // Business settings
    .get("/settings/business", async (c) => {
      const ctx = getContext(c);
      ctx.requireRole("member");
      return c.json({ business: await ctx.business() });
    })
    .put("/settings/business", async (c) => {
      const ctx = getContext(c);
      const actor = ctx.requireRole("admin");
      requireAccountManager(actor);
      // The public demo is shared by every visitor and shown on its public site: settings stay as seeded.
      if (isDemo(c.env)) throw forbidden("Settings are read-only in the demo. Run your own copy to change them.");
      const business = await readJson(c, businessProfileSchema);
      await putSetting(ctx.db, "business", business, actor.id);
      await ctx.audit({ action: "settings.updated", entityType: "settings", entityId: "business", summary: "Updated business details" });
      return c.json({ business });
    })

    // Brand: logo (SVG markup, no file upload), colours, surface, corners
    .get("/settings/branding", async (c) => {
      const ctx = getContext(c);
      ctx.requireRole("member");
      const branding = await getBranding(ctx.db);
      return c.json({ branding, logoUrl: await logoUrl(branding.logoSvg) });
    })
    .put("/settings/branding", async (c) => {
      const ctx = getContext(c);
      const actor = ctx.requireRole("admin");
      requireAccountManager(actor);
      // The public demo is shared by every visitor and shown on its public site: settings stay as seeded.
      if (isDemo(c.env)) throw forbidden("Settings are read-only in the demo. Run your own copy to change them.");
      const input = await readJson(c, brandingSchema);
      const branding = { ...input, logoSvg: input.logoSvg?.trim() ? sanitizeSvg(input.logoSvg) : null };
      await putSetting(ctx.db, "branding", branding, actor.id);
      await ctx.audit({ action: "settings.updated", entityType: "settings", entityId: "branding", summary: `Updated brand (${branding.brandColor}, ${branding.surface}, ${branding.corners}${branding.logoSvg ? ", logo" : ""})` });
      return c.json({ branding, logoUrl: await logoUrl(branding.logoSvg) });
    })

    // Email: one real email to the person who asks, with the provider's answer
    .post("/settings/email/test", async (c) => c.json(await sendTestEmail(getContext(c))))

    // Setup checklist: which first steps of this installation are done
    .get("/setup", async (c) => c.json(await readSetup(getContext(c), modules)))

    // API tokens for agents, MCP clients and scripts
    .get("/api-tokens", async (c) => {
      const ctx = getContext(c);
      const user = ctx.requireRole("member");
      const rows = await ctx.db.all<Omit<ApiToken, "modules" | "canManage"> & { modules: string | null; canManage: number }>(
        `SELECT id, name, token_prefix AS prefix, role, access, modules, can_manage AS canManage, expires_at AS expiresAt, created_at AS createdAt, last_used_at AS lastUsedAt
         FROM api_tokens WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at DESC`,
        [user.id],
      );
      // A token sees itself only, unless it may manage tokens: a leaked one must not point to a stronger one.
      const visible = user.via === "token" && !user.token?.canManage ? rows.filter((row) => row.id === user.token?.id) : rows;
      // What each one can do now, which is less than when it was created if its owner's role is.
      const items = visible.map((row): ApiToken => ({
        ...row,
        role: roleAtLeast(user.role, row.role) ? row.role : user.role,
        modules: row.modules === null ? null : parseJsonColumn<string[]>(row.modules, []),
        canManage: row.canManage === 1 && (user.role === "owner" || user.via === "token"),
      }));
      return c.json({ items });
    })
    .post("/api-tokens", async (c) => {
      const ctx = getContext(c);
      const user = ctx.requireRole("member");
      if (user.via === "token") throw forbidden("Create API tokens from the dashboard, not with another token.");
      const input = await readJson(c, tokenCreateSchema);
      if (!roleAtLeast(user.role, input.role)) throw forbidden("A token cannot have more access than you.");
      const unknown = input.modules?.filter((moduleId) => !modules.some((module) => module.id === moduleId)) ?? [];
      if (unknown.length) throw badRequest(`There is no module called ${unknown.join(", ")}.`, { modules: `Use one of: ${modules.map((module) => module.id).join(", ")}.` });
      if (input.canManage) {
        if (user.role !== "owner") throw forbidden("Only an owner can let a token manage people and settings.");
        if (input.role === "member" || input.access === "read") throw badRequest("A token that manages people and settings needs the admin or owner role, and to read and write.");
      }
      const token = `sk_${randomToken(24)}`;
      const id = newId("tok");
      const access: TokenAccess = input.access;
      const scope = { access, modules: input.modules && [...new Set(input.modules)], canManage: input.canManage };
      const expiresAt = input.expiresInDays === null ? null : new Date(Date.now() + input.expiresInDays * 86_400_000).toISOString();
      await ctx.db.run(
        `INSERT INTO api_tokens (id, user_id, name, token_hash, token_prefix, role, access, modules, can_manage, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, user.id, input.name, await sha256Hex(token), token.slice(0, 10), input.role, scope.access, scope.modules && JSON.stringify(scope.modules), scope.canManage ? 1 : 0, expiresAt],
      );
      const limits = [input.role, ...describeScope(scope, modules), expiresAt ? `expires ${expiresAt.slice(0, 10)}` : "never expires"].join(", ");
      await ctx.audit({ action: "api_token.created", entityType: "api_token", entityId: id, summary: `Created API token "${input.name}" (${limits})` });
      // The full token is shown once. Only its hash is stored.
      return c.json({ id, token, expiresAt }, 201);
    })
    .delete("/api-tokens/:id", async (c) => {
      const ctx = getContext(c);
      const user = ctx.requireRole("member");
      requireAccountManager(user);
      const result = await ctx.db.run(
        "UPDATE api_tokens SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND user_id = ? AND revoked_at IS NULL",
        [c.req.param("id"), user.id],
      );
      if (!result.meta.changes) throw notFound("API token");
      await ctx.audit({ action: "api_token.revoked", entityType: "api_token", entityId: c.req.param("id"), summary: "Revoked API token" });
      return c.json({ ok: true });
    })

    // Audit trail
    .get("/audit", async (c) => {
      const ctx = getContext(c);
      requireEveryModule(ctx.requireRole("admin"));
      const query = readQuery(c, z.object({ entityType: z.string().max(40).optional(), entityId: z.string().max(80).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }));
      const where: string[] = [];
      const params: string[] = [];
      if (query.entityType) {
        where.push("entity_type = ?");
        params.push(query.entityType);
      }
      if (query.entityId) {
        where.push("entity_id = ?");
        params.push(query.entityId);
      }
      const items = await ctx.db.all(
        `SELECT id, actor_label AS actor, action, entity_type AS entityType, entity_id AS entityId, summary, created_at AS createdAt
         FROM audit_log ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at DESC LIMIT ${query.limit}`,
        params,
      );
      return c.json({ items });
    })

    // Event deliveries (retries of cross-module reactions)
    .get("/events", async (c) => {
      const query = readQuery(c, z.object({ status: z.enum(["attention", "pending", "done", "failed"]).default("attention"), limit: z.coerce.number().int().min(1).max(200).default(50) }));
      return c.json(await listDeliveries(getContext(c), query));
    })
    .post("/events/:id/retry", async (c) => c.json({ delivery: await retryDelivery(getContext(c), modules, c.req.param("id")) }))

    // Dashboard layout per user
    .get("/dashboard/layout", async (c) => {
      const ctx = getContext(c);
      const user = ctx.requireRole("member");
      const row = await ctx.db.first<{ layout: string }>("SELECT layout FROM dashboard_layouts WHERE user_id = ?", [user.id]);
      return c.json({ layout: row ? parseJsonColumn<DashboardLayout | null>(row.layout, null) : null });
    })
    .put("/dashboard/layout", async (c) => {
      const ctx = getContext(c);
      const user = ctx.requireRole("member");
      requireEveryModule(user);
      const layout = await readJson(c, layoutSchema);
      await ctx.db.run(
        `INSERT INTO dashboard_layouts (user_id, layout) VALUES (?, ?)
         ON CONFLICT(user_id) DO UPDATE SET layout = excluded.layout, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
        [user.id, JSON.stringify(layout)],
      );
      return c.json({ layout });
    })
    .delete("/dashboard/layout", async (c) => {
      const ctx = getContext(c);
      const user = ctx.requireRole("member");
      requireEveryModule(user);
      await ctx.db.run("DELETE FROM dashboard_layouts WHERE user_id = ?", [user.id]);
      return c.json({ ok: true });
    })

    // KPI metrics contributed by modules
    .get("/metrics", async (c) => {
      const keys = (c.req.query("keys") ?? "").split(",").filter(Boolean);
      return c.json(await readMetrics(getContext(c), modules, keys));
    })

    // Global search across modules
    .get("/search", async (c) => {
      const ctx = getContext(c);
      ctx.requireRole("member");
      const term = (c.req.query("q") ?? "").trim().slice(0, 100);
      if (term.length < 2) return c.json({ items: [], failed: [] } satisfies SearchResponse);
      return c.json(await searchModules(ctx, modules, term));
    })

    // Email log (delivery troubleshooting)
    .get("/email-log", async (c) => {
      const ctx = getContext(c);
      requireEveryModule(ctx.requireRole("admin"));
      const items = await ctx.db.all(
        `SELECT id, to_address AS "to", subject, template, status, error, related_type AS relatedType, related_id AS relatedId, created_at AS createdAt
         FROM email_log ORDER BY created_at DESC LIMIT 100`,
      );
      return c.json({ items });
    });
}
