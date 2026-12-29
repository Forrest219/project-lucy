import {
  type PreviewManagedBatchInput,
  type PreviewManagedBatchOutcome
} from "./consumption-types.js";
import {
  callTrustedSpiWithBudget,
  checkAtReturn,
  defaultNowMs,
  mapSpiFailure
} from "./proof.js";
import {
  STATUS_GRANTS,
  authorizePrincipal,
  checkSpiManagedFlag,
  fail,
  findRegistration,
  isPlainObject,
  validateProof
} from "./authority.js";
import { MANAGED_BATCH_PREVIEW_MAX_LIMIT } from "./contracts.js";
import { type ManagedBatchStagedRecord } from "./staging-types.js";
import {
  evaluateApprovalEligibility,
  parseLatestAttempt
} from "./projection.js";

export async function previewManagedBatchByReceipt(
  input: PreviewManagedBatchInput
): Promise<PreviewManagedBatchOutcome> {
  const started = defaultNowMs();
  const { session, registry, base, spi, reviewer, scope } = input;
  if (!session.authorized) return fail("denied", "not_authorized");
  const auth = authorizePrincipal(registry, input.principal_id, STATUS_GRANTS);
  if (!auth.ok) return auth;
  if (!session.statusReadEnabled || !session.baseAvailable || !base.available) {
    return fail("unavailable", "preview_base_unavailable");
  }
  if (
    !reviewer.independent ||
    !reviewer.can_preview ||
    !reviewer.full_view_scope ||
    !reviewer.allowed_views.includes(scope.logical_id)
  ) {
    return fail("denied", "preview_permission_denied");
  }
  if (
    input.limit !== undefined &&
    (!Number.isSafeInteger(input.limit) || input.limit < 1)
  ) {
    return fail("invalid", "invalid_preview_limit");
  }
  const limit = Math.min(input.limit ?? MANAGED_BATCH_PREVIEW_MAX_LIMIT, MANAGED_BATCH_PREVIEW_MAX_LIMIT);

  let record: ManagedBatchStagedRecord | null;
  try {
    record = await base.findByReceipt({
      org_id: scope.org_id,
      environment: scope.environment,
      product_id: scope.product_id,
      revision_id: scope.revision_id,
      run_id: scope.run_id,
      receipt_id: scope.receipt_id,
    });
  } catch {
    return fail("unavailable", "preview_lookup_failed");
  }
  if (
    !record ||
    record.org_id !== scope.org_id ||
    record.environment !== scope.environment ||
    record.product_id !== scope.product_id ||
    record.revision_id !== scope.revision_id ||
    record.run_id !== scope.run_id ||
    record.receipt_id !== scope.receipt_id
  ) {
    return fail("denied", "preview_receipt_not_located");
  }
  if (
    reviewer.subject_id === record.initiator_id ||
    record.service_owners.includes(reviewer.subject_id)
  ) {
    return fail("denied", "preview_independence_denied");
  }

  const registration = findRegistration(
    registry,
    auth.principal,
    record.product_id,
    record.revision_id
  );
  if (
    !registration ||
    registration.publisher_id !== record.publisher_id ||
    registration.org_id !== record.org_id ||
    registration.environment !== record.environment
  ) {
    return fail("denied", "preview_registration_denied");
  }
  const recordView = record.views.find((view) => view.logical_id === scope.logical_id);
  const contractView = registration.contract.views.find(
    (view) => view.logical_id === scope.logical_id
  );
  if (!recordView || !contractView || recordView.name !== contractView.name) {
    return fail("denied", "preview_view_denied");
  }
  if (recordView.requires_row_policy && !record.row_policy_verified) {
    return fail("denied", "row_policy_not_verified");
  }

  const contractColumns = new Set(contractView.columns.map((column) => column.name));
  const sensitive = new Set(contractView.sensitive_columns ?? []);
  const previewAllowed = new Set(
    contractView.preview_columns ?? contractView.columns.map((column) => column.name)
  );
  const reviewerAllowed = reviewer.allowed_columns?.[scope.logical_id];
  const allowedColumns = [...contractColumns].filter(
    (column) =>
      previewAllowed.has(column) &&
      !sensitive.has(column) &&
      (!reviewerAllowed || reviewerAllowed.includes(column))
  );
  if (allowedColumns.length === 0) {
    return fail("denied", "preview_column_permission_denied");
  }
  const allowedColumnSet = new Set(allowedColumns);

  const spiCheck = checkSpiManagedFlag(session);
  if (spiCheck) return spiCheck;

  const proofResult = await callTrustedSpiWithBudget((options) =>
    spi.getReceipt(record.receipt_id, options)
  );
  if (!proofResult.ok) return mapSpiFailure(proofResult);
  const proof = validateProof(proofResult.data);
  if (!proof) return fail("unavailable", "invalid_receipt_proof");

  const guard = input.guard ?? session.receiptGuard;
  const lease = guard.accept(
    proof,
    session.serverNowSeconds,
    session.monotonicNowSeconds,
    session.monotonicRequestStartedSeconds,
    true
  );
  if (!lease.ok) return lease;
  if (
    proof.receipt_id !== record.receipt_id ||
    proof.run_id !== record.run_id ||
    proof.revision_id !== record.revision_id ||
    proof.product_id !== record.product_id ||
    proof.org_id !== record.org_id ||
    proof.publisher_id !== record.publisher_id ||
    proof.snapshot_id !== record.snapshot_id ||
    proof.activation !== record.activation ||
    proof.request_digest !== record.request_digest ||
    proof.policy_digest !== record.policy_digest ||
    proof.output_digest !== record.output_digest
  ) {
    return fail("stale", "receipt_proof_mismatch");
  }

  if (!spi.getStatus) return fail("unavailable", "receipt_status_spi_unavailable");
  const statusResult = await callTrustedSpiWithBudget((options) =>
    spi.getStatus!(record.receipt_id, options)
  );
  if (!statusResult.ok) return mapSpiFailure(statusResult);
  if (
    !isPlainObject(statusResult.data) ||
    statusResult.data.receipt_id !== record.receipt_id ||
    statusResult.data.run_id !== record.run_id ||
    statusResult.data.revision_id !== record.revision_id
  ) {
    return fail("stale", "receipt_status_locator_mismatch");
  }
  const latestAttempt = parseLatestAttempt(statusResult.data.latest_attempt);
  if (latestAttempt === "invalid") return fail("unavailable", "receipt_latest_attempt_invalid");
  const eligibility = evaluateApprovalEligibility({
    pending: {
      revision_id: record.revision_id,
      activation: record.activation,
      proof: {
        publishable: proof.publishable,
        servable: proof.servable,
        revoked: proof.revoked,
        activation: proof.activation,
        current_activation: proof.current_activation,
      },
    },
    latest_attempt: latestAttempt ?? undefined,
  });
  if (!eligibility.eligible) return fail("stale", eligibility.reason);

  if (!spi.getPreview) return fail("unavailable", "preview_spi_unavailable");
  const previewResult = await callTrustedSpiWithBudget((options) =>
    spi.getPreview!(record.receipt_id, scope.logical_id, limit, options)
  );
  if (!previewResult.ok) return mapSpiFailure(previewResult);
  const finalLease = checkAtReturn(input, proof, started);
  if (!finalLease.ok) return finalLease;
  if (!session.authorized || !reviewer.can_preview || !reviewer.independent ||
      !reviewer.full_view_scope || !reviewer.allowed_views.includes(scope.logical_id)) {
    return fail("denied", "preview_permission_denied");
  }
  const raw = previewResult.data;
  if (!isPlainObject(raw)) return fail("unavailable", "preview_invalid_payload");
  if (
    raw.receipt_id !== record.receipt_id ||
    raw.revision_id !== record.revision_id ||
    raw.run_id !== record.run_id ||
    raw.logical_id !== scope.logical_id ||
    raw.output_digest !== proof.output_digest
  ) {
    return fail("stale", "preview_locator_mismatch");
  }
  if (
    !Number.isSafeInteger(raw.row_count) ||
    Number(raw.row_count) < 0 ||
    !Number.isSafeInteger(raw.sample_count) ||
    Number(raw.sample_count) < 0 ||
    typeof raw.truncated !== "boolean" ||
    !Array.isArray(raw.rows)
  ) {
    return fail("unavailable", "preview_payload_invalid");
  }
  const rowCount = Number(raw.row_count);
  const sampleCount = Number(raw.sample_count);
  if (
    sampleCount > limit ||
    sampleCount > MANAGED_BATCH_PREVIEW_MAX_LIMIT ||
    sampleCount > rowCount ||
    raw.rows.length !== sampleCount ||
    raw.truncated !== rowCount > sampleCount
  ) {
    return fail("stale", "preview_count_mismatch");
  }
  for (const row of raw.rows) {
    if (!isPlainObject(row)) return fail("unavailable", "preview_row_invalid");
    for (const column of Object.keys(row)) {
      if (!allowedColumnSet.has(column)) {
        return fail("denied", "preview_column_forbidden");
      }
    }
  }

  return {
    ok: true,
    preview: {
      preview_only: true,
      publish_approval_required: true,
      row_policy_protected: recordView.requires_row_policy,
      product_id: record.product_id,
      revision_id: record.revision_id,
      run_id: record.run_id,
      receipt_id: record.receipt_id,
      logical_id: scope.logical_id,
      output_digest: proof.output_digest,
      limit,
      row_count: rowCount,
      sample_count: sampleCount,
      truncated: raw.truncated,
      rows: (raw.rows as Array<Record<string, unknown>>).map((row) => ({ ...row })),
      coverage: structuredClone(record.coverage),
      warnings: [...record.warnings],
    },
  };
}
