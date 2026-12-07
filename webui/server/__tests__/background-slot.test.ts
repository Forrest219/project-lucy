import { afterEach, describe, expect, it, vi } from "vitest";
import {
  backgroundSlotBusy,
  tryAcquireBackgroundSlot,
  withBackgroundSlot
} from "../runtime/background-slot.js";
import { beginHeavyWrite } from "../runtime/heavy-write-activity.js";

afterEach(() => { vi.useRealTimers(); });

describe("background slot", () => {
  it("admits one periodic helper at a time and releases idempotently", () => {
    const first = tryAcquireBackgroundSlot();
    expect(first).toBeTypeOf("function");
    expect(backgroundSlotBusy()).toBe(true);
    expect(tryAcquireBackgroundSlot()).toBeUndefined();
    first!();
    first!();
    expect(backgroundSlotBusy()).toBe(false);
    const second = tryAcquireBackgroundSlot();
    expect(second).toBeTypeOf("function");
    second!();
  });

  it("is unavailable while an admin write is running", () => {
    const endWrite = beginHeavyWrite();
    expect(backgroundSlotBusy()).toBe(true);
    expect(tryAcquireBackgroundSlot()).toBeUndefined();
    endWrite();
    expect(backgroundSlotBusy()).toBe(false);
  });
});

describe("withBackgroundSlot", () => {
  it("serializes overlapping jobs instead of dropping them", async () => {
    vi.useFakeTimers();
    const order: string[] = [];
    let releaseFirst!: () => void;
    const first = withBackgroundSlot(() => new Promise<void>((resolve) => {
      order.push("first:start");
      releaseFirst = () => { order.push("first:end"); resolve(); };
    }));
    const second = withBackgroundSlot(async () => { order.push("second:run"); });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(order).toEqual(["first:start"]);
    releaseFirst();
    await first;
    await vi.advanceTimersByTimeAsync(5_000);
    await second;
    expect(order).toEqual(["first:start", "first:end", "second:run"]);
    expect(backgroundSlotBusy()).toBe(false);
  });

  it("releases the slot when the job throws", async () => {
    await expect(withBackgroundSlot(async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(backgroundSlotBusy()).toBe(false);
  });

  it("gives up after the attempt limit so a stuck holder cannot pin the caller", async () => {
    vi.useFakeTimers();
    const holder = tryAcquireBackgroundSlot()!;
    let ran = false;
    const waiting = withBackgroundSlot(async () => { ran = true; }, { retryMs: 1_000, maxAttempts: 3 });
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(waiting).resolves.toBe(false);
    expect(ran).toBe(false);
    holder();
  });
});
