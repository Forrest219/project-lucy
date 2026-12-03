/**
 * REQ-0171 §2 — catalog dependency publication adapter over the guarded WAL commit.
 *
 * Scope guard for THIS slice: compose `commitGuardedWalChange` for ONE already
 * authorized and verified enable-tables / semantic publication whose catalog
 * dependency generations were compiled OUTSIDE the store transaction by the
 * caller. No routes, no authorization, no compilation, no directory scan, no
 * catalog byte persistence and NO lock acquisition — the caller writes the
 * catalog bytes under its own affected dependency / publish locks BEFORE
 * invoking this adapter, and this adapter never touches the file system or
 * fabricates an active policy.
 *
 * Publication semantics: the commit records the new dependency generations as
 * the next policy revision with a MONOTONIC `catalogRev = expected + 1`, a
 * CONSTANT `rowPolicyTemplateRev`, and the UNCHANGED verified access config
 * digest. Authority metadata moves only through the exact old-baseline CAS
 * (`expected` vs. the live singleton row inside the commit transaction), so a
 * stale baseline refuses with DEPENDENCIES_CHANGED and writes nothing. The
 * prepared row application is a deliberate no-op: no access row content
 * changes, only the dependency generations advance. A publication whose final
 * `sourceMapVersion` / `enabledTablesDigest` equal the current revision's is
 * still a real revision — the caller knows the semantic mutation behind the
 * unchanged digests — and commits normally because `catalogRev` advanced.
 *
 * Outcome contract: the persisted / runtimeAck stages stay separate on the
 * returned receipt; same actor + same request digest replays the durable
 * receipt without re-committing; an unsupported or unconfirmed exact
 * activation resolves to the pending (`runtimeAck: false`) or
 * `recovery_required` outcome from the guarded commit, never to a fake ack.
 */

import type { NarrowingGuard } from "../runtime/authorization-write-liveness.js";
import { commitGuardedWalChange, type WalDataPlaneActivation } from "./guarded-wal-commit.js";
import type { PolicyDependencies } from "./policy-revisions.js";
import type { PreparedWalChange, WalCommitBaseline } from "./wal-revision-commit.js";
import type { WalConnection } from "./wal-schema.js";

const MAX_IDENTIFIER_LENGTH = 256;

/**
 * Proof that the caller compiled the next dependency generations outside the
 * store transaction. This adapter never re-derives the digests; it only
 * requires the proof marker and bounded identifier values.
 */
export type CatalogCompileProof = Readonly<{
  sourceMapVersion: string;
  enabledTablesDigest: string;
  /** Must be `true` — the compile finished before this port is entered. */
  compiledOutsideStoreTransaction: boolean;
}>;

/** An already authorized and compiled catalog dependency publication candidate. */
export type AuthorizedCatalogDependencyPublication = Readonly<{
  /** UUID operation identity for claim / replay. */
  operationId: string;
  /** Stable trusted MCP actor key; replay only answers this actor. */
  actor: string;
  /** Request identity; replay additionally requires the same digest. */
  requestDigest: string;
  /** Verified current authority revisions; re-checked exactly inside the commit. */
  expected: WalCommitBaseline;
  /** Verified current access config digest; published revision keeps it unchanged. */
  accessConfigDigest: string;
  /** New dependency generations supported by the caller compile proof. */
  compileProof: CatalogCompileProof;
}>;

/** Persisted / runtimeAck remain separate on the receipt; replays surface as `claim_refused`. */
export type CatalogPublicationCommitResult = Awaited<ReturnType<typeof commitGuardedWalChange>>;

function revision(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_IDENTIFIER_LENGTH;
}

/**
 * Pre-claim candidate validation: `false` means the malformed input is refused
 * without claiming an operation row or installing a guard.
 */
function validCandidate(candidate: AuthorizedCatalogDependencyPublication): boolean {
  const { expected, compileProof } = candidate;
  return identifier(candidate.operationId) && identifier(candidate.actor) && identifier(candidate.requestDigest) &&
    revision(expected.policyRev) && revision(expected.accessCommitRev) && revision(expected.catalogRev) &&
    revision(expected.templateRev) && identifier(candidate.accessConfigDigest) &&
    compileProof !== null && typeof compileProof === "object" &&
    compileProof.compiledOutsideStoreTransaction === true &&
    identifier(compileProof.sourceMapVersion) && identifier(compileProof.enabledTablesDigest);
}

function prepareCatalogDependencyPublication(candidate: AuthorizedCatalogDependencyPublication): PreparedWalChange {
  const { expected, compileProof } = candidate;
  const deps: PolicyDependencies = {
    catalogRev: expected.catalogRev + 1,
    sourceMapVersion: compileProof.sourceMapVersion,
    enabledTablesDigest: compileProof.enabledTablesDigest,
    rowPolicyTemplateRev: expected.templateRev
  };
  return {
    operationId: candidate.operationId,
    actor: candidate.actor,
    requestDigest: candidate.requestDigest,
    expected,
    accessConfigDigest: candidate.accessConfigDigest,
    deps,
    changedRoleIds: [],
    changedAgentIds: [],
    checkRows(db) {
      const committedDigest = db.prepare("SELECT access_config_digest FROM policy_revisions WHERE policy_rev = ?")
        .pluck().get(expected.policyRev);
      return committedDigest === candidate.accessConfigDigest ? "ok" : "OBJECT_VERSION_CHANGED";
    },
    applyPreparedRows: (): undefined => undefined
  };
}

/**
 * Commit an authorized catalog dependency publication through the sole writer
 * and its independent data plane. Invoke only after the caller's guards are
 * confirmed and the catalog bytes are durably written under its locks.
 */
export async function commitAuthorizedCatalogDependencyPublication(connection: WalConnection,
  candidate: AuthorizedCatalogDependencyPublication, guard: NarrowingGuard | undefined,
  dataPlane: WalDataPlaneActivation): Promise<CatalogPublicationCommitResult> {
  if (!validCandidate(candidate)) {
    return { status: "not_committed", operationId: candidate.operationId, reason: "INVALID_CATALOG_PUBLICATION_CANDIDATE" };
  }
  return commitGuardedWalChange(connection, prepareCatalogDependencyPublication(candidate), guard, dataPlane);
}
