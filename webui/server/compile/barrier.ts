/**
 * REQ-0377 T4 — compile send barrier, immutable request snapshot and the
 * split+WAL PREPARE/COMMIT member ACK coordinator.
 *
 * Single-process guarantees:
 *  - every controlled write path calls `notifyCompileDependencyChanging` (via
 *    the T3 invalidation registry) SYNCHRONOUSLY before the change is visible;
 *  - the barrier registers a hook on that registry, bumps the monotonic
 *    generation sequence, marks affected sources `changing`, and cancels
 *    matching in-flight compile requests synchronously;
 *  - `captureImmutableSnapshot` reads all dependencies asynchronously and then
 *    verifies the sequence did not change during the read;
 *  - `attachRequestBarrier` binds principal / credential / grant / source to
 *    the active request registry and exposes `assertPreQueue`,
 *    `assertPreSpawn` and the synchronous `assertFinalSendSync`.
 *
 * Split+WAL guarantees:
 *  - a single writer freezes the active sender member set and broadcasts
 *    `PREPARE(seq)` with a persistent monotonic sequence; every active sender
 *    synchronously closes compile admission and ACKs before a durable commit
 *    may proceed;
 *  - `COMMIT(commitSeq)` causes senders to reload and ACK before reopening;
 *  - a missing ACK / timeout never commits; a sender missing an ACK must be
 *    confirmed isolated/stopped before removal;
 *  - a new sender must sync to durable state before registering;
 *  - control-plane outage / restart keeps compile closed until recovered from
 *    the durable latest generation (a timeout never implies success);
 *  - when split mode is configured without an open, verified coordinator,
 *    compile stays closed (`compile_unavailable`) while ordinary queries are
 *    untouched.
 */
import { randomUUID } from "node:crypto";
import {
  getCompileInvalidationSequence,
  registerCompileInvalidationHook,
  type CompileInvalidationEvent,
  type CompileSourceRef
} from "./invalidation.js";
import { COMPILE_EVIDENCE_MAX_AGE_MS } from "./evidence.js";
import type { CompileDecisionReason } from "./constants.js";
import type { CompileSemanticSource, VerifiedCompileRouting } from "./planner.js";
import type { CompileBaseTableEvidence } from "../object-types-sidecar.js";
import type { CompileDisclosableRowPredicate } from "./disclosure.js";
import type { QueryLimitPolicy } from "../proxy/query-limit-policy.js";
import type { RestrictedDialect } from "./dialect-ast.js";

// ─── Snapshot types ──────────────────────────────────────────────────────────

export interface CompileSnapshotContext {
  principalId: string;
  credentialId: string;
  connectionId: string;
  sourceName: string;
  traceId: string;
}

export interface CompileSnapshotDependencyState {
  bootEpoch?: string;
  credentialActive: boolean;
  credentialExpiresAt?: number;
  grantRevision: string;
  sourceDefinitionDigest: string;
  semanticVersion: string;
  rowPolicyDigest: string;
  evidenceSyncSeq: number;
  evidenceObservedAt: number;
  roleIds: readonly string[];
  compileGrantRef: string;
  physicalTable: string;
  dialect: string;
  permissionSnapshotHash?: string;
  sessionMode?: string;
  candidateDialect?: RestrictedDialect;
  maxSqlBytes?: number;
  literalPolicy?: { allowEmbeddedQuote?: boolean };
  partitionGovernance?: { allowed: boolean; reason?: string };
  systemPredicates?: readonly import("./planner.js").CompileSystemPredicateInput[];
}

export interface CompileSnapshotLoadResult {
  ok: true;
  state: CompileSnapshotDependencyState;
  source: CompileSemanticSource;
  routing: VerifiedCompileRouting;
  evidence: CompileBaseTableEvidence;
  rowPredicate: CompileDisclosableRowPredicate;
  limitPolicy: QueryLimitPolicy;
}

export type CompileSnapshotLoaderResult =
  | CompileSnapshotLoadResult
  | { ok: false; reason: CompileDecisionReason; detail: string };

export type CompileSnapshotLoader = (
  context: CompileSnapshotContext
) => Promise<CompileSnapshotLoaderResult>;

export interface CompileRequestSnapshot extends Readonly<CompileSnapshotContext> {
  readonly bootEpoch: string;
  readonly sourceKey: string;
  readonly credentialActive: boolean;
  readonly credentialExpiresAt?: number;
  readonly grantRevision: string;
  readonly sourceDefinitionDigest: string;
  readonly semanticVersion: string;
  readonly rowPolicyDigest: string;
  readonly evidenceSyncSeq: number;
  readonly evidenceObservedAt: number;
  readonly invalidationSeq: number;
  readonly publishGeneration: number;
  readonly capturedAt: number;
  readonly roleIds: readonly string[];
  readonly compileGrantRef: string;
  readonly physicalTable: string;
  readonly dialect: string;
  readonly permissionSnapshotHash?: string;
  readonly sessionMode?: string;
  readonly candidateDialect?: RestrictedDialect;
  readonly maxSqlBytes?: number;
  readonly literalPolicy?: { allowEmbeddedQuote?: boolean };
  readonly partitionGovernance?: { allowed: boolean; reason?: string };
  readonly systemPredicates?: readonly import("./planner.js").CompileSystemPredicateInput[];
  readonly source: CompileSemanticSource;
  readonly routing: VerifiedCompileRouting;
  readonly evidence: CompileBaseTableEvidence;
  readonly rowPredicate: CompileDisclosableRowPredicate;
  readonly limitPolicy: QueryLimitPolicy;
}

export type CompileBarrierCheck =
  | { allowed: true }
  | {
      allowed: false;
      reason: CompileDecisionReason;
      detail: string;
      discardSql?: boolean;
    };

export type SendAdmissionDecision = "allow" | "revoke" | "unverified" | "missing";

export interface CompileSnapshotCaptureInput extends CompileSnapshotContext {
  loader?: CompileSnapshotLoader;
  signal?: AbortSignal;
  nowMs?: number;
}

export type CompileSnapshotCaptureResult =
  | { ok: true; snapshot: CompileRequestSnapshot }
  | { ok: false; reason: CompileDecisionReason; detail: string };

export function compileBarrierSourceKey(connectionId: string, sourceName: string): string {
  return `${connectionId.trim()}::${sourceName.trim()}`;
}

function normalizeEventSources(sources: readonly CompileSourceRef[] | undefined): string[] {
  const out: string[] = [];
  for (const source of sources ?? []) {
    const key = compileBarrierSourceKey(source.connectionId, source.sourceName);
    if (!out.includes(key)) out.push(key);
  }
  return out;
}

// ─── Active request handle ───────────────────────────────────────────────────

export interface CompileRequestBarrier {
  readonly snapshot: CompileRequestSnapshot;
  readonly signal: AbortSignal;
  isAborted(): boolean;
  isReleased(): boolean;
  abort(detail?: string): void;
  notifyDisconnect(): void;
  assertPreQueue(nowMs?: number): CompileBarrierCheck;
  assertPreSpawn(nowMs?: number): CompileBarrierCheck;
  /**
   * Synchronous final send gate. MUST be called synchronously immediately
   * before writing the frozen response bytes, with zero `await` between this
   * call and the underlying `writeHead`/`write`/`end`.
   */
  assertFinalSendSync(nowMs: number, sendAdmission: SendAdmissionDecision): CompileBarrierCheck;
  release(): void;
}

interface ActiveRequestState {
  snapshot: CompileRequestSnapshot;
  controller: AbortController;
  cancelled: boolean;
  cancelDetail?: string;
  released: boolean;
  onRevoked?: () => void;
}

class ActiveCompileRequest implements CompileRequestBarrier {
  constructor(
    private readonly barrier: CompileSendBarrier,
    private readonly state: ActiveRequestState
  ) {}

  get snapshot(): CompileRequestSnapshot {
    return this.state.snapshot;
  }

  get signal(): AbortSignal {
    return this.state.controller.signal;
  }

  isAborted(): boolean {
    return this.state.cancelled || this.state.controller.signal.aborted;
  }

  isReleased(): boolean {
    return this.state.released;
  }

  abort(detail = "compile_canceled"): void {
    if (this.state.cancelled) return;
    this.state.cancelled = true;
    this.state.cancelDetail = detail;
    try {
      this.state.controller.abort(detail);
    } catch {
      // ignore
    }
    try {
      this.state.onRevoked?.();
    } catch {
      // callback errors must never break the barrier
    }
  }

  notifyDisconnect(): void {
    this.abort("compile_disconnected");
  }

  assertPreQueue(nowMs?: number): CompileBarrierCheck {
    return this.barrier.checkSnapshot(this.state, nowMs ?? this.barrier.now(), "pre_queue");
  }

  assertPreSpawn(nowMs?: number): CompileBarrierCheck {
    return this.barrier.checkSnapshot(this.state, nowMs ?? this.barrier.now(), "pre_spawn");
  }

  assertFinalSendSync(nowMs: number, sendAdmission: SendAdmissionDecision): CompileBarrierCheck {
    if (sendAdmission !== "allow") {
      if (sendAdmission === "revoke") {
        return {
          allowed: false,
          reason: "tool_forbidden",
          detail: "send_admission_revoked",
          discardSql: true
        };
      }
      return {
        allowed: false,
        reason: "compile_unavailable",
        detail: sendAdmission === "unverified" ? "send_admission_unverified" : "send_admission_missing",
        discardSql: true
      };
    }
    return this.barrier.checkSnapshot(this.state, nowMs, "final_send");
  }

  release(): void {
    if (this.state.released) return;
    this.state.released = true;
    this.barrier.unregisterActive(this.state);
  }
}

// ─── Single-process send barrier ─────────────────────────────────────────────

export type CompileBarrierStatus = "cold_starting" | "ready" | "rebuilding" | "closed";

export interface CompileSendBarrierOptions {
  bootEpoch?: string;
  now?: () => number;
  /**
   * False makes the barrier start in `cold_starting` (compile refused until
   * `markReady()`). Defaults to true for normal startup.
   */
  initiallyReady?: boolean;
  /** Automatically attach to the invalidation registry (default true). */
  autoWireInvalidation?: boolean;
  mode?: "single" | "split";
  splitCoordinator?: CompileSplitBarrierCoordinator;
  semanticVersion?: string;
  evidenceMaxAgeMs?: number;
  /** Optional default snapshot loader used when capture input omits one. */
  loader?: CompileSnapshotLoader;
}

export class CompileSendBarrier {
  readonly bootEpoch: string;
  private readonly nowFn: () => number;
  private readonly mode: "single" | "split";
  private readonly splitCoordinator?: CompileSplitBarrierCoordinator;
  private readonly evidenceMaxAgeMs: number;

  private status: CompileBarrierStatus;
  private streamHealthy = true;
  private writerKnown = true;
  private outOfOrder = false;
  private invalidationSeq = 0;
  private generationSeq = 0;
  private publishGeneration = 0;
  private globalAllSeq = 0;
  private readonly sourceSeq = new Map<string, number>();
  private readonly sourceStatus = new Map<string, "ready" | "changing">();
  private currentSemanticVersion?: string;
  private readonly defaultLoader?: CompileSnapshotLoader;
  private readonly active = new Set<ActiveRequestState>();
  private readonly unregisterInvalidation?: () => void;

  constructor(options: CompileSendBarrierOptions = {}) {
    this.bootEpoch = options.bootEpoch ?? `boot-${randomUUID()}`;
    this.nowFn = options.now ?? Date.now;
    this.mode = options.mode ?? "single";
    this.splitCoordinator = options.splitCoordinator;
    this.evidenceMaxAgeMs = options.evidenceMaxAgeMs ?? COMPILE_EVIDENCE_MAX_AGE_MS;
    this.defaultLoader = options.loader;
    this.status = options.initiallyReady === false ? "cold_starting" : "ready";
    this.invalidationSeq = getCompileInvalidationSequence();
    if (options.semanticVersion !== undefined) this.currentSemanticVersion = options.semanticVersion;
    if (options.autoWireInvalidation !== false) {
      this.unregisterInvalidation = registerCompileInvalidationHook((event) => {
        this.handleInvalidationEvent(event);
      });
    }
  }

  now(): number {
    return this.nowFn();
  }

  dispose(): void {
    this.unregisterInvalidation?.();
    this.cancelAll("compile_barrier_disposed");
  }

  // ── State mutations ──────────────────────────────────────────────────────

  markColdStarting(): void {
    this.status = "cold_starting";
  }

  markReady(): void {
    if (this.status === "cold_starting" || this.status === "rebuilding") this.status = "ready";
  }

  markRebuilding(rebuilding: boolean): void {
    if (rebuilding) {
      if (this.status !== "closed" && this.status !== "cold_starting") this.status = "rebuilding";
    } else if (this.status === "rebuilding") {
      this.status = "ready";
    }
  }

  markClosed(reason?: string): void {
    this.status = "closed";
    if (reason) this.cancelAll(reason);
  }

  setStreamHealthy(healthy: boolean): void {
    this.streamHealthy = healthy;
    if (!healthy) this.cancelAll("compile_stream_broken");
  }

  setWriterKnown(known: boolean): void {
    this.writerKnown = known;
    if (!known) this.cancelAll("compile_unknown_writer");
  }

  setOutOfOrder(outOfOrder: boolean): void {
    this.outOfOrder = outOfOrder;
    if (outOfOrder) this.cancelAll("compile_out_of_order");
  }

  /** Update the known current semantic publish version (monotonic check optional). */
  setSemanticVersion(version: string): void {
    this.currentSemanticVersion = version;
    this.publishGeneration += 1;
  }

  /**
   * Broadcast a semantic-version transition (including description-only or
   * unrelated publishes). In-flight compiles may return `compile_stale` and
   * retry without re-signing; source confirmations remain governed by the
   * invalidation registry.
   */
  notifySemanticVersionChanging(version: string, reason = "semantic_publish"): void {
    this.currentSemanticVersion = version;
    this.generationSeq += 1;
    this.publishGeneration += 1;
    this.invalidationSeq = Math.max(this.invalidationSeq, getCompileInvalidationSequence());
    for (const state of [...this.active]) {
      this.cancelState(state, `${reason}:compile_stale`);
    }
  }

  /**
   * Synchronous write barrier for scopes that do not go through the
   * invalidation registry (e.g. an unknown-scope writer). Marks affected
   * sources changing, bumps the monotonic sequence and cancels active compiles.
   */
  notifyDependencyChanging(input: {
    reason: string;
    sources?: readonly CompileSourceRef[];
    allSources?: boolean;
    sequence?: number;
  }): number {
    const sequence = input.sequence ?? this.invalidationSeq + 1;
    this.applyInvalidation({
      sequence,
      sources: input.sources ?? [],
      allSources: input.allSources === true,
      reason: input.reason
    });
    return sequence;
  }

  private handleInvalidationEvent(event: CompileInvalidationEvent): void {
    this.applyInvalidation({
      sequence: event.sequence,
      sources: event.sources,
      allSources: event.allSources,
      reason: event.reason,
      kind: event.kind
    });
  }

  private applyInvalidation(input: {
    sequence: number;
    sources: readonly CompileSourceRef[];
    allSources: boolean;
    reason: string;
    kind?: string;
  }): void {
    this.invalidationSeq = Math.max(this.invalidationSeq, input.sequence);
    this.generationSeq += 1;
    const sourceKeys = normalizeEventSources(input.sources);
    const sourceScopedEvent = !input.allSources && sourceKeys.length > 0;
    const generationOnlyEvent = !input.allSources && sourceKeys.length === 0;

    if (input.kind === "semantic_publish" || input.kind === "semantic_restore" || generationOnlyEvent) {
      this.publishGeneration += 1;
      // The published version changed; the next snapshot capture establishes
      // the new current semantic version (in-flight snapshots compare via
      // `publishGeneration` and return compile_stale).
      this.currentSemanticVersion = undefined;
    }
    if (generationOnlyEvent) {
      // Unrelated / description-only publish: no source fact changed, but the
      // published semantic version moved. In-flight compiles become stale and
      // may retry without re-signing.
      this.generationSeq += 1;
      for (const state of [...this.active]) {
        this.cancelState(state, `${input.reason}:compile_stale`);
      }
      return;
    }
    if (input.allSources || sourceKeys.length === 0) {
      this.globalAllSeq = Math.max(this.globalAllSeq, input.sequence);
      for (const state of [...this.active]) {
        this.cancelState(state, `${input.reason}:compile_revoked`);
      }
      return;
    }
    if (sourceScopedEvent) {
      for (const key of sourceKeys) {
        this.sourceSeq.set(key, Math.max(this.sourceSeq.get(key) ?? 0, input.sequence));
        this.sourceStatus.set(key, "changing");
      }
      for (const state of [...this.active]) {
        if (sourceKeys.includes(state.snapshot.sourceKey)) {
          this.cancelState(state, `${input.reason}:compile_revoked`);
        }
      }
    }
  }

  private cancelState(state: ActiveRequestState, detail: string): void {
    if (state.released || state.cancelled) return;
    state.cancelled = true;
    state.cancelDetail = detail;
    try {
      state.controller.abort(detail);
    } catch {
      // ignore
    }
    try {
      state.onRevoked?.();
    } catch {
      // ignore
    }
  }

  cancelAll(detail = "compile_barrier_closed"): void {
    for (const state of [...this.active]) this.cancelState(state, detail);
  }

  unregisterActive(state: ActiveRequestState): void {
    this.active.delete(state);
  }

  activeCount(): number {
    let count = 0;
    for (const state of this.active) {
      if (!state.released) count += 1;
    }
    return count;
  }

  /** Mark a source's rebuild complete (reopens a `changing` marker). */
  markSourceReady(connectionId: string, sourceName: string): void {
    this.sourceStatus.set(compileBarrierSourceKey(connectionId, sourceName), "ready");
  }

  effectiveSourceSequence(sourceKey: string): number {
    return Math.max(this.globalAllSeq, this.sourceSeq.get(sourceKey) ?? 0);
  }

  sourceState(sourceKey: string): "ready" | "changing" {
    return this.sourceStatus.get(sourceKey) ?? "ready";
  }

  getStatus(): CompileBarrierStatus {
    return this.status;
  }

  getInvalidationSequence(): number {
    return this.invalidationSeq;
  }

  getGenerationSequence(): number {
    return this.generationSeq;
  }

  getPublishGeneration(): number {
    return this.publishGeneration;
  }

  getSemanticVersion(): string | undefined {
    return this.currentSemanticVersion;
  }

  snapshotState(): {
    bootEpoch: string;
    status: CompileBarrierStatus;
    invalidationSeq: number;
    generationSeq: number;
    publishGeneration: number;
    globalAllSeq: number;
    active: number;
    streamHealthy: boolean;
    writerKnown: boolean;
    outOfOrder: boolean;
    semanticVersion?: string;
    splitMode: boolean;
    splitOpen: boolean;
  } {
    return {
      bootEpoch: this.bootEpoch,
      status: this.status,
      invalidationSeq: this.invalidationSeq,
      generationSeq: this.generationSeq,
      publishGeneration: this.publishGeneration,
      globalAllSeq: this.globalAllSeq,
      active: this.activeCount(),
      streamHealthy: this.streamHealthy,
      writerKnown: this.writerKnown,
      outOfOrder: this.outOfOrder,
      ...(this.currentSemanticVersion !== undefined ? { semanticVersion: this.currentSemanticVersion } : {}),
      splitMode: this.mode === "split",
      splitOpen: this.splitModeOpen()
    };
  }

  private splitModeOpen(): boolean {
    if (this.mode !== "split") return true;
    return Boolean(this.splitCoordinator && this.splitCoordinator.isOpen());
  }

  /** Common admission validity for capture and pre-queue/pre-spawn. */
  private checkBarrierAvailability(): CompileBarrierCheck {
    if (this.status === "cold_starting") {
      return { allowed: false, reason: "compile_unavailable", detail: "compile_barrier_cold_starting" };
    }
    if (this.status === "closed") {
      return { allowed: false, reason: "compile_unavailable", detail: "compile_barrier_closed" };
    }
    if (this.status === "rebuilding") {
      return { allowed: false, reason: "compile_unavailable", detail: "compile_barrier_rebuilding" };
    }
    if (!this.streamHealthy) {
      return { allowed: false, reason: "compile_unavailable", detail: "compile_stream_broken" };
    }
    if (!this.writerKnown) {
      return { allowed: false, reason: "compile_unavailable", detail: "compile_unknown_writer" };
    }
    if (this.outOfOrder) {
      return { allowed: false, reason: "compile_stale", detail: "compile_out_of_order" };
    }
    if (!this.splitModeOpen()) {
      return { allowed: false, reason: "compile_unavailable", detail: "compile_split_coordinator_closed" };
    }
    return { allowed: true };
  }

  /** Check a live request against the current barrier/snapshot state. */
  checkSnapshot(
    state: ActiveRequestState,
    nowMs: number,
    stage: "pre_queue" | "pre_spawn" | "final_send"
  ): CompileBarrierCheck {
    if (state.released) {
      return { allowed: false, reason: "compile_unavailable", detail: "compile_request_released", discardSql: true };
    }
    if (state.cancelled) {
      const detail = state.cancelDetail ?? "compile_canceled";
      const reason: CompileDecisionReason = detail.includes("compile_revoked") || detail.includes("tool_forbidden")
        ? "tool_forbidden"
        : detail.includes("compile_stale") || detail.includes("out_of_order")
          ? "compile_stale"
          : "compile_unavailable";
      return { allowed: false, reason, detail, discardSql: true };
    }
    const availability = this.checkBarrierAvailability();
    if (!availability.allowed) return { ...availability, discardSql: true };

    const snapshot = state.snapshot;
    if (snapshot.bootEpoch !== this.bootEpoch) {
      return { allowed: false, reason: "compile_stale", detail: "compile_boot_epoch_changed", discardSql: true };
    }
    if (!snapshot.credentialActive) {
      return { allowed: false, reason: "tool_forbidden", detail: "credential_inactive", discardSql: true };
    }
    if (!Number.isFinite(nowMs)) {
      return { allowed: false, reason: "compile_unavailable", detail: "compile_clock_invalid", discardSql: true };
    }
    if (snapshot.credentialExpiresAt !== undefined && nowMs >= snapshot.credentialExpiresAt) {
      return { allowed: false, reason: "tool_forbidden", detail: "credential_expired", discardSql: true };
    }
    const evidenceAgeMs = nowMs - snapshot.evidenceObservedAt;
    if (!Number.isFinite(evidenceAgeMs) || evidenceAgeMs < 0) {
      return { allowed: false, reason: "compile_unavailable", detail: "evidence_observed_in_future", discardSql: true };
    }
    if (evidenceAgeMs >= this.evidenceMaxAgeMs) {
      return { allowed: false, reason: "compile_unavailable", detail: "evidence_expired", discardSql: true };
    }
    const effectiveSeq = this.effectiveSourceSequence(snapshot.sourceKey);
    if (snapshot.invalidationSeq !== effectiveSeq) {
      return { allowed: false, reason: "compile_stale", detail: "compile_dependency_changed", discardSql: true };
    }
    if (snapshot.publishGeneration !== this.publishGeneration) {
      return { allowed: false, reason: "compile_stale", detail: "compile_semantic_version_changed", discardSql: true };
    }
    if (
      this.currentSemanticVersion !== undefined &&
      snapshot.semanticVersion !== this.currentSemanticVersion
    ) {
      return { allowed: false, reason: "compile_stale", detail: "compile_semantic_version_changed", discardSql: true };
    }
    if (stage === "final_send") {
      // A source left in `changing` must not release SQL.
      if (this.sourceState(snapshot.sourceKey) === "changing") {
        return { allowed: false, reason: "compile_stale", detail: "compile_dependency_changing", discardSql: true };
      }
    }
    return { allowed: true };
  }

  /**
   * Capture an immutable snapshot: read all dependencies asynchronously and
   * verify the monotonic sequence did not change across the read.
   */
  async captureImmutableSnapshot(
    input: CompileSnapshotCaptureInput
  ): Promise<CompileSnapshotCaptureResult> {
    const availability = this.checkBarrierAvailability();
    if (!availability.allowed) {
      return { ok: false, reason: availability.reason, detail: availability.detail };
    }
    const sourceKey = compileBarrierSourceKey(input.connectionId, input.sourceName);
    const sourceSeqBefore = this.effectiveSourceSequence(sourceKey);
    const publishBefore = this.publishGeneration;
    const generationBefore = this.generationSeq;
    const statusBefore = this.status;
    const bootBefore = this.bootEpoch;

    if (input.signal?.aborted) {
      return { ok: false, reason: "compile_unavailable", detail: "compile_canceled" };
    }

    const loader = input.loader ?? this.defaultLoader;
    if (!loader) {
      return { ok: false, reason: "compile_unavailable", detail: "compile_snapshot_loader_missing" };
    }
    let loaded: CompileSnapshotLoaderResult;
    try {
      loaded = await loader({
        principalId: input.principalId,
        credentialId: input.credentialId,
        connectionId: input.connectionId,
        sourceName: input.sourceName,
        traceId: input.traceId
      });
    } catch {
      return { ok: false, reason: "compile_unavailable", detail: "compile_snapshot_load_failed" };
    }

    if (!loaded.ok) {
      return { ok: false, reason: loaded.reason, detail: loaded.detail };
    }
    if (input.signal?.aborted) {
      return { ok: false, reason: "compile_unavailable", detail: "compile_canceled" };
    }
    const afterAvailability = this.checkBarrierAvailability();
    if (!afterAvailability.allowed) {
      return { ok: false, reason: afterAvailability.reason, detail: afterAvailability.detail };
    }
    const sourceSeqAfter = this.effectiveSourceSequence(sourceKey);
    if (
      sourceSeqAfter !== sourceSeqBefore ||
      this.publishGeneration !== publishBefore ||
      this.generationSeq !== generationBefore ||
      this.status !== statusBefore ||
      this.bootEpoch !== bootBefore
    ) {
      return { ok: false, reason: "compile_stale", detail: "compile_snapshot_sequence_changed" };
    }

    const state = loaded.state;
    const snapshot: CompileRequestSnapshot = Object.freeze({
      principalId: input.principalId,
      credentialId: input.credentialId,
      connectionId: input.connectionId,
      sourceName: input.sourceName,
      traceId: input.traceId,
      sourceKey,
      bootEpoch: state.bootEpoch ?? this.bootEpoch,
      credentialActive: state.credentialActive,
      ...(state.credentialExpiresAt !== undefined ? { credentialExpiresAt: state.credentialExpiresAt } : {}),
      grantRevision: state.grantRevision,
      sourceDefinitionDigest: state.sourceDefinitionDigest,
      semanticVersion: state.semanticVersion,
      rowPolicyDigest: state.rowPolicyDigest,
      evidenceSyncSeq: state.evidenceSyncSeq,
      evidenceObservedAt: state.evidenceObservedAt,
      invalidationSeq: sourceSeqAfter,
      publishGeneration: this.publishGeneration,
      capturedAt: this.nowFn(),
      roleIds: Object.freeze([...state.roleIds]),
      compileGrantRef: state.compileGrantRef,
      physicalTable: state.physicalTable,
      dialect: state.dialect,
      ...(state.permissionSnapshotHash !== undefined
        ? { permissionSnapshotHash: state.permissionSnapshotHash }
        : {}),
      ...(state.sessionMode !== undefined ? { sessionMode: state.sessionMode } : {}),
      ...(state.candidateDialect !== undefined ? { candidateDialect: state.candidateDialect } : {}),
      ...(state.maxSqlBytes !== undefined ? { maxSqlBytes: state.maxSqlBytes } : {}),
      ...(state.literalPolicy !== undefined ? { literalPolicy: state.literalPolicy } : {}),
      ...(state.partitionGovernance !== undefined
        ? { partitionGovernance: state.partitionGovernance }
        : {}),
      ...(state.systemPredicates !== undefined ? { systemPredicates: state.systemPredicates } : {}),
      source: loaded.source,
      routing: loaded.routing,
      evidence: loaded.evidence,
      rowPredicate: loaded.rowPredicate,
      limitPolicy: loaded.limitPolicy
    });
    if (this.currentSemanticVersion === undefined) {
      this.currentSemanticVersion = snapshot.semanticVersion;
    }
    if (this.sourceState(sourceKey) === "changing") {
      this.sourceStatus.set(sourceKey, "ready");
    }
    return { ok: true, snapshot };
  }

  /** Attach a captured snapshot to the active request registry. */
  attachRequestBarrier(
    snapshot: CompileRequestSnapshot,
    abortController: AbortController = new AbortController(),
    options: { onRevoked?: () => void } = {}
  ): CompileRequestBarrier {
    const state: ActiveRequestState = {
      snapshot,
      controller: abortController,
      cancelled: false,
      released: false,
      ...(options.onRevoked ? { onRevoked: options.onRevoked } : {})
    };
    this.active.add(state);
    return new ActiveCompileRequest(this, state);
  }
}

// ─── Split+WAL coordinator ───────────────────────────────────────────────────

export type SplitBarrierStateName = "open" | "prepared" | "committed" | "closed";

export interface SplitBarrierDurableState {
  version: 1;
  prepareSeq: number;
  commitSeq: number;
  generation: number;
  state: SplitBarrierStateName;
  reason?: string;
  updatedAt: string;
}

export interface SplitBarrierWal {
  load(): Promise<SplitBarrierDurableState | null>;
  persist(state: SplitBarrierDurableState): Promise<void>;
}

/** In-memory WAL used by unit tests and embedded single-process fixtures. */
export class InMemorySplitBarrierWal implements SplitBarrierWal {
  private record: SplitBarrierDurableState | null = null;
  public failLoad = false;
  public failPersist = false;
  public persistCount = 0;

  constructor(initial: SplitBarrierDurableState | null = null) {
    this.record = initial ? { ...initial } : null;
  }

  async load(): Promise<SplitBarrierDurableState | null> {
    if (this.failLoad) throw new Error("split_wal_load_failed");
    return this.record ? { ...this.record } : null;
  }

  async persist(state: SplitBarrierDurableState): Promise<void> {
    if (this.failPersist) throw new Error("split_wal_persist_failed");
    this.persistCount += 1;
    this.record = { ...state };
  }

  peek(): SplitBarrierDurableState | null {
    return this.record ? { ...this.record } : null;
  }
}

export interface SplitSenderMemberHooks {
  /** MUST synchronously close compile admission for this sender. */
  closeAdmission(): void;
  /** Called on PREPARE; resolve only after admission is closed and durable. */
  onPrepare(prepareSeq: number): void | Promise<void>;
  /** Called on COMMIT; reload durable snapshot and resolve only after reload. */
  onCommit(commitSeq: number, prepareSeq: number): void | Promise<void>;
  /** Called when a new sender registers; must sync to durable latest state. */
  onSync?: (current: { prepareSeq: number; commitSeq: number; generation: number }) => void | Promise<void>;
  /** Optional reopen hook called after COMMIT ACK completes. */
  onReopen?: (commitSeq: number) => void;
}

export interface SplitSenderMember {
  id: string;
  hooks: SplitSenderMemberHooks;
  state: "synced" | "prepared" | "committed" | "open" | "missing_ack";
  lastAckSeq: number;
  removed: boolean;
}

export interface SplitChangeResult {
  ok: boolean;
  prepareSeq?: number;
  commitSeq?: number;
  reason?: string;
  missingMembers?: string[];
  committed: boolean;
}

export interface CompileSplitBarrierCoordinatorOptions {
  wal: SplitBarrierWal;
  now?: () => number;
  /** Timeout for sender ACKs (default 1s). A timeout never commits. */
  ackTimeoutMs?: number;
  onAlert?: (alert: { type: string; detail: string; at: string }) => void;
}

export class CompileSplitBarrierCoordinator {
  private readonly wal: SplitBarrierWal;
  private readonly now: () => number;
  private readonly ackTimeoutMs: number;
  private readonly onAlert?: (alert: { type: string; detail: string; at: string }) => void;

  private verified = false;
  private open = false;
  private outage = false;
  private prepareSeq = 0;
  private commitSeq = 0;
  private generation = 0;
  private pendingPrepare: { prepareSeq: number; reason: string } | null = null;
  private readonly members = new Map<string, SplitSenderMember>();
  private changeInFlight = false;

  constructor(options: CompileSplitBarrierCoordinatorOptions) {
    this.wal = options.wal;
    this.now = options.now ?? Date.now;
    this.ackTimeoutMs = Math.max(1, options.ackTimeoutMs ?? 1_000);
    this.onAlert = options.onAlert;
  }

  isOpen(): boolean {
    return this.open && this.verified && !this.outage;
  }

  isVerified(): boolean {
    return this.verified && !this.outage;
  }

  getDurableSeq(): { prepareSeq: number; commitSeq: number; generation: number } {
    return { prepareSeq: this.prepareSeq, commitSeq: this.commitSeq, generation: this.generation };
  }

  activeMembers(): string[] {
    return [...this.members.values()]
      .filter((member) => !member.removed)
      .map((member) => member.id)
      .sort();
  }

  memberSnapshot(id: string): SplitSenderMember | undefined {
    const member = this.members.get(id);
    return member ? { ...member } : undefined;
  }

  private iso(): string {
    return new Date(this.now()).toISOString();
  }

  /**
   * Recover from durable WAL. A corrupt/unreadable WAL or an interrupted
   * (prepared) change keeps compile closed; a timeout never implies success.
   */
  async recover(): Promise<{ ok: boolean; state: SplitBarrierDurableState | null; reason?: string }> {
    let loaded: SplitBarrierDurableState | null;
    try {
      loaded = await this.wal.load();
    } catch {
      this.verified = false;
      this.open = false;
      this.alert("split_wal_unreadable", "durable split barrier state is unreadable");
      return { ok: false, state: null, reason: "split_wal_unreadable" };
    }
    if (!loaded || loaded.version !== 1) {
      this.verified = false;
      this.open = false;
      this.alert("split_wal_missing", "durable split barrier state is missing");
      return { ok: false, state: loaded, reason: "split_wal_missing" };
    }
    if (
      !Number.isSafeInteger(loaded.prepareSeq) ||
      !Number.isSafeInteger(loaded.commitSeq) ||
      !Number.isSafeInteger(loaded.generation) ||
      loaded.prepareSeq < 0 ||
      loaded.commitSeq < 0
    ) {
      this.verified = false;
      this.open = false;
      this.alert("split_wal_corrupt", "durable split barrier state is corrupt");
      return { ok: false, state: loaded, reason: "split_wal_corrupt" };
    }
    this.prepareSeq = Math.max(this.prepareSeq, loaded.prepareSeq);
    this.commitSeq = Math.max(this.commitSeq, loaded.commitSeq);
    this.generation = Math.max(this.generation, loaded.generation);
    this.outage = false;
    if (loaded.state === "open") {
      // Durable commit completed and reopened: safe to serve.
      this.verified = true;
      this.open = true;
      this.notifyMembersReopen();
      return { ok: true, state: loaded };
    }
    if (loaded.state === "prepared" || loaded.state === "committed") {
      // An interrupted change may not be assumed complete: stay closed until
      // an explicit recovery/controlled change proves the generation.
      this.verified = false;
      this.open = false;
      this.alert("split_recovery_required", `durable state is ${loaded.state}`);
      return { ok: false, state: loaded, reason: `split_recovery_required:${loaded.state}` };
    }
    this.verified = true;
    this.open = false;
    return { ok: true, state: loaded };
  }

  /** Boot/restart entry point: compile stays closed until `recover()` proves state. */
  markControlPlaneOutage(reason = "control_plane_unavailable"): void {
    this.outage = true;
    this.open = false;
    for (const member of this.members.values()) {
      if (member.removed) continue;
      try {
        member.hooks.closeAdmission();
      } catch {
        // ignore
      }
      member.state = "missing_ack";
    }
    this.alert("split_control_plane_outage", reason);
  }

  /** Restore after outage: must recover from durable generation, not timeout. */
  async recoverAfterOutage(): Promise<{ ok: boolean; reason?: string }> {
    const recovered = await this.recover();
    return recovered.ok ? { ok: true } : { ok: false, ...(recovered.reason ? { reason: recovered.reason } : {}) };
  }

  private notifyMembersReopen(): void {
    for (const member of this.members.values()) {
      if (member.removed) continue;
      member.state = "open";
      member.lastAckSeq = Math.max(member.lastAckSeq, this.commitSeq);
      try {
        member.hooks.onReopen?.(this.commitSeq);
      } catch {
        // reopen hook errors are isolated
      }
    }
  }

  /**
   * Register a sender member. A new sender MUST sync to durable latest state
   * before it joins the active member set.
   */
  async registerMember(id: string, hooks: SplitSenderMemberHooks): Promise<{ ok: boolean; reason?: string }> {
    if (!this.verified || this.outage) {
      return { ok: false, reason: "split_coordinator_unverified" };
    }
    if (this.changeInFlight || this.pendingPrepare) {
      return { ok: false, reason: "split_change_in_flight" };
    }
    hooks.closeAdmission();
    try {
      await hooks.onSync?.({
        prepareSeq: this.prepareSeq,
        commitSeq: this.commitSeq,
        generation: this.generation
      });
    } catch {
      return { ok: false, reason: "split_member_sync_failed" };
    }
    this.members.set(id, {
      id,
      hooks,
      state: "open",
      lastAckSeq: this.commitSeq,
      removed: false
    });
    if (this.open) {
      try {
        hooks.onReopen?.(this.commitSeq);
      } catch {
        // ignore
      }
    }
    return { ok: true };
  }

  /** Remove a member. A member with an unacknowledged PREPARE/COMMIT must be confirmed isolated/stopped first. */
  removeMember(id: string, options: { isolatedOrStopped?: boolean } = {}): { ok: boolean; reason?: string } {
    const member = this.members.get(id);
    if (!member || member.removed) return { ok: false, reason: "member_unknown" };
    if (member.state === "missing_ack" && options.isolatedOrStopped !== true) {
      return { ok: false, reason: "missing_ack_member_not_isolated" };
    }
    member.removed = true;
    this.members.delete(id);
    return { ok: true };
  }

  private alert(type: string, detail: string): void {
    try {
      this.onAlert?.({ type, detail, at: this.iso() });
    } catch {
      // ignore
    }
  }

  private async persist(state: SplitBarrierDurableState): Promise<boolean> {
    try {
      await this.wal.persist(state);
      return true;
    } catch {
      this.alert("split_wal_persist_failed", `failed to persist ${state.state}`);
      return false;
    }
  }

  private withTimeout<T>(promise: Promise<T>, label: string): Promise<{ ok: true; value: T } | { ok: false; reason: string }> {
    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve({ ok: false, reason: `ack_timeout:${label}` });
      }, this.ackTimeoutMs);
      timer.unref?.();
      Promise.resolve(promise).then(
        (value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({ ok: true, value });
        },
        () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({ ok: false, reason: `ack_failed:${label}` });
        }
      );
    });
  }

  /**
   * Phase 1 — freeze the active sender set, assign the persistent monotonic
   * PREPARE sequence, synchronously close every sender's compile admission,
   * and wait for ALL ACKs. Any missing ACK/timeout aborts the change and keeps
   * compile closed (no durable commit).
   */
  async prepareChange(input: {
    reason: string;
    apply?: () => Promise<unknown> | unknown;
  }): Promise<SplitChangeResult & { applyResult?: unknown }> {
    if (!this.isOpen()) return { ok: false, committed: false, reason: "coordinator_not_open" };
    if (this.changeInFlight || this.pendingPrepare) {
      return { ok: false, committed: false, reason: "split_change_in_flight" };
    }
    this.changeInFlight = true;
    // Close compile admission synchronously BEFORE any await; the PREPARE
    // broadcast below closes every member's own barrier synchronously too.
    this.open = false;
    const frozen = [...this.members.values()].filter((member) => !member.removed);
    const prepareSeq = Math.max(this.prepareSeq, this.commitSeq) + 1;
    this.prepareSeq = prepareSeq;
    this.generation += 1;

    // Persist the monotonic PREPARE intent first; a WAL failure aborts before
    // any sender is touched or any commit can proceed and compile stays closed.
    const persistedPrepare = await this.persist({
      version: 1,
      prepareSeq,
      commitSeq: this.commitSeq,
      generation: this.generation,
      state: "prepared",
      reason: input.reason,
      updatedAt: this.iso()
    });
    if (!persistedPrepare) {
      this.changeInFlight = false;
      this.open = false;
      return { ok: false, committed: false, reason: "split_wal_persist_failed", prepareSeq };
    }

    // Synchronously close admission for every frozen sender BEFORE any await.
    const ackPromises = frozen.map((member) => {
      member.state = "prepared";
      try {
        member.hooks.closeAdmission();
      } catch {
        // A sender whose close throws cannot be trusted to ACK below.
      }
      let ack: Promise<unknown>;
      try {
        ack = Promise.resolve(member.hooks.onPrepare(prepareSeq));
      } catch {
        ack = Promise.reject(new Error("prepare_ack_failed"));
      }
      return this.withTimeout(ack, member.id).then((result) => ({ member, result }));
    });

    const settled = await Promise.all(ackPromises);
    const missingMembers: string[] = [];
    for (const { member, result } of settled) {
      if (result.ok) {
        member.state = "prepared";
        member.lastAckSeq = prepareSeq;
      } else {
        member.state = "missing_ack";
        missingMembers.push(member.id);
      }
    }
    if (missingMembers.length > 0) {
      this.pendingPrepare = null;
      this.changeInFlight = false;
      this.open = false;
      this.alert("split_prepare_missing_ack", `missing ACK: ${missingMembers.join(",")}`);
      return {
        ok: false,
        committed: false,
        reason: "missing_ack",
        prepareSeq,
        missingMembers: missingMembers.sort()
      };
    }
    this.pendingPrepare = { prepareSeq, reason: input.reason };
    this.changeInFlight = false;
    return { ok: true, committed: false, prepareSeq };
  }

  /**
   * Phase 2 — after all PREPARE ACKs, run the durable change, persist the
   * COMMIT sequence, broadcast COMMIT(commitSeq) and wait for reload ACKs.
   * Only when every sender reloads and ACKs does the coordinator persist
   * `open` and reopen compile.
   */
  async commitPrepared(input: { apply?: () => Promise<unknown> | unknown } = {}): Promise<SplitCommitResult & { applyResult?: unknown }> {
    if (!this.pendingPrepare && !this.changeInFlight) {
      // Allow immediate apply-less commit only after a successful prepare.
      return { ok: false, committed: false, reason: "no_prepared_change" };
    }
    const pending = this.pendingPrepare;
    if (!pending) return { ok: false, committed: false, reason: "no_prepared_change" };
    this.changeInFlight = true;
    const commitSeq = Math.max(this.prepareSeq, this.commitSeq) + 1;
    let applyResult: unknown;
    try {
      applyResult = await input.apply?.();
    } catch {
      // Apply failed before durable commit: keep compile closed and report.
      this.changeInFlight = false;
      this.pendingPrepare = null;
      this.open = false;
      await this.persist({
        version: 1,
        prepareSeq: this.prepareSeq,
        commitSeq: this.commitSeq,
        generation: this.generation,
        state: "closed",
        reason: "apply_failed",
        updatedAt: this.iso()
      });
      return { ok: false, committed: false, reason: "apply_failed", prepareSeq: pending.prepareSeq };
    }
    this.commitSeq = commitSeq;
    const persistedCommit = await this.persist({
      version: 1,
      prepareSeq: pending.prepareSeq,
      commitSeq,
      generation: this.generation,
      state: "committed",
      reason: pending.reason,
      updatedAt: this.iso()
    });
    if (!persistedCommit) {
      this.changeInFlight = false;
      this.pendingPrepare = null;
      this.open = false;
      return { ok: false, committed: false, reason: "split_wal_persist_failed", prepareSeq: pending.prepareSeq, commitSeq };
    }

    const members = [...this.members.values()].filter((member) => !member.removed);
    const ackPromises = members.map((member) => {
      let ack: Promise<unknown>;
      try {
        ack = Promise.resolve(member.hooks.onCommit(commitSeq, pending.prepareSeq));
      } catch {
        ack = Promise.reject(new Error("commit_ack_failed"));
      }
      return this.withTimeout(ack, member.id).then((result) => ({ member, result }));
    });
    const settled = await Promise.all(ackPromises);
    const missingMembers: string[] = [];
    for (const { member, result } of settled) {
      if (result.ok) {
        member.state = "committed";
        member.lastAckSeq = commitSeq;
      } else {
        member.state = "missing_ack";
        missingMembers.push(member.id);
      }
    }
    this.pendingPrepare = null;
    this.changeInFlight = false;
    if (missingMembers.length > 0) {
      this.open = false;
      this.alert("split_commit_missing_ack", `missing ACK: ${missingMembers.join(",")}`);
      return {
        ok: false,
        committed: true,
        prepareSeq: pending.prepareSeq,
        commitSeq,
        reason: "missing_ack",
        missingMembers: missingMembers.sort(),
        applyResult
      };
    }
    const persistedOpen = await this.persist({
      version: 1,
      prepareSeq: pending.prepareSeq,
      commitSeq,
      generation: this.generation,
      state: "open",
      reason: pending.reason,
      updatedAt: this.iso()
    });
    if (!persistedOpen) {
      this.open = false;
      return { ok: false, committed: true, prepareSeq: pending.prepareSeq, commitSeq, reason: "split_wal_persist_failed", applyResult };
    }
    this.verified = true;
    this.open = true;
    for (const member of members) {
      member.state = "open";
      if (!missingMembers.includes(member.id)) {
        try {
          member.hooks.onReopen?.(commitSeq);
        } catch {
          // ignore
        }
      }
    }
    return {
      ok: true,
      committed: true,
      prepareSeq: pending.prepareSeq,
      commitSeq,
      applyResult
    };
  }

  /**
   * Reopen after a missing-ACK member has been confirmed isolated/stopped and
   * removed. Refuses while any unacknowledged member remains registered.
   */
  async reopenAfterIsolation(reason = "member_isolated"): Promise<{ ok: boolean; reason?: string }> {
    if (this.changeInFlight) return { ok: false, reason: "split_change_in_flight" };
    for (const member of this.members.values()) {
      if (!member.removed && member.state === "missing_ack") {
        return { ok: false, reason: "missing_ack_member_not_isolated" };
      }
    }
    if (!this.verified || this.outage) return { ok: false, reason: "split_coordinator_unverified" };
    const persisted = await this.persist({
      version: 1,
      prepareSeq: this.prepareSeq,
      commitSeq: this.commitSeq,
      generation: this.generation,
      state: "open",
      reason,
      updatedAt: this.iso()
    });
    if (!persisted) return { ok: false, reason: "split_wal_persist_failed" };
    this.open = true;
    this.pendingPrepare = null;
    for (const member of this.members.values()) {
      if (member.removed) continue;
      member.state = "open";
      member.lastAckSeq = Math.max(member.lastAckSeq, this.commitSeq);
      try {
        member.hooks.onReopen?.(this.commitSeq);
      } catch {
        // ignore
      }
    }
    return { ok: true };
  }

  /**
   * Convenience wrapper for a complete controlled write:
   * PREPARE → all ACK → apply + COMMIT → reload ACK → reopen.
   */
  async runControlledWrite<T>(input: {
    reason: string;
    apply: () => Promise<T> | T;
  }): Promise<
    | { ok: true; prepareSeq: number; commitSeq: number; value: T }
    | {
        ok: false;
        reason: string;
        committed: boolean;
        prepareSeq?: number;
        commitSeq?: number;
        missingMembers?: string[];
      }
  > {
    const prepared = await this.prepareChange({ reason: input.reason });
    if (!prepared.ok) {
      return {
        ok: false,
        reason: prepared.reason ?? "prepare_failed",
        committed: false,
        ...(prepared.prepareSeq !== undefined ? { prepareSeq: prepared.prepareSeq } : {}),
        ...(prepared.missingMembers ? { missingMembers: prepared.missingMembers } : {})
      };
    }
    const committed = await this.commitPrepared({ apply: input.apply });
    if (!committed.ok) {
      return {
        ok: false,
        reason: committed.reason ?? "commit_failed",
        committed: committed.committed,
        ...(committed.prepareSeq !== undefined ? { prepareSeq: committed.prepareSeq } : {}),
        ...(committed.commitSeq !== undefined ? { commitSeq: committed.commitSeq } : {}),
        ...(committed.missingMembers ? { missingMembers: committed.missingMembers } : {})
      };
    }
    return {
      ok: true,
      prepareSeq: committed.prepareSeq!,
      commitSeq: committed.commitSeq!,
      value: committed.applyResult as T
    };
  }
}

export interface SplitCommitResult extends SplitChangeResult {
  prepareSeq?: number;
  commitSeq?: number;
}

// ─── Default process-wide barrier ────────────────────────────────────────────

let defaultBarrier: CompileSendBarrier | undefined;
let defaultSplitCoordinator: CompileSplitBarrierCoordinator | undefined;

export function configureDefaultCompileBarrier(options: {
  barrier?: CompileSendBarrier;
  splitCoordinator?: CompileSplitBarrierCoordinator;
} = {}): CompileSendBarrier {
  if (options.splitCoordinator !== undefined) defaultSplitCoordinator = options.splitCoordinator;
  if (options.barrier) {
    defaultBarrier = options.barrier;
  } else {
    defaultBarrier = new CompileSendBarrier({
      ...(defaultSplitCoordinator
        ? { mode: "split" as const, splitCoordinator: defaultSplitCoordinator }
        : {})
    });
  }
  return defaultBarrier;
}

export function getCompileSendBarrier(): CompileSendBarrier {
  if (!defaultBarrier) defaultBarrier = new CompileSendBarrier();
  return defaultBarrier;
}

export function getCompileSplitBarrierCoordinator(): CompileSplitBarrierCoordinator | undefined {
  return defaultSplitCoordinator;
}

export function resetDefaultCompileBarrierForTests(): void {
  defaultBarrier?.dispose();
  defaultBarrier = undefined;
  defaultSplitCoordinator = undefined;
}
