---
name: improve
description: Runs an improvement round on this Sistemėlė repository. Subagents build several small items in parallel, each measured before and after, and the result is one pull request. Use only when asked for an improvement round or to keep improving the kit.
metadata:
  internal: true
---

# Improvement round

Ship one pull request with about six small improvements and the numbers that
prove them. Text after the skill name sets a topic or another number of items.

Running this approves your own worktrees and branches, commits, pushes, one pull
request and screenshots on `pr-screenshots`. It does not approve merging, force
pushes, the remote commands `AGENTS.md` lists, or touching branches, worktrees
and uncommitted work you did not make.

## 1. Choose and measure

- `git fetch origin` and start everything from that `origin/main` commit. The
  open checkout may be old.
- Finish an open `improve/` pull request that has a conflict, a failing check or
  a comment first. If two wait for review, report them and stop.
- Pick in this order: a failing check or build on `main`, finished local branches
  with no pull request and no commit in the last day, open Must items in
  `docs/roadmap.md`, then Should.
- Confirm each item in the code. Choose items that touch different files, and cut
  a large one down to a part that is useful alone. A new table, module, runtime
  dependency or paid service goes in the report as a proposal instead.
- Record a before value for each item, seen on `main`: a request that wrongly
  returns 200, rows found, clicks, milliseconds, pixels of overflow. If you cannot
  measure an item, pick another.
- Record the project's numbers: Must and Should items done, tests passing, main
  JavaScript bundle (gzip), `npm audit` findings.

## 2. Build in parallel

Start one subagent per item, all at once, each in its own worktree under
`.claude/worktrees/` at that commit and with its own dev server port. Its brief
has the item, the before value, the files it owns, a migration number if it needs
one, and the definition of done in `AGENTS.md`. It writes the failing test first,
runs only the tests it affects, and returns one commit and the after value.

Only you edit `CHANGELOG.md`, `docs/roadmap.md`, `AGENTS.md` and `package.json`,
because parallel edits there always conflict. Builders send you their lines.

## 3. Combine and prove

- Put the items on `improve/<date>-<topic>`, one commit each, so any of them can
  be reverted alone.
- Give fresh reviewers up to three items each, with only the item and its diff.
  Fix what you can confirm.
- Run `npm run check` and `npm run build` on the combined branch. Take every after
  value again there, the same way as the before value.
- Drop an item that is not measurably better. Four proven beat six claimed.

## 4. Ship

The pull request opens with a table (item, before, after, how it was measured) and
the project's numbers before and after. Then known gaps, checks, and before and
after screenshots of changed screens. Tick the roadmap items that are complete,
update its counts and `CHANGELOG.md`, correct any instruction that misled you, and
remove the worktrees you made.

Report in ten lines at most: the table, the link, what you dropped and why, and
what the next round should take.
