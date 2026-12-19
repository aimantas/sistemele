import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "@/shared/branding";

// The admin panel (Tailwind) and the public site (plain CSS, inlined) share
// one set of shadcn/ui tokens. The site keeps a copy between the
// tokens:start/end markers; this test keeps the copy honest.

const root = resolve(import.meta.dirname, "..");
const app = readFileSync(resolve(root, "src/app/styles.css"), "utf8");
const site = readFileSync(resolve(root, "src/worker/site/styles.css"), "utf8");

function declarations(block: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const match of block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out.set(match[1], match[2].trim());
  return out;
}

const block = (css: string, selector: RegExp) => declarations(selector.exec(css)?.[1] ?? "");

const siteBlock = /\/\* tokens:start \*\/([\s\S]*?)\/\* tokens:end \*\//.exec(site)?.[1] ?? "";
const appLight = block(app, /:root,\s*\.light\s*\{([^}]*)\}/);
const appDark = block(app, /\n\.dark\s*\{([^}]*)\}/);
const siteLight = block(siteBlock, /:root\s*\{([^}]*)\}/);

const components = ["src/app", "src/modules"].flatMap((dir) =>
  readdirSync(resolve(root, dir), { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx"))
    .map((file) => `${dir}/${file}`),
);
const source = (file: string) => readFileSync(resolve(root, file), "utf8");

/** A token as the hex colour a screen shows. OKLab matrices: https://bottosson.github.io/posts/oklab/ */
function hex(token: string): string {
  if (token.startsWith("#")) return token;
  const [lightness, chroma, hue] = token.slice("oklch(".length, -1).split(" ").map(Number);
  const a = chroma * Math.cos((hue * Math.PI) / 180);
  const b = chroma * Math.sin((hue * Math.PI) / 180);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const channels = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return `#${channels
    .map((linear) => Math.min(1, Math.max(0, linear)))
    .map((linear) => (linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055))
    .map((channel) => Math.round(channel * 255).toString(16).padStart(2, "0"))
    .join("")}`;
}

const REQUIRED = ["--background", "--foreground", "--card", "--primary", "--primary-foreground", "--muted", "--muted-foreground", "--accent", "--destructive", "--border", "--input", "--success", "--warning", "--info"];

describe("design tokens", () => {
  it("the site has a marked token block", () => {
    expect(siteBlock.length).toBeGreaterThan(0);
  });

  it("site tokens match the admin panel's light tokens", () => {
    for (const name of REQUIRED) expect(siteLight.has(name), `${name} missing on the site`).toBe(true);
    for (const [name, value] of siteLight) expect(appLight.get(name), name).toBe(value);
  });

  it("is light by default: dark is a class, never the system setting", () => {
    for (const name of REQUIRED) expect(appDark.has(name), `.dark ${name}`).toBe(true);
    expect(app).not.toContain("prefers-color-scheme");
    expect(site).not.toContain("prefers-color-scheme");
    expect(site).toContain("color-scheme: light;");
  });

  it("components use token classes, not the pre-shadcn names", () => {
    const legacy = /\b(?:bg|text|border|ring|divide)-(?:paper|surface|sunken|ink|ink-soft|line|line-strong|brand|brand-hover|brand-soft|brand-ink|danger)\b/;
    expect(components.length).toBeGreaterThan(20);
    expect(components.filter((file) => legacy.test(source(file)))).toEqual([]);
  });

  it("components leave white to the tokens, because it does not follow the theme", () => {
    const white = components.flatMap((file) => (source(file).match(/\b(?:bg|text|border)-white\b/g) ?? []).map((name) => `${file}: ${name}`));
    // The tick on a colour preset: the colour under it is the same in both modes.
    expect(white).toEqual(["src/app/pages/BrandSettingsPage.tsx: text-white"]);
  });

  it("an element can stay light on a dark page", () => {
    // `:root, .light` share one block (appLight above); `dark:` classes have to stop there too.
    expect(appLight.size).toBeGreaterThan(0);
    expect(app).toContain("@custom-variant dark (&:is(.dark *):not(.light *));");
  });
});

// WCAG AA asks 4.5:1 for text at the sizes the panel uses.
describe.each([
  { mode: "light", tokens: appLight },
  { mode: "dark", tokens: appDark },
])("text contrast in $mode mode", ({ tokens }) => {
  it.each([
    ["--primary-foreground", "--primary"],
    ["--destructive-foreground", "--destructive"],
    ["--foreground", "--muted"],
    ["--muted-foreground", "--muted"],
    // Errors and danger badges use the same red as text.
    ["--destructive", "--card"],
    ["--destructive", "--background"],
  ])("%s on %s is at least 4.5:1", (text, fill) => {
    expect(contrastRatio(hex(tokens.get(text) ?? ""), hex(tokens.get(fill) ?? ""))).toBeGreaterThanOrEqual(4.5);
  });
});
