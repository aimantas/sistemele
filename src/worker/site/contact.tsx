import type { Context } from "hono";
import { getContext } from "../context";
import { appOrigin, isDemo, type AppEnv } from "../env";
import type { TurnstileKeys } from "../lib/turnstile";
import { siteContent } from "./content";
import { renderPage, type EditHint } from "./render";
import { breadcrumbJsonLd } from "./seo";

interface FormField {
  /** The key the CRM's public route reads and reports errors under. */
  name: string;
  label: string;
  type?: "email" | "tel";
  autoComplete?: string;
  required?: boolean;
  maxLength: number;
  /** Set for a text area; without it the field is one line. */
  rows?: number;
  placeholder?: string;
}

/** In page order: the summary of a refused form links to the first wrong one. */
const FIELDS: FormField[] = [
  { name: "name", label: "Your name", autoComplete: "name", required: true, maxLength: 120 },
  { name: "email", label: "Email", type: "email", autoComplete: "email", required: true, maxLength: 254 },
  { name: "phone", label: "Phone", type: "tel", autoComplete: "tel", maxLength: 50 },
  { name: "company", label: "Company", autoComplete: "organization", maxLength: 200 },
  { name: "message", label: "What do you need?", required: true, maxLength: 5000, rows: 6, placeholder: "What you need, how many, by when" },
];

const fieldId = (name: string) => `contact-${name}`;

/** A message the CRM did not take: what the visitor typed, and one sentence per wrong field. */
export interface RefusedMessage {
  status: 422 | 429 | 500;
  values: Record<string, string>;
  errors: Record<string, string>;
}

const EDIT: EditHint = {
  summary: "The words are in the site content file; the form posts to the CRM, where each message becomes a lead.",
  admin: { label: "See the leads", href: "/app/crm/leads" },
  files: [
    { path: "src/worker/site/content.ts", note: "siteContent.contact: title, lead and the thank-you message" },
    { path: "src/worker/site/contact.tsx", note: "The form fields, what a refused form shows and the thank-you page" },
    { path: "src/modules/crm/server/routes.ts", note: "publicApi: POST /api/public/crm/inquiries" },
  ],
};

/**
 * The contact form. The CRM's public route answers a refused message with this
 * page too: the visitor's text is still in the fields, each wrong field says
 * what to change, and a summary on top links to the first one.
 */
export async function renderContactForm(c: Context<AppEnv>, { turnstile, refused }: { turnstile: TurnstileKeys | null; refused?: RefusedMessage }): Promise<Response> {
  const origin = appOrigin(c.env);
  const { email } = await getContext(c).business();
  const content = siteContent.contact;
  return renderPage(c, {
    status: refused?.status,
    edit: EDIT,
    meta: {
      title: refused ? headline(refused) : content.title,
      description: content.description,
      path: "/contact",
      // A refused form holds what the visitor typed: never cached, never indexed.
      noindex: Boolean(refused),
      jsonLd: [breadcrumbJsonLd(origin, [{ name: "Home", path: "/" }, { name: content.title, path: "/contact" }])],
    },
    markdown: refused ? undefined : `# ${content.title}\n\n${content.lead}\n\n${agentInstructions(origin, email, turnstile)}\n`,
    body: (
      <section className="section">
        <div className="wrap narrow">
          <h1>{content.title}</h1>
          <p className="lead">{content.lead}</p>
          {isDemo(c.env) ? (
            <p className="notice" role="note">
              This is a public demo: anyone who opens the demo can read what you send here, until the hourly reset. Use made-up details.
            </p>
          ) : null}
          {refused ? <Summary refused={refused} email={email} /> : null}
          <form className="form" method="post" action="/api/public/crm/inquiries">
            {FIELDS.map((field) => (
              <Field key={field.name} field={field} value={refused?.values[field.name]} error={refused?.errors[field.name]} />
            ))}
            <input className="trap" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" />
            {turnstile ? <AntiSpamCheck siteKey={turnstile.siteKey} error={refused?.errors.turnstileToken} email={email} /> : null}
            <button className="button primary" type="submit">
              Send message
            </button>
            <p className="muted small">
              We use these details only to reply to your message. See the <a href="/privacy">privacy policy</a>.
            </p>
          </form>
        </div>
      </section>
    ),
  });
}

/** For agents, which read the Markdown version. While the anti-spam check is on, the JSON API refuses scripts too. */
function agentInstructions(origin: string, email: string, turnstile: TurnstileKeys | null): string {
  if (!turnstile) return `Send a POST request to ${origin}/api/public/crm/inquiries with JSON fields: name, email, phone (optional), company (optional), message.`;
  return `This form has an anti-spam check that a script cannot pass. Ask a person to send it at ${origin}/contact${email ? `, or write to ${email}` : ""}.`;
}

/** Where an accepted message leads (303), so reloading the page sends nothing. */
export function renderContactSent(c: Context<AppEnv>): Promise<Response> {
  const content = siteContent.contact;
  return renderPage(c, {
    edit: EDIT,
    meta: { title: content.sentTitle, description: content.description, path: "/contact?sent=1", noindex: true },
    markdown: `# ${content.sentTitle}\n\n${content.success}\n`,
    body: (
      <section className="section">
        <div className="wrap narrow">
          <h1>{content.sentTitle}</h1>
          <p className="notice success" role="status">
            {content.success}
          </p>
          <a className="button" href="/contact">
            Send another message
          </a>
        </div>
      </section>
    ),
  });
}

/** Also the page title, which a screen reader says first. After a server error the message may still have been saved. */
function headline({ status }: RefusedMessage): string {
  return status === 500 ? "Something went wrong on our side" : "Your message was not sent";
}

/** What happened and what to do next. It takes the focus, so the next Tab reaches the link to the first problem. */
function Summary({ refused, email }: { refused: RefusedMessage; email: string }) {
  const wrong = [...FIELDS.map((field) => field.name), "turnstileToken"].filter((name) => refused.errors[name]);
  const orWrite = email ? (
    <>
      , or write to <a href={`mailto:${email}`}>{email}</a>
    </>
  ) : null;
  return (
    <div className="notice error" tabIndex={-1} autoFocus>
      <p role="alert">
        <strong>{headline(refused)}.</strong>{" "}
        {refused.status === 429 ? (
          <>Too many tries from your connection. Your text is still here: send it again in an hour{orWrite}.</>
        ) : refused.status === 500 ? (
          <>Your message may not have reached us. Your text is still here: send it again in a few minutes{orWrite}.</>
        ) : wrong.length ? (
          <>
            {wrong.length === 1 ? "One thing to fix:" : `${wrong.length} things to fix, starting with:`} <a href={`#${fieldId(wrong[0])}`}>{refused.errors[wrong[0]]}</a>
          </>
        ) : (
          "Check it and send it again."
        )}
      </p>
    </div>
  );
}

function Field({ field: { label, ...control }, value, error }: { field: FormField; value?: string; error?: string }) {
  const id = fieldId(control.name);
  const errorId = `${id}-error`;
  const props = { ...control, id, defaultValue: value, "aria-invalid": error ? true : undefined, "aria-describedby": error ? errorId : undefined };
  return (
    <div className="field">
      <label htmlFor={id}>
        {label}
        {control.required ? null : <span className="muted"> (optional)</span>}
      </label>
      {control.rows ? <textarea {...props} /> : <input {...props} />}
      {error ? (
        <p id={errorId} className="field-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Cloudflare Turnstile, the only script on a public page. It adds its answer to
 * the form as cf-turnstile-response. Where the script is blocked there is
 * nothing to confirm, so a refusal names the email address too.
 */
function AntiSpamCheck({ siteKey, error, email }: { siteKey: string; error?: string; email: string }) {
  return (
    <div className="field" id={fieldId("turnstileToken")}>
      <div className="cf-turnstile" data-sitekey={siteKey} data-theme="light" data-size="flexible" />
      <noscript>
        <p className="field-error">
          The anti-spam check needs JavaScript. Turn it on to send this form{email ? `, or write to ${email}` : ""}.
        </p>
      </noscript>
      {error ? (
        <p className="field-error">
          {error}
          {email ? ` If that does not work, write to ${email}.` : ""}
        </p>
      ) : null}
      <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer />
    </div>
  );
}
