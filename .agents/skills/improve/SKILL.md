---
name: improve
description: Runs one improvement cycle on this Sistemėlė repository, from choosing the most valuable open item to one verified pull request. Use only when asked for an improvement cycle or to keep improving the kit.
metadata:
  internal: true
---

# One improvement cycle

Deliver one pull request that makes the kit more correct, safer, or easier to
build on for people and agents. A small change that is proven beats a large one
that is not. Text given after the skill name narrows the choice to that topic.

## What this run may do

Running this skill approves: a worktree and a branch of your own, commits on it,
pushing that branch, one pull request, and adding screenshots to the
`pr-screenshots` branch.

It does not approve merging, auto-merge, force pushes, the remote commands that
`AGENTS.md` lists, or changing branches and worktrees you did not make. For
those, stop and say what you need.

## 1. Start clean

`git fetch origin`, then work in a new worktree under `.claude/worktrees/`, on a
branch `improve/<item>` from `origin/main`. Run `npm ci` and `npm run setup`
there. Leave uncommitted work in other checkouts as it is.

## 2. Choose one item

Take the first that applies:

1. An open `improve/` pull request has a failing check, a conflict or an
   unanswered review comment. Finish it.
2. Three `improve/` pull requests are open and wait only for review. Start
   nothing, report them and stop.
3. `npm run check` or `npm run build` fails on `origin/main`. Fix it.
4. A local branch holds finished commits that are not on `origin/main` and have
   no pull request. Bring them onto your own branch, then review and prove them
   as your own work. Skip a branch with a commit from the last day: someone may
   be on it.
5. `docs/roadmap.md` has an open Must item, then an open Should item. Prefer
   what prevents wrong results, lost work or unsafe access, then the smaller one.
6. Nothing fits. Review one module or guide against the code and add what you
   confirmed to the roadmap. That is the pull request.

Skip an item that another branch or pull request covers. An item that needs a
new table, module, runtime dependency or paid service needs the owner's
agreement: without it, put a short proposal in the report and take the next one.

## 3. Build it

- Check the item against the code first. Roadmap lines are claims, and some are
  already done: tick those with the pull request that did them and choose again.
- For a defect, write the test that fails, then fix the cause.
- Complete the item everywhere it shows: API, screen, MCP tool, docs. Leave
  unrelated code alone and add what you noticed to the roadmap.

## 4. Prove it

- The definition of done in `AGENTS.md` is met.
- The new test fails without your change.
- You used the real thing in `npm run dev`: the screen, the API call or a call
  to `/mcp`. A changed screen has before and after screenshots.
- A reader who has only the item and the diff (a subagent or a fresh session)
  looked for bugs, broken non-negotiables and missing cases. Fix what you can
  confirm.

## 5. Ship it

- The pull request says what was wrong, what changed, known gaps and the checks
  you ran with their results. Link screenshots by commit.
- Once it has a number, tick the roadmap item with the link, update the counts
  at the top, and add a line under Unreleased in `CHANGELOG.md`.
- If an instruction in this repository was wrong or slowed you down, correct it
  in the same pull request. Prefer a test or a `npm run doctor` check to a new rule.

If you are blocked, open no pull request for unfinished work. Keep the branch
and say what blocks it.

## Report

At most ten lines: the item and why it came first, the pull request link, what
you verified, what you could not, and what the next cycle should take.
