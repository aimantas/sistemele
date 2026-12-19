import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type { ClientModule } from "@/modules/types.client";
import type { Role, SessionUser } from "@/shared/auth";

// Browser code, loaded by path: it is typed with the DOM in tsconfig.app.json, which tests do not have.
const { AppShell } = import.meta.glob<{ AppShell: ComponentType }>("/src/app/shell/AppShell.tsx", { eager: true })["/src/app/shell/AppShell.tsx"]!;
const { clientModules } = import.meta.glob<{ clientModules: ClientModule[] }>("/src/modules/client.ts", { eager: true })["/src/modules/client.ts"]!;
const entries = clientModules.flatMap((module) => module.nav);

/** The shell as a signed-in person first gets it. The phone menu is closed; opened, it holds the same sidebar. */
function shell(role: Role): string {
  const user: SessionUser = { id: "usr_1", email: "ruta@example.com", name: "Rūta Kazlauskienė", role, via: "session" };
  const client = new QueryClient();
  client.setQueryData(["session"], { user });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/app/crm/leads"]}>
        <AppShell />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function sidebar(html: string): { header: string; list: string; footer: string } {
  const parts = /data-slot="sidebar-header"(.*)data-slot="sidebar-content"(.*)data-slot="sidebar-footer"(.*)<\/aside>/su.exec(html);
  return { header: parts?.[1] ?? "", list: parts?.[2] ?? "", footer: parts?.[3] ?? "" };
}

describe("admin shell", () => {
  it("starts with a skip link to the main content", () => {
    const html = shell("owner");
    const first = /<(?:a|button|input)\b.*?<\/(?:a|button)>/su.exec(html)?.[0];
    expect(first).toContain('href="#main"');
    expect(first).toContain("Skip to content");
    expect(html).toContain('<main id="main" tabindex="-1"');
  });

  it("scrolls only the navigation list, between search and the account controls", () => {
    const { header, list, footer } = sidebar(shell("owner"));
    expect(header).toContain("Search");
    expect(list).toMatch(/^ class="[^"]*\boverflow-y-auto\b/u);
    for (const item of entries) expect(list).toContain(`href="${item.to}"`);
    for (const control of ["Settings", "ruta@example.com", "Use dark mode", "Sign out", "Developer mode", "Design system"]) {
      expect(footer, control).toContain(control);
      expect(list, control).not.toContain(control);
    }
    // What does not scroll must not shrink either: that is how the search box once ended up 22px high.
    for (const part of [header, footer]) expect(part).toMatch(/^ class="[^"]*\bshrink-0\b/u);
  });

  it("shows members the same sidebar without the developer mode switch", () => {
    const { header, list, footer } = sidebar(shell("member"));
    expect(header).toContain("Search");
    expect(list).toContain("Dashboard");
    for (const control of ["Settings", "Use dark mode", "Sign out", "Design system"]) expect(footer).toContain(control);
    expect(footer).not.toContain("Developer mode");
  });

  it("gives every sidebar control 40px on phones", () => {
    const { header, list, footer } = sidebar(shell("owner"));
    const controls = [...(header + list + footer).matchAll(/<(?:a|button)\b[^>]*?class="([^"]*)"/gu)].map((match) => match[1]!.split(" "));
    expect(controls.length).toBeGreaterThan(entries.length);
    for (const classes of controls) expect(classes.some((name) => ["h-10", "min-h-10", "size-10"].includes(name)), classes.join(" ")).toBe(true);
  });

  it("opens the phone menu as a dialog", () => {
    const button = /<button\b[^>]*aria-label="Open menu"[^>]*>/u.exec(shell("owner"))?.[0];
    expect(button).toContain('aria-haspopup="dialog"');
    expect(button).toContain('aria-expanded="false"');
  });
});
