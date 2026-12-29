import { it, expect, vi } from "vitest";
import { makeVerifyInput, makeSpi, makeProof } from "./managed-fixtures";
import { monitorManagedReceipt } from "../managed/renewal";

it("renews every 20s after intake closes, expires offline and never makes reads on demand", async () => {
  vi.useFakeTimers();
  try {
    let elapsed = 0;
    const input = makeVerifyInput();
    const first = input.session.serverNowSeconds;
    input.session.managedBatchEnabled = false;
    const probe = vi.fn(() => input);
    const watch = monitorManagedReceipt("r1", probe, () => elapsed);
    expect(watch.valid()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(watch.valid()).toBe(true);
    expect(watch.valid()).toBe(true);
    expect(probe).toHaveBeenCalledTimes(1);
    input.spi = makeSpi(async () => ({ok:false, code:"timeout"})).spi;
    elapsed = 20;
    input.session.serverNowSeconds = first + elapsed;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(probe).toHaveBeenCalledTimes(2);
    expect(watch.valid()).toBe(true);
    elapsed = 55;
    expect(watch.valid()).toBe(false);
    watch.stop();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(probe).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});

it("revokes immediately, rejects another receipt and never revives a stopped monitor", async () => {
  vi.useFakeTimers();
  try {
    const input = makeVerifyInput();
    const watch = monitorManagedReceipt("r1", () => input);
    const other = monitorManagedReceipt("r2", () => input);
    await vi.advanceTimersByTimeAsync(1);
    expect(watch.valid()).toBe(true);
    expect(other.valid()).toBe(false);
    input.session.receiptGuard.markRevoked("r1");
    expect(watch.valid()).toBe(false);
    watch.stop();
    other.stop();
    let resolve!: () => void;
    const wait = new Promise<void>((done) => { resolve = done; });
    const pending = monitorManagedReceipt("r1", () => makeVerifyInput({
      spi: makeSpi(async () => { await wait; return {ok:true, data:makeProof()}; }).spi,
    }));
    pending.stop();
    resolve();
    await vi.advanceTimersByTimeAsync(1);
    expect(pending.valid()).toBe(false);
  } finally { vi.useRealTimers(); }
});
