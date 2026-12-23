import { execFile, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "..");
const require = createRequire(import.meta.url);

/**
 * A copy of the kit to run the real script in. Inside the repository, so its
 * packages are found, and in a folder git, ESLint and the tests skip.
 */
let copy: string;
beforeAll(() => {
  mkdirSync(join(root, ".wrangler"), { recursive: true });
  copy = mkdtempSync(join(root, ".wrangler/new-module-"));
  for (const path of ["src", "scripts", "migrations", "seed", "docs", "skills", "tests", "AGENTS.md", "DESIGN.md", "package.json", "sistemele.config.ts", "tsconfig.json", "tsconfig.app.json", "tsconfig.worker.json", "tsconfig.node.json", "vite.config.ts", "vitest.config.ts", "eslint.config.js"]) {
    if (existsSync(join(root, path))) cpSync(join(root, path), join(copy, path), { recursive: true });
  }
});
afterAll(() => rmSync(copy, { recursive: true, force: true }));

const make = (...args: string[]) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, ["scripts/new-module.mjs", ...args], { cwd: copy, encoding: "utf8" });
  return { ok: status === 0, output: (stdout + stderr).trim() };
};
const read = (path: string) => readFileSync(join(copy, path), "utf8");
const write = (path: string, content: string) => writeFileSync(join(copy, path), content);
/** Every file and what is in it, to see that nothing changed. */
const everything = () =>
  ["src", "tests", "migrations", "seed"].flatMap((dir) => readdirSync(join(copy, dir), { recursive: true, encoding: "utf8" }).sort()).join("\n") + ["src/modules/server.ts", "src/modules/client.ts", "sistemele.config.ts", "seed/99_search_text.sql"].map(read).join("\n");

/** Runs a package's command in the copy. Its output is there to read when it fails. */
const tool = (name: string, bin: string, args: string[]) =>
  new Promise<{ code: number | string; output: string }>((done) => {
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("VITEST"))), NO_COLOR: "1" };
    execFile(process.execPath, [join(dirname(require.resolve(`${name}/package.json`)), bin), ...args], { cwd: copy, env }, (error, stdout, stderr) => done({ code: error ? (error.code ?? "killed") : 0, output: stdout + stderr }));
  });

// Ids nobody's own module has, so this passes in a kit with modules of its own.
describe("npm run module:new", () => {
  it("explains a mistake and writes nothing", () => {
    const before = everything();
    const refused = (fields: string, id = "trialone", name = "Trial ones") => {
      const { ok, output } = make(id, name, fields);
      expect(ok, fields).toBe(false);
      return output;
    };
    expect(refused("service")).toBe('Write "service" as name:type, for example price:money. A question mark at the end makes it optional.');
    expect(refused("service:text, price:euros")).toContain('Price: there is no type "euros". Use text, long, email');
    expect(refused("date:date")).toContain("Add at least one text field that is not optional");
    expect(refused("name:text?")).toContain("Add at least one text field that is not optional");
    expect(refused("name:text, order:integer")).toContain('"order" is a word SQL keeps for itself. Try order_name');
    expect(refused("name:text, created at:date")).toContain("every record or list already has createdAt");
    expect(refused("name:text, search text:text")).toContain("every record or list already has searchText");
    expect(refused("name:text, constructor:text")).toContain("JavaScript keeps constructor for itself");
    expect(refused("name:text, Name:long")).toBe("Two fields would be called name. Rename one.");
    // customer:contact also answers with customerName.
    expect(refused("name:text, customer:contact, customer name:text")).toBe("Two fields would be called customerName. Rename one.");
    expect(refused("name:text, state:new|New")).toContain("two of the choices are the same");
    expect(refused("name:text, state:new|done?")).toContain("choices always have a value");
    expect(refused('name:text, <b>"{x}`:text')).toContain("Use up to 60 letters, digits and spaces");
    expect(refused("name:text", "trialone", "Trial `${ones}`")).toContain("Use up to 60 letters, digits and spaces");
    expect(refused("name:text", "settings")).toContain('"settings" is a path of the core');
    expect(refused("name:text", "crm")).toContain("src/modules/crm already exists. Nothing was changed.");
    expect(refused("name:text", "Trial")).toContain("lowercase letters and digits");
    expect(make("trialone", "Trial ones", "name:text,", "price:money").output).toContain("Put the fields in one pair of quotes.");
    expect(make().output).toContain("Usage: npm run module:new");
    expect(everything()).toBe(before);
  });

  it("stops before writing when it cannot register the module, or an earlier try left something", () => {
    const [server, config] = [read("src/modules/server.ts"), read("sistemele.config.ts")];
    const refused = (path: string, content: string, reason: string, fields = "name:text") => {
      const original = existsSync(join(copy, path)) ? read(path) : null;
      write(path, content);
      const before = everything();
      const { ok, output } = make("trialone", "Trial ones", fields);
      expect(output).toContain(reason);
      expect(ok).toBe(false);
      expect(everything()).toBe(before);
      if (original === null) rmSync(join(copy, path));
      else write(path, original);
    };
    refused("sistemele.config.ts", config.replace(/modules: \[[^\]]*\]/u, 'modules: ["catalog"]'), "a contact comes from CRM, which is switched off", "name:text, customer:contact");
    refused("sistemele.config.ts", config.replace("modules: [", 'modules: ["trialone", '), 'sistemele.config.ts still has "trialone"');
    refused("sistemele.config.ts", config.replace("modules: [", "modules: list([").replace("] as const", "]) as const"), "Could not find the list of modules in sistemele.config.ts");
    refused("src/modules/server.ts", server.replace("const available", "const known"), "Could not find the list of available modules in src/modules/server.ts");
    refused("src/modules/server.ts", `import { trialoneModule } from "./trialone/server";\n${server}`, "src/modules/server.ts still has trialoneModule");
    refused("seed/99_search_text.sql", "-- 1. Something else", "Could not find steps 1 and 3 in seed/99_search_text.sql");
    refused("migrations/0002_trialone.sql", "-- left over", "migrations/0002_trialone.sql already exists");
    refused("tests/trialone.test.ts", "// left over", "tests/trialone.test.ts already exists");
  });

  it("makes modules of every kind of field that type-check, lint, pass their own tests and fit the kit", async () => {
    // Windows line endings, no last comma, comments with quotes and brackets, and a gap in the numbers as after a merged branch.
    write("src/modules/server.ts", read("src/modules/server.ts").replaceAll("\n", "\r\n"));
    write("src/modules/client.ts", read("src/modules/client.ts").replace(/,(\n\};)/u, "$1"));
    write("sistemele.config.ts", read("sistemele.config.ts").replace(/modules: \[([^\]]*)\]/u, (_match, list: string) => `modules: [\n    // Switched off: ["old"]\n    ${list.includes('"crm"') ? list : `"crm", ${list}`}, // the website\n  ]`));
    const number = Number(readdirSync(join(copy, "migrations")).sort().at(-1)!.slice(0, 4)) + 5;
    write(`migrations/${String(number).padStart(4, "0")}_merged.sql`, "CREATE TABLE trial_merged (id TEXT PRIMARY KEY);\n");

    const modules: Array<[id: string, name: string, fields?: string]> = [
      ["trialone", "Trial bookings", "service:text, date:date, time:time?, price:money, status:new|in progress|done, customer:contact, assignee:teammate?, notes:long?"],
      ["trialtwo", "Trial equipment/Machine", "serial no:text, bought:date?, cost:money?, discount:percent?, weight:number?, seats:integer?, rented:boolean, manual:url?, support email:email?, support phone:phone?, condition:good|worn|broken, kind:own|leased"],
      // Everything that can be needed, and two of a kind.
      ["trialthree", "Events", "name:text, from day:date, at:time, fee:money, share:percent, weight:number, seats:integer, site:url, mail:email, tel:phone, about:long, host:contact, guest:contact, lead:teammate, open:boolean"],
      // Names that clash with code around them: case, useQuery, return, class, input, the index on created_at.
      ["trialfour", "Cases", "name:text, format:pdf|epub, input:a|b, created:online|onsite, class:text?, return:date?, items:integer?"],
      ["trialfive", "Queries", "VAT code:text, term:short|long, būsena:text?, driver's name:text?"],
      ["trialsix", "Teams", "name:text, list:a|b, lead:teammate"],
      ["trialseven", "Trial stock"],
    ];
    for (const [id, name, fields] of modules) {
      const { ok, output } = make(id, name, ...(fields ? [fields] : []));
      expect(ok, output).toBe(true);
    }
    const ids = modules.map(([id]) => id);
    expect(readdirSync(join(copy, "migrations")).sort().slice(-ids.length)).toEqual(ids.map((id, index) => `${String(number + 1 + index).padStart(4, "0")}_${id}.sql`));
    expect(read("sistemele.config.ts")).toContain(`${ids.map((id) => `"${id}"`).join(", ")}, // the website\n  ]`);
    expect(read("src/modules/server.ts").replaceAll("\r\n", "")).not.toContain("\n");
    expect(read("src/modules/trialfive/client/QueryRecordForm.tsx")).toMatch(/label="VAT code"[\s\S]*label="Būsena"/u);
    // An ordinary name stays as it is.
    expect(existsSync(join(copy, "src/modules/trialone/client/TrialBookingForm.tsx"))).toBe(true);
    // The same start as every other card: loading, then an error with a retry.
    expect(read("src/modules/trialone/client/widgets.tsx")).toContain("if (!list.data) return <WidgetFallback query={list} />;");

    for (const id of ids) expect(read(`src/modules/${id}/server/service.ts`), id).not.toMatch(/\b(LIKE|GLOB) \?/u);
    // Seeds run in the order of their names, and the one that fills the search text stays last.
    expect(readdirSync(join(copy, "seed")).sort().at(-1)).toBe("99_search_text.sql");

    write("tests/trialrace.test.ts", `import { expect, it } from "vitest";
import { createMachine, getMachine, updateMachine } from "@/modules/trialtwo/server/service";
import { createModuleContext } from "@/worker/context";
import { resetDemoData } from "@/worker/demo";
import { createTestApp, raceBeforeWrite } from "./helpers";

it("fits the search text to two edits at once", async () => {
  const t = await createTestApp();
  await t.signIn();
  const user = await t.db.prepare("SELECT id, email, name, role FROM users").first<{ id: string; email: string; name: string; role: "owner" }>();
  const ctx = createModuleContext({ env: t.env, user: { ...user!, via: "session" }, modules: [] });
  for (const edit of [{ manual: "https://example.com/" }, { supportPhone: "+370 655 55555" }]) {
    const { id } = await createMachine(ctx, { serialNo: "Senas" });
    await updateMachine(raceBeforeWrite(ctx, () => updateMachine(ctx, id, { serialNo: "Naujas" })), id, edit);
    expect(await getMachine(ctx, id)).toMatchObject({ serialNo: "Naujas", ...edit });
    const text = await t.db.prepare("SELECT search_text FROM trial_equipment WHERE id = ?").bind(id).first<string>("search_text");
    expect(text).toBe(edit.supportPhone ? "naujas\\n\\n+370 655 55555\\n37065555555" : "naujas\\n\\n\\n");
  }
  await t.dispose();
});

it("fills the search text of the demo data", async () => {
  const t = await createTestApp({ env: { DEMO_MODE: "1", APP_ENV: "demo", ADMIN_EMAILS: "" } });
  await resetDemoData(t.db);
  const { results: tables } = await t.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name <> 'invoices' AND sql LIKE '%search_text%'").all<{ name: string }>();
  expect(tables.length).toBeGreaterThanOrEqual(${6 + ids.length});
  const counts = tables.map(({ name }) => t.db.prepare("SELECT '" + name + "' AS name, COUNT(*) AS records, TOTAL(search_text = '') AS blank FROM " + name));
  const found = (await t.db.batch<{ name: string; records: number; blank: number }>(counts)).map(({ results }) => results[0]);
  expect(found.filter(({ blank }) => blank)).toEqual([]);
  // Two modules need a teammate, so they have no records before someone signs in.
  expect(found.filter(({ records }) => !records)).toHaveLength(2);
  await t.dispose();
});
`);

    const tests = ids.map((id) => `tests/${id}.test.ts`);
    const [types, lint, results] = await Promise.all([
      tool("typescript", "bin/tsc", ["-b"]),
      tool("eslint", "bin/eslint.js", [...ids.map((id) => `src/modules/${id}`), ...tests]),
      tool("vitest", "vitest.mjs", ["run", "--maxWorkers=2", "--testTimeout=60000", ...tests, "tests/trialrace.test.ts", "tests/dev-panel.test.ts"]),
    ]);
    expect(types).toEqual({ code: 0, output: "" });
    expect(lint).toEqual({ code: 0, output: "" });
    expect(results.code, results.output).toBe(0);
    expect(results.output).toMatch(new RegExp(`Test Files\\s+${tests.length + 2} passed`, "u"));
  }, 180_000);
});
