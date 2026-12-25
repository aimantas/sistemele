import type { LucideIcon } from "lucide-react";
import type { ComponentType } from "react";
import type { RouteObject } from "react-router";
import type { WidgetSize } from "@/shared/api";
import type { Role } from "@/shared/auth";

export interface NavItem {
  /** Absolute SPA path, e.g. "/app/crm/contacts". */
  to: string;
  label: string;
  icon: LucideIcon;
  minRole?: Role;
}

export interface WidgetProps {
  /** Per-instance settings saved with the layout (e.g. which metric to show). */
  config: Record<string, unknown>;
  size: WidgetSize;
}

/**
 * A dashboard card a module offers. Users add, move and resize instances in
 * the dashboard's Customize mode; layouts are saved per user in D1.
 */
export interface WidgetDefinition {
  /** "<module>.<name>", e.g. "crm.pipeline". Never rename: saved layouts reference it. */
  type: string;
  title: string;
  description: string;
  defaultSize: WidgetSize;
  minRole?: Role;
  /** Hide the title bar outside Customize mode (KPI cards carry their own label). */
  bare?: boolean;
  /** Only for setting up: the title bar has a Hide button, and the card goes away once every step of the setup checklist is done. */
  setup?: boolean;
  /** Lazy-load with React.lazy so the dashboard stays fast. */
  component: ComponentType<WidgetProps>;
}

export interface QuickAction {
  label: string;
  to: string;
  icon: LucideIcon;
}

/**
 * One step of the setup checklist (the dashboard's Getting started card).
 * `setup` in the server module says whether it is done, by the same id.
 */
export interface SetupStep {
  /** "<module>.<name>", e.g. "crm.first-lead". */
  id: string;
  /** What to do, as an instruction: "Add your first product". */
  title: string;
  /** Why, or what happens then. One short sentence. */
  text: string;
  /** Absolute SPA path where it is done. */
  href: string;
}

/**
 * What the admin panel's developer panel (dev mode) shows for one page: where
 * it lives in the code and ready-to-copy tasks for a coding agent. Every route
 * a module adds needs one (tests/dev-panel.test.ts checks it).
 */
export interface DevPage {
  /** The route path as in `routes` ("crm/leads/:id"); "" is the dashboard. */
  path: string;
  title: string;
  /** What the page is for, one sentence. */
  summary: string;
  /** Repository files behind the page, most relevant first. */
  files: Array<{ path: string; note: string }>;
  /** MCP tools that do the same job, for agents working on live data. */
  tools?: string[];
  /** Starter tasks for a coding agent: one imperative sentence each. */
  prompts: string[];
}

export interface ClientModule {
  id: string;
  name: string;
  /** All the module does is fill the website: it is off when `site.mode` is "internal". Same value as in server/index.ts. */
  websiteOnly?: boolean;
  /** Sidebar entries. */
  nav: NavItem[];
  /** Routes under /app, with paths relative to it: { path: "crm/contacts", lazy: … }. */
  routes: RouteObject[];
  widgets?: WidgetDefinition[];
  /** Shown in the command palette (Ctrl/Cmd+K) and the Quick actions widget. */
  quickActions?: QuickAction[];
  /** What a new installation does first with this module. Ends in a real result, not in a visited page. */
  setupSteps?: SetupStep[];
  /** Developer panel notes and agent prompts, one per route. */
  dev?: DevPage[];
}
