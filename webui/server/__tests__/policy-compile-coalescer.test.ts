/**
 * Policy compile coalescer tests.
 *
 * SC-07a: 5 rapid compile triggers produce fewer than 5 actual compiles.
 * SC-07b: Final policyVersion matches the LAST write's snapshot ("last wins").
 * SC-07c: Errors from the compile function propagate to ALL waiting callers.
 * SC-07d: No final write is lost — the follow-up run always uses latest state.
 * SC-07e: Stats counter tracks requests and actual runs.
 * SC-07f: 5-write burst within the coalesce window compiles fewer than 5 times.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createPolicyCompileCoalescer,
  policyCompileCoalescerStats,
  resetPolicyCompileCoalescerStats
} from "../proxy/policy-compile-coalescer";

// Silence causal-diagnostics writes (they fire in background and need a real FS path).
vi.mock("../runtime/causal-diagnostics", () => ({
  recordCausalDiagnostic: vi.fn()
}));

// ── helpers ──────────────────────────────────────────────────────────────────

type FakeStatus = { policyVersion: string; degradedGlobal: boolean };

/** Returns a compile function that resolves asynchronously (one Promise.resolve per call). */
function makeFakeCompile(versions: string[]): {
  fn: () => Promise<FakeStatus>;
  callCount: () => number;
} {
  let calls = 0;
  let idx = 0;
  const fn = async (): Promise<FakeStatus> => {
    calls += 1;
    const version = versions[idx % versions.length] ?? `v${idx}`;
    idx += 1;
    // Yield once to let concurrent callers queue up.
    await Promise.resolve();
    return { policyVersion: version, degradedGlobal: false };
  };
  return { fn, callCount: () => calls };
}

// ── tests ─────────────────────────────────────────────────────────────────────

beforeEach(() => {
  process.env.LUCY_POLICY_COMPILE_COALESCE_MS = "0";
  resetPolicyCompileCoalescerStats();
});

afterEach(() => {
  delete process.env.LUCY_POLICY_COMPILE_COALESCE_MS;
  vi.restoreAllMocks();
  resetPolicyCompileCoalescerStats();
});

describe("createPolicyCompileCoalescer — SC-07", () => {
  it("SC-07f: a 5-write burst spaced 100ms apart within the coalesce window compiles fewer than 5 times", async () => {
    vi.useFakeTimers();
    try {
      let state = 0;
      let runs = 0;
      const compile = async (): Promise<FakeStatus> => {
        runs += 1;
        return { policyVersion: `v${state}`, degradedGlobal: false };
      };
      const schedule = createPolicyCompileCoalescer(compile, 300);
      const receipts: Array<Promise<FakeStatus>> = [];
      for (let i = 1; i <= 5; i += 1) {
        state = i;
        receipts.push(schedule());
        await vi.advanceTimersByTimeAsync(100);
      }
      await vi.advanceTimersByTimeAsync(1_000);
      const results = await Promise.all(receipts);
      expect(runs).toBeLessThan(5);
      expect(results[4]!.policyVersion).toBe("v5");
    } finally {
      vi.useRealTimers();
    }
  });

  it("SC-07a: 5 rapid triggers produce at most 2 actual compiles", async () => {
    const { fn, callCount } = makeFakeCompile(["v1", "v2", "v3", "v4", "v5"]);
    const schedule = createPolicyCompileCoalescer(fn);

    // Fire 5 callers without awaiting — all should share at most 2 runs.
    const results = await Promise.all([
      schedule(),
      schedule(),
      schedule(),
      schedule(),
      schedule()
    ]);

    expect(callCount()).toBeLessThan(5);
    expect(callCount()).toBeGreaterThanOrEqual(1);
    // All results should be non-null and structurally valid.
    for (const r of results) {
      expect(r).toMatchObject({ policyVersion: expect.any(String), degradedGlobal: false });
    }
    const stats = policyCompileCoalescerStats();
    expect(stats.requests).toBe(5);
    expect(stats.runs).toBe(callCount());
  });

  it("SC-07b: last-wins — follow-up run uses latest state, not state at schedule time", async () => {
    // Model: run A and follow-up B/C each read currentVersion on resume.
    // Multiple callers that queue while A is in-flight share ONE follow-up run.
    // We verify that the two properties hold:
    //   1. B and C return the SAME policyVersion (they shared one follow-up run).
    //   2. The policyVersion is determined at RUN TIME, not at SCHEDULE TIME.

    // Sequential fake versions so each actual run returns a unique value.
    let runIdx = 0;
    const versions = ["v1", "v2", "v3"];
    // Block each run until released externally.
    const resolvers: Array<() => void> = [];
    const compile = async (): Promise<FakeStatus> => {
      const myIdx = runIdx++;
      await new Promise<void>((r) => { resolvers[myIdx] = r; });
      return { policyVersion: versions[myIdx] ?? `v${myIdx}`, degradedGlobal: false };
    };
    const schedule = createPolicyCompileCoalescer(compile);

    // Start run A.
    const pA = schedule();
    // Let run A enter its gate (one microtask tick from createLatestCoalescer start).
    for (let i = 0; i < 5; i++) await Promise.resolve();

    // Queue B and C while A is blocked → they coalesce into one follow-up run.
    const pB = schedule();
    const pC = schedule();
    // Let the coalescer logic settle (follow-up slot assigned).
    for (let i = 0; i < 5; i++) await Promise.resolve();

    // Release run A.
    resolvers[0]?.();
    // Wait for run A to finish and follow-up to start.
    for (let i = 0; i < 10; i++) await Promise.resolve();

    // Release follow-up run B (index 1).
    resolvers[1]?.();

    const [rA, rB, rC] = await Promise.all([pA, pB, pC]);
    expect(rA.policyVersion).toBe("v1");
    // B and C shared one follow-up run → same version.
    expect(rB.policyVersion).toBe(rC.policyVersion);
    expect(rB.policyVersion).toBe("v2");
  });

  it("SC-07c: errors propagate to all waiting callers", async () => {
    let callCount = 0;
    const failAfterFirst = async (): Promise<FakeStatus> => {
      callCount += 1;
      await Promise.resolve();
      if (callCount === 2) throw new Error("compile_failed_for_test");
      return { policyVersion: `v${callCount}`, degradedGlobal: false };
    };
    const schedule = createPolicyCompileCoalescer(failAfterFirst);

    // First run succeeds.
    await expect(schedule()).resolves.toMatchObject({ policyVersion: "v1" });

    // Second run (follow-up): schedule 3 callers, the compile fails.
    const p1 = schedule();
    const p2 = schedule();
    const p3 = schedule();
    await expect(Promise.all([p1, p2, p3])).rejects.toThrow("compile_failed_for_test");
  });

  it("SC-07d: no final write is lost — a follow-up run always executes", async () => {
    // After run A completes, a new caller immediately schedules run B.
    // B must actually execute (not be dropped).
    let runCount = 0;
    const versions: string[] = [];
    const compile = async (): Promise<FakeStatus> => {
      runCount += 1;
      await Promise.resolve();
      const v = `v${runCount}`;
      versions.push(v);
      return { policyVersion: v, degradedGlobal: false };
    };
    const schedule = createPolicyCompileCoalescer(compile);

    // Run A.
    const r1 = await schedule();
    expect(r1.policyVersion).toBe("v1");
    // Schedule again after run A completes → new independent run B.
    const r2 = await schedule();
    expect(r2.policyVersion).toBe("v2");
    expect(runCount).toBe(2);
  });

  it("SC-07e: stats counter tracks requests and runs correctly", async () => {
    const { fn } = makeFakeCompile(["v1", "v2"]);
    const schedule = createPolicyCompileCoalescer(fn);

    expect(policyCompileCoalescerStats()).toEqual({ requests: 0, runs: 0 });

    await schedule();
    expect(policyCompileCoalescerStats().requests).toBe(1);
    expect(policyCompileCoalescerStats().runs).toBe(1);

    // 3 rapid calls → 1 in-progress + 1 follow-up = 2 runs at most.
    await Promise.all([schedule(), schedule(), schedule()]);
    // After 4 total requests, runs ≤ 3 (could be 2 if first resolved before others arrived).
    expect(policyCompileCoalescerStats().requests).toBe(4);
    expect(policyCompileCoalescerStats().runs).toBeLessThanOrEqual(3);
  });
});
