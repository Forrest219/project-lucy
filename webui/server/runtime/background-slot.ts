import { heavyWriteActive, heavyWriteCoolingDown } from "./heavy-write-activity.js";

/**
 * One slot for the control plane's periodic helpers that add a child process
 * or a Worker on top of the main process: the ktx status probe, the diagnostic
 * collector and trace maintenance. They all run on 10-60 s timers that line up
 * once a minute; measured together they add 150-180 MiB over the idle floor
 * and crossed the 576 MiB admission line. With one slot at most one of them is
 * resident at a time, and none starts while an admin write is running.
 */
let held = false;

/**
 * REQ-0213 SC-12 — optional main-process RSS soft ceiling. OFF by default
 * (test runners sit above any production ceiling); only the production split
 * control plane switches it on.
 */
let rssCeilingBytes: number | undefined;
let readRss: () => number = () => process.memoryUsage().rss;

export function configureBackgroundSlotRssCeiling(ceilingBytes: number, readRssBytes?: () => number): void {
  rssCeilingBytes = ceilingBytes;
  readRss = readRssBytes ?? (() => process.memoryUsage().rss);
}

export function resetBackgroundSlotRssCeilingForTests(): void {
  rssCeilingBytes = undefined;
  readRss = () => process.memoryUsage().rss;
}

export function backgroundSlotRssAboveCeiling(): boolean {
  return rssCeilingBytes !== undefined && readRss() >= rssCeilingBytes;
}

export function backgroundSlotBusy(): boolean {
  return held || heavyWriteActive() || heavyWriteCoolingDown() || backgroundSlotRssAboveCeiling();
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
      try {
        await run();
        return true;
      } finally {
        release();
      }
    }
    await new Promise<void>((resolve) => setTimeout(resolve, retryMs).unref());
  }
  return false;
}
