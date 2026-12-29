import {
  type ManagedBatchSession,
  type ManagedBatchState,
  type ManagedCoverage,
  type ManagedFailure,
  type TrustedServiceRegistry
} from "./contracts.js";
import {
  type ManagedBatchBase,
  type TrustedBatchSpi
} from "./staging-types.js";
import { type ManagedBatchReceiptGuard } from "./proof.js";

export interface ManagedPreviewReviewer {
  kind: "human" | "service";
  subject_id: string;
  independent: boolean;
  can_preview: boolean;
  full_view_scope: boolean;
  allowed_views: string[];
  allowed_columns?: Record<string, string[]>;
}

export interface PreviewManagedBatchScope {
  org_id: string;
  environment: "prod";
  product_id: string;
  revision_id: string;
  run_id: string;
  receipt_id: string;
  logical_id: string;
}

export interface PreviewManagedBatchInput {
  scope: PreviewManagedBatchScope;
  limit?: number;
  principal_id: string;
  session: ManagedBatchSession;
  registry: TrustedServiceRegistry;
  base: ManagedBatchBase;
  spi: TrustedBatchSpi;
  reviewer: ManagedPreviewReviewer;
  guard?: ManagedBatchReceiptGuard;
}

export interface ManagedPreviewResult {
  preview_only: true;
  publish_approval_required: true;
  row_policy_protected: boolean;
  product_id: string;
  revision_id: string;
  run_id: string;
  receipt_id: string;
  logical_id: string;
  output_digest: string;
  limit: number;
  row_count: number;
  sample_count: number;
  truncated: boolean;
  rows: Array<Record<string, unknown>>;
  coverage: ManagedCoverage;
  warnings: string[];
}

export type PreviewManagedBatchOutcome =
  | { ok: true; preview: ManagedPreviewResult }
  | ManagedFailure;

export interface LatestAttempt {
  run_id: string;
  revision_id: string;
  state: "failed" | "running" | "succeeded" | "unknown" | "queued" | "checking" | "loading" | "verified" | "cancelled";
  at: string;
  activation?: number;
  expired?: boolean;
}

export interface ApprovalProofSnapshot {
  publishable: boolean;
  servable: boolean;
  revoked: boolean;
  activation: number;
  current_activation: number;
  expired?: boolean;
}

export interface ApprovalEligibilityPending {
  revision_id: string;
  activation: number;
  proof: ApprovalProofSnapshot;
}

export interface ApprovalEligibilityResult {
  eligible: boolean;
  reason: string;
  latest_attempt_known: boolean;
}

export interface ManagedConsumptionBinding {
  state: "active";
  batch_id: string;
  receipt_id: string;
  revision_id: string;
  run_id: string;
  output_digest: string;
  coverage: ManagedCoverage;
  warnings: string[];
  generation: number;
  unit?: string;
}

export interface PendingApprovalBinding {
  batch_id: string;
  receipt_id: string;
  revision_id: string;
  run_id: string;
  activation: number;
  coverage: ManagedCoverage;
  warnings: string[];
  publishable: boolean;
  servable: boolean;
  revoked: boolean;
  current_activation: number;
  proof_expired?: boolean;
}

export interface ManagedConsumptionProjection {
  consumption:
    | {
        known: true;
        batch_id: string;
        receipt_id: string;
        revision_id: string;
        run_id: string;
        output_digest: string;
        coverage: ManagedCoverage;
        warnings: string[];
        generation: number;
        unit?: string;
      }
    | { known: false; reason: string };
  approval: {
    batch_id: string | null;
    receipt_id: string | null;
    preview_eligible: boolean;
    new_approval_allowed: boolean;
    reason: string;
  };
  latest_attempt:
    | {
        known: true;
        run_id: string;
        revision_id: string;
        state: LatestAttempt["state"];
        at: string;
        activation?: number;
      }
    | { known: false; reason: string };
}

export interface ManagedTransitionInput {
  current: {
    state: ManagedBatchState;
    generation: number;
    state_seq: number;
    active_receipt_id: string | null;
  };
  target_state: ManagedBatchState;
  receipt_id: string;
  kind?: "normal" | "late_operation" | "explicit_withdraw" | "revert" | "recovery";
  evidence_verified?: boolean;
}

export type ManagedTransitionOutcome =
  | {
      ok: true;
      changed: boolean;
      ignored?: boolean;
      next: {
        state: ManagedBatchState;
        generation: number;
        state_seq: number;
        active_receipt_id: string | null;
      };
    }
  | { ok: false; code: "conflict" | "stale"; reason: string };

export interface ResendDecisionInput {
  localAccepted: boolean;
  localTombstone: boolean;
  notReceived: boolean;
  notReceivedDigest: string;
  expectedRequestDigest: string;
  generationRegressed: boolean;
  stateSeqRegressed: boolean;
  proofPublishable: boolean;
  proofRevoked?: boolean;
  retryBudgetRemaining: boolean;
  intakeEnabled: boolean;
}
