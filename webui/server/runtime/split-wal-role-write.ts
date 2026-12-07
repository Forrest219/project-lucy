/**
 * REQ-0171 T09 — split-WAL test profile, role description PATCH write port.
 *
 * Scope guard for THIS slice: ONE incremental write entrypoint — a
 * description-only PATCH of an EXISTING formal Role row through the reviewed
 * chain (sole control writer → SQLite transaction → exact committed WAL
 * proof → KTX/ACL preparation → private UDS activation ack → policyRev
 * receipt). Explicit opt-in only (`LUCY_SPLIT_WAL_ROLE_DESCRIPTION_WRITE_TEST=1`
 * on top of `LUCY_SPLIT_WAL_READONLY_TEST=1`); the legacy write path and the
 * stricter read-only mode are unchanged when this port is absent.
 *
 * Narrow-slice enforcement (structural, not procedural):
 *   - The command carries ONLY a description; the prepared spec is the entire
 *     existing role row with exactly `description` replaced. The mandatory
 *     in-transaction recheck re-proves that the committed row differs from
 *     the candidate by at most that field.
 *   - CAS is exact at three levels: the caller's `expectedVersion` must equal
 *     the current verified WAL snapshot version, the commit transaction pins
 *     the full `authority_metadata` revision baseline, and the reviewed
 *     adapter re-pins the role row's `object_version` inside the transaction.
 *   - No YAML write. Activation prepares ONLY from the committed WAL snapshot
 *     (a re-proofed cold read at exactly `notice.newRev`), never from the
 *     uncommitted candidate; any post-commit failure returns
 *     `{ persisted: true, runtimeAck: false }` and never claims runtimeAck.
 *
 * Deliberately NOT here: row-policy-carrying roles, `allow` /
 * `permission_model_version` edits, creates/deletes, narrowing guards and any
 * other mutation — those stay behind the existing read-only 503 gate.
 */

import { randomUUID } from "node:crypto";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { serialize } from "node:v8";
import { stableJson, sha256Hex } from "../config-digest.js";
import type { YamlAccessConfig, YamlRole, YamlUser } from "../admin/access-config.js";
import { roleCarriesRowPolicy } from "../admin/roles.js";
import { captureCommittedAclPreparation, commitSplitReadOnlyPolicy } from "../proxy/acl.js";
import { accessConfigDigestOfDocument, accessConfigOfDocument, renderAccessYaml } from "../proxy/access-config-canonical.js";
import type { AccessColdProofHead, AccessColdSnapshot, AccessDataPlaneReader } from "../access-store/types.js";
import type { PolicyRevisionNotice } from "../access-store/policy-revisions.js";
import { writeAclPreparationFile } from "../access-store/acl-preparation-file.js";
import type { WalDataPlaneActivation } from "../access-store/guarded-wal-commit.js";
import { createOperationClaimWriter } from "../access-store/wal-operation-claims.js";
import { commitAuthorizedRoleSpecUpdate } from "../access-store/wal-role-update.js";
import { recordWalRuntimeAck, type WalRuntimeReceipt } from "../access-store/wal-runtime-receipts.js";
import { openPrivateAccessWriter } from "../access-store/wal-location.js";
import type { WalConnection } from "../access-store/wal-schema.js";
import { createUdsIpcClient } from "../ipc/uds-provider.js";
import { createWalDataPlaneActivation } from "./access-guard-client.js";

export const SPLIT_WAL_ROLE_DESCRIPTION_WRITE_ENV = "LUCY_SPLIT_WAL_ROLE_DESCRIPTION_WRITE_TEST";

type WalPolicyRevision = NonNullable<AccessColdSnapshot["policyRevision"]>;

/** The verified WAL snapshot serving the read path while this mode is active. */
export type SplitWalRoleReadSnapshot = Readonly<{
  config: YamlAccessConfig;
  raw: string;
  version: string;
  mtimeMs: number;
  policyRev: number;
}>;

export type SplitWalRoleDescriptionCommand = Readonly<{
  operationId?: string;
  actor: string;
  roleId: string;
  description: string;
  /** Exact snapshot version the caller read; mismatches refuse with VERSION_CONFLICT. */
  expectedVersion: string;
}>;

export type SplitWalRolePatchOutcome =
  | Readonly<{ kind: "authority_unavailable" }>
  | Readonly<{ kind: "recovery_required" }>
  | Readonly<{ kind: "runtime_confirmation_pending" }>
  | Readonly<{ kind: "version_conflict" }>
  | Readonly<{ kind: "role_changed" }>
  | Readonly<{ kind: "slice_refused"; reason: "row_policy" }>
  | Readonly<{ kind: "replayed"; operationId: string; policyRev: number; receipt: unknown }>
  | Readonly<{ kind: "claim_refused"; code: "OPERATION_IN_PROGRESS" | "OPERATION_CONFLICT" | "OPERATION_NOT_COMMITTED" }>
  | Readonly<{ kind: "not_committed"; operationId: string; reason: string }>
  | Readonly<{
      kind: "committed";
      operationId: string;
      policyRev: number;
      version: string;
      runtimeAck: boolean;
      role: Readonly<Record<string, unknown>>;
      changedAgentIds: readonly string[];
    }>;

export type SplitWalRoleWritePort = {
  /** Verified WAL snapshot for the governance read path; undefined = fail closed. */
  readSnapshot(): Promise<SplitWalRoleReadSnapshot | undefined>;
  /**
   * Orchestrate ONE description-only commit. The caller (admin route) holds
   * the publish window; this port re-reads the verified snapshot itself.
   */
  commitDescriptionPatch(command: SplitWalRoleDescriptionCommand): Promise<SplitWalRolePatchOutcome>;
  /**
   * Reconcile the CURRENT revision's persisted-but-runtime-unacknowledged
   * receipt (bounded exact activation reconciliation): advances the durable
   * receipt ONLY after an exact CURRENT or exact ACTIVATION proof over the
   * existing UDS face. Resolves true when nothing is left pending.
   */
  reconcilePendingReceipt(): Promise<boolean>;
  close(): void;
};

export type SplitWalRoleWritePortDeps = {
  reader: AccessDataPlaneReader;
  writer: WalConnection;
  /** UDS WAL activation face; `activatePolicy` is wrapped with post-commit preparation. */
  activate: WalDataPlaneActivation;
  /** Compile + pin the private ACL preparation for the committed snapshot. */
  prepareCommittedPolicy: (snapshot: AccessColdSnapshot) => Promise<boolean>;
  /**
   * Background reconcile cadence for a receipt committed with
   * `runtimeAck:false`. Defaults mirror the startup reconciliation budget
   * (60s window, 1s poll); tests shrink them. Bounded and port-owned.
   */
  reconcileTiming?: { pollMs?: number; budgetMs?: number };
};

type AuthorityBaseline = { policyRev: number; accessCommitRev: number; catalogRev: number; templateRev: number };

function readAuthorityBaseline(db: WalConnection["db"]): AuthorityBaseline | undefined {
  return db.prepare(`SELECT policy_rev AS policyRev, access_commit_rev AS accessCommitRev,
    catalog_rev AS catalogRev, row_policy_template_rev AS templateRev
    FROM authority_metadata WHERE singleton = 1`).get() as AuthorityBaseline | undefined;
}

function sameDeps(left: WalPolicyRevision["deps"], right: WalPolicyRevision["deps"]): boolean {
  return left.catalogRev === right.catalogRev && left.rowPolicyTemplateRev === right.rowPolicyTemplateRev &&
    left.sourceMapVersion === right.sourceMapVersion && left.enabledTablesDigest === right.enabledTablesDigest;
}

function agentsReferencingRole(config: YamlAccessConfig, roleId: string): string[] {
  const referencer = (user: YamlUser) => user.role === roleId || (Array.isArray(user.roles) && user.roles.includes(roleId));
  return config.users.filter((user) => user.enabled !== false && referencer(user)).map((user) => user.id).sort();
}

export function createSplitWalRoleWritePort(deps: SplitWalRoleWritePortDeps): SplitWalRoleWritePort {
  const { reader, writer, activate, prepareCommittedPolicy } = deps;
  const { db } = writer;
  const operations = createOperationClaimWriter(writer);
  const reconcilePollMs = Math.max(1, deps.reconcileTiming?.pollMs ?? 1_000);
  const reconcileBudgetMs = Math.max(reconcilePollMs, deps.reconcileTiming?.budgetMs ?? 60_000);

  /**
   * The candidate whose commit is in flight, by its verified digest. The commit
   * refuses unless the projected document matches this digest and the committed
   * header digest is compared before it is used, so a hit is the committed
   * document: activation needs no document reload (D171-07).
   */
  const inFlightCandidates = new Map<string, YamlAccessConfig>();

  function candidateKey(operationId: string, digest: string): string {
    return `${operationId}|${digest}`;
  }

  /** The proven committed header (version, revision, recovery) without the document. */
  async function loadHead(): Promise<AccessColdProofHead | undefined> {
    if (reader.loadColdProofHead) {
      const proof = await reader.loadColdProofHead().catch(() => undefined);
      return proof?.status === "ok" ? proof.head : undefined;
    }
    const proof = await reader.loadColdProof().catch(() => undefined);
    return proof?.status === "ok" ? proof.snapshot as unknown as AccessColdProofHead : undefined;
  }

  /** Full re-proof of the committed document (no in-flight candidate to rely on). */
  async function activateFromFullProof(notice: PolicyRevisionNotice): Promise<boolean> {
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

  /** The committed WAL revision is the ONLY source of truth granted runtime effect. */
  async function activateCommittedRevision(notice: PolicyRevisionNotice): Promise<boolean> {
    if (!reader.loadColdProofHead) return activateFromFullProof(notice);
    const proof = await reader.loadColdProofHead();
    if (proof.status !== "ok" || proof.head.recovery.required) return false;
    const { head } = proof;
    const revision = head.policyRevision;
    if (!revision || head.policyRev !== notice.newRev || revision.operationId !== notice.operationId ||
        revision.guardWatermark !== notice.guardWatermark || !sameDeps(revision.deps, notice.deps)) return false;
    const candidate = inFlightCandidates.get(candidateKey(notice.operationId, head.accessConfigDigest));
    if (!candidate) return activateFromFullProof(notice);
    try {
      const verifiedConfig = accessConfigOfDocument(candidate) as unknown as YamlAccessConfig;
      const snapshot: AccessColdSnapshot = {
        ...head,
        config: verifiedConfig,
        get raw() { return renderAccessYaml(candidate); }
      };
      if (!await prepareCommittedPolicy(snapshot)) return false;
      const verified = await reader.loadColdProofHead();
      if (verified.status !== "ok" || verified.head.recovery.required || verified.head.version !== head.version ||
          verified.head.policyRevision?.operationId !== revision.operationId) return false;
    } catch {
      return false;
    }
    return activate.activatePolicy(notice);
  }

  type CurrentReceiptRow = { operationId: string; runtimeAck: number };

  /** Durable receipt of the given revision, or undefined when the linkage is not the committed shape. */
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

  type SettleOutcome =
    | { status: "none" }
    | { status: "unproved" }
    | { status: "settled"; policyRev: number; receipt: WalRuntimeReceipt };

  /**
   * One bounded exact activation reconciliation attempt for the CURRENT
   * revision's persisted-but-unacknowledged receipt. The receipt advances
   * only after an exact CURRENT proof (the data plane already equals the
   * exact revision triple) or an exact ACTIVATION proof (the committed
   * snapshot's preparation plus the epoch-exact activation ack). A durable
   * receipt NEVER reaches back to an older revision: the latest-revision
   * guard and the exact-triple envelopes make "proving an old ack from a
   * newer rev" impossible by construction.
   */
  async function settlePendingCurrentRevision(): Promise<SettleOutcome> {
    const baseline = readAuthorityBaseline(db);
    if (!baseline || baseline.policyRev <= 0) return { status: "none" };
    const pending = currentReceiptRow(baseline.policyRev);
    if (!pending || pending.runtimeAck === 1) return { status: "none" };
    const snapshot = await loadHead();
    if (!snapshot || snapshot.recovery.required) return { status: "unproved" };
    if (snapshot.policyRev !== baseline.policyRev ||
        snapshot.policyRevision?.operationId !== pending.operationId) {
      return { status: "unproved" };
    }
    let proved = false;
    if (activate.confirmCurrent) {
      proved = await activate.confirmCurrent({
        operationId: pending.operationId, rev: baseline.policyRev, version: snapshot.version
      }).catch(() => false);
    }
    if (!proved) {
      const notice = currentRevisionNotice(baseline.policyRev, pending.operationId);
      if (notice) proved = await activateCommittedRevision(notice).catch(() => false);
    }
    if (!proved) return { status: "unproved" };
    const settled = recordWalRuntimeAck(db, { operationId: pending.operationId, activePolicyRev: baseline.policyRev });
    return settled ? { status: "settled", policyRev: baseline.policyRev, receipt: settled } : { status: "unproved" };
  }

  let closed = false;
  let pendingDeadline = 0;
  let pendingFlight: Promise<void> | undefined;

  /**
   * Register the port-owned bounded background reconcile for the revision
   * whose fresh commit stayed `runtimeAck:false`: same socket protocol, same
   * writer/activation ownership as the commit path itself, one budget window
   * from registration (defaults mirror the startup reconciliation).
   */
  function schedulePendingReconcile() {
    if (closed || pendingFlight) return;
    pendingDeadline = performance.now() + reconcileBudgetMs;
    pendingFlight = (async () => {
      while (!closed) {
        const outcome = await settlePendingCurrentRevision().catch(() => undefined);
        if (!outcome || outcome.status !== "unproved") return;
        if (performance.now() >= pendingDeadline) {
          console.warn("[split-wal-role-write] 当前 WAL 代次的运行时确认未在时限内收敛，写入保持保存结果待确认。");
          return;
        }
        await wait(reconcilePollMs, undefined, { ref: false }).catch(() => undefined);
      }
    })().finally(() => {
      pendingFlight = undefined;
    });
  }

  return {
    async readSnapshot() {
      const proof = await reader.loadColdProof();
      if (proof.status !== "ok") return undefined;
      const snapshot = proof.snapshot;
      if (snapshot.recovery.required || snapshot.policyRev === undefined) {
        return undefined;
      }
      const policyRev = snapshot.policyRev;
      return {
        config: snapshot.config,
        get raw() { return snapshot.raw; },
        version: snapshot.version,
        mtimeMs: snapshot.mtimeMs,
        policyRev
      };
    },

    async commitDescriptionPatch(command) {
      const { operationId: requestedOperationId, actor, roleId, description, expectedVersion } = command;
      const proof = await reader.loadColdProof();
      if (proof.status !== "ok") return { kind: "authority_unavailable" } as const;
      const snapshot = proof.snapshot;
      if (snapshot.recovery.required) return { kind: "recovery_required" } as const;
      const revision = snapshot.policyRevision;
      if (snapshot.policyRev === undefined || !revision) return { kind: "authority_unavailable" } as const;
      const operationId = requestedOperationId ?? randomUUID();
      const requestDigest = sha256Hex(stableJson({
        kind: "role_description_patch", roleId, description, expectedVersion
      }));
      // Replay arbitration comes BEFORE every version- or role-dependent
      // check: an exact retry (same authenticated actor + same original
      // request digest) reports the durable receipt straight from the claims
      // kernel; the kernel replays committed receipts only for that exact
      // (operationId, actor, digest) triple and answers a shape-identical
      // conflict otherwise.
      if (db.prepare("SELECT 1 FROM idempotency_keys WHERE operation_id = ?").get(operationId)) {
        let claim;
        try {
          claim = operations.claim({ operationId, actor, requestDigest });
        } catch {
          return { kind: "recovery_required" } as const;
        }
        switch (claim.status) {
          case "committed": {
            const receipt = claim.receipt as { runtimeAck?: unknown } | undefined;
            if (receipt?.runtimeAck !== true) {
              // The durable receipt may only advance after an exact CURRENT or
              // exact ACTIVATION proof; otherwise the report stays honest.
              const settled = await settlePendingCurrentRevision();
              if (settled.status === "settled" && settled.receipt.operationId === operationId) {
                return { kind: "replayed", operationId, policyRev: settled.policyRev, receipt: settled.receipt };
              }
            }
            return { kind: "replayed", operationId, policyRev: claim.policyRev, receipt: claim.receipt };
          }
          case "claimed":
            // Unreachable in practice (the row pre-check ran), but never let a
            // replay path fall through into fresh validation or claim twice.
            return { kind: "claim_refused", code: "OPERATION_IN_PROGRESS" } as const;
          case "in_progress":
            return { kind: "claim_refused", code: "OPERATION_IN_PROGRESS" } as const;
          case "not_committed":
            return { kind: "claim_refused", code: "OPERATION_NOT_COMMITTED" } as const;
          case "recovery_required":
            return { kind: "recovery_required" } as const;
          case "conflict":
            return { kind: "claim_refused", code: "OPERATION_CONFLICT" } as const;
        }
      }
      if (expectedVersion !== snapshot.version) return { kind: "version_conflict" } as const;
      const role = snapshot.config.roles?.[roleId];
      if (!role?.allow) return { kind: "role_changed" } as const;
      // 本切片边界：携带行级策略面的 Role 不在 description-only PATCH 范围内。
      if (roleCarriesRowPolicy(role)) return { kind: "slice_refused", reason: "row_policy" } as const;
      const row = db.prepare("SELECT object_version AS objectVersion, spec FROM roles WHERE role_id = ? AND enabled = 1")
        .get(roleId) as { objectVersion: number; spec: string } | undefined;
      if (!row) return { kind: "role_changed" } as const;
      let baseSpec: unknown;
      try {
        baseSpec = JSON.parse(row.spec);
      } catch {
        return { kind: "authority_unavailable" } as const;
      }
      if (stableJson(baseSpec) !== stableJson(role)) return { kind: "authority_unavailable" } as const;
      const baseline = readAuthorityBaseline(db);
      if (!baseline || baseline.policyRev !== snapshot.policyRev || baseline.catalogRev !== revision.deps.catalogRev ||
          baseline.templateRev !== revision.deps.rowPolicyTemplateRev) return { kind: "authority_unavailable" } as const;
      // A fresh write is refused while the CURRENT revision's runtime
      // confirmation is unproved; the in-transaction kernel check makes the
      // same fence race-proof. The previously active lawful MCP plane keeps
      // serving its active policy and the verified read path stays open.
      const currentReceipt = currentReceiptRow(baseline.policyRev);
      if (baseline.policyRev > 0 && (!currentReceipt || currentReceipt.runtimeAck !== 1)) {
        return { kind: "runtime_confirmation_pending" } as const;
      }

      const nextSpec: Readonly<Record<string, unknown>> = { ...(baseSpec as Record<string, unknown>), description };
      const nextConfig: YamlAccessConfig = {
        ...snapshot.config,
        roles: { ...(snapshot.config.roles ?? {}), [roleId]: nextSpec as YamlRole }
      };
      // Digest through the EXACT path the WAL reader re-proofs after commit.
      const accessConfigDigest = accessConfigDigestOfDocument(nextConfig);
      const inFlightKey = candidateKey(operationId, accessConfigDigest);
      inFlightCandidates.set(inFlightKey, nextConfig);
      const result = await commitAuthorizedRoleSpecUpdate(writer, {
        operationId, actor, requestDigest,
        expected: {
          policyRev: baseline.policyRev, accessCommitRev: baseline.accessCommitRev,
          catalogRev: baseline.catalogRev, templateRev: baseline.templateRev
        },
        accessConfigDigest,
        deps: revision.deps,
        roleId,
        expectedRoleObjectVersion: row.objectVersion,
        nextSpec,
        changedAgentIds: agentsReferencingRole(snapshot.config, roleId),
        transactionalRecheck(transactionDb) {
          const current = transactionDb.prepare("SELECT spec FROM roles WHERE role_id = ? AND enabled = 1")
            .pluck().get(roleId) as string | undefined;
          if (current === undefined) return "OBJECT_VERSION_CHANGED";
          try {
            // Description is the ONLY tolerated drift; permission bytes must be intact.
            return stableJson({ ...(JSON.parse(current) as Record<string, unknown>), description }) ===
              stableJson(nextSpec) ? "ok" : "FORBIDDEN";
          } catch {
            return "FORBIDDEN";
          }
        }
      }, undefined, { ...activate, activatePolicy: activateCommittedRevision }).finally(() => {
        if (inFlightCandidates.get(inFlightKey) === nextConfig) inFlightCandidates.delete(inFlightKey);
      });

      if (result.status === "claim_refused") {
        if (result.claim.status === "committed") {
          const receipt = result.claim.receipt as { runtimeAck?: unknown } | undefined;
          if (receipt?.runtimeAck !== true) {
            const settled = await settlePendingCurrentRevision();
            if (settled.status === "settled" && settled.receipt.operationId === operationId) {
              return { kind: "replayed", operationId, policyRev: settled.policyRev, receipt: settled.receipt };
            }
          }
          return { kind: "replayed", operationId, policyRev: result.claim.policyRev, receipt: result.claim.receipt };
        }
        const code = result.claim.status === "in_progress" ? "OPERATION_IN_PROGRESS"
          : result.claim.status === "not_committed" ? "OPERATION_NOT_COMMITTED" : "OPERATION_CONFLICT";
        return { kind: "claim_refused", code };
      }
      if (result.status === "recovery_required") return { kind: "recovery_required" };
      if (result.status === "not_committed" && result.reason === "RUNTIME_ACK_PENDING") {
        return { kind: "runtime_confirmation_pending" };
      }
      if (result.status === "not_committed") return { kind: "not_committed", operationId, reason: result.reason };
      if (!result.receipt.runtimeAck) schedulePendingReconcile();
      return {
        kind: "committed",
        operationId,
        policyRev: result.receipt.policyRev,
        version: `wal-${result.receipt.policyRev}-${accessConfigDigest}`,
        runtimeAck: result.receipt.runtimeAck,
        role: nextSpec,
        changedAgentIds: agentsReferencingRole(snapshot.config, roleId)
      };
    },

    async reconcilePendingReceipt() {
      const outcome = await settlePendingCurrentRevision().catch(() => undefined);
      return outcome?.status === "settled" || outcome?.status === "none";
    },

    close() {
      closed = true;
      writer.close();
    }
  };
}

/**
 * Production wiring for the split test plane control process: the sole writer
 * connection, the private UDS activation client and the EXISTING KTX/ACL
 * preparation (`commitSplitReadOnlyPolicy` → `captureCommittedAclPreparation`
 * → private preparation file), verified against the committed WAL revision's
 * dependency generations before any activation is claimed.
 */
export async function createProductionSplitWalRoleWritePort(options: {
  projectRoot: string;
  ipcDirectory: string;
  reader: AccessDataPlaneReader;
}): Promise<SplitWalRoleWritePort> {
  const { projectRoot, ipcDirectory, reader } = options;
  const writer = await openPrivateAccessWriter(projectRoot);
  try {
    const activate = createWalDataPlaneActivation(createUdsIpcClient({
      socketPath: path.join(ipcDirectory, "proxy.sock"), timeoutMs: 3_000
    }));
    return createSplitWalRoleWritePort({
      reader,
      writer,
      activate,
      async prepareCommittedPolicy(snapshot) {
        const deps = snapshot.policyRevision?.deps;
        if (!deps) return false;
        const preverified = snapshot.accessConfigDigest
          ? { config: accessConfigOfDocument(snapshot.config), accessConfigDigest: snapshot.accessConfigDigest }
          : undefined;
        await commitSplitReadOnlyPolicy(preverified ? undefined : snapshot.raw, preverified);
        const prepared = captureCommittedAclPreparation();
        if (!prepared ||
            snapshot.version !== `wal-${snapshot.policyRev}-${prepared.accessConfigDigest}` ||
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
