import { afterEach, expect, it, vi } from "vitest";
import { scheduleIdleReadWorker } from "../admin/idle-read-worker.js";
import { MIB } from "../admin/reconciliation-memory-budget.js";

afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

it.each([0, 1])("keeps normal polling warm and reclaims under cgroup pressure (+%i byte)", async extra => {
  vi.useFakeTimers();
  vi.stubEnv("LUCY_RECONCILIATION_CONTAINER_LIMIT_BYTES", String(4096 * MIB));
  vi.stubEnv("LUCY_RECONCILIATION_CONTAINER_CURRENT_BYTES", String(2560 * MIB + extra));
  const reclaim = vi.fn();
  scheduleIdleReadWorker(reclaim);
  await vi.advanceTimersByTimeAsync(34_999);
  expect(reclaim).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(reclaim).toHaveBeenCalledTimes(extra);
  await vi.advanceTimersByTimeAsync(145_000);
  expect(reclaim).toHaveBeenCalledTimes(1);
});
it("ignores a late pressure sample after reuse, even if the worker has gone idle again", async () => {
  vi.useFakeTimers();
  const reclaim = vi.fn();
  let finish!: (high: boolean) => void;
  const cancel = scheduleIdleReadWorker(reclaim, () => new Promise(resolve => { finish = resolve; }));
  await vi.advanceTimersByTimeAsync(35_000);
  cancel();
  scheduleIdleReadWorker(reclaim, async () => { throw new Error("sampling unavailable"); });
  finish(true);
  await vi.advanceTimersByTimeAsync(179_999);
  expect(reclaim).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(reclaim).toHaveBeenCalledTimes(1);
});
