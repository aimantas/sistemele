import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Coding agents follow these files literally, so a path, script or command
// that no longer exists sends them the wrong way. See docs/ai-agents.md.

const root = resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(resolve(root, file), "utf8");
const list = (dir: string) => readdirSync(resolve(root, dir)).filter((file) => file.endsWith(".md")).map((file) => `${dir}/${file}`);

const commands = list(".claude/commands");
const files = [
  "AGENTS.md",
  "CLAUDE.md",
  "DESIGN.md",
  "PRODUCT.md",
  "CONTRIBUTING.md",
  "skills/sistemele/SKILL.md",
  ...list("skills/sistemele/references"),
  ".agents/skills/improve/SKILL.md",
  ...commands,
  ...list("docs"),
];

const scripts = new Set(Object.keys((JSON.parse(read("package.json")) as { scripts: Record<string, string> }).scripts));

/** Heading ids as GitHub and /docs make them. */
const anchors = (markdown: string) =>
  new Set([...markdown.matchAll(/^#{1,6} (.+)$/gmu)].map((match) => match[1].toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, "").trim().replace(/ /gu, "-")));

describe("agent files", () => {
  it("name repository paths that exist", () => {
    const missing: string[] = [];
    for (const file of files) {
      for (const [, path] of read(file).matchAll(/`((?:src|docs|tests|migrations|seed|scripts|skills|website|public|\.claude|\.agents)\/[\w./@-]+)`/gu)) {
        // "bookings" is the example module in the guides; worktrees are made on demand.
        if (path.includes("bookings") || path.startsWith(".claude/worktrees")) continue;
        if (!existsSync(resolve(root, path))) missing.push(`${file}: ${path}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("link to files and headings that exist", () => {
    const broken: string[] = [];
    for (const file of files) {
      for (const [, target] of read(file).matchAll(/\]\((?!https?:|mailto:|\/)([^)\s]+)\)/gu)) {
        const [path, anchor] = target.split("#");
        const absolute = path ? resolve(root, dirname(file), path) : resolve(root, file);
        if (!existsSync(absolute)) broken.push(`${file}: ${target}`);
        else if (anchor && !anchors(readFileSync(absolute, "utf8")).has(anchor)) broken.push(`${file}: ${target}`);
      }
    }
    expect(broken).toEqual([]);
  });

  it("name npm scripts that exist", () => {
    const missing = files.flatMap((file) => [...read(file).matchAll(/npm run ([\w:-]+)/gu)].filter(([, name]) => !scripts.has(name)).map(([, name]) => `${file}: ${name}`));
    expect(missing).toEqual([]);
  });

  it("list every slash command in docs/ai-agents.md", () => {
    const documented = [...read("docs/ai-agents.md").matchAll(/^\| `\/([\w-]+)[^|]*\|/gmu)].map((match) => match[1]).sort();
    expect(documented).toEqual(commands.map((file) => file.replace(/^.*\/|\.md$/gu, "")).sort());
  });

  it("reach Claude Code and Codex from one copy", () => {
    for (const dir of [".claude/skills", ".agents/skills"]) {
      for (const skill of ["sistemele", "improve"]) expect(read(`${dir}/${skill}/SKILL.md`), `${dir}/${skill}`).toContain(`\nname: ${skill}\n`);
    }
  });

  it("keep AGENTS.md short enough to follow", () => {
    expect(read("AGENTS.md").split("\n").length).toBeLessThanOrEqual(120);
  });

  it("quote the same colours in DESIGN.md as the stylesheet", () => {
    const css = read("src/app/styles.css");
    const token = (selector: RegExp, name: string) => new RegExp(`--${name}: ([^;]+);`, "u").exec(selector.exec(css)?.[1] ?? "")?.[1];
    const colors = /^colors:\n((?: {2}.+\n)+)/mu.exec(read("DESIGN.md"))?.[1] ?? "";
    const entries = [...colors.matchAll(/^ {2}([\w-]+): "([^"]+)"$/gmu)];
    expect(entries.length).toBeGreaterThan(20);
    for (const [, name, value] of entries) {
      const dark = name.startsWith("dark-");
      expect(token(dark ? /\n\.dark \{([^}]*)\}/u : /:root,\s*\.light\s*\{([^}]*)\}/u, name.replace(/^dark-/u, "")), name).toBe(value);
    }
  });
});
