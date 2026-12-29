import {
  type ManagedTransitionInput,
  type ManagedTransitionOutcome,
  type ResendDecisionInput
} from "./consumption-types.js";
import { type ManagedBatchState } from "./contracts.js";

export function evaluateManagedTransition(
  input: ManagedTransitionInput
): ManagedTransitionOutcome {
  const { current, target_state: targetState, receipt_id: receiptId } = input;
  const kind = input.kind ?? "normal";
  const unchanged = (
    ignored: boolean
  ): ManagedTransitionOutcome => ({
    ok: true,
    changed: false,
    ...(ignored ? { ignored: true } : {}),
    next: { ...current },
  });

  if (kind === "late_operation") {
    return unchanged(targetState !== current.state);
  }

  if (current.state === targetState) {
    if (targetState === "active" && current.active_receipt_id !== receiptId) {
      return { ok: false, code: "conflict", reason: "active_pointer_mismatch" };
    }
    return unchanged(false);
  }

  if (kind === "explicit_withdraw") {
    if (current.state === "rejected" || current.state === "withdrawn") {
      return { ok: false, code: "conflict", reason: "terminal_state" };
    }
    return {
      ok: true,
      changed: true,
      next: {
        state: "withdrawn",
        generation: current.generation,
        state_seq: current.state_seq + 1,
        active_receipt_id:
          current.active_receipt_id === receiptId ? null : current.active_receipt_id,
      },
    };
  }

  if (current.state === "rejected" || current.state === "withdrawn") {
    return { ok: false, code: "conflict", reason: "terminal_state" };
  }

  if (kind === "recovery") {
    if (current.state !== "blocked" || input.evidence_verified !== true) {
      return { ok: false, code: "conflict", reason: "recovery_evidence_required" };
    }
    if (!["staged", "applying", "active", "superseded", "failed", "withdrawn"].includes(targetState)) {
      return { ok: false, code: "conflict", reason: "invalid_recovery_target" };
    }
    const becomesActive = targetState === "active";
    return {
      ok: true,
      changed: true,
      next: {
        state: targetState,
        generation: becomesActive ? current.generation + 1 : current.generation,
        state_seq: current.state_seq + 1,
        active_receipt_id: becomesActive
          ? receiptId
          : targetState === "withdrawn" && current.active_receipt_id === receiptId
            ? null
            : current.active_receipt_id,
      },
    };
  }

  if (current.state === "blocked") {
    return { ok: false, code: "conflict", reason: "blocked_requires_recovery" };
  }
  if (current.state === "failed") {
    return { ok: false, code: "conflict", reason: "failed_is_terminal_for_key" };
  }

  const allowed: Record<ManagedBatchState, ManagedBatchState[]> = {
    staged: ["applying", "rejected", "withdrawn"],
    applying: ["active", "failed", "withdrawn"],
    active: ["superseded", "withdrawn"],
    superseded: [],
    rejected: [],
    failed: [],
    withdrawn: [],
    blocked: [],
  };
  if (kind === "revert") {
    const validRevert =
      (current.state === "superseded" && targetState === "applying") ||
      (current.state === "applying" && targetState === "active");
    if (!validRevert) {
      return { ok: false, code: "conflict", reason: "invalid_revert_transition" };
    }
  } else if (!allowed[current.state].includes(targetState)) {
    return { ok: false, code: "conflict", reason: "invalid_state_transition" };
  }

  const becomesActive = targetState === "active";
  return {
    ok: true,
    changed: true,
    next: {
      state: targetState,
      generation: becomesActive ? current.generation + 1 : current.generation,
      state_seq: current.state_seq + 1,
      active_receipt_id: becomesActive
        ? receiptId
        : targetState === "withdrawn" && current.active_receipt_id === receiptId
          ? null
          : current.active_receipt_id,
    },
  };
}

export function checkSameRevisionRecompute(
  first: { revision_id: string; output_digest: string },
  incoming: { revision_id: string; output_digest: string }
):
  | { ok: true; action: "keep_first_sealed" | "new_revision" }
  | { ok: false; code: "conflict"; reason: string } {
  if (first.revision_id !== incoming.revision_id) {
    return { ok: true, action: "new_revision" };
  }
  if (first.output_digest !== incoming.output_digest) {
    return { ok: false, code: "conflict", reason: "same_revision_changed_output" };
  }
  return { ok: true, action: "keep_first_sealed" };
}

export function canResendAfterNotReceived(input: ResendDecisionInput): boolean {
  return (
    !input.localAccepted &&
    !input.localTombstone &&
    input.notReceived &&
    !input.generationRegressed &&
    !input.stateSeqRegressed &&
    input.notReceivedDigest === input.expectedRequestDigest &&
    input.proofPublishable &&
    input.proofRevoked !== true &&
    input.retryBudgetRemaining &&
    input.intakeEnabled
  );
}
