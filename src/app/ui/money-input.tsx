import { centsToInput, parseMoneyInput } from "@/shared/money";
import { NumberInput, type NumberInputProps } from "./number-input";

/**
 * Edits an amount in cents: shows "1500.40", reads "1,500.40" and "1 500,40".
 * Works like NumberInput otherwise; `min` and `max` are cents too.
 */
export function MoneyInput(props: Omit<NumberInputProps, "parse" | "format">) {
  return <NumberInput {...props} parse={parseMoneyInput} format={centsToInput} />;
}
