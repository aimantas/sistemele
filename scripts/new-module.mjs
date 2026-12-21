#!/usr/bin/env node
// Makes a working module from a list of fields and registers it:
//   npm run module:new bookings "Bookings" "service:text, date:date, price:money?, status:new|confirmed|done"
// Everything is checked before the first file is written. Details: docs/modules.md.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { FieldError, planModule, TYPES } from "./module-fields.mjs";
import { moduleFiles } from "./module-files.mjs";

const USAGE = `Usage: npm run module:new <id> "<Name>" "<fields>"

  npm run module:new bookings "Bookings" "service:text, date:date, price:money?, status:new|confirmed|done, customer:contact"

  id      lowercase letters and digits; used in paths, tables and tool names
  Name    as shown in the menu. When one of them has another name: "Staff/Employee"
  fields  name:type, separated by commas. ? makes a field optional.
          Left out: name:text, notes:long?

Types:
${Object.entries(TYPES)
  .map(([type, note]) => `  ${type.padEnd(10)}${note}`)
  .join("\n")}
  a|b|c     One of these choices, the first one at first`;

function stop(message) {
  console.error(message);
  process.exit(1);
}

const [id, rawName, rawFields, ...rest] = process.argv.slice(2);
if (!id || id.startsWith("-")) stop(USAGE);
if (rest.length) stop(`Put the fields in one pair of quotes.\n\n${USAGE}`);

const read = (path) => (existsSync(path) ? readFileSync(path, "utf8") : "");
const sources = (dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts")).map((file) => read(`${dir}/${file}`)).join("\n") : "");
const matches = (text, pattern) => [...text.matchAll(pattern)].map((match) => match[1]);
/** One more than the highest number in use, so a gap never leads to the same number twice. */
const next = (dir, width) => String(Math.max(0, ...readdirSync(dir).map((file) => Number(/^(\d+)_.*\.sql$/u.exec(file)?.[1] ?? 0))) + 1).padStart(width, "0");

const migrations = readdirSync("migrations").filter((file) => file.endsWith(".sql")).map((file) => read(`migrations/${file}`)).join("\n");
let plan;
try {
  plan = planModule({
    id,
    rawName,
    rawFields,
    taken: {
      tables: matches(migrations, /CREATE TABLE (?:IF NOT EXISTS )?(\w+)/giu),
      prefixes: matches(sources("src"), /newId\("([a-z]+)"\)/gu),
    },
  });
} catch (error) {
  if (error instanceof FieldError) stop(error.message);
  throw error;
}

const config = read("sistemele.config.ts");
const files = moduleFiles(plan, { migration: next("migrations", 4), seed: next("seed", 2) });
const inTheWay = [`src/modules/${id}`, ...Object.keys(files)].find((path) => existsSync(path));
if (inTheWay) stop(`${inTheWay} already exists. Nothing was changed.`);
if (plan.contacts.length && !/modules:\s*\[[^\]]*"crm"/u.test(config)) stop(`${plan.contacts[0].label}: a contact comes from CRM, which is switched off in sistemele.config.ts. Nothing was changed.`);

function register(path, importLine, entry) {
  let source = read(path);
  const last = [...source.matchAll(/^import .*;$/gmu)].at(-1);
  source = source.slice(0, last.index + last[0].length) + `\n${importLine}` + source.slice(last.index + last[0].length);
  return [path, source.replace(/(const available: Record<string, \w+> = \{\n)([\s\S]*?)(\n\};)/u, (_match, open, body, close) => `${open}${body}\n  ${entry}${close}`)];
}
const registered = [
  register("src/modules/server.ts", `import { ${id}Module } from "./${id}/server";`, `${id}: ${id}Module,`),
  register("src/modules/client.ts", `import { ${id}Client } from "./${id}/client";`, `${id}: ${id}Client,`),
  ["sistemele.config.ts", config.replace(/modules:\s*\[([^\]]*)\]/u, (_match, list) => `modules: [${[list.trim().replace(/,\s*$/u, ""), `"${id}"`].filter(Boolean).join(", ")}]`)],
];

for (const [path, content] of Object.entries(files)) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  console.log(`created ${path}`);
}
for (const [path, content] of registered) {
  writeFileSync(path, content);
  console.log(`registered in ${path}`);
}

console.log(`
Next:
  npm run db:migrate
  npm test -- tests/${id}.test.ts
  npm run dev   → http://localhost:5173/app/${id}
To change a field before you migrate, delete src/modules/${id} and the three files named after it, take ${id} out of the three files above, and run this again.
What to do next: docs/modules.md`);
