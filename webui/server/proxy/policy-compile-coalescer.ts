/**
 * Post-write policy compile/reload coalescer.
 *
 * Routes post-write compile triggers through createLatestCoalescer so that N
 * concurrent callers produce at most 2 compiles — one in-progress run and one
 * follow-up run with the LATEST on-disk state. Each actual run re-reads
 * access.yaml + source map + enabled tables, so "last writer wins".
 *
 * Worker offload NOT done: commitEffectivePolicyUnlocked reads and writes
 * module-level state (effectivePolicyRef, sourceMapState, etc.) referenced by
 * every in-flight request handler. The result type also contains non-structured-
 * clone-serializable values (compiled row-policy predicate closures in
 * RoleCompileMemo). Moving the compile to a Worker requires a large IPC refactor.
 * The existing touchCompileRoleSlice / yieldCompileSlice mechanism already limits
 * individual synchronous blocks to ≤100ms inside compile loops.
 *
 * Write-receipt consistency: each caller awaits the same follow-up compile run.
 * The follow-up always reads the latest on-disk state which includes every write
 * that completed before the follow-up started. No caller receives a policyVersion
 * older than its own write; the receipt is only returned after the coalesced
 * compile finishes.
 */

import { createLatestCoalescer } from "../runtime/latest-coalescer.js";
import { recordCausalDiagnostic } from "../runtime/causal-diagnostics.js";
import { currentPolicyDiskWriteSeq, recordPolicyCompileFailure } from "./policy-sync-state.js";

export type AnyPolicyRuntimeStatus = { policyVersion: string; degradedGlobal: boolean };

// Module-level counters (reset-able for tests).
let _requests = 0;
let _runs = 0;

export function policyCompileCoalesceWindowMs(): number {
  const raw = Number(process.env.LUCY_POLICY_COMPILE_COALESCE_MS);
  return Number.isFinite(raw) && raw >= 0 ? raw : 300;
}

/** Coalescer stats accumulated since last reset. */
export function policyCompileCoalescerStats(): { requests: number; runs: number } {
  return { requests: _requests, runs: _runs };
}

/** Reset stats — for tests only. */
export function resetPolicyCompileCoalescerStats(): void {
  _requests = 0;
  _runs = 0;
}

/**
 * Wraps a compile function with trailing-edge coalescing plus an optional
 * debounce window. N callers that arrive while a compile is in-progress all
 * share ONE follow-up run. The compile function re-reads the latest state each
 * time, so the follow-up always produces the final consistent snapshot.
 *
 * recordCausalDiagnostic is called with kind="policy_compile" at the end of
 * each actual compile run, recording compileMs, total request count, and actual
 * run count (coalescing ratio = requests / runs).
 */
export function createPolicyCompileCoalescer<T extends AnyPolicyRuntimeStatus>(
  compileFn: (capturedSeq: number) => Promise<T>,
  windowMs: number = policyCompileCoalesceWindowMs()
): () => Promise<T> {
  const coalesced = createLatestCoalescer(async (_key: string): Promise<T> => {
    // Debounce window: a burst of writes within windowMs collapses into this run
    // plus at most one follow-up, instead of N sequential compiles.
    if (windowMs > 0) await new Promise((resolve) => setTimeout(resolve, windowMs));
    // REQ-0302: capture AFTER the debounce window and BEFORE the compile reads
    // disk, so writes merged into this run are covered and later writes stay lagging.
    const capturedSeq = currentPolicyDiskWriteSeq();
    _runs += 1;
    const runRequests = _requests;
    const startMs = performance.now();
    let outcome = "ok";
    let result: T | undefined;
    try {
      result = await compileFn(capturedSeq);
      return result;
    } catch (err) {
      outcome = "error";
      recordPolicyCompileFailure(err);
      throw err;
    } finally {
      const compileMs = Math.round(performance.now() - startMs);
      recordCausalDiagnostic({
        kind: "policy_compile",
        faultDomain: "local_congestion",
        origin: "coalesced_trigger",
        outcome,
        timingsMs: { compileMs },
        evidence: {
          requests: runRequests,
          runs: _runs,
          policyVersion: result?.policyVersion ?? null,
          degradedGlobal: result?.degradedGlobal ?? null
        }
      });
    }
  });

  return function scheduleCoalescedCompile(): Promise<T> {
    _requests += 1;
    return coalesced("default");
  };
}
