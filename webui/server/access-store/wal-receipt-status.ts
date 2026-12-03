/**
 * REQ-0171 T06+T09 / Spec §3 double-stage receipt — authoritative WAL receipt
 * lookup (read-only) behind a narrow port for the admin status route.
 *
 * Scope of THIS slice: ONE consistent read transaction that validates each
 * receipt dimension SEPARATELY and never derives success from a partial
 * signal:
 *
 *   - `claimed` / `not_committed` / `recovery_required`
 *     (`idempotency_keys.status`) must match the exact row flags
 *     (`persisted`, `runtime_ack`, `policy_rev`) the DDL promises.
 *   - `committed` requires the exact `policy_revisions` row at the recorded
 *     `policyRev` (stale or mismatched revisions fail closed), the stored
 *     receipt JSON agreeing with the row byte-for-byte on semantics, AND the
 *     durable `config_change_log` committed audit marker whose summary is the
 *     EXACT persisted-stage receipt: `persisted: true, runtimeAck: false` at
 *     the same operationId/policyRev — any other committed-summary shape is a
 *     contradiction, not a weaker commit.
 *   - `runtimeAck: true` additionally requires the SEPARATE durable
 *     `runtime_activated` audit marker carrying the exact acknowledged
 *     receipt — `persisted: true, runtimeAck: true` at the same
 *     operationId/policyRev — a persisted commit is never substituted for
 *     confirmation. Contradictory pending/recovery/terminal flags
 *     (persisted/runtime_ack/policy_rev the status forbids) fail closed.
 *
 * Anything that cannot be validated is `inconsistent` (fail-closed); the
 * route maps it to `unknown` and never to `committed`. This module writes
 * nothing: no claim, no ack, no guard mutation, no schema work.
 *
 * Actor binding (privacy): the port returns the stored
 * `idempotency_keys.actor` verbatim as `claimActor`. The control-plane
 * writer contract (roles.ts) claims operations with the stable authorized
 * actor key — `account_uid` when present, otherwise the open-mode actor id
 * — and the route (`admin/access-write-status.ts`) admits only the same
 * stable key (or an owner) to the receipt.
 */

import type Database from "better-sqlite3";
import { openPrivateAccessReader } from "./wal-location.js";

/** Exact durable fate of one operation as the WAL authority sees it. */
export type WalOperationReceiptView =
  | { readonly kind: "missing" }
  | { readonly kind: "claimed"; readonly operationId: string; readonly claimActor: string }
  | { readonly kind: "not_committed"; readonly operationId: string; readonly claimActor: string }
  | { readonly kind: "recovery_required"; readonly operationId: string; readonly claimActor: string }
  | {
      readonly kind: "committed";
      readonly operationId: string;
      readonly claimActor: string;
      readonly policyRev: number;
      readonly runtimeAck: boolean;
    }
  | { readonly kind: "inconsistent"; readonly operationId: string; readonly claimActor: string };

/** The narrow port the status route consumes; implementations read only. */
export interface WalOperationReceiptLookup {
  lookupOperationReceipt(operationId: string): WalOperationReceiptView;
}

/** Glue surface for the split-plane starter: lookup plus lifecycle. */
export interface WalReceiptStatusSource extends WalOperationReceiptLookup {
  /** Idempotent. */
  close(): void;
}

interface IdempotencyRow {
  readonly operation_id: string;
  readonly actor: string;
  readonly status: string;
  readonly policy_rev: number | null;
  readonly persisted: 0 | 1;
  readonly runtime_ack: 0 | 1;
  readonly receipt: string | null;
}

type ParsedReceipt = Readonly<{
  operationId: string;
  policyRev: number;
  persisted: boolean;
  runtimeAck: boolean;
}>;

function parseStoredReceipt(raw: string | null): ParsedReceipt | null {
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const receipt = value as Partial<ParsedReceipt>;
  if (
    typeof receipt.operationId !== "string" || receipt.operationId.length === 0 ||
    typeof receipt.policyRev !== "number" || !Number.isSafeInteger(receipt.policyRev) || receipt.policyRev < 1 ||
    typeof receipt.persisted !== "boolean" || typeof receipt.runtimeAck !== "boolean"
  ) {
    return null;
  }
  return {
    operationId: receipt.operationId,
    policyRev: receipt.policyRev,
    persisted: receipt.persisted,
    runtimeAck: receipt.runtimeAck
  };
}

/**
 * One consistent WAL read of the exact receipt state. Runs as its own
 * deferred read transaction so all validations share one committed snapshot;
 * refuses to run inside an enclosing transaction (never read uncommitted
 * writer work).
 */
export function readWalOperationReceipt(db: Database.Database, operationId: string): WalOperationReceiptView {
  if (db.inTransaction) throw new Error("wal_receipt_lookup_requires_own_transaction");
  return db.transaction((): WalOperationReceiptView => {
    const key = db.prepare(
      `SELECT operation_id, actor, status, policy_rev, persisted, runtime_ack, receipt
         FROM idempotency_keys
        WHERE operation_id = ?`
    ).get(operationId) as IdempotencyRow | undefined;
    if (!key) return { kind: "missing" };
    const claimActor = key.actor;
    const inconsistent = (): WalOperationReceiptView => ({ kind: "inconsistent", operationId, claimActor });
    const audit = (status: string): { summary: string } | undefined =>
      db.prepare(
        `SELECT summary FROM config_change_log
          WHERE operation_id = ? AND status = ? ORDER BY id DESC LIMIT 1`
      ).get(operationId, status) as { summary: string } | undefined;

    if (key.status === "claimed") {
      if (key.persisted !== 0 || key.runtime_ack !== 0 || key.policy_rev !== null) return inconsistent();
      if (audit("committed") !== undefined || audit("runtime_activated") !== undefined) return inconsistent();
      return { kind: "claimed", operationId, claimActor };
    }
    if (key.status === "not_committed") {
      if (key.persisted !== 0 || key.runtime_ack !== 0 || key.policy_rev !== null) return inconsistent();
      if (audit("committed") !== undefined || audit("runtime_activated") !== undefined) return inconsistent();
      return { kind: "not_committed", operationId, claimActor };
    }
    if (key.status === "recovery_required") {
      if (key.persisted !== 0 || key.runtime_ack !== 0 || key.policy_rev !== null) return inconsistent();
      return { kind: "recovery_required", operationId, claimActor };
    }
    if (key.status !== "committed") return inconsistent();
    if (key.persisted !== 1 || key.policy_rev === null ||
        !Number.isSafeInteger(key.policy_rev) || key.policy_rev < 1) return inconsistent();
    const revision = db.prepare(
      `SELECT operation_id FROM policy_revisions WHERE policy_rev = ?`
    ).get(key.policy_rev) as { operation_id: string } | undefined;
    if (revision?.operation_id !== operationId) return inconsistent();
    const receipt = parseStoredReceipt(key.receipt);
    if (!receipt || receipt.operationId !== operationId || receipt.policyRev !== key.policy_rev ||
        receipt.persisted !== true || receipt.runtimeAck !== (key.runtime_ack === 1)) return inconsistent();
    const committedAudit = audit("committed");
    const committedReceipt = parseStoredReceipt(committedAudit?.summary ?? null);
    // Exact persisted-stage receipt ONLY: persisted true, runtimeAck false.
    if (!committedReceipt || committedReceipt.operationId !== operationId ||
        committedReceipt.policyRev !== key.policy_rev || committedReceipt.persisted !== true ||
        committedReceipt.runtimeAck !== false) return inconsistent();
    let runtimeAck = false;
    if (key.runtime_ack === 1) {
      const ackReceipt = parseStoredReceipt(audit("runtime_activated")?.summary ?? null);
      // Exact activation-stage receipt ONLY: persisted true, runtimeAck true.
      if (!ackReceipt || ackReceipt.operationId !== operationId ||
          ackReceipt.policyRev !== key.policy_rev || ackReceipt.persisted !== true ||
          ackReceipt.runtimeAck !== true) return inconsistent();
      runtimeAck = true;
    }
    return { kind: "committed", operationId, claimActor, policyRev: key.policy_rev, runtimeAck };
  })();
}

/** Wrap any open WAL connection's handle in the narrow lookup port. */
export function createWalReceiptStatusLookup(db: Database.Database): WalOperationReceiptLookup {
  return {
    lookupOperationReceipt(operationId: string): WalOperationReceiptView {
      return readWalOperationReceipt(db, operationId);
    }
  };
}

/**
 * Glue seam for the split-plane starter: open the read-only WAL connection
 * and expose it as the receipt lookup port. Never creates the authority
 * file; throws when it is absent or unverified.
 */
export async function openWalReceiptStatusSource(projectRoot: string): Promise<WalReceiptStatusSource> {
  const connection = await openPrivateAccessReader(projectRoot);
  let closed = false;
  return {
    lookupOperationReceipt(operationId: string): WalOperationReceiptView {
      if (closed) throw new Error("wal_receipt_lookup_closed");
      return readWalOperationReceipt(connection.db, operationId);
    },
    close(): void {
      if (!closed) {
        closed = true;
        connection.close();
      }
    }
  };
}
