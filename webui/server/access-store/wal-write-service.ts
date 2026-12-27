/**
 * Shared control-plane WAL write service. Canonical projection and narrowing
 * analysis use sealed row changes outside the write transaction. The commit
 * validates the revision, object versions and joint authority under the lock,
 * then records persistence separately from data-plane activation.
 */
import type Database from "better-sqlite3";
import { computeAccessConfigDigest } from "../proxy/acl.js";
import {
  AWL_GUARD_SUMMARY_KEY,
  buildNarrowingGuard,
  parseNarrowingGuardFromSummary,
  type AccessWriteNarrowingAnalysis
} from "../proxy/authorization-barrier.js";
import { parseAccessConfigText } from "../proxy/identity.js";
import { GUARD_SCHEMA_VERSION, type NarrowingGuard } from "../runtime/authorization-write-liveness.js";
import { stringifySafe } from "../yaml-safe.js";
import { delegatedReceipt, type DelegatedReceipt } from "./wal-delegated-receipt.js";
import { commitGuardedWalChange, type WalDataPlaneActivation } from "./guarded-wal-commit.js";
import type { PolicyDependencies } from "./policy-revisions.js";
import { readWalAccessDocument } from "./wal-document.js";
import { readWalOperationReceipt } from "./wal-receipt-status.js";
import { unresolvedCommittedGuardCutoff } from "./wal-runtime-receipts.js";
import {
  prepareWalJointRows,
  type WalAgentChange,
  type WalJointRowsRefusalReason,
  type WalRoleChange,
  type WalTokenChange
} from "./wal-joint-rows.js";
import type { WalRuntimeReceipt } from "./wal-runtime-receipts.js";
import type { WalConnection } from "./wal-schema.js";

const DIGEST_HEX_RE = /^[0-9a-f]{64}$/;
const MAX_IDENTIFIER_LENGTH = 256;

export type { WalAgentChange, WalRoleChange, WalTokenChange } from "./wal-joint-rows.js";

/** Server-authorized identity for the current write; never from the client body. */
export interface WalWriteAuthorization {
  /** Stable actor id (route-side `actorIdFromRequest`). */
  readonly actor: string;
  /** Fresh owner qualification of THIS request (route-side `requireOwnerForOps`). */
  readonly actorIsOwner: boolean;
}

export interface WalWriteOperation {
  /** Server-sealed, C3 only. No request body or raw token enters the receipt. */
  readonly delegated?: DelegatedReceipt;
  /** RACS client operation id (idempotency identity). */
  readonly operationId: string;
  /** sha256-hex of the canonical request envelope; binds actor + payload exactly. */
  readonly requestDigest: string;
  /** This control-plane write process epoch (`issueWriterPermit().writerGeneration`). */
  readonly writerGeneration: number;
  /** Committed access-config digest the caller's preview observed (freshness binding). */
  readonly baselineDigest: string;
  /** Optional preview-sealed post-state digest; must equal the probed digest. */
  readonly expectedResultDigest?: string;
  /** Dependency generations sealed at candidate preparation time. */
  readonly deps: PolicyDependencies;
  /** Candidate object-level changes, each carrying its own CAS proof. */
  readonly changes: {
    readonly roles?: readonly WalRoleChange[];
    readonly agents?: readonly WalAgentChange[];
    readonly tokens?: readonly WalTokenChange[];
  };
}

export type WalWriteRefusalReason =
  | "invalid_input"
  | "stale_baseline"
  | "result_digest_mismatch"
  | "conflict"
  | "authority_unverified"
  | "migration_not_completed"
  | "access_recovery_required"
  | "post_state_digest_unverified"
  | WalJointRowsRefusalReason;

export type WalWriteOutcome =
  | {
      readonly status: "committed";
      readonly operationId: string;
      /** Exact durable receipt: persistence and data-plane activation reported separately. */
      readonly receipt: WalRuntimeReceipt;
      /** The narrowing guard whose lifecycle this write drove (`null` when no contraction). */
      readonly guard: NarrowingGuard | null;
      readonly changedRoleIds: readonly string[];
      readonly changedAgentIds: readonly string[];
      readonly affectedAgentIds: readonly string[];
      readonly writeGrantAgentIds: readonly string[];
    }
  | { readonly status: "replayed"; readonly operationId: string; readonly receipt: WalRuntimeReceipt }
  | { readonly status: "in_progress"; readonly operationId: string }
  | { readonly status: "refused"; readonly operationId: string; readonly reason: WalWriteRefusalReason; readonly detail?: string }
  | { readonly status: "not_committed"; readonly operationId: string; readonly reason: string }
  | { readonly status: "recovery_required"; readonly operationId: string; readonly receipt?: WalRuntimeReceipt };

/** Read-only durable operation view for receipt polling; `unknown` for absent / invalid ids. */
export type WalOperationLookup =
  | { readonly status: "unknown" }
  | { readonly status: "claimed" }
  | { readonly status: "not_committed" }
  | { readonly status: "recovery_required" }
  | { readonly status: "committed"; readonly receipt: WalRuntimeReceipt };

export type WalNarrowingGuardContent = NonNullable<AccessWriteNarrowingAnalysis["guard"]>;

export interface WalWriteServicePorts {
  readonly dataPlane: WalDataPlaneActivation;
  /**
   * Precise contraction analysis over the before/after canonical access
   * documents; `null` = pure widening / no-op. A rejected analysis is
   * fail-closed (an all-unverified guard is installed), mirroring the legacy
   * writer fallback in `admin/access-config.ts`.
   */
  readonly analyzeNarrowing: (input: {
    readonly before: Record<string, unknown>;
    readonly after: Record<string, unknown>;
  }) => Promise<WalNarrowingGuardContent | null>;
}

export type WalWriteReplayOutcome =
  | { status: "missing" | "actor_mismatch" | "payload_mismatch" | "claimed" | "not_committed" | "recovery_required" }
  | { status: "committed"; receipt: WalRuntimeReceipt };

export interface WalAccessWriteService {
  readonly dbPath: string;
  submit(authorization: WalWriteAuthorization, operation: WalWriteOperation): Promise<WalWriteOutcome>;
  lookup(operationId: string): WalOperationLookup;
  replay(input: { operationId: string; actor: string; requestDigest: string }): WalWriteReplayOutcome;
}

/**
 * W0 — the narrow port every WAL write consumer depends on. The in-process
 * service and the future commit-worker proxy both implement this interface;
 * routes never depend on `better-sqlite3` types.
 */
export type WalAccessWriteServicePort = WalAccessWriteService;

/**
 * W1 — synchronous read-only replay/lookup for the main process when the
 * commit worker owns the writer. Same SQL and receipt parsing as the write
 * service; no write statements, so a reader connection is sufficient.
 */
export function createWalAccessReadService(
  db: Database.Database,
  dbPath: string
): Pick<WalAccessWriteServicePort, "dbPath" | "lookup" | "replay"> {
  const selectOperation = db.prepare(`SELECT actor, request_digest, status, policy_rev, persisted, runtime_ack, receipt
    FROM idempotency_keys WHERE operation_id = ?`);
  const selectRevisionJoin = db.prepare(`SELECT r.policy_rev AS policy_rev FROM policy_revisions r
    JOIN idempotency_keys k ON k.operation_id = r.operation_id AND k.policy_rev = r.policy_rev
    WHERE r.operation_id = ?`);

  function lookup(operationId: string): WalOperationLookup {
    if (!isIdentifier(operationId)) return { status: "unknown" };
    try {
      return db.transaction((): WalOperationLookup => {
        const row = selectOperation.get(operationId) as OperationRow | undefined;
        if (!row) return { status: "unknown" };
        switch (row.status) {
          case "claimed":
            return { status: "claimed" };
          case "not_committed":
            return { status: "not_committed" };
          case "recovery_required":
            return { status: "recovery_required" };
          case "committed": {
            const receipt = parseDurableReceipt(operationId, row);
            const bound = receipt && (selectRevisionJoin.get(operationId) as { policy_rev: number } | undefined);
            if (!receipt || !bound || bound.policy_rev !== receipt.policyRev) return { status: "recovery_required" };
            return { status: "committed", receipt };
          }
        }
      })();
    } catch {
      return { status: "recovery_required" };
    }
  }

  function replay(input: { operationId: string; actor: string; requestDigest: string }): WalWriteReplayOutcome {
    const { operationId, actor, requestDigest } = input;
    if (!isIdentifier(operationId)) return { status: "missing" };
    try {
      const row = selectOperation.get(operationId) as OperationRow | undefined;
      if (!row) return { status: "missing" };
      if (row.actor !== actor) return { status: "actor_mismatch" };
      if (row.request_digest !== requestDigest) return { status: "payload_mismatch" };
      const receipt = readWalOperationReceipt(db, operationId);
      if (receipt.kind === "missing" || receipt.claimActor !== actor || receipt.kind === "inconsistent") {
        return { status: "recovery_required" };
      }
      if (receipt.kind !== "committed") return { status: receipt.kind };
      return {
        status: "committed",
        receipt: { operationId, policyRev: receipt.policyRev, persisted: true, runtimeAck: receipt.runtimeAck }
      };
    } catch {
      return { status: "recovery_required" };
    }
  }

  return { dbPath, lookup, replay };
}

interface OperationRow {
  readonly actor: string;
  readonly request_digest: string;
  readonly status: "claimed" | "committed" | "not_committed" | "recovery_required";
  readonly policy_rev: number | null;
  readonly persisted: 0 | 1;
  readonly runtime_ack: 0 | 1;
  readonly receipt: string | null;
}

interface BaselineRevisions {
  readonly policyRev: number;
  readonly accessCommitRev: number;
  readonly catalogRev: number;
  readonly templateRev: number;
}

type SnapshotRead =
  | { readonly kind: "refuse"; readonly reason: WalWriteRefusalReason }
  | { readonly kind: "prior" }
  | { readonly kind: "ok"; readonly baseline: BaselineRevisions; readonly document: Record<string, unknown>; readonly digest: string };

const FAIL_CLOSED_ALL_UNVERIFIED: WalNarrowingGuardContent = {
  schemaVersion: GUARD_SCHEMA_VERSION, effect: "unverified", affected: [], allUnverified: true
};

function refuse(operationId: string, reason: WalWriteRefusalReason, detail?: string): WalWriteOutcome {
  return { status: "refused", operationId, reason, ...(detail === undefined ? {} : { detail }) };
}

function isIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_IDENTIFIER_LENGTH;
}

/** The exact canonicalization both `wal-reader.ts` and the migration preparation use. */
export function canonicalAccessDocumentDigest(document: Record<string, unknown>): string {
  return computeAccessConfigDigest(parseAccessConfigText(stringifySafe(document, { lineWidth: 0 })));
}

function parseDurableReceipt(operationId: string, row: OperationRow): WalRuntimeReceipt | null {
  if (row.status !== "committed" || row.persisted !== 1 || row.policy_rev === null || row.receipt === null) return null;
  let parsed: Partial<WalRuntimeReceipt> | null;
  try {
    parsed = JSON.parse(row.receipt) as Partial<WalRuntimeReceipt> | null;
  } catch {
    parsed = null;
  }
  if (!parsed || parsed.operationId !== operationId || parsed.persisted !== true ||
      parsed.policyRev !== row.policy_rev || parsed.runtimeAck !== Boolean(row.runtime_ack)) {
    return null;
  }
  return { operationId, policyRev: row.policy_rev, persisted: true, runtimeAck: Boolean(row.runtime_ack) };
}

/**
 * A narrowing guard content decides whether the write contracts anyone.
 * A vacuous content (no affected refs, no narrowed subjects or tokens, not
 * all-unverified) normalizes to "no guard" so the data plane is never fenced
 * for a widening or a same-digest no-op.
 */
function guardContentContracts(content: WalNarrowingGuardContent | null): content is WalNarrowingGuardContent {
  if (!content) return false;
  return content.allUnverified === true || content.affected.length > 0 ||
    (content.tokenHashes?.length ?? 0) > 0 || (content.revokedSubjects?.length ?? 0) > 0 ||
    (content.unverifiedSubjects?.length ?? 0) > 0;
}

function envelopeRefusalReason(operation: WalWriteOperation): WalWriteRefusalReason | null {
  if (!operation || typeof operation !== "object") return "invalid_input";
  if (!isIdentifier(operation.operationId)) return "invalid_input";
  if (typeof operation.requestDigest !== "string" || !DIGEST_HEX_RE.test(operation.requestDigest)) return "invalid_input";
  if (typeof operation.baselineDigest !== "string" || !DIGEST_HEX_RE.test(operation.baselineDigest)) return "invalid_input";
  if (operation.expectedResultDigest !== undefined &&
      (typeof operation.expectedResultDigest !== "string" || !DIGEST_HEX_RE.test(operation.expectedResultDigest))) {
    return "invalid_input";
  }
  if (typeof operation.writerGeneration !== "number" || !Number.isSafeInteger(operation.writerGeneration) ||
      operation.writerGeneration < 0) {
    return "invalid_input";
  }
  const deps = operation.deps;
  if (!deps || typeof deps !== "object") return "invalid_input";
  for (const field of ["catalogRev", "rowPolicyTemplateRev"] as const) {
    const value = deps[field];
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return "invalid_input";
  }
  if (!isIdentifier(deps.sourceMapVersion) || !isIdentifier(deps.enabledTablesDigest)) return "invalid_input";
  const changes = operation.changes;
  if (!changes || typeof changes !== "object") return "invalid_input";
  const lists = [changes.roles, changes.agents, changes.tokens];
  if (lists.some((list) => list !== undefined && !Array.isArray(list))) return "invalid_input";
  if (lists.reduce<number>((count, list) => count + (list?.length ?? 0), 0) === 0) return "invalid_input";
  return null;
}

export function createWalAccessWriteService(
  connection: WalConnection,
  ports: WalWriteServicePorts
): WalAccessWriteService {
  if (connection.role !== "control-writer") throw new Error("access_writer_connection_required");
  if (!ports || typeof ports !== "object" || !ports.dataPlane || typeof ports.analyzeNarrowing !== "function") {
    throw new Error("access_write_service_ports_required");
  }
  const db = connection.db;

  const selectOperation = db.prepare(`SELECT actor, request_digest, status, policy_rev, persisted, runtime_ack, receipt
    FROM idempotency_keys WHERE operation_id = ?`);
  const selectRecovery = db.prepare("SELECT 1 FROM idempotency_keys WHERE status = 'recovery_required' LIMIT 1");
  const selectMigration = db.prepare("SELECT status FROM migration_state WHERE singleton = 1");
  const selectRevisions = db.prepare(`SELECT policy_rev AS policyRev, access_commit_rev AS accessCommitRev,
    catalog_rev AS catalogRev, row_policy_template_rev AS templateRev FROM authority_metadata WHERE singleton = 1`);
  const selectRevisionJoin = db.prepare(`SELECT r.policy_rev AS policy_rev FROM policy_revisions r
    JOIN idempotency_keys k ON k.operation_id = r.operation_id AND k.policy_rev = r.policy_rev
    WHERE r.operation_id = ?`);

  /**
   * P2 commit-slice cache — the baseline access document is immutable for a
   * given set of authority revisions. Re-serializing / re-parsing 2,800 table
   * selectors on every save was one of three full-document digests per commit.
   * Bounded FIFO; a revision bump yields a new key, so stale entries are never
   * read and are evicted by size.
   */
  const baselineDocumentCache = new Map<string, { document: Record<string, unknown>; digest: string }>();
  const BASELINE_DOCUMENT_CACHE_MAX = 8;
  function rememberBaselineDocument(key: string, value: { document: Record<string, unknown>; digest: string }): void {
    if (baselineDocumentCache.size >= BASELINE_DOCUMENT_CACHE_MAX) {
      const oldest = baselineDocumentCache.keys().next();
      if (!oldest.done) baselineDocumentCache.delete(oldest.value);
    }
    baselineDocumentCache.set(key, value);
  }

  function lookup(operationId: string): WalOperationLookup {
    if (!isIdentifier(operationId)) return { status: "unknown" };
    try {
      return db.transaction((): WalOperationLookup => {
        const row = selectOperation.get(operationId) as OperationRow | undefined;
        if (!row) return { status: "unknown" };
        switch (row.status) {
          case "claimed":
            return { status: "claimed" };
          case "not_committed":
            return { status: "not_committed" };
          case "recovery_required":
            return { status: "recovery_required" };
          case "committed": {
            const receipt = parseDurableReceipt(operationId, row);
            const bound = receipt && (selectRevisionJoin.get(operationId) as { policy_rev: number } | undefined);
            if (!receipt || !bound || bound.policy_rev !== receipt.policyRev) return { status: "recovery_required" };
            return { status: "committed", receipt };
          }
        }
      })();
    } catch {
      return { status: "recovery_required" };
    }
  }

  function readBaseline(): BaselineRevisions | null {
    const row = selectRevisions.get() as BaselineRevisions | undefined;
    if (!row || !Number.isSafeInteger(row.policyRev) || !Number.isSafeInteger(row.accessCommitRev) ||
        !Number.isSafeInteger(row.catalogRev) || !Number.isSafeInteger(row.templateRev)) {
      return null;
    }
    return row;
  }

  function replay(input: { operationId: string; actor: string; requestDigest: string }): WalWriteReplayOutcome {
    const { operationId, actor, requestDigest } = input;
    if (!isIdentifier(operationId)) return { status: "missing" };
    try {
      const row = selectOperation.get(operationId) as OperationRow | undefined;
      if (!row) return { status: "missing" };
      if (row.actor !== actor) return { status: "actor_mismatch" };
      if (row.request_digest !== requestDigest) return { status: "payload_mismatch" };
      const receipt = readWalOperationReceipt(db, operationId);
      if (receipt.kind === "missing" || receipt.claimActor !== actor || receipt.kind === "inconsistent") {
        return { status: "recovery_required" };
      }
      if (receipt.kind !== "committed") return { status: receipt.kind };
      return {
        status: "committed",
        receipt: { operationId, policyRev: receipt.policyRev, persisted: true, runtimeAck: receipt.runtimeAck }
      };
    } catch {
      return { status: "recovery_required" };
    }
  }

  function replayResult(authorization: WalWriteAuthorization, operation: WalWriteOperation): WalWriteOutcome {
    const { operationId, requestDigest } = operation;
    const result = replay({ operationId, requestDigest, actor: authorization.actor });
    switch (result.status) {
      case "committed":
        return { status: "replayed", operationId, receipt: result.receipt };
      case "claimed":
        return { status: "in_progress", operationId };
      case "not_committed":
        return { status: "not_committed", operationId, reason: "operation_already_not_committed" };
      case "actor_mismatch":
      case "payload_mismatch":
        return refuse(operationId, "conflict");
      default:
        return { status: "recovery_required", operationId };
    }
  }

  async function submit(authorization: WalWriteAuthorization, operation: WalWriteOperation): Promise<WalWriteOutcome> {
    const submitPhaseStarted = performance.now();
    let snapshotMs = 0;
    let prepareMs = 0;
    let projectedDigestMs = 0;
    let analyzeMs = 0;
    let commitMs = 0;
    if (!authorization || !isIdentifier(authorization.actor) || typeof authorization.actorIsOwner !== "boolean") {
      const id = (operation as { operationId?: unknown } | undefined)?.operationId;
      return refuse(typeof id === "string" ? id : "", "invalid_input");
    }
    const operationId = typeof operation?.operationId === "string" ? operation.operationId : "";
    const envelope = envelopeRefusalReason(operation);
    if (envelope !== null) return refuse(operationId, envelope);

    let snapshot: SnapshotRead;
    const snapshotStarted = performance.now();
    try {
      snapshot = db.transaction((): SnapshotRead => {
        const migration = selectMigration.pluck().get() as string | undefined;
        if (migration === undefined) return { kind: "refuse", reason: "authority_unverified" };
        if (migration !== "completed") return { kind: "refuse", reason: "migration_not_completed" };
        const baseline = readBaseline();
        if (!baseline) return { kind: "refuse", reason: "authority_unverified" };
        const prior = selectOperation.get(operationId) as OperationRow | undefined;
        if (prior) return { kind: "prior" };
        const baselineKey = `${baseline.policyRev}:${baseline.accessCommitRev}:${baseline.catalogRev}:${baseline.templateRev}`;
        let cached = baselineDocumentCache.get(baselineKey);
        if (!cached) {
          const document = readWalAccessDocument(db);
          cached = { document, digest: canonicalAccessDocumentDigest(document) };
          rememberBaselineDocument(baselineKey, cached);
        }
        const { document, digest } = cached;
        if (selectRecovery.get()) return { kind: "refuse", reason: "access_recovery_required" };
        if (digest !== operation.baselineDigest) return { kind: "refuse", reason: "stale_baseline" };
        return { kind: "ok", baseline, document, digest };
      })();
    } catch {
      return refuse(operationId, "authority_unverified");
    }
    snapshotMs = performance.now() - snapshotStarted;
    if (snapshot.kind === "refuse") return refuse(operationId, snapshot.reason);
    if (snapshot.kind === "prior") return replayResult(authorization, operation);

    if (unresolvedCommittedGuardCutoff(db)) {
      return { status: "not_committed", operationId, reason: "GUARD_CUTOFF_PENDING" };
    }
    const { baseline } = snapshot;
    const jointInput = {
      operationId,
      actor: authorization.actor,
      actorIsOwner: authorization.actorIsOwner,
      requestDigest: operation.requestDigest,
      expected: baseline,
      deps: operation.deps,
      roles: operation.changes.roles ?? [],
      agents: operation.changes.agents ?? [],
      tokens: operation.changes.tokens ?? []
    };
    const prepareStarted = performance.now();
    const prepared = prepareWalJointRows(connection, jointInput);
    prepareMs = performance.now() - prepareStarted;
    if (prepared.status === "refused") return refuse(operationId, prepared.reason, prepared.detail);

    let candidateDigest: string;
    const projectedDigestStarted = performance.now();
    try {
      candidateDigest = canonicalAccessDocumentDigest(prepared.projectedDocument);
    } catch {
      return refuse(operationId, "post_state_digest_unverified");
    }
    projectedDigestMs = performance.now() - projectedDigestStarted;
    if (operation.expectedResultDigest !== undefined && operation.expectedResultDigest !== candidateDigest) {
      return refuse(operationId, "result_digest_mismatch");
    }
    let delegated: DelegatedReceipt | undefined;
    if (operation.delegated !== undefined) {
      const parsed = delegatedReceipt.safeParse(operation.delegated);
      const tokens = jointInput.tokens;
      if (!parsed.success || !authorization.actor.startsWith("mcp:") || authorization.actorIsOwner ||
          jointInput.roles.length || jointInput.agents.length !== 1 ||
          jointInput.agents[0].agentId !== parsed.data.target || jointInput.agents[0].op !== "upsert" ||
          (["issue", "renew", "revoke"].includes(parsed.data.action)
            ? tokens.length !== 1 || tokens[0].op !== parsed.data.action || !parsed.data.token
            : tokens.length !== 0 || parsed.data.token !== undefined)) return refuse(operationId, "invalid_input");
      delegated = parsed.data;
    }
    const change = { ...prepared.change, accessConfigDigest: candidateDigest, delegated };
    const analyzeStarted = performance.now();
    const analysis = await ports.analyzeNarrowing({ before: snapshot.document, after: prepared.projectedDocument })
      .catch((): WalNarrowingGuardContent => FAIL_CLOSED_ALL_UNVERIFIED);
    analyzeMs = performance.now() - analyzeStarted;
    const content = guardContentContracts(analysis) ? analysis : null;
    const guard = content === null ? undefined : buildNarrowingGuard({
      operationId,
      writerGeneration: operation.writerGeneration,
      versionRef: snapshot.digest,
      policyRef: candidateDigest,
      guard: content
    });
    // The guard must survive the identity re-check inside `wal-guard-authority.ts`.
    if (guard && !parseNarrowingGuardFromSummary({ [AWL_GUARD_SUMMARY_KEY]: guard })) {
      return refuse(operationId, "invalid_input");
    }

    const commitStarted = performance.now();
    const result = await commitGuardedWalChange(connection, change, guard, ports.dataPlane);
    commitMs = performance.now() - commitStarted;
    if (result.status === "claim_refused") {
      return replayResult(authorization, operation);
    }
    if (result.status === "not_committed") {
      return { status: "not_committed", operationId, reason: result.reason };
    }
    if (result.status === "recovery_required") {
      return { status: "recovery_required", operationId, ...(result.receipt ? { receipt: result.receipt } : {}) };
    }
    if (process.env.LUCY_UAT_PHASE_LOGS === "1") {
      console.log(
        `[wal][submit] op=${operationId} totalMs=${Math.round(performance.now() - submitPhaseStarted)} snapshotMs=${Math.round(snapshotMs)} prepareMs=${Math.round(prepareMs)} projectedDigestMs=${Math.round(projectedDigestMs)} analyzeMs=${Math.round(analyzeMs)} commitMs=${Math.round(commitMs)}`,
      );
    }
    return {
      status: "committed",
      operationId,
      receipt: result.receipt,
      guard: guard ?? null,
      changedRoleIds: prepared.changedRoleIds,
      changedAgentIds: prepared.changedAgentIds,
      affectedAgentIds: prepared.affectedAgentIds,
      writeGrantAgentIds: prepared.writeGrantAgentIds
    };
  }

  return { dbPath: connection.dbPath, submit, lookup, replay };
}
