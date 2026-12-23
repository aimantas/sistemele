// Turns a plan from module-fields.mjs into the files of a working module.
// Returns { path: content } and writes nothing.
import { codeNames, lower } from "./module-fields.mjs";

const NUMBERS = ["integer", "number", "money", "percent"];
const SEARCHED = ["text", "email", "phone"];
/** Too long for a table cell; the record's own page shows them. */
const NOT_LISTED = ["long", "url"];

const lines = (items, separator = "\n") => items.filter(Boolean).join(separator);
const q = (value) => JSON.stringify(value);
const sentence = (field) => lower(field.label);
const sql = (text) => `'${text.replaceAll("'", "''")}'`;

// Per type: the column, the Zod schema, the TypeScript type and the form control.

function column(field) {
  const { column: name, type, optional } = field;
  const notNull = optional ? "" : " NOT NULL";
  const nullOr = optional ? `${name} IS NULL OR ` : "";
  switch (type) {
    case "text":
    case "long":
    case "email":
    case "phone":
    case "url":
      return `${name} TEXT NOT NULL${optional ? " DEFAULT ''" : ""}`;
    case "integer":
      return `${name} INTEGER${notNull}`;
    case "number":
      return `${name} REAL${notNull}`;
    case "money":
      return `${name} INTEGER${notNull} CHECK (${nullOr}${name} >= 0)`;
    case "percent":
      return `${name} INTEGER${notNull} CHECK (${nullOr}${name} BETWEEN 0 AND 10000)`;
    case "boolean":
      return `${name} INTEGER NOT NULL DEFAULT 0 CHECK (${name} IN (0, 1))`;
    case "choice":
      return `${name} TEXT NOT NULL DEFAULT '${field.options[0].id}' CHECK (${name} IN (${field.options.map((option) => `'${option.id}'`).join(", ")}))`;
    case "contact":
      return `${name} TEXT${notNull} REFERENCES contacts(id)`;
    case "teammate":
      return `${name} TEXT${notNull} REFERENCES users(id)`;
    default:
      return `${name} TEXT${notNull}`;
  }
}

function zod(field, plan) {
  const { type, optional } = field;
  const enter = `"Enter the ${sentence(field)}."`;
  const choose = `"Choose the ${sentence(field)}."`;
  const text = (max) => (optional ? `z.string().trim().max(${max}).default("")` : `z.string(${enter}).trim().min(1, ${enter}).max(${max})`);
  const orNull = optional ? ".nullable().default(null)" : "";
  switch (type) {
    case "text":
      return text(200);
    case "long":
      return text(5000);
    case "phone":
      return text(50);
    case "email":
      return optional ? `z.union([z.literal(""), z.email("Enter a valid email.").max(254)]).default("")` : `z.email("Enter a valid email.").max(254)`;
    case "url": {
      const url = `z.url({ protocol: /^https?$/u, error: "Enter a full address, such as https://example.com." }).max(500)`;
      return optional ? `z.union([z.literal(""), ${url}]).default("")` : url;
    }
    case "integer":
      return `z.number(${enter}).int("Use a whole number.")${orNull}`;
    case "number":
      return `z.number(${enter})${orNull}`;
    case "money":
      return `z.number(${enter}).int("Send whole cents.").min(0, "Use 0 or more.").describe("In cents: 4500 is 45.00.")${orNull}`;
    case "percent":
      return `z.number(${enter}).int("Send whole basis points.").min(0, "Use 0–100%.").max(10_000, "Use 0–100%.").describe("In basis points: 2100 is 21%.")${orNull}`;
    case "date":
      return `z.iso.date(${choose})${orNull}`;
    case "time":
      return `z.string(${choose}).regex(/^(?:[01]\\d|2[0-3]):[0-5]\\d$/u, "Enter a time such as 14:30.")${orNull}`;
    case "boolean":
      return "z.boolean().default(false)";
    case "choice":
      return `z.enum(${optionIds(field, plan)}).default(${q(field.options[0].id)})`;
    case "contact":
      return `z.string(${choose}).min(1, ${choose}).max(80).describe("A contact's id, from crm_list_contacts.")${orNull}`;
    case "teammate":
      return `z.string(${choose}).min(1, ${choose}).max(80).describe("A team member's id, from core_list_team.")${orNull}`;
    default:
      throw new Error(`No schema for ${type}`);
  }
}

const constant = (field, plan) => `${snake(plan.type)}_${field.column.toUpperCase()}_OPTIONS`;
const upper = (name) => name[0].toUpperCase() + name.slice(1);
/** "BookingStatus". A field called input or form would give a name that something else in the module has. */
const optionType = (field, plan) => `${plan.type}${upper(field.name)}${["input", "patch", "query", "form", "list"].includes(field.name) ? "Choice" : ""}`;
const optionIds = (field, plan) => `${plan.variable}${upper(field.name)}Ids`;
const snake = (name) => name.replace(/([a-z0-9])([A-Z])/gu, "$1_$2").toUpperCase();

function tsType(field, plan) {
  if (field.type === "boolean") return "boolean";
  if (field.type === "choice") return optionType(field, plan);
  if (NUMBERS.includes(field.type)) return field.optional ? "number | null" : "number";
  const nullable = ["date", "time", "contact", "teammate"].includes(field.type) && field.optional;
  return nullable ? "string | null" : "string";
}

/** What the form starts with: null for a number, date or link that is not filled in yet. */
function blank(field) {
  if (field.type === "boolean") return "false";
  if (field.type === "choice") return q(field.options[0].id);
  return isNullable(field) ? "null" : '""';
}
const isNullable = (field) => NUMBERS.includes(field.type) || ["date", "time", "contact", "teammate"].includes(field.type);

const REQUIRED = " required";

function control(field, plan) {
  const { name, label, type, optional } = field;
  const wide = type === "long" || type === "contact" ? ' className="sm:col-span-2"' : "";
  const required = optional ? "" : REQUIRED;
  const wrap = (inner, hint = "") => `      <Field label=${q(label)}${hint} error={error("${name}")}${wide}>
        {(props) => ${inner}}
      </Field>`;
  const input = (attributes = "") => `<Input {...props}${attributes}${required} value={values.${name}} onChange={(event) => set({ ${name}: event.target.value })} />`;
  const orNull = (attributes) => `<Input {...props}${attributes}${required} value={values.${name} ?? ""} onChange={(event) => set({ ${name}: event.target.value || null })} />`;
  const number = `<NumberInput {...props} data-field="${name}"${required} value={values.${name}} onValueChange={(value) => set({ ${name}: value })} />`;
  switch (type) {
    case "text":
      return wrap(input());
    case "email":
      return wrap(input(' type="email"'));
    case "phone":
      return wrap(input(' type="tel"'));
    case "url":
      return wrap(input(' type="url" placeholder="https://"'));
    case "long":
      return wrap(`<Textarea {...props}${required} value={values.${name}} onChange={(event) => set({ ${name}: event.target.value })} />`);
    case "date":
      return wrap(orNull(' type="date"'));
    case "time":
      return wrap(orNull(' type="time"'));
    case "integer":
    case "number":
      return wrap(number);
    case "money":
      return wrap(`<MoneyInput {...props} data-field="${name}"${required} value={values.${name}} onValueChange={(value) => set({ ${name}: value })} placeholder="0.00" />`);
    case "percent":
      return `      <Field label=${q(`${label} %`)} error={error("${name}")}>
        {(props) => (
          <NumberInput {...props} data-field="${name}"${required} min={0} max={100} value={bpsToPercent(values.${name})} onValueChange={(value) => set({ ${name}: percentToBps(value) })} />
        )}
      </Field>`;
    case "boolean":
      return `      <CheckboxField label=${q(label)} checked={values.${name}} onChange={(value) => set({ ${name}: value })} />`;
    case "choice":
      return `      <Field label=${q(label)} error={error("${name}")}>
        {(props) => (
          <Select {...props} value={values.${name}} onChange={(event) => set({ ${name}: event.target.value as ${optionType(field, plan)} })}>
            {${constant(field, plan)}.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </Select>
        )}
      </Field>`;
    case "contact": {
      const picker = `<ContactPicker id={props.id} invalid={props["aria-invalid"]} value={values.${name}} onChange={(contact) => set({ ${name}: contact?.id ?? null })} />`;
      if (!optional) return wrap(picker);
      return `      <Field label=${q(label)} error={error("${name}")}${wide}>
        {(props) => (
          <div className="grid gap-1">
            ${picker}
            {values.${name} ? (
              <button type="button" className="justify-self-start text-sm font-medium text-primary hover:underline" onClick={() => set({ ${name}: null })}>
                Remove
              </button>
            ) : null}
          </div>
        )}
      </Field>`;
    }
    case "teammate":
      return `      <Field label=${q(label)} error={error("${name}")}>
        {(props) => (
          <Select {...props}${required} value={values.${name} ?? ""} disabled={team.isLoading} onChange={(event) => set({ ${name}: event.target.value || null })}>
            <option value="">${optional ? "Nobody" : "Choose a person"}</option>
            {/* Someone who has left the team is not in the list, but stays here until another person is chosen. */}
            {values.${name} && !team.data?.some((member) => member.id === values.${name}) ? <option value={values.${name}}>{${plan.variable}?.${field.joined}}</option> : null}
            {team.data?.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </Select>
        )}
      </Field>`;
    default:
      throw new Error(`No control for ${type}`);
  }
}

/** How a value reads in the list, as a JSX expression. */
function shown(field, plan, record) {
  const value = `${record}.${field.name}`;
  switch (field.type) {
    case "money":
      return `format.money(${value})`;
    case "percent":
      return `${field.optional ? `${value} === null ? "—" : ` : ""}\`\${format.number(${value} / 100)}%\``;
    case "integer":
    case "number":
      return field.optional ? `${value} === null ? "—" : format.number(${value})` : `format.number(${value})`;
    case "date":
      return `format.date(${value})`;
    case "boolean":
      return `${value} ? "Yes" : "No"`;
    case "choice":
      return `<Badge>{label(${constant(field, plan)}, ${value})}</Badge>`;
    case "contact":
    case "teammate":
      return field.optional ? `${record}.${field.joined} ?? "—"` : `${record}.${field.joined}`;
    case "time":
      return field.optional ? `${value} ?? "—"` : value;
    default:
      return field.optional ? `${value} || "—"` : value;
  }
}

/** A plausible value for tests, by type. `known` holds expressions for linked records. */
function sample(field, known) {
  const values = {
    text: q(`Example ${sentence(field)}`),
    long: '"Two lines\\nof text"',
    email: '"rasa@example.com"',
    phone: '"+370 600 00000"',
    url: '"https://example.com/page"',
    integer: "3",
    number: "2.5",
    money: "4500",
    percent: "2100",
    date: '"2026-03-02"',
    time: '"14:30"',
    boolean: "true",
    contact: known.contact,
    teammate: known.teammate,
  };
  return field.type === "choice" ? q(field.options.at(-1).id) : values[field.type];
}

/** A value for the demo data, as SQL. */
function seedValue(field, index) {
  const values = {
    text: sql(`Example ${sentence(field)} ${index}`),
    long: index === 1 ? "'Fictional demo data.'" : "''",
    email: `'person${index}@example.com'`,
    phone: `'+370 600 0000${index}'`,
    url: `'https://example.com/${index}'`,
    integer: String(index),
    number: `${index}.5`,
    money: String(index * 4500),
    percent: String(index * 500),
    date: `date('now', '+${index * 3} days')`,
    time: `'${8 + index * 2}:30'`.replace("'8:", "'08:"),
    boolean: String(index % 2),
    contact: `(SELECT id FROM contacts ORDER BY id LIMIT 1 OFFSET ${index - 1})`,
    teammate: "(SELECT id FROM users ORDER BY id LIMIT 1)",
  };
  return field.type === "choice" ? `'${field.options[(index - 1) % field.options.length].id}'` : values[field.type];
}

/** What a record is found by, the title first: its text, email and phone fields. */
const searchedFields = ({ fields, title }) => [title, ...fields.filter((field) => field !== title && SEARCHED.includes(field.type))];

/** The two lines of a table in seed/99_search_text.sql, the SQL twin of the service's searchable(). */
export function searchSeed(plan) {
  const parts = searchedFields(plan).flatMap(({ column: name, type }) => (type === "phone" ? [name, [" ", "+", "-", "(", ")", ".", "/"].reduce((text, mark) => `replace(${text}, '${mark}', '')`, name)] : [name]));
  return {
    collect: `INSERT INTO search_fill SELECT '${plan.table}', id, lower(${parts.join(" || char(10) || ")}) FROM ${plan.table} WHERE search_text = '';`,
    store: `UPDATE ${plan.table} SET search_text = f.text FROM search_fill f WHERE f.source = '${plan.table}' AND f.id = ${plan.table}.id;`,
  };
}

export function moduleFiles(plan, { migration, seed }) {
  const { id, name, one, many, record, entity, type, variable, plural, table, prefix, fields, title, status, contacts, teammates } = plan;
  const base = `src/modules/${id}`;
  const choices = fields.filter((field) => field.type === "choice");
  const booleans = fields.filter((field) => field.type === "boolean");
  const linked = [...contacts, ...teammates];
  const has = (...types) => fields.some((field) => types.includes(field.type));
  const numbers = has(...NUMBERS);
  const listed = fields.filter((field) => field !== title && field !== status && !NOT_LISTED.includes(field.type)).slice(0, 4);
  const searched = searchedFields(plan);
  const phones = searched.some((field) => field.type === "phone");
  const filters = [...choices, ...contacts];
  const required = fields.filter((field) => !field.optional && !["boolean", "choice"].includes(field.type));

  const needsFormat = listed.some((field) => ["money", "percent", "integer", "number", "date"].includes(field.type));
  const contactIndexes = lines(filters.map((field) => `CREATE INDEX ${table}_${field.column}_idx ON ${table}(${field.column});`));

  const files = {};

  files[`migrations/${migration}_${id}.sql`] = `-- ${name}. Change it freely until it has been applied anywhere but your machine;
-- after that, add a new numbered file.

CREATE TABLE ${table} (
  id TEXT PRIMARY KEY,
${fields.map((field) => `  ${column(field)},`).join("\n")}
  -- What it is found by. The service writes it, seed/99_search_text.sql for the demo data.
  search_text TEXT NOT NULL DEFAULT '',
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX ${table}_created_at_idx ON ${table}(created_at);
${contactIndexes ? `${contactIndexes}\n` : ""}`;

  files[`seed/${seed}_${id}.sql`] = `-- Fictional demo data for ${name} (local development only).
${teammates.some((field) => !field.optional) ? `-- Every ${one} needs a person, so this adds nothing until someone has signed in. Then run npm run db:seed again.\n` : ""}INSERT OR IGNORE INTO ${table} (id, ${fields.map((field) => field.column).join(", ")}) VALUES
${[1, 2, 3].map((index) => ` ('${prefix}_demo_${index}', ${fields.map((field) => seedValue(field, index)).join(", ")})`).join(",\n")};
`;

  files[`${base}/shared/schema.ts`] = `import { z } from "zod";
import { searchQuerySchema } from "@/shared/search";
import { patchSchema } from "@/shared/zod";

/** ${name}: shapes shared by the API, the MCP tools and the forms. */
${choices
  .map(
    (field) => `
export const ${constant(field, plan)} = [
${field.options.map((option) => `  { id: ${q(option.id)}, label: ${q(option.label)} },`).join("\n")}
] as const;
export type ${optionType(field, plan)} = (typeof ${constant(field, plan)})[number]["id"];
const ${optionIds(field, plan)} = ${constant(field, plan)}.map((option) => option.id) as [${optionType(field, plan)}, ...${optionType(field, plan)}[]];
`,
  )
  .join("")}
export const ${variable}InputSchema = z.object({
${fields.map((field) => `  ${field.name}: ${zod(field, plan)},`).join("\n")}
});
export type ${type}Input = z.input<typeof ${variable}InputSchema>;

/** Changes only the fields it is sent. */
export const ${variable}PatchSchema = patchSchema(${variable}InputSchema);
export type ${type}Patch = z.input<typeof ${variable}PatchSchema>;

export const ${variable}QuerySchema = z.object({
  /** Words to look for in ${searched.map(sentence).join(", ")}. */
  q: searchQuerySchema.optional(),
${lines(filters.map((field) => `  ${field.name}: ${field.type === "choice" ? `z.enum(${optionIds(field, plan)})` : "z.string().max(80)"}.optional(),`))}${filters.length ? "\n" : ""}  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export type ${type}Query = z.input<typeof ${variable}QuerySchema>;

export interface ${type} {
  id: string;
${fields.map((field) => lines([`  ${field.name}: ${tsType(field, plan)};`, field.joined && `  ${field.joined}: string${field.optional ? " | null" : ""};`])).join("\n")}
  createdAt: string;
  updatedAt: string;
}
`;

  const joins = lines(
    [
      ...contacts.map((field) => ` LEFT JOIN contacts ${field.alias} ON ${field.alias}.id = r.${field.column}`),
      ...teammates.map((field) => ` LEFT JOIN users ${field.alias} ON ${field.alias}.id = r.${field.column}`),
    ],
    "",
  );
  const selected = [
    "r.id",
    ...fields.flatMap((field) => [
      field.name === field.column ? `r.${field.column}` : `r.${field.column} AS ${field.name}`,
      ...(field.type === "contact" ? [`${field.alias}.name AS ${field.joined}`] : []),
      ...(field.type === "teammate" ? [`COALESCE(NULLIF(${field.alias}.name, ''), ${field.alias}.email) AS ${field.joined}`] : []),
    ]),
    "r.created_at AS createdAt",
    "r.updated_at AS updatedAt",
  ];
  const rowType = booleans.length ? "Row" : type;
  const fromRow = (expression) => (booleans.length ? `to${type}(${expression})` : expression);
  const searchedSql = ["r.search_text", ...contacts.map((field) => `\${titleIn("${field.alias}.search_text")}`)].join(" || char(10) || ");
  const searchHelpers = [phones && "phoneDigits", "searchEdit", "searchText", "textSearch", contacts.length && "titleIn"].filter(Boolean).join(", ");

  files[`${base}/server/service.ts`] = `import type { Page } from "@/shared/api";
import { newId } from "@/shared/ids";
import type { ModuleContext } from "@/modules/types.server";
import { placeholders, type SqlValue } from "@/worker/lib/db";
import { ${contacts.length ? "AppError, " : ""}notFound } from "@/worker/lib/errors";
import { ${searchHelpers} } from "@/worker/lib/search";
${teammates.length ? 'import { assertTeamMember } from "@/worker/lib/team";\n' : ""}import { ${variable}InputSchema, ${variable}PatchSchema, ${variable}QuerySchema, type ${type}, type ${type}Input, type ${type}Patch, type ${type}Query } from "../shared/schema";

/** Business logic of ${name}. Routes, MCP tools, event handlers and tests all call these functions. */

/** The column of each field. A new field needs a line here, one in shared/schema.ts and a migration. */
const FIELD_COLUMNS: Record<keyof ${type}Patch, string> = {
${fields.map((field) => `  ${field.name}: "${field.column}",`).join("\n")}
};
const FIELDS = Object.keys(FIELD_COLUMNS) as Array<keyof ${type}Patch>;

const COLUMNS = \`${wrapped(selected, "  ")}\`;
const FROM = "${table} r${joins}";
${
  booleans.length
    ? `
/** SQLite stores yes and no as 1 and 0. */
type Row = Omit<${type}, ${booleans.map((field) => q(field.name)).join(" | ")}> & { ${booleans.map((field) => `${field.name}: number`).join("; ")} };
const to${type} = (row: Row): ${type} => ({ ...row, ${booleans.map((field) => `${field.name}: row.${field.name} === 1`).join(", ")} });
`
    : ""
}
/** What one of them is found by, the title first. A new text field that people search goes in both lines. */
const SEARCHED_FIELDS = [${searched.map((field) => q(field.name)).join(", ")}] as const;
const searchable = (values: Pick<${type}, (typeof SEARCHED_FIELDS)[number]>) => searchText(${searched.flatMap((field) => [`values.${field.name}`, ...(field.type === "phone" ? [`phoneDigits(values.${field.name})`] : [])]).join(", ")});
const SEARCHED = ${contacts.length ? `\`${searchedSql}\`` : q(searchedSql)};

const stored = (value: unknown): SqlValue => (typeof value === "boolean" ? Number(value) : ((value ?? null) as SqlValue));

export async function list${plural}(ctx: ModuleContext, raw: ${type}Query = {}): Promise<Page<${type}>> {
  ctx.requireRole("member");
  const query = ${variable}QuerySchema.parse(raw);
  const search = textSearch(query.q, SEARCHED${phones ? ", { phones: true }" : ""});
  const where: string[] = [search.where];
  const params: SqlValue[] = [...search.params];
${lines(
  filters.map(
    (field) => `  if (query.${field.name}) {
    where.push("r.${field.column} = ?");
    params.push(query.${field.name});
  }`,
  ),
)}${filters.length ? "\n" : ""}  const whereSql = \`WHERE \${where.join(" AND ")}\`;
  const [rows, total] = await Promise.all([
    ctx.db.all<${rowType}>(\`SELECT \${COLUMNS} FROM \${FROM} \${whereSql} ORDER BY \${search.orderBy("r.created_at DESC, r.id DESC")} LIMIT ? OFFSET ?\`, [...params, ...search.orderParams, query.limit, query.offset]),
    ctx.db.value<number>(\`SELECT COUNT(*) FROM \${FROM} \${whereSql}\`, params),
  ]);
  return { items: ${booleans.length ? `rows.map(to${type})` : "rows"}, total: total ?? 0 };
}

export async function get${type}(ctx: ModuleContext, id: string): Promise<${type}> {
  ctx.requireRole("member");
  const row = await ctx.db.first<${rowType}>(\`SELECT \${COLUMNS} FROM \${FROM} WHERE r.id = ?\`, [id]);
  if (!row) throw notFound(${q(record)});
  return ${fromRow("row")};
}
${
  linked.length
    ? `
/** Refuses a link to something that is not there. A link that stays as it was is not checked again. */
async function checkLinks(ctx: ModuleContext, input: ${type}Patch, before?: ${type}): Promise<void> {
${lines([
  ...contacts.map((field) => `  if (input.${field.name} && input.${field.name} !== before?.${field.name}) await requireContact(ctx, input.${field.name}, "${field.name}");`),
  ...teammates.map((field) => `  if (input.${field.name} && input.${field.name} !== before?.${field.name}) await assertTeamMember(ctx.db, input.${field.name}, "${field.name}");`),
])}
}
`
    : ""
}${
    contacts.length
      ? `
async function requireContact(ctx: ModuleContext, contactId: string, field: string): Promise<void> {
  const contact = await ctx.db.first<{ archivedAt: string | null }>("SELECT archived_at AS archivedAt FROM contacts WHERE id = ?", [contactId]);
  if (contact && !contact.archivedAt) return;
  const message = contact ? "This contact is archived. Choose another one." : "Choose a contact.";
  throw new AppError(422, "validation_failed", message, { [field]: message });
}
`
      : ""
  }
export async function create${type}(ctx: ModuleContext, raw: ${type}Input): Promise<${type}> {
  const user = ctx.requireRole("member");
  const input = ${variable}InputSchema.parse(raw);
${linked.length ? "  await checkLinks(ctx, input);\n" : ""}  const id = newId("${prefix}");
  await ctx.db.run(\`INSERT INTO ${table} (id, created_by, search_text, \${FIELDS.map((field) => FIELD_COLUMNS[field]).join(", ")}) VALUES (\${placeholders(FIELDS.length + 3)})\`, [
    id,
    user.id,
    searchable(input),
    ...FIELDS.map((field) => stored(input[field])),
  ]);
  await ctx.audit({ action: "${entity}.created", entityType: "${entity}", entityId: id, summary: \`Created ${one} \${input.${title.name}}\` });
  return get${type}(ctx, id);
}

export async function update${type}(ctx: ModuleContext, id: string, raw: ${type}Patch): Promise<${type}> {
  ctx.requireRole("member");
  const patch = ${variable}PatchSchema.parse(raw);
  const before = await get${type}(ctx, id);
  const changed = FIELDS.filter((field) => patch[field] !== undefined && patch[field] !== before[field]);
  if (!changed.length) return before;
${linked.length ? "  await checkLinks(ctx, patch, before);\n" : ""}  const edit: ${type}Patch = Object.fromEntries(changed.map((field) => [field, patch[field]]));
  const search = searchEdit(before, edit, SEARCHED_FIELDS, FIELD_COLUMNS, searchable);
  const { meta } = await ctx.db.run(\`UPDATE ${table} SET \${changed.map((field) => \`\${FIELD_COLUMNS[field]} = ?\`).join(", ")}\${search.set}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?\${search.where}\`, [
    ...changed.map((field) => stored(patch[field])),
    ...search.setParams,
    id,
    ...search.whereParams,
  ]);
  // Someone else's edit came first: repeat this one on what they left.
  if (!meta.changes) return update${type}(ctx, id, edit);
  await ctx.audit({ action: "${entity}.updated", entityType: "${entity}", entityId: id, summary: \`Updated ${one} \${before.${title.name}}: \${changed.join(", ")}\` });
  return get${type}(ctx, id);
}

export async function delete${type}(ctx: ModuleContext, id: string): Promise<void> {
  ctx.requireRole("member");
  const before = await get${type}(ctx, id);
  const { meta } = await ctx.db.run("DELETE FROM ${table} WHERE id = ?", [id]);
  if (!meta.changes) throw notFound(${q(record)});
  await ctx.audit({ action: "${entity}.deleted", entityType: "${entity}", entityId: id, summary: \`Deleted ${one} \${before.${title.name}}\` });
}
`;

  files[`${base}/server/routes.ts`] = `import { Hono } from "hono";
import { getContext } from "@/worker/context";
import type { AppEnv } from "@/worker/env";
import { readJson, readQuery } from "@/worker/lib/validate";
import { ${variable}InputSchema, ${variable}PatchSchema, ${variable}QuerySchema } from "../shared/schema";
import * as service from "./service";

/** Mounted at /api/${id} (signed-in users and API tokens). */
export const ${id}Api = new Hono<AppEnv>()
  .get("/", async (c) => c.json(await service.list${plural}(getContext(c), readQuery(c, ${variable}QuerySchema))))
  .post("/", async (c) => c.json(await service.create${type}(getContext(c), await readJson(c, ${variable}InputSchema)), 201))
  .get("/:id", async (c) => c.json(await service.get${type}(getContext(c), c.req.param("id"))))
  .patch("/:id", async (c) => c.json(await service.update${type}(getContext(c), c.req.param("id"), await readJson(c, ${variable}PatchSchema))))
  .delete("/:id", async (c) => {
    await service.delete${type}(getContext(c), c.req.param("id"));
    return c.json({ ok: true });
  });
`;

  const ID = `${variable}Id`;
  files[`${base}/server/tools.ts`] = `import { z } from "zod";
import { defineTool } from "@/modules/types.server";
import { ${variable}InputSchema, ${variable}PatchSchema, ${variable}QuerySchema } from "../shared/schema";
import * as service from "./service";

/** The same services as the API, for agents. Descriptions say what a tool does, when to use it, and units. */
export const ${id}Tools = [
  defineTool({
    name: "${id}_list",
    title: "List ${many}",
    description: ${q(`Lists ${many}, newest first, as { items, total }. \`q\` looks in ${[...searched.map(sentence), ...contacts.map((field) => `${sentence(field)} name`)].join(", ")}.${filters.length ? ` Filter by ${filters.map((field) => field.name).join(" or ")}.` : ""} Use \`offset\` for the next page.`)},
    input: ${variable}QuerySchema.extend({ limit: z.number().int().min(1).max(100).default(25), offset: z.number().int().min(0).default(0) }),
    readOnly: true,
    run: (input, ctx) => service.list${plural}(ctx, input),
  }),
  defineTool({
    name: "${id}_get",
    title: "Get ${one}",
    description: ${q(`Returns one of the ${many} with all its fields.`)},
    input: z.object({ ${ID}: z.string() }),
    readOnly: true,
    run: ({ ${ID} }, ctx) => service.get${type}(ctx, ${ID}),
  }),
  defineTool({
    name: "${id}_create",
    title: "Create ${one}",
    description: ${q(`Creates one of the ${many}. Needs ${list(required.map((field) => field.name))}.${linkHint(plan)}`)},
    input: ${variable}InputSchema,
    destructive: false,
    run: (input, ctx) => service.create${type}(ctx, input),
  }),
  defineTool({
    name: "${id}_update",
    title: "Update ${one}",
    description: ${q(`Changes one of the ${many}. Send only the fields to change; the others stay as they are.${linkHint(plan)}`)},
    input: z.object({ ${ID}: z.string(), changes: ${variable}PatchSchema }),
    destructive: false,
    idempotent: true,
    run: ({ ${ID}, changes }, ctx) => service.update${type}(ctx, ${ID}, changes),
  }),
  defineTool({
    name: "${id}_delete",
    title: "Delete ${one}",
    description: ${q(`Deletes one of the ${many} for good. It cannot be restored, so ask the person first.`)},
    input: z.object({ ${ID}: z.string() }),
    destructive: true,
    run: async ({ ${ID} }, ctx) => {
      await service.delete${type}(ctx, ${ID});
      return { ok: true };
    },
  }),
];
`;

  files[`${base}/server/index.ts`] = `import type { ServerModule } from "@/modules/types.server";
import { ${id}Api } from "./routes";
import { list${plural} } from "./service";
import { ${id}Tools } from "./tools";

/** ${name} module. See src/modules/${id}/README.md. */
export const ${id}Module: ServerModule = {
  id: "${id}",
  name: ${q(name)},
  description: ${q(`${name}: ${list(fields.slice(0, 5).map(sentence))}.`)},
${contacts.length ? '  requires: ["crm"],\n' : ""}  api: ${id}Api,
  tools: ${id}Tools,
  metrics: [
    {
      key: "${id}.total",
      label: ${q(name)},
      description: ${q(`Number of ${many}.`)},
      format: "number",
      async compute(ctx) {
        return { value: (await ctx.db.value<number>("SELECT COUNT(*) FROM ${table}")) ?? 0 };
      },
    },
  ],
  async search(term, ctx) {
    const { items } = await list${plural}(ctx, { q: term, limit: 8 });
    return items.map((${variable}) => ({ module: "${id}", type: ${q(one)}, id: ${variable}.id, title: ${variable}.${title.name}, href: \`/app/${id}/\${${variable}.id}\` }));
  },
};
`;

  files[`${base}/client/api.ts`] = `import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Page } from "@/shared/api";
import { api, queryString } from "@/app/lib/api";
import type { ${type}, ${type}Input, ${type}Query } from "../shared/schema";

/** Data hooks of ${name}. Query keys start with "${id}", so one invalidate refreshes the module. */

export function use${type}List(params: ${type}Query = {}) {
  return useQuery({ queryKey: ["${id}", "list", params], queryFn: () => api.get<Page<${type}>>(\`/api/${id}\${queryString({ ...params } as Record<string, string | number | undefined>)}\`), placeholderData: (previous) => previous });
}

export function use${type}(id: string) {
  return useQuery({ queryKey: ["${id}", "one", id], queryFn: () => api.get<${type}>(\`/api/${id}/\${id}\`) });
}

/** Creates without an id, changes the fields it is given with one. */
export function useSave${type}(id?: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ${type}Input) => (id ? api.patch<${type}>(\`/api/${id}/\${id}\`, input) : api.post<${type}>("/api/${id}", input)),
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: ["${id}"] }), queryClient.invalidateQueries({ queryKey: ["metrics"] })]),
  });
}

export function useDelete${type}() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(\`/api/${id}/\${id}\`),
    // Not the deleted one: its page is still open and would ask for it again.
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: ["${id}", "list"] }), queryClient.invalidateQueries({ queryKey: ["metrics"] })]),
  });
}
${
  teammates.length
    ? `
/** People to choose from. The same key as in CRM, so it is loaded once. */
export function useTeam() {
  return useQuery({ queryKey: ["core", "team"], queryFn: () => api.get<{ items: Array<{ id: string; name: string }> }>("/api/team").then((data) => data.items), staleTime: 5 * 60_000 });
}
`
    : ""
}`;

  const kit = ["Button", has("boolean") && "CheckboxField", "Dialog", "Field", "FormError", fields.some((f) => ["text", "email", "phone", "url", "date", "time"].includes(f.type)) && "Input", has("money") && "MoneyInput", has("integer", "number", "percent") && "NumberInput", has("choice", "teammate") && "Select", has("long") && "Textarea"];
  const valueType = (field) => (isNullable(field) ? `${NUMBERS.includes(field.type) ? "number" : "string"} | null` : tsType(field, plan));
  files[`${base}/client/${type}Form.tsx`] = `import { useState } from "react";
import { fieldError } from "@/app/lib/api";
import { ${kit.filter(Boolean).join(", ")} } from "@/app/ui";
${contacts.length ? 'import { ContactPicker } from "@/modules/crm/client/ContactPicker";\n' : ""}${has("percent") ? 'import { bpsToPercent, percentToBps } from "@/shared/money";\n' : ""}import { ${lines([...choices.map((field) => constant(field, plan)), `type ${type}`, `type ${type}Input`, ...choices.map((field) => `type ${optionType(field, plan)}`)], ", ")} } from "../shared/schema";
import { useSave${type}${teammates.length ? ", useTeam" : ""} } from "./api";

/** What the form holds. A number, date or link that is not filled in is null. */
interface Values {
${fields.map((field) => `  ${field.name}: ${valueType(field)};`).join("\n")}
}

const empty: Values = { ${fields.map((field) => `${field.name}: ${blank(field)}`).join(", ")} };
const toValues = (${variable}: ${type}): Values => ({ ${fields.map((field) => `${field.name}: ${variable}.${field.name}`).join(", ")} });
/** The values that differ from earlier ones. */
const changed = (values: Values, earlier: Values): Partial<Values> => Object.fromEntries(Object.entries(values).filter(([field, value]) => value !== earlier[field as keyof Values]));
${
  numbers
    ? `
/** A number field holds null when it is empty and when it cannot read the text. Finds the second kind, so a typo is not saved as nothing. */
const findUnread = (form: HTMLFormElement, values: Values) =>
  [...form.querySelectorAll<HTMLInputElement>("input[data-field]")].find((input) => input.value.trim() && values[input.dataset.field as keyof Values] === null);
`
    : ""
}
/** Creates ${one === many ? "a record" : `one of the ${many}`}, or changes the one it is given. The server checks every value; its messages show under the fields. */
export function ${type}Form({ ${variable}, onSaved }: { ${variable}?: ${type}; onSaved: (${variable}: ${type}) => void }) {
  const [saved, setSaved] = useState(${variable} ? toValues(${variable}) : empty);
  const [values, setValues] = useState(saved);
${numbers ? "  const [unread, setUnread] = useState<string>();\n" : ""}${teammates.length ? "  const team = useTeam();\n" : ""}  const save = useSave${type}(${variable}?.id);
  const set = (change: Partial<Values>) => setValues((current) => ({ ...current, ...change }));
  const error = (field: keyof Values) => ${numbers ? '(unread === field ? "Enter a number, such as 12.5." : fieldError(save.error, field))' : "fieldError(save.error, field)"};
  // Only what this person changed is sent, so a colleague's edit of another field stays.
  const changes = changed(values, saved);
  const dirty = Object.keys(changes).length > 0;

  return (
    <form
      className="grid grid-cols-1 gap-4 sm:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
${
  numbers
    ? `        const wrong = findUnread(event.currentTarget, values);
        setUnread(wrong?.dataset.field);
        if (wrong) return wrong.focus();
`
    : ""
}        save.mutate((${variable} ? changes : values) as ${type}Input, {
          onSuccess: (next) => {
            setSaved(toValues(next));
            // What was typed while it was saving stays.
            setValues((current) => ({ ...toValues(next), ...changed(current, values) }));
            onSaved(next);
          },
        });
      }}
    >
${fields.map((field) => control(field, plan)).join("\n")}
      <div className="grid gap-4 sm:col-span-2">
        <FormError error={save.error} />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="default" loading={save.isPending}>
            {${variable} ? "Save changes" : ${q(`Create ${one}`)}}
          </Button>
          {${variable} && dirty ? (
            <Button variant="ghost" onClick={() => (setValues(saved), ${numbers ? "setUnread(undefined), " : ""}save.reset())}>
              Discard
            </Button>
          ) : null}
        </div>
      </div>
    </form>
  );
}

export function New${type}Dialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (${variable}: ${type}) => void }) {
  return (
    <Dialog open={open} onClose={onClose} size="lg" title=${q(`New ${one}`)}>
      <${type}Form onSaved={onCreated} />
    </Dialog>
  );
}
`;

  const helper = `/** The name of a choice. */
const label = (options: ReadonlyArray<{ id: string; label: string }>, id: string) => options.find((option) => option.id === id)?.label ?? id;
`;
  const listedChoices = [...(status ? [status] : []), ...listed.filter((field) => field.type === "choice")];
  const right = (field) => (NUMBERS.includes(field.type) ? ' align="right"' : "");
  const cell = (field) => {
    const value = shown(field, plan, variable);
    return value.startsWith("<") ? value : `{${value}}`;
  };
  /** For the line under the title on phones, where an empty value is left out. */
  const brief = (field) => {
    const value = `${variable}.${field.joined ?? field.name}`;
    const text = shown({ ...field, optional: false }, plan, variable);
    return text === value || !field.optional ? text : `${value} !== null && ${text}`;
  };
  const summary = listed.filter((field) => field.type !== "boolean" && field.type !== "choice").slice(0, 2);
  const kitList = ["Button", listedChoices.length && "Badge", "EmptyState", "ErrorState", "Input", "PageHeader", status && "Select", "Spinner", "Table", "Td", "Th", "Tr"].filter(Boolean).sort();

  files[`${base}/client/${type}ListPage.tsx`] = `import { Boxes, Plus, Search } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { SEARCH_MAX } from "@/shared/search";
${needsFormat ? 'import { useFormat } from "@/app/lib/format";\n' : ""}import { ${kitList.join(", ")} } from "@/app/ui";
${listedChoices.length ? `import { ${listedChoices.map((field) => constant(field, plan)).join(", ")} } from "../shared/schema";\n` : ""}import { use${type}List } from "./api";
import { New${type}Dialog } from "./${type}Form";

const PAGE_SIZE = 50;
${listedChoices.length ? `\n${helper}` : ""}
export default function ${type}ListPage() {
${needsFormat ? "  const format = useFormat();\n" : ""}  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
${status ? `  const filter = ${constant(status, plan)}.find((option) => option.id === params.get("${status.name}"))?.id;\n` : ""}  const offset = Number(params.get("offset")) || 0;
  const [term, setTerm] = useState(q);
  const list = use${type}List({ q: q || undefined, ${status ? `${status.name}: filter, ` : ""}limit: PAGE_SIZE, offset });
  const filtered = Boolean(q${status ? " || filter" : ""});
  // ?new=1 opens the empty form from elsewhere, such as the quick actions.
  const linked = params.get("new") === "1";
  const [creating, setCreating] = useState(false);

  const setParam = useCallback(
    (key: string, value: string | null, options?: { replace: boolean }) =>
      setParams((current) => {
        const next = new URLSearchParams(current);
        if (value) next.set(key, value);
        else next.delete(key);
        if (key !== "offset") next.delete("offset");
        return next;
      }, options),
    [setParams],
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      // Replaced, so Back leaves the list instead of going through every search.
      if (term !== q) setParam("q", term || null, { replace: true });
    }, 250);
    return () => clearTimeout(timer);
  }, [term, q, setParam]);

  const items = list.data?.items ?? [];
  const total = list.data?.total ?? 0;
  const create = (
    <Button variant="default" icon={<Plus />} onClick={() => setCreating(true)}>
      New ${one}
    </Button>
  );

  return (
    <div>
      <PageHeader title=${q(name)} actions={create} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label=${q(`Search ${many}`)} placeholder=${q(`Search ${many}`)} className="pl-9" maxLength={SEARCH_MAX} value={term} onChange={(event) => setTerm(event.target.value)} />
        </div>
${
  status
    ? `        <Select aria-label=${q(status.label)} className="w-auto" value={filter ?? ""} onChange={(event) => setParam("${status.name}", event.target.value || null)}>
          <option value="">${status.label}: all</option>
          {${constant(status, plan)}.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </Select>
`
    : ""
}        <p className="ml-auto text-sm text-muted-foreground">{list.data ? \`\${total} in total\` : null}</p>
      </div>

      {list.error ? <ErrorState error={list.error} retry={() => list.refetch()} /> : null}
      {list.isLoading ? <Spinner /> : null}
      {list.data && items.length === 0 && total > 0 ? (
        <EmptyState
          icon={<Boxes />}
          title="Nothing on this page"
          description=${q(`There are fewer ${many} than before.`)}
          action={<Button onClick={() => setParam("offset", null)}>Go to the first page</Button>}
        />
      ) : null}
      {list.data && total === 0 ? (
        <EmptyState
          icon={<Boxes />}
          title={filtered ? ${q(`No ${many} match`)} : ${q(`No ${many} yet`)}}
          description={filtered ? "Try another search or filter." : ${q("Add the first one here, or ask your agent to.")}}
          action={filtered ? null : create}
        />
      ) : null}
      {items.length > 0 ? (
        <Table>
          <thead>
            <tr>
              <Th>${title.label}</Th>
${lines([...listed.map((field) => `              <Th${right(field)} className="hidden sm:table-cell">${field.label}</Th>`), status && `              <Th>${status.label}</Th>`])}
            </tr>
          </thead>
          <tbody>
            {items.map((${variable}) => (
              <Tr key={${variable}.id}>
                <Td className="wrap-anywhere">
                  <Link to={\`/app/${id}/\${${variable}.id}\`} className="font-medium text-foreground hover:text-primary hover:underline">
                    {${variable}.${title.name}}
                  </Link>
${
  summary.length
    ? `                  <p className="text-xs text-muted-foreground sm:hidden">
                    {${summary.length > 1 ? `[${summary.map(brief).join(", ")}].filter(Boolean).join(" · ")` : brief(summary[0])}}
                  </p>
`
    : ""
}                </Td>
${lines([...listed.map((field) => `                <Td${right(field)} className="hidden ${NUMBERS.includes(field.type) || ["date", "time"].includes(field.type) ? "whitespace-nowrap " : ""}sm:table-cell">${cell(field)}</Td>`), status && `                <Td>\n                  ${cell(status)}\n                </Td>`])}
              </Tr>
            ))}
          </tbody>
        </Table>
      ) : null}
      {items.length > 0 && total > PAGE_SIZE ? (
        <div className="mt-4 flex items-center justify-end gap-2">
          <Button variant="outline" size="sm" disabled={offset === 0} onClick={() => setParam("offset", String(Math.max(0, offset - PAGE_SIZE)))}>
            Previous
          </Button>
          <span className="text-sm text-muted-foreground">
            {offset + 1}–{Math.min(offset + PAGE_SIZE, total)} of {total}
          </span>
          <Button variant="outline" size="sm" disabled={offset + PAGE_SIZE >= total} onClick={() => setParam("offset", String(offset + PAGE_SIZE))}>
            Next
          </Button>
        </div>
      ) : null}
      <New${type}Dialog
        open={creating || linked}
        onClose={() => {
          setCreating(false);
          if (linked) setParam("new", null, { replace: true });
        }}
        onCreated={(${variable}) => navigate(\`/app/${id}/\${${variable}.id}\`, { replace: linked })}
      />
    </div>
  );
}
`;

  files[`${base}/client/${type}DetailPage.tsx`] = `import { ArrowLeft, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useFormat } from "@/app/lib/format";
import { Button, Card, ConfirmDialog, ErrorState, FormError, PageHeader, Spinner, useToast } from "@/app/ui";
import { useDelete${type}, use${type} } from "./api";
import { ${type}Form } from "./${type}Form";

export default function ${type}DetailPage() {
  const { id = "" } = useParams();
  const format = useFormat();
  const navigate = useNavigate();
  const toast = useToast();
  const { data: ${variable}, error, isLoading, refetch } = use${type}(id);
  const remove = useDelete${type}();
  const [deleting, setDeleting] = useState(false);

  if (isLoading) return <Spinner />;
  if (!${variable}) return <ErrorState error={error} retry={() => refetch()} />;
  return (
    <div className="max-w-3xl">
      <PageHeader
        back={
          <Link to="/app/${id}" className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-4" /> ${name}
          </Link>
        }
        title={<span className="wrap-anywhere">{${variable}.${title.name}}</span>}
        description={\`Created \${format.dateTime(${variable}.createdAt)} · changed \${format.relative(${variable}.updatedAt)}\`}
        actions={
          <Button variant="ghost" icon={<Trash2 />} onClick={() => setDeleting(true)}>
            Delete
          </Button>
        }
      />
      <Card className="p-5">
        {/* Keyed by id: another one starts with a fresh form. */}
        <${type}Form key={${variable}.id} ${variable}={${variable}} onSaved={() => toast(${q(`${record} saved.`)})} />
      </Card>
      <ConfirmDialog
        open={deleting}
        title={\`Delete \${${variable}.${title.name}}?\`}
        message={
          <div className="grid gap-3">
            <p>You cannot undo this. The audit log keeps that it was here and who deleted it.</p>
            <FormError error={remove.error} />
          </div>
        }
        confirmLabel=${q(`Delete ${one}`)}
        loading={remove.isPending}
        onConfirm={() => remove.mutate(${variable}.id, { onSuccess: () => (toast(${q(`${record} deleted.`)}), navigate("/app/${id}")) })}
        onClose={() => setDeleting(false)}
      />
    </div>
  );
}
`;

  files[`${base}/client/widgets.tsx`] = `import { Link } from "react-router";
import { WidgetFallback } from "@/app/dashboard/WidgetFallback";
import { use${type}List } from "./api";

export function Recent${plural}Widget() {
  const list = use${type}List({ limit: 6 });
  if (!list.data) return <WidgetFallback query={list} />;
  if (list.data.items.length === 0) return <p className="text-sm text-muted-foreground">No ${many} yet.</p>;
  return (
    <ul className="grid gap-1">
      {list.data.items.map((${variable}) => (
        <li key={${variable}.id}>
          <Link to={\`/app/${id}/\${${variable}.id}\`} className="block truncate rounded-md px-1 py-1.5 text-sm hover:bg-accent">
            {${variable}.${title.name}}
          </Link>
        </li>
      ))}
    </ul>
  );
}
`;

  files[`${base}/client/dev.ts`] = `import type { DevPage } from "@/modules/types.client";

/** Developer panel notes and agent prompts for the ${name} pages (dev mode). */
export const ${id}Dev: DevPage[] = [
  {
    path: "${id}",
    title: ${q(name)},
    summary: ${q(`${name}, newest first, with search${status ? ` and a filter by ${sentence(status)}` : ""}.`)},
    files: [
      { path: "${base}/client/${type}ListPage.tsx", note: "List, search and filter" },
      { path: "${base}/client/${type}Form.tsx", note: "Form for new and existing ones" },
      { path: "${base}/server/service.ts", note: "Services: validation, roles, audit" },
      { path: "${base}/shared/schema.ts", note: "Zod schemas and types" },
      { path: "migrations/${migration}_${id}.sql", note: "Table" },
      { path: "tests/${id}.test.ts", note: "Tests" },
    ],
    tools: ["${id}_list", "${id}_create"],
    prompts: [
      ${q(`Add a field to ${many}: a new migration, the schema, FIELD_COLUMNS in the service, the form, the list and a test.`)},
      ${q(`Emit an event when one of the ${many} changes, and let another module react to it.`)},
    ],
  },
  {
    path: "${id}/:id",
    title: ${q(record)},
    summary: ${q(`One of the ${many}: change its fields or delete it.`)},
    files: [
      { path: "${base}/client/${type}DetailPage.tsx", note: "Page" },
      { path: "${base}/client/${type}Form.tsx", note: "Form" },
      { path: "${base}/server/service.ts", note: "Services" },
    ],
    tools: ["${id}_get", "${id}_update", "${id}_delete"],
    prompts: [${q(`Show the audit log of this one below the form.`)}],
  },
];
`;

  files[`${base}/client/index.tsx`] = `import { Boxes, Plus } from "lucide-react";
import { lazy } from "react";
import type { ClientModule } from "@/modules/types.client";
import { ${id}Dev } from "./dev";

/** ${name}, browser side. Pages are lazy routes; see src/modules/${id}/README.md. */
export const ${id}Client: ClientModule = {
  id: "${id}",
  name: ${q(name)},
  nav: [{ to: "/app/${id}", label: ${q(name)}, icon: Boxes }],
  routes: [
    { path: "${id}", lazy: () => import("./${type}ListPage").then((m) => ({ Component: m.default })) },
    { path: "${id}/:id", lazy: () => import("./${type}DetailPage").then((m) => ({ Component: m.default })) },
  ],
  widgets: [
    {
      type: "${id}.recent",
      title: ${q(`Recent ${many}`)},
      description: ${q(`The latest ${many}.`)},
      defaultSize: { w: 2, h: 1 },
      component: lazy(() => import("./widgets").then((m) => ({ default: m.Recent${plural}Widget }))),
    },
  ],
  quickActions: [{ label: ${q(`New ${one}`)}, to: "/app/${id}?new=1", icon: Plus }],
  dev: ${id}Dev,
};
`;

  const stores = { long: "text", money: "cents", percent: "basis points", number: "decimal", integer: "whole number", date: "YYYY-MM-DD", time: "HH:MM", boolean: "yes or no" };
  files[`${base}/README.md`] = `# ${name}

Describe the job this module does for the business in two sentences.

| | |
| --- | --- |
| Table | \`${table}\` (migrations/${migration}_${id}.sql), ids \`${prefix}_…\` |
| API | \`GET/POST /api/${id}\`, \`GET/PATCH/DELETE /api/${id}/:id\` |
| MCP tools | ${["list", "get", "create", "update", "delete"].map((verb) => `\`${id}_${verb}\``).join(", ")} |
| Screens | \`/app/${id}\` (list, search${status ? ", filter" : ""}, new), \`/app/${id}/:id\` (edit, delete) |
| Metrics | \`${id}.total\` |
| Widgets | \`${id}.recent\` |
| Events | emits: none yet · handles: none yet |
${contacts.length ? "| Requires | `crm`, for contacts |\n" : ""}
## Fields

| Field | Holds | Needed |
| --- | --- | --- |
${fields
  .map((field) => {
    const holds =
      field.type === "choice"
        ? `${field.options.map((option) => `\`${option.id}\``).join(", ")}; \`${field.options[0].id}\` at first`
        : field.type === "contact"
          ? `a contact; answers also have \`${field.joined}\``
          : field.type === "teammate"
            ? `a team member; answers also have \`${field.joined}\``
            : (stores[field.type] ?? field.type);
    return `| \`${field.name}\` | ${holds} | ${required.includes(field) ? "yes" : "no"} |`;
  })
  .join("\n")}

Lists, search and the audit log call each record by \`${title.name}\`.
`;

  const known = { contact: "contactId", teammate: "memberId" };
  const all = fields.map((field) => `${field.name}: ${sample(field, known)}`).join(", ");
  const few = required.map((field) => `${field.name}: ${sample(field, known)}`).join(", ");
  const optional = fields.filter((field) => !required.includes(field));
  const defaults = optional.map((field) => `${field.name}: ${blank(field)}`).join(", ");
  const setUp = lines([
    contacts.length && `  contactId = (await json<{ id: string }>(await t.request("/api/crm/contacts", { method: "POST", cookie: owner, json: { name: "Baltic Build" } }))).id;`,
    teammates.length && `  memberId = (await json<{ user: { id: string } }>(await t.request("/api/me", { cookie: owner }))).user.id;`,
  ]);
  const other = fields.find((field) => field !== title && !linked.includes(field) && field.type !== "boolean") ?? title;
  const otherValue = { choice: q(other.options?.[0].id), email: '"jonas@example.com"', url: '"https://example.com/other"', date: '"2026-04-01"', time: '"09:00"' }[other.type] ?? (NUMBERS.includes(other.type) ? "7" : '"Something else"');

  files[`tests/${id}.test.ts`] = `import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ${type}, ${type}Input } from "@/modules/${id}/shared/schema";
import type { Page } from "@/shared/api";
import { createTestApp, json, type TestApp } from "./helpers";

let t: TestApp;
let owner: string;
${lines([contacts.length && "let contactId: string;", teammates.length && "let memberId: string;"])}${linked.length ? "\n" : ""}
beforeAll(async () => {
  t = await createTestApp();
  owner = await t.signIn();
${setUp ? `${setUp}\n` : ""}});
afterAll(() => t.dispose());

/** Every field filled in. */
const full = (): ${type}Input => ({ ${all} });
const post = (input: object) => t.request("/api/${id}", { method: "POST", cookie: owner, json: input });
const create = async (input: object = full()) => json<${type}>(await post(input));
const list = async (query = "") => json<Page<${type}>>(await t.request(\`/api/${id}\${query}\`, { cookie: owner }));

describe("${id}", () => {
  it("keeps every field, and finds it again", async () => {
    const ${variable} = await create();
    expect(${variable}).toMatchObject(full());
    expect(await json(await t.request(\`/api/${id}/\${${variable}.id}\`, { cookie: owner }))).toEqual(${variable});
    expect((await list(\`?q=\${encodeURIComponent(${variable}.${title.name})}\`)).items).toContainEqual(${variable});
    expect((await list("?q=nothing-like-this")).total).toBe(0);
${status ? `    expect((await list(\`?${status.name}=\${${variable}.${status.name}}\`)).items).toContainEqual(${variable});\n${status.options.length > 1 ? `    expect((await list("?${status.name}=${status.options[0].id}")).items).not.toContainEqual(${variable});\n` : ""}` : ""}  });

  it("finds words without accents, in any order, also after a change", async () => {
    const { id } = await create({ ...full(), ${title.name}: "Žalias ąžuolas" });
    expect((await list("?q=azuolas%20zalias")).items.map((${variable}) => ${variable}.id)).toEqual([id]);
    await t.request(\`/api/${id}/\${id}\`, { method: "PATCH", cookie: owner, json: { ${title.name}: "Šviesus klevas" } });
    expect((await list("?q=sviesus")).items.map((${variable}) => ${variable}.id)).toEqual([id]);
    expect((await list("?q=azuolas")).total).toBe(0);
  });

  it("needs only ${list(required.map(sentence))}", async () => {
    expect(await create({ ${few} })).toMatchObject({ ${defaults} });
    const response = await post({});
    expect(response.status).toBe(422);
    const { error } = await json<{ error: { issues: Record<string, string> } }>(response);
    expect(Object.keys(error.issues).sort()).toEqual([${required
      .map((field) => q(field.name))
      .sort()
      .join(", ")}]);
  });

  it("changes only the fields it is sent, and says so in the audit log", async () => {
    const before = await create();
    const after = await json<${type}>(await t.request(\`/api/${id}/\${before.id}\`, { method: "PATCH", cookie: owner, json: { ${other.name}: ${otherValue} } }));
    expect(after).toEqual({ ...before, ${other.name}: ${otherValue}, updatedAt: after.updatedAt });
    const { results } = await t.db.prepare("SELECT action FROM audit_log WHERE entity_id = ? ORDER BY created_at").bind(before.id).all<{ action: string }>();
    expect(results.map((entry) => entry.action)).toEqual(["${entity}.created", "${entity}.updated"]);
  });
${
  contacts.length
    ? `
  it("refuses a contact that is not there", async () => {
    const response = await post({ ...full(), ${contacts[0].name}: "ct_nobody" });
    expect(response.status).toBe(422);
    expect(await json(response)).toMatchObject({ error: { issues: { ${contacts[0].name}: "Choose a contact." } } });
  });
`
    : ""
}
  it("deletes", async () => {
    const { id } = await create();
    expect((await t.request(\`/api/${id}/\${id}\`, { method: "DELETE", cookie: owner })).status).toBe(200);
    expect((await t.request(\`/api/${id}/\${id}\`, { cookie: owner })).status).toBe(404);
  });

  it("is closed to people who are not signed in", async () => {
    expect((await t.request("/api/${id}")).status).toBe(401);
    expect((await t.request("/api/${id}", { method: "POST", json: full() })).status).toBe(401);
  });

  it("gives agents the same", async () => {
    const token = await t.createToken(owner);
    const call = async (name: string, args: object) =>
      (await json<{ result: { isError?: boolean; structuredContent: ${type} & Page<${type}> } }>(await t.request("/mcp", { method: "POST", token, json: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } } }))).result;
    const { id } = (await call("${id}_create", full())).structuredContent;
    expect((await call("${id}_update", { ${ID}: id, changes: { ${other.name}: ${otherValue} } })).structuredContent.${other.name}).toBe(${otherValue});
    expect((await call("${id}_list", {})).structuredContent.items.map((${variable}) => ${variable}.id)).toContain(id);
    await call("${id}_delete", { ${ID}: id });
    expect((await call("${id}_get", { ${ID}: id })).isError).toBe(true);
  });
});
`;

  return files;
}

// https://tc39.es/ecma262/#prod-ReservedWord, and what modules and TypeScript add.
const RESERVED_WORDS = new Set(
  "arguments await break case catch class const continue debugger default delete do else enum eval export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof undefined var void while with yield".split(" "),
);

/**
 * Gives the record another name in the code when its own would clash there:
 * "Cases" would need a variable called case, "Queries" a second useQuery. Finds
 * it by looking at the files themselves, so there is no list to keep up to date.
 */
export function withSafeNames(plan) {
  // Words people read are left out, so a page that says "New booking" does not clash with a variable called booking.
  const words = { id: "zz", name: "0", one: "0", many: "0", record: "0", entity: "0", table: "zz" };
  const files = Object.entries(moduleFiles({ ...plan, ...words, type: "Zqx", variable: "zqx", plural: "Zqxes" }, { migration: "0000", seed: "00" })).filter(([path]) => /\.tsx?$/u.test(path));
  const labels = new Set(plan.fields.map((field) => field.label));
  const clashes = files.some(([, content]) => {
    const code = content
      .replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*$|"(?:[^"\\\n]|\\.)*"/gmu, "")
      .replace(/(?<=>)[^<>{}\n]+(?=<\/)/gu, (text) => (labels.has(text) ? "" : text))
      // Properties live in their object, not next to a variable.
      .replace(/(?<!\.)\.[A-Za-z_$][\w$]*|[A-Za-z_$][\w$]*\??:/gu, " ");
    const names = [...new Set(code.match(/[A-Za-z_$][\w$]*/gu))];
    const others = new Set(names.filter((name) => !/zqx/iu.test(name)));
    return names.some((name) => {
      if (!/zqx/iu.test(name)) return false;
      const actual = name.replaceAll("Zqxes", plan.plural).replaceAll("Zqx", plan.type).replaceAll("zqx", plan.variable);
      return others.has(actual) || RESERVED_WORDS.has(actual);
    });
  });
  return clashes ? { ...plan, ...codeNames(`${plan.type}Record`, `${plan.type}Records`) } : plan;
}

function linkHint({ contacts, teammates }) {
  return lines([contacts.length && " Look up contacts with crm_list_contacts.", teammates.length && " Look up people with core_list_team."], "");
}

const list = (items) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : (items[0] ?? ""));

/** Items joined with commas, broken into lines of about 150 characters. */
function wrapped(items, indent) {
  const rows = [[]];
  for (const item of items) {
    if (rows.at(-1).join(", ").length > 120) rows.push([]);
    rows.at(-1).push(item);
  }
  return rows.map((row) => row.join(", ")).join(`,\n${indent}`);
}
