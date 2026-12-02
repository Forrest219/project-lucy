import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  adminAgentsListPageQueryOptions,
  adminRolesListQueryOptions,
  fetchAllFormalRoles
} from "../lib/adminGovernanceListQueries";

const apiGet = vi.fn();
vi.mock("../lib/apiClient", () => ({
  apiGet: (...args: unknown[]) => apiGet(...args)
}));

describe("adminGovernanceListQueries search", () => {
  it("includes search on agents list path and query key", () => {
    const opts = adminAgentsListPageQueryOptions({ range: "7d", page: 2, search: "bot_alpha" });
    expect(opts.queryKey).toEqual(["admin", "agents", "list-page", "7d", 2, "bot_alpha"]);
    expect(opts.queryFn).toBeDefined();
  });

  it("includes search on roles list path and query key", () => {
    const opts = adminRolesListQueryOptions({
      page: 1,
      includeTemplates: false,
      search: "analyst"
    });
    expect(opts.queryKey).toEqual([
      "admin",
      "roles",
      "list-page",
      { includeTemplates: false, page: 1, search: "analyst" }
    ]);
  });
});

describe("fetchAllFormalRoles (REQ-0163)", () => {
  beforeEach(() => {
    apiGet.mockReset();
  });

  it("walks pages until total is covered", async () => {
    apiGet
      .mockResolvedValueOnce({
        roles: Array.from({ length: 50 }, (_, i) => ({ id: `r${i}`, source: "yaml" })),
        page: { page: 1, pageSize: 50, total: 51 }
      })
      .mockResolvedValueOnce({
        roles: [{ id: "cscec8_debt_branch", source: "yaml" }],
        page: { page: 2, pageSize: 50, total: 51 }
      });

    const result = await fetchAllFormalRoles({ includeTemplates: false });
    expect(apiGet).toHaveBeenCalledTimes(2);
    expect(apiGet.mock.calls[0][0]).toContain("page=1");
    expect(apiGet.mock.calls[1][0]).toContain("page=2");
    expect(result.roles).toHaveLength(51);
    expect(result.roles.some((role) => role.id === "cscec8_debt_branch")).toBe(true);
  });

  it("treats responses without page meta as complete", async () => {
    apiGet.mockResolvedValueOnce({
      roles: [{ id: "analyst", source: "yaml" }]
    });
    const result = await fetchAllFormalRoles({ includeTemplates: false });
    expect(apiGet).toHaveBeenCalledTimes(1);
    expect(result.roles.map((role) => role.id)).toEqual(["analyst"]);
  });
});