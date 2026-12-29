import { utcSeconds } from "../managed-batch";
import { verifyManagedSubmission } from "./intake";
import { defaultNowMs } from "./proof";
import type { VerifyManagedSubmissionInput } from "./staging-types";
import {
  type VerifiedManagedSubmission,
  MANAGED_BATCH_MONOTONIC_REQUEST_LIMIT_SECONDS,
  MANAGED_BATCH_PROOF_EARLY_EXPIRY_SECONDS,
} from "./contracts";

// Retain only trusted binding metadata. Never cache rows, overlays or credentials.
export type ReceiptSnapshot = Pick<VerifiedManagedSubmission, "proof" | "registration" | "request_digest">;

/**
 * The staging base owns one monitor per retained binding and stops it on removal.
 * Each probe supplies a new trusted clock sample and current physical evidence.
 * This local proof is necessary for serving. It never grants access or approval.
 */
export function monitorManagedReceipt(
  receiptId: string,
  probe: () => VerifyManagedSubmissionInput | Promise<VerifyManagedSubmissionInput>,
  now = () => defaultNowMs() / 1000,
) {
  let verified: ReceiptSnapshot | undefined;
  let stopped = false;
  let running = false;
  let deadline = -Infinity;
  let wallDeadline = -Infinity;
  let digest: string | undefined;
  let revoked = () => false;

  async function refresh() {
    if (stopped || running) return;
    running = true;
    const start = now();
    const wall = Date.now();
    try {
      const input = await probe();
      if (stopped) return;
      const result = await verifyManagedSubmission({ ...input, purpose: "renew" });
      if (stopped) return;
      if (!result.ok) {
        // A transport interruption may use the remaining lease. No other error can.
        if (result.code !== "unavailable" || !result.reason.startsWith("spi_")) deadline = -Infinity;
        return;
      }
      const { proof } = result.data;
      if (proof.receipt_id !== receiptId || (digest && digest !== proof.request_digest) || revoked()) {
        deadline = -Infinity;
        return;
      }
      const guard = input.guard ?? input.session.receiptGuard;
      revoked = () => guard.isRevoked(receiptId);
      digest = proof.request_digest;
      const remaining = Math.min(
        utcSeconds(proof.expires_at) - input.session.serverNowSeconds - MANAGED_BATCH_PROOF_EARLY_EXPIRY_SECONDS,
        MANAGED_BATCH_MONOTONIC_REQUEST_LIMIT_SECONDS -
          (input.session.monotonicNowSeconds! - input.session.monotonicRequestStartedSeconds!),
      );
      verified = structuredClone({proof, registration:result.data.registration, request_digest:digest});
      deadline = start + remaining;
      wallDeadline = wall + remaining * 1000;
    } catch {
      deadline = -Infinity;
    } finally {
      running = false;
    }
  }

  void refresh();
  const timer = setInterval(() => void refresh(), 20_000);
  const valid = () => !stopped && now() < deadline && Date.now() < wallDeadline && !revoked();
  return {
    valid,
    snapshot: () => valid() && verified ? structuredClone(verified) : undefined,
    stop() {
      stopped = true;
      verified = undefined;
      clearInterval(timer);
    },
  };
}
