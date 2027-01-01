/**
 * REQ-0171 T09 — split-WAL test profile, FULL write runtime integration.
 *
 * Scope guard for THIS slice: wire the FOUR reviewed optional route ports
 * (canonical Role / Agent / Token routes + the row-policy-template routes)
 * onto the ONE private control-writer connection + the already-integrated
 * `WalAccessWriteService` (pure candidate projection, exact receipt and
 * cutoff fencing), behind ONE more explicit opt-in
 * (`LUCY_SPLIT_WAL_WRITE_TEST=1` on top of `LUCY_SPLIT_WAL_READONLY_TEST=1`).
 * The legacy combined runtime and the narrow description-only profile
 * (`split-wal-role-write.ts`) stay byte-identical in behavior when this env
 * is absent.
 *
 * Structural guarantees kept here:
 *   - ONE writer connection is shared by the service and every port; the
 *     runtime owns it and closes it exactly once (`close()`).
 *   - Every read the ports serve is a VERIFIED `AccessDataPlaneReader`
 *     cold-proof snapshot; row-level reads join the SAME writer state and are
 *     refused on any digest/revision drift (never a stale splinter).
 *   - The route keeps request validation, authorization and the publish
 *     window; the service owns claims arbitration (SHA-256 request digest +
 *     client/server UUID operationId + exact actor), the candidate projection
 *     and the commit transaction. `actorIsOwner` arrives route-sealed from
 *     the trusted actor; the kernel re-proves every gate inside the commit.
 *   - Server-only narrowing guards: `buildNarrowingGuard` is produced inside
 *     the service; routes never mint guard bytes.
 *   - Policy activation reuses the narrow runtime's preparation pattern: cold
 *     read at the exact committed revision/deps → `commitSplitReadOnlyPolicy(raw)`
 *     → capture + digest/deps verification → private preparation file →
 *     epoch-exact UDS activation. Runtime acks mirror the durable receipt
 *     exactly; pending/unknown is reported as such, never upgraded.
 *   - Startup reconciliation settles ONLY the CURRENT revision's pending
 *     receipt (exact CURRENT or exact ACTIVATION proof) and the CURRENT
 *     revision's committed-but-unresolved narrow-guard cutoff, under the
 *     caller's bounded cadence, over the SAME writer.
 *
 * NOT here: legacy `access.yaml` reads/writes/recovery-as-authority, Ops
 * write tools enablement (`excludeWrites:true` stays — a separate task),
 * Docker/network changes.
 */

import path from "node:path";
import { createCredentialWalPort, type CredentialWalPort } from "./wal-credential-port.js";
import {
  claimReservedIssuanceForCommit,
  getTokenIssuanceForActor,
  listTokenIssuancesForActor,
  markIssuanceCommitted,
  markIssuanceRevokedByTokenHash,
  releaseUncommittedIssuanceClaim,
  reserveTokenIssuance,
  verifyIssuanceForConditionalRevoke
} from "../access-store/wal-token-issuances.js";
import { DEFAULT_TOKEN_PROTOCOLS } from "../access-store/token-protocols.js";
import { serialize } from "node:v8";
import type { YamlAccessConfig, YamlUser } from "../admin/access-config.js";
import { roleSetHasControlPlaneWriteBinding } from "../admin/req0161-first-grant.js";
import { deriveWalTokenOperationId } from "../admin/tokens.js";
import {
  resolveWidePackageOptions,
  rolesTouchAllEnabledWidePackage
} from "../admin/all-enabled-wide-package.js";
import { readConnections, resolveProjectRoot } from "../project.js";
import type {
  WalAgentPersistInput,
  WalAgentPersistResult,
  WalAgentReplayIdentity,
  WalAgentReplayOutcome,
  WalAgentRoutePort,
  WalAgentSnapshot
} from "../admin/agents.js";
import type {
  WalRoleRoutePort,
  WalRoleRouteReadResult,
  WalRoleRouteReplayIdentity,
  WalRoleRouteReplayOutcome,
  WalRoleRouteWriteCommand,
  WalRoleRouteWriteOutcome
} from "../admin/roles.js";
import type {
  WalTokenMutationOutcome,
  WalTokenMutationResult,
  WalTokenPolicyAck,
  WalTokenRoutePort,
  WalTokenSnapshot,
  WalTokenSnapshotAgent
} from "../admin/tokens.js";
import {
  analyzeAccessWriteNarrowing,
  type AccessConfigLike
} from "../proxy/authorization-barrier.js";
import {
  captureCommittedAclPreparation,
  commitSplitReadOnlyPolicy,
  computeAccessConfigDigest,
  loadSourceMap,
  resolveRoleIds
} from "../proxy/acl.js";
import { parseAccessConfigText } from "../proxy/identity.js";
import { stableWalOperationActorKey } from "../security/request-actor.js";
import { stringifySafe } from "../yaml-safe.js";
import { writeAclPreparationFile } from "../access-store/acl-preparation-file.js";
import type { WalDataPlaneActivation } from "../access-store/guarded-wal-commit.js";
import type { PolicyDependencies, PolicyRevisionNotice } from "../access-store/policy-revisions.js";
import { readWalAccessDocument } from "../access-store/wal-document.js";
import type { WalAgentChange, WalRoleChange, WalTokenChange } from "../access-store/wal-joint-rows.js";
import { openPrivateAccessReader, openPrivateAccessWriter } from "../access-store/wal-location.js";
import {
  readPendingCutoffAtRevision,
  reconcileCommittedGuardCutoff,
  recordWalRuntimeAck,
  unresolvedCommittedGuardCutoff,
  type WalRuntimeReceipt
} from "../access-store/wal-runtime-receipts.js";
import { readWalOperationReceipt } from "../access-store/wal-receipt-status.js";
import type { WalCommitBaseline } from "../access-store/wal-revision-commit.js";
import type { WalConnection } from "../access-store/wal-schema.js";
import { createWalTemplateRowsPort, type WalTemplateRowsPort } from "../access-store/wal-template-rows.js";
import {
  canonicalAccessDocumentDigest,
  createWalAccessReadService,
  createWalAccessWriteService,
  type WalAccessWriteService,
  type WalAccessWriteServicePort,
  type WalWriteOutcome
} from "../access-store/wal-write-service.js";
import type { AccessColdSnapshot, AccessDataPlaneReader } from "../access-store/types.js";
import { createUdsIpcClient } from "../ipc/uds-provider.js";
import {
  confirmCurrentWalPolicy, createAccessWriteGuardSync, createWalDataPlaneActivation, releaseSweptGuards, type GuardRef
} from "./access-guard-client.js";
import { createOperationClaimWriter, type OperationClaimWriter } from "../access-store/wal-operation-claims.js";
import type { ControlActiveConfirmation } from "./ops-authority-seam.js";
import { createCurrentWalWriteProof } from "./wal-current-write-proof.js";
import { createWalOpsDependencyRuntime, type WalOpsDependencyRuntime } from "./wal-ops-dependency-runtime.js";
import { createWalRoleCommitWorkerClient } from "./wal-role-commit-worker-client.js";
import { readPublishAuthority } from "../publish-authority.js";
import { buildWalAuthorityBinding, digestRolesAgentsAuthorityInputs } from "../admin/row-policy-authority-generation.js";

export const SPLIT_WAL_WRITE_TEST_ENV = "LUCY_SPLIT_WAL_WRITE_TEST";

/** The four reviewed route ports the full write profile wires onto the one writer. */
export type SplitWalWriteRuntimePorts = Readonly<{
  roles: WalRoleRoutePort;
  agents: WalAgentRoutePort;
  tokens: WalTokenRoutePort;
  templates: WalTemplateRowsPort;
}>;

export type SplitWalWriteRuntime = Readonly<{
  ports: SplitWalWriteRuntimePorts;
  ops?: WalOpsDependencyRuntime;
  credentialWal?: CredentialWalPort;
  /**
   * `bindControlOpsAuthority` write-profile confirmation: true only when the
   * checked markers are BOTH the exact durable committed+acked receipt with
   * no pending guard at that revision AND independently confirmed as the
   * current active revision by the data-plane UDS. Never cached, never
   * upgraded.
   */
  confirmActive: ControlActiveConfirmation;
  /**
   * One bounded reconciliation pass over the CURRENT revision: settle a
   * persisted-but-unacknowledged receipt only after an exact CURRENT or exact
   * ACTIVATION proof, then reconcile a committed guard cutoff of the same
   * revision. Resolves true when nothing is left pending.
   */
  reconcilePendingAuthority(): Promise<boolean>;
  /** Close the sole writer connection (ports borrow it and must not be used after). */
  close(): void;
}>;

export type SplitWalWriteRuntimeDeps = Readonly<{
  projectRoot?: string;
  reader: AccessDataPlaneReader;
  /** The sole control-writer connection the runtime owns and closes. */
  writer: WalConnection;
  /** Data-plane activation face (preparation is wrapped around it here). */
  activate: WalDataPlaneActivation;
  /** Compile + pin the private ACL preparation for the committed snapshot. */
  prepareCommittedPolicy: (snapshot: AccessColdSnapshot) => Promise<boolean>;
  /**
   * Independent current-UDS check for `confirmActive` + receipt settlement;
   * absent => confirmations fail closed (writes stay blocked, reads unaffected).
   */
  confirmCurrent?: (expected: { operationId: string; rev: number; version: string }) => Promise<boolean>;
}>;

type AgentRowLite = { enabled: 0 | 1; objectVersion: number; bindings: string };
type TokenRowLite = { agentId: string; issuedAt: string; expiresAt: string | null; metadata: string };

function sameDeps(left: PolicyDependencies, right: PolicyDependencies): boolean {
  return left.catalogRev === right.catalogRev && left.rowPolicyTemplateRev === right.rowPolicyTemplateRev &&
    left.sourceMapVersion === right.sourceMapVersion && left.enabledTablesDigest === right.enabledTablesDigest;
}

/** Whole-candidate digest through the EXACT path the WAL reader re-proofs after commit. */
function digestCandidateConfig(config: unknown): string {
  return computeAccessConfigDigest(parseAccessConfigText(stringifySafe(config, { lineWidth: 0 })));
}

export function createSplitWalWritePorts(deps: SplitWalWriteRuntimeDeps): SplitWalWriteRuntime {
  const { reader, writer, activate, prepareCommittedPolicy, confirmCurrent } = deps;
  const { db } = writer;
  let closed = false;
  const activeActivations = new Set<string>();
  const activeCutoffs = new Set<string>();
  // Server-side write epoch sequence for guard identity (operationId-qualified);
  // never derived from client input.
  let writerEpoch = 0;

  /** The committed WAL revision is the ONLY source of truth granted runtime effect. */
  async function activateCommittedRevision(notice: PolicyRevisionNotice): Promise<boolean> {
    const proof = await reader.loadColdProof();
    if (proof.status !== "ok" || proof.snapshot.recovery.required) return false;
    const revision = proof.snapshot.policyRevision;
    if (!revision || proof.snapshot.policyRev !== notice.newRev || revision.operationId !== notice.operationId ||
        revision.guardWatermark !== notice.guardWatermark || !sameDeps(revision.deps, notice.deps)) return false;
    try {
      if (!await prepareCommittedPolicy(proof.snapshot)) return false;
      const verified = await reader.loadColdProof();
      if (verified.status !== "ok" || verified.snapshot.recovery.required ||
          verified.snapshot.version !== proof.snapshot.version || verified.snapshot.raw !== proof.snapshot.raw) return false;
    } catch {
      return false;
    }
    return activate.activatePolicy(notice);
  }

  const activation: WalDataPlaneActivation = {
    ...activate,
    async activatePolicy(notice) {
      activeActivations.add(notice.operationId);
      try {
        return await activateCommittedRevision(notice);
      } finally {
        activeActivations.delete(notice.operationId);
      }
    },
    async confirmCutoff(guard, policyRev) {
      activeCutoffs.add(guard.operationId);
      try {
        return await activate.confirmCutoff(guard, policyRev);
      } finally {
        activeCutoffs.delete(guard.operationId);
      }
    }
  };

  const roleCommitWorker = process.env.LUCY_WAL_ROLE_COMMIT_WORKER === "1" && deps.projectRoot
    ? createWalRoleCommitWorkerClient({
        projectRoot: deps.projectRoot,
        dataPlane: activation,
        analyzeNarrowing: async ({ before, after }) =>
          (await analyzeAccessWriteNarrowing(before as AccessConfigLike, after as AccessConfigLike, {
            // REQ-0260 缺陷 B：复用启动预热（warmPreviewSourceMap）填好的
            // source map，save 路径不再全量重建。
            sourceMap: await loadSourceMap()
          })).guard
      })
    : undefined;

  const service: WalAccessWriteServicePort = roleCommitWorker
    ? {
        ...createWalAccessReadService(db, writer.dbPath),
        submit: (authorization, operation) => roleCommitWorker.submit(authorization, operation)
      }
    : createWalAccessWriteService(writer, {
        dataPlane: activation,
        async analyzeNarrowing({ before, after }) {
          const analysis = await analyzeAccessWriteNarrowing(before as AccessConfigLike, after as AccessConfigLike, {
            sourceMap: await loadSourceMap()
          });
          return analysis.guard;
        }
      });

  // ── Verified-consistent writer state ──────────────────────────────────────
  // One short read transaction over the sole writer: the authority baseline,
  // the canonical document digest re-proofed against the READER's verified
  // snapshot (any drift => undefined = fail closed), and the sealed row reads
  // the adapters need. Never a splintered mix of revisions.

  type WriterConsistentState = {
    baseline: WalCommitBaseline;
    digest: string;
    agents: Map<string, AgentRowLite>;
    tokens: Map<string, TokenRowLite>;
    tokenCounts: Map<string, number>;
    revoked: Set<string>;
  };

  function readWriterState(expected: { policyRev: number; version: string }): WriterConsistentState | undefined {
    return db.transaction((): WriterConsistentState | undefined => {
      const baseline = db.prepare(`SELECT policy_rev AS policyRev, access_commit_rev AS accessCommitRev,
        catalog_rev AS catalogRev, row_policy_template_rev AS templateRev
        FROM authority_metadata WHERE singleton = 1`).get() as WalCommitBaseline | undefined;
      if (!baseline || baseline.policyRev !== expected.policyRev) return undefined;
      const digest = canonicalAccessDocumentDigest(readWalAccessDocument(db));
      if (`wal-${baseline.policyRev}-${digest}` !== expected.version) return undefined;
      const agents = new Map<string, AgentRowLite>();
      for (const row of db.prepare("SELECT agent_id AS agentId, enabled, object_version AS objectVersion, bindings FROM agents")
        .all() as (AgentRowLite & { agentId: string })[]) {
        agents.set(row.agentId, { enabled: row.enabled, objectVersion: row.objectVersion, bindings: row.bindings });
      }
      const tokens = new Map<string, TokenRowLite>();
      const tokenCounts = new Map<string, number>();
      for (const row of db.prepare(`SELECT token_hash AS tokenHash, agent_id AS agentId, issued_at AS issuedAt,
          expires_at AS expiresAt, metadata FROM tokens`).all() as (TokenRowLite & { tokenHash: string })[]) {
        tokens.set(row.tokenHash, { agentId: row.agentId, issuedAt: row.issuedAt, expiresAt: row.expiresAt, metadata: row.metadata });
        tokenCounts.set(row.agentId, (tokenCounts.get(row.agentId) ?? 0) + 1);
      }
      const revoked = new Set<string>(
        (db.prepare("SELECT token_hash AS tokenHash FROM revoked_tokens").all() as { tokenHash: string }[]).map((row) => row.tokenHash)
      );
      return { baseline, digest, agents, tokens, tokenCounts, revoked };
    }).deferred();
  }

  async function readConsistentState(): Promise<
    | { status: "unavailable" }
    | { status: "recovery_required" }
    | { status: "ok"; snapshot: AccessColdSnapshot; state: WriterConsistentState }
  > {
    const proof = await reader.loadColdProof().catch(() => undefined);
    if (proof?.status !== "ok") return { status: "unavailable" };
    const snapshot = proof.snapshot;
    if (snapshot.recovery.required) return { status: "recovery_required" };
    if (snapshot.policyRev === undefined || !snapshot.policyRevision) return { status: "unavailable" };
    let state: WriterConsistentState | undefined;
    try {
      state = readWriterState({ policyRev: snapshot.policyRev, version: snapshot.version });
    } catch {
      return { status: "unavailable" };
    }
    return state ? { status: "ok", snapshot, state } : { status: "unavailable" };
  }

  // ── Pending-receipt + committed-cutoff reconciliation (CURRENT revision only) ──

  function readPolicyRevBaseline(): WalCommitBaseline | undefined {
    return db.prepare(`SELECT policy_rev AS policyRev, access_commit_rev AS accessCommitRev,
      catalog_rev AS catalogRev, row_policy_template_rev AS templateRev
      FROM authority_metadata WHERE singleton = 1`).get() as WalCommitBaseline | undefined;
  }

  type CurrentReceiptRow = { operationId: string; runtimeAck: number };

  function currentReceiptRow(policyRev: number): CurrentReceiptRow | undefined {
    return db.prepare(`SELECT k.operation_id AS operationId, k.runtime_ack AS runtimeAck
      FROM policy_revisions r
      JOIN idempotency_keys k ON k.operation_id = r.operation_id AND k.status = 'committed' AND k.persisted = 1
      WHERE r.policy_rev = ?`).get(policyRev) as CurrentReceiptRow | undefined;
  }

  /** Rebuild the exact activation notice for a committed revision from its durable rows (never the candidate). */
  function currentRevisionNotice(policyRev: number, operationId: string): PolicyRevisionNotice | undefined {
    const row = db.prepare(`SELECT operation_id AS operationId, base_rev AS baseRev, policy_rev AS newRev,
        catalog_rev AS catalogRev, row_policy_template_rev AS rowPolicyTemplateRev,
        source_map_version AS sourceMapVersion, enabled_tables_digest AS enabledTablesDigest,
        guard_watermark AS guardWatermark, changed_role_ids AS changedRoleIds, changed_agent_ids AS changedAgentIds
      FROM policy_revisions WHERE policy_rev = ?`).get(policyRev) as {
        operationId: string; baseRev: number; newRev: number; catalogRev: number; rowPolicyTemplateRev: number;
        sourceMapVersion: string; enabledTablesDigest: string; guardWatermark: number;
        changedRoleIds: string; changedAgentIds: string;
      } | undefined;
    if (!row || row.operationId !== operationId || row.baseRev !== policyRev - 1 || row.newRev !== policyRev) {
      return undefined;
    }
    let changedRoleIds: string[];
    let changedAgentIds: string[];
    try {
      changedRoleIds = JSON.parse(row.changedRoleIds) as string[];
      changedAgentIds = JSON.parse(row.changedAgentIds) as string[];
    } catch {
      return undefined;
    }
    if (!Array.isArray(changedRoleIds) || !Array.isArray(changedAgentIds)) return undefined;
    return {
      operationId, baseRev: row.baseRev, newRev: row.newRev, changedRoleIds, changedAgentIds,
      deps: {
        catalogRev: row.catalogRev, sourceMapVersion: row.sourceMapVersion,
        enabledTablesDigest: row.enabledTablesDigest, rowPolicyTemplateRev: row.rowPolicyTemplateRev
      },
      guardWatermark: row.guardWatermark
    };
  }

  /**
   * One exact settlement attempt for the CURRENT revision's
   * persisted-but-unacknowledged receipt: the durable ack may only advance
   * after an exact CURRENT proof or an exact ACTIVATION proof. A receipt
   * never reaches back to an older revision.
   */
  async function settlePendingCurrentRevision(): Promise<"none" | "unproved" | "settled"> {
    const baseline = readPolicyRevBaseline();
    if (!baseline || baseline.policyRev <= 0) return "none";
    const pending = currentReceiptRow(baseline.policyRev);
    if (!pending || pending.runtimeAck === 1) return "none";
    if (activeActivations.has(pending.operationId)) return "unproved";
    const proof = await reader.loadColdProof().catch(() => undefined);
    if (proof?.status !== "ok" || proof.snapshot.recovery.required) return "unproved";
    const snapshot = proof.snapshot;
    if (snapshot.policyRev !== baseline.policyRev || snapshot.policyRevision?.operationId !== pending.operationId) {
      return "unproved";
    }
    let proved = false;
    if (confirmCurrent) {
      proved = await confirmCurrent({
        operationId: pending.operationId, rev: baseline.policyRev, version: snapshot.version
      }).catch(() => false);
    }
    if (!proved) {
      const notice = currentRevisionNotice(baseline.policyRev, pending.operationId);
      if (notice) proved = await activateCommittedRevision(notice).catch(() => false);
    }
    if (!proved) return "unproved";
    return recordWalRuntimeAck(db, { operationId: pending.operationId, activePolicyRev: baseline.policyRev })
      ? "settled" : "unproved";
  }

  /** Reconcile the CURRENT revision's committed-but-unresolved narrow-guard cutoff (exact identity only). */
  async function settlePendingCutoff(): Promise<boolean> {
    const pending = unresolvedCommittedGuardCutoff(db);
    if (!pending) return true;
    if (activeCutoffs.has(pending.operationId)) return false;
    const currentRev = readPolicyRevBaseline()?.policyRev;
    if (pending.policyRev !== currentRev || currentRev === undefined) return false;
    const outcome = await reconcileCommittedGuardCutoff(db, {
      operationId: pending.operationId, writerGeneration: pending.writerGeneration, activePolicyRev: currentRev
    }, activation).catch(() => undefined);
    return outcome !== null && outcome !== undefined &&
      (outcome.status === "released" || outcome.status === "reconciled" || outcome.status === "not_pending");
  }

  // ── Outcome mapping shared by the object adapters ─────────────────────────

  const writeUnavailable = {
    statusCode: 503,
    code: "ACCESS_GUARD_SYNC_UNAVAILABLE",
    message: "配置写入暂不可用，请在服务恢复后重试。"
  } as const;

  /** The WAL-owned `wal-<policyRev>-<digest>` version of a just-committed revision, re-proofed fresh. */
  async function committedVersion(receipt: WalRuntimeReceipt): Promise<string | undefined> {
    const proof = await reader.loadColdProof().catch(() => undefined);
    if (proof?.status !== "ok" || proof.snapshot.recovery.required) return undefined;
    return proof.snapshot.policyRev === receipt.policyRev ? proof.snapshot.version : undefined;
  }

  // ── Role route port ───────────────────────────────────────────────────────

  async function mapRoleWriteOutcome(
    operationId: string,
    outcome: WalWriteOutcome,
    committedCandidateDigest: string
  ): Promise<WalRoleRouteWriteOutcome> {
    switch (outcome.status) {
      case "committed":
        // The service refused a projection/candidate digest mismatch before
        // claiming, so the WAL-owned version binds the verified candidate
        // digest exactly; runtimeAck mirrors the durable receipt, never upgraded.
        return {
          kind: "committed",
          operationId,
          policyRev: outcome.receipt.policyRev,
          version: `wal-${outcome.receipt.policyRev}-${committedCandidateDigest}`,
          runtimeAck: outcome.receipt.runtimeAck
        };
      case "replayed":
        return {
          kind: "replayed",
          operationId,
          policyRev: outcome.receipt.policyRev,
          runtimeAck: outcome.receipt.runtimeAck,
          receipt: outcome.receipt
        };
      case "in_progress":
        return { kind: "claim_refused", code: "OPERATION_IN_PROGRESS" };
      case "refused":
        switch (outcome.reason) {
          case "stale_baseline":
          case "dependencies_changed":
            return { kind: "version_conflict" };
          case "object_version_changed":
          case "unresolved_reference":
            return { kind: "object_conflict", roleId: "" };
          case "result_digest_mismatch":
          case "post_state_digest_unverified":
          case "authority_unverified":
          case "migration_not_completed":
          case "open_transaction":
          case "invalid_input":
            return { kind: "authority_unavailable" };
          case "forbidden":
            return { kind: "not_committed", operationId, reason: "FORBIDDEN" };
          case "joint_commit_rejected":
            return { kind: "not_committed", operationId, reason: "JOINT_COMMIT_REJECTED" };
          case "access_recovery_required":
            return { kind: "recovery_required" };
          case "conflict":
            return { kind: "claim_refused", code: "OPERATION_CONFLICT" };
        }
        return { kind: "authority_unavailable" };
      case "not_committed":
        if (outcome.reason === "RUNTIME_ACK_PENDING" || outcome.reason === "GUARD_CUTOFF_PENDING") {
          return { kind: "runtime_confirmation_pending" };
        }
        if (outcome.reason === "operation_already_not_committed") {
          return { kind: "claim_refused", code: "OPERATION_NOT_COMMITTED" };
        }
        return { kind: "not_committed", operationId: outcome.operationId, reason: outcome.reason };
      case "recovery_required":
        return { kind: "recovery_required" };
    }
  }

  const roles: WalRoleRoutePort = {
    async readPermissionAuthority(baseline) {
      if (!deps.projectRoot) return null;
      const read = await reader.loadColdProof();
      if (read.status !== "ok" || read.snapshot.recovery.required || read.snapshot.guards.length > 0 ||
          read.snapshot.version !== baseline.version || read.snapshot.policyRev !== baseline.policyRev ||
          !read.snapshot.policyRevision) return null;
      if (!(await confirmActive({ version: baseline.version, policyRev: baseline.policyRev,
        operationId: read.snapshot.policyRevision.operationId }))) return null;
      const publish = await readPublishAuthority(deps.projectRoot);
      if (publish.state !== "proven") return null;
      const current = await reader.loadColdProof();
      if (current.status !== "ok" || current.snapshot.recovery.required || current.snapshot.guards.length > 0 ||
          current.snapshot.version !== baseline.version || current.snapshot.policyRev !== baseline.policyRev ||
          !current.snapshot.policyRevision) return null;
      const currentDeps = current.snapshot.policyRevision.deps;
      return buildWalAuthorityBinding({
        policyRev: current.snapshot.policyRev,
        rowPolicyTemplateRev: currentDeps.rowPolicyTemplateRev,
        catalogRev: currentDeps.catalogRev,
        publishGeneration: publish.generation,
        enabledTablesDigest: currentDeps.enabledTablesDigest,
        rolesAgentsDigest: digestRolesAgentsAuthorityInputs(current.snapshot.config)
      });
    },
    async readSnapshot(): Promise<WalRoleRouteReadResult> {
      const proof = await reader.loadColdProof().catch(() => undefined);
      if (proof?.status !== "ok") return { status: "unavailable" };
      const snapshot = proof.snapshot;
      if (snapshot.recovery.required) return { status: "recovery_required" };
      if (snapshot.policyRev === undefined || !snapshot.policyRevision) return { status: "unavailable" };
      return {
        status: "ok",
        snapshot: {
          config: snapshot.config,
          raw: snapshot.raw,
          version: snapshot.version,
          mtimeMs: snapshot.mtimeMs,
          policyRev: snapshot.policyRev,
          deps: snapshot.policyRevision.deps
        }
      };
    },

    async replayRoleWrite(identity: WalRoleRouteReplayIdentity): Promise<WalRoleRouteReplayOutcome> {
      let replayed: ReturnType<WalAccessWriteService["replay"]>;
      try {
        replayed = service.replay(identity);
      } catch {
        return { kind: "recovery_required" };
      }
      switch (replayed.status) {
        case "missing":
          return { kind: "none" };
        case "committed":
          return {
            kind: "replayed",
            operationId: identity.operationId,
            policyRev: replayed.receipt.policyRev,
            runtimeAck: replayed.receipt.runtimeAck,
            receipt: replayed.receipt
          };
        case "claimed":
          return { kind: "in_progress" };
        case "not_committed":
          return { kind: "not_committed" };
        case "actor_mismatch":
          return { kind: "actor_mismatch" };
        case "payload_mismatch":
          return { kind: "payload_mismatch" };
        case "recovery_required":
          return { kind: "recovery_required" };
      }
    },

    async commitRoleWrite(command: WalRoleRouteWriteCommand): Promise<WalRoleRouteWriteOutcome> {
      const { operationId } = command;
      const commitPhaseStarted = performance.now();
      let replayMs = 0;
      let digestMs = 0;
      let consistentReadMs = 0;
      let submitMs = 0;
      const replayStarted = performance.now();
      const replay = await roles.replayRoleWrite(command);
      replayMs = performance.now() - replayStarted;
      switch (replay.kind) {
        case "replayed": return replay;
        case "in_progress": return { kind: "claim_refused", code: "OPERATION_IN_PROGRESS" };
        case "not_committed": return { kind: "claim_refused", code: "OPERATION_NOT_COMMITTED" };
        case "actor_mismatch":
        case "payload_mismatch": return { kind: "claim_refused", code: "OPERATION_CONFLICT" };
        case "recovery_required": return { kind: "recovery_required" };
      }
      // Whole-candidate digest compare, computed server-side and refused BEFORE
      // any claim: the service must never trust the caller beyond the reviewed seam.
      let expectedCandidateDigest: string;
      const digestStarted = performance.now();
      try {
        expectedCandidateDigest = digestCandidateConfig(command.candidateConfig);
      } catch {
        return { kind: "authority_unavailable" };
      }
      digestMs = performance.now() - digestStarted;
      if (expectedCandidateDigest !== command.candidateAccessDigest) {
        return { kind: "not_committed", operationId, reason: "CANDIDATE_DIGEST_MISMATCH" };
      }
      const consistentStarted = performance.now();
      const consistent = await readConsistentState();
      consistentReadMs = performance.now() - consistentStarted;
      if (consistent.status === "recovery_required") return { kind: "recovery_required" };
      if (consistent.status !== "ok") return { kind: "authority_unavailable" };
      const { snapshot, state } = consistent;
      // Exact CAS on the route's fresh-window identity (version + writer generation + deps).
      if (snapshot.version !== command.expectedVersion || snapshot.policyRev !== command.expectedPolicyRev) {
        return { kind: "version_conflict" };
      }
      if (!sameDeps(snapshot.policyRevision!.deps, command.expectedDeps)) return { kind: "version_conflict" };

      // Lock the fresh Role row + object row version for the exact change shape.
      let change: WalRoleChange;
      if (command.kind === "create" || command.kind === "copy") {
        if (!command.changedRole || command.previousRole !== undefined) {
          return { kind: "not_committed", operationId, reason: "INVALID_ROLE_UPDATE_CANDIDATE" };
        }
        change = {
          op: "upsert",
          roleId: command.roleId,
          expectVersion: null,
          enabled: true,
          spec: command.changedRole as Record<string, unknown>
        };
      } else {
        if (!command.previousRole || (command.kind === "patch") !== (command.changedRole !== undefined)) {
          return { kind: "not_committed", operationId, reason: "INVALID_ROLE_UPDATE_CANDIDATE" };
        }
        const row = db.prepare("SELECT object_version AS objectVersion, enabled FROM roles WHERE role_id = ?")
          .get(command.roleId) as { objectVersion: number; enabled: 0 | 1 } | undefined;
        if (!row) return { kind: "object_conflict", roleId: command.roleId };
        change = command.kind === "patch"
          ? {
              op: "upsert",
              roleId: command.roleId,
              expectVersion: row.objectVersion,
              enabled: row.enabled === 1,
              spec: command.changedRole as unknown as Record<string, unknown>
            }
          : { op: "delete", roleId: command.roleId, expectVersion: row.objectVersion };
      }

      const submitStarted = performance.now();
      const authorization = { actor: command.actor, actorIsOwner: command.actorIsOwner };
      const operation = {
        operationId,
        requestDigest: command.requestDigest,
        writerGeneration: ++writerEpoch,
        baselineDigest: state.digest,
        expectedResultDigest: command.candidateAccessDigest,
        deps: snapshot.policyRevision!.deps,
        changes: { roles: [change] }
      };
      const outcome = roleCommitWorker
        ? await roleCommitWorker.submit(authorization, operation)
        : await service.submit(authorization, operation);
      submitMs = performance.now() - submitStarted;
      if (process.env.LUCY_UAT_PHASE_LOGS === "1") {
        console.log(
          `[wal][commit-role] role=${command.roleId} totalMs=${Math.round(performance.now() - commitPhaseStarted)} replayMs=${Math.round(replayMs)} digestMs=${Math.round(digestMs)} readMs=${Math.round(consistentReadMs)} submitMs=${Math.round(submitMs)} kind=${command.kind}`,
        );
      }
      return mapRoleWriteOutcome(operationId, outcome, command.candidateAccessDigest);
    }
  };

  // ── Agent route port ──────────────────────────────────────────────────────

  type AgentRefusalKind = "unavailable" | "recovery" | "version_conflict" | "object_conflict" |
    "owner_required" | "joint_rejected" | "pending";

  function agentRefused(kind: AgentRefusalKind, operationId?: string): WalAgentPersistResult {
    const echo = operationId ? { operationId } : {};
    switch (kind) {
      case "version_conflict":
        return {
          status: "refused",
          ...echo,
          statusCode: 409,
          code: "VERSION_CONFLICT",
          message: "yaml has been modified by another source, please refresh"
        };
      case "object_conflict":
        return {
          status: "refused",
          ...echo,
          statusCode: 409,
          code: "OBJECT_VERSION_CHANGED",
          message: "目标凭据或代理状态已变化，请重新读取、重新预览后重试"
        };
      case "owner_required":
        return {
          status: "refused",
          ...echo,
          statusCode: 403,
          code: "OWNER_REQUIRED",
          message: "仅所有者可管理委托与控制面授权"
        };
      case "joint_rejected":
        return {
          status: "refused",
          ...echo,
          statusCode: 409,
          code: "JOINT_COMMIT_REJECTED",
          message: "首次授予控制面写授权要求该 Agent 的历史凭据已全部持久吊销"
        };
      case "pending":
        return {
          status: "refused",
          ...echo,
          statusCode: 503,
          code: "RUNTIME_CONFIRMATION_PENDING",
          message: "上一笔保存结果待确认，请稍后重试。"
        };
      case "recovery":
        return {
          status: "refused",
          ...echo,
          statusCode: 503,
          code: "ACCESS_RECOVERY_REQUIRED",
          message: "访问控制配置处于待恢复状态，请先完成恢复核验后重试。"
        };
      case "unavailable":
        return { status: "refused", ...writeUnavailable, ...echo };
    }
  }

  /** Replace-by-id preserving position; append when absent (`mergeConfigWithAgent` parity). */
  function mergeUsersPreservingOrder(users: readonly YamlUser[], agent: YamlUser): YamlUser[] {
    const index = users.findIndex((user) => user.id === agent.id);
    if (index < 0) return [...users, agent];
    const next = [...users];
    next[index] = agent;
    return next;
  }

  const agents: WalAgentRoutePort = {
    async readSnapshot(): Promise<WalAgentSnapshot | null> {
      const proof = await reader.loadColdProof().catch(() => undefined);
      if (proof?.status !== "ok" || proof.snapshot.recovery.required) return null;
      const { config, raw, version } = proof.snapshot;
      return { config, raw, version };
    },

    async replayAgentWrite(identity: WalAgentReplayIdentity): Promise<WalAgentReplayOutcome> {
      let replayed: ReturnType<WalAccessWriteService["replay"]>;
      try {
        replayed = service.replay(identity);
      } catch {
        return { kind: "recovery_required" };
      }
      switch (replayed.status) {
        case "missing":
          return { kind: "none" };
        case "committed":
          return {
            kind: "replayed",
            operationId: identity.operationId,
            policyRev: replayed.receipt.policyRev,
            runtimeAck: replayed.receipt.runtimeAck,
            receipt: replayed.receipt
          };
        case "claimed":
          return { kind: "in_progress" };
        case "not_committed":
          return { kind: "not_committed" };
        case "actor_mismatch":
          return { kind: "actor_mismatch" };
        case "payload_mismatch":
          return { kind: "payload_mismatch" };
        case "recovery_required":
          return { kind: "recovery_required" };
      }
    },

    async persistValidatedCandidate(input: WalAgentPersistInput): Promise<WalAgentPersistResult> {
      const { expectedSnapshot, actor, audit, agent, revokeTokens } = input;
      const operationActor = stableWalOperationActorKey(actor);
      const actorIsOwner = actor.role === "owner";
      // 经验证的原 operationId（客户端 UUID 或服务器 UUID）+ 按原请求固定
      // scope/对象的规范请求摘要由路由给出；legacy 审计幂等键绝不进入认领核。
      const requestDigest = input.requestDigest;
      const operationId = input.operationId;

      // Exact durable replay arbitration BEFORE any state-dependent building:
      // a retried delete finds its revocations already drained, so only the
      // claims kernel can honestly answer it.
      try {
        const prior = service.replay({ operationId, actor: operationActor, requestDigest });
        if (prior.status === "committed") {
          return { status: "replayed", operationId, policyRev: prior.receipt.policyRev, runtimeAck: prior.receipt.runtimeAck };
        }
        if (prior.status === "actor_mismatch" || prior.status === "payload_mismatch") {
          return { status: "refused", operationId, statusCode: 409, code: "OPERATION_CONFLICT", message: "操作标识冲突，请更换 operationId 重试。" };
        } else if (prior.status === "claimed") {
          return { status: "refused", operationId, statusCode: 409, code: "OPERATION_IN_PROGRESS", message: "相同请求正在处理中，请稍后查询结果。" };
        } else if (prior.status === "not_committed") {
          return { status: "refused", operationId, statusCode: 409, code: "OPERATION_NOT_COMMITTED", message: "该 operationId 此前的提交未生效，请使用新的 operationId 重试。" };
        } else if (prior.status === "recovery_required") {
          return agentRefused("recovery", operationId);
        }
      } catch {
        return agentRefused("unavailable", operationId);
      }

      const consistent = await readConsistentState();
      if (consistent.status === "recovery_required") return agentRefused("recovery", operationId);
      if (consistent.status !== "ok") return agentRefused("unavailable", operationId);
      const { snapshot, state } = consistent;
      if (snapshot.version !== expectedSnapshot.version || snapshot.raw !== expectedSnapshot.raw) {
        return agentRefused("version_conflict", operationId);
      }
      const deps = snapshot.policyRevision!.deps;
      const baselineUsers = expectedSnapshot.config.users ?? [];

      let receipt: WalRuntimeReceipt;
      // Convert the validated candidate into the exact sealed row change,
      // preserving ordinal position and joining every Token revocation.
      let agentChange: WalAgentChange;
      const tokenChanges: WalTokenChange[] = [];
      if (agent !== null) {
        const { id, enabled, tokens: _tokens, ...rest } = agent;
        const existingIndex = baselineUsers.findIndex((user) => user.id === id);
        const ordinal = existingIndex >= 0 ? existingIndex : baselineUsers.length;
        const priorRow = state.agents.get(id);
        agentChange = {
          op: "upsert",
          agentId: id,
          expectVersion: priorRow ? priorRow.objectVersion : null,
          enabled: enabled !== false,
          bindings: { ...rest, ordinal }
        };
      } else {
        const targetId = audit.targetId;
        const priorRow = typeof targetId === "string" ? state.agents.get(targetId) : undefined;
        if (!targetId || !priorRow) return agentRefused("object_conflict", operationId);
        agentChange = { op: "delete", agentId: targetId, expectVersion: priorRow.objectVersion };
        for (const revocation of revokeTokens) {
          const tokenRow = state.tokens.get(revocation.tokenHash);
          if (!tokenRow) return agentRefused("object_conflict", operationId);
          tokenChanges.push({
            op: "revoke",
            tokenHash: revocation.tokenHash,
            expect: { agentId: tokenRow.agentId, issuedAt: tokenRow.issuedAt, expiresAt: tokenRow.expiresAt },
            reason: revocation.reason
          });
        }
      }

      // Whole-candidate digest compare against the service's own projection:
      // the resulting document MUST be byte-faithful to what the route validated.
      const candidateConfig: YamlAccessConfig = agent !== null
        ? { ...expectedSnapshot.config, users: mergeUsersPreservingOrder(baselineUsers, agent) }
        : { ...expectedSnapshot.config, users: baselineUsers.filter((user) => user.id !== audit.targetId) };
      let candidateDigest: string;
      try {
        candidateDigest = digestCandidateConfig(candidateConfig);
      } catch {
        return agentRefused("unavailable", operationId);
      }

      const outcome = await service.submit(
        { actor: operationActor, actorIsOwner },
        {
          operationId,
          requestDigest,
          writerGeneration: ++writerEpoch,
          baselineDigest: state.digest,
          expectedResultDigest: candidateDigest,
          deps,
          changes: { agents: [agentChange], tokens: tokenChanges }
        }
      );
      switch (outcome.status) {
        case "replayed":
          return { status: "replayed", operationId, policyRev: outcome.receipt.policyRev, runtimeAck: outcome.receipt.runtimeAck };
        case "committed":
          receipt = outcome.receipt;
          break;
        case "in_progress":
          return { status: "refused", operationId, statusCode: 409, code: "OPERATION_IN_PROGRESS", message: "相同请求正在处理中，请稍后查询结果。" };
        case "refused":
          switch (outcome.reason) {
            case "stale_baseline":
            case "dependencies_changed":
            case "result_digest_mismatch":
              return agentRefused("version_conflict", operationId);
            case "object_version_changed":
            case "unresolved_reference":
              return agentRefused("object_conflict", operationId);
            case "forbidden":
              return agentRefused("owner_required", operationId);
            case "joint_commit_rejected":
              return agentRefused("joint_rejected", operationId);
            case "access_recovery_required":
              return agentRefused("recovery", operationId);
            case "conflict":
              return { status: "refused", operationId, statusCode: 409, code: "OPERATION_CONFLICT", message: "操作标识冲突，请更换 operationId 重试。" };
            default:
              return agentRefused("unavailable", operationId);
          }
        case "not_committed":
          if (outcome.reason === "RUNTIME_ACK_PENDING" || outcome.reason === "GUARD_CUTOFF_PENDING") {
            return agentRefused("pending", operationId);
          }
          return agentRefused("unavailable", operationId);
        case "recovery_required":
          return agentRefused("recovery", operationId);
      }

      // Verified post-commit head: binds the response version; the receipt's
      // runtimeAck is mirrored, never upgraded.
      const head = await reader.loadColdProof().catch(() => undefined);
      const post = head?.status === "ok" && !head.snapshot.recovery.required &&
        head.snapshot.policyRev === receipt.policyRev
        ? head.snapshot
        : undefined;
      if (!post) return agentRefused("unavailable", operationId);
      return {
        status: "committed",
        operationId,
        snapshot: { config: post.config, raw: post.raw, version: post.version },
        policyVersion: post.version,
        policyRuntimeAck: receipt.runtimeAck,
        runtimeAck: receipt.runtimeAck
      };
    }
  };

  // ── Token route port ──────────────────────────────────────────────────────

  const tokens: WalTokenRoutePort = {
    async readSnapshot(): Promise<WalTokenSnapshot | null> {
      const consistent = await readConsistentState();
      if (consistent.status !== "ok") return null;
      const { snapshot, state } = consistent;
      const config = snapshot.config;
      // REQ-0170 SC-06 — 业务连接发现失败不得落成 `[]` 再去做等价宽包判定
      // （空集会把「盖全业务连接」的等价宽包误判为非宽包）。fail-closed：整份
      // Token 快照不可用 → 路由 503，而不是放行 Ops。
      const wideOptions = await resolveWidePackageOptions(async () => {
        // RWD-FUP-09: prefer the runtime's bound project root (tests / split
        // stacks) so a missing gitignored workspace ktx.yaml cannot 503 Token reads.
        const projectRoot = deps.projectRoot ?? await resolveProjectRoot();
        return readConnections(projectRoot);
      });
      if (!wideOptions.ok) return null;
      const widePackageOptions = wideOptions.options;
      const agentsOut: WalTokenSnapshotAgent[] = [];
      for (const user of config.users ?? []) {
        const row = state.agents.get(user.id);
        if (!row) return null;
        const resolved = resolveRoleIds(user);
        const roleIds = resolved.ok ? resolved.roleIds : [];
        agentsOut.push({
          id: user.id,
          name: user.name ?? user.id,
          enabled: user.enabled !== false,
          roles: roleIds,
          ...(user.delegated_from ? { delegated_from: user.delegated_from } : {}),
          // §5.2.1 unified write predicate over the verified projection
          // (disabled roles are projection-excluded, mirroring the kernel's view).
          holdsWaveAWrite: roleIds.length > 0
            ? roleSetHasControlPlaneWriteBinding(config, roleIds)
            : false,
          holdsAllEnabledWide: roleIds.length > 0
            ? rolesTouchAllEnabledWidePackage(config.roles, roleIds, widePackageOptions)
            : false,
          objectVersion: row.objectVersion,
          tokens: (user.tokens ?? []).map((token) => {
            const rawProtocols = (token as { protocols?: readonly ("mcp" | "data_api")[] }).protocols;
            const corrupted = Boolean((token as { protocols_corrupted?: boolean }).protocols_corrupted);
            return {
              hash: token.hash,
              label: token.label,
              created: token.created,
              expires_at: token.expires_at ?? null,
              token_hint: token.token_hint ?? null,
              device_name: token.device_name ?? null,
              protocols: corrupted ? [] : (rawProtocols && rawProtocols.length > 0 ? [...rawProtocols] : [...DEFAULT_TOKEN_PROTOCOLS]),
              ...(corrupted ? { protocols_corrupted: true } : {}),
              durablyRevoked: state.revoked.has(token.hash)
            };
          })
        });
      }
      return { agents: agentsOut };
    },

    async mutateToken(mutation): Promise<WalTokenMutationOutcome> {
      const agentId = mutation.change.op === "issue" ? mutation.change.agentId : mutation.change.expect.agentId;
      let operationId = mutation.operationId;

      // Exact durable replay arbitration BEFORE the Agent-CAS seal: a replayed
      // commit already moved the object version, so only the claims kernel's
      // (operationId, actor, requestDigest) triple may answer it.
      let durableReplay: WalRuntimeReceipt | undefined;
      try {
        const replay = () => service.replay({
          operationId, actor: mutation.actor, requestDigest: mutation.requestDigest
        });
        let prior = replay();
        // A proven rollback keeps its original receipt. Retrying the same
        // credential action must still work even when the Agent version did not move.
        for (let attempt = 1; prior.status === "not_committed"; attempt += 1) {
          operationId = deriveWalTokenOperationId(`lucy-admin-tokens-retry\n${mutation.operationId}\n${attempt}`);
          prior = replay();
        }
        if (prior.status === "committed") durableReplay = prior.receipt;
        else if (prior.status === "actor_mismatch" || prior.status === "payload_mismatch") {
          return { status: "conflict", reason: "forbidden" };
        } else if (prior.status === "claimed") {
          return { status: "unavailable", reason: "OPERATION_IN_PROGRESS", operationId };
        } else if (prior.status === "recovery_required") {
          return { status: "unavailable", reason: "ACCESS_RECOVERY_REQUIRED", operationId };
        }
      } catch {
        return { status: "unavailable", reason: "wal_port_error" };
      }

      const consistent = await readConsistentState();
      if (consistent.status === "recovery_required") return { status: "unavailable", reason: "ACCESS_RECOVERY_REQUIRED" };
      if (consistent.status !== "ok") return { status: "unavailable", reason: "authority_unverified" };
      const { snapshot, state } = consistent;

      let receipt: WalRuntimeReceipt;
      if (durableReplay) {
        receipt = durableReplay;
      } else {
        const agentRow = state.agents.get(agentId);
        if (!agentRow) return { status: "conflict", reason: "object_version_changed" };
        // The Agent row CAS seal: `expectedVersion` binds the exact expected
        // identity; bindings are byte-compared inside the commit.
        let bindings: Record<string, unknown>;
        try {
          bindings = JSON.parse(agentRow.bindings) as Record<string, unknown>;
        } catch {
          return { status: "unavailable", reason: "wal_port_error" };
        }
        let tokenChange: WalTokenChange = mutation.change;
        if (tokenChange.op === "issue") {
          const ordinal = state.tokenCounts.get(agentId) ?? 0;
          tokenChange = { ...tokenChange, metadata: { ...(tokenChange.metadata ?? {}), ordinal } };
        }
        const outcome = await service.submit(
          { actor: mutation.actor, actorIsOwner: mutation.actorIsOwner },
          {
            operationId,
            requestDigest: mutation.requestDigest,
            writerGeneration: ++writerEpoch,
            baselineDigest: state.digest,
            deps: snapshot.policyRevision!.deps,
            changes: {
              agents: [{
                op: "upsert",
                agentId,
                expectVersion: mutation.expectedVersion,
                enabled: agentRow.enabled === 1,
                bindings
              }],
              tokens: [tokenChange]
            }
          }
        );
        switch (outcome.status) {
          case "committed":
          case "replayed":
            receipt = outcome.receipt;
            break;
          case "in_progress":
            return { status: "unavailable", reason: "OPERATION_IN_PROGRESS", operationId };
          case "refused":
            switch (outcome.reason) {
              case "object_version_changed":
              case "unresolved_reference":
              case "stale_baseline":
              case "dependencies_changed":
              case "result_digest_mismatch":
                return { status: "conflict", reason: "object_version_changed" };
              case "forbidden":
                return { status: "conflict", reason: "forbidden" };
              case "joint_commit_rejected":
                return { status: "conflict", reason: "joint_commit_rejected" };
              case "access_recovery_required":
                return { status: "unavailable", reason: "ACCESS_RECOVERY_REQUIRED" };
              default:
                return { status: "unavailable", reason: outcome.reason };
            }
          // unreachable
          case "not_committed":
            // Provably no durable write happened: honest pending/unknown stay
            // retryable; the reason string is diagnostic, never an ack.
            return { status: "unavailable", reason: outcome.reason, operationId };
          case "recovery_required":
            return { status: "unavailable", reason: "ACCESS_RECOVERY_REQUIRED", operationId };
        }
      }

      // Committed facts only, never plaintext: the result is echoed from the
      // mutation identity plus the current durable rows.
      if (mutation.change.op === "revoke") {
        try {
          markIssuanceRevokedByTokenHash(db, mutation.change.tokenHash);
        } catch {
          // Best-effort sync of token_issuances status
        }
      }
      const result = tokenMutationResult(agentId, mutation.change);
      const version = await committedVersion(receipt);
      const ack: WalTokenPolicyAck | null = version
        ? { policyVersion: version, policyRuntimeAck: receipt.runtimeAck }
        : null;
      return {
        status: durableReplay ? "replayed" : "committed",
        operationId,
        policyRev: receipt.policyRev,
        ack,
        result
      };
    },

    issuances: {
      reserve: (params) => reserveTokenIssuance(db, params),
      get: (query, nowMs) => getTokenIssuanceForActor(db, query, nowMs),
      list: (query, nowMs) => listTokenIssuancesForActor(db, query, nowMs),
      claimForCommit: (input) => claimReservedIssuanceForCommit(db, input),
      releaseUncommittedClaim: (operationId, tokenHash, nowMs) =>
        releaseUncommittedIssuanceClaim(db, operationId, tokenHash, nowMs),
      markCommitted: (input) => markIssuanceCommitted(db, input),
      verifyConditionalRevoke: (input) => verifyIssuanceForConditionalRevoke(db, input),
      markRevokedByTokenHash: (tokenHash, nowMs) => markIssuanceRevokedByTokenHash(db, tokenHash, nowMs)
    }
  };

  function tokenMutationResult(agentId: string, change: WalTokenChange): WalTokenMutationResult {
    let label = "";
    let expiresAt: string | null | undefined;
    let revokedAt: string | undefined;
    if (change.op === "issue") {
      const metadata = change.metadata ?? {};
      label = typeof metadata.label === "string" ? metadata.label : "";
      expiresAt = change.expiresAt;
    } else {
      try {
        if (change.op === "revoke") {
          const row = db.prepare("SELECT revoked_at AS revokedAt FROM revoked_tokens WHERE token_hash = ?")
            .get(change.tokenHash) as { revokedAt: string } | undefined;
          revokedAt = row?.revokedAt;
          expiresAt = change.expect.expiresAt;
        } else {
          const row = db.prepare("SELECT metadata FROM tokens WHERE token_hash = ? AND agent_id = ?")
            .get(change.tokenHash, agentId) as { metadata: string } | undefined;
          if (row) {
            const metadata = JSON.parse(row.metadata) as Record<string, unknown>;
            label = typeof metadata.label === "string" ? metadata.label : "";
          }
          expiresAt = change.expiresAt;
        }
      } catch {
        // Result echo stays sparse when the durable row cannot be re-read.
      }
    }
    return {
      agentId,
      label,
      hashPrefix: change.tokenHash.replace(/^sha256:/, "").slice(0, 8),
      ...(expiresAt !== undefined ? { expires_at: expiresAt } : {}),
      ...(revokedAt !== undefined ? { revokedAt } : {})
    };
  }

  // ── Write-profile confirmation for the Ops authority seam ────────────────

  const confirmActive = createCurrentWalWriteProof({
    reader,
    receipts: { lookupOperationReceipt: (operationId) => readWalOperationReceipt(db, operationId) },
    confirmCurrent
  });

  // ── Template rows port (existing reviewed adapter) ───────────────────────

  // W1 scope: role commit only. Templates/Ops still require the in-process
  // writer; when the worker owns it they stay unavailable until W2b migrates
  // them (HWS-01 does not exercise either).
  const templates = roleCommitWorker
    ? ({} as WalTemplateRowsPort)
    : createWalTemplateRowsPort({ writer, activate: activation });
  const ops = !roleCommitWorker && deps.projectRoot
    ? createWalOpsDependencyRuntime({ projectRoot: deps.projectRoot, writer, reader, activate: activation })
    : undefined;

  return {
    ports: { roles, agents, tokens, templates },
    ...(ops ? { ops, credentialWal: createCredentialWalPort({
      writer, service, readConsistentState, nextEpoch: () => ++writerEpoch
    }) } : {}),
    confirmActive,
    async reconcilePendingAuthority(): Promise<boolean> {
      if (closed) return false;
      const receipt = await settlePendingCurrentRevision().catch((): "unproved" => "unproved");
      const receiptSettled = receipt === "settled" || receipt === "none";
      const cutoffSettled = await settlePendingCutoff().catch(() => false);
      return receiptSettled && cutoffSettled;
    },
    close() {
      closed = true;
      roleCommitWorker?.close();
      writer.close();
    }
  };
}

/**
 * REQ-0171 D171-02: a previous writer that died before commit leaves a pending
 * guard behind, and the data plane keeps it in memory. The sweep runs
 * synchronously, before this call returns and before any claim. The data-plane
 * release then covers every swept guard still unconfirmed, including those an
 * earlier generation swept but could not release before it exited too. Each
 * confirmed release is recorded durably, so a later start re-sends only the rest.
 */
export function releaseOrphanedGuardsAtWriterStart(
  claims: Pick<OperationClaimWriter, "sweepOrphanedClaims" | "listUnreleasedSweptGuards" | "markSweptGuardReleased">,
  sync: { releaseUncommitted(guard: GuardRef): Promise<void> },
  options: { attempts?: number; intervalMs?: number } = {}
): Promise<{ owed: number; confirmed: number }> {
  claims.sweepOrphanedClaims();
  const owed = claims.listUnreleasedSweptGuards();
  if (owed.length === 0) return Promise.resolve({ owed: 0, confirmed: 0 });
  return releaseSweptGuards(sync, owed, {
    ...options,
    onReleased: (guard) => {
      claims.markSweptGuardReleased(guard);
    }
  }).then((confirmed) => ({ owed: owed.length, confirmed }));
}

/**
 * Production wiring for the split test plane control process: the sole writer
 * connection, the private UDS activation client and the EXISTING KTX/ACL
 * preparation (`commitSplitReadOnlyPolicy` → `captureCommittedAclPreparation`
 * → private preparation file), verified against the committed WAL revision's
 * dependency generations before any activation is claimed — plus an
 * INDEPENDENT UDS client for the current-revision confirmation.
 */
export async function createSplitWalWriteRuntime(options: {
  projectRoot: string;
  ipcDirectory: string;
  reader: AccessDataPlaneReader;
}): Promise<SplitWalWriteRuntime> {
  const { projectRoot, ipcDirectory, reader } = options;
  const useRoleCommitWorker = process.env.LUCY_WAL_ROLE_COMMIT_WORKER === "1";
  // W1 — the worker is the sole writer; main opens a read-only connection so
  // two writers never contend on the same SQLite file.
  const writer = useRoleCommitWorker
    ? await openPrivateAccessReader(projectRoot)
    : await openPrivateAccessWriter(projectRoot);
  try {
    const socketPath = path.join(ipcDirectory, "proxy.sock");
    const activationClient = createUdsIpcClient({ socketPath, timeoutMs: 3_000 });
    const activate = createWalDataPlaneActivation(activationClient);
    const confirmClient = createUdsIpcClient({ socketPath, timeoutMs: 3_000 });
    if (!useRoleCommitWorker) {
      void releaseOrphanedGuardsAtWriterStart(
        createOperationClaimWriter(writer), createAccessWriteGuardSync(activationClient)
      ).then(({ owed, confirmed }) => {
        if (confirmed < owed) {
          console.error(
            `[split-wal] swept guard release unconfirmed: ${owed - confirmed} of ${owed} still held by the data plane`
          );
        }
      });
    }
    return createSplitWalWritePorts({
      projectRoot,
      reader,
      writer,
      activate,
      confirmCurrent: (expected) => confirmCurrentWalPolicy(confirmClient, expected, new AbortController().signal),
      async prepareCommittedPolicy(snapshot) {
        const deps = snapshot.policyRevision?.deps;
        if (!deps) return false;
        await commitSplitReadOnlyPolicy(snapshot.raw);
        const prepared = captureCommittedAclPreparation();
        if (!prepared ||
            prepared.accessConfigDigest !== computeAccessConfigDigest(parseAccessConfigText(snapshot.raw)) ||
            prepared.sourceMapVersion !== deps.sourceMapVersion ||
            prepared.enabledTablesDigest !== deps.enabledTablesDigest) return false;
        await writeAclPreparationFile(projectRoot, snapshot.version, serialize(prepared));
        return true;
      }
    });
  } catch (error) {
    writer.close();
    throw error;
  }
}
