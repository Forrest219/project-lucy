import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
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
  localToolsListPayload,
  lucyExplainQuery,
  lucyQueryUpstreamArgs,
  responseAuditMeta,
  withLucyResultMeta
} from "../proxy/mcp-proxy.js";
import type { Identity } from "../proxy/identity.js";
import { UpstreamBodyBudget, UpstreamBodyLimitError } from "../proxy/upstream-body-limit.js";
import {
  registerHiveProxyExecutionContext,
  resolveAndMaybeServeHiveTool
} from "../hive/proxy-hook.js";
import { createModuleHiveFixture } from "../hive/mcp-bridge.js";
import type { HiveJdbcWorker } from "../hive/jdbc-worker.js";

const tempDirs: string[] = [];

afterEach(async () => {
  registerHiveProxyExecutionContext(null);
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

function makeIdentity(workloadClass?: "interactive" | "integration"): Identity {
  return {
    userId: workloadClass === "integration" ? "integration-agent" : "interactive-agent",
    tokenLabel: "test-token",
    tokenHashPrefix: "deadbeef",
    ...(workloadClass ? { workloadClass } : {})
  };
}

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

  describe("SC-01 / SC-02 / SC-04: mcp-proxy tools/list, explain, upstream rewrite, guardrails, and audit rowCap", () => {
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

    it("localToolsListPayload (upstream-unavailable fallback) also tiers limit.maximum by identity.workloadClass", async () => {
      const prevRoot = process.env.KTX_PROJECT_ROOT;
      const prevContentRoot = process.env.LUCY_CONTENT_ROOT;
      const dir = await mkdtemp(path.join(os.tmpdir(), "req0192-local-tools-"));
      tempDirs.push(dir);
      await mkdir(path.join(dir, "webui", "config"), { recursive: true });
      await mkdir(path.join(dir, "semantic-layer", "warehouse", "_schema"), { recursive: true });
      await writeFile(
        path.join(dir, "ktx.yaml"),
        [
          "connections:",
          "  warehouse:",
          "    driver: mysql",
          "    enabled_tables:",
          "      - fin.fin_ledger",
          ""
        ].join("\n"),
        "utf8"
      );
      await writeFile(
        path.join(dir, "semantic-layer", "warehouse", "_schema", "fin.yaml"),
        ["tables:", "  fin_ledger:", "    table: fin.fin_ledger", ""].join("\n"),
        "utf8"
      );
      await writeFile(
        path.join(dir, "webui", "config", "access.yaml"),
        [
          "roles:",
          "  r1:",
          "    permission_model_version: 2",
          "    allow:",
          "      connections: [warehouse]",
          "      tableSelectors:",
          "        - connection: warehouse",
          "          schema: fin",
          "          names: [fin_ledger]",
          "          row_access: all",
          "      tools: [lucy_query, lucy_explain_query, lucy_catalog]",
          "users:",
          "  - id: interactive-agent",
          "    name: Interactive",
          "    enabled: true",
          "    role: r1",
          "    workloadClass: interactive",
          "    tokens: []",
          "  - id: integration-agent",
          "    name: Integration",
          "    enabled: true",
          "    role: r1",
          "    workloadClass: integration",
          "    tokens: []",
          "defaults:",
          "  deny_tools: []",
          ""
        ].join("\n"),
        "utf8"
      );
      process.env.KTX_PROJECT_ROOT = dir;
      process.env.LUCY_CONTENT_ROOT = ".";
      try {
        const interactiveFallback = await localToolsListPayload(makeIdentity("interactive"), 11) as {
          result: { tools: Array<{ name: string; inputSchema?: { properties?: { limit?: { maximum?: number } } } }> };
        };
        const integrationFallback = await localToolsListPayload(makeIdentity("integration"), 12) as {
          result: { tools: Array<{ name: string; inputSchema?: { properties?: { limit?: { maximum?: number } } } }> };
        };

        const getMax = (
          payload: { result: { tools: Array<{ name: string; inputSchema?: { properties?: { limit?: { maximum?: number } } } }> } },
          name: string
        ) => payload.result.tools.find((t) => t.name === name)?.inputSchema?.properties?.limit?.maximum;

        expect(getMax(interactiveFallback, "data_query_run")).toBe(1000);
        expect(getMax(interactiveFallback, "data_query_explain")).toBe(1000);
        expect(getMax(integrationFallback, "data_query_run")).toBe(10000);
        expect(getMax(integrationFallback, "data_query_explain")).toBe(10000);
      } finally {
        if (prevRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
        else process.env.KTX_PROJECT_ROOT = prevRoot;
        if (prevContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
        else process.env.LUCY_CONTENT_ROOT = prevContentRoot;
      }
    });

    it("lucyExplainQuery returns per-workload defaultLimit, maxLimit, and effectiveLimit", async () => {
      const interactiveDefault = await lucyExplainQuery(makeIdentity("interactive"), {
        connectionId: "c1"
      }) as { guardrails: { defaultLimit: number; maxLimit: number; effectiveLimit: number } };
      expect(interactiveDefault.guardrails).toMatchObject({
        defaultLimit: 100,
        maxLimit: 1000,
        effectiveLimit: 100
      });

      const interactiveClamped = await lucyExplainQuery(makeIdentity("interactive"), {
        connectionId: "c1",
        limit: 2500
      }) as { guardrails: { defaultLimit: number; maxLimit: number; effectiveLimit: number } };
      expect(interactiveClamped.guardrails).toMatchObject({
        defaultLimit: 100,
        maxLimit: 1000,
        effectiveLimit: 1000
      });

      const integrationDefault = await lucyExplainQuery(makeIdentity("integration"), {
        connectionId: "c1"
      }) as { guardrails: { defaultLimit: number; maxLimit: number; effectiveLimit: number } };
      expect(integrationDefault.guardrails).toMatchObject({
        defaultLimit: 100,
        maxLimit: 10000,
        effectiveLimit: 100
      });

      const integrationMid = await lucyExplainQuery(makeIdentity("integration"), {
        connectionId: "c1",
        limit: 2500
      }) as { guardrails: { defaultLimit: number; maxLimit: number; effectiveLimit: number } };
      expect(integrationMid.guardrails).toMatchObject({
        defaultLimit: 100,
        maxLimit: 10000,
        effectiveLimit: 2500
      });

      const integrationClamped = await lucyExplainQuery(makeIdentity("integration"), {
        connectionId: "c1",
        limit: 25000
      }) as { guardrails: { defaultLimit: number; maxLimit: number; effectiveLimit: number } };
      expect(integrationClamped.guardrails).toMatchObject({
        defaultLimit: 100,
        maxLimit: 10000,
        effectiveLimit: 10000
      });
    });

    it("clamps lucyQueryUpstreamArgs per workloadClass", () => {
      expect(lucyQueryUpstreamArgs({ connectionId: "c1", limit: 2500 }, "interactive").limit).toBe(1000);
      expect(lucyQueryUpstreamArgs({ connectionId: "c1", limit: 2500 }, "integration").limit).toBe(2500);
      expect(lucyQueryUpstreamArgs({ connectionId: "c1", limit: 25000 }, "integration").limit).toBe(10000);
      expect(lucyQueryUpstreamArgs({ connectionId: "c1" }, "integration").limit).toBe(100);
    });

    it("reports per-workload guardrails and avoids false truncation in both _meta and audit rowCap", () => {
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

      // Audit path parity (responseAuditMeta with integration rowCap=2500 vs interactive rowCap=1000)
      const audit1500Integration = responseAuditMeta(
        Buffer.from(JSON.stringify(upstreamPayload)),
        "application/json",
        { toolName: "lucy_query", rowCap: numericLimitForWorkload(2500, "integration") }
      );
      expect(audit1500Integration.responseRowCount).toBe(1500);
      expect(audit1500Integration.responseTruncated).toBe(false);

      const rows1000 = Array.from({ length: 1000 }, (_, i) => ({ id: i + 1 }));
      const payload1000 = {
        jsonrpc: "2.0",
        id: 8,
        result: {
          content: [{ type: "text", text: JSON.stringify({ rows: rows1000 }) }]
        }
      };
      const interactiveWrapped = withLucyResultMeta(
        payload1000,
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

      const audit1000Interactive = responseAuditMeta(
        Buffer.from(JSON.stringify(payload1000)),
        "application/json",
        { toolName: "lucy_query", rowCap: numericLimitForWorkload(5000, "interactive") }
      );
      expect(audit1000Interactive.responseRowCount).toBe(1000);
      expect(audit1000Interactive.responseTruncated).toBe(true);
    });
  });

  describe("SC-05 & F-02 / F-01: SC-06 byte backpressure, Hive maxRows alignment, and smoke CLI fail-closed", () => {
    it("SC-05: integration 10000 row limit still trips REQ-0119 SC-06 byte backpressure on oversized payload", async () => {
      const permittedLimit = numericLimitForWorkload(10000, "integration", {});
      expect(permittedLimit).toBe(10000);

      const budget = new UpstreamBodyBudget({ perResponse: 1024, globalBudget: 4096 });
      const oversizedStream = Readable.from([
        Buffer.alloc(600, "a"),
        Buffer.alloc(600, "b")
      ]) as unknown as IncomingMessage;

      await expect(budget.readLimited(oversizedStream, { toolBucket: "heavy" })).rejects.toThrow(
        UpstreamBodyLimitError
      );
      expect(budget.snapshot().tripped.perResponse).toBe(1);
    });

    it("F-02: Hive proxy hook forwards workload-tiered maxRows when context.maxRows is unset", async () => {
      const dir = await mkdtemp(path.join(os.tmpdir(), "req0192-hive-cap-"));
      tempDirs.push(dir);
      await mkdir(path.join(dir, "webui", "config"), { recursive: true });
      await writeFile(
        path.join(dir, "webui", "config", "hive-connections.yaml"),
        [
          "version: 1",
          "connections:",
          "  demo_hive:",
          "    host: localhost",
          "    port: 10000",
          "    transport: tcp",
          "    auth:",
          "      kind: none",
          "    allowed_databases: [sales]",
          "    enabled_tables: [sales.orders_part]",
          ""
        ].join("\n"),
        "utf8"
      );

      const fixture = createModuleHiveFixture();
      const observedMaxRows: number[] = [];
      const spyWorker: HiveJdbcWorker = {
        kind: fixture.worker.kind,
        execute: async (req) => {
          observedMaxRows.push(req.maxRows);
          return fixture.worker.execute(req);
        }
      };

      registerHiveProxyExecutionContext({
        jdbcWorker: spyWorker,
        compiledSqlForCall: async () => ({
          ok: true,
          sql: "SELECT amount FROM sales.orders_part WHERE dt = '2024-01-01' LIMIT 10",
          profilesByPhysicalTable: fixture.profiles
        })
      });

      const integrationMax = resolveQueryLimitPolicy("integration", {}).maxLimit;
      const interactiveMax = resolveQueryLimitPolicy("interactive", {}).maxLimit;

      await resolveAndMaybeServeHiveTool({
        projectRoot: dir,
        tool: "lucy_query",
        connectionId: "demo_hive",
        args: { connectionId: "demo_hive", limit: 2500 },
        maxRows: integrationMax
      });
      await resolveAndMaybeServeHiveTool({
        projectRoot: dir,
        tool: "lucy_query",
        connectionId: "demo_hive",
        args: { connectionId: "demo_hive", limit: 2500 },
        maxRows: interactiveMax
      });

      expect(observedMaxRows).toEqual([10000, 1000]);
    });

    it("F-01: lucy-r1-mcp-contract-smoke.mjs fails closed on invalid --expected-max-limit / --expected-default-limit", () => {
      const smokeScript = path.resolve(process.cwd(), "..", "scripts", "smoke", "lucy-r1-mcp-contract-smoke.mjs");
      for (const badArgs of [
        ["--expected-max-limit", "10k"],
        ["--expected-max-limit", "0"],
        ["--expected-default-limit=-5"]
      ]) {
        let exitStatus = 0;
        let stderr = "";
        try {
          execFileSync(process.execPath, [smokeScript, ...badArgs], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"]
          });
        } catch (err) {
          const e = err as { status?: number; stderr?: string };
          exitStatus = e.status ?? 1;
          stderr = String(e.stderr ?? "");
        }
        expect(exitStatus).not.toBe(0);
        expect(stderr).toMatch(/Invalid --expected-(max|default)-limit/);
      }
    });
  });
});
