import { Hono } from "hono";
import { Fragment } from "react";
import type { HomeContribution, ServerModule } from "@/modules/types.server";
import { getContext } from "../context";
import { appOrigin, isDemo, type AppEnv } from "../env";
import { logError } from "../lib/errors";
import { turnstileKeys } from "../lib/turnstile";
import { renderContactForm, renderContactSent } from "./contact";
import { siteContent } from "./content";
import { renderPage } from "./render";
import { organizationJsonLd } from "./seo";
import { starterHome } from "./starter-home";

/**
 * Core public pages: home, contact, privacy. Until a module supplies a hero
 * (a published "home" page in the content module), "/" is the starter home
 * with a get-started guide (./starter-home.tsx). After that it shows the hero,
 * the sections modules add, and actions for the contact form and every
 * module's public section.
 */
export function sitePages(modules: readonly ServerModule[]) {
  const hasCrm = modules.some((module) => module.id === "crm");
  // Secondary home actions: every public section a module adds to the header (Products, Blog …).
  const moduleLinks = modules.flatMap((module) => module.siteLinks ?? []);

  return new Hono<AppEnv>()
    .get("/", async (c) => {
      const ctx = getContext(c);
      const origin = appOrigin(c.env);
      const business = await ctx.business();
      const home = siteContent.home;
      // Modules add sections (e.g. latest posts) and may supply the hero (a published "home" page in the content module).
      const contributions = await Promise.all(
        modules.map((module) =>
          (module.home?.(ctx) ?? Promise.resolve<HomeContribution>({})).catch((error: unknown) => {
            logError(`Home page section from ${module.id} failed`, error);
            return {} as HomeContribution;
          }),
        ),
      );
      const hero = contributions.find((contribution) => contribution.hero)?.hero;
      const sections = contributions.flatMap((contribution) => contribution.sections ?? []);
      const jsonLd = [organizationJsonLd(business, origin), { "@context": "https://schema.org", "@type": "WebSite", name: business.name, url: origin }];

      // No home page published yet: the general-purpose starter page with a get-started guide.
      if (!hero) {
        const starter = starterHome({ businessName: business.name, origin, demo: isDemo(c.env), modules, sections });
        return renderPage(c, {
          meta: { title: starter.title, description: starter.description, path: "/", jsonLd },
          markdown: starter.markdown,
          body: starter.body,
          edit: {
            summary: "This starter home is code. Publish a page with the address “home” in Website → Pages and it replaces this one, no code needed.",
            admin: { label: "Website → Pages", href: "/app/content/pages" },
            files: [
              { path: "src/worker/site/starter-home.tsx", note: "Sections, copy, screenshots and logos on this page" },
              { path: "src/worker/site/styles.css", note: "Styles; the landing uses the .lp-* classes" },
              { path: "public/screenshots/", note: "Product screenshots (WebP)" },
            ],
          },
        });
      }

      const actions = [...(hasCrm ? [{ ...home.contactCta, primary: true }] : []), ...moduleLinks.map((link) => ({ ...link, primary: false }))];
      return renderPage(c, {
        edit: {
          summary: "The headline and text come from the page with the address “home”; the sections under it come from the modules (for example the newest posts).",
          admin: { label: "Website → Pages", href: "/app/content/pages" },
          files: [
            { path: "src/worker/site/pages.tsx", note: "The home route: hero, sections and actions" },
            { path: "src/modules/content/server/site.tsx", note: "home(): the hero and the latest posts" },
          ],
        },
        meta: {
          title: business.name,
          description: hero.description || home.lead,
          path: "/",
          ogImage: hero.image ? (hero.image.startsWith("/") ? `${origin}${hero.image}` : hero.image) : undefined,
          jsonLd,
        },
        markdown: [
          `# ${hero.title}`,
          "",
          ...(hero.lead ? [hero.lead, ""] : []),
          ...sections.flatMap((section) => [section.markdown.trim(), ""]),
          ...actions.map((action) => `- [${action.label}](${origin}${action.href})`),
        ].join("\n"),
        body: (
          <>
            <section className="hero">
              <div className="wrap">
                <h1>{hero.title}</h1>
                {hero.lead ? <p className="lead">{hero.lead}</p> : null}
                {actions.length ? (
                  <div className="actions">
                    {actions.map((action) => (
                      <a key={action.href} className={action.primary ? "button primary" : "button"} href={action.href}>
                        {action.label}
                      </a>
                    ))}
                  </div>
                ) : null}
              </div>
            </section>
            {sections.map((section) => (
              <Fragment key={section.id}>{section.body}</Fragment>
            ))}
          </>
        ),
      });
    })

    .get("/contact", (c) => {
      if (!hasCrm) return c.notFound();
      return c.req.query("sent") === "1" ? renderContactSent(c) : renderContactForm(c, { turnstile: turnstileKeys(c.env) });
    })

    .get("/privacy", async (c) => {
      const business = await getContext(c).business();
      const content = siteContent.privacy;
      const controller = business.legalName || business.name;
      return renderPage(c, {
        edit: {
          summary: "The policy sections are code in the core pages file; the controller's name comes from Settings → Company. Have it checked for your business before you go live.",
          admin: { label: "Settings → Company", href: "/app/settings" },
          files: [
            { path: "src/worker/site/pages.tsx", note: "The /privacy route and every section of the policy" },
            { path: "src/worker/site/content.ts", note: "siteContent.privacy: title and description" },
          ],
        },
        meta: { title: content.title, description: content.description, path: "/privacy" },
        markdown: `# ${content.title}\n\n${controller} is responsible for the data described here.`,
        body: (
          <section className="section">
            <div className="wrap narrow prose">
              <h1>{content.title}</h1>
              <p>
                {controller}
                {business.companyCode ? ` (company code ${business.companyCode})` : ""} is responsible for the personal data collected through this website.
              </p>
              <h2>What we collect</h2>
              <p>When you send a message, we keep your name, email, phone, company and message so we can reply and, if you ask for one, prepare a quote. When you accept a quote or receive an invoice, we keep the details the law requires on those documents.</p>
              <h2>Why</h2>
              <p>To answer your message and fulfil the order you ask for. Invoices are kept for the period accounting law requires.</p>
              <h2>Who processes it</h2>
              <p>The site runs on Cloudflare. Emails are delivered through our email provider. We do not sell your data and do not use it for advertising.</p>
              <h2>Your rights</h2>
              <p>
                Ask us for a copy of your data, a correction or deletion
                {business.email ? (
                  <>
                    {" "}
                    at <a href={`mailto:${business.email}`}>{business.email}</a>
                  </>
                ) : null}
                .
              </p>
            </div>
          </section>
        ),
      });
    });
}

export async function renderNotFound(c: Parameters<typeof renderPage>[0]): Promise<Response> {
  const hasWebsite = getContext(c).siteMode === "public";
  return renderPage(c, {
    status: 404,
    meta: { title: "Page not found", description: "This page does not exist.", path: new URL(c.req.url).pathname, noindex: true },
    markdown: "# Page not found\n",
    body: (
      <section className="section">
        <div className="wrap narrow">
          <h1>Page not found</h1>
          {hasWebsite ? (
            <>
              <p className="lead">The address may have changed. Start from the home page.</p>
              <a className="button primary" href="/">
                Go to the home page
              </a>
            </>
          ) : (
            <p className="lead">Check the address. If someone sent you this link, ask them for a new one.</p>
          )}
        </div>
      </section>
    ),
  });
}
