import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  getCachedDetailReadinessReport,
  parseReindexCounts,
  recordReindexExecutionHealthRefresh,
  resetDetailReadinessRuntimeForTests,
  runDetailReadinessSelfCheck
} from "../detail-readiness-runtime.js";
import {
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
      checkedAt: "2026-12-19T00:16:00Z",
      triggeredExecutionReload: false
    });
    expect(refreshed.verificationCheckedAt).toBe("2026-12-19T00:16:00Z");
    expect(refreshed.reloadFinishedAt).toBe("2026-12-14T08:28:12Z");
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
});
