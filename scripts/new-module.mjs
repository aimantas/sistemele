#!/usr/bin/env node
// Makes a working module from a list of fields and registers it:
//   npm run module:new bookings "Bookings" "service:text, date:date, price:money?, status:new|confirmed|done"
// Everything is checked before the first file is written. Details: docs/modules.md.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { FieldError, planModule, TYPES } from "./module-fields.mjs";
import { moduleFiles, searchSeed, withSafeNames } from "./module-files.mjs";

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

/** Line endings as \n; `save` puts Windows ones back. */
const read = (path) => (existsSync(path) ? readFileSync(path, "utf8").replaceAll("\r\n", "\n") : "");
/** Blanks out comments, so a word or bracket in one is not taken for code. Positions stay the same. */
const code = (text) => text.replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*$/gmu, (comment) => comment.replace(/./gu, " "));
const sources = (dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts")).map((file) => read(`${dir}/${file}`)).join("\n") : "");
const matches = (text, pattern) => [...text.matchAll(pattern)].map((match) => match[1]);
/** Fills the search text of every seed before it, so it stays the last one. */
const SEARCH_SEED = "seed/99_search_text.sql";
/** One more than the highest number in use, so a gap never leads to the same number twice. */
const next = (dir, width) => String(Math.max(0, ...readdirSync(dir).filter((file) => `${dir}/${file}` !== SEARCH_SEED).map((file) => Number(/^(\d+)_.*\.sql$/u.exec(file)?.[1] ?? 0))) + 1).padStart(width, "0");

const migrations = readdirSync("migrations").filter((file) => file.endsWith(".sql")).map((file) => read(`migrations/${file}`)).join("\n");
let plan;
try {
  plan = withSafeNames(planModule({
    id,
    rawName,
    rawFields,
    taken: {
      tables: matches(migrations, /CREATE TABLE (?:IF NOT EXISTS )?(\w+)/giu),
      prefixes: matches(sources("src"), /newId\("([a-z0-9]+)"\)/gu),
    },
  }));
} catch (error) {
  if (error instanceof FieldError) stop(error.message);
  throw error;
}

const config = read("sistemele.config.ts");
const files = moduleFiles(plan, { migration: next("migrations", 4), seed: next("seed", 2) });
const named = (dir) => readdirSync(dir).filter((file) => new RegExp(`^\\d+_${id}\\.sql$`, "u").test(file)).map((file) => `${dir}/${file}`);
const inTheWay = [`src/modules/${id}`, `tests/${id}.test.ts`, ...named("migrations"), ...named("seed")].find((path) => existsSync(path));
if (inTheWay) stop(`${inTheWay} already exists. Nothing was changed.`);
if (plan.contacts.length && !/\bmodules:\s*\[[^\]]*["']crm["']/u.test(code(config))) stop(`${plan.contacts[0].label}: a contact comes from CRM, which is switched off in sistemele.config.ts. Nothing was changed.`);

const insert = (text, at, added) => text.slice(0, at) + added + text.slice(at);
const cannot = (path, what) => stop(`Could not find ${what} in ${path}, so the module could not be registered. Nothing was changed.`);

function register(path, name, from) {
  let source = read(path);
  if (new RegExp(`\\b${name}\\b`, "u").test(code(source))) stop(`${path} still has ${name}. Take it out first. Nothing was changed.`);
  const map = /const available\b[^=]*= \{[\s\S]*?\n\};/u.exec(code(source));
  if (!map) cannot(path, "the list of available modules");
  source = insert(source, map.index + map[0].length - 2, `  ${id}: ${name},\n`);
  const before = map[0].slice(0, -3).trimEnd();
  if (!/[,{]$/u.test(before)) source = insert(source, map.index + before.length, ",");
  const lastImport = [...source.matchAll(/^import .*;$/gmu)].at(-1);
  if (!lastImport) cannot(path, "the imports");
  return [path, insert(source, lastImport.index + lastImport[0].length, `\nimport { ${name} } from "${from}";`)];
}

function enable(path) {
  const list = /\bmodules:\s*\[([^\]]*)\]/u.exec(code(config));
  if (!list) cannot(path, "the list of modules");
  const ids = [...list[1].matchAll(/["']([\w-]+)["']/gu)];
  if (ids.some((match) => match[1] === id)) stop(`${path} still has "${id}". Take it out first. Nothing was changed.`);
  const start = list.index + list[0].length - 1 - list[1].length;
  const last = ids.at(-1);
  return [path, last ? insert(config, start + last.index + last[0].length, `, "${id}"`) : insert(config, start, `"${id}"`)];
}

function fillSearch(path) {
  const source = read(path);
  const { collect, store } = searchSeed(plan);
  if (source.includes(`SELECT '${plan.table}'`)) stop(`${path} still has ${plan.table}. Take it out first. Nothing was changed.`);
  const [fold, drop] = ["\n\n-- 2.", "\nDROP TABLE search_fill;"].map((mark) => source.indexOf(mark));
  if (fold < 0 || drop < fold) cannot(path, "steps 1 and 3");
  return [path, insert(insert(source, drop, `\n${store}`), fold, `\n${collect}`)];
}

const registered = [
  register("src/modules/server.ts", `${id}Module`, `./${id}/server`),
  register("src/modules/client.ts", `${id}Client`, `./${id}/client`),
  enable("sistemele.config.ts"),
  ...(existsSync(SEARCH_SEED) ? [fillSearch(SEARCH_SEED)] : []),
];
const save = (path, content) => writeFileSync(path, existsSync(path) && readFileSync(path, "utf8").includes("\r\n") ? content.replaceAll("\n", "\r\n") : content);

for (const [path, content] of Object.entries(files)) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  console.log(`created ${path}`);
}
for (const [path, content] of registered) {
  save(path, content);
  console.log(`registered in ${path}`);
}

console.log(`
One of them is called "${plan.one}". If that is wrong, or to change a field before you
migrate: delete src/modules/${id} and the three files named after it, take ${id} out of
the ${registered.length === 4 ? "four" : "three"} files above, and run this again, with the name as "${plan.name}/Its name".

Next:
  npm run db:migrate
  npm test -- tests/${id}.test.ts
  npm run dev   → http://localhost:5173/app/${id}
  npm run db:seed for demo data${plan.teammates.some((field) => !field.optional) ? `, after signing in: every ${plan.one} needs a person` : ""}
What to do next: docs/modules.md`);
