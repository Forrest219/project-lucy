/**
 * REQ-0377 — compile resource governor and full compile execution pipeline.
 *
 * The governor is a SEPARATE pool from ordinary query execution slots. It
 * enforces the conservative 2C/4Gi ceiling (1 concurrent compile, 2 waiting,
 * 1 in-flight per principal including queued, 1s queue wait, 10s total
 * deadline including queue wait). A slot is released ONLY after the child
 * close is confirmed; an unconfirmed close quarantines the slot and emits a
 * structured alert, and the slot is never replenished until confirmed clean.
 * There is NO automatic retry.
 */
import {
  compileSemanticQueryIsolated,
  getCachedKtxDaemonCommand,
  getKtxDaemonCommandCacheState,
  type HiveDaemonCommand,
  type HiveSpawner,
  type IsolatedCompileResult
} from "../hive/compile-bridge.js";
import type { QueryLimitPolicy } from "../proxy/query-limit-policy.js";
import type { CompileDecisionReason } from "./constants.js";
import {
  verifyAndRenderCompiledSql,
  renderCanonicalSqlForPlan,
  renderSqlLiteral,
  type RestrictedDialect
} from "./dialect-ast.js";
import {
  buildExpectedCompilePlan,
  type CompileSemanticSource,
  type CompileSystemPredicateInput,
  type ExpectedCompilePlan,
  type VerifiedCompileRouting
} from "./planner.js";
import type { CompileBaseTableEvidence } from "../object-types-sidecar.js";
import type { CompileDisclosableRowPredicate } from "./disclosure.js";

// ─── Governor configuration ──────────────────────────────────────────────────

export const COMPILE_GOVERNOR_DEFAULTS = {
  maxConcurrent: 1,
  maxQueue: 2,
  maxInFlightPerPrincipal: 1,
  maxQueueWaitMs: 1_000,
  totalTimeoutMs: 10_000,
  maxInputBytes: 65_536,
  maxResponseBytes: 65_536,
  maxBridgeOutputBytes: 262_144,
  sigkillDelayMs: 1_000,
  closeConfirmTimeoutMs: 5_000
} as const;

export interface CompileGovernorAlert {
  type: "compile_slot_quarantined";
  slotId: number;
  principalId: string;
  reason: "close_not_confirmed";
  closeConfirmTimeoutMs: number;
  at: string;
}

export interface CompileResourceGovernorOptions {
  maxConcurrent?: number;
  maxQueue?: number;
  maxInFlightPerPrincipal?: number;
  maxQueueWaitMs?: number;
  totalTimeoutMs?: number;
  maxInputBytes?: number;
  maxResponseBytes?: number;
  maxBridgeOutputBytes?: number;
  sigkillDelayMs?: number;
  closeConfirmTimeoutMs?: number;
  onAlert?: (alert: CompileGovernorAlert) => void;
  now?: () => number;
}

export type CompileGovernorErrorCode =
  | "compile_capacity_exceeded"
  | "compile_principal_in_flight"
  | "compile_queue_timeout"
  | "compile_timeout"
  | "compile_canceled";

export class CompileGovernorError extends Error {
  constructor(
    readonly code: CompileGovernorErrorCode,
    readonly reason: CompileDecisionReason,
    message?: string
  ) {
    super(message ?? code);
    this.name = "CompileGovernorError";
  }
}

export interface CompileResourceSnapshot {
  active: number;
  queued: number;
  quarantinedSlots: number;
  maxConcurrent: number;
  maxQueue: number;
  maxInFlightPerPrincipal: number;
  totalCompleted: number;
  totalRejected: number;
  totalCanceled: number;
  totalTimedOut: number;
  totalQuarantined: number;
  totalRecovered: number;
  daemonDiscoveries: number;
}

export interface CompileLease {
  readonly id: number;
  readonly principalId: string;
  readonly signal: AbortSignal;
  readonly deadlineAt: number;
  remainingMs(): number;
  /** Release once. A clean release returns the slot to the pool. */
  release(options: { closeConfirmed: boolean }): void;
  /** Confirm a quarantined slot is now clean, returning it to the pool. */
  confirmClean(): void;
}

interface ActiveState {
  id: number;
  principalId: string;
  controller: AbortController;
  lease: CompileLease;
  deadlineAt: number;
  released: boolean;
  aborted: boolean;
  quarantined: boolean;
  principalCounted: boolean;
  totalTimer?: NodeJS.Timeout;
  closeTimer?: NodeJS.Timeout;
  externalSignal?: AbortSignal;
  onExternalAbort?: () => void;
}

interface Waiter {
  id: number;
  principalId: string;
  resolve: (lease: CompileLease) => void;
  reject: (error: CompileGovernorError) => void;
  signal?: AbortSignal;
  deadlineAt: number;
  queueTimer?: NodeJS.Timeout;
  totalTimer?: NodeJS.Timeout;
  onAbort?: () => void;
  settled: boolean;
}

function assertPositiveInt(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${label} must be a positive integer`);
  }
  return value;
}

export class CompileResourceGovernor {
  readonly config: Readonly<{
    maxConcurrent: number;
    maxQueue: number;
    maxInFlightPerPrincipal: number;
    maxQueueWaitMs: number;
    totalTimeoutMs: number;
    maxInputBytes: number;
    maxResponseBytes: number;
    maxBridgeOutputBytes: number;
    sigkillDelayMs: number;
    closeConfirmTimeoutMs: number;
  }>;

  private readonly active = new Map<number, ActiveState>();
  private readonly quarantined = new Map<number, ActiveState>();
  private readonly queue: Waiter[] = [];
  private readonly inFlightByPrincipal = new Map<string, number>();
  private nextId = 1;
  private readonly now: () => number;
  private readonly onAlert?: (alert: CompileGovernorAlert) => void;
  private readonly counters = {
    completed: 0,
    rejected: 0,
    canceled: 0,
    timedOut: 0,
    quarantined: 0,
    recovered: 0
  };

  constructor(options: CompileResourceGovernorOptions = {}) {
    this.now = options.now ?? Date.now;
    this.onAlert = options.onAlert;
    this.config = Object.freeze({
      maxConcurrent: assertPositiveInt(options.maxConcurrent ?? COMPILE_GOVERNOR_DEFAULTS.maxConcurrent, "maxConcurrent"),
      maxQueue: Math.max(0, Number.isSafeInteger(options.maxQueue ?? COMPILE_GOVERNOR_DEFAULTS.maxQueue) ? (options.maxQueue ?? COMPILE_GOVERNOR_DEFAULTS.maxQueue) : COMPILE_GOVERNOR_DEFAULTS.maxQueue),
      maxInFlightPerPrincipal: assertPositiveInt(
        options.maxInFlightPerPrincipal ?? COMPILE_GOVERNOR_DEFAULTS.maxInFlightPerPrincipal,
        "maxInFlightPerPrincipal"
      ),
      maxQueueWaitMs: assertPositiveInt(options.maxQueueWaitMs ?? COMPILE_GOVERNOR_DEFAULTS.maxQueueWaitMs, "maxQueueWaitMs"),
      totalTimeoutMs: assertPositiveInt(options.totalTimeoutMs ?? COMPILE_GOVERNOR_DEFAULTS.totalTimeoutMs, "totalTimeoutMs"),
      maxInputBytes: assertPositiveInt(options.maxInputBytes ?? COMPILE_GOVERNOR_DEFAULTS.maxInputBytes, "maxInputBytes"),
      maxResponseBytes: assertPositiveInt(options.maxResponseBytes ?? COMPILE_GOVERNOR_DEFAULTS.maxResponseBytes, "maxResponseBytes"),
      maxBridgeOutputBytes: assertPositiveInt(
        options.maxBridgeOutputBytes ?? COMPILE_GOVERNOR_DEFAULTS.maxBridgeOutputBytes,
        "maxBridgeOutputBytes"
      ),
      sigkillDelayMs: assertPositiveInt(options.sigkillDelayMs ?? COMPILE_GOVERNOR_DEFAULTS.sigkillDelayMs, "sigkillDelayMs"),
      closeConfirmTimeoutMs: assertPositiveInt(
        options.closeConfirmTimeoutMs ?? COMPILE_GOVERNOR_DEFAULTS.closeConfirmTimeoutMs,
        "closeConfirmTimeoutMs"
      )
    });
  }

  private canRunNow(): boolean {
    return this.active.size + this.quarantined.size < this.config.maxConcurrent;
  }

  private principalCount(principalId: string): number {
    return this.inFlightByPrincipal.get(principalId) ?? 0;
  }

  private incrementPrincipal(principalId: string): void {
    this.inFlightByPrincipal.set(principalId, this.principalCount(principalId) + 1);
  }

  private decrementPrincipalFor(state: ActiveState): void {
    if (!state.principalCounted) return;
    state.principalCounted = false;
    const next = this.principalCount(state.principalId) - 1;
    if (next <= 0) this.inFlightByPrincipal.delete(state.principalId);
    else this.inFlightByPrincipal.set(state.principalId, next);
  }

  private decrementPrincipal(principalId: string): void {
    const next = this.principalCount(principalId) - 1;
    if (next <= 0) this.inFlightByPrincipal.delete(principalId);
    else this.inFlightByPrincipal.set(principalId, next);
  }

  private createLease(state: ActiveState): CompileLease {
    return {
      id: state.id,
      principalId: state.principalId,
      signal: state.controller.signal,
      deadlineAt: state.deadlineAt,
      remainingMs: () => Math.max(0, state.deadlineAt - this.now()),
      release: (options) => {
        this.releaseLease(state, options?.closeConfirmed === true);
      },
      confirmClean: () => {
        this.confirmClean(state);
      }
    };
  }

  acquire(
    principalId: string,
    options: { signal?: AbortSignal } = {}
  ): Promise<CompileLease> {
    return new Promise<CompileLease>((resolve, reject) => {
      if (options.signal?.aborted) {
        this.counters.canceled += 1;
        reject(new CompileGovernorError("compile_canceled", "compile_unavailable"));
        return;
      }
      if (this.principalCount(principalId) >= this.config.maxInFlightPerPrincipal) {
        this.counters.rejected += 1;
        reject(new CompileGovernorError("compile_principal_in_flight", "compile_unavailable"));
        return;
      }
      const deadlineAt = this.now() + this.config.totalTimeoutMs;

      if (this.canRunNow()) {
        this.incrementPrincipal(principalId);
        const state = this.activate(principalId, options.signal, deadlineAt);
        resolve(state.lease);
        return;
      }
      if (this.queue.length >= this.config.maxQueue) {
        this.counters.rejected += 1;
        reject(new CompileGovernorError("compile_capacity_exceeded", "compile_unavailable"));
        return;
      }

      this.incrementPrincipal(principalId);
      const waiter: Waiter = {
        id: this.nextId++,
        principalId,
        resolve,
        reject,
        ...(options.signal ? { signal: options.signal } : {}),
        deadlineAt,
        settled: false
      };
      this.queue.push(waiter);

      const failWaiter = (
        error: CompileGovernorError,
        counter: "rejected" | "canceled" | "timedOut"
      ): void => {
        if (waiter.settled) return;
        waiter.settled = true;
        this.clearWaiter(waiter);
        const index = this.queue.indexOf(waiter);
        if (index !== -1) this.queue.splice(index, 1);
        this.decrementPrincipal(principalId);
        this.counters[counter] += 1;
        reject(error);
      };

      waiter.queueTimer = setTimeout(() => {
        failWaiter(new CompileGovernorError("compile_queue_timeout", "compile_unavailable"), "timedOut");
      }, this.config.maxQueueWaitMs);
      waiter.totalTimer = setTimeout(() => {
        failWaiter(new CompileGovernorError("compile_timeout", "compile_unavailable"), "timedOut");
      }, this.config.totalTimeoutMs);
      if (options.signal) {
        waiter.onAbort = () => {
          failWaiter(new CompileGovernorError("compile_canceled", "compile_unavailable"), "canceled");
        };
        options.signal.addEventListener("abort", waiter.onAbort, { once: true });
      }
    });
  }

  private clearWaiter(waiter: Waiter): void {
    if (waiter.queueTimer) clearTimeout(waiter.queueTimer);
    if (waiter.totalTimer) clearTimeout(waiter.totalTimer);
    waiter.queueTimer = undefined;
    waiter.totalTimer = undefined;
    if (waiter.signal && waiter.onAbort) {
      waiter.signal.removeEventListener("abort", waiter.onAbort);
    }
  }

  private activate(
    principalId: string,
    externalSignal: AbortSignal | undefined,
    deadlineAt: number
  ): ActiveState {
    const controller = new AbortController();
    const state: ActiveState = {
      id: this.nextId++,
      principalId,
      controller,
      lease: undefined as unknown as CompileLease,
      deadlineAt,
      released: false,
      aborted: false,
      quarantined: false,
      principalCounted: true,
      ...(externalSignal ? { externalSignal } : {})
    };
    state.lease = this.createLease(state);
    this.active.set(state.id, state);

    const remaining = Math.max(1, deadlineAt - this.now());
    state.totalTimer = setTimeout(() => {
      this.abortLease(state, "compile_timeout", "timedOut");
    }, remaining);

    if (externalSignal) {
      const onAbort = () => {
        const reason =
          typeof externalSignal.reason === "string" && externalSignal.reason.length > 0
            ? externalSignal.reason
            : "compile_canceled";
        this.abortLease(state, reason, "canceled");
      };
      state.onExternalAbort = onAbort;
      if (externalSignal.aborted) {
        onAbort();
      } else {
        externalSignal.addEventListener("abort", onAbort, { once: true });
      }
    }
    return state;
  }

  private clearActiveTimers(state: ActiveState): void {
    if (state.totalTimer) clearTimeout(state.totalTimer);
    if (state.closeTimer) clearTimeout(state.closeTimer);
    state.totalTimer = undefined;
    state.closeTimer = undefined;
  }

  private removeExternalAbort(state: ActiveState): void {
    if (state.externalSignal && state.onExternalAbort) {
      state.externalSignal.removeEventListener("abort", state.onExternalAbort);
    }
    state.onExternalAbort = undefined;
  }

  private abortLease(
    state: ActiveState,
    reason: string,
    counter: "canceled" | "timedOut"
  ): void {
    if (state.released || state.aborted) return;
    state.aborted = true;
    if (state.totalTimer) {
      clearTimeout(state.totalTimer);
      state.totalTimer = undefined;
    }
    this.counters[counter] += 1;
    try {
      state.controller.abort(reason);
    } catch {
      // ignore
    }
    // Backstop: if the runner never confirms close, quarantine the slot.
    state.closeTimer = setTimeout(() => {
      if (state.released || state.quarantined) return;
      this.quarantine(state, "close_not_confirmed");
    }, this.config.closeConfirmTimeoutMs);
  }

  private releaseLease(state: ActiveState, closeConfirmed: boolean): void {
    if (state.released) return;
    state.released = true;
    this.clearActiveTimers(state);
    this.removeExternalAbort(state);

    if (state.quarantined) {
      if (closeConfirmed) {
        this.recoverQuarantined(state);
      }
      return;
    }
    if (closeConfirmed) {
      this.active.delete(state.id);
      this.decrementPrincipalFor(state);
      this.counters.completed += 1;
      this.pumpQueue();
      return;
    }
    this.quarantine(state, "close_not_confirmed");
  }

  private quarantine(state: ActiveState, reason: "close_not_confirmed"): void {
    if (state.quarantined) return;
    state.quarantined = true;
    this.active.delete(state.id);
    this.quarantined.set(state.id, state);
    this.clearActiveTimers(state);
    this.removeExternalAbort(state);
    this.decrementPrincipalFor(state);
    this.counters.quarantined += 1;
    const alert: CompileGovernorAlert = {
      type: "compile_slot_quarantined",
      slotId: state.id,
      principalId: state.principalId,
      reason,
      closeConfirmTimeoutMs: this.config.closeConfirmTimeoutMs,
      at: new Date(this.now()).toISOString()
    };
    try {
      this.onAlert?.(alert);
    } catch {
      // An alert callback must never break slot accounting.
    }
    // Other slots (if maxConcurrent > 1) may still be available; the
    // quarantined slot itself is NOT replenished here.
    this.pumpQueue();
  }

  private confirmClean(state: ActiveState): void {
    if (!state.quarantined) return;
    this.recoverQuarantined(state);
  }

  private recoverQuarantined(state: ActiveState): void {
    if (!state.quarantined) return;
    state.quarantined = false;
    this.quarantined.delete(state.id);
    this.counters.recovered += 1;
    this.pumpQueue();
  }

  private pumpQueue(): void {
    while (this.queue.length > 0 && this.canRunNow()) {
      const waiter = this.queue.shift()!;
      if (waiter.settled) continue;
      waiter.settled = true;
      this.clearWaiter(waiter);
      const remaining = waiter.deadlineAt - this.now();
      if (remaining <= 0) {
        this.decrementPrincipal(waiter.principalId);
        this.counters.timedOut += 1;
        waiter.reject(new CompileGovernorError("compile_timeout", "compile_unavailable"));
        continue;
      }
      if (waiter.signal?.aborted) {
        this.decrementPrincipal(waiter.principalId);
        this.counters.canceled += 1;
        waiter.reject(new CompileGovernorError("compile_canceled", "compile_unavailable"));
        continue;
      }
      const state = this.activate(waiter.principalId, waiter.signal, waiter.deadlineAt);
      waiter.resolve(state.lease);
    }
  }

  snapshot(): CompileResourceSnapshot {
    return {
      active: this.active.size,
      queued: this.queue.length,
      quarantinedSlots: this.quarantined.size,
      maxConcurrent: this.config.maxConcurrent,
      maxQueue: this.config.maxQueue,
      maxInFlightPerPrincipal: this.config.maxInFlightPerPrincipal,
      totalCompleted: this.counters.completed,
      totalRejected: this.counters.rejected,
      totalCanceled: this.counters.canceled,
      totalTimedOut: this.counters.timedOut,
      totalQuarantined: this.counters.quarantined,
      totalRecovered: this.counters.recovered,
      daemonDiscoveries: getKtxDaemonCommandCacheState().discoveries
    };
  }
}

// ─── Candidate providers ─────────────────────────────────────────────────────

export interface CompileCandidateContext {
  expectedPlan: ExpectedCompilePlan;
  bridgeRequest: {
    sources: Array<Record<string, unknown>>;
    query: Record<string, unknown>;
    policy: { predefinedMeasuresOnly: boolean; maxLimit: number };
    dialect: "mysql";
  };
  signal: AbortSignal;
  deadlineMs: number;
  daemon?: HiveDaemonCommand;
}

export type CompileCandidateResult =
  | {
      ok: true;
      sql: string;
      dialect: string;
      closeConfirmed?: boolean;
    }
  | {
      ok: false;
      reason: CompileDecisionReason;
      detail: string;
      closeConfirmed?: boolean;
    };

export type CompileCandidateProvider = (
  context: CompileCandidateContext
) => Promise<CompileCandidateResult>;

export interface BridgeCandidateCompilerOptions {
  daemon?: HiveDaemonCommand;
  env?: NodeJS.ProcessEnv;
  spawner?: HiveSpawner;
  maxOutputBytes?: number;
  sigkillDelayMs?: number;
  closeWaitMs?: number;
  buildVersion?: string;
  ktxRuntimeVersion?: string;
}

/** Default candidate provider: isolated KTX compile bridge (no DB access). */
export function createBridgeCandidateCompiler(
  options: BridgeCandidateCompilerOptions = {}
): CompileCandidateProvider {
  return async (ctx) => {
    const result: IsolatedCompileResult = await compileSemanticQueryIsolated({
      sources: ctx.bridgeRequest.sources,
      query: ctx.bridgeRequest.query,
      policy: ctx.bridgeRequest.policy,
      dialect: ctx.bridgeRequest.dialect,
      ...(ctx.daemon ?? options.daemon ? { daemon: ctx.daemon ?? options.daemon } : {}),
      ...(options.env ? { env: options.env } : {}),
      ...(options.spawner ? { spawner: options.spawner } : {}),
      signal: ctx.signal,
      deadlineMs: ctx.deadlineMs,
      ...(options.maxOutputBytes !== undefined ? { maxOutputBytes: options.maxOutputBytes } : {}),
      ...(options.sigkillDelayMs !== undefined ? { sigkillDelayMs: options.sigkillDelayMs } : {}),
      ...(options.closeWaitMs !== undefined ? { closeWaitMs: options.closeWaitMs } : {}),
      ...(options.buildVersion !== undefined ? { buildVersion: options.buildVersion } : {}),
      ...(options.ktxRuntimeVersion !== undefined ? { ktxRuntimeVersion: options.ktxRuntimeVersion } : {})
    });
    if (result.ok) {
      return {
        ok: true,
        sql: result.sql,
        dialect: result.dialect,
        closeConfirmed: result.closeConfirmed
      };
    }
    if (result.kind === "input_rejected") {
      return {
        ok: false,
        reason: "compile_unsupported",
        detail: result.reason,
        closeConfirmed: result.closeConfirmed
      };
    }
    if (result.kind === "canceled") {
      return {
        ok: false,
        reason: "compile_unavailable",
        detail: "compile_canceled",
        closeConfirmed: result.closeConfirmed
      };
    }
    if (result.kind === "timeout") {
      return {
        ok: false,
        reason: "compile_unavailable",
        detail: "compile_timeout",
        closeConfirmed: result.closeConfirmed
      };
    }
    if (result.kind === "output_too_large") {
      return {
        ok: false,
        reason: "compile_unavailable",
        detail: "compile_output_too_large",
        closeConfirmed: result.closeConfirmed
      };
    }
    return {
      ok: false,
      reason: "compile_unavailable",
      detail: result.reason,
      closeConfirmed: result.closeConfirmed
    };
  };
}

/**
 * Deterministic local candidate generator for unit tests / fault injection.
 * MUST be explicitly selected; the default path is always the isolated bridge.
 */
export function createDeterministicCandidateCompiler(): CompileCandidateProvider {
  return async (ctx) => ({
    ok: true,
    sql: renderCanonicalSqlForPlan(ctx.expectedPlan),
    dialect: ctx.expectedPlan.dialect,
    closeConfirmed: true
  });
}

/**
 * Render the KTX daemon bridge query from the server-verified expected plan.
 * KTX 0.16.0's `SemanticQuery.filters` is a list of SQL predicate strings (not
 * structured objects); literals are rendered from the server-validated typed
 * predicates only (single quotes doubled, integers decimal, no backslashes).
 */
export function buildBridgeQueryForPlan(plan: ExpectedCompilePlan): Record<string, unknown> {
  const filters = plan.expectedPredicates.map((predicate) => {
    const op = predicate.op === "eq" ? "=" : predicate.op === "gte" ? ">=" : "<";
    const literal = renderSqlLiteral(
      predicate.literal.sqlKind === "number"
        ? { kind: "number", value: predicate.literal.value as number }
        : { kind: "string", value: predicate.literal.value as string }
    );
    return `${predicate.ref} ${op} ${literal}`;
  });
  return {
    measures: [...plan.compileQuery.measures],
    dimensions: [...plan.compileQuery.dimensions],
    filters,
    ...(plan.compileQuery.order_by ? { order_by: [...plan.compileQuery.order_by] } : {}),
    limit: plan.compileQuery.limit
  };
}

/** Minimal definition payload for the local compile bridge (never credentials/connection ids). */
export function buildMinimalBridgeSource(
  source: CompileSemanticSource,
  plan: ExpectedCompilePlan
): Record<string, unknown> {
  const bridgeColumns = (source.columns ?? [])
    .filter((column) => column.visible === true && !(typeof column.expression === "string" && column.expression.trim()));
  const visibleNames = new Set(bridgeColumns.map((column) => column.name));
  const publishedGrain = (source.grain ?? []).filter((name) => typeof name === "string" && visibleNames.has(name));
  const grain = publishedGrain.length > 0
    ? publishedGrain
    : (bridgeColumns.length > 0 ? [bridgeColumns[0]!.name] : []);
  return {
    name: source.name,
    table: plan.physicalTable,
    grain,
    columns: bridgeColumns.map((column) => ({ name: column.name, type: column.type, visibility: "public" })),
    measures: plan.measures.map((measure) => ({
      name: measure.alias,
      aggregation: "SUM",
      column: measure.column,
      expr: `SUM(${measure.column})`
    }))
  };
}

// ─── Compile execution pipeline ──────────────────────────────────────────────

export interface ExecuteSemanticCompileInput {
  governor: CompileResourceGovernor;
  args: unknown;
  rawArgumentsJson?: string;
  principalId: string;
  signal?: AbortSignal;
  source: CompileSemanticSource;
  routing: VerifiedCompileRouting;
  evidence: CompileBaseTableEvidence;
  rowPredicate: CompileDisclosableRowPredicate;
  limitPolicy: QueryLimitPolicy;
  semanticVersion: string;
  traceId: string;
  sessionMode: string;
  candidateDialect?: RestrictedDialect;
  candidateSessionMode?: string;
  candidateCompiler?: CompileCandidateProvider;
  daemon?: HiveDaemonCommand;
  spawner?: HiveSpawner;
  env?: NodeJS.ProcessEnv;
  buildVersion?: string;
  ktxRuntimeVersion?: string;
  maxSqlBytes?: number;
  literalPolicy?: { allowEmbeddedQuote?: boolean };
  partitionGovernance?: { allowed: boolean; reason?: string };
  systemPredicates?: readonly CompileSystemPredicateInput[];
  /** Revocation barrier hook: receives a cancel callback; returns unregister. */
  registerRevocationCancel?: (cancel: () => void) => (() => void) | void;
}

export type ExecuteSemanticCompileResult =
  | {
      ok: true;
      executed: false;
      dialect: RestrictedDialect;
      sql: string;
      semantic_version: string;
      trace_id: string;
    }
  | {
      ok: false;
      executed: false;
      reason: CompileDecisionReason;
      detail: string;
      trace_id: string;
    };

interface CandidateOutcomeOk {
  ok: true;
  sql: string;
  dialect: string;
  closeConfirmed: boolean;
}
interface CandidateOutcomeFail {
  ok: false;
  reason: CompileDecisionReason;
  detail: string;
  closeConfirmed: boolean;
}
type CandidateOutcome = CandidateOutcomeOk | CandidateOutcomeFail;

type RaceOutcome =
  | { aborted: true; reason: string }
  | { aborted: false; value: CandidateOutcome };

function raceCandidateWithAbort(
  promise: Promise<CandidateOutcome>,
  signal: AbortSignal
): Promise<RaceOutcome> {
  if (signal.aborted) {
    return Promise.resolve({ aborted: true, reason: String(signal.reason ?? "") });
  }
  return new Promise<RaceOutcome>((resolve) => {
    let settled = false;
    const onAbort = (): void => {
      if (settled) return;
      settled = true;
      resolve({ aborted: true, reason: String(signal.reason ?? "") });
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", onAbort);
        resolve({ aborted: false, value });
      },
      () => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", onAbort);
        resolve({
          aborted: false,
          value: {
            ok: false,
            reason: "compile_unavailable",
            detail: "candidate_compiler_failed",
            closeConfirmed: true
          }
        });
      }
    );
  });
}

function abortDetail(reason: string): string {
  if (reason.includes("compile_timeout")) return "compile_timeout";
  if (reason.includes("compile_revoked")) return "compile_revoked";
  return "compile_canceled";
}

function safeJsonSize(value: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(value) ?? "", "utf8");
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/**
 * Orchestrate the complete compile pipeline:
 * input byte check → expected plan → governor slot → candidate provider →
 * dual-dialect AST proof/rendering/re-parse → response byte check.
 */
export async function executeSemanticCompile(
  input: ExecuteSemanticCompileInput
): Promise<ExecuteSemanticCompileResult> {
  const fail = (
    reason: CompileDecisionReason,
    detail: string
  ): ExecuteSemanticCompileResult => ({
    ok: false,
    executed: false,
    reason,
    detail,
    trace_id: input.traceId
  });

  // 1. Input byte limit (never truncate).
  const inputText =
    typeof input.rawArgumentsJson === "string"
      ? input.rawArgumentsJson
      : JSON.stringify(input.args ?? null);
  if (Buffer.byteLength(inputText, "utf8") > input.governor.config.maxInputBytes) {
    return fail("invalid_arguments", "input_too_large");
  }

  // 2. Typed expected plan (single-source semantic resolution & validation).
  const planResult = buildExpectedCompilePlan({
    args: input.args,
    ...(input.rawArgumentsJson !== undefined ? { rawArgumentsJson: input.rawArgumentsJson } : {}),
    source: input.source,
    routing: input.routing,
    evidence: input.evidence,
    rowPredicate: input.rowPredicate,
    limitPolicy: input.limitPolicy,
    ...(input.systemPredicates ? { systemPredicates: input.systemPredicates } : {}),
    ...(input.partitionGovernance ? { partitionGovernance: input.partitionGovernance } : {}),
    ...(input.literalPolicy ? { literalPolicy: input.literalPolicy } : {})
  });
  if (!planResult.ok) {
    return fail(planResult.reason, planResult.detail);
  }
  const plan = planResult.plan;

  // 3. Combined abort (client disconnect + revocation callback).
  const combinedController = new AbortController();
  let unregisterExternal: (() => void) | undefined;
  if (input.signal) {
    if (input.signal.aborted) combinedController.abort("compile_canceled");
    else {
      const onExternalAbort = () => combinedController.abort("compile_canceled");
      input.signal.addEventListener("abort", onExternalAbort, { once: true });
      unregisterExternal = () => input.signal?.removeEventListener("abort", onExternalAbort);
    }
  }
  let unregisterRevocation: (() => void) | undefined;
  if (input.registerRevocationCancel) {
    const result = input.registerRevocationCancel(() => {
      combinedController.abort("compile_revoked");
    });
    if (typeof result === "function") unregisterRevocation = result;
  }

  let lease: CompileLease | undefined;
  let leaseReleased = false;
  const releaseOnce = (closeConfirmed: boolean): void => {
    if (!lease || leaseReleased) return;
    leaseReleased = true;
    lease.release({ closeConfirmed });
  };
  let deferredRelease = false;

  try {
    if (combinedController.signal.aborted) {
      return fail("compile_unavailable", "compile_canceled");
    }

    // 4. Acquire a dedicated compile slot (queued requests are cancellable).
    try {
      lease = await input.governor.acquire(input.principalId, {
        signal: combinedController.signal
      });
    } catch (error) {
      if (error instanceof CompileGovernorError) {
        return fail(error.reason, error.code);
      }
      return fail("compile_unavailable", "compile_governor_error");
    }

    const activeLease = lease;
    const usingDefaultBridge = input.candidateCompiler === undefined;
    const candidateDialect: RestrictedDialect =
      input.candidateDialect ?? (usingDefaultBridge ? "mysql" : plan.dialect);
    const daemon =
      input.daemon ??
      (() => {
        const cached = getCachedKtxDaemonCommand({
          ...(input.env ? { env: input.env } : {}),
          ...(input.buildVersion !== undefined ? { buildVersion: input.buildVersion } : {}),
          ...(input.ktxRuntimeVersion !== undefined ? { ktxRuntimeVersion: input.ktxRuntimeVersion } : {})
        });
        return cached && cached.ok ? cached.command : undefined;
      })();
    const candidateCompiler =
      input.candidateCompiler ??
      createBridgeCandidateCompiler({
        ...(daemon ? { daemon } : {}),
        ...(input.env ? { env: input.env } : {}),
        ...(input.spawner ? { spawner: input.spawner } : {}),
        ...(input.buildVersion !== undefined ? { buildVersion: input.buildVersion } : {}),
        ...(input.ktxRuntimeVersion !== undefined ? { ktxRuntimeVersion: input.ktxRuntimeVersion } : {}),
        maxOutputBytes: input.governor.config.maxBridgeOutputBytes,
        sigkillDelayMs: input.governor.config.sigkillDelayMs,
        closeWaitMs: input.governor.config.closeConfirmTimeoutMs
      });

    const bridgeRequest: CompileCandidateContext["bridgeRequest"] = {
      sources: [buildMinimalBridgeSource(input.source, plan)],
      query: buildBridgeQueryForPlan(plan),
      policy: {
        predefinedMeasuresOnly: true,
        maxLimit: input.limitPolicy.maxLimit
      },
      dialect: "mysql"
    };

    const deadlineMs = Math.max(1, activeLease.remainingMs());
    const candidatePromise: Promise<CandidateOutcome> = (async () => {
      try {
        const result = await candidateCompiler({
          expectedPlan: plan,
          bridgeRequest,
          signal: activeLease.signal,
          deadlineMs,
          ...(daemon ? { daemon } : {})
        });
        if (result.ok) {
          return {
            ok: true,
            sql: result.sql,
            dialect: result.dialect,
            closeConfirmed: result.closeConfirmed !== false
          };
        }
        return {
          ok: false,
          reason: result.reason,
          detail: result.detail,
          closeConfirmed: result.closeConfirmed !== false
        };
      } catch {
        return {
          ok: false,
          reason: "compile_unavailable",
          detail: "candidate_compiler_failed",
          closeConfirmed: true
        };
      }
    })();

    const raced = await raceCandidateWithAbort(candidatePromise, activeLease.signal);
    if (raced.aborted) {
      // Disallow delivery immediately; slot is released ONLY when the bridge
      // actually reports close confirmation (or quarantined by the governor).
      deferredRelease = true;
      candidatePromise.then(
        (outcome) => releaseOnce(outcome.closeConfirmed),
        () => releaseOnce(false)
      );
      return fail("compile_unavailable", abortDetail(raced.reason));
    }

    const outcome = raced.value;
    releaseOnce(outcome.closeConfirmed);

    // Revocation / timeout that fires after compile completion still blocks delivery.
    if (activeLease.signal.aborted) {
      return fail("compile_unavailable", abortDetail(String(activeLease.signal.reason ?? "")));
    }
    if (!outcome.ok) {
      return fail(outcome.reason, outcome.detail);
    }

    // 5. Dual-dialect AST proof, canonical target rendering, independent re-parse.
    const verified = verifyAndRenderCompiledSql({
      candidateSql: outcome.sql,
      expectedPlan: plan,
      sessionMode: input.sessionMode,
      candidateDialect,
      ...(input.candidateSessionMode !== undefined
        ? { candidateSessionMode: input.candidateSessionMode }
        : {}),
      ...(input.maxSqlBytes !== undefined ? { maxSqlBytes: input.maxSqlBytes } : {}),
      ...(input.literalPolicy ? { literalPolicy: input.literalPolicy } : {})
    });
    if (!verified.ok) {
      return fail("compile_unsupported", verified.detail);
    }

    // 6. Response byte limit (never truncate SQL and report success).
    const payload: ExecuteSemanticCompileResult = {
      ok: true,
      executed: false,
      dialect: verified.dialect,
      sql: verified.sql,
      semantic_version: input.semanticVersion,
      trace_id: input.traceId
    };
    if (safeJsonSize(payload) > input.governor.config.maxResponseBytes) {
      return fail("compile_unavailable", "response_too_large");
    }
    return payload;
  } finally {
    unregisterRevocation?.();
    unregisterExternal?.();
    if (lease && !leaseReleased && !deferredRelease) {
      // Unexpected failure after acquisition: never assume the child closed
      // cleanly; quarantine unless a clean close was already observed.
      releaseOnce(false);
    }
  }
}
