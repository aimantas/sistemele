import { useMutation, useQueryClient } from "@tanstack/react-query";
import { clsx } from "clsx";
import { Code2, LayoutDashboard, LogOut, Menu, Moon, Search, Settings, Sun } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Navigate, Outlet, useLocation } from "react-router";
import { roleAtLeast } from "@/shared/auth";
import { clientModules } from "@/modules/client";
import type { NavItem } from "@/modules/types.client";
import { api } from "../lib/api";
import { BrandLockup } from "../components/BrandLockup";
import { DevPanel } from "../dev/DevPanel";
import { useDevMode } from "../dev/devmode";
import { useBrandInfo } from "../lib/brand";
import { useAppInfo, useSession } from "../lib/session";
import { useTheme } from "../lib/theme";
import { buttonVariants, Sheet, SheetContent, SheetTitle, SheetTrigger, Spinner } from "../ui";
import { CommandPalette } from "./CommandPalette";

interface NavGroup {
  label?: string;
  items: NavItem[];
}

const settingsItem: NavItem = { to: "/app/settings", label: "Settings", icon: Settings };

/** Signed-in frame: sidebar on desktop, side sheet on phones, command palette everywhere. */
export function AppShell() {
  const { user, demo, isLoading } = useSession();
  const info = useAppInfo();
  const brand = useBrandInfo();
  const location = useLocation();
  const queryClient = useQueryClient();
  const [menuOpen, setMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [theme, setTheme] = useTheme();
  const [devMode, setDevMode] = useDevMode();
  const mainRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  // Close the phone menu after navigation, also to the page already open (state derived during render, no effect).
  const [menuKey, setMenuKey] = useState(location.key);
  if (menuKey !== location.key) {
    setMenuKey(location.key);
    setMenuOpen(false);
  }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setMenuOpen(false);
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // From Tailwind's `lg` up the sidebar takes over; a menu left open (a turned tablet) would keep the page locked.
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 64rem)");
    const closeMenu = () => setMenuOpen(false);
    desktop.addEventListener("change", closeMenu);
    return () => desktop.removeEventListener("change", closeMenu);
  }, []);

  const logout = useMutation({
    mutationFn: () => api.post("/api/auth/logout"),
    onSuccess: () => {
      queryClient.clear();
      queryClient.setQueryData(["session"], { user: null });
    },
  });

  if (isLoading) return <Spinner label="Opening" />;
  if (!user) return <Navigate to={`/app/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;

  const groups: NavGroup[] = [
    { items: [{ to: "/app", label: "Dashboard", icon: LayoutDashboard }] },
    ...clientModules.map((module) => ({ label: module.name, items: module.nav.filter((item) => roleAtLeast(user.role, item.minRole ?? "member")) })).filter((group) => group.items.length),
  ];

  const initials = (user.name || user.email).split(/[\s@.]+/u).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("");

  // Shared by the desktop sidebar and the phone menu. Only the list scrolls, unless the window is too short for that.
  // Heights: 40px to tap in the phone menu, 32px from `lg`.
  const sidebar = (
    <nav aria-label="Main" className="flex h-full flex-col overflow-y-auto">
      <div data-slot="sidebar-header" className="grid shrink-0 gap-3 px-3 pt-3 pb-1">
        <Link to="/app" className="flex min-h-10 min-w-0 items-center pr-12 pl-2 lg:min-h-8 lg:pr-2">
          <BrandLockup brand={brand} fallbackName={info?.appName} />
        </Link>
        <button
          type="button"
          onClick={() => {
            setMenuOpen(false);
            setPaletteOpen(true);
          }}
          className="flex h-10 items-center gap-2 rounded-md border bg-card px-2.5 text-sm text-muted-foreground shadow-xs transition-colors hover:text-foreground lg:h-8"
        >
          <Search className="size-4" />
          <span className="flex-1 text-left">Search</span>
          <kbd className="rounded border bg-muted px-1.5 font-sans text-[11px] font-medium">⌘K</kbd>
        </button>
      </div>
      <NavList groups={groups} />
      <div data-slot="sidebar-footer" className="grid shrink-0 gap-0.5 border-t border-sidebar-border px-3 py-2">
        <NavRow item={settingsItem} />
        <div className="flex min-w-0 items-center gap-2 py-0.5 pl-1">
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary" aria-hidden>
            {initials}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{user.name || user.email}</p>
            <p className="truncate text-xs text-muted-foreground">
              {user.role} · {user.email}
            </p>
          </div>
          <button
            type="button"
            aria-label={theme === "dark" ? "Use light mode" : "Use dark mode"}
            title={theme === "dark" ? "Use light mode" : "Use dark mode"}
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            className="inline-grid size-10 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground lg:size-8"
          >
            {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </button>
          <button
            type="button"
            aria-label="Sign out"
            title="Sign out"
            onClick={() => logout.mutate()}
            className="inline-grid size-10 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground lg:size-8"
          >
            <LogOut className="size-4" />
          </button>
        </div>
        {roleAtLeast(user.role, "admin") ? (
          <button
            type="button"
            role="switch"
            aria-checked={devMode}
            aria-label="Developer mode"
            onClick={() => setDevMode(!devMode)}
            className="flex h-10 items-center gap-2 rounded-md px-2 text-left text-xs text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground lg:h-8"
          >
            <Code2 className="size-4 shrink-0" />
            <span className="flex-1">Developer mode</span>
            <span className={clsx("relative h-4 w-7 shrink-0 rounded-full transition-colors", devMode ? "bg-primary" : "bg-input")} aria-hidden>
              <span className={clsx("absolute top-0.5 size-3 rounded-full bg-background shadow-xs transition-[left]", devMode ? "left-3.5" : "left-0.5")} />
            </span>
          </button>
        ) : null}
        <Link to="/app/design" className="flex h-10 items-center px-2 text-xs text-muted-foreground transition-colors hover:text-foreground lg:h-6">
          Design system
        </Link>
      </div>
    </nav>
  );

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[240px_1fr] print:block">
      <a
        href="#main"
        onClick={(event) => {
          // Focus only: a jump to #main would add a step to the browser history.
          event.preventDefault();
          mainRef.current?.focus();
        }}
        className={buttonVariants({ variant: "outline", className: "fixed top-3 left-3 z-50 -translate-y-20 focus:translate-y-0 focus:shadow-lg print:hidden" })}
      >
        Skip to content
      </a>
      <aside className="sticky top-0 hidden h-dvh border-r border-sidebar-border bg-sidebar lg:block print:hidden">{sidebar}</aside>

      <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
        <div className="sticky top-0 z-30 flex h-14 items-center justify-between border-b bg-background/85 px-4 backdrop-blur-md lg:hidden print:hidden">
          <Link to="/app" className="flex min-w-0 items-center">
            <BrandLockup brand={brand} fallbackName={info?.appName} />
          </Link>
          <div className="flex items-center gap-1">
            <button type="button" aria-label="Search" className="inline-grid size-10 place-items-center rounded-md hover:bg-accent" onClick={() => setPaletteOpen(true)}>
              <Search className="size-5" />
            </button>
            <SheetTrigger ref={menuButtonRef} aria-label="Open menu" className="inline-grid size-10 place-items-center rounded-md hover:bg-accent">
              <Menu className="size-5" />
            </SheetTrigger>
          </div>
        </div>
        <SheetContent side="left" className="max-w-[300px] bg-sidebar text-sidebar-foreground">
          <SheetTitle className="sr-only">Menu</SheetTitle>
          {sidebar}
        </SheetContent>
      </Sheet>

      <main id="main" ref={mainRef} tabIndex={-1} className="mx-auto w-full min-w-0 max-w-[1400px] px-4 py-6 outline-none sm:px-6 lg:px-10 lg:py-8">
        {demo ? (
          <p className="mb-6 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border bg-card px-4 py-2.5 text-sm text-muted-foreground shadow-xs">
            <span className="size-1.5 rounded-full bg-info" aria-hidden />
            Demo with sample data. It resets every hour, and no email is sent.
            <a className="font-medium text-foreground underline underline-offset-4" href="https://github.com/aimantas/sistemele">
              Get the code on GitHub
            </a>
          </p>
        ) : null}
        <Outlet />
      </main>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} fallbackFocusRef={menuButtonRef} />
      {devMode && roleAtLeast(user.role, "admin") ? <DevPanel /> : null}
    </div>
  );
}

/** The navigation list. It scrolls on its own, so it keeps the entry of the page on screen in view. */
function NavList({ groups }: { groups: NavGroup[] }) {
  const listRef = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  useEffect(() => {
    listRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  }, [pathname]);

  return (
    <div ref={listRef} data-slot="sidebar-content" className="grid min-h-40 flex-1 content-start gap-4 overflow-y-auto scroll-py-3 scrollbar-thin scrollbar-thumb-input p-3 mask-y-from-[calc(100%-0.75rem)]">
      {groups.map((group, index) => (
        <div key={group.label ?? index} className="grid gap-px">
          {group.label ? <p className="px-2 pb-1 text-xs font-medium text-muted-foreground">{group.label}</p> : null}
          {group.items.map((item) => (
            <NavRow key={item.to} item={item} />
          ))}
        </div>
      ))}
    </div>
  );
}

function NavRow({ item }: { item: NavItem }) {
  return (
    <NavLink
      to={item.to}
      end={item.to === "/app"}
      className={({ isActive }) =>
        clsx(
          "group flex h-10 items-center gap-2.5 rounded-md px-2 text-sm transition-colors lg:h-8",
          isActive ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground" : "text-foreground/75 hover:bg-sidebar-accent/70 hover:text-foreground",
        )
      }
    >
      {({ isActive }) => (
        <>
          <item.icon className={clsx("size-4 shrink-0", isActive ? "text-primary" : "text-muted-foreground group-hover:text-foreground")} />
          {item.label}
        </>
      )}
    </NavLink>
  );
}
