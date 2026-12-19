import { describe, expect, it } from "vitest";
import { bpsToPercent, centsToInput, formatMoney, parseMoneyInput, percentToBps } from "@/shared/money";
import { numberToInput, parseNumberInput } from "@/shared/numbers";

describe("parseMoneyInput", () => {
  it("reads amounts the way people write them", () => {
    for (const text of ["1500.4", "1500,4", "1500.40", "1,500.40", "1.500,40", "1 500,40", "1 500.40", " 1,500.40 "]) {
      expect(parseMoneyInput(text), text).toBe(150_040);
    }
    for (const text of ["1500", "1500.", "1,500", "1 500", "1500,00"]) expect(parseMoneyInput(text), text).toBe(150_000);
    for (const text of ["1,234,567.89", "1.234.567,89", "1 234 567,89"]) expect(parseMoneyInput(text), text).toBe(123_456_789);
    expect(parseMoneyInput("1.500.000")).toBe(150_000_000);
    expect(parseMoneyInput("12,50")).toBe(1250);
    expect(parseMoneyInput(".5")).toBe(50);
    expect(parseMoneyInput("0")).toBe(0);
  });

  it("takes normal, no-break, narrow and thin spaces", () => {
    for (const space of [" ", "\u00a0", "\u202f", "\u2009"]) expect(parseMoneyInput(`1${space}500,40`)).toBe(150_040);
  });

  it("takes one currency sign on either side", () => {
    for (const text of ["€1,500.40", "€ 1.500,40", "1 500,40 €", "$1500.40", "1500.40£"]) expect(parseMoneyInput(text), text).toBe(150_040);
    for (const text of ["€", "€5€", "5€0"]) expect(parseMoneyInput(text), text).toBeNull();
  });

  it("reads back every amount the app prints", () => {
    for (const locale of ["en-IE", "en-US", "lt-LT", "de-DE", "fr-FR", "nl-NL", "es-ES"]) {
      for (const cents of [0, 5, 1250, 99_999, 150_040, 150_000, 1_234_567, 123_456_789]) {
        const printed = formatMoney(cents, "EUR", locale);
        expect(parseMoneyInput(printed), `${locale}: ${printed}`).toBe(cents);
      }
    }
  });

  it("gives null, never 0, for text that is not an amount", () => {
    const unreadable = ["", " ", "abc", "12 eur", "1e3", "-5", ".", ",", "1..5", "1,,500"];
    const tooManyDecimals = ["12.345", "1.500", "0,500", "1,500.405", "1,5000", "1500,400"];
    const mixedUp = ["1,50.40", "1.500.40", "1,500,40", "1.500,400.5", "1 50", "15 00", "1500 000", "1 500 40", "1,500 000"];
    for (const text of [...unreadable, ...tooManyDecimals, ...mixedUp]) expect(parseMoneyInput(text), text).toBeNull();
    expect(parseMoneyInput("99999999999999999999")).toBeNull();
  });

  it("reads back what a price field shows", () => {
    for (const cents of [0, 5, 1250, 150_040, 123_456_789]) expect(parseMoneyInput(centsToInput(cents))).toBe(cents);
    expect(centsToInput(null)).toBe("");
  });
});

describe("parseNumberInput", () => {
  it("reads a decimal at every keystroke", () => {
    expect(["2", "2.", "2.5"].map(parseNumberInput)).toEqual([2, 2, 2.5]);
    expect(["7", "7,", "7,5"].map(parseNumberInput)).toEqual([7, 7, 7.5]);
    expect(["0", "0.", "0.0", "0.05"].map(parseNumberInput)).toEqual([0, 0, 0, 0.05]);
  });

  it("groups thousands like a price and keeps more decimals", () => {
    expect(parseNumberInput("1,500")).toBe(1500);
    expect(parseNumberInput("1 500,5")).toBe(1500.5);
    expect(parseNumberInput("1.500")).toBe(1.5);
    expect(parseNumberInput("0,125")).toBe(0.125);
  });

  it("reads a minus, so a field can say the number is out of range", () => {
    expect(parseNumberInput("-3")).toBe(-3);
    expect(parseNumberInput("−2,5")).toBe(-2.5);
  });

  it("gives null for anything else", () => {
    for (const text of ["", " ", "-", "abc", "2.5.1", "2,5,1", "1 50", "5%", "€5", "1e3", "Infinity"]) expect(parseNumberInput(text), text).toBeNull();
  });

  it("reads back what a number field shows", () => {
    for (const value of [0, 2.5, 1500, 0.125, -3]) expect(parseNumberInput(numberToInput(value))).toBe(value);
    expect(numberToInput(null)).toBe("");
  });
});

describe("percent fields", () => {
  it("turn percent into basis points and back", () => {
    expect(percentToBps(7.5)).toBe(750);
    expect(percentToBps(9.5)).toBe(950);
    expect(percentToBps(33.333)).toBe(3333);
    expect(percentToBps(null)).toBeNull();
    expect(bpsToPercent(null)).toBeNull();
    for (let bps = 0; bps <= 10_000; bps += 1) expect(percentToBps(parseNumberInput(numberToInput(bpsToPercent(bps))))).toBe(bps);
  });
});
