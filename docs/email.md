# Email (Resend)

All email goes through `ctx.sendEmail()` (`src/worker/email/send.ts`), which
calls the [Resend API](https://resend.com/docs/api-reference/emails/send-email)
with `fetch` — no SDK. Every attempt is written to `email_log`
(Settings → Email shows it).

| Situation | Result |
| --- | --- |
| `RESEND_API_KEY` missing | Not sent, status `logged`. In development the email is printed to the terminal and local sign-in links also appear on the sign-in screen; a deployed Worker logs only that it was not sent (bodies hold sign-in and document links). |
| Resend accepts | Status `sent`, provider id stored. |
| Resend rejects / network error | Status `failed` with the error. The calling action still succeeds unless the caller decides otherwise. |
| More than 100 emails in an hour by one person (300 for automatic ones) | Not sent and not in `email_log`. `ctx.sendEmail()` throws a 429 for a signed-in person and returns `failed` for automatic email. Sign-in links do not count. |

The result is `{ status, id, reason? }`. `reason` is a sentence for the person
who sent the email ("Email delivery is not set up.").

## Setup

1. Create a Resend account, add your domain, add the DNS records it shows (SPF, DKIM; DMARC recommended).
2. Create an API key with "Sending access" only.
3. `npx wrangler secret put RESEND_API_KEY`
4. Set `EMAIL_FROM` in `wrangler.jsonc`, e.g. `"Northwind <office@northwind.example>"` (must be on the verified domain).
5. Deploy and request a sign-in link to test.

Locally, put the key in `.dev.vars` only if you really want to send. Resend's
`onboarding@resend.dev` sender only delivers to your own account address.

## Emails the system sends

| Template id | When | To |
| --- | --- | --- |
| `auth.sign_in_link` | Sign-in requested | The user |
| `core.user_invited` | A person is added to the team | The new user |
| `crm.inquiry_received` | Website message (new lead or a repeat message on an open lead) | Business email (Settings) |
| `quotes.sent` | Quote sent | Customer contact |
| `quotes.responded` | Customer accepted/declined | Business email |
| `invoices.sent` | Invoice sent | Customer contact |

## Writing a new email

```ts
import { renderEmail } from "@/worker/email/layout";

const content = renderEmail({
  preheader: "Your booking is confirmed for 3 March at 10:00.",
  heading: "Booking confirmed",
  paragraphs: ["We look forward to seeing you.", "Reply to this email to change the time."],
  facts: [["Service", "Annual check"], ["When", "3 March, 10:00"]],
  action: { label: "View booking", url: `${appOrigin(ctx.env)}/b/${token}` },
  footer: `${business.name} · ${business.address}`,
});
ctx.waitUntil(ctx.sendEmail({ to, subject: "Booking confirmed", template: "bookings.confirmed", related: { type: "booking", id }, ...content }));
```

`renderEmail` escapes all text, produces table-based HTML that survives
Outlook, and a plain-text part. Keep emails short: what happened, what to do,
one button.

## Email after a change

When an action saves something and then emails it, the email must not turn the
saved change into an error. Do what can fail first, write, then send:

```ts
if (await ctx.emailCapReached()) throw tooManyRequests(`${EMAIL_CAP_REASON} Nothing was changed. Try again later.`);
const content = renderEmail({ … });
// … one ctx.db.batch with the write and ctx.auditStatement(…), then ctx.emit …
const { status, reason } = await ctx.sendEmail({ to, subject, template, ...content }).catch(emailFailure);
return { booking, email: { status, reason } };
```

`ctx.sendEmail()` only throws before the email goes out, at the cap or when the
database does not answer. `emailFailure` (`src/worker/email/send.ts`) turns that
into a `failed` result with a reason. Show the person both halves: what was
saved, and that the email was not sent and why. `sendQuote` in
`src/modules/quotes/server/service.ts` is the example.
