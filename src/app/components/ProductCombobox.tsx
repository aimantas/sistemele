import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useId, useLayoutEffect, useRef, useState, type ComponentProps, type KeyboardEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import type { ProductSummary } from "@/shared/lines";
import { SEARCH_MAX } from "@/shared/search";
import { api } from "../lib/api";
import { useFormat } from "../lib/format";
import { Input } from "../ui";

interface ProductComboboxProps extends Omit<ComponentProps<"input">, "ref" | "value" | "onChange" | "onKeyDown" | "onBlur"> {
  value: string;
  onChange: (value: string) => void;
  onPick: (product: ProductSummary) => void;
}

/**
 * Text input that suggests catalog products while someone types. The text stays
 * free: a product is used only when picked, with the arrows and Enter or a click.
 */
export function ProductCombobox({ value, onChange, onPick, ...props }: ProductComboboxProps) {
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [searching, setSearching] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const term = searching ? value.trim() : "";
  const { data, isFetching, failureCount } = useQuery({
    queryKey: ["catalog", "line-search", term],
    queryFn: () => findProducts(term),
    staleTime: 30_000,
    // Keeps the list steady from one letter to the next.
    placeholderData: keepPreviousData,
  });
  const products = searching ? (data?.items ?? []) : [];
  const open = products.length > 0;
  // A search that failed is not worth waiting for, even while it is tried again.
  const loading = searching && isFetching && failureCount === 0;
  const active = products.findIndex((product) => product.id === activeId);

  const close = () => {
    setSearching(false);
    setActiveId(null);
  };
  const pick = (product: ProductSummary) => {
    onPick(product);
    close();
  };
  const move = (step: 1 | -1) => {
    const from = active === -1 && step === -1 ? 0 : active;
    const next = products[(from + step + products.length) % products.length];
    setActiveId(next.id);
    document.getElementById(optionId(listId, next))?.scrollIntoView({ block: "nearest" });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (!open) {
      if (event.key === "ArrowDown") setSearching(true);
      // A quick Enter is for the list about to open, not for the form.
      if (event.key === "Enter" && loading) event.preventDefault();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      move(event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Enter") {
      // The first Enter answers the list; only the next one submits the form.
      event.preventDefault();
      if (active === -1) close();
      else pick(products[active]);
    } else if (event.key === "Escape") {
      close();
    }
  };

  return (
    <>
      <Input
        autoComplete="off"
        {...props}
        ref={input}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={active === -1 ? undefined : optionId(listId, products[active])}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          setSearching(true);
          setActiveId(null);
        }}
        onKeyDown={onKeyDown}
        onBlur={close}
      />
      {open ? createPortal(<ProductList id={listId} input={input} products={products} activeId={activeId} onActive={setActiveId} onPick={pick} />, document.body) : null}
    </>
  );
}

/** No term finds nothing, so a list that opens again starts empty instead of with the last search. */
async function findProducts(term: string): Promise<{ items: ProductSummary[] }> {
  if (term.length < 2 || term.length > SEARCH_MAX) return { items: [] };
  return api.get(`/api/catalog/products?q=${encodeURIComponent(term)}&limit=6`);
}

function optionId(listId: string, product: ProductSummary): string {
  return `${listId}-${product.id}`;
}

interface ProductListProps {
  id: string;
  input: RefObject<HTMLInputElement | null>;
  products: ProductSummary[];
  activeId: string | null;
  onActive: (productId: string | null) => void;
  onPick: (product: ProductSummary) => void;
}

function ProductList({ id, input, products, activeId, onActive, onPick }: ProductListProps) {
  const format = useFormat();
  const list = useRef<HTMLUListElement>(null);

  useLayoutEffect(() => {
    const follow = () => {
      if (list.current && input.current) placeList(list.current, input.current);
    };
    follow();
    // Capture, to hear the table scrolling sideways as well as the page.
    window.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    return () => {
      window.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", follow);
    };
  }, [input, products]);

  return (
    <ul
      ref={list}
      id={id}
      role="listbox"
      aria-label="Products"
      className="fixed z-20 overflow-y-auto overscroll-contain rounded-md border bg-popover p-1 text-sm text-popover-foreground shadow-lg"
      onMouseDown={(event) => event.preventDefault()}
      onMouseLeave={() => onActive(null)}
    >
      {products.map((product) => (
        <li
          key={product.id}
          id={optionId(id, product)}
          role="option"
          aria-selected={product.id === activeId}
          className={cn("flex cursor-default items-center justify-between gap-3 rounded-sm px-2 py-1.5", product.id === activeId && "bg-accent text-accent-foreground")}
          onMouseMove={() => onActive(product.id)}
          onClick={() => onPick(product)}
        >
          <span className="min-w-0">
            <span className="block truncate font-medium">{product.name}</span>
            <span className="block text-xs text-muted-foreground">
              {product.sku}
              {product.trackStock ? ` · ${product.stockOnHand} ${product.unit} in stock` : ""}
            </span>
          </span>
          <span className="tabular shrink-0">{format.money(product.priceCents)}</span>
        </li>
      ))}
    </ul>
  );
}

const GAP = 4;
const EDGE = 8;
const MIN_WIDTH = 288;

/** Under the input, or above it when the list does not fit and has more room there. Stays inside the window. */
function placeList(list: HTMLElement, input: HTMLElement) {
  const box = input.getBoundingClientRect();
  const { clientWidth, clientHeight } = document.documentElement;
  // The visual viewport ends where the phone keyboard starts.
  const view = window.visualViewport;
  const bottom = view ? view.offsetTop + view.height : clientHeight;

  const width = Math.min(Math.max(box.width, MIN_WIDTH), clientWidth - 2 * EDGE);
  list.style.width = `${width}px`;
  list.style.left = `${Math.max(EDGE, Math.min(box.left, clientWidth - EDGE - width))}px`;

  const below = bottom - box.bottom - GAP - EDGE;
  const above = box.top - GAP - EDGE;
  const height = list.scrollHeight + list.offsetHeight - list.clientHeight;
  const up = height > below && above > below;
  list.style.maxHeight = `${up ? above : below}px`;
  // Never `bottom`: phones measure it from a taller window once the address bar hides.
  list.style.top = `${up ? box.top - GAP - Math.min(height, above) : box.bottom + GAP}px`;
}
