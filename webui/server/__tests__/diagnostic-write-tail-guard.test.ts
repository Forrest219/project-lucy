/**
 * REQ-0213 SC-12 (review P2) — the DiagnosticSnapshotService bounded-deferral
 * fallback (MAX_DEFERRED_TICKS = 2) must not force the diagnostic child while a
 * write is cooling down or the main process RSS is at the soft ceiling.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  configureBackgroundSlotRssCeiling,
  resetBackgroundSlotRssCeilingForTests
} from "../runtime/background-slot.js";
import { beginHeavyWrite, resetHeavyWriteCooldownForTests } from "../runtime/heavy-write-activity.js";
import { getDiagnosticSnapshotService } from "../runtime/diagnostic-snapshot.js";

const collectIo = vi.hoisted(() => vi.fn());
vi.mock("../runtime/diagnostic-collector.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../runtime/diagnostic-collector.js")>()),
  collectDiagnosticIo: collectIo
}));

const MIB = 1024 * 1024;

beforeEach(() => {
  collectIo.mockReset();
  collectIo.mockResolvedValue({
    ktxRuntime: { ready: true, status: "ready" },
    execution: { status: "ok" }
  });
});

afterEach(() => {
  resetBackgroundSlotRssCeilingForTests();
  resetHeavyWriteCooldownForTests();
});

async function withService(run: (service: NonNullable<ReturnType<typeof getDiagnosticSnapshotService>>) => Promise<void>) {
  const { buildServer } = await import("../index.js");
  const app = buildServer({ splitReadOnlyTest: true });
  try {
    const service = getDiagnosticSnapshotService();
    if (!service) throw new Error("diagnostic service not bound");
    await run(service);
  } finally {
    await app.close();
  }
}

describe("diagnostic collect under split profile", () => {
  it("never forces the collector past the 2-tick deferral while RSS is at the ceiling; collects once RSS falls", async () => {
    let rss = 460 * MIB;
    configureBackgroundSlotRssCeiling(450 * MIB, () => rss);
    await withService(async (service) => {
      for (let i = 0; i < 3; i += 1) {
        service.tick();
        await service.waitUntilIdle();
      }
      expect(collectIo).not.toHaveBeenCalled();
      rss = 300 * MIB;
      service.tickForce();
      await service.waitUntilIdle();
      expect(collectIo).toHaveBeenCalledTimes(1);
    });
  });

  it("never forces the collector during the write-tail cooldown, then collects", async () => {
    await withService(async (service) => {
      beginHeavyWrite({ cooldownMs: 60_000 })();
      for (let i = 0; i < 3; i += 1) {
        service.tick();
        await service.waitUntilIdle();
      }
      expect(collectIo).not.toHaveBeenCalled();
      resetHeavyWriteCooldownForTests();
      service.tickForce();
      await service.waitUntilIdle();
      expect(collectIo).toHaveBeenCalledTimes(1);
    });
  });

  it("an ordinary busy slot still falls through the bounded deferral (anti-stale fallback kept)", async () => {
    const { tryAcquireBackgroundSlot } = await import("../runtime/background-slot.js");
    const release = tryAcquireBackgroundSlot()!;
    try {
      await withService(async (service) => {
        for (let i = 0; i < 3; i += 1) {
          service.tick();
          await service.waitUntilIdle();
        }
        expect(collectIo).toHaveBeenCalledTimes(1);
      });
    } finally {
      release();
    }
  });
});
