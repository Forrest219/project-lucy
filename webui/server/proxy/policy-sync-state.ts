/**
 * REQ-0302 — pure in-memory policy sync lag tracker for the connection-create
 * write path and the coalesced policy compile. Never touches disk.
 */

export const POLICY_SYNC_SCOPE = "connection_create_and_coalesced_compile" as const;

export interface PolicySyncHealthSnapshot {
  scope: typeof POLICY_SYNC_SCOPE;
  lagging: boolean;
  diskWriteSeq: number;
  compiledWriteSeq: number;
  lastDiskWriteAt: string | null;
  lastWriteReason: string | null;
  lastCompiledPolicyVersion: string | null;
  lastCompileFailed: boolean;
  lastCompileError: string | null;
  lastErrorAt: string | null;
}

let diskWriteSeq = 0;
let compiledWriteSeq = 0;
let lastDiskWriteAt: string | null = null;
let lastWriteReason: string | null = null;
let lastCompiledPolicyVersion: string | null = null;
let lastCompileFailed = false;
let lastCompileError: string | null = null;
let lastErrorAt: string | null = null;

const MAX_ERROR_SUMMARY_LENGTH = 240;

export function sanitizePolicySyncErrorSummary(input: unknown): string {
  const raw =
    input instanceof Error
      ? input.message
      : typeof input === "string"
        ? input
        : input == null
          ? ""
          : String(input);
  const sanitized = raw
    .replace(/\b(?:[A-Za-z]:\\|\/)[^\s'"]+/g, "<path>")
    .replace(/\s+/g, " ")
    .trim();
  const summary = sanitized || (input instanceof Error ? input.name : "unknown_error");
  return summary.length > MAX_ERROR_SUMMARY_LENGTH
    ? `${summary.slice(0, MAX_ERROR_SUMMARY_LENGTH - 1)}…`
    : summary;
}

export function markPolicyDiskWrite(reason: string): void {
  diskWriteSeq += 1;
  lastDiskWriteAt = new Date().toISOString();
  lastWriteReason = reason;
}

export function currentPolicyDiskWriteSeq(): number {
  return diskWriteSeq;
}

export function recordPolicyCompileSuccess(policyVersion: string, capturedSeq: number): void {
  const safeCaptured = Number.isFinite(capturedSeq) ? Math.max(0, Math.floor(capturedSeq)) : 0;
  compiledWriteSeq = Math.max(compiledWriteSeq, safeCaptured);
  lastCompiledPolicyVersion = policyVersion || null;
  lastCompileFailed = false;
  lastCompileError = null;
  lastErrorAt = null;
}

export function recordPolicyCompileDegraded(
  policyVersion: string,
  errorSummary?: string | null
): void {
  lastCompiledPolicyVersion = policyVersion || null;
  lastCompileFailed = true;
  lastCompileError = sanitizePolicySyncErrorSummary(errorSummary ?? "policy_runtime_ack_false");
  lastErrorAt = new Date().toISOString();
}

export function recordPolicyCompileFailure(errorSummary: unknown): void {
  lastCompileFailed = true;
  lastCompileError = sanitizePolicySyncErrorSummary(errorSummary);
  lastErrorAt = new Date().toISOString();
}

export function readPolicySyncHealthSnapshot(): PolicySyncHealthSnapshot {
  return {
    scope: POLICY_SYNC_SCOPE,
    lagging: compiledWriteSeq < diskWriteSeq || lastCompileFailed,
    diskWriteSeq,
    compiledWriteSeq,
    lastDiskWriteAt,
    lastWriteReason,
    lastCompiledPolicyVersion,
    lastCompileFailed,
    lastCompileError,
    lastErrorAt
  };
}

/** Test-only reset. */
export function resetPolicySyncStateForTests(): void {
  diskWriteSeq = 0;
  compiledWriteSeq = 0;
  lastDiskWriteAt = null;
  lastWriteReason = null;
  lastCompiledPolicyVersion = null;
  lastCompileFailed = false;
  lastCompileError = null;
  lastErrorAt = null;
}
