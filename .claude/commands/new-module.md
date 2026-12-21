---
description: Scaffold and fully implement a new Sistemėlė module
argument-hint: <id> <Name> — <what it should do>
---

Build a new module: $ARGUMENTS

1. Read AGENTS.md, docs/modules.md and the CRM reference module (`src/modules/crm/`).
2. Design the main record as a list of fields, then run `npm run module:new <id> "<Name>" "<fields>"` (types in docs/modules.md) and read what it wrote: it works as it is.
3. Adjust the migration if the design needs more than one table or a unique column, then run `npm run db:migrate`.
4. Add what the script cannot know: rules between fields and statuses, roles, events (new event types go to `src/modules/events.ts`), more screens or public pages. Use `@/app/ui` components.
5. Make the demo data in `seed/` realistic but fictional, and extend `tests/<id>.test.ts` with every rule you added.
6. Write `src/modules/<id>/README.md`.
7. Run `npm run check` and `npm run build`; fix everything.
8. Start the dev server (`.claude/launch.json`) and check the new screens at desktop and 375px width.
9. Report what was built and verified. Do not commit unless asked.
