import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Runs the real script in a folder with only a Worker config and local values. */
function doctor({ vars = "", demoVars = "", devVars = "" }: { vars?: string; demoVars?: string; devVars?: string }): string {
  const dir = mkdtempSync(join(tmpdir(), "sistemele-doctor-"));
  try {
    mkdirSync(join(dir, "migrations"));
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
