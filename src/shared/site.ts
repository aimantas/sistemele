import { config } from "../../sistemele.config";

/** What `site.mode` in sistemele.config.ts can be. */
export type SiteMode = "public" | "internal";

/** `site.mode`, read here and nowhere else: a config from before the setting has no such line and keeps its website. */
export const { mode: configuredMode = "public" } = config.site as { mode?: SiteMode };

/**
 * False for an internal tool. Check it before showing a link, field or hint about the public website, and in text
 * written once at startup, such as a tool description. Code that answers a request uses `ctx.siteMode`, which tests
 * can set.
 */
export const hasWebsite = configuredMode === "public";

/** This installation serves the documentation at /docs. */
export const hasDocs = hasWebsite && config.site.docs;
