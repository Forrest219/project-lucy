import { describe, expect, it } from "vitest";
import { checkSameRevisionRecompute,
  evaluateApprovalEligibility,
  evaluateManagedTransition,
  projectManagedConsumption,
  type ManagedConsumptionBinding,
  type PendingApprovalBinding } from "../managed-batch-consumption";
import { PROOF, REV_A, REV_B } from "./managed-fixtures";

describe("L1 state transitions, same-revision recompute and A/B/C isolation", () => {
  it("advances monotonic state_seq, bumps generation on active changes and keeps superseded late work isolated", () => {
    const staged = evaluateManagedTransition({
      current: { state: "staged", generation: 0, state_seq: 0, active_receipt_id: null },
      target_state: "applying",
      receipt_id: "r1",
      kind: "normal",
    });
    expect(staged).toMatchObject({
      ok: true,
      changed: true,
      next: { state: "applying", generation: 0, state_seq: 1 },
    });
    if (!staged.ok) return;

    const active = evaluateManagedTransition({
      current: staged.next,
      target_state: "active",
      receipt_id: "r1",
      kind: "normal",
    });
    expect(active).toMatchObject({
      ok: true,
      changed: true,
      next: { state: "active", generation: 1, state_seq: 2, active_receipt_id: "r1" },
    });
    if (!active.ok) return;

    const superseded = evaluateManagedTransition({
      current: active.next,
      target_state: "superseded",
      receipt_id: "r1",
      kind: "normal",
    });
    expect(superseded).toMatchObject({
      ok: true,
      next: { state: "superseded", generation: 1, state_seq: 3 },
    });
    if (!superseded.ok) return;

    const late = evaluateManagedTransition({
      current: superseded.next,
      target_state: "withdrawn",
      receipt_id: "r1",
      kind: "late_operation",
    });
    expect(late).toMatchObject({
      ok: true,
      changed: false,
      ignored: true,
      next: { state: "superseded" },
    });

    const explicit = evaluateManagedTransition({
      current: superseded.next,
      target_state: "withdrawn",
      receipt_id: "r1",
      kind: "explicit_withdraw",
    });
    expect(explicit).toMatchObject({ ok: true, next: { state: "withdrawn" } });

    const revert = evaluateManagedTransition({
      current: { state: "superseded", generation: 2, state_seq: 4, active_receipt_id: "r2" },
      target_state: "applying",
      receipt_id: "r1",
      kind: "revert",
    });
    expect(revert).toMatchObject({ ok: true, next: { state: "applying", generation: 2 } });
    if (!revert.ok) return;
    const rollback = evaluateManagedTransition({
      current: revert.next,
      target_state: "active",
      receipt_id: "r1",
      kind: "revert",
    });
    expect(rollback).toMatchObject({
      ok: true,
      next: { state: "active", generation: 3, active_receipt_id: "r1" },
    });

    for (const state of ["rejected", "withdrawn", "failed"] as const) {
      expect(
        evaluateManagedTransition({
          current: { state, generation: 1, state_seq: 2, active_receipt_id: null },
          target_state: "active",
          receipt_id: "r1",
          kind: "normal",
        })
      ).toMatchObject({ ok: false, code: "conflict" });
    }

    expect(
      evaluateManagedTransition({
        current: { state: "blocked", generation: 1, state_seq: 2, active_receipt_id: null },
        target_state: "active",
        receipt_id: "r1",
        kind: "recovery",
        evidence_verified: false,
      })
    ).toMatchObject({ ok: false, code: "conflict" });
    expect(
      evaluateManagedTransition({
        current: { state: "blocked", generation: 1, state_seq: 2, active_receipt_id: null },
        target_state: "active",
        receipt_id: "r1",
        kind: "recovery",
        evidence_verified: true,
      })
    ).toMatchObject({
      ok: true,
      next: { state: "active", generation: 2, active_receipt_id: "r1" },
    });
  });

  it("keeps the first sealed run on same-revision recompute and refuses changed output under that revision", () => {
    const first = { revision_id: REV_A, output_digest: PROOF.output_digest };
    expect(
      checkSameRevisionRecompute(first, { revision_id: REV_A, output_digest: PROOF.output_digest })
    ).toEqual({ ok: true, action: "keep_first_sealed" });
    expect(
      checkSameRevisionRecompute(first, { revision_id: REV_A, output_digest: "0".repeat(64) })
    ).toMatchObject({ ok: false, code: "conflict" });
    expect(
      checkSameRevisionRecompute(first, { revision_id: REV_B, output_digest: "0".repeat(64) })
    ).toEqual({ ok: true, action: "new_revision" });
  });

  it("projects A consumption, B approval and C latest attempt independently without cache backfill", () => {
    const active: ManagedConsumptionBinding = {
      state: "active",
      batch_id: "a1",
      receipt_id: "ra",
      revision_id: REV_A,
      run_id: "ua",
      output_digest: "a".repeat(64),
      coverage: { start: "p1", end: "p1", complete: true, partitions: ["p1"] },
      warnings: ["A_WARN"],
      generation: 1,
      unit: "CNY",
    };
    const pending: PendingApprovalBinding = {
      batch_id: "b2",
      receipt_id: "rb",
      revision_id: REV_B,
      run_id: "ub",
      activation: 1,
      coverage: { start: "p2", end: "p2", complete: true, partitions: ["p2"] },
      warnings: ["B_WARN"],
      publishable: true,
      servable: true,
      revoked: false,
      current_activation: 1,
    };

    const sameRunFailure = projectManagedConsumption({
      active,
      pending,
      latest_attempt: {
        run_id: "uc",
        revision_id: REV_B,
        activation: 1,
        state: "failed",
        at: "2026-12-28T10:02:00Z",
      },
    });
    expect(sameRunFailure.consumption).toEqual({
      known: true,
      batch_id: "a1",
      receipt_id: "ra",
      revision_id: REV_A,
      run_id: "ua",
      output_digest: "a".repeat(64),
      coverage: active.coverage,
      warnings: ["A_WARN"],
      generation: 1,
      unit: "CNY",
    });
    expect(sameRunFailure.approval).toMatchObject({
      batch_id: "b2",
      receipt_id: "rb",
      preview_eligible: true,
      new_approval_allowed: true,
    });
    expect(sameRunFailure.latest_attempt).toMatchObject({
      known: true,
      run_id: "uc",
      state: "failed",
    });

    const newActivationFailure = projectManagedConsumption({
      active,
      pending,
      latest_attempt: {
        run_id: "ud",
        revision_id: REV_B,
        activation: 2,
        state: "failed",
        at: "2026-12-28T10:03:00Z",
      },
    });
    expect(newActivationFailure.consumption).toMatchObject({
      known: true,
      batch_id: "a1",
      warnings: ["A_WARN"],
    });
    expect(newActivationFailure.approval).toMatchObject({
      preview_eligible: false,
      new_approval_allowed: false,
      reason: "new_activation_failed",
    });

    const noActive = projectManagedConsumption({
      active: null,
      pending,
      latest_attempt: {
        run_id: "uc",
        revision_id: REV_B,
        state: "failed",
        at: "2026-12-28T10:02:00Z",
      },
    });
    expect(noActive.consumption).toEqual({ known: false, reason: "no_active_binding" });
    expect(JSON.stringify(noActive)).not.toContain("B_WARN");

    const expired = projectManagedConsumption({
      active,
      pending,
      latest_attempt: {
        run_id: "uc",
        revision_id: REV_B,
        state: "failed",
        at: "2026-12-28T10:02:00Z",
        expired: true,
      },
    });
    expect(expired.latest_attempt).toMatchObject({ known: false });
    expect(expired.consumption).toMatchObject({ known: true, warnings: ["A_WARN"] });

    expect(
      evaluateApprovalEligibility({
        pending: {
          revision_id: REV_B,
          activation: 1,
          proof: {
            publishable: false,
            servable: true,
            revoked: false,
            activation: 1,
            current_activation: 2,
          },
        },
      })
    ).toMatchObject({ eligible: false, reason: "proof_not_publishable" });
  });
});
