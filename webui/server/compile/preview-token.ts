/**
 * REQ-0377 — server-side compile preview token store (TTL ≤ 300s).
 *
 * Kept in a dependency-light module so the shared preview-token assertion in
 * `access-roles-agent-concurrent-edit.ts` can consult it without importing the
 * full compile admin graph.
 */
import { createHash, randomUUID } from "node:crypto";

export const COMPILE_PREVIEW_TTL_MS = 300_000;
export const COMPILE_PREVIEW_TOKEN_PREFIX = "compile-v1-preview:";

export type CompilePreviewTokenAction = "grant" | "refresh" | "revoke";

export interface CompilePreviewTokenRecord {
  token: string;
  actorKey: string;
  action: CompilePreviewTokenAction;
  roleId: string;
  expectedBaseObjectVersion: string;
  candidateHash: string;
  sources: Array<{ connectionId: string; sourceName: string; definitionDigest: string | null }>;
  inputsDigest: string;
  createdAtMs: number;
  expiresAtMs: number;
  consumedAtMs?: number;
}

const records = new Map<string, CompilePreviewTokenRecord>();
let clockOverride: (() => number) | undefined;
let ttlOverride: number | undefined;

function previewNow(): number {
  return (clockOverride ?? Date.now)();
}

function previewTtlMs(): number {
  if (typeof ttlOverride === "number" && Number.isFinite(ttlOverride) && ttlOverride > 0) {
    return Math.min(COMPILE_PREVIEW_TTL_MS, ttlOverride);
  }
  return COMPILE_PREVIEW_TTL_MS;
}

function purgeExpired(nowMs: number): void {
  for (const [token, record] of records) {
    if (nowMs > record.expiresAtMs) records.delete(token);
  }
  if (records.size > 2000) {
    const oldest = [...records.values()].sort((a, b) => a.createdAtMs - b.createdAtMs);
    for (let index = 0; index < oldest.length - 1500; index += 1) {
      records.delete(oldest[index]!.token);
    }
  }
}

export function configureCompilePreviewStoreForTests(options: {
  now?: () => number;
  ttlMs?: number;
  reset?: boolean;
}): void {
  if (options.reset) records.clear();
  clockOverride = options.now;
  ttlOverride = options.ttlMs;
}

export function resetCompilePreviewStoreForTests(): void {
  records.clear();
  receipts.clear();
  clockOverride = undefined;
  ttlOverride = undefined;
}

export function previewStoreNow(): number {
  return previewNow();
}

export function issueCompilePreviewToken(input: {
  actorKey: string;
  action: CompilePreviewTokenAction;
  roleId: string;
  expectedBaseObjectVersion: string;
  candidateHash: string;
  sources: Array<{ connectionId: string; sourceName: string; definitionDigest: string | null }>;
  inputsDigest: string;
  maxExpiresAtMs?: number;
}): { token: string; expiresAt: string; expiresAtMs: number } {
  const nowMs = previewNow();
  purgeExpired(nowMs);
  let expiresAtMs = nowMs + previewTtlMs();
  if (typeof input.maxExpiresAtMs === "number" && Number.isFinite(input.maxExpiresAtMs)) {
    expiresAtMs = Math.min(expiresAtMs, input.maxExpiresAtMs);
  }
  const token = `${COMPILE_PREVIEW_TOKEN_PREFIX}${randomUUID()}`;
  records.set(token, {
    token,
    actorKey: input.actorKey,
    action: input.action,
    roleId: input.roleId,
    expectedBaseObjectVersion: input.expectedBaseObjectVersion,
    candidateHash: input.candidateHash,
    sources: input.sources.map((source) => ({ ...source })),
    inputsDigest: input.inputsDigest,
    createdAtMs: nowMs,
    expiresAtMs
  });
  return { token, expiresAt: new Date(expiresAtMs).toISOString(), expiresAtMs };
}

export function getCompilePreviewTokenRecord(token: string): CompilePreviewTokenRecord | undefined {
  return records.get(token);
}

export function isLiveCompilePreviewToken(token: string): boolean {
  const record = records.get(token);
  if (!record) return false;
  return previewNow() <= record.expiresAtMs;
}

export function markCompilePreviewTokenConsumed(token: string): void {
  const record = records.get(token);
  if (record) record.consumedAtMs = previewNow();
}

export function deleteCompilePreviewToken(token: string): void {
  records.delete(token);
}

/** Live (unexpired, unconsumed) compile preview tokens — pending operations for rollback preflight. */
export function listLiveCompilePreviewTokens(): CompilePreviewTokenRecord[] {
  const now = previewNow();
  return [...records.values()].filter((record) => now <= record.expiresAtMs && record.consumedAtMs === undefined);
}

// ─── Compile operation replay receipts ────────────────────────────────────────

export interface CompileOperationReceipt {
  actorKey: string;
  operationId: string;
  contentHash: string;
  response: unknown;
  recordedAtMs: number;
}

const receipts = new Map<string, CompileOperationReceipt>();

function stableJsonForHash(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJsonForHash).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJsonForHash(record[key])}`).join(",")}}`;
}

export function compileOperationContentHash(value: unknown): string {
  return createHash("sha256").update(stableJsonForHash(value), "utf8").digest("hex");
}

function receiptKey(actorKey: string, operationId: string): string {
  return `${actorKey}\u0000${operationId}`;
}

export function lookupCompileOperationReplay(input: {
  actorKey: string;
  operationId: string;
  contentHash: string;
}): { kind: "none" } | { kind: "replay"; response: unknown } | { kind: "conflict" } {
  const record = receipts.get(receiptKey(input.actorKey, input.operationId));
  if (!record) return { kind: "none" };
  if (record.contentHash !== input.contentHash) return { kind: "conflict" };
  return { kind: "replay", response: record.response };
}

export function recordCompileOperationReceipt(input: {
  actorKey: string;
  operationId: string;
  contentHash: string;
  response: unknown;
}): void {
  receipts.set(receiptKey(input.actorKey, input.operationId), {
    ...input,
    recordedAtMs: previewNow()
  });
  if (receipts.size > 1000) {
    const oldest = [...receipts.values()].sort((a, b) => a.recordedAtMs - b.recordedAtMs);
    for (let index = 0; index < oldest.length - 750; index += 1) {
      const item = oldest[index]!;
      receipts.delete(receiptKey(item.actorKey, item.operationId));
    }
  }
}

export function resetCompileOperationReceiptsForTests(): void {
  receipts.clear();
}
