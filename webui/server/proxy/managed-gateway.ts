import type { Identity } from "./identity.js";
import { managedSessions, entitled } from "./managed-session.js";
import { publishRoute } from "../modules/data-modeling/batch-preflight.js";
import {
  ManagedBatchReceiptGuard, type TrustedServiceRegistry, type TrustedBatchSpi,
  type ManagedProductRegistration, type ActualReadSnapshot, type ManagedBatchSession,
  type ManagedPreviewReviewer
} from "../modules/data-modeling/managed-batch-consumption.js";
import {
  managedStagedRequest, restoreManagedBatchMonitors, type ManagedBatchMonitorSet,
  createStagingManagedBase, executeManagedBatchStatus, type ManagedBatchSubmitWiring,
  type ManagedBatchOrchestrationDependencies
} from "../modules/data-modeling/managed-batch-wiring.js";

export interface ManagedHost {
  registry: TrustedServiceRegistry;
  intake: boolean;
  spi: TrustedBatchSpi;
  capabilities(): Promise<ManagedBatchSession["spiCapabilities"]>;
  read(registration: ManagedProductRegistration): Promise<ActualReadSnapshot>;
  reviewers: Array<ManagedPreviewReviewer & { product_id: string; user_id: string }>;
  aliases?: Record<string,string>;
}

const receiptGuard = new ManagedBatchReceiptGuard();
const tools = ["gov_staging_submit", "gov_staging_status"];
const offered = { experimental: { managed_batch_v1: true } };

function session(host: ManagedHost, caps: ManagedBatchSession["spiCapabilities"], intake: boolean): ManagedBatchSession {
  const started = performance.now() / 1000;
  return {
    managedBatchEnabled: intake && host.intake, statusReadEnabled: true,
    receiptGuard, baseAvailable: true, authorized: true, transport: "mcp",
    clientCapabilities: intake ? offered : {}, serverCapabilities: intake ? offered : {},
    tools, spiCapabilities: caps,
    get serverNowSeconds() { return Date.now() / 1000; },
    get monotonicNowSeconds() { return performance.now() / 1000; },
    monotonicRequestStartedSeconds: started
  };
}

function record(value: unknown): Record<string,unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string,unknown> : {};
}

export function managedSubmission(host: ManagedHost, sid?: string, httpKey?: string): ManagedBatchSubmitWiring {
  return {
    async resolveSubmission({identity,rawArgs,header}) {
      const args = record(rawArgs);
      const bundle = record(args.bundle ?? args);
      const product = record(bundle.product);
      const storage = record(bundle.target_storage);
      const target = String(storage.connection_id ?? "").trim().toLowerCase();
      const resolved = host.aliases?.[target] ?? target;
      const {registry} = host;
      const registrations = registry.registrations;
      const hits = {
        publisher: registry.principals.some(p => p.subject_id === identity.userId),
        product: registrations.some(r => r.product_id === product.id),
        target: registrations.some(r => r.connection_id.toLowerCase() === resolved.toLowerCase())
      };
      try {
        if (publishRoute(hits,record(bundle.evidence_summary)) === "legacy") return {kind:"none"};
      } catch { return {kind:"deny"}; }
      const registration = registrations.find(r => r.publisher_id === identity.userId &&
        r.product_id === product.id && r.revision_id === product.revision_id &&
        r.connection_id === storage.connection_id && r.database === storage.schema);
      if (!host.intake || !registration || !httpKey || httpKey !== header ||
          !managedSessions.canSubmit(identity,sid) || !entitled(identity, registry)) return {kind:"deny"};
      return {kind:"managed",context:{
        principal_id: identity.userId, registry, spi:host.spi,
        session:session(host,await host.capabilities(),true), actualRead:()=>host.read(registration)
      }};
    }
  };
}

export async function managedStagingBase() {
  const { createDefaultStagingStore } = await import("../modules/data-modeling/staging.js");
  return createStagingManagedBase(await createDefaultStagingStore(), {
    async hasPendingIntent(query, existing) {
      const { getOpsDatabase, operationKey, loadOperationRow } = await import("../ops/ops-idempotency.js");
      const { pendingManagedSwitch } = await import("../modules/data-modeling/managed/switch.js");
      const db = await getOpsDatamanagedStagingBase();
      if (pendingManagedSwitch(db, query)) return true;
      if (existing) return false;
      const row = loadOperationRow(db,operationKey(query.idempotency_key,tools[0]));
      // A ledger entry without a readable batch must never authorize an automatic resend.
      return !!row;
    }
  });
}

export async function managedStatus(host: ManagedHost, identity: Identity, sid: string|undefined, args: unknown) {
  if (!entitled(identity,host.registry) || !managedSessions.canStatus(identity,sid)) throw Error("denied");
  const caps = await host.capabilities().catch(()=>({}));
  return executeManagedBatchStatus(args,{
    principal_id:identity.userId,registry:host.registry,spi:host.spi,
    session:session(host,caps,false),base:await managedStagingBase()
  });
}

export function managedPreview(host: ManagedHost): ManagedBatchOrchestrationDependencies {
  const { registry }=host;
  return {
    isManagedProduct: id => registry.registrations.some(r => r.product_id===id),
    async resolvePreview({identity,product_id,locator,limit}) {
      if (!registry.registrations.some(r=>r.product_id===product_id)) return {kind:"not_managed"};
      const r=registry.registrations.find(x=>x.product_id===product_id && x.revision_id===locator?.revision_id);
      const reviewer=host.reviewers.find(x=>x.user_id===identity.userId && x.product_id===product_id);
      if (!locator || !r || !reviewer || reviewer.kind!=="human" || identity.actorKind!=="person" ||
          identity.actorId!==reviewer.subject_id) return {kind:"deny",reason:"denied"};
      return {kind:"managed",scope:{...locator,org_id:r.org_id,environment:r.environment},limit,
        service:{reviewer,registry,spi:host.spi,principal_id:r.publisher_id,base:await managedStagingBase(),
          session:session(host,await host.capabilities(),false)}};
    }
  };
}

/** Always resolve the current registration. Only explicit approval needs an open intake. */
export async function managedEvidence(
  batch: import("../modules/data-modeling/staging.js").StagedBatchRecord,
  intake = true
) {
  const { loadManagedHost } = await import("./managed-host.js");
  const host = await loadManagedHost();
  const record = batch.managedBatch;
  const registration = record && host?.registry.registrations.find(r =>
    r.publisher_id === record.publisher_id && r.product_id === record.product_id &&
    r.org_id === record.org_id && r.environment === record.environment && r.revision_id === record.revision_id);
  if (!record || !host || !registration) throw Error("managed_registration_unavailable");
  const caps = await host.capabilities();
  return {
    raw: managedStagedRequest(batch), header: record.idempotency_key,
    principal_id: record.publisher_id, registry: host.registry, spi: host.spi,
    session: session(host, caps, intake), actualRead: await host.read(registration)
  };
}

export function currentManagedReceipt(receiptId: string) {
  return watches?.snapshot(receiptId);
}

let watches: ManagedBatchMonitorSet | undefined;
let epoch = 0;

/** After restart or a new staging commit, rebuild from the durable store only. */
export async function reopenManagedReceipts(afterSubmission = false) {
  if (!process.env.LUCY_MANAGED_BATCH_REGISTRY) return stopManagedReceipts();
  const current = ++epoch;
  const { createDefaultStagingStore } = await import("../modules/data-modeling/staging.js");
  const store = await createDefaultStagingStore();
  if (afterSubmission && watches) {
    const batches = await store.listBatches();
    if (current === epoch) watches.reconcile(batches);
    return;
  }
  const next = await restoreManagedBatchMonitors(store, {
    async buildProbe(batch) {
      return managedEvidence(batch, false);
    }
  });
  if (current !== epoch) return next.stop();
  watches?.stop();
  watches = next;
}

export function stopManagedReceipts() {
  ++epoch;
  watches?.stop();
  watches = undefined;
}

export function hasCurrentReceipt(receiptId: string) {
  return watches?.valid(receiptId) ?? false;
}
