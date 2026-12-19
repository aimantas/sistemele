import type { ModuleContext } from "@/modules/types.server";
import { appOrigin } from "../env";
import { renderEmail, type EmailContent } from "./layout";
import type { OutgoingEmail } from "./send";

/** What happened. Who hears about it, the footer and the sending are decided here. */
export type StaffNotice = Omit<EmailContent, "footer"> & Pick<OutgoingEmail, "subject" | "template" | "replyTo" | "related">;

/**
 * Tells staff about something a visitor or a customer did: a website request,
 * a quote answer. It goes to the email in Settings → Company or, while that is
 * empty, to every active owner and admin, so nothing is lost before anyone has
 * filled in the settings. Sent after the response; a failure never reaches the
 * customer.
 */
export function notifyStaff(ctx: ModuleContext, notice: StaffNotice): void {
  ctx.waitUntil(deliver(ctx, notice).catch((error: unknown) => console.error(`[email:${notice.template}] not sent:`, error)));
}

async function deliver(ctx: ModuleContext, { subject, template, replyTo, related, ...content }: StaffNotice): Promise<void> {
  const { email } = await ctx.business();
  const recipients = email ? [email] : await ownersAndAdmins(ctx);
  if (!recipients.length) {
    console.warn(`[email:${template}] not sent: Settings → Company has no email, and there is no active owner or admin`);
    return;
  }

  const why = email ? "" : " · Owners and admins get this because Settings → Company has no email.";
  const rendered = renderEmail({ ...content, footer: `${ctx.env.APP_NAME} · ${appOrigin(ctx.env)}${why}` });
  // One email each: Resend refuses a whole email when one of its addresses cannot get it.
  for (const to of recipients) await ctx.sendEmail({ to, subject, template, replyTo, related, ...rendered });
}

async function ownersAndAdmins(ctx: ModuleContext): Promise<string[]> {
  const people = await ctx.db.all<{ email: string }>("SELECT email FROM users WHERE status = 'active' AND role IN ('owner', 'admin') ORDER BY created_at, id");
  return people.map((person) => person.email);
}
