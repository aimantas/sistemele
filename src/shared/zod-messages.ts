import { z } from "zod";
import { config } from "../../sistemele.config";

type Issue = z.core.$ZodRawIssue;

const FILL_IN = "Fill this in.";
const CHECK_VALUE = "Check this value.";

const TYPES: Record<string, string> = {
  string: "Enter text.",
  bigint: "Enter a whole number.",
  boolean: "Use true or false.",
  date: "Enter a date, like 2026-11-18.",
  array: "Send a list.",
  tuple: "Send a list.",
  object: "Send a JSON object.",
  record: "Send a JSON object.",
};

const FORMATS: Record<string, string> = {
  email: "Enter a valid email, like name@company.com.",
  url: "Enter a full address, like https://company.com.",
  date: "Enter a date, like 2026-11-18.",
  datetime: "Enter a date and time, like 2026-11-18T09:30:00Z.",
  time: "Enter a time, like 09:30.",
  lowercase: "Use lowercase letters.",
  uppercase: "Use capital letters.",
};

/** What a numeric field asks for and how its limits read. */
interface Unit {
  name: string;
  show: (value: number) => string;
  /** The message for a fraction, when "a whole number" would not say enough. */
  whole?: string;
  /** What a program sends, with an example, when a form shows something else. */
  stored?: { name: string; example: string };
}

const decimal = new Intl.NumberFormat(config.locale, { maximumFractionDigits: 10 });
const money = new Intl.NumberFormat(config.locale, { minimumFractionDigits: 2 });

const NUMBER: Unit = { name: "a number", show: (value) => decimal.format(value) };
const DATE: Unit = { name: "a date", show: (value) => new Date(value).toISOString().slice(0, 10) };
const AMOUNT: Unit = { name: "an amount", show: (cents) => money.format(cents / 100), whole: "Use whole cents, like 1250 for 12.50.", stored: { name: "cents", example: "1250 = 12.50" } };
const PERCENTAGE: Unit = { name: "a percentage", show: (bps) => `${decimal.format(bps / 100)}%`, whole: "Use whole basis points, like 2100 for 21%.", stored: { name: "basis points", example: "2100 = 21%" } };

/** People type cents as amounts and basis points as percentages, so their limits read that way too. */
function unitOf(issue: Issue): Unit {
  const field = String(issue.path?.at(-1) ?? "");
  if (field.endsWith("Cents")) return AMOUNT;
  if (field.endsWith("Bps")) return PERCENTAGE;
  return issue.origin === "date" ? DATE : NUMBER;
}

interface Limit {
  value: unknown;
  inclusive?: boolean;
}

function limitsOf(issue: Issue): { min?: Limit; max?: Limit } {
  const limits: { min?: Limit; max?: Limit } = {};
  for (const check of (issue.schema?._zod.def.checks ?? []) as z.core.$ZodChecks[]) {
    const def = check._zod.def;
    if (def.check === "greater_than") limits.min = def;
    if (def.check === "less_than") limits.max = def;
  }
  // The limit that was broken, also when a field has two of the same kind.
  if (issue.code === "too_small") limits.min = { value: issue.minimum, inclusive: issue.inclusive };
  if (issue.code === "too_big") limits.max = { value: issue.maximum, inclusive: issue.inclusive };
  return limits;
}

/** " from 0 to 100", " above 0, up to 1,000,000", " of 1 or more", or nothing for a field without limits. */
function limitsText(issue: Issue, unit: Unit): string {
  const { min, max } = limitsOf(issue);
  const low = min && unit.show(Number(min.value));
  const high = max && unit.show(Number(max.value));
  if (min?.inclusive && max?.inclusive) return ` from ${low} to ${high}`;
  const from = min && (min.inclusive ? ` of ${low} or ${unit === DATE ? "later" : "more"}` : ` above ${low}`);
  const to = max && (max.inclusive ? ` up to ${high}` : ` below ${high}`);
  return [from, to].filter(Boolean).join(",");
}

/** "Send a whole number of cents, 0 to 1000000000 (1250 = 12.50)." Limits as amounts would make a program send 100 for 100.00. */
function storedMessage(issue: Issue, { name, example }: NonNullable<Unit["stored"]>): string {
  const { min, max } = limitsOf(issue);
  const low = min && Number(min.value) + (min.inclusive ? 0 : 1);
  const high = max && Number(max.value) - (max.inclusive ? 0 : 1);
  const range = low === undefined ? high !== undefined && `up to ${high}` : high === undefined ? `${low} or more` : `${low} to ${high}`;
  return `Send a whole number of ${name}${range ? `, ${range}` : ""} (${example}).`;
}

function numberMessage(issue: Issue): string {
  const unit = unitOf(issue);
  const fraction = issue.code === "invalid_type" && issue.expected === "int";
  if (fraction && unit.whole) return unit.whole;
  // Forms send numbers, so any other type comes from a program.
  if (issue.code === "invalid_type" && unit.stored) return storedMessage(issue, unit.stored);
  return `Enter ${fraction ? "a whole number" : unit.name}${limitsText(issue, unit)}.`;
}

/** How long a text, list or file may be. */
function lengthMessage(issue: z.core.$ZodRawIssue<z.core.$ZodIssueTooSmall | z.core.$ZodIssueTooBig>): string {
  const limit = Number(issue.code === "too_small" ? issue.minimum : issue.maximum);
  const unit = issue.origin === "string" ? "character" : issue.origin === "file" ? "byte" : "item";
  const count = `${decimal.format(limit)} ${unit}${limit === 1 ? "" : "s"}`;
  if (issue.exact) return `Use exactly ${count}.`;
  if (issue.code === "too_big") return limit === 0 ? "Leave this empty." : `Use at most ${count}.`;
  if (unit === "item") return `Add at least ${count}.`;
  return limit === 1 ? FILL_IN : `Use at least ${count}.`;
}

function formatMessage(issue: z.core.$ZodRawIssue<z.core.$ZodIssueInvalidStringFormat>): string {
  if (issue.format === "starts_with") return `Start with "${issue.prefix}".`;
  if (issue.format === "ends_with") return `End with "${issue.suffix}".`;
  if (issue.format === "includes") return `Include "${issue.includes}".`;
  return FORMATS[issue.format] ?? "Check the format.";
}

function choiceMessage(values: readonly unknown[]): string {
  const choices = values.filter((value) => value !== "").map(String);
  if (!choices.length) return "Leave this empty.";
  return choices.length === 1 ? `Use ${choices[0]}.` : `Choose one of: ${choices.join(", ")}.`;
}

/** A value that fits none of the shapes a field allows, for example "empty or an email". */
function unionMessage(issue: z.core.$ZodRawIssue<z.core.$ZodIssueInvalidUnion>): string {
  if (issue.options) return choiceMessage(issue.options as unknown[]);
  const reasons = issue.errors.flat().filter((reason) => reason.path.length === 0);
  const reason = reasons.find(({ code }) => code !== "invalid_value");
  if (reason) return reason.message;
  const choices = reasons.flatMap((choice) => (choice.code === "invalid_value" ? choice.values : []));
  return choices.length ? choiceMessage(choices) : CHECK_VALUE;
}

const isNumeric = (issue: Issue) => ["number", "int", "bigint", "date"].includes(String(issue.code === "invalid_type" ? issue.expected : issue.origin));

/**
 * The sentence for an issue whose schema has no message of its own. Zod's
 * defaults ("Too small: expected string to have >=1 characters") are written
 * for developers; these stand under form fields and in API and MCP errors.
 */
const explainIssue: z.core.$ZodErrorMap = (issue) => {
  switch (issue.code) {
    case "invalid_type":
      if (issue.input === undefined || issue.input === null || issue.input === "") return FILL_IN;
      if (issue.expected === "number" || issue.expected === "int") return numberMessage(issue);
      return TYPES[issue.expected] ?? CHECK_VALUE;
    case "too_small":
    case "too_big":
      return isNumeric(issue) ? numberMessage(issue) : lengthMessage(issue);
    case "invalid_format":
      return formatMessage(issue);
    case "invalid_value":
      return choiceMessage(issue.values);
    case "invalid_union":
      return unionMessage(issue);
    case "unrecognized_keys":
      return `Unknown ${issue.keys.length === 1 ? "field" : "fields"}: ${issue.keys.join(", ")}.`;
    case "not_multiple_of":
      return `Use a multiple of ${decimal.format(issue.divisor)}.`;
    default:
      return CHECK_VALUE;
  }
};

/**
 * The same for MCP tools, where nobody looks at a form: limits are in the unit
 * the tool takes, and an empty value is not a reason to invent one.
 */
export const explainToolIssue: z.core.$ZodErrorMap = (issue) => {
  if (issue.input === null || issue.input === "") return "Send a value, or leave the field out if it is optional.";
  if (issue.code === "invalid_type" && issue.input === undefined) return "This field is required.";
  const { stored } = unitOf(issue);
  return stored && isNumeric(issue) ? storedMessage(issue, stored) : explainIssue(issue);
};

// Imported by src/worker/app.ts only: the dashboard shows what the server answers.
// If a form checks its input in the browser, import this file in src/app/main.tsx too.
z.config({ customError: explainIssue });
