import { Hono } from "hono";
import type { ServerModule, SitemapEntry } from "@/modules/types.server";
import { firstRun, missingVariables } from "../auth/first-run";
import { getContext } from "../context";
import { appOrigin, isIndexable, type AppEnv } from "../env";
import { allTools } from "../mcp/routes";
import { config } from "../../../sistemele.config";
import { siteContent } from "./content";
import { DOCS } from "./docs/sources";

const xmlEscape = (value: string) => value.replace(/[<>&'"]/gu, (char) => `&#${char.charCodeAt(0)};`);

/**
 * What crawlers stay out of: the dashboard, the API and customers' quote and
 * invoice links. A rule matches every path that starts with it, so a plain
 * "/app" would also hide a page such as /appointments. "$" is the end of the path.
 */
const PRIVATE_PATHS = ["/app$", "/app/", "/app?", "/api/", "/q/", "/i/"];

/** Static files that skip the Worker (`run_worker_first` in wrangler.jsonc), so they cannot say noindex. */
const STATIC_PATHS = ["/assets/", "/screenshots/", "/logos/", "/fonts/", "/favicon.svg"];

/** Rules that let crawlers in everywhere else. */
const allowAllBut = (paths: string[]) => `User-agent: *\nAllow: /\n${paths.map((path) => `Disallow: ${path}\n`).join("")}`;

/** robots.txt and the health check: served with and without a website. */
export const serviceRoutes = new Hono<AppEnv>()
  .get("/robots.txt", (c) => {
    let body: string;
    // Preview and development deployments are never indexed, unless ALLOW_INDEXING is set (a public demo).
    if (!isIndexable(c.env)) body = "User-agent: *\nDisallow: /\n";
    else if (getContext(c).siteMode === "public") body = `${allowAllBut(PRIVATE_PATHS)}\nSitemap: ${appOrigin(c.env)}/sitemap.xml\n`;
    // An internal tool: a crawler drops the pages of an earlier website only if it may read their 404 and noindex.
    else body = allowAllBut(STATIC_PATHS);
    return c.body(body, 200, { "Content-Type": "text/plain; charset=utf-8" });
  })

  // `missing` names the variables the first sign-in still needs. The database is only asked while one is missing.
  .get("/health", async (c) => {
    const unfinished = missingVariables(c.env).length ? await firstRun(c.env, getContext(c).db) : undefined;
    return c.json({ ok: true, app: c.env.APP_NAME, environment: c.env.APP_ENV, missing: unfinished?.missing });
  });

/** The website's sitemap.xml and llms.txt, generated from enabled modules. */
export function discoveryRoutes(modules: readonly ServerModule[]) {
  const hasCrm = modules.some((module) => module.id === "crm");

  return new Hono<AppEnv>()
    .get("/sitemap.xml", async (c) => {
      const ctx = getContext(c);
      const origin = appOrigin(c.env);
      const core: SitemapEntry[] = [{ path: "/", changefreq: "weekly", priority: 1 }, ...(hasCrm ? [{ path: "/contact", priority: 0.8 } as SitemapEntry] : []), { path: "/privacy", changefreq: "yearly", priority: 0.2 }, ...(config.site.docs ? [{ path: "/docs", changefreq: "weekly", priority: 0.7 } as SitemapEntry, ...DOCS.map((doc): SitemapEntry => ({ path: `/docs/${doc.slug}`, changefreq: "monthly", priority: 0.5 }))] : [])];
      const contributed = (await Promise.all(modules.map((module) => module.sitemap?.(ctx) ?? Promise.resolve([])))).flat();
      const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[...core, ...contributed]
        .map(
          (entry) =>
            `  <url><loc>${xmlEscape(origin + entry.path)}</loc>${entry.lastmod ? `<lastmod>${xmlEscape(entry.lastmod.slice(0, 10))}</lastmod>` : ""}${entry.changefreq ? `<changefreq>${entry.changefreq}</changefreq>` : ""}${entry.priority !== undefined ? `<priority>${entry.priority.toFixed(1)}</priority>` : ""}</url>`,
        )
        .join("\n")}\n</urlset>\n`;
      return c.body(body, 200, { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" });
    })

    .get("/llms.txt", async (c) => {
      const origin = appOrigin(c.env);
      const business = await getContext(c).business();
      const tools = allTools(modules);
      const body = [
        `# ${business.name}`,
        "",
        `> ${siteContent.home.lead}`,
        "",
        "## Pages",
        "",
        `- [Home](${origin}/): who we are and what we offer`,
        ...(hasCrm ? [`- [Contact](${origin}/contact): send a message, which arrives as a lead; JSON API: POST ${origin}/api/public/crm/inquiries`] : []),
        ...(modules.some((m) => m.id === "catalog") ? [`- [Products](${origin}/products): public products with prices and availability`] : []),
        `- [Privacy policy](${origin}/privacy)`,
        "",
        ...(config.site.docs ? ["## Docs", "", `- [Documentation](${origin}/docs): how to build on Sistemėlė`, ...DOCS.map((doc) => `- [${doc.title}](${origin}/docs/${doc.slug}): ${doc.summary}`), ""] : []),
        "Every public page also answers `Accept: text/markdown` with a Markdown version.",
        "",
        "## Agent access (MCP)",
        "",
        `Staff can connect an MCP client to ${origin}/mcp with \`Authorization: Bearer <API token>\` (Settings → API tokens). Tools:`,
        "",
        ...tools.map((tool) => `- \`${tool.name}\`: ${tool.description}`),
        "",
      ].join("\n");
      return c.body(body, 200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" });
    });
}
