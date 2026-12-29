import {
  type ApprovalEligibilityPending,
  type ApprovalEligibilityResult,
  type LatestAttempt,
  type ManagedConsumptionBinding,
  type ManagedConsumptionProjection,
  type PendingApprovalBinding
} from "./consumption-types.js";
import { isPlainObject } from "./authority.js";
import { utcSeconds } from "../managed-batch";

export function parseLatestAttempt(raw: unknown): LatestAttempt | null | "invalid" {
  if (raw === undefined || raw === null) return null;
  if (
    !isPlainObject(raw) ||
    typeof raw.run_id !== "string" ||
    typeof raw.revision_id !== "string" ||
    typeof raw.at !== "string" ||
    !["failed", "running", "succeeded", "unknown", "queued", "checking", "loading", "verified", "cancelled"].includes(String(raw.state))
  ) {
    return "invalid";
  }
  try {
    utcSeconds(raw.at);
  } catch {
    return "invalid";
  }
  const activation = raw.activation;
  if (
    activation !== undefined &&
    (!Number.isSafeInteger(activation) || Number(activation) < 1)
  ) {
    return "invalid";
  }
  const expired = raw.expired;
  if (expired !== undefined && typeof expired !== "boolean") return "invalid";
  return {
    run_id: raw.run_id,
    revision_id: raw.revision_id,
    state: raw.state as LatestAttempt["state"],
    at: raw.at,
    ...(activation !== undefined ? { activation: Number(activation) } : {}),
    ...(expired !== undefined ? { expired: Boolean(expired) } : {}),
  };
}

export function evaluateApprovalEligibility(input: {
  pending: ApprovalEligibilityPending;
  latest_attempt?: LatestAttempt;
}): ApprovalEligibilityResult {
  const { pending, latest_attempt } = input;
  const latestKnown = Boolean(
    latest_attempt &&
      latest_attempt.expired !== true &&
      latest_attempt.state !== "unknown"
  );
  if (pending.proof.revoked) {
    return { eligible: false, reason: "proof_revoked", latest_attempt_known: latestKnown };
  }
  if (pending.proof.expired) {
    return { eligible: false, reason: "proof_expired", latest_attempt_known: latestKnown };
  }
  if (!pending.proof.servable) {
    return { eligible: false, reason: "proof_not_servable", latest_attempt_known: latestKnown };
  }
  if (!pending.proof.publishable) {
    return { eligible: false, reason: "proof_not_publishable", latest_attempt_known: latestKnown };
  }
  if (pending.proof.activation !== pending.proof.current_activation) {
    return { eligible: false, reason: "activation_superseded", latest_attempt_known: latestKnown };
  }
  if (latestKnown && latest_attempt && latest_attempt.state === "failed") {
    const sameActivation =
      latest_attempt.activation === undefined ||
      latest_attempt.activation === pending.activation;
    if (latest_attempt.revision_id !== pending.revision_id || !sameActivation) {
      return { eligible: false, reason: "new_activation_failed", latest_attempt_known: true };
    }
    return {
      eligible: true,
      reason: "same_revision_failed_attempt",
      latest_attempt_known: true,
    };
  }
  return { eligible: true, reason: "eligible", latest_attempt_known: latestKnown };
}

export function projectManagedConsumption(input: {
  active: ManagedConsumptionBinding | null;
  pending: PendingApprovalBinding | null;
  latest_attempt?: LatestAttempt;
}): ManagedConsumptionProjection {
  const { active, pending, latest_attempt } = input;

  const consumption: ManagedConsumptionProjection["consumption"] = active
    ? {
        known: true,
        batch_id: active.batch_id,
        receipt_id: active.receipt_id,
        revision_id: active.revision_id,
        run_id: active.run_id,
        output_digest: active.output_digest,
        coverage: structuredClone(active.coverage),
        warnings: [...active.warnings],
        generation: active.generation,
        ...(active.unit !== undefined ? { unit: active.unit } : {}),
      }
    : { known: false, reason: "no_active_binding" };

  const latestKnown = Boolean(
    latest_attempt &&
      latest_attempt.expired !== true &&
      latest_attempt.state !== "unknown"
  );
  const latestAttempt: ManagedConsumptionProjection["latest_attempt"] = latestKnown && latest_attempt
    ? {
        known: true,
        run_id: latest_attempt.run_id,
        revision_id: latest_attempt.revision_id,
        state: latest_attempt.state,
        at: latest_attempt.at,
        ...(latest_attempt.activation !== undefined
          ? { activation: latest_attempt.activation }
          : {}),
      }
    : { known: false, reason: "latest_attempt_unknown" };

  let approval: ManagedConsumptionProjection["approval"];
  if (!pending) {
    approval = {
      batch_id: null,
      receipt_id: null,
      preview_eligible: false,
      new_approval_allowed: false,
      reason: "no_pending_binding",
    };
  } else {
    const eligibility = evaluateApprovalEligibility({
      pending: {
        revision_id: pending.revision_id,
        activation: pending.activation,
        proof: {
          publishable: pending.publishable,
          servable: pending.servable,
          revoked: pending.revoked,
          activation: pending.activation,
          current_activation: pending.current_activation,
          expired: pending.proof_expired,
        },
      },
      latest_attempt,
    });
    approval = {
      batch_id: pending.batch_id,
      receipt_id: pending.receipt_id,
      preview_eligible: eligibility.eligible,
      new_approval_allowed: eligibility.eligible,
      reason: eligibility.reason,
    };
  }

  return { consumption, approval, latest_attempt: latestAttempt };
}
