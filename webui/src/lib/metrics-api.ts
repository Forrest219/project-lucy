import type {
  MetricBindingStatus,
  MetricGovernanceStatus,
  MetricItem,
  MetricItemInput
} from "../../shared/metric-schema";
import { apiDelete, apiGet, apiPost, apiPut } from "./apiClient";

export type MetricDomainSummary = {
  domain: string;
  display_name: string;
  count: number;
};

export type MetricFileLoadError = {
  file: string;
  code: string;
  message: string;
};

export type MetricListResponse = {
  items: MetricItem[];
  domains: MetricDomainSummary[];
  counts: {
    total: number;
    certified: number;
    bound: number;
  };
  errors: MetricFileLoadError[];
};

export type MetricListQuery = {
  domain?: string;
  status?: MetricGovernanceStatus | "";
  bindingStatus?: MetricBindingStatus | "";
  q?: string;
};

export type BindingOptionSource = {
  source: string;
  schema: string;
  table: string;
  measures: Array<{ name: string; expr?: string; description?: string }>;
  dimensions: string[];
  timeDimensions: string[];
  segments: Array<{ name: string; description?: string }>;
};

export type BindingOptionConnection = {
  connection: string;
  sources: BindingOptionSource[];
};

export type MetricBindingOptions = {
  connections: BindingOptionConnection[];
  degraded: boolean;
  message?: string;
};

export type MetricCsvImportPolicy = "skip" | "overwrite_draft_only";

export type MetricCsvImportRowResult = {
  row: number;
  id: string;
  display_name: string;
  domain: string;
  action: "create" | "overwrite" | "skip" | "protected" | "invalid";
  reason?: string;
};

export type MetricCsvImportResponse = {
  dryRun: boolean;
  summary: {
    total: number;
    created: number;
    overwritten: number;
    skipped: number;
    protected: number;
    invalid: number;
  };
  results: MetricCsvImportRowResult[];
};

export type MetricUpsertPayload = MetricItemInput & {
  domain_display_name?: string;
};

export function fetchMetrics(query: MetricListQuery = {}): Promise<MetricListResponse> {
  const params = new URLSearchParams();
  if (query.domain) params.set("domain", query.domain);
  if (query.status) params.set("status", query.status);
  if (query.bindingStatus) params.set("bindingStatus", query.bindingStatus);
  if (query.q?.trim()) params.set("q", query.q.trim());
  const qs = params.toString();
  return apiGet<MetricListResponse>(qs ? `/api/metrics?${qs}` : "/api/metrics");
}

export function fetchMetricById(id: string): Promise<{ item: MetricItem }> {
  return apiGet<{ item: MetricItem }>(`/api/metrics/${encodeURIComponent(id)}`);
}

export function createMetricApi(payload: MetricUpsertPayload): Promise<{ item: MetricItem }> {
  return apiPost<{ item: MetricItem }>("/api/metrics", payload);
}

export function updateMetricApi(id: string, payload: MetricUpsertPayload): Promise<{ item: MetricItem }> {
  return apiPut<{ item: MetricItem }>(`/api/metrics/${encodeURIComponent(id)}`, payload);
}

export function deleteMetricApi(id: string): Promise<{ deleted: true; id: string }> {
  return apiDelete<{ deleted: true; id: string }>(`/api/metrics/${encodeURIComponent(id)}`);
}

export type MetricHealthCode =
  | "METRIC_SOURCE_MISSING"
  | "METRIC_MEASURE_REF_BROKEN"
  | "METRIC_SEGMENT_BROKEN"
  | "METRIC_DIMENSION_BROKEN"
  | "METRIC_SYNONYM_CONFLICT";

export type MetricHealthIssue = {
  metricId: string;
  code: MetricHealthCode;
  severity: "warning";
  message: string;
  target?: string;
};

export type MetricHealthReport = {
  checkedAt: string;
  summary: {
    total: number;
    certified: number;
    bound: number;
    healthy: number;
    brokenLink: number;
    synonymConflict: number;
  };
  issues: MetricHealthIssue[];
};

export function fetchMetricBindingOptions(): Promise<MetricBindingOptions> {
  return apiGet<MetricBindingOptions>("/api/metrics/binding-options");
}

export function fetchMetricHealth(): Promise<MetricHealthReport> {
  return apiGet<MetricHealthReport>("/api/metrics/health");
}

export function importMetricsCsvApi(payload: {
  csv: string;
  dryRun: boolean;
  conflictPolicy: MetricCsvImportPolicy;
}): Promise<MetricCsvImportResponse> {
  return apiPost<MetricCsvImportResponse>("/api/metrics/import-csv", payload);
}

export function buildMetricCsvTemplate(): string {
  const header = "指标名称,英文标识,业务域,同义词,口径说明,业务公式,负责人";
  const sample =
    "成交总额,gmv,ecommerce,GMV、交易额,已支付订单的商品总金额，不含取消和退款订单,SUM(order_amount),张敏";
  return `\uFEFF${header}\n${sample}\n`;
}
