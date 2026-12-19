import { useState, type ComponentProps } from "react";
import { cn } from "@/lib/utils";
import { numberToInput, parseNumberInput } from "@/shared/numbers";
import { Input } from "./input";

export interface NumberInputProps extends Omit<ComponentProps<"input">, "type" | "value" | "defaultValue" | "onChange" | "min" | "max"> {
  value: number | null;
  /** Null when the field is empty or the text is not a number, never 0. */
  onValueChange: (value: number | null) => void;
  min?: number;
  max?: number;
  /** What an empty field means, such as 0 for no discount. */
  emptyValue?: number | null;
  /** Text to value and back. MoneyInput reads and shows cents. */
  parse?: (text: string) => number | null;
  format?: (value: number | null) => string;
}

/** Digits, separators and signs only: "1 50" may be on its way to "1 500". */
const UNFINISHED = /^[\d\s.,\p{Sc}−-]*$/u;

/**
 * Edits a number. Keeps the text as typed ("2.", "2,5") and tidies it when the
 * field is left or on Enter. Text it cannot read stays, marked aria-invalid;
 * so is a number outside min and max.
 */
export function NumberInput({ value, onValueChange, min = -Infinity, max = Infinity, emptyValue = null, parse = parseNumberInput, format = numberToInput, className, onBlur, onKeyDown, ...props }: NumberInputProps) {
  // The text as typed. Null shows the value instead.
  const [draft, setDraft] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const [synced, setSynced] = useState(value);
  // A change from outside, like the price of a picked product, replaces leftover text.
  if (synced !== value) {
    setSynced(value);
    if (!typing) setDraft(null);
  }

  const read = (text: string) => (text.trim() === "" ? emptyValue : parse(text));
  const text = draft ?? format(value);
  const number = draft === null ? value : read(draft);
  const unreadable = number === null && text.trim() !== "";
  const outside = number !== null && (number < min || number > max);
  // More digits never bring 950 back under 100 or -5 back over 0, so these are marked at once.
  const beyond = number !== null && (number > max || number < Math.min(min, 0));
  const unfinished = typing && UNFINISHED.test(text) && !beyond;
  const invalid = (unreadable || outside) && !unfinished;

  const tidy = () => {
    setTyping(false);
    if (!unreadable) setDraft(null);
  };

  return (
    <Input
      inputMode="decimal"
      autoComplete="off"
      {...props}
      className={cn("tabular text-right", className)}
      aria-invalid={invalid || props["aria-invalid"]}
      value={text}
      onChange={(event) => {
        setDraft(event.target.value);
        setTyping(true);
        onValueChange(read(event.target.value));
      }}
      onBlur={(event) => {
        tidy();
        onBlur?.(event);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") tidy();
        onKeyDown?.(event);
      }}
    />
  );
}
