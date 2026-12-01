import { describe, expect, it } from "vitest";
import {
  adminAgentsListPageQueryOptions,
  adminRolesListQueryOptions
} from "../lib/adminGovernanceListQueries";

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