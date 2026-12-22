# Email (Resend)

All email goes through `ctx.sendEmail()` (`src/worker/email/send.ts`), which
calls the [Resend API](https://resend.com/docs/api-reference/emails/send-email)
with `fetch` — no SDK. Every attempt is written to `email_log`
(Settings → Email shows it).

## Does email reach people?

Email is in one of three states. Settings → Email, the setup checklist,
`GET /api/app`, the `core_whoami` and `core_setup_status` tools and
`npm run doctor` use the same words for them (`src/shared/email.ts`).

| State | When | What happens |
| --- | --- | --- |
| Not connected | `RESEND_API_KEY` or `EMAIL_FROM` is missing. Always in a demo | Nothing is sent. In development the email is printed to the terminal and local sign-in links also appear on the sign-in screen; a deployed Worker logs only that it was not sent (bodies hold sign-in and document links). |
| Test sender only | `EMAIL_FROM` is an address at `resend.dev`, as it ships | Resend delivers only to the email address of your own Resend account. Invites, quotes and invoices to anyone else fail. |
| Ready | A key, and a sender of your own | Email goes out. Only a real email shows whether Resend has verified the domain, so send a test. |

**Settings → Email → Send a test email to me** (owners and admins, 5 in 10
minutes, audited) sends a real email to your own address. It shows what
Resend answered, what that means and what to do. Agents use
`core_send_test_email`. The checklist ticks its email step only when the state
is Ready and Resend has accepted an email since it last refused the key or the
sender.

Each attempt ends in one of these, in `email_log` and in what `sendEmail` returns:

| Status | Meaning |
| --- | --- |
| `sent` | Resend accepted it. The provider id is stored. |
| `logged` | Email is not connected, so nothing was sent. |
| `failed` | Resend refused it or could not be reached. The error is stored. The calling action still succeeds unless the caller decides otherwise. |

The result is `{ status, id, reason?, error? }`. `reason` is a sentence for the
person who sent the email ("Email delivery is not set up."); `error` is what
Resend answered.

One signed-in person can send 100 emails an hour. After that `ctx.sendEmail()`
throws a 429 and nothing is written to `email_log`. Sign-in links do not count.

## Setup

1. Create a Resend account, add your domain, add the DNS records it shows (SPF, DKIM; DMARC recommended).
2. Create an API key with "Sending access" only.
3. `npx wrangler secret put RESEND_API_KEY`
4. Set `EMAIL_FROM` in `wrangler.jsonc`, e.g. `"Northwind <office@northwind.example>"` (must be on the verified domain).
5. Deploy, then press **Send a test email to me** in Settings → Email. The state should say Ready.

Locally, put the key in `.dev.vars` only if you really want to send.

## Emails the system sends

| Template id | When | To |
| --- | --- | --- |
| `auth.sign_in_link` | Sign-in requested | The user |
| `core.user_invited` | A person is added to the team | The new user |
| `core.test_email` | Send a test email to me | The person who asked |
| `crm.inquiry_received` | Website message (new lead or a repeat message on an open lead) | Staff |
| `quotes.sent` | Quote sent | Customer contact |
| `quotes.accepted`, `quotes.declined` | The customer answers a quote online | Staff |
| `invoices.sent` | Invoice sent | Customer contact |

**Staff** is the email in Settings → Company. While that is empty, or when it is
refused, every active owner and admin gets one, and before anyone has signed in
the addresses in `ADMIN_EMAILS`, so a new installation does not lose its first
request. The email says why they got it.

Every email that no signed-in person triggers counts toward one limit of 300 an
hour. What it holds back is in `email_log` as `failed`.

## Telling staff

When a visitor or a customer does something, use `notifyStaff`
(`src/worker/email/staff.ts`) and pass only the message. It decides who gets
it, adds the footer and sends after the response.

```ts
import { notifyStaff } from "@/worker/email/staff";

notifyStaff(ctx, {
  subject: `${customer.name} cancelled a booking`,
  template: "bookings.cancelled",
  related: { type: "booking", id },
  replyTo: customer.email,
  preheader: `${customer.name} cancelled 3 March at 10:00.`,
  heading: "Booking cancelled",
  paragraphs: ["The time is free again."],
  action: { label: "Open the booking", url: `${appOrigin(ctx.env)}/app/bookings/${id}` },
});
```

When there is nobody to tell, the Worker log says so in one line.

## Writing to a customer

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
