import type { ReactNode } from "react";
import type { BusinessProfile } from "@/shared/business";
import { SiteBrandContext } from "./brand-context";
import { EditNotice, type EditHint } from "./EditNotice";
import { jsonLdScript, type PageMeta } from "./seo";
import styles from "./styles.css?raw";

export interface SiteLink {
  label: string;
  href: string;
}

export interface LayoutProps {
  meta: PageMeta;
  origin: string;
  siteName: string;
  language: string;
  business: BusinessProfile;
  /** Brand variables from Settings → Brand, applied after the base styles. */
  themeCss: string;
  logoUrl: string | null;
  /** The logo is a square mark: set the business name beside it. */
  logoMark?: boolean;
  /** "Edit this page" notice (demo and local development only). */
  edit?: EditHint;
  /** Header and footer links. null when there is no website (`site.mode` "internal"): the page stands alone under the business's name. */
  links: SiteLink[] | null;
  currentPath: string;
  /** Public demo: a bar above the header says the data is sample data. */
  demo?: boolean;
  children: ReactNode;
}

/** The open-source project, linked from the footer ("Runs on Sistemėlė") and the demo bar. */
const SISTEMELE_REPO = "https://github.com/aimantas/sistemele";
/** The author's credit, shown on the public demo only; your own site keeps its footer to itself. */
const AUTHOR_URL = "https://aimantas.com";

/** Roughly how wide a character is in the header, in pixels: Chinese and the like, capitals, the rest. */
const characterWidth = (character: string) => (character >= "\u1100" ? 15 : character !== character.toLowerCase() ? 11 : 8);

/**
 * True when the links should fit on one row of a 320px screen: 312px for the
 * letters and the space around each link. Then screens up to 640px wide show
 * them as they are; more links go behind a Menu button. It is an estimate: a
 * row that comes out wider wraps.
 */
function fitPhoneRow(links: SiteLink[]): boolean {
  return links.reduce((width, { label }) => width + [...label].reduce((sum, character) => sum + characterWidth(character), 26), 0) <= 312;
}

/** Full HTML document for public pages. Server-rendered, no client JavaScript. */
export function Layout({ meta, origin, siteName, language, business, themeCss, logoUrl, logoMark, edit, links, currentPath, demo, children }: LayoutProps) {
  const canonical = `${origin}${meta.path}`;
  const fullTitle = meta.title === siteName ? siteName : `${meta.title} | ${siteName}`;
  const phoneMenu = links !== null && !fitPhoneRow(links);
  const brand = <BrandLockup name={business.name} logoUrl={logoUrl} logoMark={logoMark} />;
  return (
    <html lang={language}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{fullTitle}</title>
        <meta name="description" content={meta.description} />
        <link rel="canonical" href={canonical} />
        <meta name="robots" content={meta.noindex ? "noindex, nofollow" : "index, follow, max-image-preview:large"} />
        <meta property="og:type" content={meta.ogType ?? "website"} />
        <meta property="og:site_name" content={siteName} />
        <meta property="og:title" content={meta.title} />
        <meta property="og:description" content={meta.description} />
        <meta property="og:url" content={canonical} />
        {meta.ogImage ? <meta property="og:image" content={meta.ogImage} /> : null}
        {meta.publishedTime ? <meta property="article:published_time" content={meta.publishedTime} /> : null}
        {meta.modifiedTime ? <meta property="article:modified_time" content={meta.modifiedTime} /> : null}
        <meta name="twitter:card" content={meta.ogImage ? "summary_large_image" : "summary"} />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="preload" href="/fonts/inter-latin.woff2" as="font" type="font/woff2" crossOrigin="" />
        <meta name="theme-color" content="#f8f9fb" />
        <link rel="alternate" type="text/markdown" href={canonical} />
        {(meta.alternates ?? []).map((alternate) => (
          <link key={alternate.href} rel="alternate" type={alternate.type} href={alternate.href} title={alternate.title} />
        ))}
        <style dangerouslySetInnerHTML={{ __html: styles + themeCss }} />
        {(meta.jsonLd ?? []).map((item, index) => (
          <script key={index} type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(item) }} />
        ))}
      </head>
      <body>
        <a className="skip" href="#main">
          Skip to content
        </a>
        {demo ? (
          <p className="demo-bar">
            Demo site with sample data. <a href="/app/login">Open the dashboard</a> · <a href={SISTEMELE_REPO}>Get the code on GitHub</a>
          </p>
        ) : null}
        <header className="site-header">
          <div className={phoneMenu ? "wrap header-row has-menu" : "wrap header-row"}>
            {links ? (
              <>
                <a className="brand" href="/">
                  {brand}
                </a>
                <nav aria-label="Main">
                  {phoneMenu ? (
                    // Up to 640px wide: opens the list after it (styles.css). From 641px the list is always there.
                    <details className="menu">
                      <summary className="button">
                        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                          <path className="menu-bars" d="M4 6h16M4 12h16M4 18h16" />
                          <path className="menu-x" d="M6 6l12 12M18 6 6 18" />
                        </svg>
                        Menu
                      </summary>
                    </details>
                  ) : null}
                  <ul>
                    {links.map((link) => (
                      <li key={link.href}>
                        <a href={link.href} aria-current={currentPath === link.href ? "page" : undefined}>
                          {link.label}
                        </a>
                      </li>
                    ))}
                  </ul>
                </nav>
              </>
            ) : (
              <span className="brand">{brand}</span>
            )}
          </div>
        </header>
        <main id="main" tabIndex={-1}>
          <SiteBrandContext.Provider value={{ name: business.name, logoUrl, logoMark: Boolean(logoMark) }}>{children}</SiteBrandContext.Provider>
          {edit ? <EditNotice hint={edit} /> : null}
        </main>
        <footer className="site-footer">
          <div className="wrap footer-main">
            <div className="footer-brand">
              {logoUrl ? <BrandLockup name={business.name} logoUrl={logoUrl} logoMark={logoMark} small /> : null}
              <address>
                <strong>{business.legalName || business.name}</strong>
                {business.companyCode ? <span>Company code {business.companyCode}</span> : null}
                {business.vatCode ? <span>VAT {business.vatCode}</span> : null}
                {business.address ? <span>{business.address}</span> : null}
                {business.email ? <a href={`mailto:${business.email}`}>{business.email}</a> : null}
                {business.phone ? <a href={`tel:${business.phone.replace(/\s/gu, "")}`}>{business.phone}</a> : null}
              </address>
            </div>
            {links ? (
              <nav aria-label="Footer">
                <ul className="footer-links">
                  {links.map((link) => (
                    <li key={link.href}>
                      <a href={link.href}>{link.label}</a>
                    </li>
                  ))}
                  <li>
                    <a href="/privacy">Privacy policy</a>
                  </li>
                </ul>
              </nav>
            ) : null}
          </div>
          <div className="wrap footer-bar">
            <p>
              Runs on <a href={SISTEMELE_REPO}>Sistemėlė</a>
            </p>
            {demo ? (
              <p>
                <a href="/app/design">Design system</a> · Made by <a href={AUTHOR_URL}>aimantas.com</a>
              </p>
            ) : null}
          </div>
        </footer>
      </body>
    </html>
  );
}

/** A wide logo on its own, or a square mark with the business name beside it. */
export function BrandLockup({ name, logoUrl, logoMark, small }: { name: string; logoUrl: string | null; logoMark?: boolean; small?: boolean }) {
  if (!logoUrl) return <span className="brand-name">{name}</span>;
  if (!logoMark) return <img src={logoUrl} alt={name} height={small ? 24 : 32} className="brand-logo" />;
  return (
    <span className={small ? "brand-lockup small" : "brand-lockup"}>
      <img src={logoUrl} alt="" width={small ? 24 : 30} height={small ? 24 : 30} className="brand-mark" />
      <span className="brand-name">{name}</span>
    </span>
  );
}
