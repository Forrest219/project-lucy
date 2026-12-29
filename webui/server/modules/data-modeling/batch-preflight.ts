/** L0 pure eligibility checks. Inputs come from authenticated adapters, never from tool arguments. */
import Ajv2020 from "ajv/dist/2020";
import { PUBLISH_SCHEMA_VERSION, type DataModelingCapabilitiesPayload } from "./config";
import { digest, utcSeconds, validateManagedRequest, type BatchView } from "./managed-batch";
import schema from "./schemas/managed-batch.v1.schema.json";

type Capabilities = { experimental?: { managed_batch_v1?: boolean } };
type Source = { source_id: string; policy_id: string; keys: string[] };

interface TrustedContext {
  enabled: boolean;
  authorized: boolean;
  transport: string;
  client: Capabilities;
  server: Capabilities;
  tools: string[];
  spi: Partial<DataModelingCapabilitiesPayload>;
  org: string;
  publisher: string;
  product: string;
  connection: string;
  database: string;
  handoff: string | null;
  sources: Source[];
  header: string;
  now: number; // Trusted UTC seconds. The caller also enforces the monotonic lease limit.
}

interface Proof {
  org_id: string;
  publisher_id: string;
  product_id: string;
  connection_id: string;
  revision_id: string;
  receipt_id: string;
  snapshot_id: string;
  run_id: string;
  activation: number;
  current_activation: number;
  request_digest: string;
  output_digest: string;
  policy_digest: string;
  issued_at: string;
  expires_at: string;
  publishable: boolean;
  servable: boolean;
  revoked: boolean;
}

const validProof = new Ajv2020({ ownProperties: true }).compile<Proof>({
  $defs: schema.$defs, $ref: "#/$defs/proof"
});

function deny(): never {
  throw new Error("managed batch unavailable");
}

function checkHandshake(ctx: TrustedContext) {
  if (ctx.enabled !== true || ctx.transport !== "mcp" ||
      ctx.client.experimental?.managed_batch_v1 !== true ||
      ctx.server.experimental?.managed_batch_v1 !== true ||
      ctx.spi.managed_batch_v1 !== true ||
      !ctx.spi.publish_schema_versions?.includes(PUBLISH_SCHEMA_VERSION) ||
      !ctx.tools.includes("gov_staging_submit") || !ctx.tools.includes("gov_staging_status")) deny();
}

function checkSources(views: BatchView[], sources: Source[]) {
  const byId = new Map(sources.map(s => [s.source_id, s]));
  const used = new Set(views.flatMap(v => v.upstream_lineage));
  if (byId.size !== sources.length || used.size !== byId.size) deny();
  for (const view of views) {
    const protectedIds: string[] = [];
    const keys = new Set<string>();
    for (const id of view.upstream_lineage) {
      const source = byId.get(id);
      if (!source?.policy_id) deny();
      if (source.keys.length) protectedIds.push(id);
      for (const key of source.keys) keys.add(key);
    }
    const inheritance = view.row_policy_inheritance;
    if (digest(inheritance.inherited_from_tables) !== digest(protectedIds) ||
        digest(inheritance.preserved_keys) !== digest([...keys].sort())) deny();
  }
}

function checkLease(proof: Proof, now: number, fresh: boolean) {
  const start = utcSeconds(proof.issued_at);
  const end = utcSeconds(proof.expires_at);
  if (!Number.isFinite(now) || end <= start || end - start > 60 || start > now + 5 ||
      now >= end - 5 || proof.revoked || !proof.servable) deny();
  if (fresh && (!proof.publishable || proof.activation !== proof.current_activation)) deny();
}

/** No write, approval or data grant. Renewal checks only the retained sealed proof. */
export function preflight(raw: unknown, proof: unknown, ctx: TrustedContext, purpose: "submit" | "renew" = "submit") {
  if (ctx.authorized !== true) deny();
  if (purpose !== "renew") checkHandshake(ctx);
  const args = validateManagedRequest(raw, ctx.header);
  const { product, target_storage: target, evidence_summary: { batch } } = args.bundle;
  if (!validProof(proof)) deny();
  if (ctx.org !== proof.org_id || ctx.publisher !== proof.publisher_id ||
      ctx.product !== product.id || ctx.product !== proof.product_id ||
      ctx.connection !== target.connection_id || ctx.connection !== proof.connection_id ||
      ctx.database !== target.schema || ctx.handoff !== product.handoff_id) deny();
  checkLease(proof, ctx.now, purpose !== "renew");
  if (proof.revision_id !== product.revision_id || proof.activation !== batch.activation ||
      proof.snapshot_id !== batch.snapshot_id || proof.receipt_id !== batch.receipt_id ||
      proof.run_id !== batch.run_id || proof.output_digest !== batch.output_digest) deny();
  checkSources(target.views, ctx.sources);
  if (digest(ctx.sources) !== proof.policy_digest || digest(args) !== proof.request_digest) deny();
  return proof.request_digest;
}

/** Hits are resolved independently by the trusted registry, including connection aliases. */
export function publishRoute(
  hits: { publisher: boolean; product: boolean; target: boolean },
  evidence: object
): "legacy" | "managed" {
  const marked = Object.hasOwn(evidence, "batch");
  if (!marked && hits.publisher === false && hits.product === false && hits.target === false) return "legacy";
  if (marked && hits.publisher === true && hits.product === true && hits.target === true) return "managed";
  deny();
}

interface CommitCheck {
  state: string;
  operation: "restore" | "approve";
  initiator: string;
  approver: string;
  serviceOwners: readonly string[];
  expectedGeneration: number;
  generation: number;
  approvedRoles: readonly string[];
  effectiveRoles: readonly string[];
  scopeVerified: boolean;
}

/** Necessary checks only. The coordinator owns locking, revalidation and persistence. */
export function checkCommit(ctx: CommitCheck): void {
  const { approver, initiator, serviceOwners, approvedRoles, effectiveRoles } = ctx;
  if (!approver?.trim() || !initiator?.trim() || !serviceOwners.length ||
      serviceOwners.some(owner => !owner.trim()) || serviceOwners.includes(approver) ||
      approver === initiator) deny();
  if (!Number.isSafeInteger(ctx.generation) || ctx.generation < 0 ||
      ctx.expectedGeneration !== ctx.generation) deny();
  const valid = (ctx.operation === "restore" && ctx.state === "superseded") ||
    (ctx.operation === "approve" && ctx.state === "staged");
  if (!valid || ctx.scopeVerified !== true || !approvedRoles.length || !effectiveRoles.length) deny();
  const approved = new Set(approvedRoles);
  if (effectiveRoles.some(role => !role.trim() || !approved.has(role))) deny();
}
