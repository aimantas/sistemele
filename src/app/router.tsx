import { useIsMutating, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { createBrowserRouter, Link, Outlet, useLocation, useMatches, useRouteError, type RouteObject } from "react-router";
import { clientModules } from "@/modules/client";
import { buildDevEntries, findDevEntry } from "./dev/match";
import { failedSaves, reloadForNewVersion } from "./lib/new-version";
import { useBusinessName, useTabTitle } from "./lib/page-title";
import { AppShell } from "./shell/AppShell";
import { BrandSettingsPage } from "./pages/BrandSettingsPage";
import { LoginPage, VerifyPage } from "./pages/LoginPage";
import { ApiSettingsPage, AuditSettingsPage, EventsSettingsPage, BusinessSettingsPage, EmailSettingsPage, ModulesSettingsPage, SettingsLayout, TeamSettingsPage } from "./pages/SettingsPages";
import { ButtonLink, buttonVariants, ErrorState, Spinner } from "./ui";

function NotFound() {
  return (
    <div className="py-16 text-center">
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <p className="mt-2 text-foreground/80">This screen does not exist or its module is switched off.</p>
      <Link className={buttonVariants({ className: "mt-6" })} to="/app">
        Back to the dashboard
      </Link>
    </div>
  );
}

/**
 * Takes the place of a screen that crashed or whose code did not load. After a
 * deploy that code can be gone from the server: then the page reloads, once.
 * The screen before this one is closed by now, so the reload closes no form.
 * It waits for what that screen was still saving, and does not hide it when that fails.
 */
function BrokenScreen({ heading: Heading = "h1", fullPage }: { heading?: "h1" | "h2"; fullPage?: boolean }) {
  const error = useRouteError();
  const { pathname } = useLocation();
  // The router itself only holds errors from `lazy`: screens load their data with hooks, not with loaders.
  const notLoaded = Object.values(router.state.errors ?? {}).includes(error);
  /** The error for which the page does not reload by itself. */
  const [checked, setChecked] = useState<unknown>();
  const client = useQueryClient();
  // Also renders this again when a save ends.
  const saving = useIsMutating() > 0;
  const [failedBefore] = useState(() => failedSaves(client));
  const notSaved = failedSaves(client, failedBefore).length > 0;

  useEffect(() => {
    if (!notLoaded) return; // React has logged a crash.
    console.error("[sistemele] the code of a screen did not load", error);
    const leaving = new AbortController();
    const timer = setTimeout(() => leaving.abort(), 5000);
    void reloadForNewVersion(client, failedBefore, leaving.signal).then((reloading) => {
      if (!reloading) setChecked(error);
    });
    return () => {
      clearTimeout(timer);
      leaving.abort();
    };
  }, [notLoaded, error, client, failedBefore]);

  let message = notLoaded ? "It did not load. Check your connection." : "Something on it broke. What you saved is safe.";
  if (notSaved) message = "Your last change was not saved. Go back to check it.";
  if (saving) message = "Your last change is still being saved.";
  const content =
    notLoaded && checked !== error ? (
      <Spinner label="Opening" />
    ) : (
      <div className="grid max-w-xl justify-items-start gap-4">
        <Heading className="text-2xl font-semibold">This screen is not working</Heading>
        {/* Try again would cut off a save. */}
        <ErrorState error={new Error(message)} retry={saving ? undefined : () => window.location.reload()} />
        {pathname === "/app" ? null : (
          <ButtonLink to="/app" variant="outline">
            Back to the dashboard
          </ButtonLink>
        )}
      </div>
    );
  return fullPage ? <main className="mx-auto grid min-h-dvh max-w-xl content-center px-4 py-12">{content}</main> : content;
}

/** The names in each module's client/dev.ts, for a screen that has no header yet. Every route has one (tests/dev-panel.test.ts). */
const moduleScreens = buildDevEntries([], clientModules);

/** Around every screen: names the browser tab. The screen's PageHeader gives the name, unless its route has a fixed one in `handle.title`. */
function Screens() {
  const { pathname } = useLocation();
  const titles = useMatches().map((match) => (match.handle as { title?: string } | undefined)?.title);
  useTabTitle("route", titles.filter(Boolean).reverse().join(" · "));
  useTabTitle("screen", findDevEntry(moduleScreens, pathname).page.title);
  useTabTitle("business", useBusinessName());
  return <Outlet />;
}

/** Settings tabs. */
const settings: RouteObject[] = [
  { index: true, handle: { title: "Company" }, element: <BusinessSettingsPage /> },
  { path: "brand", handle: { title: "Brand" }, element: <BrandSettingsPage /> },
  { path: "team", handle: { title: "Team" }, element: <TeamSettingsPage /> },
  { path: "api", handle: { title: "API & agents" }, element: <ApiSettingsPage /> },
  { path: "email", handle: { title: "Email" }, element: <EmailSettingsPage /> },
  { path: "events", handle: { title: "Events" }, element: <EventsSettingsPage /> },
  { path: "audit", handle: { title: "Audit log" }, element: <AuditSettingsPage /> },
  { path: "modules", handle: { title: "Modules" }, element: <ModulesSettingsPage /> },
];

/** Screens inside the shell. Modules add theirs through `routes` in their client module. */
const screens: RouteObject[] = [
  { index: true, handle: { title: "Dashboard" }, lazy: () => import("./dashboard/DashboardPage").then((m) => ({ Component: m.default })) },
  { path: "settings", handle: { title: "Settings" }, element: <SettingsLayout />, children: [{ errorElement: <BrokenScreen heading="h2" />, children: settings }] },
  ...clientModules.flatMap((module) => module.routes),
  { path: "*", handle: { title: "Page not found" }, element: <NotFound /> },
];

const routes: RouteObject[] = [
  { path: "/app/login", handle: { title: "Sign in" }, element: <LoginPage /> },
  { path: "/app/login/verify", handle: { title: "Sign-in link" }, element: <VerifyPage /> },
  // Public: the live design system reference (no sign-in; served noindex like all of /app).
  { path: "/app/design", handle: { title: "Design system" }, lazy: () => import("./pages/DesignSystemPage").then((m) => ({ Component: m.default })) },
  { path: "/app", element: <AppShell />, children: [{ errorElement: <BrokenScreen />, children: screens }] },
];

/** An error goes up to the closest `errorElement`. Each has its own pathless route: a route whose `lazy` failed cannot show its own. */
export const router = createBrowserRouter([{ element: <Screens />, errorElement: <BrokenScreen fullPage />, children: [{ errorElement: <BrokenScreen fullPage />, children: routes }] }]);
