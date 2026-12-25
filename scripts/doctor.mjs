#!/usr/bin/env node
// Static checks for configuration and module wiring. Usage: npm run doctor
import { existsSync, readdirSync, readFileSync } from "node:fs";

const problems = [];
const warnings = [];
const ok = [];
const read = (path) => (existsSync(path) ? readFileSync(path, "utf8") : "");

// Runtime
const [major] = process.versions.node.split(".").map(Number);
(major >= 22 ? ok : problems).push(`Node ${process.versions.node}${major >= 22 ? "" : " — Node 22+ required"}`);

// Local env
if (existsSync(".dev.vars")) ok.push(".dev.vars present");
else warnings.push(".dev.vars missing — run `npm run setup`");

// wrangler.jsonc
const wrangler = read("wrangler.jsonc");
if (wrangler.includes("00000000-0000-0000-0000-000000000000")) warnings.push("D1 database_id is the placeholder (fine locally; run `npm run setup:cloudflare` before deploying)");
if (wrangler.includes("sistemele.example.com")) warnings.push("vars.APP_URL is the example origin; leave it empty or set your domain");
if (/"ADMIN_EMAILS":/u.test(wrangler.replace(/"env":[\s\S]*$/u, ""))) warnings.push("ADMIN_EMAILS is in vars; make it a secret (npx wrangler secret put ADMIN_EMAILS)");
if (/(TURNSTILE_SITE_KEY|TURNSTILE_SECRET_KEY|DEMO_MODE|APP_ENV|APP_URL)=/u.test(readFileSync(".dev.vars.example", "utf8"))) warnings.push(".dev.vars.example should list secrets only; the Deploy to Cloudflare button asks for every entry");

// Turnstile needs both keys. Local values in .dev.vars win over vars; a deployed secret is not visible from here.
const devVars = read(".dev.vars");
const localVar = (name) => devVars.match(new RegExp(`^${name}[ \\t]*=[ \\t]*["']?([^"'#\\n]*)`, "mu"))?.[1].trim();
const siteKey = localVar("TURNSTILE_SITE_KEY") ?? wrangler.replace(/"env":[\s\S]*$/u, "").match(/^\s*"TURNSTILE_SITE_KEY":\s*"([^"]*)"/mu)?.[1];
const secretKey = localVar("TURNSTILE_SECRET_KEY");
if (secretKey && !siteKey) warnings.push("TURNSTILE_SECRET_KEY is set without TURNSTILE_SITE_KEY: the contact form has no anti-spam check. Add the site key to vars in wrangler.jsonc");
if (siteKey && !secretKey) warnings.push("TURNSTILE_SITE_KEY is set, but .dev.vars has no TURNSTILE_SECRET_KEY: the contact form has no anti-spam check here. Production needs the secret too (npx wrangler secret put TURNSTILE_SECRET_KEY)");

// Email: the states and words of the app (src/shared/email.ts). The key is never printed.
const words = Object.fromEntries([...read("src/shared/email.ts").matchAll(/(\w+): \{ label: "([^"]+)", text: "([^"]+)" \}/gu)].map(([, state, label, text]) => [state, `${label}. ${text}`]));
const emailState = (key, from) => (!key || !from ? "not_connected" : /@resend\.dev>?\s*$/iu.test(from) ? "test_sender" : "ready");
const sender = wrangler.replace(/"env":[\s\S]*$/u, "").match(/^\s*"EMAIL_FROM":\s*"([^"]*)"/mu)?.[1].trim();
const local = emailState(localVar("RESEND_API_KEY"), localVar("EMAIL_FROM") ?? sender);
ok.push(`Email on this computer: ${local === "not_connected" ? "Not connected. The terminal prints it instead." : words[local]}`);
const deployed = emailState("a secret on Cloudflare, not visible here", sender);
if (deployed === "ready") ok.push(`Email when deployed: from ${sender}. Settings → Email there shows whether the key is set.`);
else warnings.push(`Email when deployed: ${words[deployed]} (vars.EMAIL_FROM in wrangler.jsonc)`);

// Migrations
const migrations = readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort();
const numbers = migrations.map((f) => Number(f.slice(0, 4)));
numbers.forEach((n, i) => {
  const expected = (numbers[i - 1] ?? 0) + 1;
  if (n < expected) problems.push(`${migrations[i - 1]} and ${migrations[i]} have the same number`);
  // Fine to run: another branch may hold the missing one.
  if (n > expected) warnings.push(`No migration ${String(expected).padStart(4, "0")} before ${migrations[i]}. If a branch still adds it, installations that already have ${migrations[i]} run it later`);
});
ok.push(`${migrations.length} migrations`);

// Modules
const config = read("sistemele.config.ts");
const enabled = [...(config.match(/modules:\s*\[([^\]]*)\]/u)?.[1] ?? "").matchAll(/"([a-z0-9]+)"/gu)].map((m) => m[1]);
// The site block without comments and the blocks inside it. Without a mode the website is on.
let site = config.replace(/\/\*[\s\S]*?\*\/|(?:^|\s)\/\/.*$/gmu, "").split(/\bsite:\s*\{/u)[1] ?? "";
while (/\{[^{}]*\}/u.test(site)) site = site.replace(/\{[^{}]*\}/gu, "");
const siteMode = site.split("}")[0].match(/\bmode:\s*["']?([^"',\s]*)/u)?.[1] ?? "public";
if (siteMode === "internal") ok.push("Internal tool: no public website, only links sent to customers (site.mode)");
else if (siteMode !== "public") problems.push('site.mode in sistemele.config.ts must be "public" or "internal"; with anything else the website is off');
const serverRegistry = read("src/modules/server.ts");
const clientRegistry = read("src/modules/client.ts");
for (const id of enabled) {
  const base = `src/modules/${id}`;
  if (!existsSync(`${base}/server/index.ts`)) problems.push(`${id}: missing ${base}/server/index.ts`);
  if (!existsSync(`${base}/client/index.tsx`)) problems.push(`${id}: missing ${base}/client/index.tsx`);
  if (!new RegExp(`\\b${id}:\\s*${id}Module\\b`, "u").test(serverRegistry)) problems.push(`${id}: not registered in src/modules/server.ts`);
  if (!new RegExp(`\\b${id}:\\s*${id}Client\\b`, "u").test(clientRegistry)) problems.push(`${id}: not registered in src/modules/client.ts`);
  if (!existsSync(`${base}/README.md`)) warnings.push(`${id}: no README.md (agents rely on it)`);
  if (!existsSync(`tests/${id}.test.ts`)) warnings.push(`${id}: no tests/${id}.test.ts`);
  const definition = read(`${base}/server/index.ts`);
  if (siteMode === "internal" && /^\s*websiteOnly:\s*true/mu.test(definition)) warnings.push(`${id} only fills the website, which site.mode "internal" turns off; remove "${id}" from modules in sistemele.config.ts`);
  // Not the contact form and the product pages of the kit, which every internal tool turns off.
  else if (siteMode === "internal" && !["crm", "catalog"].includes(id) && /^\s*(?:site|publicApi)\s*[:,]/mu.test(definition) && !/^\s*customerLinks\b/mu.test(definition)) warnings.push(`${id}: its site and publicApi routes are off without a website (site.mode "internal"). Move those behind a link you send to a customer to customerLinks (docs/modules.md)`);
  const requires = definition.match(/requires:\s*\[([^\]]*)\]/u)?.[1];
  for (const dep of [...(requires ?? "").matchAll(/"([a-z0-9]+)"/gu)].map((m) => m[1])) {
    if (!enabled.includes(dep)) problems.push(`${id} requires "${dep}", which is not enabled`);
  }
}
ok.push(`Modules enabled: ${enabled.join(", ") || "none"}`);

// Numbers. Settings → Company refuses equal prefixes (src/shared/business.ts), but these are the defaults until someone saves there.
const [invoicePrefix, quotePrefix] = ["invoicePrefix", "quotePrefix"].map((key) => config.match(new RegExp(`${key}:\\s*"([^"]*)"`, "u"))?.[1].normalize("NFKC").toLowerCase().replace(/\s+/gu, ""));
if (invoicePrefix && invoicePrefix === quotePrefix) warnings.push("invoicePrefix and quotePrefix in sistemele.config.ts are the same: a quote and an invoice get the same number. Change quotePrefix");

// Dashboard templates reference real widget types and metric keys
const sources = enabled.map((id) => read(`src/modules/${id}/client/index.tsx`)).join("\n") + read("src/app/dashboard/core-widgets.tsx");
const widgetTypes = new Set([...sources.matchAll(/type:\s*"([a-z0-9-]+\.[a-z0-9-]+)"/gu)].map((m) => m[1]));
const serverSources = enabled.map((id) => read(`src/modules/${id}/server/index.ts`)).join("\n");
const metricKeys = new Set([...serverSources.matchAll(/key:\s*"([a-z0-9_]+\.[a-z0-9_]+)"/gu)].map((m) => m[1]));
const templates = read("src/app/dashboard/templates.ts");
for (const [, type] of templates.matchAll(/type:\s*"([a-z0-9-]+\.[a-z0-9-]+)"/gu)) {
  const module = type.split(".")[0];
  if (module !== "core" && !enabled.includes(module)) continue;
  if (!widgetTypes.has(type)) warnings.push(`Template widget "${type}" is not defined by any enabled module`);
}
for (const [, key] of templates.matchAll(/metric\("([a-z0-9_]+\.[a-z0-9_]+)"\)/gu)) {
  if (enabled.includes(key.split(".")[0]) && !metricKeys.has(key)) warnings.push(`Template metric "${key}" is not defined`);
}
ok.push(`${widgetTypes.size} widget types, ${metricKeys.size} metrics`);

for (const line of ok) console.log(`  ok    ${line}`);
for (const line of new Set(warnings)) console.log(`  warn  ${line}`);
for (const line of problems) console.log(`  FAIL  ${line}`);
console.log(problems.length ? `\n${problems.length} problem(s).` : "\nNo problems found.");
process.exit(problems.length ? 1 : 0);
