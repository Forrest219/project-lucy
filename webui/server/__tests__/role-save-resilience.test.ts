import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StuckWatchdog, type SelfHealEvent, type StuckWatchdogConfig } from "../runtime/stuck-watchdog";
import {
  configureCausalDiagnosticsForTests,
  flushCausalDiagnosticsForTests,
  PROCESS_RUN_ID,
  readCausalDiagnostics,
  recordCausalDiagnostic,
  sanitizeCausalEvidence
} from "../runtime/causal-diagnostics";
import { isCausalDiagnosticsAdmin } from "../admin/causal-diagnostics-routes";
import { noteLocalProbeCongestion } from "../admin/mcp-runtime";
import { isToolOnlyRoleChange } from "../admin/roles";
import {
  displayCacheVerified,
  FULL_DIGEST_FRESH_MS,
  FULL_DIGEST_GRACE_MS,
  getDisplaySnapshot,
  markDisplayWatcherLostForTests,
  METADATA_FRESH_MS,
  METADATA_GRACE_MS,
  reconcileFullDigest,
  resetDisplaySnapshotsForTests,
  SOURCES_SCOPES,
  startDisplayReconciler,
  stopDisplayReconciler,
  WATCHER_DEGRADED_FRESH_MS,
  WATCHER_DEGRADED_RECONCILE_INTERVAL_MS
} from "../display-snapshot";
import { resetDisplayGenerationsForTests } from "../display-generation";

const BASE_WATCHDOG_CONFIG: StuckWatchdogConfig = {
  enabled: true,
  intervalMs: 10_000,
  windowMs: 60_000,
  inPlaceMs: 120_000,
  inPlaceRetryMs: 30_000,
  probeTimeoutMs: 5_000,
  maxRestarts: 2,
  breakerWindowMs: 1_800_000
};

describe("REQ-0141 F-R3-1 / SC-03: local congestion observability without reload", () => {
  it("records probe_congestion causal entries without affecting stuck-watchdog escalation", async () => {
    const ringDir = await mkdtemp(path.join(os.tmpdir(), "lucy-rsr-probe-cong-"));
    configureCausalDiagnosticsForTests({
      filePath: path.join(ringDir, "causal-diagnostics.jsonl"),
      limits: null
    });
    let now = 500_000;
    const recovers: Array<{ display: boolean; mcp: boolean }> = [];
    const dog = new StuckWatchdog(BASE_WATCHDOG_CONFIG, {
      now: () => now,
      probeDisplay: async () => ({ ok: true, ms: 1 }),
      probeMcp: async () => ({ ok: false, ms: 5_100, detail: "local_congestion_probe_timeout", kind: "local_congestion" }),
      isExempt: () => false,
      inPlaceRecover: async (targets) => { recovers.push(targets); },
      requestRestart: () => undefined,
      record: () => undefined,
      recentRestartCount: () => 0
    });
    noteLocalProbeCongestion({
      status: "unavailable",
      checkedAt: new Date(now).toISOString(),
      error: "KTX MCP probe timed out after 5000ms",
      timing: {
        startedAtMs: now,
        scheduleLagMs: 2_800,
        phase: "initialize",
        elapsedMs: 5_006,
        localCongestion: true
      }
    });
    for (let i = 0; i < 8; i += 1) {
      await dog.tick();
      now += 12_000;
    }
    expect(dog.getPhase()).toBe("normal");
    expect(recovers).toEqual([]);
    await flushCausalDiagnosticsForTests();
    const congested = await readCausalDiagnostics({ kind: "probe_congestion" });
    expect(congested.entries).toHaveLength(1);
    configureCausalDiagnosticsForTests({ filePath: null, limits: null });
    await rm(ringDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
});

describe("REQ-0141 RSR-03 / RSR-04: StuckWatchdog local congestion vs real upstream fault", () => {
  it("does NOT trigger STUCK, KTX reload, or readyz eviction on local_congestion or uncertain probes", async () => {
    let now = 1_000_000;
    const events: SelfHealEvent[] = [];
    const recovers: Array<{ display: boolean; mcp: boolean }> = [];
    let restarts = 0;

    const dog = new StuckWatchdog(BASE_WATCHDOG_CONFIG, {
      now: () => now,
      probeDisplay: async () => ({ ok: true, ms: 2 }),
      probeMcp: async () => ({ ok: false, ms: 15, detail: "local_congestion_probe_timeout", kind: "local_congestion" }),
      isExempt: () => false,
      inPlaceRecover: async (targets) => { recovers.push(targets); },
      requestRestart: () => { restarts += 1; },
      record: (e) => { events.push(e); },
      recentRestartCount: () => 0
    });

    for (let i = 0; i < 20; i += 1) {
      await dog.tick();
      now += 15_000;
    }

    expect(dog.getPhase()).toBe("normal");
    expect(recovers).toEqual([]);
    expect(restarts).toBe(0);
    expect(events.some((e) => e.type === "stuck_detected" || e.type === "restart_requested")).toBe(false);
  });

  it("still triggers KTX in-place recovery and restart on real upstream failure", async () => {
    let now = 2_000_000;
    const recovers: Array<{ display: boolean; mcp: boolean }> = [];
    let restarts = 0;

    const dog = new StuckWatchdog(BASE_WATCHDOG_CONFIG, {
      now: () => now,
      probeDisplay: async () => ({ ok: true, ms: 1 }),
      probeMcp: async () => ({ ok: false, ms: 5, detail: "upstream_unavailable", kind: "upstream" }),
      isExempt: () => false,
      inPlaceRecover: async (targets) => { recovers.push(targets); },
      requestRestart: () => { restarts += 1; },
      record: () => undefined,
      recentRestartCount: () => 0
    });

    // Advance past windowMs (60s) -> enters STUCK and invokes inPlaceRecover({ display: false, mcp: true })
    await dog.tick();
    now += 65_000;
    await dog.tick();
    expect(dog.getPhase()).toBe("stuck");
    expect(recovers).toEqual([{ display: false, mcp: true }]);

    // Advance past inPlaceMs (120s) -> requests restart
    now += 125_000;
    await dog.tick();
    expect(restarts).toBe(1);
  });
});

describe("REQ-0141 RSR-02: isToolOnlyRoleChange scope detection", () => {
  const baseRole = {
    description: "analyst",
    permission_model_version: 2 as const,
    allow: {
      connections: ["mysql-prod"],
      tableSelectors: [{ connection: "mysql-prod", schema: "sales", names: ["orders"], row_access: "all" as const }],
      tools: ["lucy_query", "lucy_catalog"]
    }
  };

  it("returns true when only tools or description change", () => {
    const edited = {
      ...baseRole,
      description: "analyst v2",
      allow: {
        ...baseRole.allow,
        tools: ["lucy_query", "lucy_catalog", "lucy_explain_query"]
      }
    };
    expect(isToolOnlyRoleChange(baseRole, edited)).toBe(true);
  });

  it("returns false when tableSelectors, connections, or source_scope change", () => {
    const tableChanged = {
      ...baseRole,
      allow: {
        ...baseRole.allow,
        tableSelectors: [{ connection: "mysql-prod", schema: "sales", names: ["orders", "items"], row_access: "all" as const }]
      }
    };
    expect(isToolOnlyRoleChange(baseRole, tableChanged)).toBe(false);

    const connChanged = {
      ...baseRole,
      allow: { ...baseRole.allow, connections: ["mysql-prod", "pg-bi"] }
    };
    expect(isToolOnlyRoleChange(baseRole, connChanged)).toBe(false);
  });
});

describe("REQ-0141 冻结参数（2026-12-01 委托人终裁）: acceptance assertions", () => {
  it("pins the frozen fresh-window, grace, and watcher-loss defaults", () => {
    // 630s 新鲜窗 = 600s 全量摘要对齐 + 30s 抖动；metadata 同窗。
    expect(FULL_DIGEST_FRESH_MS).toBe(630_000);
    expect(METADATA_FRESH_MS).toBe(630_000);
    // 宽限：metadata 630+120=750s；full digest 630+180=810s。
    expect(METADATA_GRACE_MS).toBe(750_000);
    expect(FULL_DIGEST_GRACE_MS).toBe(810_000);
    // watcher 失效：30s 重对账间隔、35s 新鲜上限。
    expect(WATCHER_DEGRADED_RECONCILE_INTERVAL_MS).toBe(30_000);
    expect(WATCHER_DEGRADED_FRESH_MS).toBe(35_000);
  });
});

describe("REQ-0141 RSR-03 §4 / RSR-04 §3: watcher loss & same-context slot preservation", () => {
  let tmpRoot = "";
  let prevRoot: string | undefined;
  let stopReconciler: (() => void) | null = null;

  beforeEach(async () => {
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-rsr-display-"));
    await writeFile(path.join(tmpRoot, "ktx.yaml"), "connections: {}\n", "utf8");
    prevRoot = process.env.LUCY_PROJECT_ROOT;
    process.env.LUCY_PROJECT_ROOT = tmpRoot;
    resetDisplayGenerationsForTests();
    resetDisplaySnapshotsForTests();
    stopReconciler = await startDisplayReconciler();
  });

  afterEach(async () => {
    stopReconciler?.();
    stopReconciler = null;
    stopDisplayReconciler();
    resetDisplaySnapshotsForTests();
    if (prevRoot === undefined) delete process.env.LUCY_PROJECT_ROOT;
    else process.env.LUCY_PROJECT_ROOT = prevRoot;
    if (tmpRoot) await rm(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  it("preserves committed slots on same-context self-heal when disk files did not change", async () => {
    let builds = 0;
    const first = await getDisplaySnapshot("sources", SOURCES_SCOPES, async () => {
      builds += 1;
      return JSON.stringify({ tables: ["orders"] });
    });
    expect(first.cache).toBe("miss");
    expect(builds).toBe(1);

    // Same-context self-heal restart
    stopReconciler = await startDisplayReconciler({ preserveSlotsOnSameContext: true });

    const second = await getDisplaySnapshot("sources", SOURCES_SCOPES, async () => {
      builds += 1;
      return JSON.stringify({ tables: ["orders-rebuilt"] });
    });
    expect(second.cache).toBe("hit");
    expect(builds).toBe(1);
    expect(second.payload).toBe(first.payload);
  });

  it("refuses fresh status after runtime watcher loss until full re-verification completes", async () => {
    expect(displayCacheVerified(SOURCES_SCOPES)).toBe(true);

    markDisplayWatcherLostForTests();
    expect(displayCacheVerified(SOURCES_SCOPES)).toBe(false);

    await reconcileFullDigest();
    expect(displayCacheVerified(SOURCES_SCOPES)).toBe(true);
  });
});

describe("REQ-0141 SC-06 / RSR-06: persistent causal diagnostic ring", () => {
  let tmpDir = "";

  beforeEach(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), "lucy-causal-ring-"));
    configureCausalDiagnosticsForTests({
      filePath: path.join(tmpDir, "causal-diagnostics.jsonl"),
      limits: null
    });
  });

  afterEach(async () => {
    await flushCausalDiagnosticsForTests();
    configureCausalDiagnosticsForTests({ filePath: null, limits: null });
    if (tmpDir) await rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  it("persists correlated records to disk and filters by operationId/kind across reads", async () => {
    recordCausalDiagnostic({
      kind: "role_save",
      faultDomain: "role_save",
      operationId: "op-123",
      requestId: "req-456",
      roleId: "analyst",
      outcome: "committed",
      timingsMs: {
        verifyMs: 12.4, compileMs: 8.2, commitMs: 45.6, totalMs: 66.2,
        lockedVerifyMs: 28.3, lockedRouteVerifyMs: 24.1, publishWaitMs: 9.1, lockedTotalMs: 73.9
      },
      evidence: { toolOnly: true, reusedCommittedCatalog: true }
    });
    recordCausalDiagnostic({
      kind: "watchdog_event",
      faultDomain: "local_congestion",
      origin: "stuck_watchdog",
      outcome: "probe_degraded",
      evidence: { mcpKind: "local_congestion" }
    });
    await flushCausalDiagnosticsForTests();

    const all = await readCausalDiagnostics();
    expect(all.totalMatched).toBe(2);
    expect(all.processRunId).toBe(PROCESS_RUN_ID);

    const byOp = await readCausalDiagnostics({ operationId: "op-123", kind: "role_save" });
    expect(byOp.entries).toHaveLength(1);
    expect(byOp.entries[0]?.timingsMs?.verifyMs).toBe(12.4);
    expect(byOp.entries[0]?.timingsMs).toMatchObject({
      lockedVerifyMs: 28.3, lockedRouteVerifyMs: 24.1, publishWaitMs: 9.1, lockedTotalMs: 73.9
    });
    expect(byOp.entries[0]?.evidence?.reusedCommittedCatalog).toBe(true);
  });

  it("filters by processRunId so a new process only reads its own entries (RSR-06 cross-process readback)", async () => {
    recordCausalDiagnostic({ kind: "display_degraded", faultDomain: "display", outcome: "pending", operationId: "op-rsr06" });
    await flushCausalDiagnosticsForTests();

    const own = await readCausalDiagnostics({ processRunId: PROCESS_RUN_ID });
    expect(own.totalMatched).toBe(1);
    expect(own.entries[0]?.operationId).toBe("op-rsr06");
    // A predecessor run id survives on disk but matches nothing in this process.
    const predecessor = await readCausalDiagnostics({ processRunId: "00000000-0000-4000-8000-000000000000" });
    expect(predecessor.totalMatched).toBe(0);
    expect(predecessor.entries).toEqual([]);
  });

  it("rotates by maxEntries, maxBytes, and 24h retention TTL", async () => {
    const baseMs = 1_700_000_000_000;
    configureCausalDiagnosticsForTests({
      limits: { retentionMs: 24 * 60 * 60 * 1000, maxEntries: 3, maxBytes: 4096 }
    });

    // Expired entry (> 24h old)
    recordCausalDiagnostic({ kind: "ktx_reload", outcome: "expired", tsMs: baseMs - 25 * 60 * 60 * 1000 });
    // 4 fresh entries -> only newest 3 survive
    for (let i = 1; i <= 4; i += 1) {
      recordCausalDiagnostic({ kind: "ktx_reload", reloadId: `rel-${i}`, outcome: "reloaded", tsMs: baseMs + i * 1000 });
    }
    await flushCausalDiagnosticsForTests();

    const result = await readCausalDiagnostics({ nowMs: baseMs + 5000 });
    expect(result.entries.map((e) => e.reloadId)).toEqual(["rel-4", "rel-3", "rel-2"]);
  });

  it("sanitizes forbidden keys, bearer tokens, and SQL fragments", () => {
    const clean = sanitizeCausalEvidence({
      token: "secret-abc",
      password: "pw",
      sql: "SELECT * FROM users",
      body: "{sensitive}",
      rows: 42,
      detail: "Authorization Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig",
      queryPreview: "SELECT id FROM orders WHERE 1=1",
      safeMetric: 123.456
    });
    expect(clean).toEqual({
      detail: "[redacted]",
      queryPreview: "[redacted]",
      safeMetric: 123.46
    });
  });

  it("does not throw or block business callers when storage write fails", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // Point to a file path whose parent is an existing regular file so mkdir/append fails
    const blockingFile = path.join(tmpDir, "not-a-dir");
    await writeFile(blockingFile, "x", "utf8");
    configureCausalDiagnosticsForTests({
      filePath: path.join(blockingFile, "causal-diagnostics.jsonl")
    });

    expect(() =>
      recordCausalDiagnostic({ kind: "display_degraded", outcome: "pending" })
    ).not.toThrow();
    await expect(flushCausalDiagnosticsForTests()).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it("writes probe_congestion only when the probe already classified local congestion", async () => {
    noteLocalProbeCongestion({
      status: "unavailable",
      checkedAt: new Date().toISOString(),
      timing: {
        startedAtMs: 1_000,
        scheduleLagMs: 2_500,
        phase: "initialize",
        elapsedMs: 4_506,
        localCongestion: true
      }
    });
    noteLocalProbeCongestion({
      status: "reachable",
      checkedAt: new Date().toISOString(),
      timing: {
        startedAtMs: 2_000,
        scheduleLagMs: 10,
        phase: "done",
        elapsedMs: 20,
        localCongestion: false
      }
    });
    await flushCausalDiagnosticsForTests();
    const saved = await readCausalDiagnostics({ kind: "probe_congestion" });
    expect(saved.entries).toHaveLength(1);
    expect(saved.entries[0]).toMatchObject({
      kind: "probe_congestion",
      faultDomain: "local_congestion",
      origin: "execution_probe",
      outcome: "aborted",
      timingsMs: { scheduleLagMs: 2500, elapsedMs: 4506 }
    });
    expect(saved.entries[0]?.evidence).toEqual({ phase: "initialize" });
  });

  it("restricts causal diagnostics read access to owners/operators only", () => {
    expect(isCausalDiagnosticsAdmin({ accountUid: "1", actorId: "a", role: "owner", authMode: "password" } as never)).toBe(true);
    expect(isCausalDiagnosticsAdmin({ accountUid: "2", actorId: "b", role: "operator", authMode: "password" } as never)).toBe(true);
    expect(isCausalDiagnosticsAdmin({ accountUid: "3", actorId: "c", role: null, authMode: "open" } as never)).toBe(false);
  });
});
