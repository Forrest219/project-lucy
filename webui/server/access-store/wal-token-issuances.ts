/**
 * REQ-0198 v1.7 §2.5.1 (B1) — Token issuance operation reservation, digest v2,
 * read-only status verification, paginated listing, atomic first-commit gating,
 * and conditional revocation bound to the original issuance operation.
 *
 * Security invariants:
 * - Operation IDs are random non-reusable UUIDs, never derived from object version or digest.
 * - No plaintext token, raw token hash, or client config is ever returned by status/list/replay.
 * - Digest v2 binds: action, target agentId, original label, normalized deviceName,
 *   expiry input form, canonical sorted protocols, includeClientConfigs, and raw governance override input.
 * - Relative/default expiry is fixed to an absolute `credential_expires_at` at reservation time.
 * - Concurrent commits of the same operationId have at most one first-committer.
 * - Conditional revocation verifies the target token_hash still matches the operation's token_hash.
 */

import { createHash, randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { stableJson } from "../config-digest.js";
import {
  normalizeTokenProtocols,
  serializeTokenProtocols,
  parseStoredTokenProtocols,
  type TokenProtocol
} from "./token-protocols.js";

export const ISSUANCE_DIGEST_VERSION = 2;
export const ISSUANCE_RESERVATION_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const ISSUANCE_LIST_MAX_LIMIT = 20;
export const ISSUANCE_RETENTION_DAYS = 30;

export type TokenIssuanceDbStatus = "reserved" | "pending" | "active" | "revoked" | "expired";
export type TokenIssuancePublicStatus = TokenIssuanceDbStatus | "credential_expired";

export interface IssuanceDigestV2Input {
  readonly agentId: string;
  readonly label: string;
  readonly deviceName: string | null;
  readonly expiryInput: {
    readonly kind: "absolute" | "relative_days" | "default";
    readonly value: string | number | null;
  };
  readonly protocols: readonly TokenProtocol[];
  readonly includeClientConfigs: boolean;
  readonly governanceOverride?: Record<string, unknown> | null;
}

export interface TokenIssuanceRow {
  readonly operation_id: string;
  readonly actor: string;
  readonly agent_id: string;
  readonly request_digest: string;
  readonly digest_version: number;
  readonly canonical_payload: string;
  readonly expected_agent_version: number;
  readonly status: TokenIssuanceDbStatus;
  readonly token_hash: string | null;
  readonly token_label: string;
  readonly protocols: string;
  readonly policy_rev: number | null;
  readonly expires_at: string;
  readonly credential_expires_at: string | null;
  readonly created_at: string;
  readonly updated_at: string;
  readonly resolved_at: string | null;
}

export interface TokenIssuancePublicView {
  readonly operationId: string;
  readonly agentId: string;
  readonly label: string;
  readonly protocols: readonly TokenProtocol[];
  readonly status: TokenIssuancePublicStatus;
  readonly expiresAt: string;
  readonly credentialExpiresAt: string | null;
  readonly policyRev: number | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly resolvedAt: string | null;
}

export function normalizeDeviceName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Spec §2.5.1 (3): Versioned canonical request digest v2.
 * Excludes random token material, current object version, and committed hash sets.
 */
export function computeIssuanceRequestDigestV2(input: IssuanceDigestV2Input): {
  readonly digestVersion: number;
  readonly requestDigest: string;
  readonly canonicalPayload: string;
  readonly protocols: readonly TokenProtocol[];
} {
  const protocols = normalizeTokenProtocols(input.protocols, { allowUndefined: false });
  const canonicalObject = {
    action: "issue_token",
    digestVersion: ISSUANCE_DIGEST_VERSION,
    agentId: input.agentId,
    label: input.label,
    deviceName: normalizeDeviceName(input.deviceName),
    expiryInput: {
      kind: input.expiryInput.kind,
      value: input.expiryInput.value
    },
    protocols: [...protocols],
    includeClientConfigs: Boolean(input.includeClientConfigs),
    governanceOverride: input.governanceOverride ?? null
  };
  const canonicalPayload = stableJson(canonicalObject);
  const requestDigest = createHash("sha256").update(canonicalPayload, "utf8").digest("hex");
  return {
    digestVersion: ISSUANCE_DIGEST_VERSION,
    requestDigest,
    canonicalPayload,
    protocols
  };
}

export function projectIssuancePublicView(
  row: TokenIssuanceRow,
  nowMs: number = Date.now()
): TokenIssuancePublicView {
  const parsed = parseStoredTokenProtocols(row.protocols);
  const protocols = parsed.ok ? parsed.protocols : [];
  let status: TokenIssuancePublicStatus = row.status;
  if (status === "reserved" && Date.parse(row.expires_at) <= nowMs) {
    status = "expired";
  } else if (status === "active" && row.credential_expires_at && Date.parse(row.credential_expires_at) <= nowMs) {
    status = "credential_expired";
  }
  return {
    operationId: row.operation_id,
    agentId: row.agent_id,
    label: row.token_label,
    protocols,
    status,
    expiresAt: row.expires_at,
    credentialExpiresAt: row.credential_expires_at,
    policyRev: row.policy_rev,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    resolvedAt: row.resolved_at
  };
}

export interface ReserveIssuanceParams {
  readonly actor: string;
  readonly agentId: string;
  readonly expectedAgentVersion: number;
  readonly digestInput: IssuanceDigestV2Input;
  readonly credentialExpiresAt: string | null;
  readonly nowMs?: number;
  readonly ttlMs?: number;
}

export function reserveTokenIssuance(
  db: Database.Database,
  params: ReserveIssuanceParams
): TokenIssuancePublicView {
  const nowMs = params.nowMs ?? Date.now();
  const ttlMs = params.ttlMs ?? ISSUANCE_RESERVATION_TTL_MS;
  const nowIso = new Date(nowMs).toISOString();
  const expiresAtIso = new Date(nowMs + ttlMs).toISOString();
  const operationId = randomUUID();
  const { digestVersion, requestDigest, canonicalPayload, protocols } = computeIssuanceRequestDigestV2(params.digestInput);
  const protocolsJson = serializeTokenProtocols(protocols);

  db.transaction(() => {
    db.prepare(
      `INSERT INTO token_issuances (
        operation_id, actor, agent_id, request_digest, digest_version,
        canonical_payload, expected_agent_version, status, token_hash,
        token_label, protocols, policy_rev, expires_at, credential_expires_at,
        created_at, updated_at, resolved_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'reserved', NULL, ?, ?, NULL, ?, ?, ?, ?, NULL)`
    ).run(
      operationId,
      params.actor,
      params.agentId,
      requestDigest,
      digestVersion,
      canonicalPayload,
      params.expectedAgentVersion,
      params.digestInput.label,
      protocolsJson,
      expiresAtIso,
      params.credentialExpiresAt,
      nowIso,
      nowIso
    );
  }).immediate();

  return {
    operationId,
    agentId: params.agentId,
    label: params.digestInput.label,
    protocols,
    status: "reserved",
    expiresAt: expiresAtIso,
    credentialExpiresAt: params.credentialExpiresAt,
    policyRev: null,
    createdAt: nowIso,
    updatedAt: nowIso,
    resolvedAt: null
  };
}

/**
 * Read-only lookup for a single operation.
 * Spec §2.5.1 (4): unknown, wrong actor, or wrong target agent all map uniformly to `null` (404).
 * Does NOT trigger writes; if `reserved` has passed deadline, projects `expired` in view
 * (and writer can seal it conditionally via `sealExpiredReservationIfDue`).
 */
export function getTokenIssuanceForActor(
  db: Database.Database,
  query: { readonly operationId: string; readonly actor: string; readonly agentId: string },
  nowMs: number = Date.now()
): { readonly row: TokenIssuanceRow; readonly view: TokenIssuancePublicView } | null {
  const row = db
    .prepare(
      `SELECT operation_id, actor, agent_id, request_digest, digest_version,
              canonical_payload, expected_agent_version, status, token_hash,
              token_label, protocols, policy_rev, expires_at, credential_expires_at,
              created_at, updated_at, resolved_at
       FROM token_issuances
       WHERE operation_id = ? AND actor = ? AND agent_id = ?`
    )
    .get(query.operationId, query.actor, query.agentId) as TokenIssuanceRow | undefined;
  if (!row) return null;
  return { row, view: projectIssuancePublicView(row, nowMs) };
}

/**
 * Conditionally seal an expired uncommitted reservation to `expired` inside a write transaction.
 * Never alters an already-committed (`pending` / `active` / `revoked`) record.
 */
export function sealExpiredReservationIfDue(
  db: Database.Database,
  operationId: string,
  nowMs: number = Date.now()
): TokenIssuanceDbStatus | null {
  const nowIso = new Date(nowMs).toISOString();
  return db.transaction((): TokenIssuanceDbStatus | null => {
    const row = db
      .prepare("SELECT status, expires_at FROM token_issuances WHERE operation_id = ?")
      .get(operationId) as { status: TokenIssuanceDbStatus; expires_at: string } | undefined;
    if (!row) return null;
    if (row.status === "reserved" && Date.parse(row.expires_at) <= nowMs) {
      db.prepare(
        `UPDATE token_issuances
         SET status = 'expired', updated_at = ?, resolved_at = ?
         WHERE operation_id = ? AND status = 'reserved'`
      ).run(nowIso, nowIso, operationId);
      return "expired";
    }
    return row.status;
  }).immediate();
}

export interface ListTokenIssuancesResult {
  readonly items: readonly TokenIssuancePublicView[];
  readonly nextCursor: string | null;
}

/**
 * Spec §2.5.1 (2): List recent issuance operations for (actor, agentId),
 * ordered by created_at DESC, operation_id DESC, max 20 items per page.
 */
export function listTokenIssuancesForActor(
  db: Database.Database,
  query: {
    readonly actor: string;
    readonly agentId: string;
    readonly limit?: number;
    readonly cursor?: string | null;
  },
  nowMs: number = Date.now()
): ListTokenIssuancesResult {
  const limit = Math.min(ISSUANCE_LIST_MAX_LIMIT, Math.max(1, Math.floor(query.limit ?? ISSUANCE_LIST_MAX_LIMIT)));
  let cursorCreatedAt: string | null = null;
  let cursorOpId: string | null = null;
  if (query.cursor) {
    try {
      const decoded = JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8")) as {
        c?: unknown;
        o?: unknown;
      };
      if (typeof decoded.c === "string" && typeof decoded.o === "string") {
        cursorCreatedAt = decoded.c;
        cursorOpId = decoded.o;
      }
    } catch {
      // Invalid cursor falls back to empty result to avoid silent full-table dump
      return { items: [], nextCursor: null };
    }
  }

  const rows = (
    cursorCreatedAt && cursorOpId
      ? db
          .prepare(
            `SELECT operation_id, actor, agent_id, request_digest, digest_version,
                    canonical_payload, expected_agent_version, status, token_hash,
                    token_label, protocols, policy_rev, expires_at, credential_expires_at,
                    created_at, updated_at, resolved_at
             FROM token_issuances
             WHERE actor = ? AND agent_id = ?
               AND (created_at < ? OR (created_at = ? AND operation_id < ?))
             ORDER BY created_at DESC, operation_id DESC
             LIMIT ?`
          )
          .all(query.actor, query.agentId, cursorCreatedAt, cursorCreatedAt, cursorOpId, limit + 1)
      : db
          .prepare(
            `SELECT operation_id, actor, agent_id, request_digest, digest_version,
                    canonical_payload, expected_agent_version, status, token_hash,
                    token_label, protocols, policy_rev, expires_at, credential_expires_at,
                    created_at, updated_at, resolved_at
             FROM token_issuances
             WHERE actor = ? AND agent_id = ?
             ORDER BY created_at DESC, operation_id DESC
             LIMIT ?`
          )
          .all(query.actor, query.agentId, limit + 1)
  ) as TokenIssuanceRow[];

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  const nextCursor =
    hasMore && last
      ? Buffer.from(JSON.stringify({ c: last.created_at, o: last.operation_id }), "utf8").toString("base64url")
      : null;

  return {
    items: page.map((row) => projectIssuancePublicView(row, nowMs)),
    nextCursor
  };
}

export type IssuanceCommitTransitionOutcome =
  | { readonly kind: "not_found" }
  | { readonly kind: "conflict" }
  | { readonly kind: "expired"; readonly view: TokenIssuancePublicView }
  | { readonly kind: "already_committed"; readonly view: TokenIssuancePublicView }
  | { readonly kind: "claimed_for_commit"; readonly row: TokenIssuanceRow };

/**
 * Spec §2.5.1 (4): Atomic pre-commit check & claim on `token_issuances`.
 * - Checks actor/agentId match (else 404).
 * - Checks digest match (else 409 ISSUE_REQUEST_CONFLICT).
 * - Already committed (`pending`/`active`/`revoked`) takes precedence over reservation expiry.
 * - Uncommitted and past `expires_at` seals to `expired` and refuses write (410).
 * - Transitions `reserved` -> `pending` atomically so concurrent committers cannot both win.
 */
export function claimReservedIssuanceForCommit(
  db: Database.Database,
  input: {
    readonly operationId: string;
    readonly actor: string;
    readonly agentId: string;
    readonly requestDigest: string;
    readonly tokenHash: string;
    readonly nowMs?: number;
  }
): IssuanceCommitTransitionOutcome {
  const nowMs = input.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  return db.transaction((): IssuanceCommitTransitionOutcome => {
    const row = db
      .prepare(
        `SELECT operation_id, actor, agent_id, request_digest, digest_version,
                canonical_payload, expected_agent_version, status, token_hash,
                token_label, protocols, policy_rev, expires_at, credential_expires_at,
                created_at, updated_at, resolved_at
         FROM token_issuances
         WHERE operation_id = ? AND actor = ? AND agent_id = ?`
      )
      .get(input.operationId, input.actor, input.agentId) as TokenIssuanceRow | undefined;
    if (!row) return { kind: "not_found" };
    if (row.request_digest !== input.requestDigest) return { kind: "conflict" };

    if (row.status === "pending" || row.status === "active" || row.status === "revoked") {
      return { kind: "already_committed", view: projectIssuancePublicView(row, nowMs) };
    }
    if (row.status === "expired") {
      return { kind: "expired", view: projectIssuancePublicView(row, nowMs) };
    }
    // Strictly before deadline at atomic adjudication point
    if (Date.parse(row.expires_at) <= nowMs) {
      db.prepare(
        `UPDATE token_issuances
         SET status = 'expired', updated_at = ?, resolved_at = ?
         WHERE operation_id = ? AND status = 'reserved'`
      ).run(nowIso, nowIso, input.operationId);
      return {
        kind: "expired",
        view: projectIssuancePublicView({ ...row, status: "expired", updated_at: nowIso, resolved_at: nowIso }, nowMs)
      };
    }

    const res = db
      .prepare(
        `UPDATE token_issuances
         SET status = 'pending', token_hash = ?, updated_at = ?
         WHERE operation_id = ? AND status = 'reserved'`
      )
      .run(input.tokenHash, nowIso, input.operationId);
    if (res.changes !== 1) {
      const latest = db
        .prepare(
          `SELECT operation_id, actor, agent_id, request_digest, digest_version,
                  canonical_payload, expected_agent_version, status, token_hash,
                  token_label, protocols, policy_rev, expires_at, credential_expires_at,
                  created_at, updated_at, resolved_at
           FROM token_issuances WHERE operation_id = ?`
        )
        .get(input.operationId) as TokenIssuanceRow;
      return { kind: "already_committed", view: projectIssuancePublicView(latest, nowMs) };
    }
    return {
      kind: "claimed_for_commit",
      row: { ...row, status: "pending", token_hash: input.tokenHash, updated_at: nowIso }
    };
  }).immediate();
}

/** Roll back a `pending` claim back to `reserved` ONLY when WAL commit is provably not_committed. */
export function releaseUncommittedIssuanceClaim(
  db: Database.Database,
  operationId: string,
  tokenHash: string,
  nowMs: number = Date.now()
): void {
  const nowIso = new Date(nowMs).toISOString();
  db.transaction(() => {
    db.prepare(
      `UPDATE token_issuances
       SET status = 'reserved', token_hash = NULL, updated_at = ?
       WHERE operation_id = ? AND status = 'pending' AND token_hash = ? AND policy_rev IS NULL`
    ).run(nowIso, operationId, tokenHash);
  }).immediate();
}

/** Mark an issuance as committed (`active` if runtimeAck confirmed, else `pending`). */
export function markIssuanceCommitted(
  db: Database.Database,
  input: {
    readonly operationId: string;
    readonly policyRev: number;
    readonly runtimeAck: boolean;
    readonly nowMs?: number;
  }
): void {
  const nowIso = new Date(input.nowMs ?? Date.now()).toISOString();
  const nextStatus: TokenIssuanceDbStatus = input.runtimeAck ? "active" : "pending";
  db.transaction(() => {
    db.prepare(
      `UPDATE token_issuances
       SET status = ?, policy_rev = ?, updated_at = ?, resolved_at = CASE WHEN ? = 'active' THEN ? ELSE resolved_at END
       WHERE operation_id = ? AND status IN ('pending', 'reserved')`
    ).run(nextStatus, input.policyRev, nowIso, nextStatus, nowIso, input.operationId);
  }).immediate();
}

/**
 * Spec §2.5.1 (5): Conditional revocation check & state transition.
 * Verifies the target tokenHash matches the original token_hash recorded for `issuanceOperationId`.
 */
export function verifyIssuanceForConditionalRevoke(
  db: Database.Database,
  input: {
    readonly issuanceOperationId: string;
    readonly agentId: string;
    readonly targetTokenHash: string;
  }
): { readonly ok: true } | { readonly ok: false; readonly reason: "not_found" | "target_mismatch" | "already_revoked" } {
  const row = db
    .prepare("SELECT agent_id, token_hash, status FROM token_issuances WHERE operation_id = ?")
    .get(input.issuanceOperationId) as
    | { agent_id: string; token_hash: string | null; status: TokenIssuanceDbStatus }
    | undefined;
  if (!row || row.agent_id !== input.agentId) return { ok: false, reason: "not_found" };
  if (row.status === "revoked") return { ok: false, reason: "already_revoked" };
  if (!row.token_hash || row.token_hash !== input.targetTokenHash) {
    return { ok: false, reason: "target_mismatch" };
  }
  return { ok: true };
}

export function markIssuanceRevokedByTokenHash(
  db: Database.Database,
  tokenHash: string,
  nowMs: number = Date.now()
): void {
  const nowIso = new Date(nowMs).toISOString();
  db.transaction(() => {
    db.prepare(
      `UPDATE token_issuances
       SET status = 'revoked', updated_at = ?, resolved_at = ?
       WHERE token_hash = ? AND status IN ('pending', 'active')`
    ).run(nowIso, nowIso, tokenHash);
  }).immediate();
}
