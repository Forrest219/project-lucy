import type { MetricAction } from "../../shared/metric-actions";
import type { MetricImportProgress, MetricImportRequest, MetricImportResponse, MetricImportRowResult } from "../../shared/metric-import";
export type { MetricImportRow, MetricImportSource, MetricImportIssue, MetricImportRequest, MetricImportResponse } from "../../shared/metric-import";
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

export type MetricRow = MetricItem & { base_revision?:string; binding_restricted?: boolean; duty_actions?:MetricAction[] };
export type MetricPreview = {
  operation_id:string; confirm_digest:string; base_revision:string | null; required_actions:MetricAction[];
  targets:string[]; impact:{ high:boolean };
};
export type MetricReceipt = { operation_id:string; status:string; targets:string[]; next:string;
  required_actions?: MetricAction[];
  recovery_actions?: ("complete" | "rollback")[];
  partial_io_receipt?:MetricImportProgress; import_receipt?:MetricImportProgress };
export type MetricListResponse = {
  duty_actor_uid?: string;
  duty_scopes?: string[];
  duty_actions?:MetricAction[];
  duty_read_only?: boolean;
  items: MetricRow[];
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

export type MetricCsvImportRowResult = MetricImportRowResult;
export type MetricCsvImportResponse = MetricImportResponse & { preview?:MetricPreview };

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
  | "METRIC_BINDING_UNVERIFIED"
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

export function fetchMetricBindingOptions(context?:{ metricId:string } | { targetDomain:string; targetName:string }): Promise<MetricBindingOptions> {
  return apiGet<MetricBindingOptions>("/api/metrics/binding-options" + (context ? "?" + new URLSearchParams(context) : ""));
}

export function fetchMetricHealth(): Promise<MetricHealthReport> {
  return apiGet<MetricHealthReport>("/api/metrics/health");
}

function confirmationHeaders(plan:MetricPreview) {
  return { "Idempotency-Key":plan.operation_id, "X-Gateway-Operation-Id":plan.operation_id, "X-Gateway-Confirm-Digest":plan.confirm_digest };
}

export async function importMetricsCsvApi(payload:MetricImportRequest, plan?:MetricPreview):Promise<MetricCsvImportResponse> {
  if (!plan) return apiPost<MetricCsvImportResponse>("/api/metrics/import-csv",payload);
  const response = await apiPost<Omit<MetricImportResponse,"receipt"> & {receipt?:MetricReceipt}>(
    "/api/metrics/import-csv",payload,{ headers:confirmationHeaders(plan) });
  const { receipt, ...report } = response;
  if ((receipt && receipt.status !== "completed" && !report.partial_io_receipt) || !report.results) throw new Error("请查回导入结果，操作号 " + plan.operation_id);
  return report;
}

export type MetricMutation = { original?:string; body?:MetricUpsertPayload; revision?:string };
export function metricMutation(input:MetricMutation, plan?:MetricPreview, draftKey?:string) {
  const path = "/api/metrics" + (input.original ? "/" + encodeURIComponent(input.original) : "") + (plan || draftKey ? "" : "?dryRun=true");
  const headers: Record<string,string> = plan ? confirmationHeaders(plan) : draftKey ? {"Idempotency-Key":draftKey} : {};
  const revision = plan?.base_revision ?? input.revision;
  if (revision) headers["If-Match"] = revision;
  if (!input.original && plan) headers["If-None-Match"] = "*";
  type Result = { preview?:MetricPreview; receipt?:MetricReceipt };
  if (!input.original) return apiPost<Result>(path,input.body,{headers});
  if (!input.body) return apiDelete<Result>(path,undefined,{headers});
  return apiPut<Result>(path,input.body,{headers});
}

export function metricReceipt(id:string, recover?: "inspect"|"complete"|"rollback") {
  const path = "/api/metrics?operation_id="+encodeURIComponent(id);
  if (recover === "inspect") return apiGet<{receipt:MetricReceipt}>(path+"&recovery=inspect");
  return recover ? apiPost<{receipt:MetricReceipt}>(path+"&recovery="+recover,{})
    : apiGet<{receipt:MetricReceipt}>(path);
}

export function buildMetricCsvTemplate(): string {
  const header = "指标名称,英文标识,业务域,同义词,口径说明,业务公式,负责人";
  const sample =
    "成交总额,gmv,ecommerce,GMV、交易额,已支付订单的商品总金额，不含取消和退款订单,SUM(order_amount),张敏";
  return `\uFEFF${header}\n${sample}\n`;
}
