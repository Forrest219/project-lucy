import type { FastifyRequest } from "fastify";
import { getRequestDuty } from "../../auth/duty-endpoints.js";
import { dutyEndpoints } from "../../auth/duty-registry.js";
import { matchesDuty } from "../../auth/duty-policy.js";
import { PUBLISH_SCHEMA_VERSION } from "./config.js";
import { id, type ObservationLinks } from "./observe-contract.js";

type Row = Record<string, unknown>;
// Structural subset of I2. No production dependency on the optional write surface.
interface Batch {
  batchId: string;
  publishId: string;
  idempotencyKey: string;
  status: string;
  approvalInFlight?: unknown;
  submissionAuditPending?: boolean;
  approvalAuditPending?: unknown;
  approvedAt?: string;
  approvedBy?: string;
  submittedBy?: string;
  settlement?: { settledAt: string; reloaded: boolean; publishedTables: string[] };
  bundle: {
    schema_version: string;
    publish_id: string;
    idempotency_key: string;
    product: Row;
    target_storage: { schema: string; views: { name: string }[] };
  };
}
function version(row: Row) {
  if (row.revision_id && row.git_sha) return null;
  if (typeof row.revision_id === "string" && id.test(row.revision_id)) return "revision:" + row.revision_id;
  if (typeof row.git_sha === "string" && id.test(row.git_sha)) return "git:" + row.git_sha;
  return null;
}
function exactSet(source: string[], target: string[]) {
  const unique = new Set(source);
  return (
    source.length > 0 &&
    unique.size === source.length &&
    target.length === source.length &&
    new Set(target).size === target.length &&
    target.every((item) => unique.has(item))
  );
}
function state(batch: Batch) {
  const { bundle, settlement } = batch;
  if (
    !batch.batchId ||
    !id.test(batch.batchId) ||
    !batch.publishId ||
    batch.publishId !== bundle.publish_id ||
    !batch.idempotencyKey ||
    batch.idempotencyKey !== bundle.idempotency_key ||
    bundle.schema_version !== PUBLISH_SCHEMA_VERSION ||
    batch.approvalInFlight ||
    batch.submissionAuditPending ||
    batch.approvalAuditPending
  )
    return;
  if (batch.status === "approved_published") {
    const { views, schema } = bundle.target_storage;
    const expected = views.map((view) => schema + "." + view.name);
    if (
      batch.approvedBy &&
      batch.approvedAt &&
      Number.isFinite(Date.parse(batch.approvedAt)) &&
      settlement?.reloaded === true &&
      settlement.settledAt === batch.approvedAt &&
      exactSet(expected, settlement.publishedTables)
    )
      return "published";
  } else if (
    !settlement &&
    !batch.approvedAt &&
    !batch.approvedBy &&
    (batch.status === "staged" || batch.status === "rejected")
  )
    return batch.status;
}
export function batchLinks(records: Batch[], audit = false) {
  function match(row: Row, key: string | null) {
    if (!key) return;
    const hits = records.filter(
      ({ bundle }) => bundle.product.id === row.product_id && version(bundle.product) === key
    );
    if (hits.length !== 1) return;
    const [batch] = hits;
    if (
      records.some(
        (other) => other !== batch && (other.publishId === batch.publishId || other.batchId === batch.batchId)
      )
    )
      return;
    return batch;
  }
  return {
    publication(product: Row) {
      const outputs = product.outputs as Row[];
      if (!outputs.length) return;
      const key = version(outputs[0]);
      if (!key || !outputs.every((output) => version(output) === key)) return;
      if (product.active_revision_id && key !== "revision:" + product.active_revision_id) return;
      const batch = match(product, key);
      if (!batch) return;
      const storage = batch.bundle.target_storage;
      const ids = outputs.map((output) => String(output.output_id));
      if (
        !exactSet(
          ids,
          storage.views.map((view) => view.name)
        ) &&
        !exactSet(
          ids,
          storage.views.map((view) => storage.schema + "." + view.name)
        )
      )
        return;
      const activation = batch.bundle.product.activation_id;
      if (activation != null) {
        const current = product.last_prod_run as Row | undefined;
        if (!current || version(current) !== key || current.activation_id !== activation) return;
      }
      const pending = !!batch.approvalAuditPending;
      const result = state(batch);
      if (!result && (!pending || !audit || state({ ...batch, approvalAuditPending: undefined }) !== "published"))
        return;
      return {
        state: result ?? ("unknown" as const),
        batch_id: batch.batchId,
        ...(audit
          ? {
              ...(batch.submittedBy && id.test(batch.submittedBy) ? { submitted_by: batch.submittedBy } : {}),
              ...(batch.approvedBy && id.test(batch.approvedBy) ? { approved_by: batch.approvedBy } : {}),
              reloaded: batch.settlement?.reloaded ?? null,
              approval_audit_pending: pending
            }
          : {})
      };
    },
    event(event: Row, run: Row) {
      const refs = event.refs as Row;
      const key = version(run);
      if (
        !key ||
        key !== version(refs) ||
        refs.product_id !== run.product_id ||
        refs.run_id !== run.run_id ||
        (refs.activation_id ?? null) !== (run.activation_id ?? null)
      )
        return false;
      const batch = match(run, key);
      if (!batch || !state(batch)) return false;
      const activation = batch.bundle.product.activation_id;
      return (
        refs.publish_id === batch.publishId &&
        refs.batch_id === batch.batchId &&
        (activation == null || activation === run.activation_id)
      );
    }
  } satisfies ObservationLinks;
}

// Local actions never enter delegated tokens or substitute for endpoint authorization.
export function localActions(request: FastifyRequest) {
  const duty = getRequestDuty(request);
  const readable = (url: string) => {
    if (!request.server.hasRoute({ method: "GET", url })) return false;
    if (!duty) return true;
    const endpoint = dutyEndpoints.get("GET " + url);
    return endpoint?.scope_kind === "instance" && matchesDuty(duty.policy.duty_grants, duty.uid, endpoint);
  };
  const actions: string[] = [];
  const route = "/api/admin/data-modeling/staging";
  if (readable(route) && readable(route + "/:batchId") && readable("/api/publish-workbench/evidence"))
    actions.push("staging.read");
  if (readable("/api/admin/audit")) actions.push("audit.read");
  if (readable("/api/admin/config-audit")) actions.push("config-audit.read");
  return actions;
}

// Never broaden a local workbench duty via a remote event grant. Missing I2,
// unreadable records and conflicting evidence are all unknown, never zero.
export async function observationLinks(request: FastifyRequest): Promise<ObservationLinks> {
  const rights = localActions(request);
  if (!request.lucyAdmin?.admin || !rights.includes("staging.read")) return {};
  try {
    const modulePath = "./staging.js";
    const { createDefaultStagingStore } = await import(/* @vite-ignore */ modulePath);
    const store = await createDefaultStagingStore();
    return batchLinks(await store.listBatches(), rights.includes("config-audit.read"));
  } catch {
    return {};
  }
}
