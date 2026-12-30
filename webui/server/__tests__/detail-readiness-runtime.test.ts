import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  getCachedDetailReadinessReport,
  parseReindexCounts,
  pickLatestIsoTimestamp,
  recordDetailReadinessRefreshFailure,
  recordReindexExecutionHealthRefresh,
  refreshDetailReadinessAfterExecutionReload,
  resetDetailReadinessRuntimeForTests,
  runDetailReadinessSelfCheck
} from "../detail-readiness-runtime.js";
import {
  listExecutionRuntimeObservations,
  readKtxYamlDigest,
  recordExecutionRuntimeObservation,
  resetExecutionRuntimeObservationsForTests
} from "../mcp-runtime-state.js";
import type { PublishAuthorityVerdict } from "../publish-authority.js";
import type { PublishPendingSnapshot } from "../publish-workbench-state.js";

function makeSnapshot(overrides: Partial<PublishPendingSnapshot> = {}): PublishPendingSnapshot {
  return {
    pendingDigest: "sha256:empty-pending",
    baselineState: "ready",
    baselineGeneration: 120,
    currentFiles: [],
    changes: [],
    unresolved: [],
    complete: true,
    ...overrides
  };
}

describe("REQ-0286 detail-readiness-runtime", () => {
  beforeEach(() => {
    resetDetailReadinessRuntimeForTests();
    resetExecutionRuntimeObservationsForTests();
  });

  it("SC-01: runs pure read-only self-check and caches report for /api/health", async () => {
    const report = await runDetailReadinessSelfCheck("/tmp/proj", {
      readAuthority: async () => ({
        state: "unavailable",
        reason: "execution_view_unconfirmed",
        observedGeneration: 120
      }),
      readPending: async () => makeSnapshot({ baselineGeneration: 120, changes: [] }),
      readConfiguredConnectionsCount: async () => 13,
      peekExecutionHealth: () => ({
        status: "reload_required",
        loadedConnections: 5,
        unknownConnections: 8,
        verificationCheckedAt: "2026-12-14T08:28:12Z",
        reloadFinishedAt: "2026-12-14T08:28:12Z"
      }),
      nowIso: () => "2026-12-19T00:15:00Z"
    });

    expect(report.detailReadiness).toBe("protected_blocked");
    expect(report.recommendedAction).toBe("reconfirm_generation_via_reindex");
    expect(report.detailImpact.blockedReasonCodes).toEqual(["execution_unconfirmed"]);
    expect(report.executionReloadSummary.configuredConnections).toBe(13);
    expect(report.executionReloadSummary.loadedConnections).toBe(5);
    expect(report.executionReloadSummary.unknownConnections).toBe(8);
    expect(report.selfCheckCheckedAt).toBe("2026-12-19T00:15:00.000Z");
    expect(getCachedDetailReadinessReport()).toEqual(report);
  });

  it("SC-03: refreshes verificationCheckedAt after zero-change reindex without forging reloadFinishedAt", async () => {
    await runDetailReadinessSelfCheck("/tmp/proj", {
      readAuthority: async () => ({ state: "proven", generation: 121 } as unknown as PublishAuthorityVerdict),
      readPending: async () => makeSnapshot({ baselineGeneration: 121 }),
      readConfiguredConnectionsCount: async () => 13,
      peekExecutionHealth: () => ({
        status: "reload_required",
        loadedConnections: 5,
        unknownConnections: 8,
        verificationCheckedAt: "2026-12-14T08:28:12Z",
        reloadFinishedAt: "2026-12-14T08:28:12Z"
      }),
      nowIso: () => "2026-12-19T00:15:00Z"
    });

    const refreshed = recordReindexExecutionHealthRefresh({
      checkedAt: "2026-12-19T00:16:00Z"
    });
    expect(refreshed.verificationCheckedAt).toBe("2026-12-19T00:16:00Z");
    expect(refreshed.reloadFinishedAt).toBe("2026-12-14T08:28:12Z");
    const earlier = recordReindexExecutionHealthRefresh({ checkedAt: "2026-12-19T00:15:30Z" });
    expect(earlier.verificationCheckedAt).toBe(refreshed.verificationCheckedAt);
    expect(earlier.reloadFinishedAt).toBe(refreshed.reloadFinishedAt);
  });

  it("SC-09: pickLatestIsoTimestamp picks the later valid timestamp and tolerates invalid ISO strings", () => {
    expect(
      pickLatestIsoTimestamp("2026-12-14T08:28:12Z", "2026-12-22T10:00:00.000Z")
    ).toBe("2026-12-22T10:00:00.000Z");
    expect(
      pickLatestIsoTimestamp("2026-12-22T10:00:00.000Z", "2026-12-14T08:28:12Z")
    ).toBe("2026-12-22T10:00:00.000Z");
    expect(
      pickLatestIsoTimestamp("2026-12-22T10:00:00Z", "2026-12-22T10:00:00Z")
    ).toBe("2026-12-22T10:00:00Z");
    expect(pickLatestIsoTimestamp("not-an-iso", "2026-12-22T10:00:00Z")).toBe(
      "2026-12-22T10:00:00Z"
    );
    expect(pickLatestIsoTimestamp("2026-12-22T10:00:00Z", "2026-02-30T00:00:00Z")).toBe(
      "2026-12-22T10:00:00Z"
    );
    expect(pickLatestIsoTimestamp(null, "garbage")).toBeNull();
    expect(() => pickLatestIsoTimestamp("boom", "also-bad")).not.toThrow();
  });

  it("SC-13: historical verification cannot prove readiness after process restart", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "lucy-detail-readiness-reload-"));
    try {
      await mkdir(path.join(dir, ".ktx-ui"), { recursive: true });
      await writeFile(
        path.join(dir, "ktx.yaml"),
        `connections:
  demo-mysql:
    schemas: [demo]
  demo-warehouse:
    schemas: [dw]
`,
        "utf8"
      );
      const digest = await readKtxYamlDigest(dir);
      await writeFile(
        path.join(dir, ".ktx-ui", "ktx-reload.state.json"),
        JSON.stringify({
          activation: "current",
          activationDigest: digest,
          reload: {
            state: "succeeded",
            requestId: "req-t1",
            digest,
            startedAt: "2026-12-22T09:59:00Z",
            finishedAt: "2026-12-22T10:00:00Z"
          },
          verification: {
            state: "verified",
            digest,
            checkedAt: "2026-12-22T10:00:00Z"
          },
          verifiedDigest: digest
        }),
        "utf8"
      );
      await runDetailReadinessSelfCheck(dir, {
        readAuthority: async () => ({ state: "proven", generation: 121 } as unknown as PublishAuthorityVerdict),
        readPending: async () => makeSnapshot({ baselineGeneration: 121 }),
        peekExecutionHealth: () => ({
          status: "reload_required",
          loadedConnections: 0,
          unknownConnections: 2,
          verificationCheckedAt: "2026-12-14T08:28:12Z",
          reloadFinishedAt: "2026-12-14T08:28:12Z"
        }),
        nowIso: () => "2026-12-19T00:15:00Z"
      });

      const report = await runDetailReadinessSelfCheck(dir, {
        readAuthority: async () => ({ state: "proven", generation: 121 } as unknown as PublishAuthorityVerdict),
        readPending: async () => makeSnapshot({ baselineGeneration: 121 }),
        nowIso: () => "2026-12-22T10:05:00Z"
      });

      expect(report.executionReloadSummary.status).toBe("unverified");
      expect(report.executionReloadSummary.verificationScope).toBe("historical");
      expect(report.executionReloadSummary.verificationCheckedAt).toBe("2026-12-22T10:00:00Z");
      expect(report.executionReloadSummary.reloadFinishedAt).toBe("2026-12-22T10:00:00Z");
      expect(report.executionReloadSummary.configuredConnections).toBe(2);
      expect(report.executionReloadSummary.loadedConnections).toBe(0);
      expect(report.executionReloadSummary.unknownConnections).toBe(2);
      expect(report.detailReadiness).toBe("degraded_unverified");
      expect(report.recommendedAction).toBe("trigger_execution_reload_verify");
      expect(listExecutionRuntimeObservations(digest)).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("SC-09: invalid probe timestamps preserve valid cached timestamps without throwing", async () => {
    await runDetailReadinessSelfCheck("/tmp/proj", {
      readAuthority: async () => ({ state: "proven", generation: 121 } as unknown as PublishAuthorityVerdict),
      readPending: async () => makeSnapshot({ baselineGeneration: 121 }),
      readConfiguredConnectionsCount: async () => 13,
      peekExecutionHealth: () => ({
        status: "reload_required",
        loadedConnections: 5,
        unknownConnections: 8,
        verificationCheckedAt: "2026-12-14T08:28:12Z",
        reloadFinishedAt: "2026-12-14T08:28:12Z"
      }),
      nowIso: () => "2026-12-19T00:15:00Z"
    });

    const report = await runDetailReadinessSelfCheck("/tmp/proj", {
      readAuthority: async () => ({ state: "proven", generation: 121 } as unknown as PublishAuthorityVerdict),
      readPending: async () => makeSnapshot({ baselineGeneration: 121 }),
      readConfiguredConnectionsCount: async () => 13,
      peekExecutionHealth: () => ({
        status: "reload_required",
        loadedConnections: 5,
        unknownConnections: 8,
        verificationCheckedAt: "not-an-iso",
        reloadFinishedAt: "2026-02-30T00:00:00Z"
      }),
      nowIso: () => "2026-12-22T10:05:00Z"
    });

    expect(report.executionReloadSummary.verificationCheckedAt).toBe("2026-12-14T08:28:12Z");
    expect(report.executionReloadSummary.reloadFinishedAt).toBe("2026-12-14T08:28:12Z");
  });

  it("SC-09: cached ready status cannot mask a live reload_required probe", async () => {
    const first = await runDetailReadinessSelfCheck("/tmp/proj", {
      readAuthority: async () => ({ state: "proven", generation: 121 } as unknown as PublishAuthorityVerdict),
      readPending: async () => makeSnapshot({ baselineGeneration: 121 }),
      readConfiguredConnectionsCount: async () => 13,
      peekExecutionHealth: () => ({
        status: "ready",
        loadedConnections: 13,
        unknownConnections: 0,
        verificationCheckedAt: "2026-12-22T10:00:00Z",
        reloadFinishedAt: "2026-12-22T10:00:00Z"
      }),
      nowIso: () => "2026-12-22T10:05:00Z"
    });
    expect(first.executionReloadSummary.status).toBe("ready");

    const second = await runDetailReadinessSelfCheck("/tmp/proj", {
      readAuthority: async () => ({ state: "proven", generation: 121 } as unknown as PublishAuthorityVerdict),
      readPending: async () => makeSnapshot({ baselineGeneration: 121 }),
      readConfiguredConnectionsCount: async () => 13,
      peekExecutionHealth: () => ({
        status: "reload_required",
        loadedConnections: 13,
        unknownConnections: 0,
        verificationCheckedAt: "2026-12-22T10:00:00Z",
        reloadFinishedAt: "2026-12-22T10:00:00Z"
      }),
      nowIso: () => "2026-12-22T10:06:00Z"
    });
    expect(second.executionReloadSummary.status).toBe("reload_required");
    expect(second.detailReadiness).toBe("degraded_unverified");
    expect(second.recommendedAction).toBe("trigger_execution_reload_verify");
  });

  it("excludes the internal lucy-ops connection from business execution health", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "lucy-detail-readiness-"));
    try {
      await mkdir(path.join(dir, ".ktx-ui"), { recursive: true });
      await writeFile(
        path.join(dir, "ktx.yaml"),
        `connections:
  demo-mysql:
    schemas: [demo]
  lucy-ops:
    driver: sqlite
    path: .ktx-ui/audit.sqlite
`,
        "utf8"
      );
      const digest = await readKtxYamlDigest(dir);
      recordExecutionRuntimeObservation({
        connectionId: "demo-mysql",
        configDigest: digest,
        status: "ok",
        checkedAt: "2026-12-19T00:00:00.000Z"
      });
      await writeFile(
        path.join(dir, ".ktx-ui", "ktx-reload.state.json"),
        JSON.stringify({
          activation: "current",
          activationDigest: digest,
          reload: { state: "idle" },
          verification: { state: "verified", digest, checkedAt: "2026-12-19T00:00:00.000Z" },
          verifiedDigest: digest
        }),
        "utf8"
      );

      const report = await runDetailReadinessSelfCheck(dir, {
        readAuthority: async () => ({ state: "proven", generation: 121 } as unknown as PublishAuthorityVerdict),
        readPending: async () => makeSnapshot({ baselineGeneration: 121 }),
        nowIso: () => "2026-12-19T00:15:00Z"
      });

      expect(report.executionReloadSummary.configuredConnections).toBe(1);
      expect(report.executionReloadSummary.loadedConnections).toBe(1);
      expect(report.executionReloadSummary.unknownConnections).toBe(0);
      expect(report.executionReloadSummary.status).toBe("ready");
      expect(report.detailReadiness).toBe("ready");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("SC-13: an unreadable inventory never masquerades as zero configured connections", async () => {
    const report = await runDetailReadinessSelfCheck("/tmp/proj", {
      readAuthority: async () => ({ state: "proven", generation: 121 } as PublishAuthorityVerdict),
      readPending: async () => makeSnapshot({ baselineGeneration: 121 }),
      readConfiguredConnectionsCount: async () => { throw new Error("unreadable inventory"); },
      peekExecutionHealth: () => ({ status: "ready" })
    });
    expect(report.recommendedAction).toBe("inspect_integrity_error");
    expect(report.detailReadiness).toBe("degraded_unverified");
  });

  it("SC-05: fails closed to degraded_unverified when publish authority read throws", async () => {
    const report = await runDetailReadinessSelfCheck("/tmp/proj", {
      readAuthority: async () => {
        throw new Error("EACCES /etc/secret/baseline.json");
      },
      nowIso: () => "2026-12-19T00:17:00Z"
    });

    expect(report.detailReadiness).toBe("degraded_unverified");
    expect(report.recommendedAction).toBe("inspect_integrity_error");
    expect(JSON.stringify(report)).not.toContain("/etc/secret");
  });

  it("parses updated=0 deleted=0 from reindex stdout accurately", () => {
    expect(parseReindexCounts("scanned: 3444, updated: 0, deleted: 0")).toEqual({
      updatedCount: 0,
      deletedCount: 0
    });
    expect(parseReindexCounts("扫描 100，更新 3，删除 1")).toEqual({
      updatedCount: 3,
      deletedCount: 1
    });
  });

  it("REQ-0309 SC-01: refreshes readiness cache synchronously after an execution reload", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "lucy-detail-reload-refresh-"));
    try {
      await mkdir(path.join(dir, ".ktx-ui"), { recursive: true });
      await writeFile(
        path.join(dir, "ktx.yaml"),
        `connections:
  demo-mysql:
    schemas: [demo]
`,
        "utf8"
      );
      const checkedAt = "2026-12-23T12:00:00.000Z";
      const report = await refreshDetailReadinessAfterExecutionReload(dir, { checkedAt });

      expect(report.executionReloadSummary.verificationCheckedAt).toBe(checkedAt);
      expect(report.executionReloadSummary.reloadFinishedAt).toBe(checkedAt);
      expect(getCachedDetailReadinessReport()).toEqual(report);
      expect(["ready", "protected_blocked", "degraded_unverified"]).toContain(report.detailReadiness);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("REQ-0309 SC-01: refresh shell failure writes a fail-closed cache and never leaves a stale report", () => {
    const report = recordDetailReadinessRefreshFailure("reload_readiness_refresh_failed", "2026-12-23T12:05:00.000Z");
    expect(report.detailReadiness).toBe("degraded_unverified");
    expect(report.recommendedAction).toBe("inspect_integrity_error");
    expect(report.executionReloadSummary.reloadReasonCode).toBe("reload_readiness_refresh_failed");
    expect(report.executionReloadSummary.reloadFinishedAt).toBeNull();
    expect(getCachedDetailReadinessReport()).toEqual(report);
  });

  it("REQ-0309 SC-02: passes injected source blocked signals to the cached report", async () => {
    const report = await runDetailReadinessSelfCheck("/tmp/proj", {
      readAuthority: async () => ({ state: "proven", generation: 121 } as unknown as PublishAuthorityVerdict),
      readPending: async () => makeSnapshot({ baselineGeneration: 121 }),
      readConfiguredConnectionsCount: async () => 1,
      peekExecutionHealth: () => ({
        status: "ready",
        loadedConnections: 1,
        unknownConnections: 0,
        verificationCheckedAt: "2026-12-23T00:00:00Z",
        reloadFinishedAt: "2026-12-23T00:00:00Z"
      }),
      readSourceBlockedSignals: async () => ({
        blockedSourcesCount: 2,
        blockedReasonCodes: ["definition_or_generation_unavailable"]
      }),
      nowIso: () => "2026-12-23T00:15:00Z"
    });

    expect(report.detailReadiness).toBe("protected_blocked");
    expect(report.detailImpact.detailBlockedSourcesCount).toBe(2);
    expect(report.detailImpact.blockedReasonCodes).toEqual(["definition_or_generation_unavailable"]);
    expect(report.recommendedAction).toBe("inspect_integrity_error");
    expect(getCachedDetailReadinessReport()).toEqual(report);
  });

  it("REQ-0309 SC-02: default self-check without signals keeps zero blocked sources and ready", async () => {
    const report = await runDetailReadinessSelfCheck("/tmp/proj", {
      readAuthority: async () => ({ state: "proven", generation: 121 } as unknown as PublishAuthorityVerdict),
      readPending: async () => makeSnapshot({ baselineGeneration: 121 }),
      readConfiguredConnectionsCount: async () => 1,
      peekExecutionHealth: () => ({
        status: "ready",
        loadedConnections: 1,
        unknownConnections: 0,
        verificationCheckedAt: "2026-12-23T00:00:00Z",
        reloadFinishedAt: "2026-12-23T00:00:00Z"
      }),
      nowIso: () => "2026-12-23T00:15:00Z"
    });
    expect(report.detailReadiness).toBe("ready");
    expect(report.detailImpact.detailBlockedSourcesCount).toBe(0);
    expect(report.detailImpact.blockedReasonCodes).toEqual([]);
  });
});
