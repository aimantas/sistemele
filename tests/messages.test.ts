import { describe, expect, it } from "vitest";
import { z } from "zod";
import { leadInputSchema } from "@/modules/crm/shared/schema";
import { patchSchema } from "@/shared/zod";
import "@/shared/zod-messages";

/** The first message for `value` in a form field called `name`. */
function message(schema: z.ZodType, value: unknown, name = "field"): string | undefined {
  return z.object({ [name]: schema }).safeParse({ [name]: value }).error?.issues[0]?.message;
}

const FILL_IN = "Fill this in.";
const EMAIL = "Enter a valid email, like name@company.com.";
const DATE = "Enter a date, like 2026-11-18.";

describe("messages for schemas without their own", () => {
  it("asks for what is missing", () => {
    for (const value of [undefined, null, ""]) expect(message(z.string().min(1), value)).toBe(FILL_IN);
    expect(message(z.string().trim().min(1), "   ")).toBe(FILL_IN);
    expect(message(z.number().int().min(0), undefined)).toBe(FILL_IN);
    expect(message(z.number(), "")).toBe(FILL_IN);
    expect(message(z.boolean(), null)).toBe(FILL_IN);
  });

  it.each([
    [z.string().max(120), "a".repeat(121), "Use at most 120 characters."],
    [z.string().max(5000), "a".repeat(5001), "Use at most 5,000 characters."],
    [z.string().max(1), "ab", "Use at most 1 character."],
    [z.string().min(2), "a", "Use at least 2 characters."],
    [z.string().length(3), "EU", "Use exactly 3 characters."],
    [z.string().max(0), "a", "Leave this empty."],
    [z.string(), 5, "Enter text."],
    [z.array(z.string()).min(1), [], "Add at least 1 item."],
    [z.array(z.string()).min(2), ["a"], "Add at least 2 items."],
    [z.array(z.string()).max(2), ["a", "b", "c"], "Use at most 2 items."],
  ])("says how long a text or list may be (%#)", (schema, value, expected) => {
    expect(message(schema, value)).toBe(expected);
  });

  it.each([
    [z.number().min(0).max(100), 101, "Enter a number from 0 to 100."],
    [z.number().min(0).max(100), -1, "Enter a number from 0 to 100."],
    [z.number().min(0).max(100), "ten", "Enter a number from 0 to 100."],
    [z.number().min(0).max(100), Number.NaN, "Enter a number from 0 to 100."],
    [z.number().int().min(1).max(200), 1.5, "Enter a whole number from 1 to 200."],
    [z.number().int().min(1).max(200), 0, "Enter a number from 1 to 200."],
    [z.number().int(), 1.5, "Enter a whole number."],
    [z.number(), "ten", "Enter a number."],
    [z.number().min(0), -1, "Enter a number of 0 or more."],
    [z.number().max(10), 11, "Enter a number up to 10."],
    [z.number().positive(), 0, "Enter a number above 0."],
    [z.number().positive().max(1_000_000), 0, "Enter a number above 0, up to 1,000,000."],
    [z.number().min(0).lt(5), 5, "Enter a number of 0 or more, below 5."],
    [z.number().multipleOf(0.25), 0.3, "Use a multiple of 0.25."],
  ])("puts both limits in the message for a number (%#)", (schema, value, expected) => {
    expect(message(schema, value)).toBe(expected);
  });

  it("shows limits on cents and basis points the way people type them", () => {
    const cents = z.number().int().min(0).max(100_000_000);
    expect(message(cents, -1, "priceCents")).toBe("Enter an amount from 0.00 to 1,000,000.00.");
    expect(message(cents, 12.5, "priceCents")).toBe("Use whole cents, like 1250 for 12.50.");
    expect(message(z.number().int().min(0), -1, "valueCents")).toBe("Enter an amount of 0.00 or more.");
    const rate = z.number().int().min(0).max(10_000);
    expect(message(rate, 10_001, "vatRateBps")).toBe("Enter a percentage from 0% to 100%.");
    expect(message(rate, 0.21, "vatRateBps")).toBe("Use whole basis points, like 2100 for 21%.");
  });

  it.each([
    [z.email(), "ruta@", EMAIL],
    [z.email(), "", EMAIL],
    [z.url(), "company.com", "Enter a full address, like https://company.com."],
    [z.iso.date(), "18.11.2026", DATE],
    [z.iso.datetime(), "2026-11-18", "Enter a date and time, like 2026-11-18T09:30:00Z."],
    [z.string().startsWith("https://"), "http://a.b", 'Start with "https://".'],
    [z.string().regex(/^\d+$/u), "abc", "Check the format."],
    [z.enum(["open", "won", "lost"]), "done", "Choose one of: open, won, lost."],
    [z.literal(1), 2, "Use 1."],
  ])("shows what a valid value looks like (%#)", (schema, value, expected) => {
    expect(message(schema, value)).toBe(expected);
  });

  it("looks inside a field that accepts more than one kind of value", () => {
    const optionalEmail = z.union([z.literal(""), z.email()]);
    expect(message(optionalEmail, "ruta@")).toBe(EMAIL);
    expect(message(optionalEmail, null)).toBe(FILL_IN);
    expect(message(z.union([z.literal(""), z.iso.date(), z.iso.datetime()]), "tomorrow")).toBe(DATE);
    expect(message(z.union([z.literal(1), z.literal(2)]), 3)).toBe("Choose one of: 1, 2.");
    expect(message(z.discriminatedUnion("type", [z.object({ type: z.literal("page") }), z.object({ type: z.literal("post") })]), { type: "note" })).toBe("Choose one of: page, post.");
  });

  it("explains a body of the wrong shape", () => {
    const error = (schema: z.ZodType, value: unknown) => schema.safeParse(value).error?.issues[0]?.message;
    expect(error(z.object({}), "text")).toBe("Send a JSON object.");
    expect(error(z.array(z.string()), {})).toBe("Send a list.");
    expect(error(z.strictObject({ name: z.string() }), { name: "A", nmae: "B" })).toBe("Unknown field: nmae.");
    expect(error(z.boolean(), "yes")).toBe("Use true or false.");
    expect(error(z.string().refine(() => false), "a")).toBe("Check this value.");
  });

  it("leaves the messages a schema brings itself alone", () => {
    const issues = (schema: z.ZodType, value: unknown) => Object.fromEntries((schema.safeParse(value).error?.issues ?? []).map((issue) => [issue.path.join("."), issue.message]));
    expect(issues(leadInputSchema, { name: "", email: "ruta@", company: "a".repeat(201) })).toEqual({
      name: "Enter a name.",
      email: "Enter a valid email.",
      company: "Use at most 200 characters.",
    });
    expect(issues(patchSchema(leadInputSchema), { name: "" })).toEqual({ name: "Enter a name." });
  });
});
