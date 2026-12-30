import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { reserveTraceReader } from "../admin/trace-reader-admission.js";
import { MIB, reconciliationReservedBytes, resetReconciliationMemoryBudgetForTests } from "../admin/reconciliation-memory-budget.js";

vi.mock("node:fs/promises", () => ({ readFile: async () => "max" }));
const reclaim = vi.hoisted(() => vi.fn());
vi.mock("../yaml-parse-async.js", () => ({ releaseIdleYamlWorker: reclaim }));
const current = (mib: number) => vi.stubEnv("LUCY_RECONCILIATION_CONTAINER_CURRENT_BYTES", String(mib * MIB));
beforeEach(() => {
  vi.stubEnv("LUCY_RECONCILIATION_CONTAINER_LIMIT_BYTES", String(4096 * MIB));
  current(2990);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  reclaim.mockReset();
  resetReconciliationMemoryBudgetForTests();
});
const run = (deadline = performance.now() + 3000, signal = new AbortController().signal) =>
  reserveTraceReader(deadline, signal);

it("requires a fresh 256 MiB reservation after physical release", async () => {
  reclaim.mockImplementation(async () => { current(2816); return true; });
  const admission = await run();
  expect(admission.ok).toBe(true);
  expect(reclaim).toHaveBeenCalledTimes(1);
  expect(reconciliationReservedBytes()).toBe(256 * MIB);
  if (admission.ok) admission.release();
  expect(reconciliationReservedBytes()).toBe(0);
});
it("never grants on a busy parser, persistently high usage, expired window or abort", async () => {
  reclaim.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  expect((await run()).ok).toBe(false);
  expect((await run()).ok).toBe(false);
  expect((await run(0)).ok).toBe(false);
  const controller = new AbortController();
  reclaim.mockImplementationOnce(async () => { current(0); controller.abort(); return true; });
  expect((await run(undefined, controller.signal)).ok).toBe(false);
  expect(reclaim).toHaveBeenCalledTimes(3);
  expect(reconciliationReservedBytes()).toBe(0);
});
it("uses no more than the remaining wait and skips release for healthy headroom", async () => {
  vi.useFakeTimers();
  reclaim.mockImplementation(() => new Promise(() => {}));
  const result = run(performance.now() + 50);
  await vi.advanceTimersByTimeAsync(51);
  expect((await result).ok).toBe(false);
  current(10);
  const healthy = await run();
  expect(healthy.ok).toBe(true);
  expect(reclaim).toHaveBeenCalledTimes(1);
  if (healthy.ok) healthy.release();
});

it("does not treat an unreadable second limit as an unlimited deployment", async () => {
  reclaim.mockImplementation(async () => {
    vi.stubEnv("VITEST", undefined);
    vi.stubEnv("LUCY_RECONCILIATION_CONTAINER_LIMIT_BYTES", undefined);
    return true;
  });
  expect((await run()).ok).toBe(false);
  expect(reconciliationReservedBytes()).toBe(0);
});
it.each(["timeout", "abort"])("releases a late reservation after %s during the second measurement", async cause => {
  vi.useFakeTimers();
  const budget = await import("../admin/reconciliation-memory-budget.js");
  const original = budget.tryReserveBackgroundHelper;
  let finish!: () => void;
  const slow = new Promise<void>(resolve => { finish = resolve; });
  const spy = vi.spyOn(budget, "tryReserveBackgroundHelper").mockImplementation(async (label, options) => {
    if (options?.requireKnownLimit) await slow;
    return original(label, options);
  });
  try {
    const controller = new AbortController();
    reclaim.mockImplementationOnce(async () => { current(100); return true; });
    const result = run(3000, controller.signal);
    await vi.advanceTimersByTimeAsync(5);
    expect(spy).toHaveBeenCalledTimes(2);
    if (cause === "abort") controller.abort();
    else await vi.advanceTimersByTimeAsync(500);
    expect((await result).ok).toBe(false);
    finish();
    await vi.advanceTimersByTimeAsync(1);
    expect(reconciliationReservedBytes()).toBe(0);
  } finally {
    finish();
    spy.mockRestore();
  }
});
