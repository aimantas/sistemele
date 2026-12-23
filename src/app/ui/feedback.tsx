import { AlertCircle, Inbox, Loader2 } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { errorMessage } from "../lib/api";
import { Alert, AlertDescription } from "./alert";

export { Badge } from "./badge";

export function Spinner({ label = "Loading" }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 py-8 text-muted-foreground" role="status">
      <Loader2 className="size-4 animate-spin" aria-hidden />
      <span className="text-sm">{label}…</span>
    </div>
  );
}

/** shadcn/ui "empty" pattern: icon, title, one sentence on what to do, one action. */
export function EmptyState({ title, description, action, icon }: { title: string; description?: string; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div data-slot="empty" className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-6 py-12 text-center text-balance">
      <div className="mb-1 flex size-10 items-center justify-center rounded-lg bg-muted text-foreground [&_svg]:size-5">{icon ?? <Inbox />}</div>
      <p className="text-base font-medium tracking-tight">{title}</p>
      {description ? <p className="max-w-sm text-sm text-muted-foreground">{description}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <Alert variant="destructive">
      <AlertCircle />
      <AlertDescription>
        <p>{errorMessage(error)}</p>
        {retry ? (
          <button type="button" className="font-medium underline underline-offset-4" onClick={retry}>
            Try again
          </button>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

export function FormError({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <Alert variant="destructive" className="py-2.5">
      <AlertCircle />
      <AlertDescription>{errorMessage(error)}</AlertDescription>
    </Alert>
  );
}

type ToastTone = "success" | "danger";

interface ToastOptions {
  tone?: ToastTone;
  /**
   * One thing to do about it, such as Undo. The toast stays twice as long and
   * closes when it is used. `focusAfter` finds what gets the keyboard focus
   * when the toast closes with the focus on the button; otherwise the page does.
   */
  action?: { label: string; onClick: () => void; focusAfter?: () => HTMLElement | null };
}

interface ToastItem extends ToastOptions {
  id: number;
  message: string;
}

const ToastContext = createContext<(message: string, options?: ToastTone | ToastOptions) => void>(() => undefined);

/** `const toast = useToast(); toast("Saved")`, `toast("Could not save.", "danger")` or `toast("Deal moved", { action: { label: "Undo", onClick } })`. */
export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const close = useCallback((id: number) => setItems((current) => current.filter((item) => item.id !== id)), []);
  const push = useCallback((message: string, options: ToastTone | ToastOptions = {}) => {
    const { tone, action }: ToastOptions = typeof options === "string" ? { tone: options } : options;
    // Undo belongs to the last thing that happened: next to a newer message it would not say what it undoes.
    setItems((current) => [...current.filter((item) => !item.action), { id: Date.now() + Math.random(), message, tone, action }]);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[60] flex flex-col items-center gap-2 px-4" aria-live="polite">
        {items.map((item) => (
          <Toast key={item.id} item={item} close={close} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function Toast({ item, close }: { item: ToastItem; close: (id: number) => void }) {
  const { id, message, tone, action } = item;
  const box = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const inUse = hovered || focused;

  // While it is in use it stays; after that its time starts again.
  useEffect(() => {
    if (inUse) return;
    const timer = setTimeout(() => close(id), action ? 8000 : 4000);
    return () => clearTimeout(timer);
  }, [inUse, id, action, close]);

  // Without this the focus would fall to the top of the page together with the pressed button.
  useLayoutEffect(() => {
    const element = box.current;
    return () => {
      if (!element?.contains(document.activeElement)) return;
      const next = action?.focusAfter?.();
      if (next) next.focus();
      else document.getElementById("main")?.focus({ preventScroll: true });
    };
  }, [action]);

  return (
    <div
      ref={box}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      // An open dialog closes on a press outside it, which it hears of on the document. A toast is on top of the dialog, not outside.
      onPointerDown={(event) => event.stopPropagation()}
      className={cn(
        "pointer-events-auto flex max-w-xl animate-in items-center gap-3 rounded-lg border px-4 py-2.5 text-sm font-medium wrap-anywhere shadow-lg fade-in-0 slide-in-from-bottom-2",
        tone === "danger" ? "border-transparent bg-destructive text-destructive-foreground" : "border-transparent bg-foreground text-background",
      )}
    >
      <span className="min-w-0">{message}</span>
      {action ? (
        <button
          type="button"
          className="-my-2 -mr-2 h-10 shrink-0 rounded-md px-2 underline underline-offset-4 outline-current hover:no-underline"
          // The mouse leaves the focus where it is, such as in the field of an open dialog.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => (close(id), action.onClick())}
        >
          {action.label}
        </button>
      ) : null}
    </div>
  );
}
