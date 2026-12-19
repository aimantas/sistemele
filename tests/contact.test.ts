import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Env } from "@/worker/env";
import { createTestApp, json, type TestApp } from "./helpers";

const MESSAGE = { name: "Ona", email: "ona@example.com", phone: "+370 600 00000", company: "Ona Build", message: "Need 40 m² of mesh\nby Friday" };
const KEYS = { TURNSTILE_SITE_KEY: "site-key", TURNSTILE_SECRET_KEY: "secret-key" };

let t: TestApp;
/** Each visitor has their own address: the form takes 5 messages an hour from one. */
let visitors = 0;
const visitor = () => `203.0.113.${++visitors}`;

/** Posts the form the way a browser does, or the same fields as JSON. */
const send = (fields: Record<string, string>, address = visitor(), app = t) =>
  app.request("/api/public/crm/inquiries", { method: "POST", browser: true, body: new URLSearchParams(fields), headers: { "cf-connecting-ip": address } });
const sendJson = (fields: Record<string, unknown>, address = visitor(), app = t) => app.request("/api/public/crm/inquiries", { method: "POST", json: fields, headers: { "cf-connecting-ip": address } });

/** The page without its head: the inline styles name the same attributes and classes. */
const content = (html: string) => html.slice(html.indexOf("<main"));
/** The opening tag of one form control. */
const control = (html: string, name: string) => html.match(new RegExp(`<(?:input|textarea)[^>]*name="${name}"[^>]*>`, "u"))?.[0] ?? "";
const typed = (html: string) => html.match(/<textarea[^>]*>([^<]*)<\/textarea>/u)?.[1];
const title = (html: string) => html.match(/<title>([^<]*)<\/title>/u)?.[1];
/** What an agent gets from the same address. */
const markdown = async (app: TestApp) => (await app.request("/contact", { headers: { accept: "text/markdown" } })).text();
const leadCount = async (app: TestApp, email: string) => (await app.db.prepare("SELECT COUNT(*) AS n FROM leads WHERE email = ?").bind(email).first<{ n: number }>())?.n;
/** Scripts other than structured data. */
const scripts = (html: string) => html.match(/<script(?![^>]*application\/ld\+json)[^>]*>/gu) ?? [];

/** An installation of its own, with an email address in Settings → Business. */
async function withApp(env: Partial<Env>, run: (app: TestApp) => Promise<void>) {
  const app = await createTestApp({ env });
  try {
    await app.request("/api/settings/business", { method: "PUT", cookie: await app.signIn(), json: { name: "Acme", email: "sales@acme.test" } });
    await run(app);
  } finally {
    await app.dispose();
  }
}

beforeAll(async () => {
  t = await createTestApp();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
afterAll(() => t.dispose());

describe("a refused contact form", () => {
  it("keeps every field and says what is wrong next to the wrong one", async () => {
    const response = await send({ ...MESSAGE, email: "ona@company" });
    expect(response.status).toBe(422);
    expect(response.headers.get("content-type")).toContain("text/html");
    // The page holds what the visitor typed.
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const html = await response.text();

    expect(control(html, "name")).toContain('value="Ona"');
    expect(control(html, "email")).toContain('value="ona@company"');
    expect(control(html, "phone")).toContain('value="+370 600 00000"');
    expect(control(html, "company")).toContain('value="Ona Build"');
    expect(typed(html)).toBe("Need 40 m² of mesh\nby Friday");

    expect(control(html, "email")).toContain('aria-invalid="true" aria-describedby="contact-email-error"');
    expect(html).toContain('<p id="contact-email-error" class="field-error">Enter a valid email, like name@company.com.</p>');
    expect(content(html).match(/aria-invalid/gu)).toHaveLength(1);

    expect(title(html)).toContain("Your message was not sent");
    // The summary takes the focus: the next Tab reaches its link, and Enter the field.
    expect(html).toMatch(/<div class="notice error" tabindex="-1" autofocus/u);
    expect(html).toContain('<a href="#contact-email">Enter a valid email, like name@company.com.</a>');
    expect(control(html, "email")).toContain('id="contact-email"');
    expect(html).toContain('<a href="/contact" aria-current="page">');
    expect(scripts(html)).toEqual([]);
    expect(await leadCount(t, "ona@company")).toBe(0);
  });

  it("marks every wrong field and links to the first one on the page", async () => {
    const html = await (await send({ name: " ", email: "", phone: "1".repeat(51), message: "" })).text();
    expect(html).toContain('4 things to fix, starting with: <a href="#contact-name">Enter your name.</a>');
    expect(html).toContain('<p id="contact-phone-error" class="field-error">Shorten the phone number to 50 characters.</p>');
    expect(html).toContain('<p id="contact-message-error" class="field-error">Write what you need.</p>');
    expect(content(html).match(/aria-invalid="true"/gu)).toHaveLength(4);
    expect(control(html, "company")).not.toContain("aria-");
  });

  it("shows the visitor's text as text", async () => {
    const html = await (await send({ ...MESSAGE, name: '"><script>alert(1)</script>', email: "", message: "</textarea><script>alert(2)</script>" })).text();
    expect(scripts(html)).toEqual([]);
    expect(typed(html)).toBe("&lt;/textarea&gt;&lt;script&gt;alert(2)&lt;/script&gt;");
  });

  it("counts a line break once, as the browser does", async () => {
    const lines = `${"a".repeat(2499)}\r\n${"b".repeat(2500)}`;
    expect((await send({ ...MESSAGE, email: "long@example.com", message: lines })).status).toBe(303);
    const stored = await t.db.prepare("SELECT message FROM leads WHERE email = 'long@example.com'").first<{ message: string }>();
    expect(stored?.message).toBe(lines.replace("\r\n", "\n"));
    expect(await (await send({ ...MESSAGE, message: `${lines}c` })).text()).toContain('One thing to fix: <a href="#contact-message">Shorten your message to 5,000 characters.</a>');
  });

  it("keeps the text when the visitor has tried too often", async () => {
    const address = visitor();
    for (let i = 0; i < 5; i++) expect((await send({ ...MESSAGE, email: "" }, address)).status).toBe(422);
    const response = await send(MESSAGE, address);
    expect(response.status).toBe(429);
    const html = await response.text();
    expect(html).toContain("send it again in an hour.");
    expect(control(html, "email")).toContain('value="ona@example.com"');
    expect(typed(html)).toBe(MESSAGE.message);
    expect(content(html)).not.toContain("aria-invalid");
    expect(await leadCount(t, MESSAGE.email)).toBe(0);
  });

  it("keeps the text and logs the error when the server fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await withApp({}, async (app) => {
      await app.db.prepare("ALTER TABLE leads RENAME TO leads_gone").run();
      const response = await send(MESSAGE, visitor(), app);
      expect(response.status).toBe(500);
      const html = await response.text();
      expect(title(html)).toContain("Something went wrong on our side");
      expect(html).toContain('or write to <a href="mailto:sales@acme.test">sales@acme.test</a>');
      expect(typed(html)).toBe(MESSAGE.message);
    });
    expect(log).toHaveBeenCalledWith("[sistemele] unhandled error", expect.any(Error));
  });

  it("gives a person whose browser filled the hidden field a form that works", async () => {
    const response = await send({ ...MESSAGE, website: "https://example.com" });
    expect(response.status).toBe(422);
    const html = await response.text();
    expect(html).toContain("Check it and send it again.");
    expect(control(html, "website")).not.toContain("value=");
    expect(typed(html)).toBe(MESSAGE.message);
  });

  it("treats a body it cannot read as an empty form", async () => {
    const response = await t.request("/api/public/crm/inquiries", { method: "POST", browser: true, body: "nonsense", headers: { "content-type": "multipart/form-data", "cf-connecting-ip": visitor() } });
    expect(response.status).toBe(422);
    expect(await response.text()).toContain("3 things to fix");
  });

  it("leads back to the form when its address is opened again", async () => {
    const response = await t.request("/api/public/crm/inquiries");
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/contact");
  });
});

describe("an accepted contact form", () => {
  it("redirects to a thank-you page without the form", async () => {
    const response = await send({ ...MESSAGE, email: "accepted@example.com" });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/contact?sent=1");
    expect(await leadCount(t, "accepted@example.com")).toBe(1);

    const html = await (await t.request("/contact?sent=1")).text();
    expect(title(html)).toContain("Message sent");
    expect(html).toContain("Thank you. We reply by email.");
    expect(content(html)).not.toContain("<form");
    expect(html).toContain('href="/contact">Send another message');
  });
});

describe("the JSON API at the same address", () => {
  it("answers with JSON errors", async () => {
    const invalid = await sendJson({ ...MESSAGE, email: "ona@company" });
    expect(invalid.status).toBe(422);
    expect(await json(invalid)).toEqual({ error: { code: "validation_failed", message: "Check the highlighted fields.", issues: { email: "Enter a valid email, like name@company.com." } } });

    const address = visitor();
    for (let i = 0; i < 5; i++) expect((await sendJson({}, address)).status).toBe(422);
    const limited = await sendJson(MESSAGE, address);
    expect(limited.status).toBe(429);
    expect(await json(limited)).toMatchObject({ error: { code: "rate_limited" } });
  });
});

describe("the Turnstile check on the contact form", () => {
  it("is off without keys: no widget and no script", async () => {
    const html = await (await t.request("/contact")).text();
    expect(content(html)).not.toContain("cf-turnstile");
    expect(scripts(html)).toEqual([]);
    expect(await markdown(t)).toContain("Send a POST request to http://localhost/api/public/crm/inquiries");
  });

  it("shows the widget and asks Cloudflare about its answer when both keys are set", async () => {
    const asked: FormData[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
      asked.push(init.body as FormData);
      return Response.json({ success: (init.body as FormData).get("response") === "good" });
    });
    await withApp(KEYS, async (app) => {
      const page = await (await app.request("/contact")).text();
      expect(page).toContain('<div class="cf-turnstile" data-sitekey="site-key"');
      expect(page).not.toContain("secret-key");
      expect(scripts(page)).toEqual([expect.stringContaining('src="https://challenges.cloudflare.com/turnstile/v0/api.js"')]);
      // Agents are not sent to the JSON API, which refuses them now (below).
      expect(await markdown(app)).toContain("Ask a person to send it at http://localhost/contact, or write to sales@acme.test.");
      expect(await markdown(app)).not.toContain("/api/public/crm/inquiries");

      // An empty answer is what the form sends before the check is done.
      for (const answer of ["", "bad"]) {
        const refused = await send({ ...MESSAGE, "cf-turnstile-response": answer }, visitor(), app);
        expect(refused.status).toBe(422);
        const html = await refused.text();
        expect(html).toContain('One thing to fix: <a href="#contact-turnstileToken">Confirm you are human and send again.</a>');
        expect(html).toContain('id="contact-turnstileToken"');
        // The way out for a visitor whose browser or network blocks the widget.
        expect(html).toContain('<p class="field-error">Confirm you are human and send again. If that does not work, write to sales@acme.test.</p>');
        expect(html).toContain("data-sitekey");
        expect(typed(html)).toBe(MESSAGE.message);
      }
      expect(await leadCount(app, MESSAGE.email)).toBe(0);

      expect((await send({ ...MESSAGE, "cf-turnstile-response": "good" }, "203.0.113.250", app)).status).toBe(303);
      expect(await leadCount(app, MESSAGE.email)).toBe(1);
      expect(asked).toHaveLength(2);
      expect(Object.fromEntries(asked[1])).toEqual({ secret: "secret-key", response: "good", remoteip: "203.0.113.250" });

      const script = await sendJson(MESSAGE, visitor(), app);
      expect(script.status).toBe(400);
      expect(await json(script)).toMatchObject({ error: { code: "bad_request", issues: { turnstileToken: "Confirm you are human and send again." } } });
    });
  });

  it("stays off with the secret alone and warns once per request", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const warnings = () => warn.mock.calls.filter(([text]) => String(text).includes("TURNSTILE_SITE_KEY is not")).length;
    await withApp({ ...KEYS, TURNSTILE_SITE_KEY: "" }, async (app) => {
      expect(content(await (await app.request("/contact")).text())).not.toContain("cf-turnstile");
      expect(warnings()).toBe(1);
      expect((await send({ ...MESSAGE, email: "" }, visitor(), app)).status).toBe(422);
      expect(warnings()).toBe(2);
      expect((await send(MESSAGE, visitor(), app)).status).toBe(303);
      expect(warnings()).toBe(3);
      expect((await sendJson(MESSAGE, visitor(), app)).status).toBe(201);
      expect(warnings()).toBe(4);
    });
  });
});
