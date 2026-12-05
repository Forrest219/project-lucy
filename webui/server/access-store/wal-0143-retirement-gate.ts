/**
 * REQ-0171 T10 / Spec「与既有合同的边界及退场原则」— REQ-0143 old-protection
 * retirement gate (read-only proof evaluator).
 *
 * This module NEVER modifies or disables any REQ-0143 runtime code. It only
 * evaluates whether a WAL-authoritative deployment has satisfied all mandatory
 * preconditions before REQ-0143 legacy protection paths may be retired:
 *
 *   1. The WAL authority passes the full rollback/coherence safety gate
 *      (`readWalRollbackBundleState` returns `verified`: migration completed,
 *      zero active narrowing guards, zero unsettled operations, coherent head
 *      digest and terminal receipts).
 *   2. Explicit SC-04 fault-injection verification evidence on the SQLite WAL
 *      carrier is present, bound to the exact current `policyRev` and
 *      `sourceDigest`, and every mandatory SC-04 check is verified `true`.
 *
 * Fail-closed: any missing check, revision/lineage drift, active guard,
 * unsettled operation, or invalid reader role returns `blocked`.
 */

import {
  readWalRollbackBundleState,
  type WalRollbackBundleReadBlockedReason
} from "./wal-rollback-bundle.js";
import type { WalConnection } from "./wal-schema.js";

export const REQ0143_RETIREMENT_REQUIRED_SC04_CHECKS = [
  "ackTimeoutFenced",
  "streamCutoff2s",
  "gapRecovery",
  "commitFailureRelease",
  "proxyRestartColdLoad",
  "rollbackNoResurrection"
] as const;

export type Req0143RetirementSc04Check = (typeof REQ0143_RETIREMENT_REQUIRED_SC04_CHECKS)[number];

export interface Req0143Sc04Evidence {
  policyRev: number;
  sourceDigest: string;
  checks: Record<Req0143RetirementSc04Check, boolean>;
}

export type Req0143RetirementBlockReason =
  | WalRollbackBundleReadBlockedReason
  | "missing_sc04_evidence"
  | "sc04_policy_rev_mismatch"
  | "sc04_source_digest_mismatch"
  | "sc04_check_incomplete";

export type Req0143RetirementGateResult =
  | {
      status: "blocked";
      reason: Req0143RetirementBlockReason;
      missingChecks?: readonly Req0143RetirementSc04Check[];
    }
  | {
      status: "eligible";
      policyRev: number;
      accessCommitRev: number;
      sourceDigest: string;
      verifiedChecks: readonly Req0143RetirementSc04Check[];
    };

export function evaluateReq0143RetirementGate(
  conn: WalConnection,
  evidence: Req0143Sc04Evidence | null | undefined
): Req0143RetirementGateResult {
  const bundleRead = readWalRollbackBundleState(conn);
  if (bundleRead.status === "blocked") {
    return { status: "blocked", reason: bundleRead.reason };
  }
  if (!evidence || typeof evidence !== "object") {
    return { status: "blocked", reason: "missing_sc04_evidence" };
  }
  const { state } = bundleRead;
  if (evidence.sourceDigest !== state.sourceDigest) {
    return { status: "blocked", reason: "sc04_source_digest_mismatch" };
  }
  if (!Number.isInteger(evidence.policyRev) || evidence.policyRev !== state.policyRev) {
    return { status: "blocked", reason: "sc04_policy_rev_mismatch" };
  }
  const missingChecks = REQ0143_RETIREMENT_REQUIRED_SC04_CHECKS.filter(
    (check) => evidence.checks?.[check] !== true
  );
  if (missingChecks.length > 0) {
    return { status: "blocked", reason: "sc04_check_incomplete", missingChecks };
  }
  return {
    status: "eligible",
    policyRev: state.policyRev,
    accessCommitRev: state.accessCommitRev,
    sourceDigest: state.sourceDigest,
    verifiedChecks: [...REQ0143_RETIREMENT_REQUIRED_SC04_CHECKS]
  };
}
