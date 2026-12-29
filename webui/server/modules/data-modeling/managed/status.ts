import {
  type ExecuteGovStagingStatusInput,
  type GovStagingStatusArgs,
  type GovStagingStatusNotReceived,
  type GovStagingStatusOutcome,
  type GovStagingStatusPayload,
  type ManagedKeyQuery,
  type ManagedProductQuery,
  type ManagedStatusObservation,
  type ServiceToolReply
} from "./staging-types.js";
import {
  type ManagedBatchProof,
  type ManagedErrorCode,
  type ManagedFailure,
  type ManagedProductRegistration,
  type ManagedServicePrincipal
} from "./contracts.js";
import {
  IDEMPOTENCY_KEY_RE,
  SAFE_ID_RE,
  STATUS_GRANTS,
  authorizePrincipal,
  checkSpiManagedFlag,
  deriveProductRevision,
  fail,
  findRegistration,
  idempotencyKeyFor,
  isPlainObject,
  statusValidator,
  validateProof
} from "./authority.js";
import { callTrustedSpiWithBudget } from "./proof.js";

function parseGovStagingStatusArgs(
  raw: unknown
): { ok: true; args: GovStagingStatusArgs } | ManagedFailure {
  if (!isPlainObject(raw)) return fail("invalid", "invalid_arguments");
  const keys = Object.keys(raw);
  if (
    keys.length !== 2 ||
    !Object.hasOwn(raw, "idempotency_key") ||
    !Object.hasOwn(raw, "receipt_id")
  ) {
    return fail("invalid", "invalid_arguments");
  }
  const { idempotency_key, receipt_id } = raw;
  if (
    typeof idempotency_key !== "string" ||
    typeof receipt_id !== "string" ||
    !IDEMPOTENCY_KEY_RE.test(idempotency_key) ||
    !SAFE_ID_RE.test(receipt_id)
  ) {
    return fail("invalid", "invalid_arguments");
  }
  return { ok: true, args: { idempotency_key, receipt_id } };
}

export function validateManagedStatusPayload(
  raw: unknown
): { ok: true; payload: GovStagingStatusPayload | GovStagingStatusNotReceived } | ManagedFailure {
  return statusValidator(raw)
    ? { ok: true, payload: raw as GovStagingStatusPayload | GovStagingStatusNotReceived }
    : fail("invalid", "invalid_status_payload");
}

function toObservation(
  payload: GovStagingStatusPayload | GovStagingStatusNotReceived
): ManagedStatusObservation {
  if ("batch_id" in payload) {
    return {
      state: payload.state,
      receipt_id: payload.receipt_id,
      request_digest: payload.request_digest,
      generation: payload.generation,
      state_seq: payload.state_seq,
      active_receipt_id: payload.active_receipt_id,
      batch_id: payload.batch_id,
      at: payload.at,
    };
  }
  return {
    state: payload.state,
    receipt_id: payload.receipt_id,
    request_digest: payload.request_digest,
    generation: payload.generation,
    state_seq: payload.state_seq,
    at: payload.at,
  };
}

export function acceptManagedStatusObservation(
  previous: ManagedStatusObservation | undefined,
  current: GovStagingStatusPayload | GovStagingStatusNotReceived
): { ok: true; observation: ManagedStatusObservation } | ManagedFailure {
  if (previous) {
    if (
      current.generation < previous.generation ||
      current.state_seq < previous.state_seq
    ) {
      return fail("stale", "state_regression");
    }
    if (current.generation > previous.generation && current.state_seq <= previous.state_seq) {
      return fail("stale", "state_seq_regression");
    }
    if (
      current.generation === previous.generation &&
      current.state_seq === previous.state_seq
    ) {
      const next = toObservation(current);
      if (
        next.state !== previous.state ||
        next.receipt_id !== previous.receipt_id ||
        next.request_digest !== previous.request_digest ||
        (next.batch_id ?? null) !== (previous.batch_id ?? null) ||
        (next.active_receipt_id ?? null) !== (previous.active_receipt_id ?? null)
      ) {
        return fail("unavailable", "state_seq_conflict");
      }
    }
  }
  return { ok: true, observation: toObservation(current) };
}

export function isManagedStatusQueryable(
  payload: GovStagingStatusPayload | GovStagingStatusNotReceived
): boolean {
  return (
    payload.state === "active" &&
    "active_receipt_id" in payload &&
    payload.active_receipt_id === payload.receipt_id
  );
}

function serviceToolReply(isError: boolean, body: unknown): ServiceToolReply {
  return {
    isError,
    content: [{ type: "text", text: JSON.stringify(body) }],
  };
}

function statusFailure(code: ManagedErrorCode, reason: string): GovStagingStatusOutcome {
  return {
    ok: false,
    code,
    reason,
    toolReply: serviceToolReply(true, { code }),
  };
}

function statusSuccess(
  payload: GovStagingStatusPayload | GovStagingStatusNotReceived
): GovStagingStatusOutcome {
  return {
    ok: true,
    payload,
    toolReply: serviceToolReply(false, payload),
  };
}

function proofMatchesNotReceived(
  proof: ManagedBatchProof,
  principal: ManagedServicePrincipal,
  registration: ManagedProductRegistration,
  derived: { product_id: string; revision_id: string },
  key: string
): boolean {
  return (
    proof.org_id === registration.org_id &&
    proof.environment === "prod" &&
    proof.publisher_id === principal.publisher_id &&
    proof.product_id === derived.product_id &&
    proof.revision_id === derived.revision_id &&
    proof.connection_id === registration.connection_id &&
    idempotencyKeyFor(proof.product_id, proof.revision_id) === key &&
    proof.publishable === true &&
    proof.activation === proof.current_activation
  );
}

export async function executeGovStagingStatusForService(
  input: ExecuteGovStagingStatusInput
): Promise<GovStagingStatusOutcome> {
  const { session, registry, base, spi } = input;
  if (!session.authorized) return statusFailure("denied", "not_authorized");
  const auth = authorizePrincipal(registry, input.principal_id, STATUS_GRANTS);
  if (!auth.ok) return statusFailure("denied", "service_principal_denied");
  if (
    !session.statusReadEnabled ||
    !session.baseAvailable ||
    !base.available
  ) {
    return statusFailure("unavailable", "status_read_unavailable");
  }

  const parsed = parseGovStagingStatusArgs(input.rawArgs);
  if (!parsed.ok) return statusFailure("invalid", "invalid_arguments");
  const derived = deriveProductRevision(parsed.args.idempotency_key);
  if (!derived) return statusFailure("invalid", "invalid_idempotency_key");

  const registration = findRegistration(
    registry,
    auth.principal,
    derived.product_id,
    derived.revision_id
  );
  if (!registration) return statusFailure("denied", "registration_not_found");

  const query: ManagedKeyQuery = {
    org_id: registration.org_id,
    environment: registration.environment,
    product_id: registration.product_id,
    idempotency_key: parsed.args.idempotency_key,
  };
  const productQuery: ManagedProductQuery = {
    org_id: registration.org_id,
    environment: registration.environment,
    product_id: registration.product_id,
  };

  try {
    const existing = await base.findByIdempotencyKey(query);
    if (existing) {
      if (
        existing.receipt_id !== parsed.args.receipt_id ||
        existing.publisher_id !== auth.principal.publisher_id ||
        existing.org_id !== registration.org_id ||
        existing.environment !== registration.environment ||
        existing.product_id !== registration.product_id
      ) {
        return statusFailure("denied", "receipt_binding_mismatch");
      }
      if (await base.hasPendingIntent(query, true)) {
        return statusFailure("unavailable", "pending_intent_recovery_required");
      }
      const counters = await base.getConsumptionState(productQuery);
      if (!counters) return statusFailure("unavailable", "consumption_state_unavailable");
      const validated = validateManagedStatusPayload({
        batch_id: existing.batch_id,
        receipt_id: existing.receipt_id,
        request_digest: existing.request_digest,
        state: existing.state,
        generation: counters.generation,
        state_seq: counters.state_seq,
        active_receipt_id: counters.active_receipt_id,
        at: counters.updated_at,
      });
      if (!validated.ok) return statusFailure("unavailable", "invalid_status_payload");
      const observation = acceptManagedStatusObservation(input.previous, validated.payload);
      if (!observation.ok) return statusFailure(observation.code, observation.reason);
      return statusSuccess(validated.payload);
    }

    if (await base.hasPendingIntent(query)) {
      return statusFailure("unavailable", "pending_intent_recovery_required");
    }

    const spiCheck = checkSpiManagedFlag(session);
    if (spiCheck) return statusFailure(spiCheck.code, spiCheck.reason);

    const spiResult = await callTrustedSpiWithBudget((options) =>
      spi.getReceipt(parsed.args.receipt_id, options)
    );
    if (!spiResult.ok) {
      if (
        spiResult.code === "timeout" ||
        spiResult.code === "rate_limited" ||
        spiResult.code === "server_error" ||
        spiResult.code === "unknown" ||
        spiResult.code === "unavailable"
      ) {
        return statusFailure("unavailable", `spi_${spiResult.code}`);
      }
      return statusFailure("denied", `spi_${spiResult.code}`);
    }

    const proof = validateProof(spiResult.data);
    if (!proof) return statusFailure("denied", "proof_invalid");
    const guard = input.guard ?? session.receiptGuard;
    const lease = guard.accept(
      proof,
      session.serverNowSeconds,
      session.monotonicNowSeconds,
      session.monotonicRequestStartedSeconds,
      true
    );
    if (!lease.ok) return statusFailure("denied", "proof_unavailable");
    if (
      !proofMatchesNotReceived(proof, auth.principal, registration, derived, parsed.args.idempotency_key) ||
      proof.receipt_id !== parsed.args.receipt_id
    ) {
      return statusFailure("denied", "proof_binding_mismatch");
    }

    const counters = await base.getConsumptionState(productQuery);
    if (!counters) return statusFailure("unavailable", "consumption_state_unavailable");
    const validated = validateManagedStatusPayload({
      state: "not_received",
      receipt_id: parsed.args.receipt_id,
      request_digest: proof.request_digest,
      generation: counters.generation,
      state_seq: counters.state_seq,
      at: counters.updated_at,
    });
    if (!validated.ok) return statusFailure("unavailable", "invalid_status_payload");
    const observation = acceptManagedStatusObservation(input.previous, validated.payload);
    if (!observation.ok) return statusFailure(observation.code, observation.reason);
    return statusSuccess(validated.payload);
  } catch {
    return statusFailure("unavailable", "status_lookup_failed");
  }
}
