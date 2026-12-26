import {
  COMPILE_SLICE_MAX_MS,
  noteAdmittedWriteProgress
} from "../runtime/authorization-write-liveness.js";

/**
 * Cooperative slicing for large synchronous builds (export CSV, row presentation).
 * better-sqlite3 and string building run on the event loop; one 115k-row export held it for
 * 0.5–1.7 s and starved `/api/livez` (P1-32 / P1-33). Work is done in fixed slices with a
 * macrotask yield between them, so health probes and other requests interleave. The result is
 * identical to the one-shot computation.
 */
export const EXPORT_SLICE_ROWS = 250;

/** Vitest fake timers wrap `setTimeout` with a `clock`. Those timers never fire `setImmediate`. */
function timersAreFake(): boolean {
  return (setTimeout as { clock?: unknown }).clock != null;
}

/**
 * A macrotask timer yield. A `setTimeout(..., 0)` callback runs in the timer
 * phase, which guarantees Node's `poll` phase processes incoming HTTP socket
 * events (`/api/livez`, liveness progress) between slices. `setImmediate` runs
 * in the `check` phase and under a continuous CPU loop can starve `poll`
 * (REQ-0314 PR2 scale UAT ASPG-10/11: HTTP liveness probes missed 3×2s
 * intervals while exports ran). Vitest fake timers never fire real timers, so
 * the fake-timer path resolves through a `MessageChannel` macrotask instead
 * and the promise cannot stay pending.
 */
let compileSliceYieldHook: (() => void) | null = null;
let compileSliceResumeHook: (() => void) | null = null;

/** Compile tracker closes the current sync slice whenever the loop is yielded. */
export function setCompileSliceYieldHook(hook: (() => void) | null, resume?: (() => void) | null): void {
  compileSliceYieldHook = hook;
  compileSliceResumeHook = resume ?? null;
}

export function closeCompileSlice(): void {
  compileSliceYieldHook?.();
}

/** Drop await/I/O wait from the sync slice clock after an awaited catalog read. */
export function resumeCompileSlice(): void {
  compileSliceResumeHook?.();
}

export function yieldToEventLoop(): Promise<void> {
  compileSliceYieldHook?.();
  const resume = (resolve: () => void): void => {
    // Restart the synchronous-slice clock AFTER the yield returns. Without
    // this, the macrotask wait of the yield itself (which can be 10s of ms
    // under 2C contention) was charged to the next slice and reported as a
    // false maxSliceMs overrun.
    compileSliceResumeHook?.();
    resolve();
  };
  if (timersAreFake()) {
    return new Promise<void>((resolve) => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => {
        port1.close();
        port2.close();
        resume(resolve);
      };
      port2.postMessage(0);
    });
  }
  return new Promise<void>((resolve) => {
    setTimeout(() => resume(resolve), 0);
  });
}

/** 占空比让出的上限。再长的同步段也只让出这么久，补算整体不会被拖到无法收敛。 */
export const PAUSE_CAP_MS = 250;
/** 短于该值的同步段不值得起定时器，只做一次宏任务让出。 */
const PAUSE_MIN_STRETCH_MS = 20;

/**
 * P1-39: 占空比让出。一次宏任务让出只给排队的回调一个回合，需要好几跳才能答完的请求
 * （readyz 要读文件、问依赖）会被后台补算的每个同步段各拖一次。较长的同步段之后
 * 空出与之相当的时间（上限 PAUSE_CAP_MS），多跳请求就能在这段空窗里答完。
 * Vitest 假定时器下退化为一次宏任务让出，不会挂起。
 */
export function pauseAfterStretch(stretchMs: number): Promise<void> {
  if (stretchMs < PAUSE_MIN_STRETCH_MS || timersAreFake()) return yieldToEventLoop();
  return new Promise<void>((resolve) => {
    setTimeout(resolve, Math.min(stretchMs, PAUSE_CAP_MS));
  });
}

/** `fn` is applied per slice (it must be row-independent); outputs are concatenated in order. */
export async function mapSlicesYielding<T, R>(
  items: readonly T[],
  fn: (slice: T[]) => R[],
  size: number = EXPORT_SLICE_ROWS
): Promise<R[]> {
  const out: R[] = [];
  for (let start = 0; start < items.length; start += size) {
    if (start > 0) await yieldToEventLoop();
    for (const row of fn(items.slice(start, start + size))) out.push(row);
  }
  return out;
}

/**
 * REQ-0173 SC-10 cold-start batching: whether the synchronous stretch since
 * `startedAt` has reached half the compile slice budget. Callers check it per
 * item and only then await {@link yieldToEventLoop}.
 */
/**
 * Cold-start catalog/source-map batching keeps the historical 100ms slice
 * budget (50ms half-budget yield). REQ-0316 tightened only the policy-compile
 * slice budget (`COMPILE_SLICE_MAX_MS = 16`), not these read-only builders.
 */
export const COLD_START_SLICE_MAX_MS = 100;

export function coldStartSliceSpent(startedAt: number): boolean {
  return performance.now() - startedAt >= COLD_START_SLICE_MAX_MS / 2;
}

const COLD_START_SORT_RUN = 1024;

/** Stable merge sort of `items` with {@link coldStartSliceSpent} yields; same order as `Array.prototype.sort`. */
export async function sortColdStartSliced<T>(items: readonly T[], compare: (a: T, b: T) => number): Promise<T[]> {
  let sliceStarted = performance.now();
  let runs: T[][] = [];
  for (let start = 0; start < items.length; start += COLD_START_SORT_RUN) {
    if (coldStartSliceSpent(sliceStarted)) {
      await yieldToEventLoop();
      sliceStarted = performance.now();
    }
    runs.push(items.slice(start, start + COLD_START_SORT_RUN).sort(compare));
  }
  while (runs.length > 1) {
    const merged: T[][] = [];
    for (let index = 0; index < runs.length; index += 2) {
      const left = runs[index]!;
      const right = runs[index + 1];
      if (!right) {
        merged.push(left);
        continue;
      }
      const out: T[] = [];
      let i = 0;
      let j = 0;
      while (i < left.length || j < right.length) {
        if (coldStartSliceSpent(sliceStarted)) {
          await yieldToEventLoop();
          sliceStarted = performance.now();
        }
        out.push(j >= right.length || (i < left.length && compare(left[i]!, right[j]!) <= 0) ? left[i++]! : right[j++]!);
      }
      merged.push(out);
    }
    runs = merged;
  }
  return runs[0] ?? [];
}

/** Leave scheduling headroom below the maximum compile slice duration. */

export async function yieldCompileSlice(elapsedMs: number): Promise<boolean> {
  if (elapsedMs < COMPILE_SLICE_MAX_MS / 2) return false;
  noteAdmittedWriteProgress();
  await yieldToEventLoop();
  return true;
}
