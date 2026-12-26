import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DiagnosticSnapshotService,
  type DiagnosticSnapshotUatTrigger
} from "../runtime/diagnostic-snapshot.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

describe("DiagnosticSnapshotService UAT hooks", () => {
  it("passes the UAT trigger to the collector and refuses a second concurrent collect", async () => {
    const gate = deferred<Record<string, unknown>>();
    const triggers: Array<DiagnosticSnapshotUatTrigger | undefined> = [];
    const service = new DiagnosticSnapshotService({
      collect: async (_signal, trigger) => {
        triggers.push(trigger);
        return gate.promise;
      }
    });
    const trigger: DiagnosticSnapshotUatTrigger = {
      opId: "ops_0123456789abcdef0123456789abcdef",
      steps: ["read_project"],
      holdMs: 10
    };
    expect(service.tickForceForUat(trigger)).toBe(true);
    expect(service.tickForceForUat(trigger)).toBe(false);
    expect(service.isCollecting()).toBe(true);
    gate.resolve({ status: "ok" });
    await service.waitUntilIdle();
    expect(triggers).toEqual([trigger]);
    expect(service.isCollecting()).toBe(false);
    await service.close();
  });

  it("records skipped forced triggers and refuses them while the minimum cooldown is active", async () => {
    let cooling = true;
    let collects = 0;
    const skips: string[] = [];
    const service = new DiagnosticSnapshotService({
      collect: async () => {
        collects += 1;
        return { status: "ok" };
      },
      cooldownActive: () => cooling,
      onSkip: (reason) => skips.push(reason)
    });
    const trigger: DiagnosticSnapshotUatTrigger = {
      opId: "ops_0123456789abcdef0123456789abcdef",
      steps: ["read_project"],
      holdMs: 10
    };
    expect(service.tickForceForUat(trigger)).toBe(false);
    expect(service.tickForceForUat(trigger)).toBe(false);
    expect(skips).toEqual(["cooldown", "cooldown"]);
    expect(collects).toBe(0);

    cooling = false;
    expect(service.tickForceForUat(trigger)).toBe(true);
    expect(service.tickForceForUat(trigger)).toBe(false);
    expect(skips).toEqual(["cooldown", "cooldown", "in_flight"]);
    await service.waitUntilIdle();
    expect(collects).toBe(1);
    await service.close();
  });

  it("pauses and resumes only the periodic timer without aborting the current collect", async () => {
    const gate = deferred<Record<string, unknown>>();
    let aborted = false;
    const service = new DiagnosticSnapshotService({
      collect: async (signal) => {
        signal.addEventListener("abort", () => { aborted = true; });
        return gate.promise;
      }
    });
    service.start();
    expect(service.isBackgroundEnabled()).toBe(true);
    service.tickForce();
    expect(service.isCollecting()).toBe(true);
    service.setBackgroundEnabledForUat(false);
    expect(service.isBackgroundEnabled()).toBe(false);
    expect(aborted).toBe(false);
    gate.resolve({ status: "ok" });
    await service.waitUntilIdle();
    service.setBackgroundEnabledForUat(true);
    expect(service.isBackgroundEnabled()).toBe(true);
    await service.close();
  });
});

describe("DiagnosticSnapshotService deferred first tick (split startup)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("deferFirstTick holds the first collect until the first interval tick, cadence unchanged after", async () => {
    vi.useFakeTimers();
    let mono = 0;
    let collectCount = 0;
    const service = new DiagnosticSnapshotService({
      intervalMs: 10_000,
      monotonicNow: () => mono,
      wallNow: () => new Date("2026-12-03T00:00:00.000Z"),
      collect: async () => {
        collectCount += 1;
        return { status: "ok" };
      }
    });

    service.start({ deferFirstTick: true });
    expect(service.isBackgroundEnabled()).toBe(true);
    await Promise.resolve();
    expect(collectCount).toBe(0);
    expect(service.readPublished().diagnostics.freshness).toBe("unknown");

    mono = 10_000;
    await vi.advanceTimersByTimeAsync(10_000);
    await service.waitUntilIdle();
    expect(collectCount).toBe(1);
    expect(service.readPublished().diagnostics.freshness).toBe("fresh");

    mono = 20_000;
    await vi.advanceTimersByTimeAsync(10_000);
    await service.waitUntilIdle();
    expect(collectCount).toBe(2);
    await service.close();
  });

  it("default start keeps the immediate first collect (legacy mode)", async () => {
    vi.useFakeTimers();
    let collectCount = 0;
    const service = new DiagnosticSnapshotService({
      intervalMs: 10_000,
      monotonicNow: () => 0,
      wallNow: () => new Date("2026-12-03T00:00:00.000Z"),
      collect: async () => {
        collectCount += 1;
        return { status: "ok" };
      }
    });

    service.start();
    expect(collectCount).toBe(1);
    await service.close();
  });
});
