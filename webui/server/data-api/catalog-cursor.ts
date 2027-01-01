/**
 * REQ-0198 v1.7 §2.4 (B2) — Authenticated encrypted REST catalog cursor & TTL calculation.
 *
 * Security & correctness invariants:
 * - AES-256-GCM authenticated encryption with process-local random 32-byte key.
 * - Restart or disable/re-enable rotates the key -> old cursors fail with 400 INVALID_CURSOR.
 * - Binds: purpose="data_api_catalog", instanceEpoch, agentId, tokenHash, criteriaDigest,
 *   permissionSnapshotHash, policyVersion, semanticVersion, sourceMapVersion, innerCursorId,
 *   innerExpiresAtMs, outerExpiresAtMs (fixed 15 min from first page, never slides).
 * - `catalogCursorTtlMs` = floor(min(innerExpiresAtMs, outerExpiresAtMs) - nowMs).
 *   If <= 0 or unprovable, returns null so caller aborts with 503 DATA_API_UNAVAILABLE.
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { stableJson } from "../config-digest.js";

export const CATALOG_CURSOR_OUTER_TTL_MS = 15 * 60 * 1000; // 15 minutes max from first page
const CURSOR_PURPOSE = "data_api_catalog_v1";

export interface CatalogCursorPayload {
  readonly purpose: typeof CURSOR_PURPOSE;
  readonly instanceEpoch: string;
  readonly agentId: string;
  readonly tokenHash: string;
  readonly criteriaDigest: string;
  readonly permissionSnapshotHash: string;
  readonly policyVersion: string;
  readonly semanticVersion: string;
  readonly sourceMapVersion: string;
  readonly innerCursorId: string;
  readonly innerExpiresAtMs: number;
  readonly outerExpiresAtMs: number;
}

export type CursorValidationFailure =
  | { readonly ok: false; readonly httpStatus: 400; readonly code: "INVALID_CURSOR"; readonly reason: string }
  | { readonly ok: false; readonly httpStatus: 409; readonly code: "CURSOR_STALE"; readonly reason: string }
  | { readonly ok: false; readonly httpStatus: 410; readonly code: "CURSOR_EXPIRED"; readonly reason: string };

export type CursorValidationResult =
  | { readonly ok: true; readonly payload: CatalogCursorPayload }
  | CursorValidationFailure;

export function computeCatalogCriteriaDigest(criteria: {
  readonly scope: string;
  readonly connectionId?: string;
  readonly query?: string;
  readonly limit?: number;
}): string {
  return createHash("sha256")
    .update(
      stableJson({
        scope: criteria.scope,
        connectionId: criteria.connectionId ?? null,
        query: criteria.query ?? null,
        limit: criteria.limit ?? null
      }),
      "utf8"
    )
    .digest("hex");
}

export class RestCatalogCursorCodec {
  private key: Buffer;
  private instanceEpoch: string;

  constructor(key?: Buffer, instanceEpoch?: string) {
    this.key = key ?? randomBytes(32);
    this.instanceEpoch = instanceEpoch ?? randomBytes(12).toString("hex");
  }

  /** Rotate key on disable/re-enable so any prior cursor is immediately invalidated (400 INVALID_CURSOR). */
  rotateKey(): void {
    this.key = randomBytes(32);
    this.instanceEpoch = randomBytes(12).toString("hex");
  }

  seal(
    input: Omit<CatalogCursorPayload, "purpose" | "instanceEpoch">,
    nowMs: number = Date.now()
  ): { readonly cursor: string; readonly catalogCursorTtlMs: number } | null {
    if (!Number.isFinite(input.innerExpiresAtMs) || !Number.isFinite(input.outerExpiresAtMs)) {
      return null;
    }
    const effectiveDeadline = Math.min(input.innerExpiresAtMs, input.outerExpiresAtMs);
    const ttlMs = Math.floor(effectiveDeadline - nowMs);
    if (ttlMs <= 0) {
      return null;
    }
    const payload: CatalogCursorPayload = {
      purpose: CURSOR_PURPOSE,
      instanceEpoch: this.instanceEpoch,
      ...input
    };
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    const token = Buffer.concat([iv, tag, ciphertext]).toString("base64url");
    return { cursor: token, catalogCursorTtlMs: ttlMs };
  }

  openAndValidate(
    cursorToken: string,
    expected: {
      readonly agentId: string;
      readonly tokenHash: string;
      readonly criteriaDigest: string;
      readonly permissionSnapshotHash: string;
      readonly policyVersion: string;
      readonly semanticVersion: string;
      readonly sourceMapVersion: string;
      readonly nowMs?: number;
    }
  ): CursorValidationResult {
    const nowMs = expected.nowMs ?? Date.now();
    if (!cursorToken || typeof cursorToken !== "string" || cursorToken.length > 4096) {
      return { ok: false, httpStatus: 400, code: "INVALID_CURSOR", reason: "malformed_cursor" };
    }
    let payload: CatalogCursorPayload;
    try {
      const buf = Buffer.from(cursorToken, "base64url");
      if (buf.length < 29) {
        return { ok: false, httpStatus: 400, code: "INVALID_CURSOR", reason: "cursor_too_short" };
      }
      const iv = buf.subarray(0, 12);
      const tag = buf.subarray(12, 28);
      const ciphertext = buf.subarray(28);
      const decipher = createDecipheriv("aes-256-gcm", this.key, iv);
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
      payload = JSON.parse(plain) as CatalogCursorPayload;
    } catch {
      return { ok: false, httpStatus: 400, code: "INVALID_CURSOR", reason: "cursor_auth_failed" };
    }

    if (payload.purpose !== CURSOR_PURPOSE || payload.instanceEpoch !== this.instanceEpoch) {
      return { ok: false, httpStatus: 400, code: "INVALID_CURSOR", reason: "cursor_purpose_or_epoch_mismatch" };
    }
    if (payload.agentId !== expected.agentId || payload.tokenHash !== expected.tokenHash) {
      return { ok: false, httpStatus: 400, code: "INVALID_CURSOR", reason: "cursor_identity_mismatch" };
    }
    if (payload.criteriaDigest !== expected.criteriaDigest) {
      return { ok: false, httpStatus: 400, code: "INVALID_CURSOR", reason: "cursor_criteria_mismatch" };
    }

    // Expiry check (410) after auth/identity/criteria binding check
    const effectiveDeadline = Math.min(payload.innerExpiresAtMs, payload.outerExpiresAtMs);
    if (!Number.isFinite(effectiveDeadline) || nowMs >= effectiveDeadline) {
      return { ok: false, httpStatus: 410, code: "CURSOR_EXPIRED", reason: "cursor_deadline_exceeded" };
    }

    // Stale snapshot / widened permission / policy or semantic generation drift -> 409 CURSOR_STALE
    if (
      payload.permissionSnapshotHash !== expected.permissionSnapshotHash ||
      payload.policyVersion !== expected.policyVersion ||
      payload.semanticVersion !== expected.semanticVersion ||
      payload.sourceMapVersion !== expected.sourceMapVersion
    ) {
      return { ok: false, httpStatus: 409, code: "CURSOR_STALE", reason: "cursor_authority_or_semantic_changed" };
    }

    return { ok: true, payload };
  }
}
