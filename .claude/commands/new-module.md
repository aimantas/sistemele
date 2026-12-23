---
description: Build a new module end to end (tables, API, MCP tools, screens, tests)
argument-hint: <id> <Name> — <what it should do>
---

Build a new module: $ARGUMENTS

Design the main record as a list of fields and run `npm run module:new <id> "<Name>" "<fields>"` (types in docs/modules.md). It writes a working module; add what the script cannot know: rules between fields and statuses, roles, events, more tables, screens or public pages. It is finished when it meets the definition of done in AGENTS.md, with realistic but fictional demo data and a test for every rule you added.
