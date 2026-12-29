/**
 * REQ-0344 L1 — Managed-batch consumption adapter.
 *
 * Deliberately narrow: this module owns managed-batch-specific protocol checks,
 * receipt-addressed reads, service-only status and A/B/C visibility separation.
 * Storage, generic staging, generic preview and tool registration remain in the
 * existing base. Those base operations are injected through ManagedBatchBase and
 * TrustedBatchSpi so this module can be tested without a parallel implementation.
 */
export {
  GOV_STAGING_SUBMIT_TOOL,
  GOV_STAGING_STATUS_TOOL,
  DATA_MODELING_PUBLISHER_GRANT,
  MANAGED_BATCH_PREVIEW_MAX_LIMIT,
  MANAGED_BATCH_SPI_REQUEST_TIMEOUT_MS,
  MANAGED_BATCH_SPI_TOTAL_BUDGET_MS,
  MANAGED_BATCH_PROOF_MAX_SECONDS,
  MANAGED_BATCH_PROOF_EARLY_EXPIRY_SECONDS,
  MANAGED_BATCH_CLOCK_SKEW_SECONDS,
  MANAGED_BATCH_MONOTONIC_REQUEST_LIMIT_SECONDS,
  type ManagedBatchState,
  type ManagedWireState,
  type ManagedErrorCode,
  type ManagedFailure,
  type ManagedBatchModuleSettings,
  type ManagedBatchRuntimeOptions,
  isManagedBatchConsumptionEnabled,
  type ManagedCoverage,
  type ManagedServicePrincipal,
  type TrustedSourcePolicy,
  type TrustedColumn,
  type TrustedViewContract,
  type TrustedProductContract,
  type ManagedSourceTarget,
  type ManagedProductRegistration,
  type TrustedServiceRegistry,
  type ManagedBatchSession,
  type ManagedBatchProof,
  type ManagedSubmissionView,
  type ManagedSubmissionInput,
  type ActualViewRead,
  type ActualSourceRead,
  type ActualReadSnapshot,
  type VerifiedManagedSubmission,
  type VerifyManagedSubmissionOutcome
} from "./managed/contracts.js";
export {
  type SpiCallOptions,
  type SpiErrorCode,
  type SpiResult,
  type TrustedBatchSpi,
  type ManagedBatchStagedView,
  type ManagedBatchStagedRecord,
  type ManagedStagedCommit,
  type ManagedProductCounters,
  type ManagedKeyQuery,
  type ManagedReceiptQuery,
  type ManagedProductQuery,
  type ManagedBatchBase,
  type ManagedStageReceipt,
  type StageManagedSubmissionOutcome,
  type VerifyManagedSubmissionInput,
  type StageManagedSubmissionInput,
  type GovStagingStatusArgs,
  type GovStagingStatusPayload,
  type GovStagingStatusNotReceived,
  type ServiceToolReply,
  type GovStagingStatusOutcome,
  type ManagedStatusObservation,
  type ExecuteGovStagingStatusInput
} from "./managed/staging-types.js";
export {
  type ManagedPreviewReviewer,
  type PreviewManagedBatchScope,
  type PreviewManagedBatchInput,
  type ManagedPreviewResult,
  type PreviewManagedBatchOutcome,
  type LatestAttempt,
  type ApprovalProofSnapshot,
  type ApprovalEligibilityPending,
  type ApprovalEligibilityResult,
  type ManagedConsumptionBinding,
  type PendingApprovalBinding,
  type ManagedConsumptionProjection,
  type ManagedTransitionInput,
  type ManagedTransitionOutcome,
  type ResendDecisionInput
} from "./managed/consumption-types.js";
export {
  callTrustedSpiWithBudget,
  ManagedBatchReceiptGuard
} from "./managed/proof.js";
export {
  verifyManagedSubmission,
  stageManagedSubmission
} from "./managed/intake.js";
export {
  validateManagedStatusPayload,
  acceptManagedStatusObservation,
  isManagedStatusQueryable,
  executeGovStagingStatusForService
} from "./managed/status.js";
export {
  evaluateApprovalEligibility,
  projectManagedConsumption
} from "./managed/projection.js";
export {
  previewManagedBatchByReceipt
} from "./managed/preview.js";
export {
  evaluateManagedTransition,
  checkSameRevisionRecompute,
  canResendAfterNotReceived
} from "./managed/transitions.js";
export { monitorManagedReceipt } from "./managed/renewal.js";
