import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Runs the real script in a folder with only a Worker config and local values. */
function doctor({ vars = "", demoVars = "", devVars = "", migrations = [] }: { vars?: string; demoVars?: string; devVars?: string; migrations?: string[] }): string {
  const dir = mkdtempSync(join(tmpdir(), "sistemele-doctor-"));
  try {
    mkdirSync(join(dir, "migrations"));
    for (const name of migrations) writeFileSync(join(dir, "migrations", name), "");
    writeFileSync(join(dir, "wrangler.jsonc"), `{\n  "vars": {\n    ${vars}\n  },\n  "env": { "demo": { "vars": {\n    ${demoVars}\n  } } }\n}\n`);
    writeFileSync(join(dir, ".dev.vars.example"), "ADMIN_EMAILS=owner@example.com\n");
    writeFileSync(join(dir, ".dev.vars"), devVars);
    return execFileSync(process.execPath, [join(process.cwd(), "scripts/doctor.mjs")], { cwd: dir, encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const SITE_VAR = '"TURNSTILE_SITE_KEY": "site-key"';

describe("npm run doctor", () => {
  it("fails on two migrations with one number, and only mentions a missing one", () => {
    expect(doctor({ migrations: ["0001_core.sql", "0002_crm.sql"] })).not.toMatch(/number|No migration/u);
    const gap = doctor({ migrations: ["0001_core.sql", "0003_crm.sql", "0004_catalog.sql"] });
    expect(gap.match(/No migration \d+/gu)).toEqual(["No migration 0002"]);
    expect(gap).toContain("warn  No migration 0002 before 0003_crm.sql");
    // It exits with 1, and says why.
    expect(() => doctor({ migrations: ["0001_core.sql", "0002_crm.sql", "0002_bookings.sql"] })).toThrow(expect.objectContaining({ status: 1, stdout: expect.stringContaining("0002_bookings.sql and 0002_crm.sql have the same number") }));
  });

  it("warns when only one Turnstile key is set, without printing it", () => {
    const secretOnly = doctor({ vars: '"TURNSTILE_SITE_KEY": ""', demoVars: SITE_VAR, devVars: 'TURNSTILE_SECRET_KEY="secret-value"\n' });
    expect(secretOnly).toContain("warn  TURNSTILE_SECRET_KEY is set without TURNSTILE_SITE_KEY");
    expect(secretOnly).not.toContain("secret-value");

    expect(doctor({ vars: SITE_VAR, devVars: "TURNSTILE_SECRET_KEY=\nDEMO_MODE=1\n" })).toContain("warn  TURNSTILE_SITE_KEY is set, but .dev.vars has no TURNSTILE_SECRET_KEY");
    // A local value wins over vars, as it does in wrangler.
    expect(doctor({ vars: SITE_VAR, devVars: "TURNSTILE_SITE_KEY=\nTURNSTILE_SECRET_KEY=secret-value\n" })).toContain("TURNSTILE_SECRET_KEY is set without");
  });

  it("says nothing when both keys are set, or neither", () => {
    expect(doctor({ vars: SITE_VAR, devVars: "TURNSTILE_SECRET_KEY=secret-value\n" })).not.toContain("TURNSTILE");
    expect(doctor({ vars: `// ${SITE_VAR}`, devVars: "# TURNSTILE_SITE_KEY=\nTURNSTILE_SECRET_KEY= # optional\n" })).not.toContain("TURNSTILE");
  });
});
