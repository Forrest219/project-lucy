import {
  type ActualReadSnapshot,
  type ManagedBatchSession,
  type ManagedBatchState,
  type ManagedCoverage,
  type ManagedErrorCode,
  type ManagedFailure,
  type ManagedWireState,
  type TrustedServiceRegistry
} from "./contracts.js";
import { type ManagedBatchReceiptGuard } from "./proof.js";

export interface SpiCallOptions {
  timeoutMs: number;
  deadlineMs: number;
  signal: AbortSignal;
}

export type SpiErrorCode =
  | "timeout"
  | "rate_limited"
  | "server_error"
  | "unknown"
  | "invalid"
  | "not_found"
  | "conflict"
  | "stale"
  | "unavailable"
  | "unauthorized";

export type SpiResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: SpiErrorCode; httpStatus?: number; retryable?: boolean };

export interface TrustedBatchSpi {
  getReceipt(receiptId: string, options: SpiCallOptions): Promise<SpiResult<unknown>>;
  getPreview?(
    receiptId: string,
    logicalId: string,
    limit: number,
    options: SpiCallOptions
  ): Promise<SpiResult<unknown>>;
  getStatus?(receiptId: string, options: SpiCallOptions): Promise<SpiResult<unknown>>;
}

export interface ManagedBatchStagedView {
  logical_id: string;
  name: string;
  requires_row_policy: boolean;
  preserved_keys: string[];
}

export interface ManagedBatchStagedRecord {
  batch_id: string;
  org_id: string;
  environment: "prod";
  product_id: string;
  revision_id: string;
  idempotency_key: string;
  publish_id: string;
  receipt_id: string;
  run_id: string;
  snapshot_id: string;
  activation: number;
  request_digest: string;
  policy_digest: string;
  output_digest: string;
  publisher_id: string;
  state: ManagedBatchState;
  generation: number;
  state_seq: number;
  active_receipt_id: string | null;
  coverage: ManagedCoverage;
  warnings: string[];
  row_policy_verified: boolean;
  initiator_id: string;
  service_owners: string[];
  views: ManagedBatchStagedView[];
  created_at: string;
  updated_at: string;
}

export interface ManagedStagedCommit {
  org_id: string;
  environment: "prod";
  product_id: string;
  revision_id: string;
  idempotency_key: string;
  publish_id: string;
  receipt_id: string;
  run_id: string;
  snapshot_id: string;
  activation: number;
  request_digest: string;
  policy_digest: string;
  output_digest: string;
  publisher_id: string;
  coverage: ManagedCoverage;
  warnings: string[];
  row_policy_verified: boolean;
  initiator_id: string;
  service_owners: string[];
  views: ManagedBatchStagedView[];
}

export interface ManagedProductCounters {
  generation: number;
  state_seq: number;
  active_receipt_id: string | null;
  updated_at: string;
}

export interface ManagedKeyQuery {
  org_id: string;
  environment: "prod";
  product_id: string;
  idempotency_key: string;
}

export interface ManagedReceiptQuery {
  org_id: string;
  environment: "prod";
  product_id: string;
  revision_id: string;
  run_id: string;
  receipt_id: string;
}

export interface ManagedProductQuery {
  org_id: string;
  environment: "prod";
  product_id: string;
}

/**
 * Adapter over the existing staging persistence, idempotency locks and product
 * counters. Tests inject a synthetic implementation; production wires the real base.
 */
export interface ManagedBatchBase {
  readonly available: boolean;
  withIdempotencyLock<T>(scope: string, fn: () => Promise<T>): Promise<T>;
  findByIdempotencyKey(query: ManagedKeyQuery): Promise<ManagedBatchStagedRecord | null>;
  findByReceipt(query: ManagedReceiptQuery): Promise<ManagedBatchStagedRecord | null>;
  hasPendingIntent(query: ManagedKeyQuery, existing?: boolean): Promise<boolean>;
  commitStaged(input: ManagedStagedCommit): Promise<ManagedBatchStagedRecord>;
  getConsumptionState(query: ManagedProductQuery): Promise<ManagedProductCounters | null>;
}

export interface ManagedStageReceipt {
  batch_id: string;
  publish_id: string;
  idempotency_key: string;
  status: "staged";
  deduplicated: boolean;
  receipt_id: string;
  request_digest: string;
}

export type StageManagedSubmissionOutcome =
  | { ok: true; receipt: ManagedStageReceipt; warnings: string[] }
  | ManagedFailure;

export interface VerifyManagedSubmissionInput {
  raw: unknown;
  header: string;
  principal_id: string;
  session: ManagedBatchSession;
  registry: TrustedServiceRegistry;
  spi: TrustedBatchSpi;
  actualRead: ActualReadSnapshot;
  purpose?: "submit" | "renew";
  guard?: ManagedBatchReceiptGuard;
}

export interface StageManagedSubmissionInput extends VerifyManagedSubmissionInput {
  base: ManagedBatchBase;
}

export interface GovStagingStatusArgs {
  idempotency_key: string;
  receipt_id: string;
}

export interface GovStagingStatusPayload {
  batch_id: string;
  receipt_id: string;
  request_digest: string;
  state: ManagedBatchState;
  generation: number;
  state_seq: number;
  active_receipt_id: string | null;
  at: string;
}

export interface GovStagingStatusNotReceived {
  state: "not_received";
  receipt_id: string;
  request_digest: string;
  generation: number;
  state_seq: number;
  at: string;
}

export interface ServiceToolReply {
  isError: boolean;
  content: [{ type: "text"; text: string }];
}

export type GovStagingStatusOutcome =
  | {
      ok: true;
      payload: GovStagingStatusPayload | GovStagingStatusNotReceived;
      toolReply: ServiceToolReply;
    }
  | {
      ok: false;
      code: ManagedErrorCode;
      reason: string;
      toolReply: ServiceToolReply;
    };

export interface ManagedStatusObservation {
  state: ManagedWireState;
  receipt_id: string;
  request_digest: string;
  generation: number;
  state_seq: number;
  at: string;
  batch_id?: string;
  active_receipt_id?: string | null;
}

export interface ExecuteGovStagingStatusInput {
  rawArgs: unknown;
  principal_id: string;
  session: ManagedBatchSession;
  registry: TrustedServiceRegistry;
  base: ManagedBatchBase;
  spi: TrustedBatchSpi;
  guard?: ManagedBatchReceiptGuard;
  previous?: ManagedStatusObservation;
}
