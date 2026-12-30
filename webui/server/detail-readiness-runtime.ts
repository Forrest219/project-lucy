import { currentDetailExecutionEpoch, detailExecutionSummaryReader } from "./detail-execution-observation.js";
import { readProject } from "./project.js";
import { readPublishAuthority, type PublishAuthorityVerdict } from "./publish-authority.js";
import { readPublishPendingSnapshot, type PublishPendingSnapshot } from "./publish-workbench-state.js";
import { listExecutionRuntimeObservations, readKtxYamlDigest } from "./mcp-runtime-state.js";
import { peekExecutionProbe } from "./admin/mcp-runtime.js";
import { OPS_EVIDENCE_CONNECTION_ID } from "./ops-evidence/contract.js";
import { isTelemetryConnectionId } from "../src/lib/builtinIds.js";
import { readReloadState } from "./admin/mcp-runtime-reload.js";
import {
  buildDetailReadinessReport,
  buildFailClosedDetailReadinessReport,
  refreshExecutionHealthTimestamps,
  type DetailReadinessReport,
  type ExecutionHealthSnapshotInput,
  type PublishAuthoritySnapshotInput,
  type SourceBlockedSignals
} from "./detail-readiness-self-check.js";

export interface ReindexCountSummary {
  updatedCount: number;
  deletedCount: number;
}

interface RuntimeReadinessState {
  lastReport: DetailReadinessReport | null;
  epoch?: number;
  readExecutionSummary?: ReturnType<typeof detailExecutionSummaryReader>;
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
  runtimeState.readExecutionSummary = undefined;
  runtimeState.epoch = undefined;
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
  const report = runtimeState.lastReport;
  if (runtimeState.epoch !== currentDetailExecutionEpoch()) return null;
  if (!report || !runtimeState.readExecutionSummary) return report;
  return { ...report, detailExecutionSummary: runtimeState.readExecutionSummary() };
}

const ISO_TIMESTAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})?$/;

function parseValidIsoMs(value: string | null | undefined): number | null {
  if (typeof value !== "string") return null;
  const match = ISO_TIMESTAMP_RE.exec(value);
  if (!match) return null;
  const year = Number.parseInt(match[1]!, 10);
  const month = Number.parseInt(match[2]!, 10);
  const day = Number.parseInt(match[3]!, 10);
  const hour = Number.parseInt(match[4]!, 10);
  const minute = Number.parseInt(match[5]!, 10);
  const second = Number.parseInt(match[6]!, 10);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return null;
  }
  // Date.parse rolls impossible dates (e.g. 2026-02-30) into the next month.
  const calendarCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() !== month - 1 ||
    calendarCheck.getUTCDate() !== day
  ) {
    return null;
  }
  const zone = match[8];
  if (zone && zone !== "Z") {
    const zoneHour = Number.parseInt(zone.slice(1, 3), 10);
    const zoneMinute = Number.parseInt(zone.slice(4, 6), 10);
    if (zoneHour > 23 || zoneMinute > 59) return null;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * LUCY-041: invalid/unparseable ISO strings are treated as null without throwing.
 * Returns the later valid timestamp; on equal timestamps the live probe wins.
 */
export function pickLatestIsoTimestamp(
  cached: string | null | undefined,
  probe: string | null | undefined
): string | null {
  const cachedMs = parseValidIsoMs(cached);
  const probeMs = parseValidIsoMs(probe);
  if (cachedMs === null) return probeMs === null ? null : probe!;
  if (probeMs === null) return cached!;
  return probeMs >= cachedMs ? probe! : cached!;
}

/**
 * REQ-0286 §2.2: refreshes verificationCheckedAt after reindex/self-check completion,
 * without forging reloadFinishedAt when no real execution reload occurred.
 */
export function recordReindexExecutionHealthRefresh(input: {
  checkedAt?: string;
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
    checkedAt: pickLatestIsoTimestamp(base.verificationCheckedAt, input.checkedAt ?? new Date().toISOString())
      ?? new Date().toISOString(),
    triggeredExecutionReload: false
  });
  runtimeState.executionHealth = next;
  return next;
}

/**
 * REQ-0309 §2.1 — fail-closed cache write-back for reload readiness refresh failures.
 * Never leaves a stale `ready` report behind when the refresh shell throws.
 */
export function recordDetailReadinessRefreshFailure(
  sanitizedCode = "reload_readiness_refresh_failed",
  checkedAt?: string
): DetailReadinessReport {
  const parsed = checkedAt ? new Date(checkedAt) : undefined;
  const now = parsed && Number.isFinite(parsed.getTime()) ? parsed : undefined;
  const report = buildFailClosedDetailReadinessReport(sanitizedCode, now);
  runtimeState.lastReport = report;
  runtimeState.epoch = currentDetailExecutionEpoch();
  runtimeState.readExecutionSummary = undefined;
  return report;
}

/**
 * REQ-0309 §2.1 — synchronous refresh after a real execution reload succeeded.
 * Refreshes in-memory execution health timestamps (a real reload may update
 * `reloadFinishedAt`), then reuses the existing read-only self-check and cache.
 */
export async function refreshDetailReadinessAfterExecutionReload(
  projectRoot: string,
  input?: { checkedAt?: string }
): Promise<DetailReadinessReport> {
  const checkedAt = input?.checkedAt ?? new Date().toISOString();
  try {
    runtimeState.executionHealth = refreshExecutionHealthTimestamps(runtimeState.executionHealth, {
      checkedAt,
      triggeredExecutionReload: true
    });
    return await runDetailReadinessSelfCheck(projectRoot);
  } catch {
    return recordDetailReadinessRefreshFailure("reload_readiness_refresh_failed", checkedAt);
  }
}

export interface RunDetailReadinessDeps {
  readAuthority?: (projectRoot: string) => Promise<PublishAuthorityVerdict>;
  readPending?: (projectRoot: string) => Promise<PublishPendingSnapshot>;
  readConfiguredConnectionsCount?: (projectRoot: string) => Promise<number>;
  peekExecutionHealth?: () => Partial<ExecutionHealthSnapshotInput>;
  readSourceBlockedSignals?: () => Promise<SourceBlockedSignals>;
  nowIso?: () => string;
}

async function readLocalExecutionHealthReadOnly(
  projectRoot: string,
  configuredConnectionIds: string[],
  digest: string
): Promise<Partial<ExecutionHealthSnapshotInput>> {
  const probe = peekExecutionProbe();
  const reloadState = digest
    ? await readReloadState(projectRoot, digest).catch(() => null)
    : null;

  // Mirror `summarizeExecution`: the internal ops-evidence connection is not a
  // business connection and must not skew the business execution health.
  const businessConnectionIds = [...new Set(
    configuredConnectionIds.filter((id) => !isTelemetryConnectionId(id) && id !== OPS_EVIDENCE_CONNECTION_ID)
  )];
  const configuredSet = new Set(businessConnectionIds);
  const observations = digest
    ? listExecutionRuntimeObservations(digest).filter((o) => configuredSet.has(o.connectionId))
    : [];
  const loadedConnections = observations.filter((o) => o.status === "ok").length;
  const staleConnections = observations.filter((o) => o.status === "stale").length;
  const evidencedCount = loadedConnections + staleConnections;
  const unknownConnections = Math.max(0, businessConnectionIds.length - evidencedCount);

  // A durable reload receipt may predate this daemon. It cannot stand in
  // for connection observations in this execution epoch, even for the same YAML.
  const verifiedReload = reloadState?.activation === "current"
    && reloadState.verification.state === "verified"
    && reloadState.verification.digest === digest;
  const verificationAt = verifiedReload ? reloadState?.verification.checkedAt : undefined;
  const currentReceipt = Boolean(verificationAt && parseValidIsoMs(verificationAt) !== null
    && observations.some(o => o.status === "ok" && o.checkedAt === verificationAt));
  let status: ExecutionHealthSnapshotInput["status"] = "unverified";
  if (reloadState?.activation === "reload_required" || staleConnections > 0) {
    status = "reload_required";
  } else if (unknownConnections === 0 && businessConnectionIds.length > 0 &&
      (probe?.status === "reachable" || verifiedReload)) {
    status = "ready";
  } else if (businessConnectionIds.length === 0 && probe?.status === "reachable") {
    status = "ready";
  }

  return {
    status,
    verificationScope: currentReceipt ? "current" : "historical",
    configuredConnections: businessConnectionIds.length,
    loadedConnections,
    unknownConnections,
    // A transport ping is not a connection verification.
    verificationCheckedAt: pickLatestIsoTimestamp(reloadState?.verification?.checkedAt, null),
    reloadFinishedAt: pickLatestIsoTimestamp(reloadState?.reload?.finishedAt ?? null, null)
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
  const epoch = currentDetailExecutionEpoch();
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
        : readProject(projectRoot)
            .then((p) => ({ connectionIds: p.connections.map((c) => c.id) }))
    ]);

    const businessConnectionIds = projectInfo.connectionIds.filter(
      (id) => !isTelemetryConnectionId(id) && id !== OPS_EVIDENCE_CONNECTION_ID
    );
    const configuredConnections = businessConnectionIds.length;
    const digest = deps?.peekExecutionHealth ? "" : await readKtxYamlDigest(projectRoot);
    const probe: Partial<ExecutionHealthSnapshotInput> = deps?.peekExecutionHealth
      ? deps.peekExecutionHealth()
      : await readLocalExecutionHealthReadOnly(projectRoot, businessConnectionIds, digest);

    const loadedConnections = probe.loadedConnections ?? runtimeState.executionHealth.loadedConnections;
    const unknownConnections =
      probe.unknownConnections ??
      Math.max(0, configuredConnections - loadedConnections);

    const verificationCheckedAt = pickLatestIsoTimestamp(
      runtimeState.executionHealth.verificationCheckedAt,
      probe.verificationCheckedAt
    );
    const mergedHealth: ExecutionHealthSnapshotInput = {
      verificationScope: probe.verificationScope === "current" && verificationCheckedAt === probe.verificationCheckedAt
        ? "current" : "historical",
      status:
        probe.status === "reload_required"
          ? "reload_required"
          : (probe.status ?? runtimeState.executionHealth.status),
      configuredConnections,
      loadedConnections,
      unknownConnections,
      verificationCheckedAt,
      reloadFinishedAt: pickLatestIsoTimestamp(
        runtimeState.executionHealth.reloadFinishedAt,
        probe.reloadFinishedAt
      )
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

    const sourceBlocked = deps?.readSourceBlockedSignals
      ? await deps.readSourceBlockedSignals()
      : undefined;

    const report = buildDetailReadinessReport({
      publishAuthority: publishAuthorityInput,
      executionHealth: mergedHealth,
      ...(sourceBlocked ? { sourceBlocked } : {}),
      now: checkedAtDate
    });

    if (epoch !== currentDetailExecutionEpoch()) return buildFailClosedDetailReadinessReport("execution_epoch_changed", checkedAtDate);
    const readSummary = verdict.state === "proven" && digest && publishAuthorityInput.baselineGeneration === verdict.generation
      ? detailExecutionSummaryReader(verdict, digest) : undefined;
    report.detailExecutionSummary = readSummary?.() ?? { verifiedSources: 0, configRejectedSources: 0 };
    runtimeState.readExecutionSummary = readSummary;
    runtimeState.epoch = epoch;
    runtimeState.executionHealth = mergedHealth;
    runtimeState.lastReport = report;
    return report;
  } catch {
    if (epoch !== currentDetailExecutionEpoch()) return buildFailClosedDetailReadinessReport("execution_epoch_changed", checkedAtDate);
    return recordDetailReadinessRefreshFailure("publish_authority_read_error", checkedAt);
  }
}
