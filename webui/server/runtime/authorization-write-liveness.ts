/**
 * REQ-0143 cross-module contract. Workers call these functions and do not
 * change their signatures. Scope is the v1.0 spec only.
 *
 * Edit PATCH sequence for role/agent updates:
 * authorize → sync claim → one candidate ticket → prepare outside the lock →
 * publish window → recheck permit → intent+guard → activate → commit → terminal.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";

export const ACCESS_WRITE_BUSY_CODE = "ACCESS_WRITE_BUSY";
export const ACCESS_WRITE_PREPARATION_LIMIT_CODE = "ACCESS_WRITE_PREPARATION_LIMIT";
export const ACCESS_WRITE_PREPARATION_TIMEOUT_CODE = "ACCESS_WRITE_PREPARATION_TIMEOUT";
export const RACS_OPERATION_IN_PROGRESS_CODE = "RACS_OPERATION_IN_PROGRESS";
export const ACCESS_WRITE_RETRY_AFTER_SECONDS = 5;
export const ACCESS_WRITE_BUSY_MESSAGE = "当前有配置正在保存，你的修改已保留。";
export const ACCESS_WRITE_PREPARATION_LIMIT_MESSAGE = "本次变更未能受理。请缩小单次变更或检查运行环境。";
export const ACCESS_WRITE_PREPARATION_TIMEOUT_MESSAGE = "角色权限编译与校验耗时过长，本次未保存。你的修改已保留，可直接重试。";
export const CANDIDATE_MEMORY_BUDGET_BYTES = 128 * 1024 * 1024;
export const CANDIDATE_WAIT_BUDGET_MS = 15_000;
export const LOCK_WAIT_BUDGET_MS = 15_000;
export const DEFAULT_PREPARATION_WALL_BUDGET_MS = 45_000;
export const MIN_PREPARATION_WALL_BUDGET_MS = 5_000;
export const MAX_PREPARATION_WALL_BUDGET_MS = 300_000;
export const ACCESS_WRITE_SETTLE_BUDGET_MS = 60_000;
export const COMPILE_SLICE_MAX_MS = 100;
export const COMPILE_DIAGNOSTIC_TOTAL_MS = 500;
export const POLICY_PREPARE_WAIT_MS = 1_500;
export const REPLACE_WINDOW_MS = 30 * 60 * 1000;
export const REPLACE_MAX_ATTEMPTS = 3;
export const LIVENESS_SAMPLE_INTERVAL_MS = 2_000;
export const LIVENESS_SAMPLE_BUDGET_MS = 1_000;
export const STALL_INTERVALS = 3;
export const GUARD_SCHEMA_VERSION = "awl-guard-v1";

export function preparationWallBudgetMsFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.LUCY_ACCESS_WRITE_PREPARE_BUDGET_MS;
  if (raw === undefined || raw.trim() === "") return DEFAULT_PREPARATION_WALL_BUDGET_MS;
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) {
    const parsed = Number(trimmed);
    if (
      Number.isSafeInteger(parsed) &&
      parsed >= MIN_PREPARATION_WALL_BUDGET_MS &&
      parsed <= MAX_PREPARATION_WALL_BUDGET_MS
    ) {
      return parsed;
    }
  }
  console.warn(
    `[access-write-config] invalid LUCY_ACCESS_WRITE_PREPARE_BUDGET_MS=${JSON.stringify(trimmed)} fallback=${DEFAULT_PREPARATION_WALL_BUDGET_MS}`
  );
  return DEFAULT_PREPARATION_WALL_BUDGET_MS;
}

export const POLICY_SCOPE_UNVERIFIED = { reason: "policy_scope_unverified", retryable: true as const };
export const POLICY_RUNTIME_PREPARING = { reason: "policy_runtime_preparing", retryable: true as const };

export type EditWriteAction = "edit" | "create" | "copy" | "delete" | "row_policy_template" | "token";

/** Only the two edit PATCH routes, including legacy payloads, use the new busy mapping. */
export function useAccessWriteBusyMapping(input: {
  kind: "role_policy_save" | "agent_save";
  action: EditWriteAction;
}): boolean {
  return (input.kind === "role_policy_save" || input.kind === "agent_save") && input.action === "edit";
}

export type PublicBusyHolder = { kind: string; acquiredAt: string; phase?: string; lockAgeMs?: number };

export function publicBusyHolder(holder: {
  kind: string;
  acquiredAt: string;
  phase?: string;
  lockAgeMs?: number;
  operationId?: string;
  pid?: number;
  validationId?: string;
  releaseId?: string;
} | null): PublicBusyHolder | null {
  if (!holder) return null;
  const acquiredMs = Date.parse(holder.acquiredAt);
  const computedAgeMs = Number.isFinite(acquiredMs) ? Math.max(0, Date.now() - acquiredMs) : undefined;
  const lockAgeMs = typeof holder.lockAgeMs === "number" && Number.isFinite(holder.lockAgeMs)
    ? Math.max(0, Math.round(holder.lockAgeMs))
    : computedAgeMs;
  return {
    kind: holder.kind,
    acquiredAt: holder.acquiredAt,
    ...(holder.phase ? { phase: holder.phase } : {}),
    ...(lockAgeMs !== undefined ? { lockAgeMs } : {})
  };
}

export type AccessWriteBusyReason =
  | "lock_held"
  | "connection_fence_busy"
  | "admission_capacity_exhausted"
  | "candidate_rebuild_exhausted";

export type AccessWriteRefusal = {
  statusCode: 409 | 504;
  retryAfterSeconds: number;
  headers?: Record<string, string>;
  body: {
    ok: false;
    error: {
      code:
        | typeof ACCESS_WRITE_BUSY_CODE
        | typeof ACCESS_WRITE_PREPARATION_LIMIT_CODE
        | typeof ACCESS_WRITE_PREPARATION_TIMEOUT_CODE
        | typeof RACS_OPERATION_IN_PROGRESS_CODE;
      message: string;
      detail?:
        | { admitted: false; retryAfterSeconds: number; holder: PublicBusyHolder | null; reason?: AccessWriteBusyReason }
        | { phase: "candidate_prepare"; elapsedMs: number; budgetMs: number; retryable: true; holder: null };
      data?: {
        operationId: string;
        status: "pending";
        durable: boolean;
        auditId?: number;
        racsReplay?: true;
      };
    };
  };
};

export function accessWriteBusyRefusal(
  holder: Parameters<typeof publicBusyHolder>[0],
  reason?: AccessWriteBusyReason
): AccessWriteRefusal {
  return {
    statusCode: 409,
    retryAfterSeconds: ACCESS_WRITE_RETRY_AFTER_SECONDS,
    body: {
      ok: false,
      error: {
        code: ACCESS_WRITE_BUSY_CODE,
        message: ACCESS_WRITE_BUSY_MESSAGE,
        detail: {
          admitted: false,
          retryAfterSeconds: ACCESS_WRITE_RETRY_AFTER_SECONDS,
          holder: publicBusyHolder(holder),
          ...(reason ? { reason } : {})
        }
      }
    }
  };
}

export function accessWritePreparationTimeoutRefusal(input: {
  elapsedMs: number;
  budgetMs: number;
}): AccessWriteRefusal {
  return {
    statusCode: 504,
    retryAfterSeconds: ACCESS_WRITE_RETRY_AFTER_SECONDS,
    headers: {
      "Cache-Control": "no-store",
      "X-Lucy-Error-Code": ACCESS_WRITE_PREPARATION_TIMEOUT_CODE
    },
    body: {
      ok: false,
      error: {
        code: ACCESS_WRITE_PREPARATION_TIMEOUT_CODE,
        message: ACCESS_WRITE_PREPARATION_TIMEOUT_MESSAGE,
        detail: {
          phase: "candidate_prepare",
          elapsedMs: Math.max(0, Math.round(input.elapsedMs)),
          budgetMs: input.budgetMs,
          retryable: true,
          holder: null
        }
      }
    }
  };
}

export function accessWritePreparationLimitRefusal(): AccessWriteRefusal {
  return {
    statusCode: 409,
    retryAfterSeconds: ACCESS_WRITE_RETRY_AFTER_SECONDS,
    body: {
      ok: false,
      error: {
        code: ACCESS_WRITE_PREPARATION_LIMIT_CODE,
        message: ACCESS_WRITE_PREPARATION_LIMIT_MESSAGE,
        detail: { admitted: false, retryAfterSeconds: ACCESS_WRITE_RETRY_AFTER_SECONDS, holder: null }
      }
    }
  };
}

export type InFlightClaim = {
  operationId: string;
  accountUid: string | null;
  actorId: string;
  objectKind: "role" | "agent";
  objectId: string;
  action: string;
  requestDigest: string;
};

export type InFlightClaimResult =
  | { kind: "claimed"; claim: InFlightClaim }
  | { kind: "in_progress"; claim: InFlightClaim }
  | { kind: "actor_mismatch" }
  | { kind: "payload_mismatch" };

const inflight = new Map<string, InFlightClaim>();

function sameClaim(left: InFlightClaim, right: InFlightClaim): boolean {
  return left.accountUid === right.accountUid
    && left.actorId === right.actorId
    && left.objectKind === right.objectKind
    && left.objectId === right.objectId
    && left.action === right.action
    && left.requestDigest === right.requestDigest;
}

/** Synchronous in-process claim. Call before preparation and before the publish queue. */
export function claimInFlight(claim: InFlightClaim): InFlightClaimResult {
  const existing = inflight.get(claim.operationId);
  if (!existing) {
    inflight.set(claim.operationId, claim);
    return { kind: "claimed", claim };
  }
  if (existing.accountUid !== claim.accountUid || existing.actorId !== claim.actorId) return { kind: "actor_mismatch" };
  if (!sameClaim(existing, claim)) return { kind: "payload_mismatch" };
  return { kind: "in_progress", claim: existing };
}

export function readInFlight(operationId: string): InFlightClaim | null {
  return inflight.get(operationId) ?? null;
}

export function releaseInFlight(operationId: string): void {
  inflight.delete(operationId);
}

export function inFlightStatusView(claim: InFlightClaim): {
  operationId: string;
  outcome: "unknown";
  disclosure: "request_in_flight";
  durable: false;
} {
  return { operationId: claim.operationId, outcome: "unknown", disclosure: "request_in_flight", durable: false };
}

export function inFlightReplayRefusal(claim: InFlightClaim): AccessWriteRefusal {
  return {
    statusCode: 409,
    retryAfterSeconds: ACCESS_WRITE_RETRY_AFTER_SECONDS,
    body: {
      ok: false,
      error: {
        code: RACS_OPERATION_IN_PROGRESS_CODE,
        message: ACCESS_WRITE_BUSY_MESSAGE,
        data: { operationId: claim.operationId, status: "pending", durable: false }
      }
    }
  };
}

export function durablePendingReplayRefusal(input: { operationId: string; auditId: number }): AccessWriteRefusal {
  return {
    statusCode: 409,
    retryAfterSeconds: ACCESS_WRITE_RETRY_AFTER_SECONDS,
    body: {
      ok: false,
      error: {
        code: RACS_OPERATION_IN_PROGRESS_CODE,
        message: ACCESS_WRITE_BUSY_MESSAGE,
        data: {
          operationId: input.operationId,
          auditId: input.auditId,
          racsReplay: true,
          status: "pending",
          durable: true
        }
      }
    }
  };
}

export type DependencyFingerprint = {
  defaultsDigest: string;
  referencedTemplateDigest: string;
  catalogEnabledTablesDigest: string;
  toolClassificationVersion: string;
  sharedInputDigest: string;
  globalPermissionGeneration: number;
};

export function dependencyFingerprintMatches(left: DependencyFingerprint, right: DependencyFingerprint): boolean {
  return left.defaultsDigest === right.defaultsDigest
    && left.referencedTemplateDigest === right.referencedTemplateDigest
    && left.catalogEnabledTablesDigest === right.catalogEnabledTablesDigest
    && left.toolClassificationVersion === right.toolClassificationVersion
    && left.sharedInputDigest === right.sharedInputDigest;
}

export class AccessWriteCandidateChangedError extends Error {
  constructor() {
    super("access_write_candidate_dependencies_changed");
  }
}

export type CandidateMemoryEstimate = {
  capabilityEntries: number;
  indexBytes: number;
  bufferBytes: number;
  estimatedBytes: number;
};

export function candidateWithinBudget(estimate: CandidateMemoryEstimate): boolean {
  return estimate.estimatedBytes <= CANDIDATE_MEMORY_BUDGET_BYTES
    && estimate.estimatedBytes >= estimate.indexBytes + estimate.bufferBytes;
}

export type StoredRoleArtifact<T = unknown> = { roleId: string; inputDigest: string; artifact: T };

export type OutOfSlotCandidate = {
  operationId: string;
  deadlineAtMs: number;
  fingerprint: DependencyFingerprint;
  memory: CandidateMemoryEstimate;
  artifacts: StoredRoleArtifact[];
  rebuilds: number;
};

export function createRoleCompileMemo<T>(): {
  get(roleId: string, inputDigest: string): T | undefined;
  set(roleId: string, inputDigest: string, value: T): void;
  compileCount(): number;
} {
  const store = new Map<string, T>();
  return {
    get(roleId, inputDigest) { return store.get(`${roleId}\n${inputDigest}`); },
    set(roleId, inputDigest, value) { store.set(`${roleId}\n${inputDigest}`, value); },
    compileCount() { return store.size; }
  };
}

type Ticket = {
  deadlineAtMs: number;
  holderOperationId: string | null;
  waiterOperationId: string | null;
  candidate: OutOfSlotCandidate | null;
};

let ticket: Ticket | null = null;
const candidateContext = new AsyncLocalStorage<string>();

export function withAccessWriteCandidate<T>(operationId: string, fn: () => Promise<T>): Promise<T> {
  return candidateContext.run(operationId, fn);
}

export function currentAccessWriteCandidateOperationId(): string | undefined {
  return candidateContext.getStore();
}

export type TicketReservation =
  | { ok: true; role: "holder" | "waiter"; deadlineAtMs: number }
  | { ok: false; refusal: AccessWriteRefusal };

export function reserveCandidateTicket(
  operationId: string,
  nowMs: number,
  budgetMs = preparationWallBudgetMsFromEnv()
): TicketReservation {
  if (!ticket) {
    ticket = { deadlineAtMs: nowMs + budgetMs, holderOperationId: operationId, waiterOperationId: null, candidate: null };
    return { ok: true, role: "holder", deadlineAtMs: ticket.deadlineAtMs };
  }
  if (ticket.holderOperationId === operationId) return { ok: true, role: "holder", deadlineAtMs: ticket.deadlineAtMs };
  if (ticket.waiterOperationId === operationId) return { ok: true, role: "waiter", deadlineAtMs: ticket.deadlineAtMs };
  if (ticket.holderOperationId === null) {
    ticket.holderOperationId = operationId;
    return { ok: true, role: "holder", deadlineAtMs: ticket.deadlineAtMs };
  }
  if (ticket.waiterOperationId === null) {
    ticket.waiterOperationId = operationId;
    return { ok: true, role: "waiter", deadlineAtMs: nowMs + budgetMs };
  }
  return { ok: false, refusal: accessWriteBusyRefusal(null, "admission_capacity_exhausted") };
}

export function currentCandidate(): OutOfSlotCandidate | null {
  return ticket?.candidate ?? null;
}

export function rememberRoleArtifact<T>(operationId: string, record: StoredRoleArtifact<T>): void {
  const candidate = ticket?.candidate;
  if (!candidate || candidate.operationId !== operationId) return;
  const index = candidate.artifacts.findIndex((item) => item.roleId === record.roleId && item.inputDigest === record.inputDigest);
  if (index >= 0) candidate.artifacts[index] = record;
  else candidate.artifacts.push(record);
}

export function lookupRoleArtifact<T>(operationId: string, roleId: string, inputDigest: string): T | null {
  const candidate = ticket?.candidate;
  if (!candidate || candidate.operationId !== operationId) return null;
  const found = candidate.artifacts.find((item) => item.roleId === roleId && item.inputDigest === inputDigest);
  return (found?.artifact as T | undefined) ?? null;
}

export function storeCandidate(input: {
  operationId: string;
  fingerprint: DependencyFingerprint;
  memory: CandidateMemoryEstimate;
}): { ok: true; candidate: OutOfSlotCandidate } | { ok: false; refusal: AccessWriteRefusal } {
  if (!ticket || ticket.holderOperationId !== input.operationId) {
    return { ok: false, refusal: accessWriteBusyRefusal(null, "admission_capacity_exhausted") };
  }
  if (!candidateWithinBudget(input.memory)) {
    releaseCandidateHolder(input.operationId);
    return { ok: false, refusal: accessWritePreparationLimitRefusal() };
  }
  const candidate: OutOfSlotCandidate = {
    operationId: input.operationId,
    deadlineAtMs: ticket.deadlineAtMs,
    fingerprint: input.fingerprint,
    memory: input.memory,
    artifacts: ticket.candidate?.operationId === input.operationId ? ticket.candidate.artifacts : [],
    rebuilds: ticket.candidate?.operationId === input.operationId ? ticket.candidate.rebuilds : 0
  };
  ticket.candidate = candidate;
  return { ok: true, candidate };
}

/** At most one rebuild inside the original absolute deadline. Caller must release the slot first. */
export function allowCandidateRebuild(operationId: string, nowMs: number): { ok: true; deadlineAtMs: number } | { ok: false; refusal: AccessWriteRefusal } {
  if (!ticket) return { ok: false, refusal: accessWriteBusyRefusal(null, "candidate_rebuild_exhausted") };
  const candidate = ticket.candidate;
  if (!candidate || candidate.operationId !== operationId) return { ok: false, refusal: accessWriteBusyRefusal(null, "candidate_rebuild_exhausted") };
  if (nowMs > candidate.deadlineAtMs || candidate.rebuilds >= 1) return { ok: false, refusal: accessWriteBusyRefusal(null, "candidate_rebuild_exhausted") };
  candidate.rebuilds += 1;
  candidate.artifacts = [];
  return { ok: true, deadlineAtMs: candidate.deadlineAtMs };
}

export function releaseCandidateHolder(operationId: string): void {
  if (!ticket) return;
  if (ticket.holderOperationId === operationId) ticket.holderOperationId = null;
  if (ticket.waiterOperationId === operationId) ticket.waiterOperationId = null;
  if (ticket.candidate?.operationId === operationId && ticket.holderOperationId === null) ticket.candidate = null;
  if (ticket.holderOperationId === null && ticket.waiterOperationId === null) ticket = null;
}

export function compileDiagnosticDue(input: { sliceOverrun: boolean; totalCompileMs: number }): boolean {
  return input.sliceOverrun || input.totalCompileMs >= COMPILE_DIAGNOSTIC_TOTAL_MS;
}

export type AuthorizationRef = {
  subjectId: string;
  tool: string;
  sourceKey: string;
  rowGrantRef: string;
  effect?: "revoke" | "unverified";
};

export type NarrowingGuard = {
  schemaVersion: typeof GUARD_SCHEMA_VERSION;
  operationId: string;
  writerGeneration: number;
  versionRef: string;
  policyRef: string;
  effect: "revoke" | "unverified";
  affected: AuthorizationRef[];
  /** Canonical sources whose catalog is changing for every subject. */
  catalogSourceKeys?: string[];
  tokenHashes?: string[];
  revokedSubjects?: string[];
  unverifiedSubjects?: string[];
  allUnverified?: boolean;
};

const guards = new Map<string, NarrowingGuard>();

export function putNarrowingGuard(guard: NarrowingGuard): void {
  guards.set(guard.operationId, guard);
}

export function activeNarrowingGuards(): readonly NarrowingGuard[] {
  return [...guards.values()];
}

export function releaseNarrowingGuard(operationId: string, writerGeneration: number): boolean {
  const current = guards.get(operationId);
  if (!current || current.writerGeneration !== writerGeneration) return false;
  guards.delete(operationId);
  return true;
}

export function guardMatches(guard: NarrowingGuard, ref: AuthorizationRef): boolean {
  return guard.catalogSourceKeys?.includes(ref.sourceKey) === true ||
    guard.affected.some((item) => item.subjectId === ref.subjectId
      && item.tool === ref.tool
      && item.sourceKey === ref.sourceKey
      && item.rowGrantRef === ref.rowGrantRef);
}

export function admissionAgainstGuard(
  guard: NarrowingGuard, subjectId: string, tokenHash: string, refs: readonly AuthorizationRef[], checksCatalogScope = true
): "allow" | "revoke" | "unverified" {
  if (guard.tokenHashes?.includes(tokenHash) || guard.revokedSubjects?.includes(subjectId)) return "revoke";
  let unverified = Boolean(guard.allUnverified || guard.unverifiedSubjects?.includes(subjectId));
  const catalogSourceKeys = guard.catalogSourceKeys;
  if (checksCatalogScope && catalogSourceKeys?.length) {
    if (refs.some((ref) => catalogSourceKeys.includes(ref.sourceKey))) {
      if (guard.effect === "revoke") return "revoke";
      unverified = true;
    }
    if (refs.length === 0 || refs.some((ref) => ref.sourceKey === "*")) unverified = true;
  }
  for (const affected of guard.affected) {
    if (affected.subjectId !== subjectId) continue;
    if (refs.length === 0) unverified = true;
    for (const ref of refs) {
      if (ref.tool !== affected.tool) continue;
      if (affected.sourceKey === "*" || (ref.sourceKey === affected.sourceKey && ref.rowGrantRef === affected.rowGrantRef)) {
        if ((affected.effect ?? guard.effect) === "revoke") return "revoke";
        unverified = true;
      } else if (ref.sourceKey === "*") {
        unverified = true;
      }
    }
  }
  return unverified ? "unverified" : "allow";
}

export function admissionAgainstGuards(ref: AuthorizationRef): "allow" | "revoke" | "unverified" {
  const results = [...guards.values()].map((guard) => admissionAgainstGuard(guard, ref.subjectId, "", [ref]));
  if (results.includes("revoke")) return "revoke";
  return results.includes("unverified") ? "unverified" : "allow";
}

export type WriterPermit = { pid: number; startedAtMs: number; writerGeneration: number };

let processStartedAtMs = Date.now();
let writerSequence = 0;
let activePermit: WriterPermit | null = null;
let admittedWriteDeadline: number | null = null;
const writerContext = new AsyncLocalStorage<WriterPermit>();
let webuiReadyForSupervisor = false;
let webuiReplacementRequested = false;

export function markWebuiReadyForSupervisor(): void {
  webuiReadyForSupervisor = true;
}

export function requestWebuiReplacement(): void {
  webuiReplacementRequested = true;
}
let processGenerationOverride: number | null = null;

export function processIdentity(): { pid: number; startedAtMs: number } {
  return { pid: process.pid, startedAtMs: processStartedAtMs };
}

export function processGeneration(): number {
  if (processGenerationOverride !== null) return processGenerationOverride;
  const raw = Number(process.env.LUCY_WEBUI_PROCESS_GENERATION);
  return Number.isInteger(raw) && raw > 0 ? raw : 1;
}

export function setProcessGenerationForTests(value: number | null): void {
  processGenerationOverride = value;
}

export function issueWriterPermit(): WriterPermit {
  if (activePermit) throw new Error("previous_access_write_still_active");
  writerSequence += 1;
  activePermit = { pid: process.pid, startedAtMs: processStartedAtMs, writerGeneration: writerSequence };
  admittedWriteDeadline = null;
  return activePermit;
}

export function withWriterPermit<T>(permit: WriterPermit, fn: () => Promise<T>): Promise<T> {
  return writerContext.run(permit, fn);
}

export function noteAdmittedWriteProgress(): void {
  const permit = writerContext.getStore();
  if (admittedWriteDeadline !== null && permit && writerPermitStillValid(permit)) {
    advanceChannelProgress("accessWrite");
  }
}

export function markWriterAdmitted(permit: WriterPermit): void {
  if (!writerPermitStillValid(permit)) throw new Error("writer_permit_invalid");
  admittedWriteDeadline = performance.now() + ACCESS_WRITE_SETTLE_BUDGET_MS;
  advanceChannelProgress("accessWrite");
}

export function writerOverdue(): boolean {
  return admittedWriteDeadline !== null && performance.now() >= admittedWriteDeadline;
}

export function writerPermitStillValid(permit: WriterPermit): boolean {
  return activePermit !== null
    && permit.pid === activePermit.pid
    && permit.startedAtMs === activePermit.startedAtMs
    && permit.writerGeneration === activePermit.writerGeneration;
}

export function writerSlotReusable(): boolean {
  return activePermit === null;
}

/** Retire only when the caller still holds the active permit. An uncertain effect keeps the slot. */
export function retireWriterPermit(permit: WriterPermit): boolean {
  if (!writerPermitStillValid(permit)) return false;
  activePermit = null;
  admittedWriteDeadline = null;
  return true;
}

export type ChannelName = "accessWrite" | "governanceRead" | "mcp";
export type ChannelSample = { progress: number; demandPending: boolean };
export type LivenessProgressSample = {
  processGeneration: number;
  writerGeneration: number;
  /** True only while an issued writer permit is still active. Slot waits are not admitted. */
  writeAdmitted: boolean;
  writeOverdue?: boolean;
  startupReady?: boolean;
  replacementRequested?: boolean;
  accessWrite: ChannelSample;
  governanceRead: ChannelSample;
  mcp: ChannelSample;
};

const channels: Record<ChannelName, ChannelSample> = {
  accessWrite: { progress: 0, demandPending: false },
  governanceRead: { progress: 0, demandPending: false },
  mcp: { progress: 0, demandPending: false }
};

export function setChannelDemand(channel: ChannelName, demandPending: boolean): void {
  channels[channel].demandPending = demandPending;
}

/** Real slice or phase movement only. Heartbeats, slot waits, probes and errors must not call this. */
export function advanceChannelProgress(channel: ChannelName): number {
  channels[channel].progress += 1;
  return channels[channel].progress;
}

export function readLivenessProgress(): LivenessProgressSample {
  return {
    processGeneration: processGeneration(),
    writerGeneration: writerSequence,
    writeAdmitted: admittedWriteDeadline !== null,
    writeOverdue: writerOverdue(),
    startupReady: webuiReadyForSupervisor,
    replacementRequested: webuiReplacementRequested,
    accessWrite: { ...channels.accessWrite },
    governanceRead: { ...channels.governanceRead },
    mcp: { ...channels.mcp }
  };
}

export type BusinessStallSample = {
  schedulable: boolean;
  writeAdmitted: boolean;
  governanceDemand: boolean;
  mcpDemand: boolean;
  accessWriteProgress: number;
  governanceProgress: number;
  mcpProgress: number;
  processGeneration: number;
  writerGeneration: number;
  upstreamSupportsLocalFault: boolean;
};

/** One complete sample interval with no real progress. Generation changes reset the baseline. */
export function businessStallInterval(previous: BusinessStallSample, current: BusinessStallSample): boolean {
  if (!previous.schedulable || !previous.writeAdmitted || !previous.governanceDemand || !previous.mcpDemand) return false;
  if (!current.schedulable || !current.writeAdmitted || !current.governanceDemand || !current.mcpDemand) return false;
  if (!current.upstreamSupportsLocalFault) return false;
  if (previous.processGeneration !== current.processGeneration || previous.writerGeneration !== current.writerGeneration) return false;
  return previous.accessWriteProgress === current.accessWriteProgress
    && previous.governanceProgress === current.governanceProgress
    && previous.mcpProgress === current.mcpProgress;
}

export function stallConfirmed(intervals: readonly boolean[]): boolean {
  return intervals.length >= STALL_INTERVALS && intervals.slice(-STALL_INTERVALS).every(Boolean);
}

/** Main loop lost: three full intervals whose independent schedule probe did not finish. */
export function eventLoopUnschedulableConfirmed(probeFinished: readonly boolean[]): boolean {
  return probeFinished.length >= STALL_INTERVALS && probeFinished.slice(-STALL_INTERVALS).every((finished) => !finished);
}

export type ReplaceBudgetState = {
  attempts: number[];
  lastPid: number | null;
  lastReason: string | null;
  nextAllowedAtMs: number | null;
};

export function emptyReplaceBudget(): ReplaceBudgetState {
  return { attempts: [], lastPid: null, lastReason: null, nextAllowedAtMs: null };
}

export function recordReplaceAttempt(state: ReplaceBudgetState, nowMs: number, meta: { pid: number; reason: string }): {
  state: ReplaceBudgetState;
  allowed: boolean;
} {
  const attempts = state.attempts.filter((ts) => nowMs - ts < REPLACE_WINDOW_MS);
  if (attempts.length >= REPLACE_MAX_ATTEMPTS) {
    const nextAllowedAtMs = Math.min(...attempts) + REPLACE_WINDOW_MS;
    return {
      allowed: false,
      state: { attempts, lastPid: state.lastPid, lastReason: state.lastReason, nextAllowedAtMs }
    };
  }
  attempts.push(nowMs);
  return {
    allowed: true,
    state: { attempts, lastPid: meta.pid, lastReason: meta.reason, nextAllowedAtMs: null }
  };
}

export function replaceBudgetPath(projectRoot: string): string {
  return path.join(projectRoot, ".ktx-ui", "webui-replace-budget.json");
}

export async function loadReplaceBudget(projectRoot: string): Promise<ReplaceBudgetState> {
  try {
    const parsed = JSON.parse(await readFile(replaceBudgetPath(projectRoot), "utf8")) as ReplaceBudgetState;
    return {
      attempts: Array.isArray(parsed.attempts) ? parsed.attempts.filter((item) => typeof item === "number") : [],
      lastPid: typeof parsed.lastPid === "number" ? parsed.lastPid : null,
      lastReason: typeof parsed.lastReason === "string" ? parsed.lastReason : null,
      nextAllowedAtMs: typeof parsed.nextAllowedAtMs === "number" ? parsed.nextAllowedAtMs : null
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyReplaceBudget();
    throw error;
  }
}

export async function saveReplaceBudget(projectRoot: string, state: ReplaceBudgetState): Promise<void> {
  const file = replaceBudgetPath(projectRoot);
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(state)}\n`, { mode: 0o600 });
  await rename(tmp, file);
}

export async function commitReplaceAttempt(projectRoot: string, nowMs: number, meta: { pid: number; reason: string }): Promise<{
  allowed: boolean;
  state: ReplaceBudgetState;
}> {
  const next = recordReplaceAttempt(await loadReplaceBudget(projectRoot), nowMs, meta);
  await saveReplaceBudget(projectRoot, next.state);
  return next;
}

export function resetAuthorizationWriteLivenessForTests(): void {
  inflight.clear();
  guards.clear();
  ticket = null;
  writerSequence = 0;
  activePermit = null;
  admittedWriteDeadline = null;
  webuiReadyForSupervisor = false;
  webuiReplacementRequested = false;
  processStartedAtMs = Date.now();
  processGenerationOverride = null;
  channels.accessWrite = { progress: 0, demandPending: false };
  channels.governanceRead = { progress: 0, demandPending: false };
  channels.mcp = { progress: 0, demandPending: false };
}
