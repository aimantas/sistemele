---
description: Audit the public site against docs/seo.md
---

Audit the public pages against docs/seo.md with the dev server running: every `site` route in `src/worker/site/pages.tsx` and the modules' `server/routes.ts`, one example of each dynamic page, and `/sitemap.xml`, `/robots.txt` and `/llms.txt`. Check what the server really returns, including the Markdown version.

Report the findings by priority, each with file:line and the fix. Change nothing until the user picks.
