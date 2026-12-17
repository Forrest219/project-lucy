/**
 * REQ-0219 v1.3 / IOR-v043 — Test-only in-process Docker receipt injection bridge.
 *
 * Contract: docs/qa/uat/suites/lucy-io-full-record/fixtures-ior.md §「Docker 同进程 obtained 正控」
 *
 * Security & Production Boundary:
 * - Completely inert unless BOTH `LUCY_AUDIT_TEST_FAULTS=1` (or `NODE_ENV=test`)
 *   AND `LUCY_IOR_V043_RECEIPTS_FILE=<path>` are set.
 * - Exposes ZERO HTTP upload or mutation routes.
 * - Never enables remote collectors, background polling, or persistent receipt storage.
 * - Fail-closed validation: every receipt must bind to `runId`, `caseId`, `armId`,
 *   valid `channel`, valid `status`, `attemptId`, and at least one of `traceId` or
 *   `auditRowId`. Referenced archive files must stay within the allowed receipts root,
 *   exist on disk, stay within byte cap, and match `receiptSha256`.
 * - Only whitelisted metadata fields are exposed to `TestControlledEvidenceReceipt`;
 *   raw logs and database result values are never forwarded to the read model.
 */

import { createHash } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { auditTestFaultsEnabled } from "./audit-test-faults.js";
import {
  __setTestEvidenceReceiptProviderForTests,
  type AssociationMethod,
  type EvidenceChannelName,
  type EvidenceTaskStatus,
  type TestControlledEvidenceReceipt
} from "./timeout-diagnostics.js";

export const IOR_V043_RECEIPTS_FILE_ENV = "LUCY_IOR_V043_RECEIPTS_FILE";
export const IOR_V043_RECEIPTS_ROOT_ENV = "LUCY_IOR_V043_RECEIPTS_ROOT";
export const MAX_RECEIPT_ARCHIVE_BYTES = 1024 * 1024; // 1 MiB bounded read

const VALID_CHANNELS = new Set<EvidenceChannelName>([
  "query_identifier",
  "operation_status",
  "audit_table",
  "audit_file",
  "operation_log",
  "profile"
]);

const VALID_STATUSES = new Set<EvidenceTaskStatus>([
  "not_started",
  "not_observed",
  "obtained",
  "unavailable"
]);

const VALID_ASSOCIATION_METHODS = new Set<AssociationMethod>([
  "query_identifier",
  "target_session_sequence",
  "sql_time_candidate",
  "none"
]);

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

export interface IorV043ReceiptManifestEntry {
  runId: string;
  caseId: string;
  armId: string;
  channel: EvidenceChannelName;
  traceId?: string | null;
  attemptId: string;
  auditRowId?: number | string | null;
  receiptRef?: string | null;
  receiptSha256?: string | null;
  status: EvidenceTaskStatus;
  association_method?: AssociationMethod;
  candidate_count?: number;
  criteria?: string[];
  coverage?: string;
  candidate_outcome_note?: string;
}

export interface IorV043ReceiptManifest {
  schemaVersion: 1;
  runId: string;
  receiptsDir?: string;
  receipts: IorV043ReceiptManifestEntry[];
}

export interface IorV043RejectedReceipt {
  index: number;
  reason: string;
  caseId?: string;
  armId?: string;
}

export interface IorV043ReceiptBridgeLoadResult {
  active: boolean;
  manifestPath: string | null;
  runId: string | null;
  acceptedCount: number;
  rejected: IorV043RejectedReceipt[];
  error: string | null;
}

interface BoundReceiptRecord {
  runId: string;
  caseId: string;
  armId: string;
  traceId: string | null;
  attemptId: string;
  auditRowId: string | null;
  receipt: TestControlledEvidenceReceipt;
}

let bridgeActive = false;
let lastLoadResult: IorV043ReceiptBridgeLoadResult = {
  active: false,
  manifestPath: null,
  runId: null,
  acceptedCount: 0,
  rejected: [],
  error: null
};

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

async function resolveContainedFile(
  baseDirReal: string,
  relRef: string
): Promise<{ ok: true; fullPath: string } | { ok: false; reason: string }> {
  if (!isNonEmptyString(relRef) || path.isAbsolute(relRef)) {
    return { ok: false, reason: "receipt_ref_not_relative" };
  }
  const normalized = path.normalize(relRef);
  if (normalized === ".." || normalized.startsWith(`..${path.sep}`) || normalized.includes(`${path.sep}..${path.sep}`)) {
    return { ok: false, reason: "receipt_ref_path_traversal" };
  }
  const candidate = path.resolve(baseDirReal, normalized);
  if (candidate !== baseDirReal && !candidate.startsWith(`${baseDirReal}${path.sep}`)) {
    return { ok: false, reason: "receipt_ref_outside_root" };
  }
  let realTarget: string;
  try {
    realTarget = await realpath(candidate);
  } catch {
    return { ok: false, reason: "receipt_archive_missing" };
  }
  if (realTarget !== baseDirReal && !realTarget.startsWith(`${baseDirReal}${path.sep}`)) {
    return { ok: false, reason: "receipt_ref_symlink_escape" };
  }
  return { ok: true, fullPath: realTarget };
}

async function validateAndBindEntry(
  raw: unknown,
  index: number,
  manifestRunId: string,
  baseDirReal: string
): Promise<{ ok: true; record: BoundReceiptRecord } | { ok: false; rejection: IorV043RejectedReceipt }> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, rejection: { index, reason: "entry_not_object" } };
  }
  const entry = raw as Record<string, unknown>;
  const caseId = isNonEmptyString(entry.caseId) ? entry.caseId.trim() : undefined;
  const armId = isNonEmptyString(entry.armId) ? entry.armId.trim() : undefined;

  if (!isNonEmptyString(entry.runId) || entry.runId.trim() !== manifestRunId) {
    return { ok: false, rejection: { index, caseId, armId, reason: "run_id_mismatch" } };
  }
  if (!caseId || !armId) {
    return { ok: false, rejection: { index, caseId, armId, reason: "missing_case_or_arm_id" } };
  }
  if (!isNonEmptyString(entry.attemptId)) {
    return { ok: false, rejection: { index, caseId, armId, reason: "missing_attempt_id" } };
  }
  const traceId = isNonEmptyString(entry.traceId) ? entry.traceId.trim() : null;
  const auditRowId =
    entry.auditRowId !== undefined && entry.auditRowId !== null && String(entry.auditRowId).trim().length > 0
      ? String(entry.auditRowId).trim()
      : null;
  if (!traceId && !auditRowId) {
    return { ok: false, rejection: { index, caseId, armId, reason: "missing_trace_and_audit_row_binding" } };
  }

  if (!isNonEmptyString(entry.channel) || !VALID_CHANNELS.has(entry.channel as EvidenceChannelName)) {
    return { ok: false, rejection: { index, caseId, armId, reason: "invalid_channel" } };
  }
  if (!isNonEmptyString(entry.status) || !VALID_STATUSES.has(entry.status as EvidenceTaskStatus)) {
    return { ok: false, rejection: { index, caseId, armId, reason: "unknown_status" } };
  }

  const status = entry.status as EvidenceTaskStatus;
  const hasRef = isNonEmptyString(entry.receiptRef);
  const hasSha = isNonEmptyString(entry.receiptSha256);

  // `obtained` MUST always point to an archived file with verified SHA-256.
  // Any other status that specifies a receiptRef/receiptSha256 is also verified fail-closed.
  if (status === "obtained" || hasRef || hasSha) {
    if (!hasRef || !hasSha) {
      return { ok: false, rejection: { index, caseId, armId, reason: "missing_receipt_ref_or_sha256" } };
    }
    const expectedSha = String(entry.receiptSha256).trim().toLowerCase();
    if (!SHA256_HEX_RE.test(expectedSha)) {
      return { ok: false, rejection: { index, caseId, armId, reason: "invalid_receipt_sha256_format" } };
    }
    const resolved = await resolveContainedFile(baseDirReal, String(entry.receiptRef));
    if (!resolved.ok) {
      return { ok: false, rejection: { index, caseId, armId, reason: resolved.reason } };
    }
    let st;
    try {
      st = await stat(resolved.fullPath);
    } catch {
      return { ok: false, rejection: { index, caseId, armId, reason: "receipt_archive_unreadable" } };
    }
    if (!st.isFile()) {
      return { ok: false, rejection: { index, caseId, armId, reason: "receipt_archive_not_file" } };
    }
    if (st.size > MAX_RECEIPT_ARCHIVE_BYTES) {
      return { ok: false, rejection: { index, caseId, armId, reason: "receipt_archive_exceeds_limit" } };
    }
    const actualSha = createHash("sha256").update(await readFile(resolved.fullPath)).digest("hex");
    if (actualSha !== expectedSha) {
      return { ok: false, rejection: { index, caseId, armId, reason: "receipt_sha256_mismatch" } };
    }
  }

  let associationMethod: AssociationMethod | undefined;
  if (entry.association_method !== undefined) {
    if (!isNonEmptyString(entry.association_method) || !VALID_ASSOCIATION_METHODS.has(entry.association_method as AssociationMethod)) {
      return { ok: false, rejection: { index, caseId, armId, reason: "invalid_association_method" } };
    }
    associationMethod = entry.association_method as AssociationMethod;
  }

  let candidateCount: number | undefined;
  if (entry.candidate_count !== undefined) {
    if (typeof entry.candidate_count !== "number" || !Number.isInteger(entry.candidate_count) || entry.candidate_count < 0) {
      return { ok: false, rejection: { index, caseId, armId, reason: "invalid_candidate_count" } };
    }
    candidateCount = entry.candidate_count;
  }

  const criteria = Array.isArray(entry.criteria)
    ? entry.criteria.filter((c): c is string => isNonEmptyString(c)).slice(0, 16)
    : undefined;
  const coverage = isNonEmptyString(entry.coverage) ? entry.coverage.trim().slice(0, 256) : undefined;
  const candidateOutcomeNote = isNonEmptyString(entry.candidate_outcome_note)
    ? entry.candidate_outcome_note.trim().slice(0, 512)
    : undefined;

  // Whitelisted read-model receipt only: never pass raw log lines or query results.
  const receipt: TestControlledEvidenceReceipt = {
    channel: entry.channel as EvidenceChannelName,
    status,
    ...(associationMethod ? { association_method: associationMethod } : {}),
    ...(candidateCount !== undefined ? { candidate_count: candidateCount } : {}),
    ...(criteria && criteria.length > 0 ? { criteria } : {}),
    ...(coverage ? { coverage } : {}),
    ...(candidateOutcomeNote ? { candidate_outcome_note: candidateOutcomeNote } : {})
  };

  return {
    ok: true,
    record: {
      runId: manifestRunId,
      caseId,
      armId,
      traceId,
      attemptId: entry.attemptId.trim(),
      auditRowId,
      receipt
    }
  };
}

/**
 * Registers the in-process receipt provider when BOTH `LUCY_AUDIT_TEST_FAULTS=1`
 * (or `NODE_ENV=test`) AND `LUCY_IOR_V043_RECEIPTS_FILE` are configured.
 * Fails closed on any malformed manifest or invalid receipt entry.
 */
export async function registerIorV043ReceiptBridge(
  env: NodeJS.ProcessEnv = process.env
): Promise<IorV043ReceiptBridgeLoadResult> {
  const filePath = env[IOR_V043_RECEIPTS_FILE_ENV]?.trim() ?? "";
  if (!auditTestFaultsEnabled(env) || !filePath) {
    bridgeActive = false;
    lastLoadResult = {
      active: false,
      manifestPath: filePath || null,
      runId: null,
      acceptedCount: 0,
      rejected: [],
      error: null
    };
    return lastLoadResult;
  }

  let parsed: unknown;
  let manifestRealPath: string;
  try {
    manifestRealPath = await realpath(filePath);
    const rawText = await readFile(manifestRealPath, "utf8");
    parsed = JSON.parse(rawText);
  } catch (err) {
    bridgeActive = false;
    __setTestEvidenceReceiptProviderForTests(null);
    lastLoadResult = {
      active: false,
      manifestPath: filePath,
      runId: null,
      acceptedCount: 0,
      rejected: [],
      error: `receipt_manifest_read_failed:${err instanceof Error ? err.message : String(err)}`
    };
    return lastLoadResult;
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    bridgeActive = false;
    __setTestEvidenceReceiptProviderForTests(null);
    lastLoadResult = {
      active: false,
      manifestPath: manifestRealPath,
      runId: null,
      acceptedCount: 0,
      rejected: [],
      error: "receipt_manifest_not_object"
    };
    return lastLoadResult;
  }

  const manifest = parsed as Record<string, unknown>;
  if (manifest.schemaVersion !== 1 || !isNonEmptyString(manifest.runId) || !Array.isArray(manifest.receipts)) {
    bridgeActive = false;
    __setTestEvidenceReceiptProviderForTests(null);
    lastLoadResult = {
      active: false,
      manifestPath: manifestRealPath,
      runId: null,
      acceptedCount: 0,
      rejected: [],
      error: "receipt_manifest_invalid_header"
    };
    return lastLoadResult;
  }

  const runId = manifest.runId.trim();
  const rootOverride = env[IOR_V043_RECEIPTS_ROOT_ENV]?.trim();
  const manifestDir = path.dirname(manifestRealPath);
  const rawBaseDir = rootOverride
    ? path.resolve(rootOverride)
    : isNonEmptyString(manifest.receiptsDir)
      ? path.resolve(manifestDir, manifest.receiptsDir)
      : manifestDir;

  let baseDirReal: string;
  try {
    baseDirReal = await realpath(rawBaseDir);
  } catch {
    bridgeActive = false;
    __setTestEvidenceReceiptProviderForTests(null);
    lastLoadResult = {
      active: false,
      manifestPath: manifestRealPath,
      runId,
      acceptedCount: 0,
      rejected: [],
      error: "receipts_root_dir_missing"
    };
    return lastLoadResult;
  }

  const accepted: BoundReceiptRecord[] = [];
  const rejected: IorV043RejectedReceipt[] = [];

  for (let i = 0; i < manifest.receipts.length; i += 1) {
    const res = await validateAndBindEntry(manifest.receipts[i], i, runId, baseDirReal);
    if (res.ok) {
      accepted.push(res.record);
    } else {
      rejected.push(res.rejection);
    }
  }

  __setTestEvidenceReceiptProviderForTests((ctx) => {
    const reqTraceId = isNonEmptyString(ctx.traceId) ? ctx.traceId.trim() : null;
    const reqAuditRowId =
      ctx.auditRowId !== undefined && ctx.auditRowId !== null && String(ctx.auditRowId).trim().length > 0
        ? String(ctx.auditRowId).trim()
        : null;
    const reqAttemptIds = new Set<string>(
      Array.isArray(ctx.diagnostics?.attempts)
        ? ctx.diagnostics.attempts.map((a) => a.attempt_id).filter(isNonEmptyString)
        : []
    );

    const matched: TestControlledEvidenceReceipt[] = [];
    for (const rec of accepted) {
      // Strict binding: never match neighboring traces or rows.
      if (rec.traceId && rec.traceId !== reqTraceId) continue;
      if (rec.auditRowId && rec.auditRowId !== reqAuditRowId) continue;
      if (!rec.traceId && !rec.auditRowId) continue;
      // When diagnostics carry attempt IDs, require the bound attemptId to be present.
      if (reqAttemptIds.size > 0 && !reqAttemptIds.has(rec.attemptId)) continue;
      matched.push(rec.receipt);
    }
    return matched.length > 0 ? matched : undefined;
  });

  bridgeActive = true;
  lastLoadResult = {
    active: true,
    manifestPath: manifestRealPath,
    runId,
    acceptedCount: accepted.length,
    rejected,
    error: null
  };
  return lastLoadResult;
}

export function isIorV043ReceiptBridgeActive(): boolean {
  return bridgeActive;
}

export function getIorV043ReceiptBridgeStatus(): IorV043ReceiptBridgeLoadResult {
  return {
    ...lastLoadResult,
    rejected: [...lastLoadResult.rejected]
  };
}

export function resetIorV043ReceiptBridgeForTests(): void {
  bridgeActive = false;
  __setTestEvidenceReceiptProviderForTests(null);
  lastLoadResult = {
    active: false,
    manifestPath: null,
    runId: null,
    acceptedCount: 0,
    rejected: [],
    error: null
  };
}
