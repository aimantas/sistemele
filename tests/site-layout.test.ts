import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { defaultBusinessProfile } from "@/shared/business";
import { Layout, type SiteLink } from "@/worker/site/Layout";

const styles = readFileSync(resolve(import.meta.dirname, "../src/worker/site/styles.css"), "utf8");

const link = (label: string): SiteLink => ({ label, href: `/${label.toLowerCase().replace(/\s/gu, "-")}` });
const SIX = ["Home", "Docs", "Products", "About us", "Blog", "Contact"].map(link);

function header(links: SiteLink[] | null, currentPath = "/home"): string {
  const html = page(links, currentPath);
  return html.slice(html.indexOf("<header"), html.indexOf("</header>"));
}
function page(links: SiteLink[] | null, currentPath = "/home"): string {
  return renderToStaticMarkup(
    createElement(Layout, {
      meta: { title: "Test", description: "Test", path: currentPath },
      origin: "https://example.com",
      siteName: "Test",
      language: "en",
      business: defaultBusinessProfile,
      themeCss: "",
      logoUrl: null,
      links,
      currentPath,
      children: createElement("h1", null, "Test"),
    }),
  );
}
const hrefs = (html: string) => [...html.matchAll(/<li><a href="([^"]+)"/gu)].map((match) => match[1]);
/** The line of the first rule with exactly this selector. */
const rule = (selector: string) => styles.split("\n").find((line) => line.trimStart().startsWith(`${selector} {`)) ?? "";
const zIndex = (selector: string) => Number(/z-index: (\d+)/u.exec(rule(selector))?.[1]);

describe("public site header", () => {
  it("puts more links than a phone row holds behind a Menu button, without JavaScript", () => {
    for (const links of [SIX, [...SIX, ...SIX.map(({ label }) => link(`More ${label}`))]]) {
      const html = header(links);
      // The button comes right before the one list of links, inside the landmark.
      expect(html).toMatch(/<nav aria-label="Main"><details class="menu"><summary class="button">.*Menu<\/summary><\/details><ul>/u);
      expect(hrefs(html)).toEqual(links.map(({ href }) => href));
    }
    expect(page(SIX)).not.toContain("<script");
  });

  it("shows a few short links without an extra tap", () => {
    for (const links of [[], [link("Home")], ["Home", "Docs", "Products", "Contact"].map(link)]) {
      const html = header(links);
      expect(html).not.toContain("<details");
      expect(hrefs(html)).toEqual(links.map(({ href }) => href));
    }
  });

  it("counts wide letters, so a row that would wrap goes behind the button", () => {
    for (const labels of [["Terms and conditions of service", "Delivery and returns"], ["HOME", "DOCS", "PRODUCTS", "CONTACT"], ["首页", "产品目录", "关于我们公司", "博客", "联系我们"]]) {
      expect(header(labels.map(link)), labels.join()).toContain("<details");
    }
  });

  it("keeps the open menu to half the screen and scrolls the page to below it", () => {
    expect(rule(".has-menu ul")).toContain("max-height: 50dvh");
    expect(styles).toMatch(/html:has\(\.menu\[open\]\)[^{]* \{ scroll-padding-top: calc\(50dvh \+ /u);
  });

  it("marks the current page without relying on colour, and breaks long words", () => {
    expect(rule('.has-menu nav a[aria-current="page"]')).toContain("font-weight: 600");
    expect(rule(".has-menu nav a")).toContain("overflow-wrap: anywhere");
  });

  it("has focus rings that do not depend on the brand colour", () => {
    expect(rule(".skip:focus-visible, .site-header :focus-visible")).toContain("outline-color: var(--foreground)");
  });

  it("marks the current page", () => {
    expect(header(SIX, "/products")).toContain('<a href="/products" aria-current="page">Products</a>');
    expect(header(SIX, "/products").match(/aria-current/gu)).toHaveLength(1);
  });

  it("has links a thumb can hit on a phone, and never scrolls sideways", () => {
    const rules = styles.slice(styles.indexOf("/* Header */"), styles.indexOf("/* Buttons and chips"));
    expect(rules.slice(rules.indexOf("@media (max-width: 640px)"))).toMatch(/\.site-header nav a \{[^}]*min-height: 44px/u);
    expect(rules).not.toMatch(/overflow-x|scrollbar-width|mask-image/u);
  });
});

describe("a page without a website around it", () => {
  it("has the name but no menu, and keeps the name in the middle of the header on a phone", () => {
    expect(header(null)).toMatch(/<div class="wrap header-row"><span class="brand">.+<\/span><\/div>$/u);
    expect(page(null)).not.toContain("<nav");
    expect(rule(".header-row:not(:has(nav))")).toContain("padding-block: 0");
  });
});

describe("skip link", () => {
  it("comes first and moves focus to the main content", () => {
    const html = page(SIX);
    expect(html).toMatch(/<body><a class="skip" href="#main">Skip to content<\/a>/u);
    expect(html).toContain('<main id="main" tabindex="-1">');
  });

  it("leaves the start of the page in view at any header height", () => {
    expect(rule("main")).toContain("scroll-margin-top: 100vh");
  });

  it("shows above the sticky header when it has focus", () => {
    expect(zIndex(".skip:focus")).toBeGreaterThan(zIndex(".site-header"));
  });
});
