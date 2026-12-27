import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  adminAgentsListPageQueryOptions,
  adminOpsStepsListQueryOptions,
  adminRolesListQueryOptions,
  adminTokensListQueryOptions,
  fetchAllFormalRoles,
  remainingStatsFreshnessMs
} from "../lib/adminGovernanceListQueries";

const apiGet = vi.fn();
vi.mock("../lib/apiClient", async (importOriginal) => ({
  ...await importOriginal<typeof import("../lib/apiClient")>(),
  apiGet: (...args: unknown[]) => apiGet(...args)
}));

const originalIds = Array.from({ length: 51 }, (_, i) => `r${i + 1}`);

function pickerPage(page: number, ids = originalIds, version = "v1") {
  return {
    roles: ids.slice((page - 1) * 50, page * 50).map((id) => ({ id, source: "yaml" })),
    page: { page, pageSize: 50, total: ids.length },
    snapshotVersion: version
  };
}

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

  it("keeps a short staleTime so hover prefetch / re-entry does not refetch twice", () => {
    expect(typeof adminAgentsListPageQueryOptions({ range: "30d", page: 1, search: "" }).staleTime).toBe("function");
    expect(adminTokensListQueryOptions({ page: 1, search: "", agent: "all", status: "all" }).staleTime).toBe(5_000);
    expect(adminRolesListQueryOptions({ page: 1, includeTemplates: false, search: "" }).staleTime).toBe(5_000);
    expect(adminOpsStepsListQueryOptions({ page: 1, search: "", status: "all" }).staleTime).toBe(5_000);
  });

  it("bounds Agent list freshness by statisticsAsOf instead of adding 5 s from arrival", () => {
    const staleTime = adminAgentsListPageQueryOptions({ range: "30d", page: 1, search: "" })
      .staleTime as unknown as (query: {
        state: {
          data?: { meta?: { statisticsAsOf?: string; generatedAt?: string } };
          dataUpdatedAt: number;
        };
      }) => number;
    const dataUpdatedAt = Date.parse("2026-12-27T12:00:05.000Z");
    const received = (statisticsAsOf?: string) => ({
      state: { data: statisticsAsOf ? { meta: { statisticsAsOf } } : undefined, dataUpdatedAt }
    });

    expect(staleTime(received("2026-12-27T12:00:01.000Z"))).toBe(1_000);
    expect(staleTime(received("2026-12-27T12:00:05.000Z"))).toBe(5_000);
    expect(staleTime(received(undefined))).toBe(0);
    expect(remainingStatsFreshnessMs("not-a-date", dataUpdatedAt)).toBe(0);
  });

  it("keeps focus refetch enabled for stale Agent/Token/role lists while OpsSteps stays pinned", () => {
    expect(Object.hasOwn(adminAgentsListPageQueryOptions({ range: "30d", page: 1, search: "" }), "refetchOnWindowFocus")).toBe(false);
    expect(Object.hasOwn(adminTokensListQueryOptions({ page: 1, search: "", agent: "all", status: "all" }), "refetchOnWindowFocus")).toBe(false);
    expect(Object.hasOwn(adminRolesListQueryOptions({ page: 1, includeTemplates: false, search: "" }), "refetchOnWindowFocus")).toBe(false);
    expect(adminOpsStepsListQueryOptions({ page: 1, search: "", status: "all" }).refetchOnWindowFocus).toBe(false);
  });
});

describe("fetchAllFormalRoles (REQ-0163)", () => {
  beforeEach(() => {
    apiGet.mockReset();
  });

  it("walks pages until total is covered", async () => {
    apiGet
      .mockResolvedValueOnce(pickerPage(1))
      .mockResolvedValueOnce(pickerPage(2));

    const result = await fetchAllFormalRoles({ includeTemplates: false });
    expect(apiGet).toHaveBeenCalledTimes(2);
    expect(apiGet.mock.calls[0][0]).toBe("/api/admin/roles?page=1&includeTemplates=false&snapshot=1");
    expect(apiGet.mock.calls[1][0]).toBe("/api/admin/roles?page=2&includeTemplates=false&snapshot=1");
    expect(result.roles.map((role) => role.id)).toEqual(originalIds);
  });

  it("treats responses without page meta as complete", async () => {
    apiGet.mockResolvedValueOnce({
      roles: [{ id: "analyst", source: "yaml" }]
    });
    const result = await fetchAllFormalRoles({ includeTemplates: false });
    expect(apiGet).toHaveBeenCalledTimes(1);
    expect(result.roles.map((role) => role.id)).toEqual(["analyst"]);
  });

  it("restarts from page one when the page boundary moves at the same total", async () => {
    const newIds = [...originalIds.slice(1), "r52"];
    apiGet
      .mockResolvedValueOnce(pickerPage(1))
      .mockResolvedValueOnce(pickerPage(2, newIds, "v2"))
      .mockResolvedValueOnce(pickerPage(1, newIds, "v2"))
      .mockResolvedValueOnce(pickerPage(2, newIds, "v2"));

    const result = await fetchAllFormalRoles();
    expect(result.roles.map((role) => role.id)).toEqual(newIds);
    expect(apiGet.mock.calls.map(([url]) => new URL(url, "http://lucy.test").searchParams.get("page"))).toEqual(["1", "2", "1", "2"]);
  });

  it.each([
    ["repeated version changes", pickerPage(2, originalIds, "v2")],
    ["an early empty page", { ...pickerPage(2), roles: [] }],
    ["a duplicate role ID", { ...pickerPage(2), roles: [{ id: "r50", source: "yaml" }] }],
    ["lost pagination metadata", { roles: [{ id: "r51", source: "yaml" }] }],
    ["lost snapshot version", { ...pickerPage(2), snapshotVersion: undefined }],
    ["changed total under the same version", { ...pickerPage(2), page: { page: 2, pageSize: 50, total: 50 } }]
  ])("reports a retryable picker error after two scans with %s", async (_scenario, secondPage) => {
    apiGet
      .mockResolvedValueOnce(pickerPage(1))
      .mockResolvedValueOnce(secondPage)
      .mockResolvedValueOnce(pickerPage(1))
      .mockResolvedValueOnce(secondPage);

    await expect(fetchAllFormalRoles()).rejects.toMatchObject({ code: "ROLE_LIST_INCONSISTENT" });
    expect(apiGet).toHaveBeenCalledTimes(4);
  });

  it("does not treat an unversioned paginated first page as a legacy full response", async () => {
    apiGet.mockResolvedValue({ ...pickerPage(1), snapshotVersion: undefined });
    await expect(fetchAllFormalRoles()).rejects.toMatchObject({ code: "ROLE_LIST_INCONSISTENT" });
    expect(apiGet).toHaveBeenCalledTimes(2);
  });

  it("honors AbortSignal even when the last page resolves after cancellation", async () => {
    const controller = new AbortController();
    apiGet.mockResolvedValueOnce(pickerPage(1));
    apiGet.mockImplementationOnce(async (_url, options) => {
      expect(options.signal).toBe(controller.signal);
      controller.abort();
      return pickerPage(2);
    });
    await expect(fetchAllFormalRoles({ includeTemplates: false, signal: controller.signal })).rejects.toMatchObject({
      name: "AbortError"
    });
    expect(apiGet).toHaveBeenCalledTimes(2);
  });
});
