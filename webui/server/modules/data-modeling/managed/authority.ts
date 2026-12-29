import Ajv2020 from "ajv/dist/2020";
import schema from "../schemas/managed-batch.v1.schema.json";
import {
  DATA_MODELING_PUBLISHER_GRANT,
  GOV_STAGING_STATUS_TOOL,
  GOV_STAGING_SUBMIT_TOOL,
  type ManagedBatchProof,
  type ManagedBatchSession,
  type ManagedBatchState,
  type ManagedFailure,
  type ManagedProductRegistration,
  type ManagedServicePrincipal,
  type ManagedSubmissionInput,
  type TrustedServiceRegistry,
  type TrustedSourcePolicy
} from "./contracts.js";
import { PUBLISH_SCHEMA_VERSION } from "../config";

type ManagedFailureCode = ManagedFailure["code"];

const proofValidator = new Ajv2020({ ownProperties: true }).compile({
  $defs: schema.$defs,
  $ref: "#/$defs/proof",
});

export const statusValidator = new Ajv2020({ ownProperties: true }).compile({
  $defs: schema.$defs,
  $ref: "#/$defs/status",
});

export const receiptValidator = new Ajv2020({ ownProperties: true }).compile({
  $defs: schema.$defs,
  $ref: "#/$defs/receipt",
});

export const SUBMIT_GRANTS: string[] = [DATA_MODELING_PUBLISHER_GRANT];

export const STATUS_GRANTS: string[] = [DATA_MODELING_PUBLISHER_GRANT, GOV_STAGING_STATUS_TOOL];

export const TERMINAL_STATES = new Set<ManagedBatchState>(["rejected", "failed", "withdrawn", "blocked"]);

export const ACTIVE_OR_REPLAYABLE_STATES = new Set<ManagedBatchState>([
  "staged",
  "applying",
  "active",
  "superseded",
]);

export function fail(code: ManagedFailureCode, reason: string): ManagedFailure {
  return { ok: false, code, reason };
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function authorizePrincipal(
  registry: TrustedServiceRegistry,
  principalId: string,
  requiredGrants: string[]
): { ok: true; principal: ManagedServicePrincipal } | ManagedFailure {
  const principal = registry.principals.find((item) => item.subject_id === principalId);
  if (
    !principal ||
    principal.kind !== "service" ||
    !principal.registered ||
    principal.environment !== "prod" ||
    !principal.org_id.trim() ||
    principal.publisher_id !== principal.subject_id ||
    requiredGrants.some((grant) => !principal.grants.includes(grant))
  ) {
    return fail("denied", "service_principal_denied");
  }
  return { ok: true, principal };
}

export function checkFreshHandshake(session: ManagedBatchSession): ManagedFailure | null {
  if (
    session.transport !== "mcp" ||
    session.clientCapabilities.experimental?.managed_batch_v1 !== true ||
    session.serverCapabilities.experimental?.managed_batch_v1 !== true ||
    session.spiCapabilities.managed_batch_v1 !== true ||
    !session.spiCapabilities.publish_schema_versions?.includes(PUBLISH_SCHEMA_VERSION) ||
    !session.tools.includes(GOV_STAGING_SUBMIT_TOOL) ||
    !session.tools.includes(GOV_STAGING_STATUS_TOOL)
  ) {
    return fail("unavailable", "managed_batch_handshake_incomplete");
  }
  return null;
}

export function checkSpiManagedFlag(session: ManagedBatchSession): ManagedFailure | null {
  return session.spiCapabilities.managed_batch_v1 === true
    ? null
    : fail("unavailable", "spi_managed_batch_v1_unavailable");
}

export function findRegistration(
  registry: TrustedServiceRegistry,
  principal: ManagedServicePrincipal,
  productId: string,
  revisionId: string
): ManagedProductRegistration | null {
  return (
    registry.registrations.find(
      (registration) =>
        registration.org_id === principal.org_id &&
        registration.environment === "prod" &&
        registration.publisher_id === principal.publisher_id &&
        registration.product_id === productId &&
        registration.revision_id === revisionId
    ) ?? null
  );
}

export function sortedPolicies(sources: TrustedSourcePolicy[]): TrustedSourcePolicy[] | null {
  if (new Set(sources.map((source) => source.source_id)).size !== sources.length) return null;
  return [...sources].sort((a, b) => a.source_id.localeCompare(b.source_id));
}

export function checkRegistrationBinding(
  registration: ManagedProductRegistration,
  bundle: ManagedSubmissionInput["bundle"]
): ManagedFailure | null {
  if (
    !bundle.product.revision_id ||
    registration.contract.product_id !== registration.product_id ||
    registration.contract.revision_id !== registration.revision_id ||
    registration.connection_id !== bundle.target_storage.connection_id ||
    registration.database !== bundle.target_storage.schema
  ) {
    return fail("denied", "registration_binding_mismatch");
  }

  if (bundle.product.handoff_id === null) {
    if (!registration.independent_source || registration.handoff_id !== null) {
      return fail("denied", "registration_binding_mismatch");
    }
  } else if (
    registration.independent_source ||
    registration.handoff_id !== bundle.product.handoff_id
  ) {
    return fail("denied", "registration_binding_mismatch");
  }
  return null;
}

export function validateProof(raw: unknown): ManagedBatchProof | null {
  return proofValidator(raw) ? (raw as ManagedBatchProof) : null;
}

export const IDEMPOTENCY_KEY_RE = /^moz:([A-Za-z0-9_-]{1,128}):(rev_[0-9a-f]{64}):prod$/;

export const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export function deriveProductRevision(key: string): { product_id: string; revision_id: string } | null {
  const match = IDEMPOTENCY_KEY_RE.exec(key);
  return match ? { product_id: match[1], revision_id: match[2] } : null;
}

export function idempotencyKeyFor(productId: string, revisionId: string): string {
  return `moz:${productId}:${revisionId}:prod`;
}
