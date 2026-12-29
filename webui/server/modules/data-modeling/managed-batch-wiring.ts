/**
 * REQ-0344 L1 — Production wiring seam for managed-batch consumption.
 *
 * The managed protocol lives in managed-batch-consumption.ts and managed/*.
 * This module adapts the existing StagingStore, staging lock/audit path,
 * orchestration preview and service-only status entry without creating a
 * second staging store or a parallel business command.
 */

import { digest } from "./managed-batch.js";
import type { Identity } from "../../proxy/identity.js";
import type { StagedBatchRecord, StagingStore } from "./staging.js";
import {
  type ActualReadSnapshot,
  type ExecuteGovStagingStatusInput,
  type GovStagingStatusOutcome,
  type ManagedBatchBase,
  type ManagedBatchReceiptGuard,
  type ManagedBatchSession,
  type ManagedBatchStagedRecord,
  type ManagedBatchState,
  type ManagedKeyQuery,
  type ManagedPreviewReviewer,
  type ManagedProductCounters,
  type ManagedProductQuery,
  type ManagedReceiptQuery,
  type ManagedStagedCommit,
  type PreviewManagedBatchInput,
  type PreviewManagedBatchOutcome,
  type PreviewManagedBatchScope,
  type TrustedBatchSpi,
  type TrustedServiceRegistry,
  type VerifyManagedSubmissionInput,
  executeGovStagingStatusForService,
  monitorManagedReceipt,
  previewManagedBatchByReceipt
} from "./managed-batch-consumption.js";

export const MANAGED_BATCH_APPROVAL_BARRIER_CODE = "managed_batch_approval_barrier";

const MANAGED_BATCH_RETAINED_STATES: readonly ManagedBatchState[] = [
  "staged",
  "applying",
  "active",
  "superseded"
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** The wire marker is the managed evidence block, never a product name or caller hint. */
export function hasManagedBatchMarker(rawArgs: unknown): boolean {
  if (!isRecord(rawArgs)) return false;
  const bundle = isRecord(rawArgs.bundle) ? rawArgs.bundle : rawArgs;
  return isRecord(bundle.evidence_summary) && Object.hasOwn(bundle.evidence_summary, "batch");
}

export function getManagedBatchStagedRecord(batch: StagedBatchRecord): ManagedBatchStagedRecord | null {
  const metadata = batch.managedBatch;
  if (!metadata || typeof metadata !== "object") return null;
  if (metadata.batch_id !== batch.batchId || metadata.idempotency_key !== batch.idempotencyKey) {
    return null;
  }
  return structuredClone(metadata);
}

export function isManagedBatchStagedRecord(batch: StagedBatchRecord): boolean {
  return getManagedBatchStagedRecord(batch) !== null || hasManagedBatchMarker(batch.bundle);
}

export function utcSecondStamp(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function managedStagedRequest(batch: StagedBatchRecord): unknown {
  return {
    bundle: batch.bundle,
    overlays: batch.overlayContents,
    wiki_contents: batch.wikiContents,
    idempotency_key: batch.idempotencyKey
  };
}

export interface ManagedBatchSubmissionContext {
  principal_id: string;
  session: ManagedBatchSession;
  registry: TrustedServiceRegistry;
  spi: TrustedBatchSpi;
  /**
   * Captured after the existing publish lock is acquired, so target metadata
   * and source columns are re-read before the final write.
   */
  actualRead:
    | ActualReadSnapshot
    | (() => Promise<ActualReadSnapshot> | ActualReadSnapshot);
}

export type ManagedBatchSubmissionResolution =
  | { kind: "managed"; context: ManagedBatchSubmissionContext }
  | { kind: "deny"; reason?: string }
  | { kind: "none" };

export interface ManagedBatchSubmitWiring {
  /**
   * Trusted resolver supplied by the host. It owns org/product/connection
   * registration lookup and physical metadata reads. No production default.
   */
  resolveSubmission(input: {
    identity: Identity;
    rawArgs: unknown;
    header: string;
    key: string;
  }): Promise<ManagedBatchSubmissionResolution> | ManagedBatchSubmissionResolution;
  /** Optional trusted pending-intent lookup; production reuses the ops DB row. */
  hasPendingIntent?: (query: ManagedKeyQuery, existing?: boolean) => Promise<boolean> | boolean;
}

export interface ManagedBatchBaseHooks {
  withIdempotencyLock?: <T>(scope: string, fn: () => Promise<T>) => Promise<T>;
  hasPendingIntent?: (query: ManagedKeyQuery, existing?: boolean) => Promise<boolean> | boolean;
  /**
   * Persists a newly verified managed submission into the existing staging
   * store. executeGovStagingSubmit supplies the real atomic store/audit path.
   */
  commitStaged?: (input: ManagedStagedCommit) => Promise<ManagedBatchStagedRecord>;
}

const localLocks = new Map<string, Promise<unknown>>();

async function withLocalIdempotencyLock<T>(scope: string, fn: () => Promise<T>): Promise<T> {
  const previous = localLocks.get(scope) ?? Promise.resolve();
  const next = previous.then(fn, fn);
  localLocks.set(
    scope,
    next.then(
      () => undefined,
      () => undefined
    )
  );
  return next;
}

/**
 * Bridges the existing StagingStore into the managed base seam. Reads,
 * receipt lookup and consumption counters are always derived from persisted
 * managed metadata; staged or recent-attempt data never enters active caches.
 */
export function createStagingManagedBase(
  store: StagingStore,
  hooks: ManagedBatchBaseHooks = {}
): ManagedBatchBase {
  const lock = hooks.withIdempotencyLock ?? withLocalIdempotencyLock;
  return {
    available: true,
    withIdempotencyLock: (scope, fn) => lock(scope, fn),
    async findByIdempotencyKey(query: ManagedKeyQuery): Promise<ManagedBatchStagedRecord | null> {
      const batch = await store.findByIdempotencyKey(query.idempotency_key);
      return batch ? getManagedBatchStagedRecord(batch) : null;
    },
    async findByReceipt(query: ManagedReceiptQuery): Promise<ManagedBatchStagedRecord | null> {
      const batches = await store.listBatches();
      for (const batch of batches) {
        const record = getManagedBatchStagedRecord(batch);
        if (
          record &&
          record.org_id === query.org_id &&
          record.environment === query.environment &&
          record.product_id === query.product_id &&
          record.revision_id === query.revision_id &&
          record.run_id === query.run_id &&
          record.receipt_id === query.receipt_id
        ) {
          return record;
        }
      }
      return null;
    },
    async hasPendingIntent(query: ManagedKeyQuery, existing = false): Promise<boolean> {
      if (hooks.hasPendingIntent) return Boolean(await hooks.hasPendingIntent(query, existing));
      return false;
    },
    async commitStaged(input: ManagedStagedCommit): Promise<ManagedBatchStagedRecord> {
      if (!hooks.commitStaged) {
        throw new Error("managed batch commit hook is required");
      }
      return hooks.commitStaged(input);
    },
    async getConsumptionState(query: ManagedProductQuery): Promise<ManagedProductCounters | null> {
      const batches = await store.listBatches();
      const records = batches
        .map(getManagedBatchStagedRecord)
        .filter(
          (record): record is ManagedBatchStagedRecord =>
            record !== null &&
            record.org_id === query.org_id &&
            record.environment === query.environment &&
            record.product_id === query.product_id
        );
      if (records.length === 0) return null;
      const active = records.find(
        (record) => record.state === "active" && record.active_receipt_id !== null
      );
      const chosen =
        active ??
        records.reduce((best, record) =>
          record.generation > best.generation ||
          (record.generation === best.generation && record.state_seq > best.state_seq)
            ? record
            : best
        );
      return {
        generation: chosen.generation,
        state_seq: chosen.state_seq,
        active_receipt_id: chosen.active_receipt_id,
        updated_at: chosen.updated_at
      };
    }
  };
}

export const createManagedBatchBase = createStagingManagedBase;

export interface ManagedBatchPreviewRequest {
  scope: PreviewManagedBatchScope;
  limit?: number;
}

export interface ManagedBatchPreviewServiceDeps {
  principal_id: string;
  session: ManagedBatchSession;
  registry: TrustedServiceRegistry;
  base: ManagedBatchBase;
  spi: TrustedBatchSpi;
  reviewer: ManagedPreviewReviewer;
  guard?: ManagedBatchReceiptGuard;
}

export async function executeManagedBatchPreview(
  request: ManagedBatchPreviewRequest,
  deps: ManagedBatchPreviewServiceDeps
): Promise<PreviewManagedBatchOutcome> {
  const input: PreviewManagedBatchInput = {
    scope: request.scope,
    ...(request.limit !== undefined ? { limit: request.limit } : {}),
    principal_id: deps.principal_id,
    session: deps.session,
    registry: deps.registry,
    base: deps.base,
    spi: deps.spi,
    reviewer: deps.reviewer,
    ...(deps.guard ? { guard: deps.guard } : {})
  };
  return previewManagedBatchByReceipt(input);
}

export interface ManagedBatchStatusServiceDeps {
  principal_id: string;
  session: ManagedBatchSession;
  registry: TrustedServiceRegistry;
  base: ManagedBatchBase;
  spi: TrustedBatchSpi;
  guard?: ManagedBatchReceiptGuard;
}

export async function executeManagedBatchStatus(
  rawArgs: unknown,
  deps: ManagedBatchStatusServiceDeps
): Promise<GovStagingStatusOutcome> {
  const input: ExecuteGovStagingStatusInput = {
    rawArgs,
    principal_id: deps.principal_id,
    session: deps.session,
    registry: deps.registry,
    base: deps.base,
    spi: deps.spi,
    ...(deps.guard ? { guard: deps.guard } : {})
  };
  return executeGovStagingStatusForService(input);
}

export const executeGovStagingStatus = executeManagedBatchStatus;

export interface ManagedBatchPreviewLocator {
  product_id: string;
  receipt_id: string;
  revision_id: string;
  run_id: string;
  logical_id: string;
}

export type ManagedBatchPreviewResolution =
  | { kind: "not_managed" }
  | { kind: "deny"; reason: string }
  | {
      kind: "managed";
      scope: PreviewManagedBatchScope;
      limit?: number;
      service: ManagedBatchPreviewServiceDeps;
    };

export interface ManagedBatchOrchestrationDependencies {
  /** Trusted product-registration lookup; prevents latest-product fallback. */
  isManagedProduct?: (productId: string) => Promise<boolean> | boolean;
  /**
   * Trusted preview resolver. The host maps the authenticated identity,
   * registry, reviewer permissions and base store into a receipt-addressed scope.
   */
  resolvePreview?: (input: {
    identity: Identity;
    rawArgs: Record<string, unknown>;
    product_id: string;
    limit: number;
    locator: ManagedBatchPreviewLocator | null;
  }) => Promise<ManagedBatchPreviewResolution> | ManagedBatchPreviewResolution;
}

export interface ManagedBatchMonitorSet {
  readonly records: ManagedBatchStagedRecord[];
  reconcile(batches: StagedBatchRecord[]): void;
  valid(receiptId: string): boolean;
  snapshot(receiptId: string): import("./managed/renewal.js").ReceiptSnapshot | undefined;
  stop(): void;
}

export interface RestoreManagedBatchMonitorsOptions {
  buildProbe: (
    batch: StagedBatchRecord,
    record: ManagedBatchStagedRecord
  ) => VerifyManagedSubmissionInput | null | Promise<VerifyManagedSubmissionInput | null>;
  retainedStates?: readonly ManagedBatchState[];
  nowSeconds?: () => number;
}

/**
 * Reopens monitors for retained managed bindings after a restart/reopen.
 * Each probe re-reads trusted clocks and current physical evidence; revocation
 * shared through session.receiptGuard invalidates immediately.
 */
export async function restoreManagedBatchMonitors(
  store: StagingStore,
  options: RestoreManagedBatchMonitorsOptions
): Promise<ManagedBatchMonitorSet> {
  const retained = new Set(options.retainedStates ?? MANAGED_BATCH_RETAINED_STATES);
  const watches = new Map<string, ReturnType<typeof monitorManagedReceipt>>();
  let records = new Map<string, ManagedBatchStagedRecord>();
  let stopped = false;

  // An unrelated submission must not restart the active product's lease clock.
  function reconcile(batches: StagedBatchRecord[]) {
    if (stopped) return;
    const next = new Map<string, ManagedBatchStagedRecord>();
    const selected = new Map<string, StagedBatchRecord>();
    for (const batch of batches) {
      const record = getManagedBatchStagedRecord(batch);
      if (!record || !retained.has(record.state)) continue;
      const id = record.receipt_id;
      if (next.has(id)) throw Error("ambiguous retained receipt");
      if (digest(managedStagedRequest(batch)) !== record.request_digest) {
        throw Error("inconsistent retained receipt");
      }
      next.set(id, record);
      selected.set(id, batch);
    }
    for (const [id, watch] of watches) {
      const before = records.get(id);
      const after = next.get(id);
      if (before && after && before.batch_id === after.batch_id &&
          before.request_digest === after.request_digest) continue;
      watch.stop();
      watches.delete(id);
    }
    for (const [id, record] of next) {
      if (watches.has(id)) continue;
      const batch = structuredClone(selected.get(id)!);
      watches.set(id, monitorManagedReceipt(id, async () => {
        const input = await options.buildProbe(batch, record);
        if (!input) throw new Error("managed batch probe unavailable");
        return input;
      }, options.nowSeconds));
    }
    records = next;
  }

  reconcile(await store.listBatches());
  return {
    get records() { return structuredClone([...records.values()]); },
    reconcile,
    snapshot: (receiptId) => stopped ? undefined : watches.get(receiptId)?.snapshot(),
    valid(receiptId: string): boolean {
      if (stopped) return false;
      return watches.get(receiptId)?.valid() ?? false;
    },
    stop(): void {
      stopped = true;
      for (const watch of watches.values()) watch.stop();
      watches.clear();
    }
  };
}

export const restoreManagedBatchWatches = restoreManagedBatchMonitors;
