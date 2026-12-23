import type { ModuleContext } from "@/modules/types.server";
import { adminEmails } from "../auth/first-run";
import { appOrigin } from "../env";
import { logError } from "../lib/errors";
import { renderEmail, type EmailContent } from "./layout";
import type { EmailStatus, OutgoingEmail } from "./send";

/** What happened. Who hears about it, the footer and the sending are decided here. */
export type StaffNotice = Omit<EmailContent, "footer"> & Pick<OutgoingEmail, "subject" | "template" | "replyTo" | "related">;

/**
 * Tells staff about something a visitor or a customer did: a website request,
 * a quote answer. It goes to the email in Settings → Company. While that is
 * empty, or when the email is refused, every active owner and admin gets it,
 * and before anyone has signed in, the addresses in ADMIN_EMAILS. Sent after
 * the response; a failure never reaches the customer.
 */
export function notifyStaff(ctx: ModuleContext, notice: StaffNotice): void {
  ctx.waitUntil(deliver(ctx, notice).catch((error: unknown) => logError(`[email:${notice.template}] not sent:`, error)));
}

async function deliver(ctx: ModuleContext, { subject, template, replyTo, related, ...content }: StaffNotice): Promise<void> {
  const { email: company } = await ctx.business();
  // One email each: Resend refuses a whole email when one of its addresses cannot get it.
  const send = async (to: string, why = ""): Promise<EmailStatus> => {
    const rendered = renderEmail({ ...content, footer: `${ctx.env.APP_NAME} · ${appOrigin(ctx.env)}${why && ` · ${why}`}` });
    try {
      return (await ctx.sendEmail({ to, subject, template, replyTo, related, ...rendered })).status;
    } catch (error) {
      // The next person still gets theirs.
      logError(`[email:${template}] not sent:`, error);
      return "failed";
    }
  };

  // "logged" is not a failure: no email goes out here at all, and the log has it.
  if (company && (await send(company)) !== "failed") return;
  const { emails, why } = await behindTheCompany(ctx, company);
  if (!emails.length && !company) console.warn(`[email:${template}] not sent: Settings → Company has no email, and there is no active owner or admin`);
  for (const to of emails) await send(to, why);
}

/** Who hears about it when the company email is empty or was refused, and the sentence that tells them why. */
async function behindTheCompany(ctx: ModuleContext, company: string): Promise<{ emails: string[]; why: string }> {
  const people = await ctx.db.all<{ email: string; active: number }>("SELECT email, status = 'active' AND role IN ('owner', 'admin') AS active FROM users ORDER BY created_at, id");
  const staff = people.filter((person) => person.active).map((person) => person.email);
  const refused = company.toLowerCase();
  if (staff.length) {
    return {
      emails: staff.filter((email) => email !== refused),
      why: `Owners and admins get this because ${company ? "the email in Settings → Company could not be reached" : "Settings → Company has no email"}.`,
    };
  }
  const known = new Set(people.map((person) => person.email));
  return { emails: adminEmails(ctx.env).filter((email) => email !== refused && !known.has(email)), why: "You get this because your address is in ADMIN_EMAILS and nobody has signed in yet." };
}
