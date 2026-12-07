/**
 * REQ-0213 SC-12 — the DiagnosticSnapshotService bounded-deferral fallback
 * (MAX_DEFERRED_TICKS = 2) must never force the diagnostic child on a write
 * peak (running write / 5 s tail). The 450 MiB RSS soft ceiling only DEFERS
 * (bounded by MAX_DEFERRED_TICKS, so the snapshot cannot go stale); >= 576 MiB
 * is the hard control admission pause.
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

async function withService(
  run: (service: NonNullable<ReturnType<typeof getDiagnosticSnapshotService>>) => Promise<void>,
  options: { controlAdmissionPaused?: () => Promise<boolean> } = {}
) {
  const { buildServer } = await import("../index.js");
  const app = buildServer({ splitReadOnlyTest: true, ...options });
  try {
    const service = getDiagnosticSnapshotService();
    if (!service) throw new Error("diagnostic service not bound");
    await run(service);
  } finally {
    await app.close();
  }
}

describe("diagnostic collect under split profile", () => {
  it("450 MiB RSS soft ceiling defers the first 2 ticks, then the anti-stale fallback collects", async () => {
    configureBackgroundSlotRssCeiling(450 * MIB, () => 460 * MIB);
    await withService(async (service) => {
      for (let i = 0; i < 2; i += 1) {
        service.tick();
        await service.waitUntilIdle();
      }
      expect(collectIo).not.toHaveBeenCalled();
      service.tick();
      await service.waitUntilIdle();
      expect(collectIo).toHaveBeenCalledTimes(1);
    });
  });

  it(">= 576 MiB control admission pause hard-blocks every tick, then collects once resumed", async () => {
    let paused = true;
    await withService(async (service) => {
      for (let i = 0; i < 3; i += 1) {
        service.tick();
        await service.waitUntilIdle();
      }
      expect(collectIo).not.toHaveBeenCalled();
      paused = false;
      service.tickForce();
      await service.waitUntilIdle();
      expect(collectIo).toHaveBeenCalledTimes(1);
    }, { controlAdmissionPaused: async () => paused });
  });

  it("never forces the collector while a write is running", async () => {
    await withService(async (service) => {
      const end = beginHeavyWrite();
      for (let i = 0; i < 3; i += 1) {
        service.tick();
        await service.waitUntilIdle();
      }
      expect(collectIo).not.toHaveBeenCalled();
      end();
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
