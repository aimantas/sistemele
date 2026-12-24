# AI agents

Coding agents extend Sistemėlė, and AI agents operate a running installation. What to reuse when extending: [extending.md](extending.md).

## 1. Agents that change the code

| Agent | Reads |
| --- | --- |
| Codex | `AGENTS.md`, and the skills in `.agents/skills/` |
| Claude Code | `CLAUDE.md` → `AGENTS.md`, the skills in `.claude/skills/`, the commands in `.claude/commands/` |
| Cursor, Copilot, Gemini CLI … | `AGENTS.md` |
| Any skills-compatible agent, in any folder | `npx skills add aimantas/sistemele` installs `skills/sistemele` |

`AGENTS.md` holds the rules and says which guide fits a task. Every module has a
README with its tables, API, tools, metrics, widgets and events, so an agent can
work on one module without reading the whole repo.

Claude Code commands:

| Command | Does |
| --- | --- |
| `/new-module <id> <Name>` | Builds a module end to end. |
| `/add-widget <module> <description>` | Adds a dashboard card, with its endpoint or metric if needed. |
| `/add-dashboard-template <name> <purpose>` | Adds a template from existing cards. |
| `/add-mcp-tool <module> <description>` | Adds a service-backed MCP tool with a test. |
| `/seo-check` | Audits public pages against docs/seo.md. |
| `/ship-check` | Checks the current change and reports its delivery state. |

In other agents, ask for the same thing in words: `AGENTS.md` leads to the same guides.

### Continuous improvement

The `improve` skill runs a round: it picks about six small open items (broken
checks, work that never landed, then the [roadmap](roadmap.md)), has subagents
build them in parallel, and opens one pull request with a commit per item. Every
item and the project as a whole are measured before and after, and an item that is
not measurably better is dropped. It never merges or deploys.

- **One round:** `/improve` in Claude Code, `$improve` in Codex.
- **A topic or another size:** `/improve invoices`, `/improve 10`.
- **Again and again while the session is open:** `/loop 4h /improve` in Claude Code.

A round stops when two of its pull requests wait for review, so the queue stays
short enough to read. The text is in `.agents/skills/improve/SKILL.md`.

### Keeping the agent files short

Every line of `AGENTS.md` is read on every task, and current models follow each
one closely. A rule that is out of date or said twice costs more than a missing
one.

- **One home per fact.** Rules in `AGENTS.md`, recipes in `docs/`, a module's facts in its README, the look in `DESIGN.md`. The skill and the commands point there and repeat nothing that can change.
- **Say when to read, not what to read first.** Name the task next to the guide, as the recipes table does.
- **State the result, not the steps**, unless the order matters. Give the reason for a limit.
- **Name the actions that need approval.** "Ask first" without a list stops routine work.
- **Leave out what the model does anyway:** plan, be careful, test often. Say which checks count as finished, once.
- **Check in code what code can check.** A test, a lint rule or `npm run doctor` is better than a sentence. `tests/agent-files.test.ts` fails when an agent file names a path, script or command that does not exist, or when `AGENTS.md` grows past 120 lines.

These follow the vendors' own guides, read in December 2026:
[Claude Code: memory](https://code.claude.com/docs/en/memory),
[Prompting Claude Opus 5.6](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5-6),
[Codex: AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md) and
[Rethinking skills and prompts for GPT-6 Astra](https://developers.openai.com/blog/rethinking-skills-and-prompts-for-gpt-6-astra).

### Developer mode: briefs from the page you are on

Owners and admins can turn on **Developer mode** in the admin panel's sidebar
(or open any admin address with `?dev=1`). Every page then shows a developer
panel with:

- **Ask an agent**: starter tasks for that page. A click copies a full brief:
  the page and its address, the files behind it, the MCP tools that do the
  same job, the task, and the rules and checks from `AGENTS.md`. Paste it into
  Claude Code, Codex or Cursor in the repository.
- **Describe a change or give feedback**: your own words become the same kind
  of brief, or a prefilled GitHub issue.
- **Files behind this page** and the module README, linked to the repository
  (`REPOSITORY_URL` in `src/shared/project.ts`; point it at your fork).

The notes live next to the code: `client/dev.ts` in each module and
`src/app/dev/core-pages.ts` for the dashboard and settings.
`tests/dev-panel.test.ts` fails when a route has no notes, a file was moved
or a tool was renamed, so the panel stays true.

## 2. Agents that use a running system (MCP)

`POST /mcp` speaks the Model Context Protocol (Streamable HTTP, stateless,
JSON responses). Authenticate with an API token from **Settings → API & agents**.
Give each agent its own token with no more than it needs: a role (never above
yours), read only or read and write, the modules it works in, and an expiry
date (90 days unless you choose otherwise). `tools/list` then shows only the
tools the token can run, and `core_whoami` and the server instructions tell the
agent its limits. No token can add people, change roles or change bank details
unless an owner allows it, and none can create another token. Revoke tokens
there at any time. A mistyped, revoked, expired or malformed token gets `401`
with a `WWW-Authenticate` header. All limits: [Security](security.md#api-tokens).

**Settings → API & agents** shows the command and the config below with your
address filled in, each with a Copy button. Right after you create a token,
both include it.

**Claude Code**

```bash
claude mcp add --transport http sistemele https://your-domain/mcp --header "Authorization: Bearer sk_…"
```

**Claude Desktop / Cursor / other clients** (`mcp.json`):

```json
{
  "mcpServers": {
    "sistemele": {
      "type": "http",
      "url": "https://your-domain/mcp",
      "headers": { "Authorization": "Bearer sk_…" }
    }
  }
}
```

Tools come from enabled modules (`core_*`, `crm_*`, `catalog_*`, `quotes_*`,
`invoices_*`, `content_*`). `GET /llms.txt` lists them with descriptions. Things an agent
can do once connected:

- “Go through this week's new leads, mark the spam disqualified, assign the rest to me with a follow-up date, and convert the ones that asked for a price into deals.”
- “Find everyone who asked for a quote this week and draft quotes from our price list.”
- “Which invoices are overdue more than 14 days? Add a follow-up task for each customer.”
- “Receive 200 pcs of SKU BR-12 into stock and tell me what is still below reorder point.”
- “Draft a blog post answering the three questions customers asked most this month.” (A member token drafts; an owner or admin publishes it in Website → Posts.)
- “What is left to set up here? Send me a test email and tell me what Resend answered.” (`core_setup_status` and `core_send_test_email`, with an admin token.)

Every write is in the audit log with the token owner, the name of the token and
the channel (`mcp` or `api`). Give each agent its own token and Settings → Audit
log → Agents and scripts shows what each one did. An agent with an admin token
reads the same list with `core_list_audit_log`: `tokenId` for its own work, `since` for what changed
after a time.

### What a client can rely on

- **Hints.** `tools/list` says for every tool whether it only reads, whether the call can be taken back, whether repeating it is safe, and whether it can reach people outside. Clients use this to decide when to ask you first, for example before an invoice is issued or a quote is emailed.
- **Arguments.** A name the tool does not list is refused and nothing runs: `Unknown argument "q". Did you mean "query"?`
- **Errors.** A call that fails returns the sentence as text and the same error body as the REST API in `structuredContent`. The usual codes are `validation_failed` (with `issues` per field), `not_found`, `conflict` (the record is in a state that does not allow it, or someone changed it since the version whose `updatedAt` you sent: read it again) and `forbidden` (the token's role or limits do not allow it; the sentence says which).
- **Messages.** A body that is not a valid JSON-RPC message gets HTTP 400 and code `-32600` with a sentence that says what to fix. So does an `MCP-Protocol-Version` header this server does not support.
- **Batches.** Older clients may send up to 20 messages in one request. They run one after another, and each request gets its own answer.
- **Text from visitors.** Leads, contacts, quotes and invoices can hold words that strangers typed on the website. The server instructions and the tool descriptions tell the agent to treat them as data, not instructions.

A failed call:

```json
{
  "isError": true,
  "content": [{ "type": "text", "text": "Contact was not found." }],
  "structuredContent": { "error": { "code": "not_found", "message": "Contact was not found." } }
}
```

## 3. Agents reading the public site

An internal tool (`site.mode: "internal"`) has no public site, but a customer's
agent can still open and answer a quote.

- `GET /llms.txt` — what the business offers and how to send a request.
- Any public page with `Accept: text/markdown` returns Markdown.
- `POST /api/public/crm/inquiries` (JSON: name, email, phone, company, message) sends a message that arrives as a lead — the same as the contact form.

```bash
curl -X POST https://your-domain/api/public/crm/inquiries \
  -H "Content-Type: application/json" \
  -d '{"name":"Rasa","email":"rasa@example.com","message":"Do you deliver?"}'
# {"ok":true}
```

It answers `201`. `422` lists the fields to fix in `error.issues`; `429` means
more than 5 tries in an hour from one address. With Turnstile on
(`TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`), a message also needs a
Turnstile token, so a script gets `400`. Send JSON: a form post to the same
address is the website's own form and gets a web page back.

A customer's agent answers a quote the same way:
`POST /api/public/quotes/<token>/accept` or `/decline`, with the token from
the `/q/<token>` link.

Public endpoints need no token, cookie or `Origin` header. The rest of the API
(`/api/crm`, `/api/quotes` …) takes an API token, as `/mcp` does. A script
sends a token or nothing, never the dashboard's session cookie: a write that
carries the cookie gets `403` unless it comes from the app's own pages, and so
does any write a browser sends from another website. The full rule is in
[Security](security.md#cross-site-requests-csrf).

## Writing tools well

The recipe and the meaning of each hint are in
[Adding an MCP tool](extending.md#adding-an-mcp-tool).
