import { afterEach, describe, expect, it } from "vitest";
import {
  beginHeavyWrite,
  heavyWriteActive,
  heavyWriteCoolingDown,
  resetHeavyWriteCooldownForTests
} from "../runtime/heavy-write-activity.js";
import { DiagnosticSnapshotService } from "../runtime/diagnostic-snapshot.js";

describe("heavy write activity", () => {
  it("counts overlapping writes and ignores a repeated end", () => {
    expect(heavyWriteActive()).toBe(false);
    const first = beginHeavyWrite();
    const second = beginHeavyWrite();
    first();
    first();
    expect(heavyWriteActive()).toBe(true);
    second();
    expect(heavyWriteActive()).toBe(false);
  });
});

describe("heavy write cooldown (REQ-0213 SC-12)", () => {
  afterEach(() => resetHeavyWriteCooldownForTests());

  it("is not active but cooling for the declared window after the write ends", () => {
    let now = 1_000;
    const clock = () => now;
    const end = beginHeavyWrite({ cooldownMs: 5_000, now: clock });
    expect(heavyWriteActive()).toBe(true);
    expect(heavyWriteCoolingDown(clock)).toBe(false);
    end();
    expect(heavyWriteActive()).toBe(false);
    expect(heavyWriteCoolingDown(clock)).toBe(true);
    now = 1_000 + 4_999;
    expect(heavyWriteCoolingDown(clock)).toBe(true);
    now = 1_000 + 5_000;
    expect(heavyWriteCoolingDown(clock)).toBe(false);
  });

  it("a write without a cooldown leaves no window", () => {
    const end = beginHeavyWrite();
    end();
    expect(heavyWriteCoolingDown()).toBe(false);
  });
});

describe("DiagnosticSnapshotService deferral", () => {
  let service: DiagnosticSnapshotService | undefined;
  afterEach(async () => { await service?.close(); });

  function create(deferWhile: () => boolean) {
    let now = 0;
    let collects = 0;
    service = new DiagnosticSnapshotService({
      collect: async () => { collects += 1; return {}; },
      monotonicNow: () => now,
      intervalMs: 10_000,
      deferTick: deferWhile
    });
    return {
      tickAt(ms: number) { now = ms; service!.tick(); return service!.waitUntilIdle(); },
      collects: () => collects
    };
  }

  it("skips the periodic collect while deferred and runs it on the next tick once idle", async () => {
    let busy = true;
    const probe = create(() => busy);
    await probe.tickAt(10_000);
    expect(probe.collects()).toBe(0);
    busy = false;
    await probe.tickAt(20_000);
    expect(probe.collects()).toBe(1);
  });

  it("never defers more than two consecutive ticks so published data cannot go stale", async () => {
    const probe = create(() => true);
    await probe.tickAt(10_000);
    await probe.tickAt(20_000);
    expect(probe.collects()).toBe(0);
    await probe.tickAt(30_000);
    expect(probe.collects()).toBe(1);
  });
});

describe("split control-plane admin write hook", () => {
  it("is active while an admin write is handled and released after the response, for GET never", async () => {
    const { buildServer } = await import("../index.js");
    const app = buildServer({ splitReadOnlyTest: true });
    const seen: Array<[string, boolean]> = [];
    app.addHook("onSend", async (request) => { seen.push([request.method, heavyWriteActive()]); });
    await app.ready();
    try {
      await app.inject({ method: "PATCH", url: "/api/admin/agents/uat_agent_001", payload: {} });
      await app.inject({ method: "GET", url: "/api/admin/agents" });
      expect(seen).toEqual([["PATCH", true], ["GET", false]]);
      expect(heavyWriteActive()).toBe(false);
    } finally {
      await app.close();
    }
  });
});
