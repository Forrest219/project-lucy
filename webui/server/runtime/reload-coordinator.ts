/**
 * REQ-0319 §3 — multi-admin config-write debounce + single-flight reload queue.
 *
 * Rapid writes from multiple admins are coalesced into one target-generation
 * reload:
 *   - trailing debounce `debounceMs` (default 1500ms);
 *   - hard upper bound `maxCoalesceWaitMs` (default 5000ms) measured from the
 *     first still-unbatched change, so continuous writes cannot starve reload;
 *   - strict single-flight execution: writes arriving while a reload is in
 *     flight only increment `targetGeneration` and are drained into EXACTLY ONE
 *     coalesced follow-up reload after the current reload settles.
 *
 * Each actual reload emits one structured audit record. `dispose()` clears all
 * timers and pending changes for tests/shutdown.
 */
import { performance } from "node:perf_hooks";

export const RELOAD_DEBOUNCE_MS = 1_500;
export const RELOAD_MAX_COALESCE_WAIT_MS = 5_000;

export interface ReloadChangeEvent {
  changeType: string;
  actor: string;
  targetScope?: string;
}

export interface ReloadScheduleReceipt {
  reloadScheduled: boolean;
  targetGeneration: number;
}

export type ReloadOutcome = "ok" | "error";

export interface ReloadExecutionTelemetry {
  bufferedRequestsReleased?: number;
  rejected503Count?: number;
}

export interface ReloadExecutionResult extends ReloadExecutionTelemetry {
  outcome?: ReloadOutcome;
}

export interface ReloadExecutionBatch {
  generation: number;
  changes: readonly ReloadChangeEvent[];
  mergedChangeCount: number;
  actors: readonly string[];
  changeTypes: readonly string[];
  targetScopes: readonly string[];
}

export type ExecuteReload = (
  batch: ReloadExecutionBatch
) => Promise<void | ReloadExecutionResult> | void | ReloadExecutionResult;

export interface ReloadAuditRecord {
  generation: number;
  mergedChangeCount: number;
  actors: string[];
  changeTypes: string[];
  reloadDurationMs: number;
  bufferedRequestsReleased: number;
  rejected503Count: number;
  outcome: ReloadOutcome;
}

export interface ReloadCoordinatorOptions {
  executeReload: ExecuteReload;
  debounceMs?: number;
  maxCoalesceWaitMs?: number;
  /**
   * Monotonic clock used only for duration measurement; defaults to
   * `performance.now`. A finite number is accepted as a constant clock for
   * deterministic tests.
   */
  nowMs?: (() => number) | number;
  onAudit?: (record: ReloadAuditRecord) => void;
  /**
   * Optional telemetry source read at the end of each reload (for example the
   * admission queue counters). Per-reload values returned by `executeReload`
   * take precedence. Missing values default to `0`.
   */
  readTelemetry?: () => ReloadExecutionTelemetry | undefined;
}

function normalizeWindowMs(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return fallback;
  return Math.floor(value);
}

function uniqueValues(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    if (!value || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

function normalizeChangeEvent(changeEvent: ReloadChangeEvent): ReloadChangeEvent {
  if (!changeEvent || typeof changeEvent !== "object") {
    throw new TypeError("Reload change event must be an object");
  }
  const changeType = typeof changeEvent.changeType === "string" ? changeEvent.changeType.trim() : "";
  const actor = typeof changeEvent.actor === "string" ? changeEvent.actor.trim() : "";
  if (!changeType) throw new TypeError("Reload change event requires a non-empty changeType");
  if (!actor) throw new TypeError("Reload change event requires a non-empty actor");
  const targetScope =
    typeof changeEvent.targetScope === "string" && changeEvent.targetScope.trim().length > 0
      ? changeEvent.targetScope.trim()
      : undefined;
  return targetScope === undefined ? { changeType, actor } : { changeType, actor, targetScope };
}

function telemetryNumber(
  source: ReloadExecutionTelemetry | undefined,
  key: keyof ReloadExecutionTelemetry
): number | undefined {
  if (!source) return undefined;
  const value = source[key];
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined;
  return Math.trunc(value);
}

export class ReloadCoordinator {
  private readonly executeReload: ExecuteReload;
  private readonly debounceMs: number;
  private readonly maxCoalesceWaitMs: number;
  private readonly nowMs: () => number;
  private readonly onAudit?: (record: ReloadAuditRecord) => void;
  private readonly readTelemetry?: () => ReloadExecutionTelemetry | undefined;

  private readonly pendingChanges: ReloadChangeEvent[] = [];
  private targetGenerationValue = 0;
  private reloadInFlight = false;
  private disposedFlag = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pendingSinceMs: number | null = null;

  constructor(options: ReloadCoordinatorOptions) {
    if (!options || typeof options.executeReload !== "function") {
      throw new TypeError("ReloadCoordinator requires an executeReload function");
    }
    this.executeReload = options.executeReload;
    this.debounceMs = normalizeWindowMs(options.debounceMs, RELOAD_DEBOUNCE_MS);
    this.maxCoalesceWaitMs = normalizeWindowMs(
      options.maxCoalesceWaitMs,
      RELOAD_MAX_COALESCE_WAIT_MS
    );
    const injectedClock = options.nowMs;
    this.nowMs =
      typeof injectedClock === "function"
        ? injectedClock
        : typeof injectedClock === "number" && Number.isFinite(injectedClock)
          ? () => injectedClock
          : () => performance.now();
    this.onAudit = options.onAudit;
    this.readTelemetry = options.readTelemetry;
  }

  /**
   * Queue a committed config change. Returns immediately (never blocks on the
   * reload itself); the receipt reports the eventual generation for this write.
   */
  schedule(changeEvent: ReloadChangeEvent): ReloadScheduleReceipt {
    const event = normalizeChangeEvent(changeEvent);
    if (this.disposedFlag) {
      return { reloadScheduled: false, targetGeneration: this.targetGenerationValue };
    }
    this.pendingChanges.push(event);
    this.targetGenerationValue += 1;
    const receipt: ReloadScheduleReceipt = {
      reloadScheduled: true,
      targetGeneration: this.targetGenerationValue
    };
    if (this.reloadInFlight) {
      // The single-flight loop drains this into its one coalesced follow-up.
      return receipt;
    }
    const now = this.nowMs();
    if (this.pendingSinceMs === null) this.pendingSinceMs = now;
    const elapsed = Math.max(0, now - this.pendingSinceMs);
    const ceilingRemaining = Math.max(0, this.maxCoalesceWaitMs - elapsed);
    const delay = Math.min(this.debounceMs, ceilingRemaining);
    this.armTimer(delay);
    return receipt;
  }

  isReloadInFlight(): boolean {
    return this.reloadInFlight;
  }

  pendingChangeCount(): number {
    return this.pendingChanges.length;
  }

  currentTargetGeneration(): number {
    return this.targetGenerationValue;
  }

  isDisposed(): boolean {
    return this.disposedFlag;
  }

  /** Clear timers/pending queue. An already-running reload is allowed to settle. */
  dispose(): void {
    this.disposedFlag = true;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.pendingSinceMs = null;
    this.pendingChanges.length = 0;
  }

  private armTimer(delayMs: number): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.pendingSinceMs = null;
      void this.runReloadLoop().catch((err) => {
        console.error("[lucy-reload] unexpected reload coordinator loop error:", err);
      });
    }, Math.max(0, delayMs));
    this.timer.unref?.();
  }

  private async runReloadLoop(): Promise<void> {
    if (this.reloadInFlight || this.disposedFlag) return;
    this.reloadInFlight = true;
    try {
      while (!this.disposedFlag && this.pendingChanges.length > 0) {
        const batchEvents = this.pendingChanges.splice(0, this.pendingChanges.length);
        const generation = this.targetGenerationValue;
        const actors = uniqueValues(batchEvents.map((event) => event.actor));
        const changeTypes = uniqueValues(batchEvents.map((event) => event.changeType));
        const targetScopes = uniqueValues(
          batchEvents
            .map((event) => event.targetScope)
            .filter((scope): scope is string => typeof scope === "string" && scope.length > 0)
        );
        const batch: ReloadExecutionBatch = {
          generation,
          changes: Object.freeze(batchEvents.map((event) => Object.freeze({ ...event }))),
          mergedChangeCount: batchEvents.length,
          actors: Object.freeze(actors),
          changeTypes: Object.freeze(changeTypes),
          targetScopes: Object.freeze(targetScopes)
        };
        await this.executeOne(batch);
      }
    } finally {
      this.reloadInFlight = false;
      if (!this.disposedFlag && this.pendingChanges.length > 0 && this.timer === null) {
        // Defensive: a change queued in the window between the loop guard and
        // clearing the flag still gets a single follow-up on the next turn.
        if (this.pendingSinceMs === null) this.pendingSinceMs = this.nowMs();
        this.armTimer(0);
      }
    }
  }

  private async executeOne(batch: ReloadExecutionBatch): Promise<void> {
    const startedAt = this.nowMs();
    let outcome: ReloadOutcome = "ok";
    let result: void | ReloadExecutionResult | undefined;
    try {
      result = await this.executeReload(batch);
      if (result && typeof result === "object" && result.outcome === "error") {
        outcome = "error";
      }
    } catch {
      outcome = "error";
    }
    let fallbackTelemetry: ReloadExecutionTelemetry | undefined;
    try {
      fallbackTelemetry = this.readTelemetry?.();
    } catch {
      fallbackTelemetry = undefined;
    }
    const resultTelemetry =
      result && typeof result === "object" ? result : undefined;
    const bufferedRequestsReleased =
      telemetryNumber(resultTelemetry, "bufferedRequestsReleased") ??
      telemetryNumber(fallbackTelemetry, "bufferedRequestsReleased") ??
      0;
    const rejected503Count =
      telemetryNumber(resultTelemetry, "rejected503Count") ??
      telemetryNumber(fallbackTelemetry, "rejected503Count") ??
      0;
    const reloadDurationMs = Math.max(0, Math.round(this.nowMs() - startedAt));
    const audit: ReloadAuditRecord = {
      generation: batch.generation,
      mergedChangeCount: batch.mergedChangeCount,
      actors: [...batch.actors],
      changeTypes: [...batch.changeTypes],
      reloadDurationMs,
      bufferedRequestsReleased,
      rejected503Count,
      outcome
    };
    this.emitAudit(audit);
  }

  private emitAudit(record: ReloadAuditRecord): void {
    if (this.onAudit) {
      try {
        this.onAudit(record);
      } catch (error) {
        console.warn("[lucy-reload] audit sink failed:", error);
      }
      return;
    }
    console.info("[lucy-reload]", JSON.stringify({ event: "reload_coalesced", ...record }));
  }
}

export function createReloadCoordinator(
  options: ReloadCoordinatorOptions
): ReloadCoordinator {
  return new ReloadCoordinator(options);
}
