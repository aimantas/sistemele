# Testing

```bash
npm test            # all tests once
npm run test:watch  # watch mode
```

Tests run in Node with Vitest. `tests/helpers.ts` starts Miniflare with an
in-memory D1, applies every file in `migrations/`, and calls the real Hono app
(`createApp(serverModules)`) with real bindings. No mocks of our own code.

```ts
import { afterAll, beforeAll, expect, it } from "vitest";
import { createTestApp, json, type TestApp } from "./helpers";

let t: TestApp;
let owner: string;
beforeAll(async () => {
  t = await createTestApp();
  owner = await t.signIn();          // real magic-link flow, returns the cookie
});
afterAll(() => t.dispose());

it("creates a contact", async () => {
  const response = await t.request("/api/crm/contacts", { method: "POST", cookie: owner, json: { name: "Acme" } });
  expect(response.status).toBe(201);
});
```

Helpers: `t.request(path, { method, json, cookie, token, browser, headers })`,
`t.signIn(email?)`, `t.createToken(cookie, role)`, `t.settle()` (await
`waitUntil` work such as emails), `addUser(t, email, role)`, direct SQL via `t.db`.

A request without a cookie is a script's: like curl or an agent, it sends no
`Origin`. Add `browser: true` when the test means a page of the site, such as
the contact form or the sign-in page. A request with a cookie counts as a
browser; `browser: false` makes it a script that replays the cookie.

The test app has a website whatever your config says. Pass
`createTestApp({ siteMode: "internal" })` to test without one
(`tests/site-mode.test.ts`).

To call services or emit events directly:

```ts
import { createModuleContext } from "@/worker/context";
import { serverModules } from "@/modules/server";
const ctx = createModuleContext({ env: t.env, user: { id, email, name, role: "owner", via: "session" }, modules: serverModules });
await ctx.emit("invoice.issued", { … });
```

Races: a write that depends on something read earlier repeats that check in its
SQL. `raceBeforeWrite(ctx, between)` proves it: the context it returns runs
`between` once, right before the service's first `db.run` or `db.batch`.

```ts
const late = raceBeforeWrite(ctx, () => t.request(`/api/quotes/${id}/send`, { method: "POST", cookie: owner, json: {} }));
await expect(updateQuote(late, id, { lines })).rejects.toMatchObject({ status: 409 });
```

What to test for a module: validation messages (422 with field paths), role
checks (401/403), state rules (409), money totals computed on the server,
events and their side effects, public endpoints (rate limits, unknown tokens),
MCP `tools/list` includes the module's tools. `tests/mcp.test.ts` checks the
hints and the input schema of every tool, new ones included.

Event retries: `processDeliveries(t.env, modules)` from
`@/worker/events/process` runs what the Cron Trigger runs; set
`event_deliveries.next_attempt_at` to the past to make a delivery due
(`tests/events.test.ts`).
