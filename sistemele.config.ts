/**
 * Project configuration. This is the first file an agent or developer edits
 * when adapting Sistemėlė to a business.
 *
 * - `modules`: enabled modules, in navigation order. Remove an id to switch a
 *   module off (its tables stay; routes, navigation, widgets and MCP tools go).
 * - `business`: defaults shown until the owner saves Settings → Company.
 * - `site`: the public website, or none (`mode`), and its metadata for SEO,
 *   sitemap and structured data.
 */
export const config = {
  modules: ["crm", "catalog", "quotes", "invoices", "content"] as const,
  locale: "en-GB",
  currency: "EUR",
  timezone: "Europe/Vilnius",
  business: {
    name: "Sistemėlė Demo",
    defaultVatRateBps: 2100,
    invoicePrefix: "INV",
    quotePrefix: "Q",
    paymentTermsDays: 14,
  },
  site: {
    /**
     * "public": a website (home, contact, products, pages, blog) next to the
     * dashboard. "internal": no website. "/" opens the dashboard, search
     * engines are kept out, and the only public pages are the quote and invoice
     * links you send. Without this line it is "public". See
     * docs/getting-started.md.
     */
    mode: "public",
    title: "Sistemėlė Demo",
    description: "A small business running its customers, products, quotes and invoices on one fast system.",
    /** Public pages listed in sitemap.xml. Modules may add more. */
    language: "en",
    /**
     * Serve this kit's documentation (AGENTS.md, the agent skill, docs/) at
     * /docs, linked from the header. Turn it off when the site becomes your
     * own business's public site. Always off without a website.
     */
    docs: true,
  },
} as const;

export type ModuleId = (typeof config.modules)[number] | "core";
