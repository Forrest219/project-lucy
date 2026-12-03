/**
 * REQ-0171 T09 — narrow SQLite role spec update adapter over the guarded WAL commit.
 *
 * Scope guard for THIS slice: compose `commitGuardedWalChange` for ONE already
 * authorized and compiled role spec update. No routes, no write-mode
 * enablement, no Ops policy expansion and NO cross-object authorization — the
 * mandatory `transactionalRecheck` is supplied by the caller (future REQ-0161
 * routes wire their verification there) and this adapter never re-implements
 * authorization itself.
 *
 * Update semantics: only an EXISTING `enabled = 1` role row may be modified.
 * The candidate carries the frozen `expectedRoleObjectVersion` it was
 * authorized against. Inside the commit transaction this adapter first
 * SELECTs the row's integer `object_version` and refuses with
 * OBJECT_VERSION_CHANGED unless it still equals that expectation — the
 * caller recheck runs only after the version is verified. The UPDATE then
 * re-pins the same frozen version in its WHERE clause and throws on a miss
 * so the commit kernel rolls the transaction back.
 */

import type Database from "better-sqlite3";
import type { NarrowingGuard } from "../runtime/authorization-write-liveness.js";
import { commitGuardedWalChange, type WalDataPlaneActivation } from "./guarded-wal-commit.js";
import type { PolicyDependencies } from "./policy-revisions.js";
import type { PreparedWalChange, WalCommitBaseline } from "./wal-revision-commit.js";
import type { WalConnection } from "./wal-schema.js";

/** Verdict domain shared with the commit kernel's `checkRows` port. */
export type RoleUpdateRecheckVerdict = "ok" | "OBJECT_VERSION_CHANGED" | "FORBIDDEN" | "JOINT_COMMIT_REJECTED";

export type RoleUpdateTransactionalRecheck = (db: Database.Database) => RoleUpdateRecheckVerdict;

/** An already authorized and compiled candidate; all compilation finishes before this port. */
export type AuthorizedRoleSpecUpdate = Readonly<{
  operationId: string;
  actor: string;
  requestDigest: string;
  /** Authority revision baseline observed when the caller compiled the candidate. */
  expected: WalCommitBaseline;
  accessConfigDigest: string;
  deps: PolicyDependencies;
  roleId: string;
  /** Frozen role row version the caller authorized against; re-verified inside the commit transaction. */
  expectedRoleObjectVersion: number;
  /**
   * Next role spec. The adapter serializes it once outside the commit transaction and refuses the
   * candidate unless the outcome is the serialization of a plain JSON object (a Date, a `toJSON`
   * scalar or `undefined`, or a circular structure is refused together with non-object input).
   */
  nextSpec: Readonly<Record<string, unknown>>;
  changedAgentIds?: readonly string[];
  /** Mandatory caller recheck, executed inside the commit transaction after the role version is verified. */
  transactionalRecheck: RoleUpdateTransactionalRecheck;
}>;

export type RoleUpdateCommitResult = Awaited<ReturnType<typeof commitGuardedWalChange>>;

function isJsonObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Pre-claim candidate validation and spec serialization: `undefined` means the malformed input is
 * refused without claiming an operation or installing a guard.
 */
function serializeCandidateSpec(candidate: AuthorizedRoleSpecUpdate): string | undefined {
  const version = candidate.expectedRoleObjectVersion;
  if (!Number.isSafeInteger(version) || version <= 0 || version >= Number.MAX_SAFE_INTEGER) return undefined;
  if (typeof candidate.transactionalRecheck !== "function") return undefined;
  if (!isJsonObject(candidate.nextSpec)) return undefined;
  let spec: string | undefined;
  try {
    spec = JSON.stringify(candidate.nextSpec);
  } catch {
    return undefined;
  }
  if (typeof spec !== "string" || !spec.startsWith("{")) return undefined;
  return spec;
}

function prepareRoleSpecUpdate(candidate: AuthorizedRoleSpecUpdate, spec: string): PreparedWalChange {
  const roleId = candidate.roleId;
  const expectedRoleObjectVersion = candidate.expectedRoleObjectVersion;
  return {
    operationId: candidate.operationId,
    actor: candidate.actor,
    requestDigest: candidate.requestDigest,
    expected: candidate.expected,
    accessConfigDigest: candidate.accessConfigDigest,
    deps: candidate.deps,
    changedRoleIds: [roleId],
    changedAgentIds: candidate.changedAgentIds ?? [],
    checkRows(db) {
      const row = db.prepare("SELECT object_version FROM roles WHERE role_id = ? AND enabled = 1")
        .get(roleId) as { object_version: unknown } | undefined;
      if (row?.object_version !== expectedRoleObjectVersion) return "OBJECT_VERSION_CHANGED";
      return candidate.transactionalRecheck(db);
    },
    applyPreparedRows(db, nextAccessRev): undefined {
      const written = db.prepare(`UPDATE roles SET spec = ?, object_version = ?, updated_commit_rev = ?, updated_at = ?
          WHERE role_id = ? AND enabled = 1 AND object_version = ?`)
        .run(spec, expectedRoleObjectVersion + 1, nextAccessRev, new Date().toISOString(), roleId, expectedRoleObjectVersion);
      if (written.changes !== 1) throw new Error("role_object_version_changed");
      return undefined;
    }
  };
}

/** Commit an authorized role spec update through the sole writer and its independent data plane. */
export async function commitAuthorizedRoleSpecUpdate(connection: WalConnection, candidate: AuthorizedRoleSpecUpdate,
  guard: NarrowingGuard | undefined, dataPlane: WalDataPlaneActivation): Promise<RoleUpdateCommitResult> {
  const spec = serializeCandidateSpec(candidate);
  if (spec === undefined) {
    return { status: "not_committed", operationId: candidate.operationId, reason: "INVALID_ROLE_UPDATE_CANDIDATE" };
  }
  return commitGuardedWalChange(connection, prepareRoleSpecUpdate(candidate, spec), guard, dataPlane);
}
