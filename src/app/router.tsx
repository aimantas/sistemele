import { createBrowserRouter, Link, Outlet, useLocation, useMatches, type RouteObject } from "react-router";
import { clientModules } from "@/modules/client";
import { buildDevEntries, findDevEntry } from "./dev/match";
import { useBusinessName, useTabTitle } from "./lib/page-title";
import { AppShell } from "./shell/AppShell";
import { BrandSettingsPage } from "./pages/BrandSettingsPage";
import { LoginPage, VerifyPage } from "./pages/LoginPage";
import { ApiSettingsPage, AuditSettingsPage, EventsSettingsPage, BusinessSettingsPage, EmailSettingsPage, ModulesSettingsPage, SettingsLayout, TeamSettingsPage } from "./pages/SettingsPages";
import { buttonVariants } from "./ui";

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

/** Dashboard routes. Modules add theirs through `routes` in their client module. */
const routes: RouteObject[] = [
  { path: "/app/login", handle: { title: "Sign in" }, element: <LoginPage /> },
  { path: "/app/login/verify", handle: { title: "Sign-in link" }, element: <VerifyPage /> },
  // Public: the live design system reference (no sign-in; served noindex like all of /app).
  { path: "/app/design", lazy: () => import("./pages/DesignSystemPage").then((m) => ({ Component: m.default })) },
  {
    path: "/app",
    element: <AppShell />,
    children: [
      { index: true, handle: { title: "Dashboard" }, lazy: () => import("./dashboard/DashboardPage").then((m) => ({ Component: m.default })) },
      {
        path: "settings",
        handle: { title: "Settings" },
        element: <SettingsLayout />,
        children: [
          { index: true, handle: { title: "Company" }, element: <BusinessSettingsPage /> },
          { path: "brand", handle: { title: "Brand" }, element: <BrandSettingsPage /> },
          { path: "team", handle: { title: "Team" }, element: <TeamSettingsPage /> },
          { path: "api", handle: { title: "API & agents" }, element: <ApiSettingsPage /> },
          { path: "email", handle: { title: "Email" }, element: <EmailSettingsPage /> },
          { path: "events", handle: { title: "Events" }, element: <EventsSettingsPage /> },
          { path: "audit", handle: { title: "Audit log" }, element: <AuditSettingsPage /> },
          { path: "modules", handle: { title: "Modules" }, element: <ModulesSettingsPage /> },
        ],
      },
      ...clientModules.flatMap((module) => module.routes),
      { path: "*", handle: { title: "Page not found" }, element: <NotFound /> },
    ],
  },
];

export const router = createBrowserRouter([{ element: <Screens />, children: routes }]);
