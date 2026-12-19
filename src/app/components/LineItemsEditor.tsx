import { Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { clientModules } from "@/modules/client";
import type { Line, ProductSummary } from "@/shared/lines";
import { bpsToPercent, documentTotals, lineSubtotalCents, percentToBps } from "@/shared/money";
import { useFormat } from "../lib/format";
import { Button, IconButton, Input, MoneyInput, NumberInput } from "../ui";
import { ProductCombobox } from "./ProductCombobox";

const catalogEnabled = clientModules.some((module) => module.id === "catalog");

type LineNumber = "quantity" | "unitPriceCents" | "vatRateBps" | "discountBps";

/** A line being edited. A number is null while its field is empty or cannot be read. */
export type LineDraft = Omit<Line, LineNumber> & Record<LineNumber, number | null>;

export function emptyLine(vatRateBps: number): LineDraft {
  return { productId: null, description: "", quantity: 1, unit: "pcs", unitPriceCents: 0, vatRateBps, discountBps: 0 };
}

/** True when the line has all its numbers. Save only when `lines.every(lineReady)`. */
export function lineReady(line: LineDraft): line is Line {
  return line.quantity !== null && line.unitPriceCents !== null && line.vatRateBps !== null && line.discountBps !== null;
}

/** The lines as last saved, with the keys of their rows. */
interface SavedLines {
  keys: number[];
  lines: LineDraft[];
}

/**
 * The server's message for a field, while it applies. The server names a line
 * by its place in the save, so the row's key finds it after others are removed.
 * A value changed since is no longer the one it refused.
 */
export function errorFor(errors: Record<string, string>, saved: SavedLines, key: number, line: LineDraft, field: keyof Line): string | undefined {
  const place = saved.keys.indexOf(key);
  return line[field] === saved.lines[place]?.[field] ? errors[`lines.${place}.${field}`] : undefined;
}

interface LineItemsEditorProps {
  lines: LineDraft[];
  onChange: (lines: LineDraft[]) => void;
  defaultVatRateBps: number;
  /** The server's messages from a refused save, such as `lines.0.quantity`. Empty again once the next save starts. */
  errors?: Record<string, string>;
  /** Raise it when a save stops because a line is not ready: the editor marks what is missing and goes there. */
  blockedSaves?: number;
  disabled?: boolean;
}

/**
 * Editable line items for quotes and invoices with a live totals preview.
 * When the catalog module is on, typing in Description suggests products.
 * The server recalculates every total; this preview is for the user only.
 */
export function LineItemsEditor({ lines, onChange, defaultVatRateBps, errors = {}, blockedSaves = 0, disabled }: LineItemsEditorProps) {
  const format = useFormat();
  const table = useRef<HTMLTableElement>(null);
  // Rows hold the text being typed, so a row keeps its key when another is removed. No key is used twice.
  const [keys, setKeys] = useState(() => lines.map((_, index) => index));
  const nextKey = useRef(lines.length);
  // Follows the lines until the server refuses them: its messages are about these.
  const [saved, setSaved] = useState<SavedLines>({ keys, lines });
  if (saved.lines !== lines && Object.keys(errors).length === 0) setSaved({ keys, lines });
  const totals = documentTotals(lines.filter(lineReady));

  useEffect(() => {
    if (blockedSaves > 0) table.current?.querySelector<HTMLInputElement>("[aria-invalid=true]")?.focus();
  }, [blockedSaves]);

  const update = (index: number, patch: Partial<LineDraft>) => onChange(lines.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  const add = () => {
    setKeys([...keys, nextKey.current++]);
    onChange([...lines, emptyLine(defaultVatRateBps)]);
  };
  const remove = (index: number) => {
    setKeys(keys.filter((_, i) => i !== index));
    onChange(lines.filter((_, i) => i !== index));
  };

  return (
    <div className="grid gap-3">
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table ref={table} className="w-full min-w-[752px] text-sm">
          <thead>
            <tr className="border-b border-border bg-muted/60 text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              <th className="px-3 py-2">Description</th>
              <th className="w-24 px-3 py-2 text-right">Qty</th>
              <th className="w-20 px-3 py-2">Unit</th>
              <th className="w-32 px-3 py-2 text-right">Unit price</th>
              <th className="w-24 px-3 py-2 text-right">Disc. %</th>
              <th className="w-24 px-3 py-2 text-right">VAT %</th>
              <th className="w-28 px-3 py-2 text-right">Net</th>
              <th className="w-10" />
            </tr>
          </thead>
          <tbody>
            {lines.map((line, index) => (
              <LineRow
                key={keys[index]}
                line={line}
                error={(field) => errorFor(errors, saved, keys[index], line, field)}
                blockedSaves={blockedSaves}
                disabled={disabled}
                onChange={(patch) => update(index, patch)}
                onRemove={!disabled && lines.length > 1 ? () => remove(index) : undefined}
              />
            ))}
          </tbody>
        </table>
      </div>
      {errors.lines ? <p className="text-sm text-destructive">{errors.lines}</p> : null}
      <div className="flex flex-wrap items-start justify-between gap-4">
        {!disabled ? (
          <Button variant="outline" size="sm" icon={<Plus />} onClick={add}>
            Add line
          </Button>
        ) : (
          <span />
        )}
        <dl className="tabular grid min-w-64 grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Net</dt>
          <dd className="text-right">{format.money(totals.subtotalCents)}</dd>
          {totals.vatGroups.map((group) => (
            <div key={group.rateBps} className="contents">
              <dt className="text-muted-foreground">VAT {format.vat(group.rateBps)}</dt>
              <dd className="text-right">{format.money(group.vatCents)}</dd>
            </div>
          ))}
          <dt className="border-t border-border pt-1 font-semibold">Total</dt>
          <dd className="border-t border-border pt-1 text-right font-semibold">{format.money(totals.totalCents)}</dd>
        </dl>
      </div>
    </div>
  );
}

interface LineRowProps {
  line: LineDraft;
  error: (field: keyof Line) => string | undefined;
  blockedSaves: number;
  disabled?: boolean;
  onChange: (patch: Partial<LineDraft>) => void;
  onRemove?: () => void;
}

function LineRow({ line, error, blockedSaves, disabled, onChange, onRemove }: LineRowProps) {
  const format = useFormat();
  const describe = (description: string) => onChange({ description, productId: null });
  const pick = (product: ProductSummary) => onChange({ productId: product.id, description: product.name, unit: product.unit, unitPriceCents: product.priceCents, vatRateBps: product.vatRateBps });

  return (
    <tr className="border-b border-border align-top last:border-0">
      <Cell error={error("description")}>
        {(props) => (
          <>
            {catalogEnabled ? (
              <ProductCombobox {...props} aria-label="Description" disabled={disabled} placeholder="Type to search products, or describe the line" value={line.description} onChange={describe} onPick={pick} />
            ) : (
              <Input {...props} aria-label="Description" disabled={disabled} placeholder="Describe the line" value={line.description} onChange={(event) => describe(event.target.value)} />
            )}
            {line.productId ? <p className="mt-1 text-xs text-muted-foreground">From catalog</p> : null}
          </>
        )}
      </Cell>
      <Cell error={error("quantity")} hint={line.quantity === null && "Enter a quantity like 2.5."} blockedSaves={blockedSaves}>
        {(props) => <NumberInput {...props} aria-label="Quantity" disabled={disabled} value={line.quantity} onValueChange={(quantity) => onChange({ quantity })} />}
      </Cell>
      <Cell error={error("unit")}>
        {(props) => <Input {...props} aria-label="Unit" disabled={disabled} value={line.unit} onChange={(event) => onChange({ unit: event.target.value })} />}
      </Cell>
      <Cell error={error("unitPriceCents")} hint={line.unitPriceCents === null && "Enter a price like 1,500.40."} blockedSaves={blockedSaves}>
        {(props) => <MoneyInput {...props} aria-label="Unit price" disabled={disabled} value={line.unitPriceCents} onValueChange={(unitPriceCents) => onChange({ unitPriceCents })} />}
      </Cell>
      <Cell error={error("discountBps")} hint={!isPercent(line.discountBps) && "Enter 0 to 100."} blockedSaves={blockedSaves}>
        {(props) => <NumberInput {...props} aria-label="Discount percent" disabled={disabled} min={0} max={100} emptyValue={0} value={bpsToPercent(line.discountBps)} onValueChange={(percent) => onChange({ discountBps: percentToBps(percent) })} />}
      </Cell>
      <Cell error={error("vatRateBps")} hint={!isPercent(line.vatRateBps) && "Enter 0 to 100."} blockedSaves={blockedSaves}>
        {(props) => <NumberInput {...props} aria-label="VAT percent" disabled={disabled} min={0} max={100} value={bpsToPercent(line.vatRateBps)} onValueChange={(percent) => onChange({ vatRateBps: percentToBps(percent) })} />}
      </Cell>
      <td className="tabular px-3 py-4 text-right font-medium whitespace-nowrap">{format.money(lineReady(line) ? lineSubtotalCents(line) : null)}</td>
      <td className="px-1 py-3">
        {onRemove ? (
          <IconButton label="Remove line" onClick={onRemove}>
            <Trash2 />
          </IconButton>
        ) : null}
      </td>
    </tr>
  );
}

function isPercent(bps: number | null): boolean {
  return bps !== null && bps >= 0 && bps <= 10_000;
}

interface CellProps {
  /** The server's message from the last save. */
  error?: string;
  /** What to enter, while the field has no usable number. */
  hint?: string | false;
  blockedSaves?: number;
  children: (props: { className: string; "aria-invalid"?: boolean; "aria-describedby"?: string }) => ReactNode;
}

/** A cell with one input, wired like Field: the message shows under the input while it is marked. */
function Cell({ error, hint, blockedSaves = 0, children }: CellProps) {
  const id = useId();
  // A blocked save marks a field until it is edited. From then on a number input judges its own text.
  const [edited, setEdited] = useState(0);
  const marked = Boolean(error || (hint && blockedSaves > edited));
  const message = hint || error;
  return (
    <td className="px-3 py-2" onChange={() => setEdited(blockedSaves)}>
      {children({ className: "peer", "aria-invalid": marked || undefined, "aria-describedby": message ? id : undefined })}
      {message ? (
        <p id={id} className="mt-1 hidden text-xs text-destructive peer-aria-invalid:block">
          {message}
        </p>
      ) : null}
    </td>
  );
}
