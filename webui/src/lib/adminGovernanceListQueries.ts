import type { QueryFunctionContext } from "@tanstack/react-query";
import { apiGet } from "./apiClient";
import { DISPLAY_REGION_PATHS, displayRetryFor } from "./displayQueryOptions";
import { ADMIN_LIST_PAGE_SIZE, type AdminListPageMeta } from "./adminListPagination";
import type { AgentStatsRange } from "./agentStatsRange";
import type { AgentRosterSummaryRow, AgentsResponseSummary, Role, TokensResponse } from "./types";
import type { OpsStepsResponse } from "../pages/admin/OpsSteps";
// 行权限两个清单直接采用服务端契约类型（REQ-0145 存量 typecheck 修复）：
// 此前本地占位类型把 snapshot／failures／effectiveRowGrant 写成 unknown，
// 页面消费端无法收窄。
import type { RowPolicyFilterOptions, RowPolicyTableList } from "../../server/admin/row-policy-views";

export type AgentsListPageResponse = {
  /** REQ-0145 v1.1 — list rows are list-level: no inline tokens[]/effectivePermissions. */
  agents: Array<AgentRosterSummaryRow & { stats?: import("./types").AgentStats }>;
  page: AdminListPageMeta;
  summary: AgentsResponseSummary;
  version: string;
  meta?: {
    snapshotVersion?: string;
    generatedAt?: string;
    statisticsAsOf?: string;
    permissionsState?: string;
    runtimeConsistency?: "matched" | "unconfirmed";
  };
};

export type RolesListPageResponse = {
  roles: Role[];
  page: AdminListPageMeta;
};

export type RowPolicyFilterOptionsResponse = RowPolicyFilterOptions;
export type RowPolicyTablesListResponse = RowPolicyTableList;

function agentsListPath(range: AgentStatsRange, page: number, search: string): string {
  const params = new URLSearchParams({ range, page: String(page) });
  if (search) params.set("search", search);
  return `/api/admin/agents?${params.toString()}`;
}

export function adminAgentsListPageQueryOptions(input: {
  range: AgentStatsRange;
  page: number;
  search?: string;
}) {
  const search = input.search ?? "";
  const path = agentsListPath(input.range, input.page, search);
  return {
    queryKey: ["admin", "agents", "list-page", input.range, input.page, search] as const,
    queryFn: ({ signal }: QueryFunctionContext) =>
      apiGet<AgentsListPageResponse>(path, { signal, displayRead: "agents" }),
    ...displayRetryFor(DISPLAY_REGION_PATHS.agents)
  };
}

export function adminTokensListQueryOptions(input: {
  page: number;
  search: string;
  agent: string;
  status: string;
}) {
  const params = new URLSearchParams({ page: String(input.page) });
  if (input.search) params.set("search", input.search);
  if (input.agent !== "all") params.set("userId", input.agent);
  if (input.status !== "all") params.set("status", input.status);
  const path = `/api/admin/tokens?${params.toString()}`;
  return {
    queryKey: ["admin", "tokens", input] as const,
    queryFn: () => apiGet<TokensResponse>(path)
  };
}

/**
 * REQ-0163 — role pickers must walk REQ-0145 pages until `page.total` is covered.
 * Legacy fixtures without `page` are treated as a complete single page.
 */
export async function fetchAllFormalRoles(options?: {
  signal?: AbortSignal;
  includeTemplates?: boolean;
}): Promise<RolesListPageResponse> {
  const includeTemplates = options?.includeTemplates ?? false;
  const collected: Role[] = [];
  let page = 1;
  let meta: AdminListPageMeta = { page: 1, pageSize: ADMIN_LIST_PAGE_SIZE, total: 0 };

  for (;;) {
    const params = new URLSearchParams({
      page: String(page),
      includeTemplates: includeTemplates ? "true" : "false"
    });
    const data = await apiGet<RolesListPageResponse>(`/api/admin/roles?${params.toString()}`, {
      signal: options?.signal,
      displayRead: "sources"
    });
    const batch = data.roles ?? [];
    collected.push(...batch);

    if (!data.page) {
      meta = { page: 1, pageSize: collected.length || ADMIN_LIST_PAGE_SIZE, total: collected.length };
      break;
    }

    meta = data.page;
    if (collected.length >= meta.total || batch.length === 0) break;
    const maxPage = Math.max(1, Math.ceil(meta.total / (meta.pageSize || ADMIN_LIST_PAGE_SIZE)));
    if (page >= maxPage) break;
    page += 1;
  }

  return {
    roles: collected,
    page: { page: 1, pageSize: collected.length || ADMIN_LIST_PAGE_SIZE, total: meta.total || collected.length }
  };
}

export function adminRolesListQueryOptions(input: {
  page: number;
  includeTemplates: boolean;
  search?: string;
  /** REQ-0145 v1.1 — table filter is resolved server-side; list rows no longer carry sourceNames. */
  table?: string;
}) {
  const search = input.search ?? "";
  const table = input.table ?? "";
  const params = new URLSearchParams({
    page: String(input.page),
    includeTemplates: input.includeTemplates ? "true" : "false"
  });
  if (search) params.set("search", search);
  if (table) params.set("table", table);
  const path = `/api/admin/roles?${params.toString()}`;
  // table 为空时保持旧 queryKey 形状，避免无关键值抖动缓存。
  const tableKey = table ? { table } : {};
  const queryKey = input.includeTemplates
    ? (["admin", "roles", "list-page", input.page, search, tableKey] as const)
    : (["admin", "roles", "list-page", { includeTemplates: false, page: input.page, search, ...tableKey }] as const);
  return {
    queryKey,
    queryFn: ({ signal }: QueryFunctionContext) =>
      apiGet<RolesListPageResponse>(path, { signal, displayRead: "sources" }),
    ...displayRetryFor(DISPLAY_REGION_PATHS.roles)
  };
}

export function adminOpsStepsListQueryOptions(input: {
  page: number;
  search: string;
  status: string;
  opId?: string;
  op?: string;
  step?: string;
  state?: string;
}) {
  const params = new URLSearchParams({ page: String(input.page) });
  if (input.opId) params.set("opId", input.opId);
  if (input.op) params.set("op", input.op);
  if (input.step) params.set("step", input.step);
  if (input.state && input.state !== "all") params.set("state", input.state);
  if (input.search) params.set("search", input.search);
  if (input.status && input.status !== "all") params.set("status", input.status);
  const path = `/api/admin/ops-steps?${params.toString()}`;
  return {
    queryKey: ["admin", "ops-steps", input] as const,
    queryFn: () => apiGet<OpsStepsResponse & { page?: AdminListPageMeta }>(path)
  };
}

export type RowPolicyTableListFilters = {
  page: number;
  listConnectionId: string;
  listSchema: string;
  listSourceName: string;
  roleId: string;
  agentId: string;
  restricted: boolean;
};

function rowPolicyTablesPath(filters: RowPolicyTableListFilters): string {
  const query = new URLSearchParams({ page: String(filters.page) });
  if (filters.listConnectionId) query.set("connectionId", filters.listConnectionId);
  if (filters.listSchema) query.set("schema", filters.listSchema);
  if (filters.listSourceName) query.set("sourceName", filters.listSourceName);
  if (filters.roleId) query.set("roleId", filters.roleId);
  if (filters.agentId) query.set("agentId", filters.agentId);
  if (filters.restricted) query.set("restricted", "true");
  return `/api/admin/row-policy/views/tables?${query.toString()}`;
}

export function adminRowPolicyTablesQueryOptions(filters: RowPolicyTableListFilters) {
  const path = rowPolicyTablesPath(filters);
  return {
    queryKey: ["admin", "row-policy", "views", "tables", filters] as const,
    queryFn: () => apiGet<RowPolicyTablesListResponse>(path)
  };
}

export function adminRowPolicyFilterOptionsQueryOptions() {
  return {
    queryKey: ["admin", "row-policy", "views", "filter-options"] as const,
    queryFn: () => apiGet<RowPolicyFilterOptionsResponse>("/api/admin/row-policy/views/filter-options")
  };
}

export { ADMIN_LIST_PAGE_SIZE };