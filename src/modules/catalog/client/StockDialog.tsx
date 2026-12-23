import { clsx } from "clsx";
import { AlertTriangle } from "lucide-react";
import { useState } from "react";
import { fieldError } from "@/app/lib/api";
import { useFormat } from "@/app/lib/format";
import { Button, Dialog, Field, FormError, Input, useToast } from "@/app/ui";
import { roundQuantity, type MovementInput, type Product } from "../shared/schema";
import { useRecordMovement } from "./api";
import { parseDecimal } from "./parts";

export type StockAction = "receive" | "adjust" | "count";

const titles: Record<StockAction, string> = { receive: "Receive stock", adjust: "Adjust stock", count: "Count stock" };

/** Why this quantity cannot be saved, if it cannot. The server checks it again. */
export function quantityProblem(action: StockAction, value: number | null): string | undefined {
  if (value === null) return "Enter a number, e.g. 5 or 2.5.";
  if (action === "receive" && value <= 0) return "Enter a quantity above 0.";
  if (action === "adjust" && value === 0) return "Enter a change other than 0, e.g. -2.";
  if (action === "count" && value < 0) return "A count cannot be below 0.";
  return undefined;
}

/**
 * Receive (supplier delivery or customer return), Adjust (signed change) or
 * Count (enter what is on the shelf; the server records the difference).
 */
export function StockDialog({ product, action, onClose }: { product: Product; action: StockAction | null; onClose: () => void }) {
  return action ? <StockDialogBody key={action} product={product} action={action} onClose={onClose} /> : null;
}

function StockDialogBody({ product, action, onClose }: { product: Product; action: StockAction; onClose: () => void }) {
  const format = useFormat();
  const toast = useToast();
  const record = useRecordMovement(product.id);
  const [reason, setReason] = useState<"receipt" | "return">("receipt");
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  /** Messages wait for the first try to save, then follow the typing. */
  const [tried, setTried] = useState(false);
  const value = parseDecimal(text);
  const problem = quantityProblem(action, value);
  const qty = (n: number) => `${format.number(n)} ${product.unit}`;

  const submit = () => {
    setTried(true);
    if (value === null || problem) return;
    const input: MovementInput = action === "count" ? { reason: "count", countedQuantity: value, note } : { reason: action === "receive" ? reason : "adjustment", quantity: value, note };
    record.mutate(input, {
      onSuccess: (result) => {
        toast(result.movement ? `Stock is now ${qty(result.product.stockOnHand)}.` : "Count matches the stock on hand. Nothing changed.");
        onClose();
      },
    });
  };

  const quantityLabel = action === "count" ? "Counted quantity" : action === "adjust" ? "Change" : "Quantity received";
  const quantityHint = action === "adjust" ? "Negative removes stock, e.g. -2 for damaged goods." : action === "count" ? "What is physically on hand now." : undefined;

  return (
    <Dialog
      open
      onClose={onClose}
      title={titles[action]}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="default" loading={record.isPending} onClick={submit}>
            {action === "count" ? "Save count" : action === "adjust" ? "Save adjustment" : "Add to stock"}
          </Button>
        </>
      }
    >
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <p className="text-sm text-foreground/80">
          <span className="font-medium text-foreground">{product.name}</span> · on hand <span className="tabular">{qty(product.stockOnHand)}</span>
        </p>
        {action === "receive" ? (
          <fieldset className="grid gap-2">
            <legend className="mb-1.5 text-sm font-medium">From</legend>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Where the stock comes from">
              {(
                [
                  ["receipt", "Supplier delivery"],
                  ["return", "Customer return"],
                ] as const
              ).map(([id, label]) => (
                <button key={id} type="button" role="radio" aria-checked={reason === id} onClick={() => setReason(id)} className={`h-9 rounded-full border px-3 text-sm ${reason === id ? "border-primary bg-primary/10 text-primary" : "border-border text-foreground/80 hover:border-input"}`}>
                  {label}
                </button>
              ))}
            </div>
          </fieldset>
        ) : null}
        <Field label={`${quantityLabel} (${product.unit})`} hint={quantityHint} error={(tried ? problem : undefined) ?? fieldError(record.error, action === "count" ? "countedQuantity" : "quantity")}>
          {(props) => <Input {...props} autoFocus inputMode="decimal" className="tabular text-right" value={text} onChange={(event) => setText(event.target.value)} placeholder={action === "adjust" ? "-2" : "0"} />}
        </Field>
        <Field label="Note" hint={action === "receive" ? "Supplier, delivery note or order number." : "Why the stock changed."} error={fieldError(record.error, "note")}>
          {(props) => <Input {...props} value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} />}
        </Field>
        {/* Always on the page, so a screen reader hears the warning when it appears. Out of the grid while empty, or it would leave a gap. */}
        <div aria-live="polite" className="empty:absolute">
          {value === null || problem ? null : <StockAfter product={product} action={action} value={value} />}
        </div>
        <FormError error={record.error} />
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

/** The stock once this is saved. Below zero is allowed (goods can leave before their delivery is recorded), so it warns and does not block. */
export function StockAfter({ product, action, value }: { product: Pick<Product, "stockOnHand" | "unit">; action: StockAction; value: number }) {
  const format = useFormat();
  const after = action === "count" ? value : roundQuantity(product.stockOnHand + value);
  const difference = roundQuantity(after - product.stockOnHand);
  return (
    <div className={clsx("rounded-md border px-3 py-2 text-sm", after < 0 ? "border-warning/40 bg-warning/10" : "border-transparent bg-muted")}>
      <p>
        Stock after:{" "}
        <span className="tabular font-semibold">
          {format.number(after)} {product.unit}
        </span>
        {action === "count" ? (
          <span className="text-muted-foreground">
            {" "}
            · difference {difference > 0 ? "+" : ""}
            {format.number(difference)}
          </span>
        ) : null}
      </p>
      {after < 0 ? (
        <p className="mt-1 flex items-start gap-2">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          This is below zero. You can still save it and correct the stock later.
        </p>
      ) : null}
    </div>
  );
}
