// Reads the arguments of `npm run module:new` into a plan: names, fields and
// their columns. Throws a FieldError that says what to change; writes nothing.

export class FieldError extends Error {}

/** Every field type, as shown in the usage text and docs/modules.md. */
export const TYPES = {
  text: "One line, up to 200 characters",
  long: "Several lines, up to 5,000 characters",
  email: "An email address",
  phone: "A phone number",
  url: "A web address",
  integer: "A whole number",
  number: "A number with decimals",
  money: "An amount, stored in cents",
  percent: "0–100%, stored in basis points",
  date: "A calendar date",
  time: "A time of day, such as 14:30",
  boolean: "Yes or no, no at first",
  contact: "A contact from CRM",
  teammate: "A person on the team",
};

// Paths of the core API and the admin panel.
const RESERVED_IDS = "admin api app audit auth core dashboard design email events login logout mcp me metrics modules public search settings setup team users".split(" ");

// https://www.sqlite.org/lang_keywords.html
const SQL_KEYWORDS = new Set(
  "abort action add after all alter always analyze and as asc attach autoincrement before begin between by cascade case cast check collate column commit conflict constraint create cross current current_date current_time current_timestamp database default deferrable deferred delete desc detach distinct do drop each else end escape except exclude exclusive exists explain fail filter first following for foreign from full generated glob group groups having if ignore immediate in index indexed initially inner insert instead intersect into is isnull join key last left like limit match materialized natural no not nothing notnull null nulls of offset on or order others outer over partition plan pragma preceding primary query raise range recursive references regexp reindex release rename replace restrict returning right rollback row rows savepoint select set table temp temporary then ties to transaction trigger unbounded union unique update using vacuum values view virtual when where window with without".split(" "),
);

// Names the generated files import or that TypeScript owns.
const TAKEN_TYPES = new Set(
  "Array Badge Boxes Button Card Contact ContactPicker Date Dialog Error Event Field File Function Input Item Link Map Node Number Object Page Plus Product Promise Record Request Response Role Search Select Set Spinner SqlValue String Symbol Table Td Th Tr".split(" "),
);

const ascii = (text) => text.normalize("NFD").replace(/\p{M}/gu, "");
/** "Start date", "start_date" and "startDate" are the same three ways to write one name. */
const words = (text) =>
  ascii(text)
    .replace(/([a-z0-9])([A-Z])/gu, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter(Boolean);
const capital = (word) => word.slice(0, 1).toUpperCase() + word.slice(1);
const pascal = (list) => list.map(capital).join("");
const camel = (list) => list[0] + pascal(list.slice(1));

/** What one of them is called, for regular English plurals. Others are given as "Staff/Employee". */
export function singular(name) {
  if (/people$/iu.test(name)) return name.replace(/people$/iu, (match) => (match[0] === "P" ? "Person" : "person"));
  if (/[^aeiou]ies$/iu.test(name)) return name.replace(/ies$/iu, "y");
  if (/(?:ss|x|ch|sh)es$/iu.test(name)) return name.slice(0, -2);
  return /[^s]s$/iu.test(name) && !/(?:us|is)$/iu.test(name) ? name.slice(0, -1) : name;
}

const typeList = () => `${Object.keys(TYPES).join(", ")}, or choices such as new|confirmed|done`;

/** "price:money?" → one field of the plan. */
function parseField(text) {
  const match = /^([^:]+):([^?]+)(\?)?$/u.exec(text);
  if (!match) throw new FieldError(`Write "${text}" as name:type, for example price:money. A question mark at the end makes it optional.`);
  const parts = words(match[1]);
  const type = match[2].trim();
  const optional = Boolean(match[3]);
  if (!parts.length || !/^[a-z]/u.test(parts[0])) throw new FieldError(`"${match[1].trim()}" cannot be a field name. Start with a letter from a to z.`);
  const label = capital(parts.join(" "));
  const field = { name: camel(parts), column: parts.join("_"), label, type, optional };

  if (type.includes("|")) {
    if (optional) throw new FieldError(`${label}: choices always have a value, the first one at first. Leave out the question mark, or add a choice such as none.`);
    const options = type.split("|").map((choice) => ({ id: words(choice).join("_"), label: capital(choice.trim()) }));
    if (options.some((option) => !option.id)) throw new FieldError(`${label}: separate the choices with |, for example new|confirmed|done.`);
    if (new Set(options.map((option) => option.id)).size < options.length) throw new FieldError(`${label}: two of the choices are the same.`);
    return check({ ...field, type: "choice", options });
  }
  if (!Object.hasOwn(TYPES, type)) throw new FieldError(`${label}: there is no type "${type}". Use ${typeList()}.`);
  if (type === "boolean" && optional) throw new FieldError(`${label}: a boolean is no until someone says yes, so leave out the question mark.`);
  if (type === "money") return check({ ...field, name: `${field.name}Cents`, column: `${field.column}_cents` });
  if (type === "percent") return check({ ...field, name: `${field.name}Bps`, column: `${field.column}_bps` });
  if (type === "contact" || type === "teammate") return check({ ...field, name: `${field.name}Id`, column: `${field.column}_id`, joined: `${field.name}Name`, alias: `${field.column}_row` });
  return check(field);
}

const OWN = new Set(["id", "createdAt", "updatedAt", "createdBy", "q", "limit", "offset"]);

function check(field) {
  if (OWN.has(field.name)) throw new FieldError(`${field.label}: every record already has ${field.name}, or lists use it. Choose another name.`);
  if (SQL_KEYWORDS.has(field.column)) throw new FieldError(`${field.label}: "${field.column}" is a word SQL keeps for itself. Try ${field.column}_name or ${field.column}_no.`);
  return field;
}

export function parseFields(text) {
  const fields = text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map(parseField);
  const seen = new Set();
  for (const name of fields.flatMap((field) => [field.name, field.joined].filter(Boolean))) {
    if (seen.has(name)) throw new FieldError(`Two fields would be called ${name}. Rename one.`);
    seen.add(name);
  }
  return fields;
}

/**
 * The whole plan. `taken` says what exists already: { tables, prefixes }.
 */
export function planModule({ id, rawName, rawFields, taken }) {
  if (!/^[a-z][a-z0-9]{1,30}$/u.test(id ?? "")) throw new FieldError("Give the module an id of lowercase letters and digits, for example bookings.");
  if (RESERVED_IDS.includes(id)) throw new FieldError(`"${id}" is a path of the core. Choose another id.`);
  const [name, one] = (rawName?.trim() || capital(id)).split("/").map((part) => part.trim());
  if (!name || one === "") throw new FieldError('Write the name as "Bookings", or as "Staff/Employee" when one of them has another name.');
  for (const part of [name, one ?? name]) if (/["\\`$<>{}]/u.test(part)) throw new FieldError(`Use letters, digits and spaces in the name, not ${part}.`);

  const fields = parseFields(rawFields?.trim() || "name:text, notes:long?");
  const title = fields.find((field) => field.type === "text" && !field.optional);
  if (!title) throw new FieldError("Add at least one text field that is not optional, such as name:text. Lists, search and the audit log call each record by it.");

  const record = one ?? singular(name);
  const recordWords = words(record).length ? words(record) : [id];
  const one_ = pascal(recordWords);
  const type = TAKEN_TYPES.has(one_) || !/^[A-Z]/u.test(one_) ? `${capital(id)}Entry` : one_;
  const many = words(name).length ? words(name) : [id];

  const wanted = many.join("_");
  const table = SQL_KEYWORDS.has(wanted) || taken.tables.includes(wanted) || !/^[a-z]/u.test(wanted) ? `${id}_records` : wanted;
  if (taken.tables.includes(table)) throw new FieldError(`There is a table called ${table} already. Choose another id.`);

  // Two or three letters that say whose id it is: bk_01jd….
  const consonants = id[0] + id.slice(1).replace(/[aeiou]/gu, "");
  const prefix = [id.slice(0, 3), consonants.slice(0, 3), consonants.slice(0, 2), id.slice(0, 4), id].find((candidate) => candidate.length > 1 && !taken.prefixes.includes(candidate)) ?? id;

  return {
    id,
    name,
    /** "booking", "bookings" in the middle of a sentence. */
    one: lower(record),
    many: lower(name),
    record: capital(record),
    type,
    /** In the audit log: "booking" in booking.created. */
    entity: recordWords.join("_"),
    variable: type[0].toLowerCase() + type.slice(1),
    plural: `${pascal(many)}` === type || !/^[A-Z]/u.test(pascal(many)) ? `${type}List` : pascal(many),
    table,
    prefix,
    fields,
    title,
    /** The first choice field: the badge and the filter of the list. */
    status: fields.find((field) => field.type === "choice"),
    contacts: fields.filter((field) => field.type === "contact"),
    teammates: fields.filter((field) => field.type === "teammate"),
  };
}

/** Lowercase, except for words that are abbreviations: "VAT returns". */
function lower(name) {
  return name
    .split(" ")
    .map((word) => (/^\p{Lu}{2,}/u.test(word) ? word : word.toLowerCase()))
    .join(" ");
}
