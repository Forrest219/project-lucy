import { readFile } from "node:fs/promises";
import path from "node:path";
import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyAnswerVerifiabilityToLucyQuery,
  buildAnswerVerifiability,
  CUTOFF_NOTE_NOT_CHECKED
} from "../../../proxy/answer-verifiability.js";
import { buildBasicInstructions } from "../../../proxy/mcp-proxy.js";
import { questionBudget } from "../../../proxy/question-experience.js";
import { PUBLISH_SCHEMA_VERSION } from "../config.js";
import {
  configureDataModelingCircuitBreaker,
  extractFlywheelInputsFromBatch,
  getDataModelingCacheDiagnostics,
  lookupCachedFreshnessForSources,
  reconcileDataModelingToggle,
  refreshAllModeledProducts,
  refreshProductFreshness,
  refreshProductStatus,
  registerModeledProductFromBatch,
  registerModeledView,
  setCachedFreshnessSnapshot,
  STALE_ERROR_SLA_WARNING,
  startDataModelingFreshnessRefresh,
  stopDataModelingFreshnessRefresh
} from "../freshness-cache.js";
import {
  appendDataModelingInstructionsIfEnabled,
  DATA_MODELING_INSTRUCTIONS_HEADING,
  getDataModelingInstructionLines
} from "../instructions-fragment.js";
import { InMemoryStagingStore, type StagedBatchRecord } from "../staging.js";
import { registerDataModelingStagingRoutes } from "../staging-routes.js";

function makeSampleBatch(overrides: Partial<StagedBatchRecord> = {}): StagedBatchRecord {
  const now = "2026-12-22T08:00:00.000Z";
  return {
    batchId: "stg_20261222_abcd1234",
    idempotencyKey: "idem-prod-gmv-daily-001",
    publishId: "pub_20261222_001",
    status: "staged",
    createdAt: now,
    updatedAt: now,
    submittedBy: "svc-data-modeling",
    submittedActorRole: "data_modeling_publisher",
    bundle: {
      schema_version: PUBLISH_SCHEMA_VERSION,
      publish_id: "pub_20261222_001",
      idempotency_key: "idem-prod-gmv-daily-001",
      exported_at: now,
      product: {
        id: "dp_gmv_daily",
        name: "日粒度 GMV 汇总宽表",
        owner: "analytics-eng",
        handoff_id: "hoff_20261222_001",
        git_sha: "abc1234def5678",
        schedule_cron: "0 2 * * *"
      },
      target_storage: {
        engine: "starrocks",
        schema: "ads",
        views: [
          {
            name: "ads_gmv_daily",
            grain: ["biz_date", "region_id"],
            description: "Daily GMV summary view",
            overlay_file: "ads_gmv_daily.yaml",
            upstream_lineage: ["dwd.dwd_orders", "dim.dim_region"],
            row_policy_inheritance: {
              requires_row_policy: true,
              preserved_keys: ["region_id"],
              inherited_from_tables: ["dwd.dwd_orders"],
              waiver: null
            }
          }
        ]
      },
      evidence_summary: {
        check_result: "PASS",
        checked_at: now,
        row_policy_preservation: "PASS",
        zero_leak: "PASS"
      }
    },
    stagedOverlayPaths: {},
    stagedWikiPaths: {},
    overlayContents: {},
    wikiContents: {},
    ...overrides
  };
}

function makeLucyQueryWire(rows: Array<Record<string, unknown>>): string {
  const payload = { rows, rowCount: rows.length };
  return JSON.stringify({
    jsonrpc: "2.0",
    id: "req-1",
    result: {
      content: [{ type: "text", text: JSON.stringify(payload) }],
      structuredContent: payload,
      _meta: { lucy: { contract: "v1", tool: "data_query_run", provenance: "ktx" } }
    }
  });
}

describe("REQ-0250 (I3): Freshness Cache, Answer Verifiability, Instructions & Thin Status Slot", () => {
  const origEnabled = process.env.LUCY_MODULE_DATA_MODELING_ENABLED;
  const origEndpoint = process.env.LUCY_MODULE_DATA_MODELING_ENDPOINT;

  beforeEach(() => {
    delete process.env.LUCY_MODULE_DATA_MODELING_ENABLED;
    delete process.env.LUCY_MODULE_DATA_MODELING_ENDPOINT;
    stopDataModelingFreshnessRefresh();
    configureDataModelingCircuitBreaker({ failureThreshold: 3, cooldownMs: 30_000 });
  });

  afterEach(() => {
    stopDataModelingFreshnessRefresh();
    if (origEnabled === undefined) delete process.env.LUCY_MODULE_DATA_MODELING_ENABLED;
    else process.env.LUCY_MODULE_DATA_MODELING_ENABLED = origEnabled;
    if (origEndpoint === undefined) delete process.env.LUCY_MODULE_DATA_MODELING_ENDPOINT;
    else process.env.LUCY_MODULE_DATA_MODELING_ENDPOINT = origEndpoint;
    vi.restoreAllMocks();
  });

  it("SC-01: propagates data_as_of, freshness_state, and derived_from into answer_verifiability while preserving cutoff", () => {
    process.env.LUCY_MODULE_DATA_MODELING_ENABLED = "true";
    const batch = makeSampleBatch({ status: "approved_published" });
    registerModeledProductFromBatch(batch);
    setCachedFreshnessSnapshot({
      product_id: "dp_gmv_daily",
      data_as_of: "2026-12-22T02:15:00Z",
      freshness_state: "fresh",
      derived_from: {
        product_id: "dp_gmv_daily",
        upstream_tables: ["dwd.dwd_orders", "dim.dim_region"]
      },
      checked_at: "2026-12-22T02:16:00Z",
      views: [{ schema: "ads", name: "ads_gmv_daily", last_refreshed_at: "2026-12-22T02:15:00Z", row_count: 1024 }],
      fetched_at: "2026-12-22T02:16:05Z"
    });

    const sourceRefs = [
      {
        connectionId: "sr-prod",
        schema: "ads",
        sourceName: "ads_gmv_daily",
        physicalTable: "ads_gmv_daily",
        extractionMethod: "structured" as const,
        confidence: "high" as const
      }
    ];
    const lookup = lookupCachedFreshnessForSources(sourceRefs);
    expect(lookup).toEqual({
      data_as_of: "2026-12-22T02:15:00Z",
      freshness_state: "fresh",
      derived_from: {
        product_id: "dp_gmv_daily",
        upstream_tables: ["dwd.dwd_orders", "dim.dim_region"]
      }
    });

    const wire = makeLucyQueryWire([{ biz_date: "2026-12-21", gmv: 987654.32 }]);
    const applied = applyAnswerVerifiabilityToLucyQuery({
      originalEnvelopeWire: wire,
      enrichedEnvelope: JSON.parse(wire),
      requestId: "req-1",
      sourceRefs,
      argsBeforeRewrite: { measures: ["ads_gmv_daily.gmv"] },
      requestPinnedCaliber: { status: "none" },
      ...(lookup ?? {})
    });

    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    // Preserve cutoff semantics 100% untouched
    expect(applied.block.cutoff).toEqual({ status: "not_checked", note: CUTOFF_NOTE_NOT_CHECKED });
    expect(applied.block.data_as_of).toBe("2026-12-22T02:15:00Z");
    expect(applied.block.freshness_state).toBe("fresh");
    expect(applied.block.derived_from).toEqual({
      product_id: "dp_gmv_daily",
      upstream_tables: ["dwd.dwd_orders", "dim.dim_region"]
    });
    expect(applied.block.freshness_warning).toBeUndefined();

    // Verify all 3 carriers carry the exact same block
    const parsed = JSON.parse(applied.finalWire) as {
      result: {
        content: Array<{ text: string }>;
        structuredContent: Record<string, unknown>;
        _meta: { lucy: { answer_verifiability: Record<string, unknown> } };
      };
    };
    const textBlock = JSON.parse(parsed.result.content[0].text).answer_verifiability;
    const scBlock = parsed.result.structuredContent.answer_verifiability;
    const metaBlock = parsed.result._meta.lucy.answer_verifiability;
    expect(textBlock).toEqual(metaBlock);
    expect(scBlock).toEqual(metaBlock);
  });

  it("SC-02: degrades honestly to unknown (data_as_of: null) on SPI timeout/unreachable and lookup is strictly synchronous", async () => {
    process.env.LUCY_MODULE_DATA_MODELING_ENABLED = "true";
    registerModeledView({
      product_id: "dp_timeout_test",
      schema: "ads",
      view_name: "ads_timeout_view",
      upstream_tables: ["dwd.orders"]
    });

    const slowFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const err = new Error("The operation was aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    });

    const refreshed = await refreshProductFreshness("dp_timeout_test", {
      config: { modules: { data_modeling: { enabled: true, endpoint: "http://127.0.0.1:19999", timeoutMs: 40 } } },
      fetchImpl: slowFetch as unknown as typeof fetch
    });

    expect(refreshed.ok).toBe(false);
    expect(refreshed.degraded).toBe(true);
    expect(refreshed.reason).toBe("timeout");
    expect(refreshed.snapshot.freshness_state).toBe("unknown");
    expect(refreshed.snapshot.data_as_of).toBeNull();

    // Synchronous lookup must NOT trigger fetch and must complete instantaneously
    const callCountBefore = slowFetch.mock.calls.length;
    const started = performance.now();
    const lookup = lookupCachedFreshnessForSources([
      { schema: "ads", table: "ads_timeout_view", sourceName: "ads_timeout_view" }
    ]);
    const elapsedMs = performance.now() - started;

    expect(slowFetch.mock.calls.length).toBe(callCountBefore);
    expect(elapsedMs).toBeLessThan(20);
    expect(lookup).toEqual({
      data_as_of: null,
      freshness_state: "unknown",
      derived_from: {
        product_id: "dp_timeout_test",
        upstream_tables: ["dwd.orders"]
      }
    });
  });

  it("SC-03: stale_error populates explicit SLA-breach freshness_warning in answer_verifiability", () => {
    process.env.LUCY_MODULE_DATA_MODELING_ENABLED = "true";
    registerModeledView({
      product_id: "dp_stale_err",
      schema: "ads",
      view_name: "ads_stale_view",
      upstream_tables: ["dwd.dwd_sales"]
    });
    setCachedFreshnessSnapshot({
      product_id: "dp_stale_err",
      data_as_of: "2026-12-19T00:00:00Z",
      freshness_state: "stale_error",
      derived_from: { product_id: "dp_stale_err", upstream_tables: ["dwd.dwd_sales"] },
      checked_at: "2026-12-22T08:00:00Z",
      views: [],
      fetched_at: "2026-12-22T08:00:00Z"
    });

    const lookup = lookupCachedFreshnessForSources([
      { schema: "ads", table: "ads_stale_view" }
    ]);
    expect(lookup?.freshness_state).toBe("stale_error");
    expect(lookup?.freshness_warning).toBe(STALE_ERROR_SLA_WARNING);

    const built = buildAnswerVerifiability({
      sources: [
        {
          connectionId: "sr-prod",
          schema: "ads",
          sourceName: "ads_stale_view",
          table: "ads_stale_view",
          display: "sr-prod.ads.ads_stale_view"
        }
      ],
      argsBeforeRewrite: {},
      systemConstraints: [],
      requestPinnedCaliber: { status: "none" },
      ...(lookup ?? {})
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.block.freshness_state).toBe("stale_error");
    expect(built.block.freshness_warning).toContain("SLA");
    expect(built.block.cutoff).toEqual({ status: "not_checked", note: CUTOFF_NOTE_NOT_CHECKED });
  });

  it("SC-04: disabled mode (default) has zero timers, zero instructions diff, zero lookup overhead, and 404 on status API", async () => {
    expect(getDataModelingInstructionLines()).toEqual([]);
    const baselineInstructions = buildBasicInstructions();
    expect(baselineInstructions).not.toContain(DATA_MODELING_INSTRUCTIONS_HEADING);
    expect(baselineInstructions).not.toContain("data_handoff_prepare");

    const startRes = startDataModelingFreshnessRefresh({ intervalMs: 100 });
    expect(startRes).toEqual({ started: false, reason: "disabled" });
    expect(getDataModelingCacheDiagnostics().activeTimerCount).toBe(0);

    registerModeledView({
      product_id: "dp_disabled",
      schema: "ads",
      view_name: "ads_disabled_view",
      upstream_tables: ["dwd.orders"]
    });
    expect(lookupCachedFreshnessForSources([{ schema: "ads", table: "ads_disabled_view" }])).toBeUndefined();

    const app = Fastify();
    registerDataModelingStagingRoutes(app, { store: new InMemoryStagingStore() });
    const res = await app.inject({ method: "GET", url: "/api/admin/data-modeling/status" });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("DATA_MODELING_MODULE_DISABLED");
    await app.close();
  });

  it("SC-05: enabled mode injects pure static zero-I/O routing instructions directing scheduled derived-table requests to data_handoff_prepare", () => {
    const disabledText = buildBasicInstructions();
    process.env.LUCY_MODULE_DATA_MODELING_ENABLED = "true";
    const enabledText = buildBasicInstructions();

    expect(enabledText).not.toBe(disabledText);
    expect(enabledText).toContain(DATA_MODELING_INSTRUCTIONS_HEADING);
    expect(enabledText).toContain("data_catalog_list");
    expect(enabledText).toContain("data_query_run");
    expect(enabledText).toContain("data_handoff_prepare");
    expect(enabledText).toContain("asynchronous engineering workflow");

    const fallbackMd = "# Fallback Instructions\n- Rule 1";
    const appended = appendDataModelingInstructionsIfEnabled(fallbackMd);
    expect(appended).toContain(DATA_MODELING_INSTRUCTIONS_HEADING);
    expect(appended).toContain("data_handoff_prepare");
  });

  it("SC-06: async modeling status queries do NOT consume data_query_run 60-call / 300s inquiry budget", async () => {
    process.env.LUCY_MODULE_DATA_MODELING_ENABLED = "true";
    const scopeKey = "test-user-sc06:session-sc06";
    const beforeSnap = questionBudget.snapshot(scopeKey);

    const store = new InMemoryStagingStore();
    await store.saveNewBatch(makeSampleBatch());
    const app = Fastify();
    registerDataModelingStagingRoutes(app, {
      config: { modules: { data_modeling: { enabled: true, endpoint: "http://127.0.0.1:18080" } } },
      store,
      fetchImpl: (async (url: string | URL | Request) => {
        const href = String(url);
        if (href.endsWith("/freshness")) {
          return new Response(
            JSON.stringify({
              product_id: "dp_gmv_daily",
              checked_at: "2026-12-22T08:00:00Z",
              status: "PASS",
              freshness_state: "fresh",
              data_as_of: "2026-12-22T02:00:00Z",
              views: []
            }),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({
            product_id: "dp_gmv_daily",
            status: "in_review",
            handoff_id: "hoff_20261222_001",
            freshness_state: "fresh",
            sync_state: "staged"
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }) as typeof fetch
    });

    for (let i = 0; i < 5; i += 1) {
      const res = await app.inject({ method: "GET", url: "/api/admin/data-modeling/status" });
      expect(res.statusCode).toBe(200);
    }
    await app.close();

    const afterSnap = questionBudget.snapshot(scopeKey);
    expect(afterSnap).toEqual(beforeSnap);
    expect(afterSnap?.calls ?? 0).toBe(beforeSnap?.calls ?? 0);
    expect(afterSnap?.busyMs ?? 0).toBe(beforeSnap?.busyMs ?? 0);
  });

  it("SC-07 & SC-08: thin status API returns empty (0) and staged items with batch_id for one-click jump, and UI slot covers all four states", async () => {
    const store = new InMemoryStagingStore();
    const app = Fastify();
    registerDataModelingStagingRoutes(app, {
      config: { modules: { data_modeling: { enabled: true } } },
      store
    });

    // Empty state (0 items)
    const emptyRes = await app.inject({ method: "GET", url: "/api/admin/data-modeling/status" });
    expect(emptyRes.statusCode).toBe(200);
    expect(emptyRes.json().data).toMatchObject({
      enabled: true,
      engineUnavailable: false,
      totalCount: 0,
      items: []
    });

    // Staged item with batch_id for one-click jump (SC-08)
    const batch = makeSampleBatch({ status: "staged" });
    await store.saveNewBatch(batch);

    const stagedRes = await app.inject({ method: "GET", url: "/api/admin/data-modeling/status" });
    expect(stagedRes.statusCode).toBe(200);
    const body = stagedRes.json().data;
    expect(body.totalCount).toBe(1);
    expect(body.items[0]).toMatchObject({
      product_id: "dp_gmv_daily",
      handoff_id: "hoff_20261222_001",
      sync_state: "staged",
      batch_id: batch.batchId
    });
    await app.close();

    // Verify DataModelingStatusSlot covers Loading, Empty, Error/EngineUnavailable, Permission Denied & jump button
    const slotPath = path.resolve(__dirname, "../../../../src/components/DataModelingStatusSlot.tsx");
    const slotSource = await readFile(slotPath, "utf-8");
    expect(slotSource).toContain("modeling-status-loading-state");
    expect(slotSource).toContain("modeling-status-empty-state");
    expect(slotSource).toContain("modeling-status-error-state");
    expect(slotSource).toContain("modeling-status-permission-denied-state");
    expect(slotSource).toContain("modeling-status-engine-unavailable");
    expect(slotSource).toContain("modeling-status-jump-");
    expect(slotSource).toContain('translate="no"');
  });

  it.each([true, false])("SC-08 binds the latest local batch despite stale status or rejected entries (SPI=%s)", async online => {
    const store = new InMemoryStagingStore();
    const older = makeSampleBatch({ status: "approved_published", batchId: "old" });
    const latest = makeSampleBatch({ batchId: "next", createdAt: "2026-12-24T12:00:00Z" });
    const rejected = makeSampleBatch({ batchId: "rejected", status: "rejected", createdAt: "2026-12-25T12:00:00Z" });
    const other = makeSampleBatch({ batchId: "other", status: "rejected" });
    other.bundle.product.id = "rejected_only";
    const app = Fastify();
    const config = { modules: { data_modeling: { enabled: true, endpoint: online ? "http://engine" : undefined } } };
    const fetchImpl = async () => Response.json({
      product_id: "dp_gmv_daily", status: "in_review", sync_state: "not_pushed", freshness_state: "fresh", views: []
    });
    registerDataModelingStagingRoutes(app, { store, config, fetchImpl });
    try {
      await store.saveNewBatch(older);
      await refreshAllModeledProducts({ store, config, fetchImpl });
      await store.saveNewBatch(latest);
      await store.saveNewBatch(rejected);
      await store.saveNewBatch(other);
      const status = async () => (await app.inject({ method: "GET", url: "/api/admin/data-modeling/status" })).json().data.items;
      expect(await status()).toMatchObject([{ product_id: "dp_gmv_daily", batch_id: "next", sync_state: "staged" }]);
      await store.updateBatch({ ...latest, status: "approved_published" });
      expect(await status()).toMatchObject([{ product_id: "dp_gmv_daily", batch_id: "next", sync_state: "published" }]);
    } finally {
      await app.close();
    }
  });

  it("SC-09: a missing product does not trip the engine circuit for the next product", async () => {
    configureDataModelingCircuitBreaker({ failureThreshold: 1, cooldownMs: 30_000 });
    const store = new InMemoryStagingStore();
    const missing = makeSampleBatch({ batchId: "missing" });
    missing.bundle.product.id = "a_missing";
    await store.saveNewBatch(missing);
    await store.saveNewBatch(makeSampleBatch());
    const app = Fastify();
    registerDataModelingStagingRoutes(app, {
      store, config: { modules: { data_modeling: { enabled: true, endpoint: "http://engine" } } },
      fetchImpl: async url => String(url).includes("/a_missing/")
        ? Response.json({ error: "product_not_found" }, { status: 404 })
        : Response.json({ product_id: "dp_gmv_daily", status: "in_review", freshness_state: "fresh", views: [] })
    });
    try {
      const result = (await app.inject({ method: "GET", url: "/api/admin/data-modeling/status" })).json().data;
      expect(result.items).toContainEqual(expect.objectContaining({ product_id: "dp_gmv_daily", status: "in_review" }));
      expect(result.engineMessage).toBe("部分加工状态暂不可用");
    } finally {
      await app.close();
    }
  });

  it("SC-09: upstream engine outage degrades gracefully (engineUnavailable: true, circuit breaker isolates) with zero impact on online queries", async () => {
    configureDataModelingCircuitBreaker({ failureThreshold: 2, cooldownMs: 60_000 });
    const store = new InMemoryStagingStore();
    await store.saveNewBatch(makeSampleBatch());

    const failingFetch = vi.fn(async () => {
      throw new Error("connect ECONNREFUSED 127.0.0.1:18080");
    });

    const app = Fastify();
    registerDataModelingStagingRoutes(app, {
      config: { modules: { data_modeling: { enabled: true, endpoint: "http://127.0.0.1:18080" } } },
      store,
      fetchImpl: failingFetch as unknown as typeof fetch
    });

    const res1 = await app.inject({ method: "GET", url: "/api/admin/data-modeling/status" });
    expect(res1.statusCode).toBe(200);
    expect(res1.json().data.engineUnavailable).toBe(true);
    expect(res1.json().data.items[0].freshness_state).toBe("unknown");
    expect(res1.json().data.items[0].data_as_of).toBeNull();

    // Circuit breaker should now be open -> subsequent refresh skips network immediately
    expect(getDataModelingCacheDiagnostics().circuitOpen).toBe(true);
    const callsBefore = failingFetch.mock.calls.length;
    const statusRes = await refreshProductStatus("dp_gmv_daily", {
      config: { modules: { data_modeling: { enabled: true, endpoint: "http://127.0.0.1:18080" } } },
      fetchImpl: failingFetch as unknown as typeof fetch
    });
    expect(statusRes.degraded).toBe(true);
    expect(statusRes.reason).toBe("circuit_open");
    expect(failingFetch.mock.calls.length).toBe(callsBefore);

    await app.close();
  });

  it("SC-10: DataModelingStatusSlot contains zero write/Airflow-trigger bypass buttons", async () => {
    const slotPath = path.resolve(__dirname, "../../../../src/components/DataModelingStatusSlot.tsx");
    const slotSource = await readFile(slotPath, "utf-8");
    expect(slotSource).not.toMatch(/apiPost|apiPut|apiDelete|airflow|trigger_dag|execute_sql/i);
  });

  it("SC-11: zero hardcoded internal codenames (moz / Project Lucy) in customer-visible instructions, UI slot, and freshness warnings", async () => {
    const slotPath = path.resolve(__dirname, "../../../../src/components/DataModelingStatusSlot.tsx");
    const slotSource = await readFile(slotPath, "utf-8");

    process.env.LUCY_MODULE_DATA_MODELING_ENABLED = "true";
    const instructionsFragment = getDataModelingInstructionLines().join("\n");

    for (const surface of [slotSource, instructionsFragment, STALE_ERROR_SLA_WARNING]) {
      expect(surface).not.toMatch(/\bmoz\b/i);
      expect(surface).not.toMatch(/project\s+lucy/i);
    }
  });

  it("SC-12: false <-> true <-> false toggle lifecycle leaves zero leaked timers and cleanly resets state and instructions", async () => {
    // Start disabled
    const t0 = reconcileDataModelingToggle({
      config: { modules: { data_modeling: { enabled: false } } }
    });
    expect(t0).toEqual({ enabled: false, activeTimerCount: 0 });
    const instrDisabled1 = buildBasicInstructions();

    // Toggle to true
    process.env.LUCY_MODULE_DATA_MODELING_ENABLED = "true";
    const t1 = reconcileDataModelingToggle({
      config: { modules: { data_modeling: { enabled: true } } },
      intervalMs: 60_000
    });
    expect(t1).toEqual({ enabled: true, activeTimerCount: 1 });
    expect(getDataModelingCacheDiagnostics().activeTimerCount).toBe(1);
    const instrEnabled = buildBasicInstructions();
    expect(instrEnabled).toContain(DATA_MODELING_INSTRUCTIONS_HEADING);

    // Populate cache while enabled
    const store = new InMemoryStagingStore();
    await store.saveNewBatch(makeSampleBatch());
    await refreshAllModeledProducts({
      config: { modules: { data_modeling: { enabled: true } } },
      store
    });
    expect(getDataModelingCacheDiagnostics().registeredViewCount).toBeGreaterThan(0);

    // Toggle back to false -> timer immediately cleared, runtime cache wiped, instructions restored
    delete process.env.LUCY_MODULE_DATA_MODELING_ENABLED;
    const t2 = reconcileDataModelingToggle({
      config: { modules: { data_modeling: { enabled: false } } }
    });
    expect(t2).toEqual({ enabled: false, activeTimerCount: 0 });
    const diag = getDataModelingCacheDiagnostics();
    expect(diag.activeTimerCount).toBe(0);
    expect(diag.cachedFreshnessCount).toBe(0);
    expect(diag.cachedStatusCount).toBe(0);
    expect(diag.registeredViewCount).toBe(0);

    const instrDisabled2 = buildBasicInstructions();
    expect(instrDisabled2).toBe(instrDisabled1);
    expect(instrDisabled2).not.toContain(DATA_MODELING_INSTRUCTIONS_HEADING);
  });

  it("Spec §5: extractFlywheelInputsFromBatch produces read-only candidates for REQ-030-025 and REQ-0116 without auto-mutating baselines", () => {
    const batch = makeSampleBatch({ status: "approved_published" });
    const flywheel = extractFlywheelInputsFromBatch(batch);

    expect(flywheel.product_id).toBe("dp_gmv_daily");
    expect(flywheel.handoff_id).toBe("hoff_20261222_001");
    expect(flywheel.requires_human_confirmation).toBe(true);
    expect(flywheel.auto_mutate_eval_baseline).toBe(false);
    expect(flywheel.join_graph_candidates).toEqual([
      { from_table: "dwd.dwd_orders", to_view: "ads.ads_gmv_daily", schema: "ads", product_id: "dp_gmv_daily" },
      { from_table: "dim.dim_region", to_view: "ads.ads_gmv_daily", schema: "ads", product_id: "dp_gmv_daily" }
    ]);
    expect(flywheel.eval_regression_candidates).toHaveLength(1);
    expect(flywheel.eval_regression_candidates[0]).toMatchObject({
      view_name: "ads_gmv_daily",
      check_result: "PASS",
      row_policy_preservation: "PASS"
    });
  });

  it("wires reconcileDataModelingToggle and stopDataModelingFreshnessRefresh in server/index.ts and hydrates immediately on startup", async () => {
    const indexSrc = await readFile(
      path.resolve(process.cwd(), "server/index.ts"),
      "utf8"
    );
    expect(indexSrc).toContain("reconcileDataModelingToggle");
    expect(indexSrc).toContain("stopDataModelingFreshnessRefresh");

    // Disabled by default => zero timers
    const disabledState = reconcileDataModelingToggle({
      config: { modules: { data_modeling: { enabled: false } } }
    });
    expect(disabledState).toEqual({ enabled: false, activeTimerCount: 0 });

    // Enabled => starts timer AND immediately hydrates approved batches from store without waiting for interval
    const store = new InMemoryStagingStore();
    const approvedBatch: StagedBatchRecord = {
      batchId: "stg_startup_hydrate",
      publishId: "pub_startup_01",
      idempotencyKey: "modeling:dp_startup:git_1:prod",
      status: "approved_published",
      createdAt: "2026-12-22T08:00:00+08:00",
      updatedAt: "2026-12-22T08:05:00+08:00",
      submittedBy: "svc_publisher",
      submittedActorRole: "data_modeling_publisher",
      bundle: {
        schema_version: "moz-to-lucy.publish.v1",
        publish_id: "pub_startup_01",
        idempotency_key: "modeling:dp_startup:git_1:prod",
        exported_at: "2026-12-22T08:00:00+08:00",
        product: {
          id: "dp_startup",
          name: "Startup Hydrated Metric",
          owner: "owner_a",
          handoff_id: "hoff_startup_01",
          git_sha: "abc1234",
          schedule_cron: "0 6 * * *",
          freshness_sla: { warn_after_minutes: 60, error_after_minutes: 120 }
        },
        target_storage: {
          engine: "postgres",
          schema: "ads",
          views: [
            {
              name: "ads_startup_view",
              grain: ["dt"],
              description: "Startup view",
              overlay_file: "overlays/ads_startup_view.yaml",
              upstream_lineage: ["dwd.dwd_base"],
              row_policy_inheritance: {
                requires_row_policy: false,
                preserved_keys: [],
                inherited_from_tables: [],
                waiver: null
              }
            }
          ]
        },
        wiki_files: [],
        evidence_summary: {
          check_result: "PASS",
          checked_at: "2026-12-22T08:00:00+08:00",
          models_passed: 1,
          tests_passed: 1,
          row_policy_preservation: "SKIPPED",
          zero_leak: "PASS"
        }
      },
      stagedOverlayPaths: {},
      stagedWikiPaths: {},
      overlayContents: {},
      wikiContents: {}
    };
    await store.saveNewBatch(approvedBatch);

    const enabledState = reconcileDataModelingToggle({
      config: { modules: { data_modeling: { enabled: true } } },
      store,
      intervalMs: 60_000
    });
    expect(enabledState).toEqual({ enabled: true, activeTimerCount: 1 });
    // Give microtask queue a tick for immediate non-blocking hydration
    await new Promise((r) => setTimeout(r, 20));
    expect(getDataModelingCacheDiagnostics().registeredViewCount).toBeGreaterThanOrEqual(1);

    stopDataModelingFreshnessRefresh();
    expect(getDataModelingCacheDiagnostics().activeTimerCount).toBe(0);
  });
});
