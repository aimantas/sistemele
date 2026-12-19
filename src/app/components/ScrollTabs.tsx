import { useEffect, useRef } from "react";
import { NavLink, useLocation } from "react-router";
import { cn } from "@/lib/utils";

const FADE_PX = 40;

/** How far each edge fades: as much as is scrolled out of sight there, so an edge with nothing behind it stays sharp. */
export function edgeFades({ scrollLeft, clientWidth, scrollWidth }: { scrollLeft: number; clientWidth: number; scrollWidth: number }) {
  const fade = (hidden: number) => Math.min(FADE_PX, Math.max(0, hidden));
  return { start: fade(scrollLeft), end: fade(scrollWidth - clientWidth - scrollLeft) };
}

function fadeEdges(strip: HTMLElement) {
  const { start, end } = edgeFades(strip);
  strip.style.setProperty("--fade-start", `${start}px`);
  strip.style.setProperty("--fade-end", `${end}px`);
}

/** Scrolls the row only: scrollIntoView could move the page as well. offsetLeft counts from the strip because it is `relative`. */
function centerTab(strip: HTMLElement, tab: HTMLElement, behavior?: ScrollBehavior) {
  strip.scrollTo({ left: tab.offsetLeft - (strip.clientWidth - tab.offsetWidth) / 2, behavior });
}

/** Tab links in one row. Where they do not fit, the row scrolls: the open tab moves to the middle and the edges fade while more tabs wait there. */
export function ScrollTabs({ label, tabs }: { label: string; tabs: Array<{ to: string; label: string; end?: boolean }> }) {
  const { pathname } = useLocation();
  const strip = useRef<HTMLDivElement>(null);
  const placed = useRef(false);

  useEffect(() => {
    const element = strip.current;
    if (!element) return;
    let opened = false;
    // Calls back at once, then when the row or its tabs change width: a turned phone, the font arriving.
    const observer = new ResizeObserver(() => {
      // First the tab of the page that opened. After that, a new width must not move a tab with keyboard focus out of sight.
      const focused = opened ? element.querySelector<HTMLElement>("a:focus-visible") : null;
      const tab = focused ?? element.querySelector<HTMLElement>("[aria-current=page]");
      if (tab) centerTab(element, tab, placed.current ? "auto" : "instant");
      opened = placed.current = true;
      fadeEdges(element);
    });
    for (const box of [element, ...element.children]) observer.observe(box);
    return () => observer.disconnect();
  }, [pathname]);

  return (
    <nav aria-label={label} className="mb-6 border-b">
      {/* A scrolling box cuts off what sticks out of it, so the 4px padding leaves room for the focus ring. */}
      <div
        ref={strip}
        onScroll={(event) => fadeEdges(event.currentTarget)}
        onFocus={(event) => {
          // Browsers leave a half-hidden tab where it is. Only for the keyboard: the row must not move away under a mouse press.
          if (event.target.matches(":focus-visible")) centerTab(event.currentTarget, event.target);
        }}
        className="relative -mx-1 -mt-1 -mb-[5px] scrollbar-none overflow-x-auto [mask-image:linear-gradient(to_right,transparent,black_var(--fade-start),black_calc(100%-var(--fade-end)),transparent)] motion-safe:scroll-smooth"
      >
        <div className="flex w-max gap-1 p-1">
          {tabs.map((tab) => (
            <NavLink
              key={tab.to}
              to={tab.to}
              end={tab.end}
              className={({ isActive }) => cn("border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap", isActive ? "border-primary text-primary" : "border-transparent text-foreground/80 hover:text-foreground")}
            >
              {tab.label}
            </NavLink>
          ))}
        </div>
      </div>
    </nav>
  );
}
