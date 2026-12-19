---
description: Add an MCP tool backed by a module service
argument-hint: <module> <what the tool does>
---

Add an MCP tool: $ARGUMENTS

1. Read `src/modules/<module>/server/service.ts` and `tools.ts`. Reuse an existing service function or add one (Zod validation, `ctx.requireRole`, `ctx.audit` on writes).
2. Add `defineTool({ name: "<module>_<verb>_<noun>", title, description, input, readOnly?, destructive?, idempotent?, openWorld?, minRole?, run })`. The description tells an agent what it does, when to use it, units (cents, bps, YYYY-MM-DD) and the return shape. End it with `VISITOR_TEXT` when the result can hold text typed on the website.
3. Set the hints from what the service really does. A read is `readOnly: true`. A write says `destructive: true` (it cannot be taken back, or it deletes, voids or revokes) or `destructive: false`; add `idempotent: true` when repeating it leaves the same result. Add `openWorld: true` when the call emails, calls another service or changes the public website.
4. Test in `tests/<module>.test.ts`: `tools/list` includes it, `tools/call` works, invalid input returns `isError`. `tests/mcp.test.ts` checks the hints of every tool.
5. `npm run check`. Update the module README tool list.
