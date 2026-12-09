/**
 * RWD-FUP-05 — cold-start catalog dependency rebind.
 *
 * When the control plane compiles against a disk catalog that no longer matches
 * the latest WAL revision's `source_map_version` / `enabled_tables_digest`
 * (out-of-band seed / rewrite), publishing that preparation would make the
 * MCP proxy fail `cold_policy_preparation_unverified` and eventually open the
 * supervisor circuit with no escape. This module commits a no-op access
 * revision that advances `catalogRev` and pins the live digests, without
 * needing the proxy peer (activation / runtime-ack happen after the proxy
 * comes up on the new revision).
 */
import { createHash, randomUUID } from "node:crypto";
import { createOperationClaimWriter } from "./wal-operation-claims.js";
import {
  commitPreparedWalRevision,
  currentReceiptRuntimeUnproved,
  type PreparedWalChange,
  type WalCommitBaseline
} from "./wal-revision-commit.js";
import { recordWalRuntimeAck } from "./wal-runtime-receipts.js";
import type { PolicyDependencies } from "./policy-revisions.js";
import { openPrivateAccessWriter } from "./wal-location.js";

export type ColdCatalogRebindInput = Readonly<{
  projectRoot: string;
  accessConfigDigest: string;
  sourceMapVersion: string;
  enabledTablesDigest: string;
  /** Latest revision identity before the rebind. */
  current: Readonly<{
    operationId: string;
    rev: number;
    deps: PolicyDependencies;
  }>;
}>;

export type ColdCatalogRebindResult =
  | { status: "unchanged" }
  | { status: "rebound"; operationId: string; rev: number; deps: PolicyDependencies }
  | { status: "failed"; reason: string };

function sameDeps(left: PolicyDependencies, right: { sourceMapVersion: string; enabledTablesDigest: string }): boolean {
  return left.sourceMapVersion === right.sourceMapVersion && left.enabledTablesDigest === right.enabledTablesDigest;
}

/**
 * If `current.deps` already match the live digests, return `unchanged`.
 * Otherwise claim + commit a catalog dependency publication and return the
 * new revision identity (runtimeAck still false until the proxy activates).
 */
export async function rebindWalCatalogDepsForColdStart(input: ColdCatalogRebindInput): Promise<ColdCatalogRebindResult> {
  const { current, accessConfigDigest, sourceMapVersion, enabledTablesDigest } = input;
  if (sameDeps(current.deps, { sourceMapVersion, enabledTablesDigest })) {
    return { status: "unchanged" };
  }
  const writer = await openPrivateAccessWriter(input.projectRoot);
  try {
    const { db } = writer;
    if (current.rev > 0 && currentReceiptRuntimeUnproved(db, current.rev)) {
      // Cold recovery: the prior revision was live before the out-of-band
      // catalog rewrite; acknowledge it so a rebind can proceed. The new
      // revision stays unacked until the proxy activates.
      if (!recordWalRuntimeAck(db, { operationId: current.operationId, activePolicyRev: current.rev })) {
        return { status: "failed", reason: "RUNTIME_ACK_PENDING" };
      }
    }
    const meta = db.prepare(`SELECT policy_rev AS policyRev, access_commit_rev AS accessCommitRev,
      catalog_rev AS catalogRev, row_policy_template_rev AS templateRev FROM authority_metadata WHERE singleton = 1`)
      .get() as WalCommitBaseline | undefined;
    if (!meta || meta.policyRev !== current.rev) {
      return { status: "failed", reason: "INCONSISTENT_AUTHORITY" };
    }
    const operationId = randomUUID();
    const requestDigest = createHash("sha256")
      .update(`cold-catalog-rebind:${current.rev}:${sourceMapVersion}:${enabledTablesDigest}`)
      .digest("hex");
    const deps: PolicyDependencies = {
      catalogRev: meta.catalogRev + 1,
      rowPolicyTemplateRev: meta.templateRev,
      sourceMapVersion,
      enabledTablesDigest
    };
    const change: PreparedWalChange = {
      operationId,
      actor: "system:cold-catalog-rebind",
      requestDigest,
      expected: meta,
      accessConfigDigest,
      deps,
      changedRoleIds: [],
      changedAgentIds: [],
      checkRows(tx) {
        const digest = tx.prepare("SELECT access_config_digest FROM policy_revisions WHERE policy_rev = ?")
          .pluck().get(meta.policyRev);
        return digest === accessConfigDigest ? "ok" : "OBJECT_VERSION_CHANGED";
      },
      applyPreparedRows: (): undefined => undefined
    };
    const claim = createOperationClaimWriter(writer).claim(change);
    if (claim.status !== "claimed") {
      return { status: "failed", reason: `claim_${claim.status}` };
    }
    const outcome = commitPreparedWalRevision(db, change);
    if (outcome.status !== "committed") {
      return { status: "failed", reason: outcome.status === "not_committed" ? outcome.code : "uncertain" };
    }
    return { status: "rebound", operationId, rev: outcome.notice.newRev, deps };
  } finally {
    writer.close();
  }
}
