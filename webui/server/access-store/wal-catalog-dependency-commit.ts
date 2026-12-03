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
import { commitGuardedWalChange, commitGuardedWalEffect, type WalDataPlaneActivation } from "./guarded-wal-commit.js";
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
function validPublicationIdentity(candidate: {
  operationId: unknown; actor: unknown; requestDigest: unknown;
  expected: unknown; accessConfigDigest: unknown;
}): boolean {
  const { expected } = candidate;
  return identifier(candidate.operationId) && identifier(candidate.actor) && identifier(candidate.requestDigest) &&
    expected !== null && typeof expected === "object" &&
    revision((expected as WalCommitBaseline).policyRev) && revision((expected as WalCommitBaseline).accessCommitRev) &&
    revision((expected as WalCommitBaseline).catalogRev) && revision((expected as WalCommitBaseline).templateRev) &&
    identifier(candidate.accessConfigDigest);
}

function validCompileProof(compileProof: unknown): compileProof is CatalogCompileProof {
  return (
    compileProof !== null && typeof compileProof === "object" &&
    (compileProof as CatalogCompileProof).compiledOutsideStoreTransaction === true &&
    identifier((compileProof as CatalogCompileProof).sourceMapVersion) &&
    identifier((compileProof as CatalogCompileProof).enabledTablesDigest)
  );
}

function validCandidate(candidate: AuthorizedCatalogDependencyPublication): boolean {
  return validPublicationIdentity(candidate) && validCompileProof(candidate.compileProof);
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

/**
 * Candidate for the guarded external-effect variant (REQ-0171 / REQ-0161):
 * identical to the static publication EXCEPT the compile proof, which is
 * produced by the caller's `effectAndCompile` callback AFTER the durable
 * claim, the persisted WAL guard and the independent data plane's active ack —
 * and never before.
 */
export type AuthorizedCatalogDependencyEffectPublication =
  Omit<AuthorizedCatalogDependencyPublication, "compileProof">;

/**
 * The Ops host's protected-directory effect: invoked at most once per
 * operation identity, inside its own publish / dependency locks and strictly
 * OUTSIDE any SQLite transaction. Writes the catalog bytes / engine compile
 * and returns the exact compile proof. A throw or any value failing the proof
 * validation resolves to the recovery point (guard kept pending, durable
 * claim `recovery_required`, nothing committed, next attempt refused with
 * zero effect) — never to `not_committed`.
 */
export type CatalogEffectAndCompile =
  (candidate: AuthorizedCatalogDependencyEffectPublication) => Promise<CatalogCompileProof>;

/**
 * Guarded variant of the catalog dependency publication for protected
 * directory effects. The narrowing guard is REQUIRED: it protects the whole
 * window from acceptance until the new revision is cut over downstream. All
 * static-path semantics (exact baseline CAS, monotonic catalog generations,
 * unchanged access digest, separate persisted / runtimeAck stages, receipt
 * replay) are preserved; only the compile timing moves inside the guard.
 */
export async function commitCatalogDependencyPublicationWithEffect(connection: WalConnection,
  candidate: AuthorizedCatalogDependencyEffectPublication, guard: NarrowingGuard,
  effectAndCompile: CatalogEffectAndCompile,
  dataPlane: WalDataPlaneActivation): Promise<CatalogPublicationCommitResult> {
  if (!validPublicationIdentity(candidate)) {
    return { status: "not_committed", operationId: candidate.operationId, reason: "INVALID_CATALOG_PUBLICATION_CANDIDATE" };
  }
  return commitGuardedWalEffect(connection, {
    operationId: candidate.operationId, actor: candidate.actor, requestDigest: candidate.requestDigest,
    accessConfigDigest: candidate.accessConfigDigest, expected: candidate.expected
  }, guard, async () => {
    let compileProof: CatalogCompileProof;
    try {
      compileProof = await effectAndCompile(candidate);
    } catch {
      return null;
    }
    return validCompileProof(compileProof)
      ? prepareCatalogDependencyPublication({ ...candidate, compileProof })
      : null;
  }, dataPlane);
}
