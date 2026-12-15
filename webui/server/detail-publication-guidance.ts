/**
 * REQ-0212 — detail publication guidance (read-only status determination).
 *
 * Shared decision used by the management publish-authority API now.
 * Pure MCP and workbench UI must import these exports later; they must not
 * invent a second status table. This module never writes, acquires the publish
 * lock, extends leases, or triggers reindex.
 *
 * Spec: docs/specs/lucy-20261214-detail-publication-guidance-spec.md
 */

import type { PublishAuthorityVerdict } from "./publish-authority.js";
import {
  readPublishCoordinatorLock,
  type PublishLockHolder
} from "./publish-coordinator.js";
import { isRecoveryRequired } from "./semantic-recovery-journal.js";
import {
  readAllSemanticAssetReleaseRecords,
  type SemanticAssetReleaseRecord
} from "./semantic-assets.js";
import { readPublishAuthority } from "./publish-authority.js";

export const DETAIL_PUBLICATION_GUIDANCE_VERSION = 2 as const;

export type NegotiatedGuidanceVersion = 1 | 2;

export type DetailPublicationGuidanceAction = "run_sync_index" | "check_release_status";

export type PublicationScope = {
  connectionId?: string;
  sourceName?: string;
};

export type GuidanceCapabilities = {
  /** When false, omit batch/release identifiers from the public payload. */
  canViewReleaseDetails: boolean;
  /** When false, never advise run_sync_index (principal has no write entry). */
  canAdviseManualSync: boolean;
};

export type RelatedPublicationObservation =
  | { status: "none" }
  | {
      status: "active";
      releaseId: string;
      phase?: string;
      matchedBy: "lock_and_release";
    }
  | {
      status: "uncertain";
      reason:
        | "observation_conflict"
        | "association_unclear"
        | "lock_stale_or_unreadable"
        | "status_unreadable"
        | "unsettled_write";
    }
  | { status: "terminal_unproven"; releaseId?: string; recoveryOpen: boolean };

/**
 * Distinguishes IO/parse failures from "no file" (ENOENT).
 * `readPublishCoordinatorLock` / `readSidecar` already return null/[] only for
 * ENOENT; every other error must surface here — never be collapsed into empty.
 */
export type PublicationReadFailure = "lock" | "releases" | "recovery" | "mixed";

export type PublicationObservationSnapshot = {
  verdict: PublishAuthorityVerdict;
  lock: PublishLockHolder | null;
  releases: readonly SemanticAssetReleaseRecord[];
  recoveryRequired: boolean;
  /** Set when a coordination read failed (not merely missing). */
  readFailure?: PublicationReadFailure;
};

export type CoherentPublicationState = {
  observation: PublicationObservationSnapshot;
  related: RelatedPublicationObservation;
  conflict: boolean;
};

export type DetailPublicationGuidanceProven = {
  guidanceVersion: NegotiatedGuidanceVersion;
  state: "proven";
  generation: number;
};

export type DetailPublicationGuidanceUnavailable = {
  guidanceVersion: NegotiatedGuidanceVersion;
  state: "unavailable";
  reason: string;
  observedGeneration?: number;
  /** Omitted when unsafe / uncertain / unauthorized to advise a write. */
  action?: DetailPublicationGuidanceAction;
  hint: string;
  /** Present on v2 when useful; redacted by capabilities. */
  related?: {
    status: RelatedPublicationObservation["status"];
    releaseId?: string;
    phase?: string;
    reason?: string;
    recoveryOpen?: boolean;
  };
};

export type DetailPublicationGuidancePayload =
  | DetailPublicationGuidanceProven
  | DetailPublicationGuidanceUnavailable;

const LEGACY_SYNC_HINT =
  "生效证据链未闭合，明细查询按保护策略暂不可用。请在低并发时段到「发布工作台」执行「同步索引」；系统不会自动恢复。";
const ACTIVE_RELEASE_HINT = "正在发布，请查看进度，无需再次同步。";
const VERIFY_HINT = "当前无法确认发布状态，请刷新后核验；暂不建议写入或再次同步。";
const OPS_HANDOFF_HINT = "发布结束后仍缺生效证明或存在未决写入，请交运维核验后处理；系统不会自动恢复。";
const WEAK_PERM_HINT = "生效证据链未闭合，明细查询按保护策略暂不可用。请联系有权限的治理人员处理。";
/**
 * Weak principal + confirmed related active: wait only — no "查看进度" admin
 * action. Keeps MCP-visible "正在发布" + retry-after wording from Spec.
 */
const WEAK_ACTIVE_WAIT_HINT =
  "正在发布，请待发布完成后重试原请求；无需再次同步。";

const ACTIVE_RELEASE_STATUSES = new Set(["promoting", "reindexing"]);
/** Lock-bound terminal failures — never treat as first-time sync. */
const FAILED_TERMINAL_STATUSES = new Set(["reindex_failed", "promote_failed"]);

/**
 * Fail-closed defaults. Callers that omit capabilities must never inherit write
 * advice or batch identifiers — the management route must pass an explicit
 * principal-derived pair; MCP wire-up must do the same.
 */
const DEFAULT_CAPABILITIES: GuidanceCapabilities = {
  canViewReleaseDetails: false,
  canAdviseManualSync: false
};

const DEFAULT_STALE_AFTER_MS = 30 * 60 * 1000;

/** Negotiate the response dialect. Only an explicit 2 enables new actions. */
export function negotiateGuidanceVersion(raw: unknown): NegotiatedGuidanceVersion {
  // Duplicate query params arrive as arrays — treat as unknown → legacy.
  if (Array.isArray(raw)) return 1;
  if (raw === 2 || raw === "2") return 2;
  return 1;
}

function resolveCapabilities(
  partial?: Partial<GuidanceCapabilities>
): GuidanceCapabilities {
  return {
    canViewReleaseDetails: partial?.canViewReleaseDetails ?? DEFAULT_CAPABILITIES.canViewReleaseDetails,
    canAdviseManualSync: partial?.canAdviseManualSync ?? DEFAULT_CAPABILITIES.canAdviseManualSync
  };
}

/**
 * Management-route principal → capabilities. Open mode is the sole implicit
 * admin. Required mode needs a real admin session; anything else stays weak.
 */
export function guidanceCapabilitiesForManagementPrincipal(input: {
  authMode?: string | null;
  admin?: { role?: string } | null;
}): GuidanceCapabilities {
  if (input.authMode === "open") {
    return { canViewReleaseDetails: true, canAdviseManualSync: true };
  }
  if (input.admin) {
    return { canViewReleaseDetails: true, canAdviseManualSync: true };
  }
  return { canViewReleaseDetails: false, canAdviseManualSync: false };
}

/** Accept a single non-empty trimmed string; reject arrays / objects / blanks. */
function parseScopeString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Sanitize publication scope from HTTP query (or any untrusted bag).
 * Duplicate params (arrays), non-strings, and whitespace-only values are dropped.
 * sourceName alone is kept in the bag for callers, but {@link releaseCoversScope}
 * never treats same-name-only as a positive match.
 */
export function parsePublicationScope(raw: {
  connectionId?: unknown;
  sourceName?: unknown;
}): PublicationScope | undefined {
  const connectionId = parseScopeString(raw.connectionId);
  const sourceName = parseScopeString(raw.sourceName);
  if (!connectionId && !sourceName) return undefined;
  return {
    ...(connectionId ? { connectionId } : {}),
    ...(sourceName ? { sourceName } : {})
  };
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function lockLooksStale(
  holder: PublishLockHolder,
  nowMs: number,
  staleAfterMs: number
): boolean {
  if (typeof holder.pid === "number") {
    return holder.pid !== process.pid && !isProcessAlive(holder.pid);
  }
  const acquiredAt = Date.parse(holder.acquiredAt);
  if (Number.isFinite(acquiredAt) && nowMs - acquiredAt > staleAfterMs) return true;
  return false;
}

/**
 * Scope coverage for relatedness. Same sourceName across connections is never
 * enough — Spec forbids treating identical table names alone as related.
 * Empty / whitespace / untrusted types are non-covering when a scope was asked.
 */
export function releaseCoversScope(
  release: SemanticAssetReleaseRecord,
  scope?: PublicationScope
): boolean {
  if (!scope) return true;
  const connectionId = parseScopeString(scope.connectionId);
  const sourceName = parseScopeString(scope.sourceName);
  // No usable scope tokens → treat as whole-instance (caller passed empty bag).
  if (!connectionId && !sourceName) return true;
  // sourceName alone: same-name is insufficient (cross-DB collision).
  if (!connectionId) return false;
  if (sourceName) {
    return (release.changedSources ?? []).some(
      (item) => item.connectionId === connectionId && item.sourceName === sourceName
    );
  }
  if ((release.connectionIds ?? []).includes(connectionId)) return true;
  return (release.changedSources ?? []).some((item) => item.connectionId === connectionId);
}

/**
 * Classify relatedness. Lock alone, newest record alone, time delta, or same
 * table name are never sufficient — Spec forbids those shortcuts.
 */
export function classifyRelatedPublication(
  observation: PublicationObservationSnapshot,
  options?: {
    scope?: PublicationScope;
    nowMs?: number;
    staleAfterMs?: number;
  }
): RelatedPublicationObservation {
  // Read failures are not "no publish" — never collapse into first-sync advice.
  if (observation.readFailure) {
    return {
      status: "uncertain",
      reason:
        observation.readFailure === "lock" ? "lock_stale_or_unreadable" : "status_unreadable"
    };
  }

  if (observation.recoveryRequired) {
    return { status: "terminal_unproven", recoveryOpen: true };
  }

  const nowMs = options?.nowMs ?? Date.now();
  const staleAfterMs = options?.staleAfterMs ?? DEFAULT_STALE_AFTER_MS;
  const holder = observation.lock;
  const activeReleases = observation.releases.filter((record) =>
    ACTIVE_RELEASE_STATUSES.has(record.status)
  );

  if (!holder && activeReleases.length === 0) {
    return { status: "none" };
  }

  if (holder && lockLooksStale(holder, nowMs, staleAfterMs)) {
    return { status: "uncertain", reason: "lock_stale_or_unreadable" };
  }

  const releaseId = typeof holder?.releaseId === "string" ? holder.releaseId : undefined;
  if (!releaseId) {
    // Active release without a lock binding, or lock without releaseId.
    if (activeReleases.length > 0 || holder) {
      return { status: "uncertain", reason: "association_unclear" };
    }
    return { status: "none" };
  }

  const matched = observation.releases.find((record) => record.id === releaseId);
  if (!matched) {
    return { status: "uncertain", reason: "association_unclear" };
  }

  // Confirmed lock binding to a failed terminal — ops handoff, not first sync.
  // Do not guess from the newest history row; only the lock-bound id qualifies.
  if (FAILED_TERMINAL_STATUSES.has(matched.status)) {
    return {
      status: "terminal_unproven",
      releaseId: matched.id,
      recoveryOpen: matched.recoveryRequired === true
    };
  }

  if (!ACTIVE_RELEASE_STATUSES.has(matched.status)) {
    return { status: "uncertain", reason: "association_unclear" };
  }

  if (!releaseCoversScope(matched, options?.scope)) {
    return { status: "uncertain", reason: "association_unclear" };
  }

  return {
    status: "active",
    releaseId: matched.id,
    phase: holder?.phase,
    matchedBy: "lock_and_release"
  };
}

/** Fingerprint of release fields that affect relatedness / scope decisions. */
function releaseDecisionFingerprint(record: SemanticAssetReleaseRecord): string {
  const connections = [...(record.connectionIds ?? [])].sort().join(",");
  const sources = [...(record.changedSources ?? [])]
    .map((item) => `${item.connectionId}\0${item.sourceName}`)
    .sort()
    .join(",");
  const recovery =
    record.recoveryRequired === true ? "1" : record.recoveryRequired === false ? "0" : "?";
  return `${record.id}:${record.status}:{${connections}}:{${sources}}:${recovery}`;
}

/**
 * Identity for coherent reread. Must include every field classifyRelatedPublication
 * depends on (status, scope, pid, recovery, readFailure) — not merely active ids.
 */
function observationIdentity(snapshot: PublicationObservationSnapshot): string {
  const verdictKey =
    snapshot.verdict.state === "proven"
      ? `proven:${snapshot.verdict.generation}:${snapshot.verdict.releaseId}`
      : `unavailable:${snapshot.verdict.reason}:${snapshot.verdict.observedGeneration ?? ""}`;
  const lockKey = snapshot.lock
    ? [
        snapshot.lock.releaseId ?? "",
        snapshot.lock.operationId,
        snapshot.lock.phase ?? "",
        snapshot.lock.acquiredAt,
        snapshot.lock.pid ?? ""
      ].join(":")
    : "";
  const lockReleaseId =
    typeof snapshot.lock?.releaseId === "string" ? snapshot.lock.releaseId : undefined;
  // Active releases plus the lock-bound row (even when terminal/failed).
  const relevant = snapshot.releases.filter(
    (record) =>
      ACTIVE_RELEASE_STATUSES.has(record.status) ||
      FAILED_TERMINAL_STATUSES.has(record.status) ||
      (lockReleaseId !== undefined && record.id === lockReleaseId)
  );
  const releaseKeys = relevant
    .map((record) => releaseDecisionFingerprint(record))
    .sort()
    .join(",");
  return `${verdictKey}|${lockKey}|${releaseKeys}|${snapshot.recoveryRequired ? "1" : "0"}|${snapshot.readFailure ?? ""}`;
}

function sameObservation(
  left: PublicationObservationSnapshot,
  right: PublicationObservationSnapshot
): boolean {
  return observationIdentity(left) === observationIdentity(right);
}

export type ReadCoherentPublicationStateOptions = {
  readOnce: () => Promise<PublicationObservationSnapshot>;
  scope?: PublicationScope;
  nowMs?: number;
  staleAfterMs?: number;
};

/**
 * Read proof + related coordination twice; on change, reread once more.
 * Still divergent → uncertain / observation_conflict. Never writes.
 */
export async function readCoherentPublicationState(
  options: ReadCoherentPublicationStateOptions
): Promise<CoherentPublicationState> {
  const first = await options.readOnce();
  const second = await options.readOnce();
  if (sameObservation(first, second)) {
    return {
      observation: second,
      related: classifyRelatedPublication(second, options),
      conflict: false
    };
  }
  const third = await options.readOnce();
  if (sameObservation(second, third)) {
    return {
      observation: third,
      related: classifyRelatedPublication(third, options),
      conflict: false
    };
  }
  return {
    observation: third,
    related: { status: "uncertain", reason: "observation_conflict" },
    conflict: true
  };
}

function isReadableFailureReason(reason: string): boolean {
  return (
    reason === "baseline_unreadable" ||
    reason === "state_io_error" ||
    reason === "state_file_invalid" ||
    reason === "baseline_changed_during_read"
  );
}

function canSafelyAdviseSync(
  observation: PublicationObservationSnapshot,
  related: RelatedPublicationObservation,
  capabilities: GuidanceCapabilities
): boolean {
  if (!capabilities.canAdviseManualSync) return false;
  if (observation.readFailure) return false;
  if (observation.recoveryRequired) return false;
  if (related.status === "active" || related.status === "uncertain") return false;
  // Failed terminal and unsettled writes are never first-time sync.
  if (related.status === "terminal_unproven") return false;
  if (observation.verdict.state !== "unavailable") return false;
  if (isReadableFailureReason(observation.verdict.reason)) return false;
  return true;
}

function redactRelated(
  related: RelatedPublicationObservation,
  capabilities: GuidanceCapabilities,
  guidanceVersion: NegotiatedGuidanceVersion
): DetailPublicationGuidanceUnavailable["related"] | undefined {
  if (guidanceVersion !== 2) return undefined;
  if (related.status === "none") return undefined;
  if (related.status === "active") {
    if (!capabilities.canViewReleaseDetails) return { status: "active" };
    return {
      status: "active",
      releaseId: related.releaseId,
      ...(related.phase ? { phase: related.phase } : {})
    };
  }
  if (related.status === "uncertain") {
    return { status: "uncertain", reason: related.reason };
  }
  return {
    status: "terminal_unproven",
    recoveryOpen: related.recoveryOpen,
    ...(capabilities.canViewReleaseDetails && related.releaseId
      ? { releaseId: related.releaseId }
      : {})
  };
}

/**
 * Pure decision from an already-classified coherent observation.
 * Safe to unit-test without filesystem.
 */
export function decideDetailPublicationGuidance(input: {
  guidanceVersion: unknown;
  observation: PublicationObservationSnapshot;
  related: RelatedPublicationObservation;
  capabilities?: Partial<GuidanceCapabilities>;
  /** When coherent reread still diverges — never trust the last snapshot alone. */
  conflict?: boolean;
}): DetailPublicationGuidancePayload {
  const guidanceVersion = negotiateGuidanceVersion(input.guidanceVersion);
  const capabilities = resolveCapabilities(input.capabilities);
  const { observation, related } = input;
  const verdict = observation.verdict;

  const observationConflict =
    input.conflict === true ||
    (related.status === "uncertain" && related.reason === "observation_conflict");

  // Conflict takes priority over a fleeting proven (or active) last read.
  if (observationConflict) {
    const reason =
      verdict.state === "unavailable" ? verdict.reason : "baseline_changed_during_read";
    const base: DetailPublicationGuidanceUnavailable = {
      guidanceVersion,
      state: "unavailable",
      reason,
      ...(verdict.state === "unavailable" && verdict.observedGeneration !== undefined
        ? { observedGeneration: verdict.observedGeneration }
        : {}),
      hint: VERIFY_HINT
    };
    const relatedPublic = redactRelated(
      { status: "uncertain", reason: "observation_conflict" },
      capabilities,
      guidanceVersion
    );
    if (relatedPublic) base.related = relatedPublic;
    return base;
  }

  if (verdict.state === "proven") {
    return {
      guidanceVersion,
      state: "proven",
      generation: verdict.generation
    };
  }

  const base: DetailPublicationGuidanceUnavailable = {
    guidanceVersion,
    state: "unavailable",
    reason: verdict.reason,
    ...(verdict.observedGeneration !== undefined
      ? { observedGeneration: verdict.observedGeneration }
      : {}),
    hint: LEGACY_SYNC_HINT
  };

  const relatedPublic = redactRelated(related, capabilities, guidanceVersion);
  if (relatedPublic) base.related = relatedPublic;

  if (related.status === "active") {
    const canUseManagementStatusAction =
      capabilities.canViewReleaseDetails || capabilities.canAdviseManualSync;
    if (guidanceVersion === 2 && canUseManagementStatusAction) {
      base.action = "check_release_status";
      base.hint = ACTIVE_RELEASE_HINT;
      return base;
    }
    // Legacy or weak principal: omit unreachable admin action; keep wait via related.
    delete base.action;
    base.hint = canUseManagementStatusAction ? ACTIVE_RELEASE_HINT : WEAK_ACTIVE_WAIT_HINT;
    return base;
  }

  if (related.status === "uncertain" || isReadableFailureReason(verdict.reason)) {
    delete base.action;
    base.hint = VERIFY_HINT;
    return base;
  }

  if (
    related.status === "terminal_unproven" ||
    observation.recoveryRequired
  ) {
    // Unsettled write (recoveryOpen) and lock-bound failed terminal both hand off.
    // Do not advise ordinary sync; first-time sync only when related.status === "none".
    delete base.action;
    base.hint = OPS_HANDOFF_HINT;
    return base;
  }

  if (canSafelyAdviseSync(observation, related, capabilities)) {
    base.action = "run_sync_index";
    base.hint = LEGACY_SYNC_HINT;
    return base;
  }

  delete base.action;
  base.hint = capabilities.canAdviseManualSync ? VERIFY_HINT : WEAK_PERM_HINT;
  return base;
}

export type ReadDetailPublicationGuidanceOptions = {
  projectRoot?: string;
  guidanceVersion?: unknown;
  scope?: PublicationScope;
  capabilities?: Partial<GuidanceCapabilities>;
  /** Injectable coherent reader for tests / alternate stores. */
  readOnce?: () => Promise<PublicationObservationSnapshot>;
  nowMs?: number;
  staleAfterMs?: number;
};

/**
 * Read proof + coordination once. ENOENT remains "none" via the underlying
 * readers; any other lock/sidecar/recovery error is recorded as readFailure
 * (never coerced to null/[]/false — that would advise sync on corrupt state).
 * Error text is never copied into the snapshot or guidance payload.
 */
async function defaultReadOnce(projectRoot: string): Promise<PublicationObservationSnapshot> {
  const verdict = await readPublishAuthority(projectRoot);
  const failures: PublicationReadFailure[] = [];

  let lock: PublishLockHolder | null = null;
  try {
    lock = await readPublishCoordinatorLock(projectRoot);
  } catch {
    failures.push("lock");
  }

  let releases: SemanticAssetReleaseRecord[] = [];
  try {
    // readSidecar (inside) returns [] only on ENOENT; corrupt JSON throws.
    releases = await readAllSemanticAssetReleaseRecords(projectRoot);
  } catch {
    failures.push("releases");
  }

  let recoveryRequired = false;
  try {
    recoveryRequired = await isRecoveryRequired(projectRoot);
  } catch {
    failures.push("recovery");
  }

  let readFailure: PublicationReadFailure | undefined;
  if (failures.length === 1) readFailure = failures[0];
  else if (failures.length > 1) readFailure = "mixed";

  return {
    verdict,
    lock,
    releases,
    recoveryRequired,
    ...(readFailure ? { readFailure } : {})
  };
}

/**
 * Management / MCP entry: coherent read + decide. Read-only.
 *
 * Limits for follow-on wiring:
 * - Does not authorize the caller; callers must enforce object ACL first.
 * - Does not mutate recovery / query guards; MCP must keep original denials.
 * - `related` details are capability-gated; weak principals never see release ids.
 * - `action` is advisory only; clients must not auto-trigger writes from it.
 */
export async function readDetailPublicationGuidance(
  options: ReadDetailPublicationGuidanceOptions
): Promise<DetailPublicationGuidancePayload> {
  const readOnce =
    options.readOnce ??
    (options.projectRoot
      ? () => defaultReadOnce(options.projectRoot!)
      : null);
  if (!readOnce) {
    throw new Error("readDetailPublicationGuidance requires projectRoot or readOnce");
  }

  const coherent = await readCoherentPublicationState({
    readOnce,
    scope: options.scope,
    nowMs: options.nowMs,
    staleAfterMs: options.staleAfterMs
  });

  return decideDetailPublicationGuidance({
    guidanceVersion: options.guidanceVersion,
    observation: coherent.observation,
    related: coherent.related,
    capabilities: options.capabilities,
    conflict: coherent.conflict
  });
}

/**
 * Project management guidance into the MCP-facing advice shape for a later
 * detail-recovery / mcp-proxy wire-up. Does not alter recovery enums.
 */
export function mcpPublicationAdviceFromGuidance(
  guidance: DetailPublicationGuidancePayload
): {
  publicationState: "proven" | "unavailable";
  reason?: string;
  /** User may resend after conditions restore — never means auto-poll. */
  retryable: boolean;
  waitForPublication: boolean;
  adviseSync: boolean;
  hint?: string;
  phase: "planning";
  executionStatus: "not_executed";
} {
  if (guidance.state === "proven") {
    return {
      publicationState: "proven",
      retryable: false,
      waitForPublication: false,
      adviseSync: false,
      phase: "planning",
      executionStatus: "not_executed"
    };
  }
  // Wait may be signaled without the management-only check_release_status action
  // (weak principals keep related.status=active but omit unreachable admin actions).
  const waitForPublication =
    guidance.action === "check_release_status" ||
    (guidance.state === "unavailable" && guidance.related?.status === "active");
  const adviseSync = guidance.action === "run_sync_index";
  return {
    publicationState: "unavailable",
    reason: guidance.reason,
    retryable: waitForPublication || adviseSync,
    waitForPublication,
    adviseSync,
    hint: guidance.hint,
    phase: "planning",
    executionStatus: "not_executed"
  };
}

/**
 * Strip internal fields for the HTTP management envelope (REQ-0225 shape +
 * optional v2 fields). Proven stays byte-compatible with the frozen sample.
 */
export function toPublishAuthorityHttpData(
  guidance: DetailPublicationGuidancePayload
): Record<string, unknown> {
  if (guidance.state === "proven") {
    return { state: "proven", generation: guidance.generation };
  }
  const data: Record<string, unknown> = {
    state: "unavailable",
    reason: guidance.reason,
    hint: guidance.hint
  };
  if (guidance.observedGeneration !== undefined) {
    data.observedGeneration = guidance.observedGeneration;
  }
  if (guidance.action !== undefined) {
    data.action = guidance.action;
  }
  if (guidance.guidanceVersion === 2) {
    data.guidanceVersion = 2;
    if (guidance.related) data.related = guidance.related;
  }
  return data;
}
