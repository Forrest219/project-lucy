import {
  type ManagedBatchStagedRecord,
  type ManagedKeyQuery,
  type ManagedStageReceipt,
  type StageManagedSubmissionInput,
  type StageManagedSubmissionOutcome,
  type VerifyManagedSubmissionInput
} from "./staging-types.js";
import {
  type ManagedSubmissionInput,
  type VerifyManagedSubmissionOutcome
} from "./contracts.js";
import {
  ACTIVE_OR_REPLAYABLE_STATES,
  SUBMIT_GRANTS,
  TERMINAL_STATES,
  authorizePrincipal,
  checkFreshHandshake,
  checkRegistrationBinding,
  checkSpiManagedFlag,
  deriveProductRevision,
  fail,
  findRegistration,
  receiptValidator,
  sortedPolicies,
  validateProof
} from "./authority.js";
import { validateManagedRequest } from "../managed-batch";
import {
  callTrustedSpiWithBudget,
  checkAtReturn,
  defaultNowMs,
  mapSpiFailure
} from "./proof.js";
import { preflight } from "../batch-preflight";
import { verifyActualReads } from "./physical-checks.js";

export async function verifyManagedSubmission(
  input: VerifyManagedSubmissionInput
): Promise<VerifyManagedSubmissionOutcome> {
  const { session, registry } = input;
  const purpose = input.purpose ?? "submit";

  if (purpose === "renew" ? !session.statusReadEnabled : !session.managedBatchEnabled) {
    return fail("unavailable", "managed_batch_disabled");
  }
  if (!session.baseAvailable) return fail("unavailable", "base_unavailable");
  if (!session.authorized) return fail("denied", "not_authorized");

  const auth = authorizePrincipal(registry, input.principal_id, SUBMIT_GRANTS);
  if (!auth.ok) return auth;

  if (purpose === "renew") {
    const spiCheck = checkSpiManagedFlag(session);
    if (spiCheck) return spiCheck;
  } else {
    const handshake = checkFreshHandshake(session);
    if (handshake) return handshake;
  }

  let parsed: ManagedSubmissionInput;
  try {
    parsed = validateManagedRequest(input.raw, input.header) as ManagedSubmissionInput;
  } catch {
    return fail("invalid", "invalid_managed_batch");
  }

  const { bundle } = parsed;
  const product = bundle.product;
  const target = bundle.target_storage;
  const batch = bundle.evidence_summary.batch;
  if (!product.revision_id) return fail("invalid", "missing_native_revision");

  const registration = findRegistration(
    registry,
    auth.principal,
    product.id,
    product.revision_id
  );
  if (!registration) return fail("denied", "registration_not_found");
  const bindingFailure = checkRegistrationBinding(registration, bundle);
  if (bindingFailure) return bindingFailure;
  const policies = sortedPolicies(registration.sources);
  if (!policies) return fail("invalid", "invalid_registered_sources");

  const spiResult = await callTrustedSpiWithBudget((options) =>
    input.spi.getReceipt(batch.receipt_id, options)
  );
  if (!spiResult.ok) return mapSpiFailure(spiResult);

  const proof = validateProof(spiResult.data);
  if (!proof) return fail("unavailable", "invalid_receipt_proof");
  if (proof.receipt_id !== batch.receipt_id) return fail("denied", "receipt_binding_mismatch");

  const guard = input.guard ?? session.receiptGuard;
  const lease = guard.accept(
    proof,
    session.serverNowSeconds,
    session.monotonicNowSeconds,
    session.monotonicRequestStartedSeconds,
    purpose !== "renew"
  );
  if (!lease.ok) return lease;

  try {
    preflight(
      input.raw,
      proof,
      {
        enabled: session.managedBatchEnabled,
        authorized: session.authorized,
        transport: session.transport,
        client: session.clientCapabilities,
        server: session.serverCapabilities,
        tools: [...session.tools],
        spi: session.spiCapabilities,
        org: registration.org_id,
        publisher: auth.principal.publisher_id,
        product: registration.product_id,
        connection: registration.connection_id,
        database: registration.database,
        handoff: registration.handoff_id,
        sources: policies,
        header: input.header,
        now: session.serverNowSeconds,
      },
      purpose === "renew" ? "renew" : "submit"
    );
  } catch {
    return fail(purpose === "renew" ? "stale" : "unavailable", "preflight_rejected");
  }

  const actual = verifyActualReads(parsed, registration, input.actualRead);
  if (!actual.ok) return actual;

  return {
    ok: true,
    data: {
      principal: auth.principal,
      registration,
      input: parsed,
      proof,
      request_digest: proof.request_digest,
      policy_digest: proof.policy_digest,
      output_digest: proof.output_digest,
      warnings: actual.warnings,
    },
  };
}

function buildReceipt(
  record: Pick<
    ManagedBatchStagedRecord,
    "batch_id" | "publish_id" | "idempotency_key" | "receipt_id" | "request_digest"
  >,
  deduplicated: boolean
): ManagedStageReceipt | null {
  const receipt: ManagedStageReceipt = {
    batch_id: record.batch_id,
    publish_id: record.publish_id,
    idempotency_key: record.idempotency_key,
    status: "staged",
    deduplicated,
    receipt_id: record.receipt_id,
    request_digest: record.request_digest,
  };
  return receiptValidator(receipt) ? receipt : null;
}

export async function stageManagedSubmission(
  input: StageManagedSubmissionInput
): Promise<StageManagedSubmissionOutcome> {
  const { session, base, registry } = input;
  if (!session.managedBatchEnabled) return fail("unavailable", "managed_batch_disabled");
  if (!session.baseAvailable || !base.available) return fail("unavailable", "base_unavailable");

  if (!session.authorized) return fail("denied", "not_authorized");
  const auth = authorizePrincipal(registry, input.principal_id, SUBMIT_GRANTS);
  if (!auth.ok) return auth;
  const started = defaultNowMs();
  const identity = typeof input.header === "string" && deriveProductRevision(input.header);
  if (!identity) return fail("invalid", "invalid_idempotency_key");
  const registration = findRegistration(registry, auth.principal, identity.product_id, identity.revision_id);
  if (!registration) return fail("denied", "registration_not_found");
  const key = input.header;
  const scopeQuery: ManagedKeyQuery = {
    org_id: registration.org_id,
    environment: registration.environment,
    product_id: registration.product_id,
    idempotency_key: key,
  };
  const lockScope = `managed:${registration.org_id}:${registration.environment}:${registration.product_id}:${key}`;

  try {
    return await base.withIdempotencyLock(lockScope, async (): Promise<StageManagedSubmissionOutcome> => {
      if (!session.managedBatchEnabled) return fail("unavailable", "managed_batch_disabled");
      if (!session.authorized) return fail("denied", "not_authorized");
      const existing = await base.findByIdempotencyKey(scopeQuery);
      if (!existing && await base.hasPendingIntent(scopeQuery)) {
        return fail("unavailable", "pending_intent_recovery_required");
      }
      // Never promote a renewal to a submission. Read the proof only after obtaining the lock.
      const verified = await verifyManagedSubmission({ ...input, purpose: "submit" });
      if (!verified.ok) return verified;
      const data = verified.data;
      if (registration !== data.registration || !session.managedBatchEnabled || !session.authorized ||
          !authorizePrincipal(registry, input.principal_id, SUBMIT_GRANTS).ok) {
        return fail("denied", "registration_changed");
      }
      const lease = checkAtReturn(input, data.proof, started);
      if (!lease.ok) return lease;
      const bundle = data.input.bundle;
      const batch = bundle.evidence_summary.batch;
      if (existing) {
        const same =
          existing.org_id === registration.org_id &&
          existing.environment === registration.environment &&
          existing.publisher_id === data.principal.subject_id &&
          existing.product_id === registration.product_id &&
          existing.revision_id === data.proof.revision_id &&
          existing.idempotency_key === key &&
          existing.publish_id === bundle.publish_id &&
          existing.request_digest === data.request_digest &&
          existing.snapshot_id === batch.snapshot_id &&
          existing.receipt_id === batch.receipt_id &&
          existing.activation === batch.activation;
        if (!same) return fail("conflict", "idempotency_conflict");
        if (TERMINAL_STATES.has(existing.state) || !ACTIVE_OR_REPLAYABLE_STATES.has(existing.state)) {
          return fail("conflict", "idempotency_tombstone");
        }
        const receipt = buildReceipt(existing, true);
        return receipt
          ? { ok: true, receipt, warnings: [...existing.warnings] }
          : fail("unavailable", "invalid_staged_receipt");
      }

      const committed = await base.commitStaged({
        org_id: registration.org_id,
        environment: registration.environment,
        product_id: registration.product_id,
        revision_id: data.proof.revision_id,
        idempotency_key: key,
        publish_id: bundle.publish_id,
        receipt_id: batch.receipt_id,
        run_id: batch.run_id,
        snapshot_id: batch.snapshot_id,
        activation: batch.activation,
        request_digest: data.request_digest,
        policy_digest: data.policy_digest,
        output_digest: data.output_digest,
        publisher_id: data.principal.subject_id,
        coverage: structuredClone(batch.coverage),
        warnings: [...data.warnings],
        row_policy_verified: true,
        initiator_id: data.proof.initiator_id,
        service_owners: [...registration.service_owners],
        views: bundle.target_storage.views.map((view) => ({
          logical_id: view.logical_id,
          name: view.name,
          requires_row_policy: view.row_policy_inheritance.requires_row_policy,
          preserved_keys: [...view.row_policy_inheritance.preserved_keys],
        })),
      });
      if (committed.state !== "staged") {
        return fail("unavailable", "staging_not_staged");
      }
      const receipt = buildReceipt(committed, false);
      return receipt
        ? { ok: true, receipt, warnings: [...committed.warnings] }
        : fail("unavailable", "invalid_staged_receipt");
    });
  } catch {
    return fail("unavailable", "staging_commit_failed");
  }
}
