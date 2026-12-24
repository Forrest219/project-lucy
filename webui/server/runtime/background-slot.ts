import { heavyWriteActive } from "./heavy-write-activity.js";
import { tryReserveBackgroundHelper } from "../admin/reconciliation-memory-budget.js";

/**
 * One slot for the control plane's periodic helpers that add a child process
 * or a Worker on top of the main process: the ktx status probe, the diagnostic
 * collector and trace maintenance. They all run on 10-60 s timers that line up
 * once a minute; measured together they add 150-180 MiB over the idle floor
 * and crossed the 576 MiB admission line. With one slot at most one of them is
 * resident at a time, and none starts while an admin write is running.
 */
let held = false;

export function backgroundSlotBusy(): boolean {
  return held || heavyWriteActive();
}

/** Returns the idempotent release function, or undefined when the slot is not free. */
export function tryAcquireBackgroundSlot(): (() => void) | undefined {
  if (backgroundSlotBusy()) return undefined;
  held = true;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    held = false;
  };
}

type SlotOptions = { retryMs?: number; maxAttempts?: number };

/**
 * Runs `run` once the slot is free, retrying every `retryMs` (timers are
 * unref'd). Resolves false when the slot never freed within `maxAttempts`, in
 * which case the caller's own next tick tries again.
 */
export async function withBackgroundSlot(run: () => Promise<unknown>, options: SlotOptions = {}): Promise<boolean> {
  const { retryMs = 2_000, maxAttempts = 15 } = options;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const release = tryAcquireBackgroundSlot();
    if (release) {
      // REQ-0289 Plan §2.3 A / F09：先取得槽，再做与对账共享的内存预留；
      // 预留失败立即退槽，不 fork，按原重试节奏延期。
      const admission = await tryReserveBackgroundHelper("background-slot");
      if (admission.ok) {
        try {
          await run();
          return true;
        } finally {
          admission.release();
          release();
        }
      }
      release();
    }
    await new Promise<void>((resolve) => setTimeout(resolve, retryMs).unref());
  }
  return false;
}
