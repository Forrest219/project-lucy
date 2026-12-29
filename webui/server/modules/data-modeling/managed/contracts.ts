import {
  isDataModelingEnabled,
  type DataModelingCapabilitiesPayload,
  type DataModelingConfigOptions
} from "../config";
import { type ManagedBatchReceiptGuard } from "./proof.js";

export const GOV_STAGING_SUBMIT_TOOL = "gov_staging_submit";

export const GOV_STAGING_STATUS_TOOL = "gov_staging_status";

export const DATA_MODELING_PUBLISHER_GRANT = "data_modeling_publisher";

export const MANAGED_BATCH_PREVIEW_MAX_LIMIT = 50;

export const MANAGED_BATCH_SPI_REQUEST_TIMEOUT_MS = 3_000;

export const MANAGED_BATCH_SPI_TOTAL_BUDGET_MS = 7_000;

export const MANAGED_BATCH_PROOF_MAX_SECONDS = 60;

export const MANAGED_BATCH_PROOF_EARLY_EXPIRY_SECONDS = 5;

export const MANAGED_BATCH_CLOCK_SKEW_SECONDS = 5;

export const MANAGED_BATCH_MONOTONIC_REQUEST_LIMIT_SECONDS = 55;

export type ManagedBatchState =
  | "staged"
  | "applying"
  | "active"
  | "superseded"
  | "rejected"
  | "failed"
  | "withdrawn"
  | "blocked";

export type ManagedWireState = ManagedBatchState | "not_received";

export type ManagedErrorCode = "denied" | "invalid" | "conflict" | "stale" | "unavailable";

export interface ManagedFailure {
  ok: false;
  code: ManagedErrorCode;
  reason: string;
}

export interface ManagedBatchModuleSettings {
  enabled?: boolean;
  managed_batch_v1?: { enabled?: boolean };
}

export interface ManagedBatchRuntimeOptions {
  config?: {
    modules?: { data_modeling?: ManagedBatchModuleSettings };
  };
  env?: NodeJS.ProcessEnv;
}

/** Managed intake is opt-in and stays closed unless both module and managed flag are explicit. */
export function isManagedBatchConsumptionEnabled(options: ManagedBatchRuntimeOptions = {}): boolean {
  if (!isDataModelingEnabled(options as DataModelingConfigOptions)) return false;
  return options.config?.modules?.data_modeling?.managed_batch_v1?.enabled === true;
}

export interface ManagedCoverage {
  start: string;
  end: string;
  complete: boolean;
  partitions: string[];
}

export interface ManagedServicePrincipal {
  kind: "service" | "human";
  subject_id: string;
  org_id: string;
  environment: "prod";
  publisher_id: string;
  registered: boolean;
  grants: string[];
}

export interface TrustedSourcePolicy {
  source_id: string;
  policy_id: string;
  keys: string[];
}

export interface TrustedColumn {
  name: string;
  type: string;
  nullable: boolean;
}

export interface TrustedViewContract {
  logical_id: string;
  name: string;
  grain: string[];
  columns: TrustedColumn[];
  preview_columns?: string[];
  sensitive_columns?: string[];
}

export interface TrustedProductContract {
  product_id: string;
  revision_id: string;
  engine: "mysql";
  schema: string;
  views: TrustedViewContract[];
  approved_warning_codes?: string[];
}

export interface ManagedSourceTarget {
  source_id: string;
  connection_id: string;
  schema: string;
  table: string;
}

export interface ManagedProductRegistration {
  org_id: string;
  environment: "prod";
  publisher_id: string;
  product_id: string;
  revision_id: string;
  connection_id: string;
  database: string;
  handoff_id: string | null;
  independent_source: boolean;
  sources: TrustedSourcePolicy[];
  source_targets: ManagedSourceTarget[];
  contract: TrustedProductContract;
  service_owners: string[];
}

export interface TrustedServiceRegistry {
  principals: ManagedServicePrincipal[];
  registrations: ManagedProductRegistration[];
}

export interface ManagedBatchSession {
  managedBatchEnabled: boolean;
  statusReadEnabled: boolean;
  /** Service-scoped, shared across intake, status, preview and revocation events. */
  receiptGuard: ManagedBatchReceiptGuard;
  baseAvailable: boolean;
  authorized: boolean;
  transport: string;
  clientCapabilities: { experimental?: { managed_batch_v1?: boolean } };
  serverCapabilities: { experimental?: { managed_batch_v1?: boolean } };
  tools: string[];
  spiCapabilities: Partial<DataModelingCapabilitiesPayload>;
  serverNowSeconds: number;
  monotonicNowSeconds?: number;
  monotonicRequestStartedSeconds?: number;
}

export interface ManagedBatchProof {
  org_id: string;
  environment: "prod";
  publisher_id: string;
  initiator_id: string;
  product_id: string;
  revision_id: string;
  connection_id: string;
  receipt_id: string;
  run_id: string;
  snapshot_id: string;
  activation: number;
  output_digest: string;
  policy_digest: string;
  request_digest: string;
  issued_at: string;
  expires_at: string;
  revoked: boolean;
  publishable: boolean;
  servable: boolean;
  current_activation: number;
}

export interface ManagedSubmissionView {
  name: string;
  logical_id: string;
  grain: string[];
  overlay_file: string;
  upstream_lineage: string[];
  row_policy_inheritance: {
    requires_row_policy: boolean;
    preserved_keys: string[];
    inherited_from_tables: string[];
  };
}

export interface ManagedSubmissionInput {
  bundle: {
    schema_version: string;
    publish_id: string;
    idempotency_key: string;
    exported_at: string;
    product: {
      id: string;
      name: string;
      owner?: string;
      handoff_id: string | null;
      revision_id?: string;
      git_sha?: string;
    };
    target_storage: {
      engine: string;
      connection_id: string;
      schema: string;
      views: ManagedSubmissionView[];
    };
    wiki_files: { path: string; title: string }[];
    evidence_summary: {
      check_result: string;
      checked_at: string;
      row_policy_preservation: string;
      zero_leak: string;
      batch: {
        version: number;
        receipt_id: string;
        run_id: string;
        snapshot_id: string;
        activation: number;
        output_digest: string;
        coverage: ManagedCoverage;
        quality: "PASS" | "WARN";
        warnings: string[];
      };
    };
  };
  overlays: Record<string, string>;
  wiki_contents: Record<string, string>;
  idempotency_key: string;
}

export interface ActualViewRead {
  name: string;
  columns: TrustedColumn[];
}

export interface ActualSourceRead {
  source_id: string;
  connection_id: string;
  schema: string;
  table: string;
  columns: Array<{ name: string; type?: string; nullable?: boolean }>;
}

export interface ActualReadSnapshot {
  target: {
    engine: string;
    connection_id: string;
    schema: string;
    views: ActualViewRead[];
  };
  sources: ActualSourceRead[];
}

export interface VerifiedManagedSubmission {
  principal: ManagedServicePrincipal;
  registration: ManagedProductRegistration;
  input: ManagedSubmissionInput;
  proof: ManagedBatchProof;
  request_digest: string;
  policy_digest: string;
  output_digest: string;
  warnings: string[];
}

export type VerifyManagedSubmissionOutcome =
  | { ok: true; data: VerifiedManagedSubmission }
  | ManagedFailure;
