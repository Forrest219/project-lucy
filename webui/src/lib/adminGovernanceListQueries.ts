import type { QueryFunctionContext } from "@tanstack/react-query";
import { apiGet } from "./apiClient";
import { DISPLAY_REGION_PATHS, displayRetryFor } from "./displayQueryOptions";
import { ADMIN_LIST_PAGE_SIZE, type AdminListPageMeta } from "./adminListPagination";
import type { AgentStatsRange } from "./agentStatsRange";
import type { Agent, AgentsResponseSummary, Role, TokensResponse } from "./types";
import type { OpsStepsResponse } from "../pages/admin/OpsSteps";

export type AgentsListPageResponse = {
  agents: Agent[];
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

export type RowPolicyFilterOptionsResponse = {
  snapshot: unknown;
  state: string;
  status: string;
  connections: string[];
  schemaOptions: Array<{ connectionId: string; schema: string }>;
  failures: unknown[];
};

export type RowPolicyTablesListResponse = {
  snapshot: unknown;
  state: string;
  status: string;
  tables: Array<{
    connectionId: string;
    schema: string;
    sourceName: string;
    physicalTable: string;
    roleCount: number;
    agentCount: number;
    restricted: boolean;
    grantStatus?: string;
    grantStatusReason?: string;
    effectiveRowGrant: unknown;
  }>;
  page?: AdminListPageMeta;
  failures: unknown[];
};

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

export function adminRolesListQueryOptions(input: {
  page: number;
  includeTemplates: boolean;
  search?: string;
}) {
  const search = input.search ?? "";
  const params = new URLSearchParams({
    page: String(input.page),
    includeTemplates: input.includeTemplates ? "true" : "false"
  });
  if (search) params.set("search", search);
  const path = `/api/admin/roles?${params.toString()}`;
  const queryKey = input.includeTemplates
    ? (["admin", "roles", "list-page", input.page, search] as const)
    : (["admin", "roles", "list-page", { includeTemplates: false, page: input.page, search }] as const);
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