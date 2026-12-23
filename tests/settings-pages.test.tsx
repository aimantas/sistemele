import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mcpSetup } from "@/app/lib/mcp-setup";
import { defaultBranding } from "@/shared/branding";

// There is no browser here: the pages render once from primed data, and the
// tests read what a phone would show from the classes that hide the rest.

type Pages = Record<string, ComponentType>;
// Globs, not imports: the pages need browser types, which the tests' tsconfig leaves out.
const pages = import.meta.glob<Pages>(["/src/app/pages/SettingsPages.tsx", "/src/app/pages/BrandSettingsPage.tsx"], { eager: true });
const { SettingsLayout, TeamSettingsPage, ApiSettingsPage, EmailSettingsPage, AuditSettingsPage } = pages["/src/app/pages/SettingsPages.tsx"];
const { BrandSettingsPage } = pages["/src/app/pages/BrandSettingsPage.tsx"];
const { edgeFades } = import.meta.glob<{ edgeFades: (strip: { scrollLeft: number; clientWidth: number; scrollWidth: number }) => { start: number; end: number } }>("/src/app/components/ScrollTabs.tsx", { eager: true })["/src/app/components/ScrollTabs.tsx"];

const owner = { id: "usr_owner", email: "owner@example.com", name: "Owner", role: "owner" };

function render(Page: ComponentType, data: Array<[queryKey: unknown[], value: unknown]>): string {
  const client = new QueryClient();
  client.setQueryData(["session"], { user: owner });
  for (const [key, value] of data) client.setQueryData(key, value);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Page />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/** Each table row as the text of the cells a phone shows: those not hidden below `md`. */
const phoneRows = (html: string) =>
  [...html.matchAll(/<tr[^>]*>(.*?)<\/tr>/gs)].map(([, row]) =>
    [...row.matchAll(/<t[hd][^>]*class="([^"]*)"[^>]*>(.*?)<\/t[hd]>/gs)]
      .filter(([, classes]) => !classes.split(" ").includes("hidden"))
      .map(([, , cell]) => cell.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()),
  );

afterEach(() => vi.unstubAllGlobals());

describe("settings tables on a phone", () => {
  it("Team keeps a person, their role and Disable on screen together", () => {
    const people = [
      { ...owner, status: "active", lastLoginAt: new Date().toISOString() },
      { id: "usr_rasa", email: "rasa@example.com", name: "Rasa", role: "member", status: "active", lastLoginAt: null },
    ];
    const [head, me, rasa] = phoneRows(render(TeamSettingsPage, [[["users"], { items: people }]]));
    expect(head).toEqual(["Person", "Access"]);
    expect(me).toEqual([expect.stringMatching(/^Owner owner@example\.com Last sign-in /), "You"]);
    expect(rasa).toEqual([expect.stringMatching(/^Rasa rasa@example\.com Has not signed in yet .*member/), "Disable"]);
  });

  it("Email shows who it went to and when under the subject", () => {
    const item = { id: "eml_1", to: "rasa@example.com", subject: "Quote Q-1", template: "quotes.sent", status: "failed", error: "Domain not verified", createdAt: "2026-03-02T09:00:00.000Z" };
    const [head, row] = phoneRows(render(EmailSettingsPage, [[["email-log"], { items: [item] }]]));
    expect(head).toEqual(["Subject", "Status"]);
    expect(row).toEqual([expect.stringMatching(/^Quote Q-1 .*2026.* · rasa@example\.com quotes\.sent Domain not verified$/), "failed"]);
  });

  it("Audit log shows who and when under what happened", () => {
    const item = { id: "aud_1", actor: "Rasa", actorId: "usr_rasa", channel: "dashboard", token: null, action: "user.updated", entityType: "user", entityId: "usr_jonas", summary: "Updated jonas@example.com", createdAt: "2026-03-02T09:00:00.000Z" };
    const byAgent = { ...item, id: "aud_2", channel: "mcp", token: { id: "tok_1", name: "Claude on my laptop" } };
    const old = { ...item, id: "aud_3", channel: null };
    const [head, person, agent, before] = phoneRows(render(AuditSettingsPage, [[["audit", { by: "", tokenId: "" }], { items: [item, byAgent, old] }]]));
    expect(head).toEqual(["What"]);
    expect(person).toEqual([expect.stringMatching(/^Updated jonas@example\.com .*2026.* · Rasa user\.updated$/)]);
    expect(agent).toEqual([expect.stringMatching(/ · Rasa Claude on my laptop · MCP user\.updated$/)]);
    expect(before).toEqual(person);
  });
});

describe("agent setup", () => {
  it("puts a new token in both the config and the command", () => {
    const { config, command } = mcpSetup("https://shop.example", "sk_new");
    expect(JSON.parse(config)).toEqual({ mcpServers: { sistemele: { type: "http", url: "https://shop.example/mcp", headers: { Authorization: "Bearer sk_new" } } } });
    expect(command).toBe('claude mcp add --transport http sistemele https://shop.example/mcp --header "Authorization: Bearer sk_new"');
  });

  it("shows where the token goes before there is one", () => {
    const { config, command } = mcpSetup("https://shop.example", null);
    expect(config).toContain("Bearer sk_…");
    expect(command).toContain("Bearer sk_…");
  });

  it("has a Copy button on each, and wraps long lines on a phone", () => {
    vi.stubGlobal("window", { location: { origin: "https://shop.example" } });
    const html = render(ApiSettingsPage, [[["api-tokens"], { items: [] }]]);
    expect(html).toContain('aria-label="Copy MCP config"');
    expect(html).toContain('aria-label="Copy Claude Code command"');
    const blocks = [...html.matchAll(/<pre class="([^"]*)"/g)].map(([, classes]) => classes.split(" "));
    expect(blocks).toHaveLength(2);
    for (const classes of blocks) expect(classes).toEqual(expect.arrayContaining(["whitespace-pre-wrap", "wrap-anywhere"]));
  });
});

describe("settings tabs", () => {
  it("leave room for the focus ring, which a scrolling row cuts off", () => {
    const nav = /<nav aria-label="Settings"[^>]*><div class="([^"]*)"[^>]*><div class="([^"]*)"/.exec(render(SettingsLayout, []));
    expect(nav?.[1].split(" ")).toContain("overflow-x-auto");
    // The ring sticks out 4px: 2px wide, 2px away from the tab (styles.css).
    expect(nav?.[2].split(" ")).toContain("p-1");
  });

  it("fade only at an edge that hides more tabs", () => {
    const strip = { clientWidth: 366, scrollWidth: 652 };
    expect(edgeFades({ ...strip, scrollLeft: 0 })).toEqual({ start: 0, end: 40 });
    expect(edgeFades({ ...strip, scrollLeft: 120 })).toEqual({ start: 40, end: 40 });
    expect(edgeFades({ ...strip, scrollLeft: 286 })).toEqual({ start: 40, end: 0 });
    // Everything fits, and the bounce past the edge on a phone.
    expect(edgeFades({ clientWidth: 652, scrollWidth: 652, scrollLeft: 0 })).toEqual({ start: 0, end: 0 });
    expect(edgeFades({ ...strip, scrollLeft: -30 })).toEqual({ start: 0, end: 40 });
  });
});

describe("brand preview", () => {
  it("stays in the light tokens, with the brand being edited, whatever the theme", () => {
    const html = render(BrandSettingsPage, [[["settings", "branding"], { branding: { ...defaultBranding, brandColor: "#a3472b", corners: "sharp" }, logoUrl: null }]]);
    const preview = /<aside[^>]*>.*?<div class="([^"]*)" style="([^"]*)">/s.exec(html);
    expect(preview?.[1].split(" ")).toEqual(expect.arrayContaining(["light", "bg-background", "text-foreground"]));
    expect(preview?.[2]).toContain("--primary:#a3472b");
    expect(preview?.[2]).toContain("--radius:0.25rem");
  });
});
