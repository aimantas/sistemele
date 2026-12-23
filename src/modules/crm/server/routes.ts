import { Hono, type Context } from "hono";
import { z } from "zod";
import { getContext } from "@/worker/context";
import type { AppEnv } from "@/worker/env";
import { toErrorBody } from "@/worker/lib/errors";
import { clientAddressKey, enforceRateLimit } from "@/worker/lib/rate-limit";
import { readJson, readQuery } from "@/worker/lib/validate";
import { turnstileKeys, verifyTurnstile } from "@/worker/lib/turnstile";
import { renderContactForm } from "@/worker/site/contact";
import { DEAL_STATUSES, inquirySchema, LEAD_FILTERS } from "../shared/schema";
import * as leads from "./leads";
import * as crm from "./service";
import * as stages from "./stages";

const id = z.string().max(80);

/** Mounted at /api/crm (signed-in users). Thin: every handler calls a service. */
export const crmApi = new Hono<AppEnv>()
  // Leads
  .get("/leads", async (c) => {
    const query = readQuery(c, z.object({ status: z.enum(LEAD_FILTERS).optional(), ownerId: id.optional(), source: z.string().max(40).optional(), q: z.string().max(100).optional(), due: z.enum(["1", "0"]).optional(), limit: z.coerce.number().int().optional(), offset: z.coerce.number().int().optional() }));
    return c.json(await leads.listLeads(getContext(c), { ...query, due: query.due === "1" }));
  })
  .post("/leads", async (c) => c.json(await leads.createLead(getContext(c), await readJson(c)), 201))
  .get("/leads/:id", async (c) => c.json(await leads.getLeadDetail(getContext(c), c.req.param("id"))))
  .patch("/leads/:id", async (c) => c.json(await leads.updateLead(getContext(c), c.req.param("id"), await readJson(c))))
  .post("/leads/:id/convert", async (c) => c.json(await leads.convertLead(getContext(c), c.req.param("id"), await readJson(c))))

  // Contacts
  .get("/contacts", async (c) => {
    const query = readQuery(c, z.object({ q: z.string().max(100).optional(), tag: z.string().max(40).optional(), limit: z.coerce.number().int().optional(), offset: z.coerce.number().int().optional() }));
    return c.json(await crm.listContacts(getContext(c), query));
  })
  .post("/contacts", async (c) => c.json(await crm.createContact(getContext(c), await readJson(c)), 201))
  .get("/contacts/:id", async (c) => c.json(await crm.getContactDetail(getContext(c), c.req.param("id"))))
  .patch("/contacts/:id", async (c) => c.json(await crm.updateContact(getContext(c), c.req.param("id"), await readJson(c))))
  .delete("/contacts/:id", async (c) => {
    await crm.archiveContact(getContext(c), c.req.param("id"));
    return c.json({ ok: true });
  })

  // Pipeline stages (changes need owner or admin)
  .get("/stages", async (c) => c.json({ items: await stages.listStages(getContext(c)) }))
  .post("/stages", async (c) => c.json(await stages.createStage(getContext(c), await readJson(c)), 201))
  .post("/stages/order", async (c) => c.json({ items: await stages.reorderStages(getContext(c), await readJson(c)) }))
  .patch("/stages/:id", async (c) => c.json(await stages.updateStage(getContext(c), c.req.param("id"), await readJson(c))))
  .delete("/stages/:id", async (c) => {
    const query = readQuery(c, z.object({ moveTo: z.string().max(60).optional() }));
    await stages.deleteStage(getContext(c), c.req.param("id"), query);
    return c.json({ ok: true });
  })

  // Deals
  .get("/deals", async (c) => {
    const query = readQuery(c, z.object({ stage: z.string().max(60).optional(), contactId: id.optional(), ownerId: id.optional(), status: z.enum(DEAL_STATUSES).optional() }));
    return c.json({ items: await crm.listDeals(getContext(c), query) });
  })
  .post("/deals", async (c) => c.json(await crm.createDeal(getContext(c), await readJson(c)), 201))
  .get("/deals/:id", async (c) => c.json(await crm.getDeal(getContext(c), c.req.param("id"))))
  .patch("/deals/:id", async (c) => c.json(await crm.updateDeal(getContext(c), c.req.param("id"), await readJson(c))))
  .post("/deals/:id/move", async (c) => c.json(await crm.moveDeal(getContext(c), c.req.param("id"), await readJson(c))))

  // Timeline
  .get("/activities", async (c) => {
    const query = readQuery(c, z.object({ contactId: id.optional(), dealId: id.optional(), leadId: id.optional(), open: z.enum(["1", "0"]).optional() }));
    return c.json({ items: await crm.listActivities(getContext(c), { contactId: query.contactId, dealId: query.dealId, leadId: query.leadId, openTasks: query.open === "1" }) });
  })
  .post("/activities", async (c) => c.json(await crm.addActivity(getContext(c), await readJson(c)), 201))
  .post("/activities/:id/complete", async (c) => {
    await crm.completeTask(getContext(c), c.req.param("id"));
    return c.json({ ok: true });
  });

function isFormPost(c: Context<AppEnv>): boolean {
  const type = c.req.header("content-type") ?? "";
  return type.includes("application/x-www-form-urlencoded") || type.includes("multipart/form-data");
}

/**
 * The posted text fields; a body that cannot be read counts as empty. Browsers
 * send a line break as two characters but count it as one for maxlength.
 */
async function readForm(c: Context<AppEnv>): Promise<Record<string, string>> {
  const form = await c.req.formData().catch(() => new FormData());
  return Object.fromEntries([...form.entries()].flatMap(([name, value]) => (typeof value === "string" ? [[name, value.replace(/\r\n/gu, "\n")]] : [])));
}

/**
 * Mounted at /api/public/crm. The website form posts here as a normal HTML
 * form: an accepted message redirects (303) to the thank-you page, a refused
 * one gets the form back with the visitor's text and what to fix. Agents and
 * custom sites post JSON and get JSON. Each message becomes a lead.
 */
export const crmPublicApi = new Hono<AppEnv>()
  // A refused form is shown at this address; opening it again leads back to the form.
  .get("/inquiries", (c) => c.redirect("/contact"))
  .post("/inquiries", async (c) => {
    const ctx = getContext(c);
    const address = c.req.header("cf-connecting-ip");
    const turnstile = turnstileKeys(c.env);
    const form = isFormPost(c) ? await readForm(c) : null;
    try {
      await enforceRateLimit(ctx.db, `inquiry:${clientAddressKey(address)}`, 5, 3600);
      const raw = form ?? (await readJson(c, z.record(z.string(), z.unknown())));
      const input = inquirySchema.parse({ ...raw, turnstileToken: raw["cf-turnstile-response"] ?? raw.turnstileToken });
      await verifyTurnstile(turnstile, input.turnstileToken, address ?? "");
      await leads.createInquiry(ctx, input);
      // The same answer for a new or an existing lead: the response never says
      // whether an email address is already in the CRM.
      return form ? c.redirect("/contact?sent=1", 303) : c.json({ ok: true }, 201);
    } catch (error) {
      if (!form) throw error;
      const { status, body } = toErrorBody(error);
      if (status >= 500) console.error("[sistemele] unhandled error", error);
      return renderContactForm(c, { turnstile, refused: { status: status === 429 ? 429 : status >= 500 ? 500 : 422, values: form, errors: body.error.issues ?? {} } });
    }
  });
