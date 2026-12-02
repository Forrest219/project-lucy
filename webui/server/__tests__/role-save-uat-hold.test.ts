import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  armRoleSaveUatPreCommitHold,
  awaitRoleSaveUatPreCommitHold,
  clearRoleSaveUatPreCommitHold,
  resetRoleSaveUatHoldForTests
} from "../runtime/role-save-uat-hold.js";

const savedUat = process.env.LUCY_OPS_STEP_UAT;
const savedEnvHold = process.env.LUCY_RSR02_PRE_COMMIT_HOLD_MS;

beforeEach(() => {
  resetRoleSaveUatHoldForTests();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  resetRoleSaveUatHoldForTests();
  if (savedUat === undefined) delete process.env.LUCY_OPS_STEP_UAT;
  else process.env.LUCY_OPS_STEP_UAT = savedUat;
  if (savedEnvHold === undefined) delete process.env.LUCY_RSR02_PRE_COMMIT_HOLD_MS;
  else process.env.LUCY_RSR02_PRE_COMMIT_HOLD_MS = savedEnvHold;
});

describe("REQ-0141 RSR-02 role-save UAT pre-commit hold", () => {
  it("is a no-op when LUCY_OPS_STEP_UAT is unset", async () => {
    delete process.env.LUCY_OPS_STEP_UAT;
    armRoleSaveUatPreCommitHold(5_000);
    await awaitRoleSaveUatPreCommitHold("role_patch");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("holds only role_patch and row_policy_update after intent is in flight", async () => {
    process.env.LUCY_OPS_STEP_UAT = "1";
    armRoleSaveUatPreCommitHold(800);
    const p = awaitRoleSaveUatPreCommitHold("role_patch");
    await vi.advanceTimersByTimeAsync(799);
    const pending = vi.getTimerCount() > 0;
    expect(pending).toBe(true);
    await vi.advanceTimersByTimeAsync(2);
    await p;

    armRoleSaveUatPreCommitHold(500);
    const agentHold = awaitRoleSaveUatPreCommitHold("agent_patch");
    await agentHold;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("consumes API-armed hold once; env hold stays until cleared", async () => {
    process.env.LUCY_OPS_STEP_UAT = "1";
    armRoleSaveUatPreCommitHold(300);
    const first = awaitRoleSaveUatPreCommitHold("role_patch");
    await vi.advanceTimersByTimeAsync(300);
    await first;

    const second = awaitRoleSaveUatPreCommitHold("role_patch");
    await second;
    expect(vi.getTimerCount()).toBe(0);

    process.env.LUCY_RSR02_PRE_COMMIT_HOLD_MS = "200";
    const envHold = awaitRoleSaveUatPreCommitHold("role_patch");
    await vi.advanceTimersByTimeAsync(200);
    await envHold;
    delete process.env.LUCY_RSR02_PRE_COMMIT_HOLD_MS;
    clearRoleSaveUatPreCommitHold();
  });
});