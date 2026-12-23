import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, json, type TestApp } from "./helpers";

/**
 * Whether a crawler that follows RFC 9309 may fetch a path: a rule matches from
 * the start of the path, "*" is any text, "$" is the end, the longest matching
 * rule wins, and Allow wins a tie. The kit writes one group, for every crawler.
 */
function allows(robots: string, path: string): boolean {
  let best = { length: -1, allow: true };
  for (const [, verb, rule] of robots.matchAll(/^(Allow|Disallow): (\S+)$/gmu)) {
    const pattern = rule!.replace(/[.+?^{}()|[\]\\]/gu, "\\$&").replaceAll("*", ".*");
    if (!new RegExp(`^${pattern}`, "u").test(path)) continue;
    const allow = verb === "Allow";
    if (rule!.length > best.length || (rule!.length === best.length && allow)) best = { length: rule!.length, allow };
  }
  return best.allow;
}

describe("robots.txt of a site that search engines may index", () => {
  let t: TestApp;
  let robots: string;

  beforeAll(async () => {
    t = await createTestApp({ env: { ALLOW_INDEXING: "1" } });
    const cookie = await t.signIn();
    for (const entry of [
      { type: "page", title: "Appointments", slug: "appointments" },
      { type: "page", title: "API guide", slug: "api-guide" },
      { type: "post", title: "App news", slug: "app" },
    ]) {
      const created = await t.request("/api/content/entries", { method: "POST", cookie, json: { ...entry, body: "Text." } });
      expect(created.status).toBe(201);
      const { id } = await json<{ id: string }>(created);
      expect((await t.request(`/api/content/entries/${id}/publish`, { method: "POST", cookie, json: {} })).status).toBe(200);
    }
    robots = await (await t.request("/robots.txt")).text();
  });
  afterAll(() => t.dispose());

  it("leaves pages whose address only starts like /app or /api open", async () => {
    const paths = ["/appointments", "/apply", "/apps", "/apple-watch-repair", "/application", "/app-store", "/api-guide", "/blog/app", "/"];
    expect(paths.filter((path) => !allows(robots, path))).toEqual([]);

    // The page itself does not refuse to be indexed either.
    const page = await t.request("/appointments");
    expect(page.status).toBe(200);
    expect(page.headers.get("x-robots-tag")).toBeNull();
    expect(await page.text()).toContain('<meta name="robots" content="index, follow');
  });

  it("keeps the dashboard, the API and customer links closed", () => {
    const paths = ["/app", "/app/", "/app/crm/leads", "/app?x=1", "/app/login?next=%2Fapp", "/api/x", "/api/public/crm/inquiries", "/q/token", "/i/token"];
    expect(paths.filter((path) => allows(robots, path))).toEqual([]);
  });

  it("never blocks a page that the sitemap lists", async () => {
    const xml = await (await t.request("/sitemap.xml")).text();
    const paths = [...xml.matchAll(/<loc>([^<]+)<\/loc>/gu)].map(([, loc]) => new URL(loc!).pathname);
    expect(paths).toEqual(expect.arrayContaining(["/", "/appointments", "/api-guide", "/blog/app"]));
    expect(paths.filter((path) => !allows(robots, path))).toEqual([]);
  });
});
