import { readProject } from "./project.js";
import { readPublishAuthority, type PublishAuthorityVerdict } from "./publish-authority.js";
import { readPublishPendingSnapshot, type PublishPendingSnapshot } from "./publish-workbench-state.js";
import { listExecutionRuntimeObservations, readKtxYamlDigest } from "./mcp-runtime-state.js";
import { peekExecutionProbe } from "./admin/mcp-runtime.js";
import { OPS_EVIDENCE_CONNECTION_ID } from "./ops-evidence/contract.js";
import { readReloadState } from "./admin/mcp-runtime-reload.js";
import {
  buildDetailReadinessReport,
  buildFailClosedDetailReadinessReport,
  refreshExecutionHealthTimestamps,
  type DetailReadinessReport,
  type ExecutionHealthSnapshotInput,
  type PublishAuthoritySnapshotInput
} from "./detail-readiness-self-check.js";

export interface ReindexCountSummary {
  updatedCount: number;
  deletedCount: number;
}

interface RuntimeReadinessState {
  lastReport: DetailReadinessReport | null;
  executionHealth: ExecutionHealthSnapshotInput;
}

const runtimeState: RuntimeReadinessState = {
  lastReport: null,
  executionHealth: {
    status: "unverified",
    configuredConnections: 0,
    loadedConnections: 0,
    unknownConnections: 0,
    verificationCheckedAt: null,
    reloadFinishedAt: null
  }
};

export function resetDetailReadinessRuntimeForTests(): void {
  runtimeState.lastReport = null;
  runtimeState.executionHealth = {
    status: "unverified",
    configuredConnections: 0,
    loadedConnections: 0,
    unknownConnections: 0,
    verificationCheckedAt: null,
    reloadFinishedAt: null
  };
}

/**
 * Parses `updated` and `deleted` counts from KTX reindex stdout/stderr.
 * Falls back to `fallbackFileCount` for updatedCount when no explicit counts appear.
 */
export function parseReindexCounts(
  stdout: string | undefined,
  fallbackFileCount = 0
): ReindexCountSummary {
  const text = stdout ?? "";
  const updatedMatch = text.match(/\bupdated\s*[:=]?\s*(\d+)/i) ?? text.match(/更新\s*[:：]?\s*(\d+)/);
  const deletedMatch = text.match(/\bdeleted\s*[:=]?\s*(\d+)/i) ?? text.match(/删除\s*[:：]?\s*(\d+)/);
  const updatedCount = updatedMatch ? Number.parseInt(updatedMatch[1]!, 10) : fallbackFileCount;
  const deletedCount = deletedMatch ? Number.parseInt(deletedMatch[1]!, 10) : 0;
  return {
    updatedCount: Number.isFinite(updatedCount) ? updatedCount : fallbackFileCount,
    deletedCount: Number.isFinite(deletedCount) ? deletedCount : 0
  };
}

export function getCachedDetailReadinessReport(): DetailReadinessReport | null {
  return runtimeState.lastReport;
}

/**
 * REQ-0286 §2.2: refreshes verificationCheckedAt after reindex/self-check completion,
 * without forging reloadFinishedAt when no real execution reload occurred.
 */
export function recordReindexExecutionHealthRefresh(input: {
  checkedAt?: string;
  triggeredExecutionReload: boolean;
  configuredConnections?: number;
  loadedConnections?: number;
  unknownConnections?: number;
}): ExecutionHealthSnapshotInput {
  const base: ExecutionHealthSnapshotInput = {
    ...runtimeState.executionHealth,
    ...(input.configuredConnections !== undefined ? { configuredConnections: input.configuredConnections } : {}),
    ...(input.loadedConnections !== undefined ? { loadedConnections: input.loadedConnections } : {}),
    ...(input.unknownConnections !== undefined ? { unknownConnections: input.unknownConnections } : {})
  };
  const next = refreshExecutionHealthTimestamps(base, {
    checkedAt: input.checkedAt ?? new Date().toISOString(),
    triggeredExecutionReload: input.triggeredExecutionReload
  });
  runtimeState.executionHealth = next;
  return next;
}

export interface RunDetailReadinessDeps {
  readAuthority?: (projectRoot: string) => Promise<PublishAuthorityVerdict>;
  readPending?: (projectRoot: string) => Promise<PublishPendingSnapshot>;
  readConfiguredConnectionsCount?: (projectRoot: string) => Promise<number>;
  peekExecutionHealth?: () => Partial<ExecutionHealthSnapshotInput>;
  nowIso?: () => string;
}

async function readLocalExecutionHealthReadOnly(
  projectRoot: string,
  configuredConnectionIds: string[]
): Promise<Partial<ExecutionHealthSnapshotInput>> {
  const probe = peekExecutionProbe();
  const digest = await readKtxYamlDigest(projectRoot).catch(() => "");
  const reloadState = digest
    ? await readReloadState(projectRoot, digest).catch(() => null)
    : null;

  // Mirror `summarizeExecution`: the internal ops-evidence connection is not a
  // business connection and must not skew the business execution health.
  const businessConnectionIds = [...new Set(
    configuredConnectionIds.filter((id) => id !== OPS_EVIDENCE_CONNECTION_ID)
  )];
  const configuredSet = new Set(businessConnectionIds);
  const observations = digest
    ? listExecutionRuntimeObservations(digest).filter((o) => configuredSet.has(o.connectionId))
    : [];
  const loadedConnections = observations.filter((o) => o.status === "ok").length;
  const staleConnections = observations.filter((o) => o.status === "stale").length;
  const evidencedCount = loadedConnections + staleConnections;
  const unknownConnections = Math.max(0, businessConnectionIds.length - evidencedCount);

  let status: ExecutionHealthSnapshotInput["status"] = "unverified";
  if (reloadState?.activation === "reload_required" || staleConnections > 0) {
    status = "reload_required";
  } else if (
    businessConnectionIds.length > 0 &&
    unknownConnections === 0 &&
    (probe?.status === "reachable" || reloadState?.verification?.state === "verified")
  ) {
    status = "ready";
  } else if (businessConnectionIds.length === 0 && probe?.status === "reachable") {
    status = "ready";
  }

  return {
    status,
    configuredConnections: businessConnectionIds.length,
    loadedConnections,
    unknownConnections,
    verificationCheckedAt: reloadState?.verification?.checkedAt ?? probe?.checkedAt ?? null,
    reloadFinishedAt: reloadState?.reload?.finishedAt ?? null
  };
}

/**
 * REQ-0286 §2.1: pure read-only detail readiness self-check.
 * Zero disk writes, zero automatic reindex, zero downstream SQL.
 * Fails closed to `degraded_unverified` on any unexpected read error.
 */
export async function runDetailReadinessSelfCheck(
  projectRoot: string,
  deps?: RunDetailReadinessDeps
): Promise<DetailReadinessReport> {
  const checkedAt = deps?.nowIso ? deps.nowIso() : new Date().toISOString();
  const checkedAtDate = new Date(checkedAt);
  const readAuthority = deps?.readAuthority ?? ((root: string) => readPublishAuthority(root));
  const readPending = deps?.readPending ?? ((root: string) => readPublishPendingSnapshot(root));

  try {
    const [verdict, snapshot, projectInfo] = await Promise.all([
      readAuthority(projectRoot),
      readPending(projectRoot).catch(() => null),
      deps?.readConfiguredConnectionsCount
        ? deps
            .readConfiguredConnectionsCount(projectRoot)
            .then((count) => ({ connectionIds: Array.from({ length: count }, (_, i) => `conn-${i}`) }))
            .catch(() => ({ connectionIds: [] as string[] }))
        : readProject(projectRoot)
            .then((p) => ({ connectionIds: p.connections.map((c) => c.id) }))
            .catch(() => ({ connectionIds: [] as string[] }))
    ]);

    const businessConnectionIds = projectInfo.connectionIds.filter(
      (id) => id !== OPS_EVIDENCE_CONNECTION_ID
    );
    const configuredConnections = businessConnectionIds.length;
    const probe: Partial<ExecutionHealthSnapshotInput> = deps?.peekExecutionHealth
      ? deps.peekExecutionHealth()
      : await readLocalExecutionHealthReadOnly(projectRoot, businessConnectionIds);

    const loadedConnections = probe.loadedConnections ?? runtimeState.executionHealth.loadedConnections;
    const unknownConnections =
      probe.unknownConnections ??
      Math.max(0, configuredConnections - loadedConnections);

    const mergedHealth: ExecutionHealthSnapshotInput = {
      status:
        runtimeState.executionHealth.status === "ready" && unknownConnections === 0
          ? "ready"
          : (probe.status ?? runtimeState.executionHealth.status),
      configuredConnections,
      loadedConnections,
      unknownConnections,
      verificationCheckedAt:
        runtimeState.executionHealth.verificationCheckedAt ?? probe.verificationCheckedAt ?? null,
      reloadFinishedAt:
        runtimeState.executionHealth.reloadFinishedAt ?? probe.reloadFinishedAt ?? null
    };

    const publishAuthorityInput: PublishAuthoritySnapshotInput = {
      proven: verdict.state === "proven",
      baselineState: snapshot?.baselineState ?? (verdict.state === "proven" ? "ready" : "uninitialized"),
      baselineGeneration:
        snapshot?.baselineGeneration ??
        (verdict.state === "proven" ? verdict.generation : (verdict.observedGeneration ?? null)),
      servingGeneration:
        verdict.state === "proven" ? verdict.generation : (verdict.observedGeneration ?? null),
      proofState: verdict.state,
      ...(verdict.state === "unavailable" ? { proofReason: verdict.reason } : {}),
      recoveryOpen: verdict.state === "unavailable" && verdict.reason === "recovery_open",
      hasPendingChanges: Boolean(snapshot?.complete && snapshot.changes.length > 0)
    };

    const report = buildDetailReadinessReport({
      publishAuthority: publishAuthorityInput,
      executionHealth: mergedHealth,
      now: checkedAtDate
    });

    runtimeState.executionHealth = mergedHealth;
    runtimeState.lastReport = report;
    return report;
  } catch {
    const report = buildFailClosedDetailReadinessReport("publish_authority_read_error", checkedAtDate);
    runtimeState.lastReport = report;
    return report;
  }
}
