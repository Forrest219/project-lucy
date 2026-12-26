/**
 * REQ-0289 v0.6 R2 — 主进程校验 Worker 返回结果（schema/范围/数量/字节/摘要）。
 *
 * 未通过校验不得交付任何字节；协议/结构异常映射 500，工作量越限映射 503 资源超限。
 */

import type { ReconciliationWorkerJob } from "./reconciliation-execution-core.js";
import { reconciliationScopeBinding } from "./reconciliation-execution-core.js";
import {
  RECONCILIATION_RESULT_MAX_BYTES
} from "./reconciliation-isolation.js";

export type ReconciliationOutcomeValidation =
  | { ok: true }
  | { ok: false; reason: string; resourceLimit?: boolean };

const CLOSURE_FILE_NAMES = [
  "closure-summary.csv",
  "closure-business-party.csv",
  "closure-assistant.csv",
  "closure-table.csv",
  "closure-asset.csv"
] as const;

const LEGACY_EXPORT_FILE_NAMES = [
  "inquiry-summary.csv",
  "complete-table-list.csv",
  "calls-attempts.csv",
  "token-reconciliation.csv",
  "difference-sets.csv"
] as const;

const HEX64 = /^[0-9a-f]{64}$/;
const MAX_CALLS_PER_PAGE = 125_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function checkAsOfProof(proof: unknown, expectedSeq: number): string | null {
  if (!isRecord(proof)) return "asOfProof_missing";
  if (typeof proof.ok !== "boolean") return "asOfProof_ok";
  if (typeof proof.proofVersion !== "string") return "asOfProof_version";
  if (proof.seqUpperBound !== expectedSeq) return "asOfProof_seq_bound";
  if (!Array.isArray(proof.dimensions) || proof.dimensions.length !== 4) return "asOfProof_dimensions";
  if (!isRecord(proof.missingSets)) return "asOfProof_missing_sets";
  if (!isCount(proof.missingTotal)) return "asOfProof_missing_total";
  if (!isRecord(proof.actualBound)) return "asOfProof_actual_bound";
  return null;
}

function checkSlice(
  slice: unknown,
  limit: number,
  digestMatches: boolean,
  cursorInvalid = false
): string | null {
  if (!isRecord(slice)) return "slice_missing";
  if (!Array.isArray(slice.items)) return "slice_items";
  if (!isCount(slice.returned) || !isCount(slice.totalMatched)) return "slice_counts";
  if (slice.returned !== slice.items.length) return "slice_returned_mismatch";
  if (cursorInvalid) {
    if (slice.returned !== 0 || slice.items.length !== 0) return "cursor_invalid_nonempty";
    return null;
  }
  if (slice.totalMatched > MAX_CALLS_PER_PAGE) return "work_bound_exceeded";
  if (slice.returned > slice.totalMatched) return "slice_returned_gt_total";
  if (slice.returned > limit) return "slice_page_overflow";
  if (typeof slice.complete !== "boolean") return "slice_complete";
  if (slice.nextPosition !== null && typeof slice.nextPosition !== "string") return "slice_next_position";
  if (digestMatches && slice.complete !== (slice.nextPosition === null)) {
    return "slice_complete_position_mismatch";
  }
  if (digestMatches === false && slice.complete !== false) return "slice_damaged_complete";
  return null;
}

function checkFiles(files: unknown, expectedNames: readonly string[]): string | null {
  if (!Array.isArray(files)) return "files_missing";
  if (files.length !== expectedNames.length) return "files_count";
  const seen = new Set<string>();
  let totalBytes = 0;
  for (const file of files) {
    if (!isRecord(file)) return "file_entry";
    const name = file.name;
    if (typeof name !== "string" || !expectedNames.includes(name) || seen.has(name)) {
      return "file_name";
    }
    seen.add(name);
    if (!isCount(file.rowCount)) return "file_row_count";
    if (typeof file.sha256 !== "string" || !HEX64.test(file.sha256)) return "file_sha256";
    if (typeof file.csv !== "string") return "file_csv";
    totalBytes += Buffer.byteLength(file.csv, "utf8");
    if (totalBytes > RECONCILIATION_RESULT_MAX_BYTES) return "result_bytes_exceeded";
  }
  return null;
}

export function validateReconciliationWorkerOutcome(
  job: ReconciliationWorkerJob,
  outcome: unknown
): ReconciliationOutcomeValidation {
  if (!isRecord(outcome)) return { ok: false, reason: "outcome_not_object" };
  if (outcome.kind !== job.kind) return { ok: false, reason: "kind_mismatch" };

  const expectedBinding = reconciliationScopeBinding(job.context);
  if (!isRecord(outcome.scopeBinding)) return { ok: false, reason: "scope_binding_missing" };
  for (const [key, value] of Object.entries(expectedBinding)) {
    if (outcome.scopeBinding[key] !== value) return { ok: false, reason: `scope_binding_${key}` };
  }

  const proofError = checkAsOfProof(outcome.asOfProof, job.context.watermarkSeq);
  if (proofError) {
    return {
      ok: false,
      reason: proofError,
      resourceLimit: proofError === "work_bound_exceeded"
    };
  }

  if (job.kind === "usage") {
    if (typeof outcome.scopeDigest !== "string" || !HEX64.test(outcome.scopeDigest)) {
      return { ok: false, reason: "digest_invalid" };
    }
    if (typeof outcome.digestMatches !== "boolean") return { ok: false, reason: "digest_matches" };
    if (typeof outcome.cursorInvalid !== "boolean") return { ok: false, reason: "cursor_invalid_flag" };
    const sliceError = checkSlice(outcome.slice, job.limit, outcome.digestMatches, outcome.cursorInvalid);
    if (sliceError) return { ok: false, reason: sliceError, resourceLimit: sliceError === "work_bound_exceeded" };
    if (!isRecord(outcome.tokenReconciliation)) return { ok: false, reason: "token_reconciliation" };
    if (!isRecord(outcome.tables) || !Array.isArray(outcome.tables.complete) || !Array.isArray(outcome.tables.incomplete)) {
      return { ok: false, reason: "tables_shape" };
    }
    return { ok: true };
  }

  if (job.kind === "closure_v1") {
    if (typeof outcome.scopeDigest !== "string" || !HEX64.test(outcome.scopeDigest)) {
      return { ok: false, reason: "digest_invalid" };
    }
    if (typeof outcome.digestMatches !== "boolean") return { ok: false, reason: "digest_matches" };
    if (typeof outcome.cursorInvalid !== "boolean") return { ok: false, reason: "cursor_invalid_flag" };
    const sliceError = checkSlice(outcome.slice, job.limit, outcome.digestMatches, outcome.cursorInvalid);
    if (sliceError) return { ok: false, reason: sliceError, resourceLimit: sliceError === "work_bound_exceeded" };
    if (!Array.isArray(outcome.summary)) return { ok: false, reason: "summary_shape" };
    if (!Array.isArray(outcome.detail)) return { ok: false, reason: "detail_shape" };
    const filesError = checkFiles(outcome.files, CLOSURE_FILE_NAMES);
    if (filesError) {
      return { ok: false, reason: filesError, resourceLimit: filesError === "result_bytes_exceeded" };
    }
    return { ok: true };
  }

  if (job.kind === "export") {
    if (!isRecord(outcome.tokenReconciliation)) return { ok: false, reason: "token_reconciliation" };
    if (!isRecord(outcome.bundleFiles)) return { ok: false, reason: "bundle_missing" };
    const filesError = checkFiles(outcome.bundleFiles.files, LEGACY_EXPORT_FILE_NAMES);
    if (filesError) {
      return { ok: false, reason: filesError, resourceLimit: filesError === "result_bytes_exceeded" };
    }
    if (!isRecord(outcome.bundleFiles.manifest)) return { ok: false, reason: "manifest_missing" };
    return { ok: true };
  }

  // inquiries
  if (!isRecord(outcome.inquiry)) return { ok: false, reason: "inquiry_missing" };
  return { ok: true };
}
