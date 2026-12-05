import { describe, expect, it } from "vitest";
import {
  DEFAULT_INTEGRATION_QUERY_MAX_LIMIT,
  DEFAULT_INTERACTIVE_QUERY_MAX_LIMIT,
  DEFAULT_QUERY_DEFAULT_LIMIT,
  numericLimitForWorkload,
  parsePositiveIntEnv,
  resolveQueryLimitPolicy
} from "../proxy/query-limit-policy.js";
import {
  filterAndAddAllowedTools,
  lucyQueryUpstreamArgs,
  withLucyResultMeta
} from "../proxy/mcp-proxy.js";

describe("REQ-0192: MCP query limit user autonomy by workloadClass", () => {
  describe("SC-01 / SC-02: policy resolution & clamping", () => {
    it("interactive (and missing/unknown workloadClass) keeps default=100, max=1000", () => {
      for (const raw of ["interactive", undefined, null, "", "unknown", "batch"]) {
        const policy = resolveQueryLimitPolicy(raw, {});
        expect(policy).toEqual({
          workloadClass: "interactive",
          defaultLimit: DEFAULT_QUERY_DEFAULT_LIMIT,
          maxLimit: DEFAULT_INTERACTIVE_QUERY_MAX_LIMIT
        });
        expect(numericLimitForWorkload(undefined, raw, {})).toBe(100);
        expect(numericLimitForWorkload(5000, raw, {})).toBe(1000);
        expect(numericLimitForWorkload(250.9, raw, {})).toBe(250);
        expect(numericLimitForWorkload(0, raw, {})).toBe(1);
        expect(numericLimitForWorkload(-10, raw, {})).toBe(1);
        expect(numericLimitForWorkload(Number.NaN, raw, {})).toBe(100);
      }
    });

    it("integration keeps default=100 and relaxes factory maxLimit to 10000", () => {
      const policy = resolveQueryLimitPolicy("integration", {});
      expect(policy).toEqual({
        workloadClass: "integration",
        defaultLimit: DEFAULT_QUERY_DEFAULT_LIMIT,
        maxLimit: DEFAULT_INTEGRATION_QUERY_MAX_LIMIT
      });
      expect(numericLimitForWorkload(undefined, "integration", {})).toBe(100);
      expect(numericLimitForWorkload(2500, "integration", {})).toBe(2500);
      expect(numericLimitForWorkload(10000, "integration", {})).toBe(10000);
      expect(numericLimitForWorkload(25000, "integration", {})).toBe(10000);
      expect(numericLimitForWorkload(0, "integration", {})).toBe(1);
    });
  });

  describe("SC-03: env overrides, invalid fallback, and anti-inversion invariants", () => {
    it("honors LUCY_QUERY_DEFAULT_LIMIT, LUCY_QUERY_MAX_LIMIT, and LUCY_QUERY_INTEGRATION_MAX_LIMIT", () => {
      const env = {
        LUCY_QUERY_DEFAULT_LIMIT: "200",
        LUCY_QUERY_MAX_LIMIT: "1500",
        LUCY_QUERY_INTEGRATION_MAX_LIMIT: "15000"
      };
      expect(resolveQueryLimitPolicy("interactive", env)).toEqual({
        workloadClass: "interactive",
        defaultLimit: 200,
        maxLimit: 1500
      });
      expect(resolveQueryLimitPolicy("integration", env)).toEqual({
        workloadClass: "integration",
        defaultLimit: 200,
        maxLimit: 15000
      });
    });

    it("falls back safely when env values are invalid, zero, or negative", () => {
      expect(parsePositiveIntEnv("abc", 100)).toBe(100);
      expect(parsePositiveIntEnv("0", 1000)).toBe(1000);
      expect(parsePositiveIntEnv("-5", 10000)).toBe(10000);
      expect(parsePositiveIntEnv("  ", 100)).toBe(100);

      const env = {
        LUCY_QUERY_DEFAULT_LIMIT: "0",
        LUCY_QUERY_MAX_LIMIT: "-10",
        LUCY_QUERY_INTEGRATION_MAX_LIMIT: "not-a-number"
      };
      expect(resolveQueryLimitPolicy("interactive", env)).toEqual({
        workloadClass: "interactive",
        defaultLimit: 100,
        maxLimit: 1000
      });
      expect(resolveQueryLimitPolicy("integration", env)).toEqual({
        workloadClass: "integration",
        defaultLimit: 100,
        maxLimit: 10000
      });
    });

    it("prevents integration maxLimit from falling below interactive maxLimit and clamps defaultLimit <= maxLimit", () => {
      const env = {
        LUCY_QUERY_DEFAULT_LIMIT: "50000",
        LUCY_QUERY_MAX_LIMIT: "20000",
        LUCY_QUERY_INTEGRATION_MAX_LIMIT: "5000"
      };
      expect(resolveQueryLimitPolicy("interactive", env)).toEqual({
        workloadClass: "interactive",
        defaultLimit: 20000,
        maxLimit: 20000
      });
      expect(resolveQueryLimitPolicy("integration", env)).toEqual({
        workloadClass: "integration",
        defaultLimit: 20000,
        maxLimit: 20000
      });
    });
  });

  describe("SC-01 / SC-02 / SC-04: mcp-proxy tools/list, upstream rewrite, and _meta.lucy.guardrails", () => {
    it("injects workload-specific limit.maximum into both lucy_query and lucy_explain_query in tools/list", () => {
      const visible = new Set(["lucy_query", "lucy_explain_query"]);
      const basePayload = { jsonrpc: "2.0", id: 1, result: { tools: [] } };

      const interactiveResp = filterAndAddAllowedTools(basePayload, visible, 1, "interactive") as {
        result: { tools: Array<{ name: string; inputSchema: { properties: { limit: { maximum: number } } } }> };
      };
      const integrationResp = filterAndAddAllowedTools(basePayload, visible, 2, "integration") as {
        result: { tools: Array<{ name: string; inputSchema: { properties: { limit: { maximum: number } } } }> };
      };

      const findMax = (
        resp: { result: { tools: Array<{ name: string; inputSchema: { properties: { limit: { maximum: number } } } }> } },
        toolName: string
      ) => resp.result.tools.find((t) => t.name === toolName)?.inputSchema.properties.limit.maximum;

      expect(findMax(interactiveResp, "lucy_query")).toBe(1000);
      expect(findMax(interactiveResp, "lucy_explain_query")).toBe(1000);
      expect(findMax(integrationResp, "lucy_query")).toBe(10000);
      expect(findMax(integrationResp, "lucy_explain_query")).toBe(10000);
    });

    it("clamps lucyQueryUpstreamArgs per workloadClass", () => {
      expect(lucyQueryUpstreamArgs({ connectionId: "c1", limit: 2500 }, "interactive").limit).toBe(1000);
      expect(lucyQueryUpstreamArgs({ connectionId: "c1", limit: 2500 }, "integration").limit).toBe(2500);
      expect(lucyQueryUpstreamArgs({ connectionId: "c1", limit: 25000 }, "integration").limit).toBe(10000);
      expect(lucyQueryUpstreamArgs({ connectionId: "c1" }, "integration").limit).toBe(100);
    });

    it("reports per-workload guardrails and avoids false truncation when integration fetches 1500 rows with limit=2500", () => {
      const rows1500 = Array.from({ length: 1500 }, (_, i) => ({ id: i + 1 }));
      const upstreamPayload = {
        jsonrpc: "2.0",
        id: 7,
        result: {
          content: [{ type: "text", text: JSON.stringify({ rows: rows1500 }) }]
        }
      };

      const integrationWrapped = withLucyResultMeta(
        upstreamPayload,
        7,
        "lucy_query",
        { connectionId: "c1", limit: 2500 },
        [],
        [],
        undefined,
        false,
        200,
        undefined,
        undefined,
        "integration"
      ) as {
        result: {
          _meta: {
            lucy: {
              guardrails: { defaultLimit: number; maxLimit: number; effectiveLimit: number };
              result: { rowCount: number; truncated: boolean | null };
            };
          };
        };
      };

      expect(integrationWrapped.result._meta.lucy.guardrails.defaultLimit).toBe(100);
      expect(integrationWrapped.result._meta.lucy.guardrails.maxLimit).toBe(10000);
      expect(integrationWrapped.result._meta.lucy.guardrails.effectiveLimit).toBe(2500);
      expect(integrationWrapped.result._meta.lucy.result.rowCount).toBe(1500);
      expect(integrationWrapped.result._meta.lucy.result.truncated).toBe(false);

      // Contrast: interactive with limit=5000 (clamped to 1000) and 1000 rows IS marked truncated
      const rows1000 = Array.from({ length: 1000 }, (_, i) => ({ id: i + 1 }));
      const interactiveWrapped = withLucyResultMeta(
        {
          jsonrpc: "2.0",
          id: 8,
          result: {
            content: [{ type: "text", text: JSON.stringify({ rows: rows1000 }) }]
          }
        },
        8,
        "lucy_query",
        { connectionId: "c1", limit: 5000 },
        [],
        [],
        undefined,
        false,
        200,
        undefined,
        undefined,
        "interactive"
      ) as {
        result: {
          _meta: {
            lucy: {
              guardrails: { defaultLimit: number; maxLimit: number; effectiveLimit: number };
              result: { rowCount: number; truncated: boolean | null };
            };
          };
        };
      };

      expect(interactiveWrapped.result._meta.lucy.guardrails.defaultLimit).toBe(100);
      expect(interactiveWrapped.result._meta.lucy.guardrails.maxLimit).toBe(1000);
      expect(interactiveWrapped.result._meta.lucy.guardrails.effectiveLimit).toBe(1000);
      expect(interactiveWrapped.result._meta.lucy.result.truncated).toBe(true);
    });
  });
});
