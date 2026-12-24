import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EMAIL_STATES } from "@/shared/email";

/** Runs the real script in a folder with only a Worker config, local values and the words for email. */
function doctor({ vars = "", demoVars = "", devVars = "", migrations = [], config = "" }: { vars?: string; demoVars?: string; devVars?: string; migrations?: string[]; config?: string }): string {
  const dir = mkdtempSync(join(tmpdir(), "sistemele-doctor-"));
  try {
    mkdirSync(join(dir, "migrations"));
    for (const name of migrations) writeFileSync(join(dir, "migrations", name), "");
    mkdirSync(join(dir, "src/shared"), { recursive: true });
    copyFileSync(join(process.cwd(), "src/shared/email.ts"), join(dir, "src/shared/email.ts"));
    writeFileSync(join(dir, "wrangler.jsonc"), `{\n  "vars": {\n    ${vars}\n  },\n  "env": { "demo": { "vars": {\n    ${demoVars}\n  } } }\n}\n`);
    writeFileSync(join(dir, "sistemele.config.ts"), config);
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

  it("warns when quotes and invoices start with the same prefix", () => {
    const prefixes = (invoice: string, quote: string) => doctor({ config: `export const config = { business: { invoicePrefix: "${invoice}", quotePrefix: "${quote}" } };` });
    expect(prefixes("INV", "Q")).not.toContain("Prefix");
    for (const quote of ["INV", "in v"]) expect(prefixes("INV", quote)).toContain("warn  invoicePrefix and quotePrefix in sistemele.config.ts are the same");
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

  it("says whether email reaches people, in the words of the app and without the key", () => {
    const { not_connected: none, test_sender: test, ready } = EMAIL_STATES;
    const shipped = '"EMAIL_FROM": "Sistemėlė <onboarding@resend.dev>"';
    const own = '"EMAIL_FROM": "Acme <office@acme.test>"';
    const key = "RESEND_API_KEY=secret-value\n";

    // An empty key is empty, whatever the next line says.
    const fresh = doctor({ vars: shipped, devVars: "RESEND_API_KEY=\nDEMO_MODE=1\n" });
    expect(fresh).toContain("ok    Email on this computer: Not connected. The terminal prints it instead.");
    expect(fresh).toContain(`warn  Email when deployed: ${test.label}. ${test.text}`);

    const withKey = doctor({ vars: shipped, devVars: key });
    expect(withKey).toContain(`ok    Email on this computer: ${test.label}. ${test.text}`);
    expect(withKey).not.toContain("secret-value");

    const ownSender = doctor({ vars: own, devVars: key });
    expect(ownSender).toContain(`ok    Email on this computer: ${ready.label}. ${ready.text}`);
    expect(ownSender).toContain("ok    Email when deployed: from Acme <office@acme.test>. Settings → Email there shows whether the key is set.");
    expect(doctor({ vars: own, devVars: `${key}EMAIL_FROM=Sistemele <onboarding@resend.dev>\n` })).toContain(`Email on this computer: ${test.label}.`);

    // The sender of the demo is not yours.
    expect(doctor({ demoVars: own })).toContain(`warn  Email when deployed: ${none.label}. ${none.text}`);
  });
});
