import { z } from "zod";
import { searchQuerySchema } from "@/shared/search";
import { hasWebsite } from "@/shared/site";
import { defineTool, type ServerModule, type ToolDefinition, VISITOR_TEXT } from "@/modules/types.server";
import { allowsModule } from "../auth/token-scope";
import { auditQuerySchema, listAudit } from "../core/audit";
import { readMetrics, readSetup, searchModules } from "../core/service";
import { emailSetup } from "../email/send";
import { sendTestEmail } from "../email/test-email";
import { listDeliveries, retryDelivery } from "../events/process";
import { listTeam } from "../lib/team";

/** Tools every installation has, whatever modules are enabled. */
export function coreTools(modules: readonly ServerModule[]): ToolDefinition[] {
  return [
    defineTool({
      name: "core_whoami",
      title: "Who am I",
      description:
        "Returns the token's owner, its role, its limits (`user.token`: read or write, modules, expiry, whether it may manage people and settings), the modules it works in and whether email reaches people (email.state: not_connected, test_sender or ready). Call this first to learn what you can do.",
      input: z.object({}),
      readOnly: true,
      async run(_input, ctx) {
        const usable = modules.filter((module) => allowsModule(ctx.user, module.id)).map(({ id, name, description }) => ({ id, name, description }));
        return { user: ctx.user, modules: usable, currency: ctx.currency, locale: ctx.locale, email: emailSetup(ctx.env) };
      },
    }),
    defineTool({
      name: "core_business_profile",
      title: "Business profile",
      description: "Returns the seller details used on quotes and invoices: legal name, codes, address, bank account, default VAT rate and payment terms.",
      input: z.object({}),
      readOnly: true,
      async run(_input, ctx) {
        return ctx.business();
      },
    }),
    defineTool({
      name: "core_list_team",
      title: "List team members",
      description: "Lists active users (id, name, email). Use an id as `ownerId` when assigning leads, deals or tasks.",
      input: z.object({}),
      readOnly: true,
      async run(_input, ctx) {
        ctx.requireRole("member");
        return { items: await listTeam(ctx.db) };
      },
    }),
    defineTool({
      name: "core_search",
      title: "Search everything",
      description:
        `Searches leads, contacts, deals, products, ${hasWebsite ? "quotes, invoices, website pages and posts" : "quotes and invoices"} by title or name, email, phone (any format), SKU or number. Returns { items, failed }: items carry ids you can pass to the module tools; failed names modules that could not be searched, so their records may be missing. ${VISITOR_TEXT}`,
      input: z.object({ query: searchQuerySchema.min(2, "Search for at least two characters.") }),
      readOnly: true,
      async run({ query }, ctx) {
        return searchModules(ctx, modules, query);
      },
    }),
    defineTool({
      name: "core_metrics",
      title: "Business metrics",
      description:
        "Returns the current value of every KPI metric (pipeline value, overdue invoices, low stock …). Optionally pass keys to limit the list. Returns { items, failed }: failed names metrics that could not be computed; do not read them as zero.",
      input: z.object({ keys: z.array(z.string()).optional() }),
      readOnly: true,
      async run({ keys }, ctx) {
        const { items, failed } = await readMetrics(ctx, modules, keys);
        return { items, failed };
      },
    }),
    defineTool({
      name: "core_list_audit_log",
      title: "Read the audit log",
      description:
        'Lists who changed what, newest first: the person, the API token and its name when an agent or a script did it, the channel (dashboard, api, mcp, public, system), the action and the record. Use `by` ("people", "agents", "visitors", "system") to tell them apart, `tokenId` for one token (your own is in core_whoami, user.token.id), `entityType` and `entityId` for the history of one record, `since` for what changed after a time. When hasMore is true, call again with `before` set to the id of the last item. Entries from before channels were recorded have channel null and are in none of the `by` groups. Admins only. ' + VISITOR_TEXT,
      input: auditQuerySchema.extend({ limit: z.number().int().min(1).max(200).default(50) }),
      readOnly: true,
      minRole: "admin",
      async run(input, ctx) {
        return { ...(await listAudit(ctx, input)) };
      },
    }),
    defineTool({
      name: "core_setup_status",
      title: "Setup status",
      description:
        "Returns the setup checklist of this installation as { email, steps, failed }. email says whether email reaches people. steps says by id which first results exist: core.company (a business email), core.email (your own sender), core.agent (an API token that was used) and those of the modules, e.g. catalog.first-product or invoices.details (legal name, address and IBAN). failed names modules whose steps could not be checked. Admins only.",
      input: z.object({}),
      readOnly: true,
      minRole: "admin",
      async run(_input, ctx) {
        return readSetup(ctx, modules);
      },
    }),
    defineTool({
      name: "core_send_test_email",
      title: "Send a test email",
      description:
        "Sends one real email to the address of the token's owner, and to nobody else, and returns what the provider answered: status sent, logged (nothing was sent) or failed, with the reason and what to do. Use it after changing RESEND_API_KEY or EMAIL_FROM. At most 5 in 10 minutes. Admins only.",
      input: z.object({}),
      minRole: "admin",
      // Only the token's owner gets it: nothing to take back.
      destructive: false,
      openWorld: true,
      async run(_input, ctx) {
        return sendTestEmail(ctx);
      },
    }),
    defineTool({
      name: "core_list_event_deliveries",
      title: "List event deliveries",
      description:
        "Lists cross-module reactions (e.g. stock deducted when an invoice is issued, a timeline entry when a quote is sent) that failed or are waiting for a retry. Default status \"attention\" returns failed ones and ones retrying after an error; counts give the totals. Admins only.",
      input: z.object({ status: z.enum(["attention", "pending", "done", "failed"]).default("attention"), limit: z.number().int().min(1).max(200).default(50) }),
      readOnly: true,
      minRole: "admin",
      async run(input, ctx) {
        return listDeliveries(ctx, input);
      },
    }),
    defineTool({
      name: "core_retry_event_delivery",
      title: "Retry an event delivery",
      description:
        "Retries one failed or retrying event delivery now, by id from core_list_event_deliveries. Fix the cause first (read lastError). Admins only.",
      input: z.object({ id: z.string().min(1).max(80) }),
      minRole: "admin",
      destructive: false,
      openWorld: true,
      async run({ id }, ctx) {
        return { delivery: await retryDelivery(ctx, modules, id) };
      },
    }),
  ];
}
