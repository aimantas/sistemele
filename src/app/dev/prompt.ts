import type { DevPage } from "@/modules/types.client";
import { REPOSITORY_URL } from "@/shared/project";

export interface PromptContext {
  page: DevPage;
  /** The module the page belongs to; undefined for core pages. */
  moduleId?: string;
  /** The address the person is looking at, e.g. "/app/crm/leads/ld_01…". */
  location: string;
}

/**
 * A complete brief for a coding agent (Claude Code, Codex, Cursor …) working
 * in the repository: where to start, which page and files, and the task. The
 * rules and checks stay in AGENTS.md, so the brief cannot contradict them.
 */
export function agentPrompt(task: string, context: PromptContext): string {
  const { page, moduleId, location } = context;
  const readme = moduleId ? ` and src/modules/${moduleId}/README.md` : "";
  return [
    `You are working in the Sistemėlė repository (${REPOSITORY_URL}), a starter kit and admin panel on Cloudflare Workers.`,
    `Read AGENTS.md first${readme}. Reuse what exists before writing new code.`,
    "",
    `Page: ${page.title} (${location})`,
    `What it is: ${page.summary}`,
    "Files:",
    ...page.files.map((file) => `- ${file.path}: ${file.note}`),
    ...(page.tools?.length ? [`MCP tools for this page: ${page.tools.join(", ")}`] : []),
    "",
    `Task: ${task.trim()}`,
    "",
    "The non-negotiables and the definition of done in AGENTS.md apply, npm run check and npm run build included.",
    "Finish with a short report: what changed, which files, and what you verified and how.",
  ].join("\n");
}

/** A prefilled "new issue" link for feedback on a page. */
export function issueUrl(text: string, context: PromptContext): string {
  const title = `${context.page.title}: ${text.trim().split("\n")[0].slice(0, 80)}`;
  const body = [`Page: ${context.page.title} (${context.location})`, "", text.trim(), "", "Files:", ...context.page.files.map((file) => `- \`${file.path}\``)].join("\n");
  return `${REPOSITORY_URL}/issues/new?${new URLSearchParams({ title, body }).toString()}`;
}
