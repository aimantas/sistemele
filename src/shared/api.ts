import type { EmailSetup } from "./email";

/** Shapes shared by every JSON endpoint. */

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    /** Field-level problems: path like "lines.0.quantity" → message. */
    issues?: Record<string, string>;
    /** Only for an unexpected error: the code that finds it in the Worker log. It is in `message` too. */
    id?: string;
  };
}

/** Comes before that code in the message. The dashboard finds the code by it. */
export const ERROR_CODE_NOTE = "If it happens again, tell us this code:";

export interface Page<T> {
  items: T[];
  total: number;
}

/** What became of the email an action sends. The action itself is saved either way. */
export interface EmailOutcome {
  /** `logged`: this installation does not send email, so it is only in the email log. */
  status: "sent" | "logged" | "failed";
  /** Why it was not sent, as a sentence for the person who sent it. */
  reason?: string;
}

export interface SearchResult {
  module: string;
  type: string;
  id: string;
  title: string;
  subtitle?: string;
  /** SPA path, e.g. /app/crm/contacts/ct_123 */
  href: string;
}

/** GET /api/search. */
export interface SearchResponse {
  items: SearchResult[];
  /** Modules whose search failed: `items` may miss their records. */
  failed: Array<{ module: string; name: string }>;
}

export interface MetricValue {
  key: string;
  label: string;
  format: "number" | "money" | "percent";
  value: number;
  hint?: string;
}

export interface MetricInfo {
  key: string;
  label: string;
  description: string;
  format: MetricValue["format"];
}

/** GET /api/metrics. */
export interface MetricsResponse {
  items: MetricValue[];
  /** Metrics that could not be computed. The values in `items` are not affected. */
  failed: Array<Pick<MetricInfo, "key" | "label">>;
  /** Every metric this person can put on a card, computed or not. */
  available: MetricInfo[];
}

export interface ModuleInfo {
  id: string;
  name: string;
  description: string;
  /** Ids of the modules it cannot do without. */
  requires: string[];
}

export interface AppInfo {
  appName: string;
  environment: string;
  locale: string;
  currency: string;
  modules: ModuleInfo[];
  email: EmailSetup;
}

export type WidgetSize = { w: 1 | 2 | 3 | 4; h: 1 | 2 };

export interface DashboardWidgetInstance {
  id: string;
  type: string;
  size: WidgetSize;
  config?: Record<string, unknown>;
}

export interface DashboardLayout {
  version: 1;
  widgets: DashboardWidgetInstance[];
}
