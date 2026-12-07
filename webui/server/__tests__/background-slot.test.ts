import { afterEach, describe, expect, it, vi } from "vitest";
import {
  backgroundSlotBusy,
  configureBackgroundSlotRssCeiling,
  resetBackgroundSlotRssCeilingForTests,
  tryAcquireBackgroundSlot,
  withBackgroundSlot
} from "../runtime/background-slot.js";
import { beginHeavyWrite, resetHeavyWriteCooldownForTests } from "../runtime/heavy-write-activity.js";

afterEach(() => {
  vi.useRealTimers();
  resetBackgroundSlotRssCeilingForTests();
  resetHeavyWriteCooldownForTests();
});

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

describe("background slot — REQ-0213 SC-12 write-tail gates", () => {
  const MIB = 1024 * 1024;

  it("stays busy for the 5 s cooldown after a write ends, then frees", () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const end = beginHeavyWrite({ cooldownMs: 5_000 });
    end();
    expect(backgroundSlotBusy()).toBe(true);
    expect(tryAcquireBackgroundSlot()).toBeUndefined();
    vi.setSystemTime(10_000 + 4_999);
    expect(backgroundSlotBusy()).toBe(true);
    vi.setSystemTime(10_000 + 5_000);
    expect(backgroundSlotBusy()).toBe(false);
    tryAcquireBackgroundSlot()!();
  });

  it("RSS soft ceiling is off by default (the test process itself is above 450 MiB)", () => {
    expect(backgroundSlotBusy()).toBe(false);
  });

  it("refuses the slot at/above the configured RSS ceiling and admits again after it falls", () => {
    let rss = 400 * MIB;
    configureBackgroundSlotRssCeiling(450 * MIB, () => rss);
    const below = tryAcquireBackgroundSlot();
    expect(below).toBeTypeOf("function");
    below!();
    rss = 450 * MIB;
    expect(backgroundSlotBusy()).toBe(true);
    expect(tryAcquireBackgroundSlot()).toBeUndefined();
    rss = 449 * MIB;
    const again = tryAcquireBackgroundSlot();
    expect(again).toBeTypeOf("function");
    again!();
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
