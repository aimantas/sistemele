---
description: Check that the current change is ready and report its exact state
---

Check the current change against the definition of done in AGENTS.md: `npm run check`, `npm run build`, `git diff --check`, and the browser at desktop and 375px width if a screen changed. Look through `git status` and the diff for unrelated files and secrets.

Report what passed, what failed (with the output) and the state reached: uncommitted, committed, pushed, deployed or verified. This is a check: do not commit, push or deploy.
