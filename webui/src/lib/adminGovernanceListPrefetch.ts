import type { QueryClient } from "@tanstack/react-query";
import { parseAgentStatsRange } from "./agentStatsRange";
import { adminAgentsListPageQueryOptions } from "./adminGovernanceListQueries";
import { adminRolesListQueryOptions } from "./adminGovernanceListQueries";
import { adminTokensListQueryOptions } from "./adminGovernanceListQueries";
import { adminOpsStepsListQueryOptions } from "./adminGovernanceListQueries";
import { adminRowPolicyTablesQueryOptions, adminRowPolicyFilterOptionsQueryOptions } from "./adminGovernanceListQueries";
import { parseAdminListPageParam } from "./adminListPagination";

const GOVERNANCE_LIST_PATHS = new Set([
  "/admin/agents",
  "/admin/tokens",
  "/admin/roles",
  "/admin/row-policies",
  "/admin/ops-steps"
]);

export function isGovernanceListPath(pathname: string): boolean {
  return GOVERNANCE_LIST_PATHS.has(pathname);
}

/** SC-06 / SC-07 — start first-page fetch in parallel with the route chunk. */
export function prefetchAdminGovernanceListQueries(client: QueryClient, pathname: string, search: string): void {
  if (!isGovernanceListPath(pathname)) return;
  const params = new URLSearchParams(search);
  const page = parseAdminListPageParam(params.get("page"));

  if (pathname === "/admin/agents") {
    const range = parseAgentStatsRange(params.get("range"));
    void client.prefetchQuery(
      adminAgentsListPageQueryOptions({ range, page, search: params.get("search") ?? "" })
    );
    return;
  }
  if (pathname === "/admin/tokens") {
    void client.prefetchQuery(
      adminTokensListQueryOptions({
        page,
        search: params.get("search") ?? "",
        agent: params.get("agent") ?? "all",
        status: params.get("status") ?? "all"
      })
    );
    return;
  }
  if (pathname === "/admin/roles") {
    void client.prefetchQuery(
      adminRolesListQueryOptions({
        page,
        includeTemplates: false,
        search: params.get("search") ?? "",
        table: params.get("table") ?? ""
      })
    );
    return;
  }
  if (pathname === "/admin/row-policies") {
    void client.prefetchQuery(
      adminRowPolicyTablesQueryOptions({
        page,
        listConnectionId: (params.get("listConnectionId") ?? "").trim(),
        listSchema: (params.get("listSchema") ?? "").trim(),
        listSourceName: (params.get("listSourceName") ?? "").trim(),
        roleId: (params.get("roleId") ?? "").trim(),
        agentId: (params.get("agentId") ?? "").trim(),
        restricted: params.get("restricted") === "true"
      })
    );
    void client.prefetchQuery(adminRowPolicyFilterOptionsQueryOptions());
    return;
  }
  if (pathname === "/admin/ops-steps") {
    void client.prefetchQuery(
      adminOpsStepsListQueryOptions({
        page,
        search: "",
        status: "all"
      })
    );
  }
}