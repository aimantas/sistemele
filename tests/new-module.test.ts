import { execFile, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "..");
const run = promisify(execFile);

/**
 * A copy of the kit to run the real script in. Inside the repository, so its
 * packages are found, and in a folder git, ESLint and the tests skip.
 */
let copy: string;
beforeAll(() => {
  mkdirSync(join(root, ".wrangler"), { recursive: true });
  copy = mkdtempSync(join(root, ".wrangler/new-module-"));
  for (const path of ["src", "scripts", "migrations", "seed", "docs", "skills", "AGENTS.md", "DESIGN.md", "package.json", "sistemele.config.ts", "tests", "tsconfig.json", "tsconfig.app.json", "tsconfig.worker.json", "tsconfig.node.json", "vite.config.ts", "vitest.config.ts", "eslint.config.js"]) {
    if (existsSync(join(root, path))) cpSync(join(root, path), join(copy, path), { recursive: true });
  }
});
afterAll(() => rmSync(copy, { recursive: true, force: true }));

const make = (...args: string[]) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, ["scripts/new-module.mjs", ...args], { cwd: copy, encoding: "utf8" });
  return { ok: status === 0, output: stdout + stderr };
};
const read = (path: string) => readFileSync(join(copy, path), "utf8");
const everything = () => readdirSync(copy, { recursive: true, encoding: "utf8" }).filter((path) => !path.startsWith("node_modules")).sort();

describe("npm run module:new", () => {
  it("explains a mistake and writes nothing", () => {
    const before = everything();
    const config = read("sistemele.config.ts");
    const refused = (fields: string, id = "bookings", name = "Bookings") => {
      const { ok, output } = make(id, name, fields);
      expect(ok, fields).toBe(false);
      return output.trim();
    };
    expect(refused("service")).toBe('Write "service" as name:type, for example price:money. A question mark at the end makes it optional.');
    expect(refused("service:text, price:euros")).toContain('Price: there is no type "euros". Use text, long, email');
    expect(refused("date:date")).toContain("Add at least one text field that is not optional");
    expect(refused("name:text?")).toContain("Add at least one text field that is not optional");
    expect(refused("name:text, order:integer")).toContain('"order" is a word SQL keeps for itself. Try order_name');
    expect(refused("name:text, created at:date")).toContain("every record already has createdAt");
    expect(refused("name:text, Name:long")).toBe("Two fields would be called name. Rename one.");
    // customer:contact also answers with customerName.
    expect(refused("name:text, customer:contact, customer name:text")).toBe("Two fields would be called customerName. Rename one.");
    expect(refused("name:text, state:new|New")).toContain("two of the choices are the same");
    expect(refused("name:text, state:new|done?")).toContain("choices always have a value");
    expect(refused("name:text", "settings")).toContain('"settings" is a path of the core');
    expect(refused("name:text", "crm")).toContain("src/modules/crm already exists. Nothing was changed.");
    expect(refused("name:text", "Bookings")).toContain("lowercase letters and digits");
    expect(make("bookings", "Bookings", "name:text,", "price:money").output).toContain("Put the fields in one pair of quotes.");
    expect(make().output).toContain("Usage: npm run module:new");
    expect(everything()).toEqual(before);
    expect(read("sistemele.config.ts")).toBe(config);
  });

  it("needs CRM for a contact", () => {
    const config = read("sistemele.config.ts");
    writeFileSync(join(copy, "sistemele.config.ts"), config.replace('"crm", ', ""));
    expect(make("bookings", "Bookings", "name:text, customer:contact").output).toContain("a contact comes from CRM, which is switched off");
    writeFileSync(join(copy, "sistemele.config.ts"), config);
    expect(existsSync(join(copy, "src/modules/bookings"))).toBe(false);
  });

  it("makes modules of every kind of field that type-check, pass their own tests and fit the kit", async () => {
    // A gap in the numbers, as after a merged branch: the next number is still free.
    renameSync(join(copy, "migrations", readdirSync(join(copy, "migrations")).sort().at(-1)!), join(copy, "migrations/0041_last.sql"));

    const modules: Array<[id: string, name: string, fields?: string]> = [
      ["bookings", "Bookings", "service:text, date:date, time:time?, price:money, status:new|in progress|done, customer:contact, assignee:teammate?, notes:long?"],
      ["equipment", "Equipment/Machine", "serial no:text, bought:date?, cost:money?, discount:percent?, weight:number?, seats:integer?, rented:boolean, manual:url?, support email:email?, support phone:phone?, condition:good|worn|broken, kind:own|leased"],
      // Everything that can be needed, two of a kind, and a name that TypeScript uses itself.
      ["forms", "Events", "name:text, from day:date, at:time, fee:money, share:percent, weight:number, seats:integer, site:url, mail:email, tel:phone, about:long, host:contact, guest:contact, lead:teammate, open:boolean"],
      ["inventory", "Inventory"],
    ];
    for (const [id, name, fields] of modules) {
      const { ok, output } = make(id, name, ...(fields ? [fields] : []));
      expect(ok, output).toBe(true);
    }
    expect(readdirSync(join(copy, "migrations")).slice(-4)).toEqual(["0042_bookings.sql", "0043_equipment.sql", "0044_forms.sql", "0045_inventory.sql"]);
    expect(read("sistemele.config.ts")).toContain('"content", "bookings", "equipment", "forms", "inventory"]');
    // The same start as every other card: loading, then an error with a retry.
    expect(read("src/modules/bookings/client/widgets.tsx")).toContain("if (!list.data) return <WidgetFallback query={list} />;");

    const bin = (name: string) => join(root, "node_modules/.bin", name);
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("VITEST")));
    const outcome = (command: Promise<unknown>) => command.then(() => "", (error: { stdout?: string; stderr?: string }) => `${error.stdout}${error.stderr}`);
    const [types, tests] = await Promise.all([
      outcome(run(bin("tsc"), ["-b"], { cwd: copy, env })),
      outcome(run(bin("vitest"), ["run", "--maxWorkers=2", "--testTimeout=60000", ...modules.map(([id]) => `tests/${id}.test.ts`), "tests/dev-panel.test.ts"], { cwd: copy, env })),
    ]);
    expect(types).toBe("");
    expect(tests).toBe("");
  }, 180_000);
});
