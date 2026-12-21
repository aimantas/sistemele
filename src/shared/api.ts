/** Shapes shared by every JSON endpoint. */

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    /** Field-level problems: path like "lines.0.quantity" → message. */
    issues?: Record<string, string>;
  };
}

export interface Page<T> {
  items: T[];
  total: number;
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
  emailConfigured: boolean;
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
