import type { QueryFunctionContext } from "@tanstack/react-query";
import { ApiError, apiGet } from "./apiClient";
import {
  DISPLAY_GC_TIME_MS,
  DISPLAY_REGION_PATHS,
  DISPLAY_STALE_TIME_MS,
  displayRetryFor
} from "./displayQueryOptions";
import { ADMIN_LIST_PAGE_SIZE, type AdminListPageMeta } from "./adminListPagination";
import type { AgentStatsRange } from "./agentStatsRange";
import type { AgentRosterSummaryRow, AgentsResponseSummary, Role, TokensResponse } from "./types";
import type { OpsStepsResponse } from "../pages/admin/OpsSteps";
// 行权限两个清单直接采用服务端契约类型（REQ-0145 存量 typecheck 修复）：
// 此前本地占位类型把 snapshot／failures／effectiveRowGrant 写成 unknown，
// 页面消费端无法收窄。
import type { RowPolicyFilterOptions, RowPolicyTableList } from "../../server/admin/row-policy-views";

/** Shared cache key for role pickers (Agent／Wiki／Skill／Object ACL). */
export const ASSIGNABLE_ROLES_QUERY_KEY = ["admin", "roles", "assignable"] as const;

/**
 * Short freshness for governance list reads: re-entering a list within 5 s
 * reuses the just-loaded snapshot instead of firing a second request (hover
 * prefetch + mount, or leave-and-return). Mutations invalidate these query
 * families. Agent list statistics instead derive their remaining freshness
 * from the server's statisticsAsOf timestamp (P1-58 D5).
 */
export const GOVERNANCE_LIST_STALE_TIME_MS = 5_000;

/**
 * P1-58 D5 — statistics display freshness is bounded by 5 s from the server's
 * `statisticsAsOf`, not from the moment the browser received the response.
 */
export function remainingStatsFreshnessMs(asOf: string | undefined, dataUpdatedAt: number): number {
  const asOfMs = asOf ? Date.parse(asOf) : NaN;
  if (!Number.isFinite(asOfMs) || !Number.isFinite(dataUpdatedAt)) return 0;
  return Math.max(0, GOVERNANCE_LIST_STALE_TIME_MS - Math.max(0, dataUpdatedAt - asOfMs));
}

type AgentListQueryLike = {
  state: {
    data?: AgentsListPageResponse;
    dataUpdatedAt: number;
  };
};

function agentListStaleTime(query: AgentListQueryLike): number {
  const meta = query.state.data?.meta;
  return remainingStatsFreshnessMs(
    meta?.statisticsAsOf ?? meta?.generatedAt,
    query.state.dataUpdatedAt
  );
}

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
    staleTime: agentListStaleTime,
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
    queryFn: () => apiGet<TokensResponse>(path),
    staleTime: GOVERNANCE_LIST_STALE_TIME_MS,
    // RWD-FUP-07 — 429 busy window self-heal; Token 页不是显示快照区域，无轮询。
    retry: displayRetryFor(DISPLAY_REGION_PATHS.agents).retry,
    retryDelay: displayRetryFor(DISPLAY_REGION_PATHS.agents).retryDelay
  };
}

type RolePickerPage = Omit<RolesListPageResponse, "page"> & {
  page?: AdminListPageMeta;
  snapshotVersion?: string;
};

async function readRolePickerSnapshot(
  includeTemplates: boolean,
  signal: AbortSignal | undefined
): Promise<RolesListPageResponse | undefined> {
  const byId = new Map<string, Role>();
  let expectedTotal = 0;
  let snapshotVersion: string | undefined;
  let lastPage = 1;
  for (let page = 1; page <= lastPage; page += 1) {
    signal?.throwIfAborted();
    const params = new URLSearchParams({
      page: String(page),
      includeTemplates: String(includeTemplates),
      snapshot: "1"
    });
    const data = await apiGet<RolePickerPage>(`/api/admin/roles?${params.toString()}`, {
      signal,
      displayRead: "sources"
    });
    signal?.throwIfAborted();
    if (!Array.isArray(data.roles)) return undefined;

    const meta = data.page;
    if (page === 1 && !meta && data.snapshotVersion === undefined) {
      // Compatibility with legacy responses that supplied the entire directory without metadata.
      expectedTotal = data.roles.length;
    } else {
      if (!meta || meta.page !== page || meta.pageSize !== ADMIN_LIST_PAGE_SIZE || !data.snapshotVersion) return undefined;
      if (page === 1) {
        if (!Number.isSafeInteger(meta.total) || meta.total < 0) return undefined;
        snapshotVersion = data.snapshotVersion;
        expectedTotal = meta.total;
        lastPage = Math.max(1, Math.ceil(expectedTotal / meta.pageSize));
      }
      const expectedLength = Math.min(meta.pageSize, expectedTotal - (page - 1) * meta.pageSize);
      if (data.snapshotVersion !== snapshotVersion || meta.total !== expectedTotal || data.roles.length !== expectedLength) {
        return undefined;
      }
    }

    for (const role of data.roles) {
      if (!role?.id || byId.has(role.id)) return undefined;
      byId.set(role.id, role);
    }
  }

  return {
    roles: [...byId.values()],
    page: { page: 1, pageSize: byId.size || ADMIN_LIST_PAGE_SIZE, total: expectedTotal }
  };
}

/** REQ-0163 — a role picker publishes only a complete scan of a single directory version. */
export async function fetchAllFormalRoles(options?: {
  signal?: AbortSignal;
  includeTemplates?: boolean;
}): Promise<RolesListPageResponse> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const result = await readRolePickerSnapshot(options?.includeTemplates ?? false, options?.signal);
    if (result) return result;
  }
  throw new ApiError({ code: "ROLE_LIST_INCONSISTENT", message: "角色列表暂未读齐，请重试。" });
}

/** Shared React Query options for every formal-role picker. */
export function adminAssignableRolesQueryOptions(includeTemplates = false) {
  return {
    queryKey: [...ASSIGNABLE_ROLES_QUERY_KEY, { includeTemplates }] as const,
    queryFn: ({ signal }: QueryFunctionContext) => fetchAllFormalRoles({ includeTemplates, signal }),
    staleTime: DISPLAY_STALE_TIME_MS,
    gcTime: DISPLAY_GC_TIME_MS,
    ...displayRetryFor(DISPLAY_REGION_PATHS.roles)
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
    staleTime: GOVERNANCE_LIST_STALE_TIME_MS,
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
    queryFn: () => apiGet<OpsStepsResponse & { page?: AdminListPageMeta }>(path),
    staleTime: GOVERNANCE_LIST_STALE_TIME_MS,
    refetchOnWindowFocus: false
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
