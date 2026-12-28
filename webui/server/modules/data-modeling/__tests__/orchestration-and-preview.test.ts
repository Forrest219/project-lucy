import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AccessLogEntry } from "../../../proxy/audit.js";
import type { Identity } from "../../../proxy/identity.js";
import { classifyBudgetTier, isQuestionDataTool } from "../../../proxy/question-experience.js";
import { resolveToolOrAlias } from "../../../mcp/tool-registry.js";
import {
  DATA_MODELING_PREVIEW_TOOL,
  DATA_MODELING_STATUS_TOOL,
  HANDOFF_SCHEMA_VERSION,
  type DataModelingCapabilitiesPayload
} from "../config.js";
import {
  getCachedProductStatus,
  registerModeledView,
  setCachedProductStatus,
  stopDataModelingFreshnessRefresh
} from "../freshness-cache.js";
import {
  MAX_ORCHESTRATION_TIMEOUT_MS,
  PUBLISH_WORKBENCH_PATH,
  dataModelingPreviewToolDescriptor,
  dataModelingStatusToolDescriptor,
  executeDataModelingPreview, statusCacheScope,
  executeDataModelingStatus
} from "../orchestration.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function makeIdentity(userId = "u_modeling_admin"): Identity {
  return {
    userId,
    tokenLabel: "test-token",
    client: "test-mcp-client",
    tokenHashPrefix: "tok_test"
  };
}

function enabledConfig(endpoint = "http://modeling.internal:8090", timeoutMs = 2_000) {
  return {
    config: {
      modules: {
        data_modeling: {
          enabled: true,
          endpoint,
          bearerToken: ["spi", "test", "token"].join("-"),
          timeoutMs
        }
      }
    },
    env: {}
  };
}

function makeCapabilities(
  operations: Array<{ id: string; status: string }>
): DataModelingCapabilitiesPayload {
  return {
    schema_version: "moz.capabilities.v1",
    engines: [{ id: "postgres", status: "supported" }],
    sources: [],
    operations,
    handoff_schema_versions: [HANDOFF_SCHEMA_VERSION],
    publish_schema_versions: ["moz-to-lucy.publish.v1"],
    errors: []
  };
}

function makePreviewPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema_version: "moz.preview.v1",
    product_id: "p_orders_daily",
    generated_at: "2026-12-23T01:00:00.000Z",
    preview_only: true,
    publish_approval_required: true,
    row_policy_protected: true,
    limit: 20,
    gate_summary: {
      check_result: "PASS",
      row_policy_preservation: "PASS",
      zero_leak: "PASS"
    },
    table: "mart.orders_daily",
    row_count: 1200,
    columns: { order_id: "varchar", region: "varchar", sales: "decimal" },
    metrics_diff: {
      before: { sales: 1000 },
      after: { sales: 1120 }
    },
    sample: [
      { order_id: "o_1", region: "east", sales: "10.50" },
      { order_id: "o_2", region: "west", sales: "11.20" }
    ],
    ...overrides
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}

function makeAuditCollector(): {
  entries: AccessLogEntry[];
  writeAuditLog: (entry: AccessLogEntry) => Promise<number>;
} {
  const entries: AccessLogEntry[] = [];
  return {
    entries,
    writeAuditLog: async (entry) => {
      entries.push(entry);
      return entries.length;
    }
  };
}

const allowChannel = async () => ({ allowed: true });

afterEach(() => {
  stopDataModelingFreshnessRefresh();
  vi.restoreAllMocks();
});

describe("REQ-0306 Task 2 — data_modeling_status", () => {
  it("SC-01: disabled module fails closed with tool_unavailable and zero probes", async () => {
    const fetchSpy = vi.fn();
    const checkSpy = vi.fn();
    const audit = makeAuditCollector();
    const options = {
      env: {},
      fetchImpl: fetchSpy as unknown as typeof fetch,
      deps: {
        checkToolChannel: checkSpy,
        writeAuditLog: audit.writeAuditLog
      }
    };

    const statusRes = await executeDataModelingStatus(
      { product_id: "p1" },
      makeIdentity(),
      options
    );
    expect(statusRes.ok).toBe(false);
    if (!statusRes.ok) expect(statusRes.errorCode).toBe("tool_unavailable");

    const previewRes = await executeDataModelingPreview(
      { product_id: "p1" },
      makeIdentity(),
      options
    );
    expect(previewRes.ok).toBe(false);
    if (!previewRes.ok) expect(previewRes.errorCode).toBe("tool_unavailable");

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(checkSpy).not.toHaveBeenCalled();
    expect(audit.entries).toHaveLength(0);
  });

  it("SC-02: authorization denial happens BEFORE parameter validation and zero probes", async () => {
    const fetchSpy = vi.fn();
    const checkSpy = vi.fn(async () => ({ allowed: false, reason: "tool_forbidden" }));
    const audit = makeAuditCollector();

    const res = await executeDataModelingStatus(
      { product_id: "bad id with spaces", refresh: "not-bool" },
      makeIdentity("u_readonly"),
      {
        ...enabledConfig(),
        fetchImpl: fetchSpy as unknown as typeof fetch,
        deps: { checkToolChannel: checkSpy, writeAuditLog: audit.writeAuditLog }
      }
    );
    expect(checkSpy).toHaveBeenCalledWith(makeIdentity("u_readonly"), DATA_MODELING_STATUS_TOOL);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errorCode).toBe("tool_forbidden");
      expect(res.category).toBe("authorization");
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(audit.entries[0]).toMatchObject({ outcome: "denied", userId: "u_readonly" });

    const previewRes = await executeDataModelingPreview(
      { product_id: "p1", limit: -5 },
      makeIdentity("u_readonly"),
      {
        ...enabledConfig(),
        fetchImpl: fetchSpy as unknown as typeof fetch,
        deps: {
          checkToolChannel: async () => ({ allowed: false, reason: "tool_forbidden" }),
          writeAuditLog: audit.writeAuditLog
        }
      }
    );
    expect(previewRes.ok).toBe(false);
    if (!previewRes.ok) expect(previewRes.errorCode).toBe("tool_forbidden");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("SC-03: status by product_id uses fresh local cache without probing, and forces a bounded probe on refresh", async () => {
    const now = new Date("2026-12-23T02:00:00.000Z");
    setCachedProductStatus({
      product_id: "p_cached",
      product_name: "Orders Daily",
      status: "prod_ready",
      handoff_id: "ho_1",
      last_prod_run_at: "2026-12-23T01:00:00.000Z",
      next_scheduled_at: "2026-12-23T03:00:00.000Z",
      freshness_state: "fresh",
      sync_state: "staged",
      data_as_of: "2026-12-23T01:30:00.000Z",
      gate_summary: {
        check_result: "PASS",
        row_policy_preservation: "PASS",
        zero_leak: "PASS"
      },
      updated_at: "2026-12-23T01:59:40.000Z"
    }, statusCacheScope(makeIdentity(),enabledConfig()));
    const {getCachedProductStatus} = await import("../freshness-cache.js");
    expect(getCachedProductStatus("p_cached",statusCacheScope(makeIdentity("other"),enabledConfig()))).toBeUndefined();
    expect(getCachedProductStatus("p_cached",statusCacheScope(makeIdentity(),enabledConfig("http://other")))).toBeUndefined();
    expect(getCachedProductStatus("p_cached",statusCacheScope(makeIdentity(),{...enabledConfig(),env:{DW_CONFIG_GENERATION:"b"}}))).toBeUndefined();

    const fetchSpy = vi.fn();
    const audit = makeAuditCollector();
    const cachedRes = await executeDataModelingStatus(
      { product_id: "p_cached" },
      makeIdentity(),
      {
        ...enabledConfig(),
        fetchImpl: fetchSpy as unknown as typeof fetch,
        deps: {
          checkToolChannel: allowChannel,
          writeAuditLog: audit.writeAuditLog,
          now: () => now
        }
      }
    );
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(cachedRes.ok).toBe(true);
    if (cachedRes.ok) {
      expect(cachedRes.source).toBe("cache");
      expect(cachedRes.product_id).toBe("p_cached");
      expect(cachedRes.status).toBe("prod_ready");
      expect(cachedRes.sync_state).toBe("staged");
      expect(cachedRes.gate_summary).toEqual({
        check_result: "PASS",
        row_policy_preservation: "PASS",
        zero_leak: "PASS"
      });
      expect(cachedRes.next_step).toContain(PUBLISH_WORKBENCH_PATH);
      expect(cachedRes.next_step).not.toMatch(/\bmoz\b|project\s+lucy/i);
    }

    const liveFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toBe("http://modeling.internal:8090/spi/products/p_cached/status");
      expect(init?.method).toBe("GET");
      expect((init?.headers as Record<string, string>).authorization).toBe(
        `Bearer ${["spi", "test", "token"].join("-")}`
      );
      expect(init?.signal).toBeDefined();
      return jsonResponse({
        product_id: "p_cached",
        status: "in_review",
        handoff_id: "ho_1",
        freshness_state: "fresh",
        sync_state: "staged",
        data_as_of: "2026-12-23T01:30:00.000Z",
        gate_summary: { check_result: "PASS", row_policy_preservation: "PASS", zero_leak: "PASS" }
      });
    });

    const refreshRes = await executeDataModelingStatus(
      { product_id: "p_cached", refresh: true },
      makeIdentity(),
      {
        ...enabledConfig(),
        fetchImpl: liveFetch as unknown as typeof fetch,
        deps: {
          checkToolChannel: allowChannel,
          writeAuditLog: audit.writeAuditLog,
          now: () => now
        }
      }
    );
    expect(liveFetch).toHaveBeenCalledTimes(1);
    expect(refreshRes.ok).toBe(true);
    if (refreshRes.ok) {
      expect(refreshRes.source).toBe("engine");
      expect(refreshRes.status).toBe("in_review");
      expect(refreshRes.gate_summary).toEqual({
        check_result: "PASS",
        row_policy_preservation: "PASS",
        zero_leak: "PASS"
      });
      expect(refreshRes.next_step).toContain(PUBLISH_WORKBENCH_PATH);
    }
  });

  it("SC-03: status degrades gate_summary to null for older engines and supports handoff_id lookup", async () => {
    const audit = makeAuditCollector();
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      calls.push(u);
      if (u.endsWith("/spi/handoffs/ho_lookup")) {
        return jsonResponse({
          handoff_id: "ho_lookup",
          status: "accepted",
          job_id: "job_42",
          product_id: "p_bound",
          job_status: "linked"
        });
      }
      if (u.endsWith("/spi/products/p_bound/status")) {
        return jsonResponse({
          product_id: "p_bound",
          status: "building",
          freshness_state: "unknown",
          sync_state: "not_pushed"
        });
      }
      return jsonResponse({ error: "not found" }, 404);
    });

    const res = await executeDataModelingStatus(
      { handoff_id: "ho_lookup" },
      makeIdentity(),
      {
        ...enabledConfig(),
        fetchImpl: fetchImpl as unknown as typeof fetch,
        deps: { checkToolChannel: allowChannel, writeAuditLog: audit.writeAuditLog }
      }
    );
    expect(calls).toEqual([
      "http://modeling.internal:8090/spi/handoffs/ho_lookup",
      "http://modeling.internal:8090/spi/products/p_bound/status"
    ]);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.source).toBe("handoff");
      expect(res.handoff_id).toBe("ho_lookup");
      expect(res.handoff_status).toBe("accepted");
      expect(res.job_id).toBe("job_42");
      expect(res.job_status).toBe("linked");
      expect(res.product_id).toBe("p_bound");
      expect(res.status).toBe("building");
      expect(res.gate_summary).toBeNull();
      expect(res.next_step).toContain(PUBLISH_WORKBENCH_PATH);
    }
    expect(audit.entries.at(-1)).toMatchObject({
      userId: "u_modeling_admin",
      tool: DATA_MODELING_STATUS_TOOL,
      outcome: "ok",
      argsSummary: { handoff_id: "ho_lookup" }
    });
  });

  it.each([
    [{ product_id: "p_bound" }, [{ product_id: "p_other" }]],
    [{ handoff_id: "ho_1" }, [{ handoff_id: "ho_other", product_id: "p_bound" }]],
    [{ handoff_id: "ho_1" }, [{ handoff_id: "ho_1", product_id: "p_bound" }, { product_id: "p_other" }]],
    [{ handoff_id: "ho_1" }, [{ handoff_id: "ho_1", product_id: "p_bound", lifecycle: { product_id: "p_other" } }]]
  ] as const)("SC-03: refuses mismatched identities for %j", async (args, responses) => {
    let index = 0;
    const result = await executeDataModelingStatus(args, makeIdentity(), {
      ...enabledConfig(), fetchImpl: async () => jsonResponse(responses[index++]),
      deps: { checkToolChannel: allowChannel, writeAuditLog: makeAuditCollector().writeAuditLog }
    });
    expect(result).toMatchObject({ ok: false, errorCode: "engine_unavailable" });
    expect(getCachedProductStatus("p_bound")).toBeUndefined();
  });

  it("SC-03: stops the second call when the first hop exhausted the budget", async () => {
    const fetchImpl = vi.fn(async () => {
      await new Promise(resolve => setTimeout(resolve, 15));
      return jsonResponse({ handoff_id: "ho_slow", product_id: "p_bound" });
    });
    await executeDataModelingStatus({ handoff_id: "ho_slow" }, makeIdentity(), {
      ...enabledConfig(), timeoutMs: 5, fetchImpl,
      deps: { checkToolChannel: allowChannel, writeAuditLog: makeAuditCollector().writeAuditLog }
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("SC-03 uses matching local approval for sync only, without inventing a run or a watermark", async () => {
    const local = { product_id: "p012", schema: "ads", view_name: "regional_count", upstream_tables: [],
      handoff_id: "ho_count", batch_id: "batch_count", revision_id: "rev_count" };
    const remote = { product_id: "p012", handoff_id: "ho_count", status: "in_review",
      sync_state: "not_pushed", freshness_state: "unknown" };
    const probe = (args: Record<string, unknown>, body: Record<string, unknown>) =>
      executeDataModelingStatus(args, makeIdentity(), {
        ...enabledConfig(), fetchImpl: async () => jsonResponse(body),
        deps: { checkToolChannel: allowChannel, writeAuditLog: makeAuditCollector().writeAuditLog }
      });
    registerModeledView({ ...local, batch_status: "staged" });
    expect(await probe({ product_id: "p012" }, remote)).toMatchObject({ sync_state: "staged" });
    registerModeledView({ ...local, batch_status: "approved_published" });
    expect(await probe({ product_id: "p012" }, remote)).toMatchObject({ sync_state: "published" });
    expect(await probe({ handoff_id: "ho_count" }, { ...remote, job_status: "linked", lifecycle: remote }))
      .toMatchObject({ sync_state: "published", status: "in_review", data_as_of: null, freshness_state: "unknown",
        next_step: expect.stringContaining("已完成发布") });
    for (const other of [{ handoff_id: "other" }, { batch_id: "other" }, { revision_id: "other" }, { handoff_id: null }]) {
      expect(await probe({ product_id: "p012", refresh: true }, { ...remote, ...other }))
        .toMatchObject({ sync_state: "not_pushed" });
    }
  });

  it("SC-03: preserves pending guidance on product refresh and cache hit", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({
      product_id: "p_pending", name: "test", status: "draft", sync_state: "not_pushed",
      awaiting_confirmation: true, missing_fields: ["inherited_row_policy_keys", "definitions", "status", "sensitive_value"]
    }));
    for (const source of ["engine", "cache"]) {
      const result = await executeDataModelingStatus({ product_id: "p_pending" }, makeIdentity(), {
        ...enabledConfig(), fetchImpl, deps: { checkToolChannel: allowChannel, writeAuditLog: makeAuditCollector().writeAuditLog }
      });
      expect(result).toMatchObject({ ok: true, source, product_name: "test", awaiting_confirmation: true,
        missing_fields: ["status", "definitions", "inherited_row_policy_keys"], next_step: expect.stringContaining("确认验收卡") });
    }
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("SC-03: pending handoff shows the confirmation step without disclosing card values", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({
      handoff_id: "ho_waiting", job_id: "job_1", product_id: "p001", job_status: "queued",
      awaiting_confirmation: true, missing_fields: ["developer", "reviewer", "acceptance.method", "private_value"],
      lifecycle: { product_id: "p001", status: "draft", sync_state: "not_pushed", freshness_state: "unknown" }
    }));
    const result = await executeDataModelingStatus({ handoff_id: "ho_waiting" }, makeIdentity(), {
      ...enabledConfig(), fetchImpl: fetchImpl as unknown as typeof fetch,
      deps: { checkToolChannel: allowChannel, writeAuditLog: makeAuditCollector().writeAuditLog }
    });
    expect(result).toMatchObject({
      ok: true, job_status: "queued", status: "draft", awaiting_confirmation: true,
      missing_fields: ["developer", "reviewer", "acceptance.method"], next_step: expect.stringContaining("确认验收卡")
    });
    expect(JSON.stringify(result)).not.toContain("private_value");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("SC-02/SC-03: rejects invalid status arguments after auth and never throws on upstream timeout/5xx", async () => {
    const audit = makeAuditCollector();
    const invalid = await executeDataModelingStatus(
      {},
      makeIdentity(),
      {
        ...enabledConfig(),
        fetchImpl: vi.fn() as unknown as typeof fetch,
        deps: { checkToolChannel: allowChannel, writeAuditLog: audit.writeAuditLog }
      }
    );
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.errorCode).toBe("invalid_argument");
      expect(invalid.category).toBe("input");
    }

    const serverErrorFetch = vi.fn(async () => jsonResponse({ error: "boom" }, 503));
    const serverDown = await executeDataModelingStatus(
      { product_id: "p1" },
      makeIdentity(),
      {
        ...enabledConfig("http://modeling.internal:8090", 100),
        fetchImpl: serverErrorFetch as unknown as typeof fetch,
        deps: { checkToolChannel: allowChannel, writeAuditLog: audit.writeAuditLog }
      }
    );
    expect(serverDown.ok).toBe(false);
    if (!serverDown.ok) {
      expect(serverDown.errorCode).toBe("engine_unavailable");
      expect(serverDown.category).toBe("availability");
      expect(serverDown.message).not.toMatch(/\bmoz\b|project\s+lucy/i);
    }

    const slowFetch = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const err = new Error("aborted");
            err.name = "AbortError";
            reject(err);
          });
        })
    );
    const started = Date.now();
    const timedOut = await executeDataModelingStatus(
      { product_id: "p1" },
      makeIdentity(),
      {
        ...enabledConfig("http://modeling.internal:8090", 40),
        fetchImpl: slowFetch as unknown as typeof fetch,
        deps: { checkToolChannel: allowChannel, writeAuditLog: audit.writeAuditLog }
      }
    );
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(timedOut.ok).toBe(false);
    if (!timedOut.ok) expect(timedOut.errorCode).toBe("engine_unavailable");
    expect(MAX_ORCHESTRATION_TIMEOUT_MS).toBeLessThanOrEqual(2_000);
  });
});

describe("REQ-0306 Task 2 — data_modeling_preview", () => {
  it("SC-04: enforces default/hard-capped limit <= 50 and rejects invalid limits", async () => {
    const audit = makeAuditCollector();
    const fetchCalls: string[] = [];
    const manyRows = Array.from({ length: 80 }, (_, i) => ({ id: i }));
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      fetchCalls.push(String(url));
      return jsonResponse(makePreviewPayload({ sample: manyRows }));
    });

    const defaultLimit = await executeDataModelingPreview(
      { product_id: "p_orders_daily" },
      makeIdentity(),
      {
        ...enabledConfig(),
        fetchImpl: fetchImpl as unknown as typeof fetch,
        deps: {
          checkToolChannel: allowChannel,
          capabilities: makeCapabilities([{ id: "preview", status: "supported" }]),
          writeAuditLog: audit.writeAuditLog
        }
      }
    );
    expect(fetchCalls[0]).toBe(
      "http://modeling.internal:8090/spi/products/p_orders_daily/preview?limit=20"
    );
    expect(defaultLimit.ok).toBe(true);
    if (defaultLimit.ok) expect(defaultLimit.limit).toBe(20);

    const capped = await executeDataModelingPreview(
      { product_id: "p_orders_daily", limit: 999 },
      makeIdentity(),
      {
        ...enabledConfig(),
        fetchImpl: fetchImpl as unknown as typeof fetch,
        deps: {
          checkToolChannel: allowChannel,
          capabilities: makeCapabilities([{ id: "preview", status: "supported" }]),
          writeAuditLog: audit.writeAuditLog
        }
      }
    );
    expect(fetchCalls[1]).toContain("?limit=50");
    expect(capped.ok).toBe(true);
    if (capped.ok) {
      expect(capped.limit).toBe(50);
      expect(capped.sample.length).toBeLessThanOrEqual(50);
    }

    for (const badLimit of [0, -1, 1.5, "5"]) {
      const res = await executeDataModelingPreview(
        { product_id: "p_orders_daily", limit: badLimit },
        makeIdentity(),
        {
          ...enabledConfig(),
          deps: {
            checkToolChannel: allowChannel,
            capabilities: makeCapabilities([{ id: "preview", status: "supported" }]),
            writeAuditLog: audit.writeAuditLog
          }
        }
      );
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.errorCode).toBe("invalid_argument");
    }
  });

  it("SC-04: verifies preview_only/publish_approval_required/row_policy_protected invariants and returns safe payload", async () => {
    const audit = makeAuditCollector();
    const fetchImpl = vi.fn(async () =>
      jsonResponse(
        makePreviewPayload({
          row_policy_protected: true
        })
      )
    );
    const res = await executeDataModelingPreview(
      { product_id: "p_orders_daily", limit: 5 },
      makeIdentity(),
      {
        ...enabledConfig(),
        fetchImpl: fetchImpl as unknown as typeof fetch,
        deps: {
          checkToolChannel: allowChannel,
          capabilities: makeCapabilities([{ id: "preview", status: "supported" }]),
          writeAuditLog: audit.writeAuditLog
        }
      }
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.preview_only).toBe(true);
    expect(res.publish_approval_required).toBe(true);
    expect(res.row_policy_protected).toBe(true);
    expect(res.limit).toBe(5);
    expect(res.sample.length).toBeLessThanOrEqual(5);
    expect(res.columns).toEqual({ order_id: "varchar", region: "varchar", sales: "decimal" });
    expect(res.metrics_diff).toMatchObject({ before: { sales: 1000 }, after: { sales: 1120 } });
    expect(res.guidance).toContain(PUBLISH_WORKBENCH_PATH);
    expect(res.guidance).toContain("row_policy_protected");
    expect(res.guidance).not.toMatch(/\bmoz\b|project\s+lucy/i);

    expect(audit.entries).toHaveLength(1);
    expect(audit.entries[0]).toMatchObject({
      userId: "u_modeling_admin",
      tool: DATA_MODELING_PREVIEW_TOOL,
      outcome: "ok",
      argsSummary: {
        product_id: "p_orders_daily",
        limit: 5,
        row_policy_protected: true
      }
    });

    for (const surface of [
      res.guidance,
      dataModelingPreviewToolDescriptor().description as string,
      dataModelingStatusToolDescriptor().description as string,
      dataModelingPreviewToolDescriptor().name as string,
      dataModelingStatusToolDescriptor().name as string
    ]) {
      expect(surface).not.toMatch(/\bmoz\b|project\s+lucy/i);
    }
    const previewRegistry = resolveToolOrAlias(DATA_MODELING_PREVIEW_TOOL)?.entry;
    const statusRegistry = resolveToolOrAlias(DATA_MODELING_STATUS_TOOL)?.entry;
    for (const entry of [previewRegistry, statusRegistry]) {
      expect(`${entry?.title ?? ""} ${entry?.description ?? ""}`).not.toMatch(
        /\bmoz\b|project\s+lucy/i
      );
    }
  });

  it.each([
    { preview_only: false },
    { publish_approval_required: false },
    { generated_at: null },
    { generated_at: "invalid" },
    { product_id: "p_other" },
    { schema_version: "unknown" },
    { row_policy_protected: null },
    { gate_summary: { check_result: "FAIL" } },
    { gate_summary: { row_policy_preservation: "FAIL" } }
  ])("SC-04: refuses unverified preview %j", async bad => {
    const result = await executeDataModelingPreview({ product_id: "p_orders_daily" }, makeIdentity(), {
      ...enabledConfig(),
      fetchImpl: async () => jsonResponse(makePreviewPayload(bad)),
      deps: {
        checkToolChannel: allowChannel,
        capabilities: makeCapabilities([{ id: "preview", status: "supported" }]),
        writeAuditLog: makeAuditCollector().writeAuditLog
      }
    });
    expect(result).toMatchObject({ ok: false, errorCode: "invalid_preview" });
    expect(result).not.toHaveProperty("sample");
  });

  it.each([
    [true, "PASS", "SKIPPED", false, true],
    [true, "PASS", "SKIPPED", undefined, false],
    [true, "PASS", "SKIPPED", "false", false],
    [true, "PASS", "SKIPPED", true, false],
    [true, "SKIPPED", "SKIPPED", false, false],
    [true, "FAIL", "PASS", false, false],
    [true, "PASS", "FAIL", false, false],
    [true, "PASS", undefined, false, false],
    [false, "SKIPPED", "SKIPPED", undefined, true],
    [false, "SKIPPED", "SKIPPED", true, false],
    [false, "SKIPPED", "SKIPPED", null, false],
    [false, "PASS", "PASS", true, true]
  ] as const)("SC-04: protected=%s row=%s zero_leak=%s required=%s accepts=%s",
    async (protectedRows, rowPolicy, zeroLeak, required, accepted) => {
      const payload = makePreviewPayload({
        row_policy_protected: protectedRows,
        gate_summary: {
          check_result: "PASS", row_policy_preservation: rowPolicy, zero_leak: zeroLeak,
          zero_leak_required: required
        }
      });
      const result = await executeDataModelingPreview({ product_id: "p_orders_daily" }, makeIdentity(), {
        ...enabledConfig(), fetchImpl: async () => jsonResponse(payload),
        deps: {
          checkToolChannel: allowChannel,
          capabilities: makeCapabilities([{ id: "preview", status: "supported" }]),
          writeAuditLog: makeAuditCollector().writeAuditLog
        }
      });
      expect(result.ok).toBe(accepted);
      if (accepted) expect(result).toMatchObject({ row_policy_protected: protectedRows, preview_only: true });
      else expect(result).not.toHaveProperty("sample");
    });

  it("SC-04: recursive secret/credential scan fails closed with secret_detected", async () => {
    const audit = makeAuditCollector();
    const cases: Array<Record<string, unknown>> = [
      makePreviewPayload({
        sample: [{ order_id: "o_1", nested: { [["pass", "word"].join("")]: ["fixture", "val"].join("-") } }]
      }),
      makePreviewPayload({
        sample: [{ order_id: "o_1", note: `${["post", "gres"].join("")}://u:${["p", "w"].join("")}@db:5432/app` }]
      }),
      makePreviewPayload({ sample: [{ order_id: "o_1", host_ip: "10.0.0.12" }] }),
      makePreviewPayload({
        sample: [{ order_id: "o_1", [["api", "key"].join("_")]: ["sk", "abcdefghijklmnop123456"].join("-") }]
      })
    ];

    for (const payload of cases) {
      const fetchImpl = vi.fn(async () => jsonResponse(payload));
      const res = await executeDataModelingPreview(
        { product_id: "p_orders_daily" },
        makeIdentity(),
        {
          ...enabledConfig(),
          fetchImpl: fetchImpl as unknown as typeof fetch,
          deps: {
            checkToolChannel: allowChannel,
            capabilities: makeCapabilities([{ id: "preview", status: "supported" }]),
            writeAuditLog: audit.writeAuditLog
          }
        }
      );
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.errorCode).toBe("secret_detected");
        expect(res.category).toBe("governance");
        expect(res.message).not.toMatch(/\bmoz\b|project\s+lucy/i);
        expect(res.detail).toEqual({ hit_count: expect.any(Number) });
      }
    }
    expect(audit.entries.every((e) => e.outcome === "error")).toBe(true);
  });

  it("SC-05: fails closed with capability_unsupported when capabilities omit preview", async () => {
    const fetchSpy = vi.fn();
    const audit = makeAuditCollector();
    const res = await executeDataModelingPreview(
      { product_id: "p_orders_daily" },
      makeIdentity(),
      {
        ...enabledConfig(),
        fetchImpl: fetchSpy as unknown as typeof fetch,
        deps: {
          checkToolChannel: allowChannel,
          capabilities: makeCapabilities([{ id: "status", status: "supported" }]),
          writeAuditLog: audit.writeAuditLog
        }
      }
    );
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errorCode).toBe("capability_unsupported");
      expect(res.category).toBe("unsupported");
      expect(res.message).not.toMatch(/\bmoz\b|project\s+lucy/i);
    }
    expect(audit.entries[0]).toMatchObject({
      outcome: "error",
      errorDetail: "capability_unsupported"
    });
  });

  it("SC-05: also rejects preview declared as non-supported", async () => {
    const res = await executeDataModelingPreview(
      { product_id: "p_orders_daily" },
      makeIdentity(),
      {
        ...enabledConfig(),
        deps: {
          checkToolChannel: allowChannel,
          capabilities: makeCapabilities([{ id: "preview", status: "degraded" }]),
          writeAuditLog: async () => {}
        }
      }
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errorCode).toBe("capability_unsupported");
  });

  it("SC-09/SC-10: engine timeout degrades honestly and audit records actor + outcome", async () => {
    const audit = makeAuditCollector();
    const slowFetch = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const err = new Error("aborted");
            err.name = "AbortError";
            reject(err);
          });
        })
    );
    const res = await executeDataModelingPreview(
      { product_id: "p_orders_daily" },
      makeIdentity("u_ops"),
      {
        ...enabledConfig("http://modeling.internal:8090", 30),
        fetchImpl: slowFetch as unknown as typeof fetch,
        deps: {
          checkToolChannel: allowChannel,
          capabilities: makeCapabilities([{ id: "preview", status: "supported" }]),
          writeAuditLog: audit.writeAuditLog
        }
      }
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errorCode).toBe("engine_unavailable");
    expect(audit.entries[0]).toMatchObject({
      userId: "u_ops",
      tool: DATA_MODELING_PREVIEW_TOOL,
      outcome: "error",
      errorDetail: "engine_unavailable",
      argsSummary: { product_id: "p_orders_daily" }
    });
  });

  it("SC-08: neither tool consumes the online query budget window", () => {
    const statusEntry = resolveToolOrAlias(DATA_MODELING_STATUS_TOOL)?.entry;
    const previewEntry = resolveToolOrAlias(DATA_MODELING_PREVIEW_TOOL)?.entry;
    expect(statusEntry?.budgetTier).toBe("none");
    expect(previewEntry?.budgetTier).toBe("none");
    expect(classifyBudgetTier(DATA_MODELING_STATUS_TOOL)).toBe("none");
    expect(classifyBudgetTier(DATA_MODELING_PREVIEW_TOOL)).toBe("none");
    expect(isQuestionDataTool(DATA_MODELING_STATUS_TOOL)).toBe(false);
    expect(isQuestionDataTool(DATA_MODELING_PREVIEW_TOOL)).toBe(false);
  });

  it("SC-10: audit writer can be bypassed when the proxy writes the consolidated row", async () => {
    const audit = makeAuditCollector();
    const res = await executeDataModelingStatus(
      { product_id: "p_orders_daily" },
      makeIdentity(),
      {
        ...enabledConfig(),
        skipAudit: true,
        fetchImpl: (async () =>
          jsonResponse({
            product_id: "p_orders_daily",
            status: "draft",
            freshness_state: "unknown",
            sync_state: "not_pushed"
          })) as unknown as typeof fetch,
        deps: {
          checkToolChannel: allowChannel,
          writeAuditLog: audit.writeAuditLog
        }
      }
    );
    expect(res.ok).toBe(true);
    expect(audit.entries).toHaveLength(0);
  });

  it("SC-12: orchestration exposes zero approval-bypass or activation endpoints", async () => {
    const source = await readFile(path.join(__dirname, "../orchestration.ts"), "utf-8");
    expect(source).not.toMatch(/\bairflow\b|trigger_dag|activate_product|auto_publish/i);
    const fetchSpy = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      jsonResponse(makePreviewPayload())
    );
    await executeDataModelingPreview(
      { product_id: "p_orders_daily" },
      makeIdentity(),
      {
        ...enabledConfig(),
        fetchImpl: fetchSpy as unknown as typeof fetch,
        deps: {
          checkToolChannel: allowChannel,
          capabilities: makeCapabilities([{ id: "preview", status: "supported" }]),
          writeAuditLog: async () => {}
        }
      }
    );
    for (const call of fetchSpy.mock.calls) {
      expect((call[1] as RequestInit | undefined)?.method).toBe("GET");
    }
  });
});
