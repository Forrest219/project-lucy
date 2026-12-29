import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  commitReplaceAttempt,
  resetAuthorizationWriteLivenessForTests,
  setProcessGenerationForTests,
  type LivenessProgressSample
} from "../runtime/authorization-write-liveness.js";
import {
  advanceSupervisorState,
  emptySupervisorState,
  inferWriteAdmittedFromLiveness,
  loadSupervisorState,
  progressToBusinessSample,
  resetSupervisorObservation,
  saveSupervisorState
} from "../runtime/webui-replace-supervisor.js";

const progress = (overrides: Partial<LivenessProgressSample> = {}): LivenessProgressSample => ({
  processGeneration: 1,
  writerGeneration: 1,
  writeAdmitted: true,
  accessWrite: { progress: 1, demandPending: true },
  governanceRead: { progress: 1, demandPending: true },
  mcp: { progress: 1, demandPending: true },
  ...overrides
});

afterEach(() => {
  resetAuthorizationWriteLivenessForTests();
  setProcessGenerationForTests(null);
});

describe("webui replace supervisor", () => {
  it("confirms business stall only after three intervals with frozen rules", () => {
    let state = emptySupervisorState();
  const sample = progress();
    const admitted = inferWriteAdmittedFromLiveness(sample);
    expect(admitted).toBe(true);
    for (let i = 0; i < 3; i += 1) {
      const tick = advanceSupervisorState(state, {
        schedulable: true,
        progress: sample,
        writeAdmitted: admitted,
        upstreamSupportsLocalFault: true
      });
      state = tick.state;
      expect(tick.businessStallConfirmed).toBe(false);
    }
    const final = advanceSupervisorState(state, {
      schedulable: true,
      progress: sample,
      writeAdmitted: admitted,
      upstreamSupportsLocalFault: true
    });
    expect(final.businessStallConfirmed).toBe(true);
    expect(final.replaceRecommended).toBe(true);
  });

  it("does not confirm stall when governance demand is idle", () => {
    let state = emptySupervisorState();
    const busy = progress();
    const idle = progress({ governanceRead: { progress: 1, demandPending: false } });
    const tick1 = advanceSupervisorState(state, { schedulable: true, progress: busy, writeAdmitted: true, upstreamSupportsLocalFault: true });
    state = tick1.state;
    for (let i = 0; i < 3; i += 1) {
      const tick = advanceSupervisorState(state, { schedulable: true, progress: idle, writeAdmitted: true, upstreamSupportsLocalFault: true });
      state = tick.state;
      expect(tick.businessStallConfirmed).toBe(false);
    }
  });

  it("confirms unschedulable after three failed schedule probes", () => {
    let state = emptySupervisorState();
    let unsched = false;
    for (let i = 0; i < 3; i += 1) {
      const tick = advanceSupervisorState(state, {
        schedulable: false,
        progress: null,
        writeAdmitted: false,
        upstreamSupportsLocalFault: true
      });
      state = tick.state;
      unsched = tick.unschedulableConfirmed;
      if (i < 2) expect(unsched).toBe(false);
    }
    expect(unsched).toBe(true);
  });

  it("resets stall baseline when accessWrite progress advances", () => {
    const prev = progressToBusinessSample(true, progress({ accessWrite: { progress: 1, demandPending: true } }), true, true);
    const next = progressToBusinessSample(true, progress({ accessWrite: { progress: 2, demandPending: true } }), true, true);
    let state: ReturnType<typeof emptySupervisorState> = { ...emptySupervisorState(), lastBusiness: prev };
    const tick = advanceSupervisorState(state, {
      schedulable: true,
      progress: progress({ accessWrite: { progress: 2, demandPending: true } }),
      writeAdmitted: true,
      upstreamSupportsLocalFault: true
    });
    expect(tick.businessStallConfirmed).toBe(false);
    expect(tick.state.stallIntervals.at(-1)).toBe(false);
    expect(next.accessWriteProgress).toBe(2);
  });

  it("persists supervisor observation state under .ktx-ui", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "awl-sup-"));
    try {
      await saveSupervisorState(root, { ...emptySupervisorState(), probeFinished: [false, false] });
      expect(await loadSupervisorState(root)).toMatchObject({ probeFinished: [false, false] });
      await resetSupervisorObservation(root);
      expect(await loadSupervisorState(root)).toEqual(emptySupervisorState());
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("matches replace budget rolling window in commitReplaceAttempt", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "awl-budget-cli-"));
    try {
      expect(await commitReplaceAttempt(root, 1_000, { pid: 9, reason: "stall" })).toMatchObject({ allowed: true });
      expect(await commitReplaceAttempt(root, 2_000, { pid: 9, reason: "stall" })).toMatchObject({ allowed: true });
      expect(await commitReplaceAttempt(root, 3_000, { pid: 9, reason: "stall" })).toMatchObject({ allowed: true });
      const blocked = await commitReplaceAttempt(root, 4_000, { pid: 10, reason: "stall" });
      expect(blocked.allowed).toBe(false);
      expect(blocked.state.nextAllowedAtMs).toBe(1_000 + 30 * 60 * 1000);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("does not treat a slot wait as an admitted write", () => {
    const waiting = progress({
      writeAdmitted: false,
      accessWrite: { progress: 0, demandPending: true }
    });
    expect(inferWriteAdmittedFromLiveness(waiting)).toBe(false);
    expect(inferWriteAdmittedFromLiveness(progress({ writeAdmitted: true, accessWrite: { progress: 0, demandPending: false } }))).toBe(true);
  });
});

describe("REQ-0310 supervisor decision evidence", () => {
  it("records every matching reason in stable order without changing admission", async () => {
    const { replacementReasons } = await import("../runtime/webui-replace-supervisor.js");
    const names = ["unschedulable", "business_stall", "write_overdue", "requested"];
    for (let mask = 0; mask < 16; mask++) {
      const reasons = replacementReasons({
        unschedulableConfirmed: Boolean(mask & 1),
        businessStallConfirmed: Boolean(mask & 2),
        writeOverdue: Boolean(mask & 4),
        replacementRequested: Boolean(mask & 8)
      });
      expect(reasons).toEqual(names.filter((_, i) => mask & (1 << i)));
    }
    expect(replacementReasons({
      unschedulableConfirmed: false, businessStallConfirmed: false, writeOverdue: "true" as unknown as boolean
    })).toEqual([]);
  });
});
