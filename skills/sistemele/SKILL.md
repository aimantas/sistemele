---
name: sistemele
description: Work with Sistemėlė, a starter kit and admin panel on Cloudflare Workers (CRM, catalog, quotes, invoices, website, dashboard, MCP). Use to start a new Sistemėlė project, to change a repository that has sistemele.config.ts, or to run an installation through its MCP endpoint. Not for other Cloudflare or CRM projects.
---

# Sistemėlė

One Cloudflare Worker serves a JSON API, an MCP endpoint (`/mcp`), a
server-rendered public site and a React dashboard (`/app`). Data is in D1, email
goes through Resend. Sign-in, roles, audit, CRM, catalog, quotes, invoices,
content and the dashboard already exist: extend them instead of rebuilding.

## Pick the job

**Start a project**

```bash
npx degit aimantas/sistemele <folder> && cd <folder>
npm install && npm run setup && npm run dev   # http://localhost:5173/app, sign in as owner@example.com
```

Then adapt `sistemele.config.ts` (modules, locale, currency, business defaults,
and `site.mode: "internal"` for a tool without a public website) and
`src/worker/site/content.ts`, and continue as below.

**Change the code.** In a folder with `sistemele.config.ts`, `AGENTS.md` holds
the rules, the commands and a table that says which guide in `docs/` fits the
task. It overrides this skill.

**Run an installation without changing code.** Connect over MCP:
[references/mcp.md](references/mcp.md).

## Always true

- Money is integer cents; VAT and discounts are basis points (2100 = 21%).
- The server decides totals, stock, numbers, statuses and permissions.
- An issued invoice never changes: void it and issue a new one.
- No invented business facts: reviews, prices, stock, certifications.
- Remote commands (`--remote`, `wrangler deploy`, `wrangler secret put`, `npm run deploy`) change live data, so a person approves each one first.
