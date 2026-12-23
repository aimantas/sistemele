import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

const FADE_PX = 40;

/** How far each edge fades: as much as is scrolled out of sight there, so an edge with nothing behind it stays sharp. */
export function edgeFades({ scrollLeft, clientWidth, scrollWidth }: { scrollLeft: number; clientWidth: number; scrollWidth: number }) {
  const fade = (hidden: number) => Math.min(FADE_PX, Math.max(0, hidden));
  return { start: fade(scrollLeft), end: fade(scrollWidth - clientWidth - scrollLeft) };
}

/** Class for a row that scrolls sideways. Call `fadeEdges` when it scrolls or changes size. */
export const edgeFadeClass = "[mask-image:linear-gradient(to_right,transparent,black_var(--fade-start),black_calc(100%-var(--fade-end)),transparent)]";

export function fadeEdges(row: HTMLElement) {
  const { start, end } = edgeFades(row);
  row.style.setProperty("--fade-start", `${start}px`);
  row.style.setProperty("--fade-end", `${end}px`);
}

/** Boxes side by side, such as the pipeline's columns. Where they do not fit, the row scrolls and an edge fades while more waits there. */
export function ScrollRow({ className, children }: { className?: string; children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  // After every render, because a new box has to be watched too. Observing calls back at once.
  useEffect(() => {
    const element = row.current;
    if (!element) return;
    const observer = new ResizeObserver(() => fadeEdges(element));
    for (const box of [element, ...element.children]) observer.observe(box);
    return () => observer.disconnect();
  });
  return (
    <div ref={row} onScroll={(event) => fadeEdges(event.currentTarget)} className={cn("overflow-x-auto", edgeFadeClass, className)}>
      {children}
    </div>
  );
}
