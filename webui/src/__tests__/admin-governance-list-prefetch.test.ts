import { describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { prefetchAdminGovernanceListQueries } from "../lib/adminGovernanceListPrefetch";

describe("prefetchAdminGovernanceListQueries", () => {
  it("prefetches agents list page=1 on direct entry", () => {
    const client = new QueryClient();
    const prefetch = vi.spyOn(client, "prefetchQuery").mockResolvedValue(undefined);

    prefetchAdminGovernanceListQueries(client, "/admin/agents", "?range=7d");

    expect(prefetch).toHaveBeenCalled();
    const firstKey = prefetch.mock.calls[0]?.[0]?.queryKey;
    expect(firstKey).toEqual(["admin", "agents", "list-page", "7d", 1, ""]);
  });

  it("prefetches roles list matching the page default (formal roles, no templates)", () => {
    const client = new QueryClient();
    const prefetch = vi.spyOn(client, "prefetchQuery").mockResolvedValue(undefined);

    prefetchAdminGovernanceListQueries(client, "/admin/roles", "");

    expect(prefetch).toHaveBeenCalledTimes(1);
    expect(prefetch.mock.calls[0]?.[0]?.queryKey).toEqual([
      "admin",
      "roles",
      "list-page",
      { includeTemplates: false, page: 1, search: "" }
    ]);
  });

  it("prefetches tokens and row-policy filter options in parallel paths", () => {
    const client = new QueryClient();
    const prefetch = vi.spyOn(client, "prefetchQuery").mockResolvedValue(undefined);

    prefetchAdminGovernanceListQueries(client, "/admin/tokens", "");
    expect(prefetch.mock.calls[0]?.[0]?.queryKey?.[1]).toBe("tokens");

    prefetch.mockClear();
    prefetchAdminGovernanceListQueries(client, "/admin/row-policies", "");
    expect(prefetch).toHaveBeenCalledTimes(2);
    expect(prefetch.mock.calls.some((call) => call[0]?.queryKey?.includes("filter-options"))).toBe(true);
  });
});