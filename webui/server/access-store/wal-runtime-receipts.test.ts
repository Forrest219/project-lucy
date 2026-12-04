import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { GUARD_SCHEMA_VERSION, type NarrowingGuard } from "../runtime/authorization-write-liveness.js";
import { commitGuardedWalChange } from "./guarded-wal-commit.js";
import { persistWalNarrowingGuard } from "./wal-guard-authority.js";
import { importLegacyMigration } from "./wal-migration-import.js";
import { openPrivateAccessReader, openPrivateAccessWriter } from "./wal-location.js";
import { createOperationClaimWriter } from "./wal-operation-claims.js";
import type { PreparedWalChange } from "./wal-revision-commit.js";
import {
  readWalGuardState, recordWalRuntimeAck, reconcileCommittedGuardCutoff, releaseWalGuardAfterCutoff,
  unresolvedCommittedGuardCutoff, type GuardCutoffDataPlane, type GuardCutoffReconcileOutcome
} from "./wal-runtime-receipts.js";

const deps = { catalogRev: 0, sourceMapVersion: "sources", enabledTablesDigest: "tables", rowPolicyTemplateRev: 0 };
const prior = "a".repeat(64);
const candidate = "b".repeat(64);
const guard: NarrowingGuard = { schemaVersion: GUARD_SCHEMA_VERSION, operationId: "fixture-write", writerGeneration: 3,
  versionRef: prior, policyRef: candidate, effect: "revoke", affected: [], revokedSubjects: ["alice"] };
const identity = { operationId: guard.operationId, writerGeneration: guard.writerGeneration, activePolicyRev: 2 };
const openGuard: NarrowingGuard = { ...guard, operationId: "fixture-write-open", writerGeneration: 4,
  versionRef: candidate, policyRef: "c".repeat(64) };

async function withAuthority(run: (writer: Awaited<ReturnType<typeof openPrivateAccessWriter>>,
  reader: Awaited<ReturnType<typeof openPrivateAccessReader>>) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "lucy-wal-runtime-receipts-"));
  const writer = await openPrivateAccessWriter(root);
  const reader = await openPrivateAccessReader(root);
  try {
    expect(importLegacyMigration(writer, {
      sourceDigest: "1".repeat(64), recoveryRequired: false, guards: [], documentMetadata: {},
      roles: [{ id: "demo", enabled: true, spec: {} }], agents: [], tokens: [], rowPolicyTemplates: [], revokedTokens: [], deps
    }, { accessConfigDigest: prior, capabilityDigest: prior }).status).toBe("imported");
    // Mirrors the startup reconciliation: the imported rev-1 receipt is runtime-settled before any fresh commit.
    recordWalRuntimeAck(writer.db, { operationId: `migration-import-${"1".repeat(64)}`, activePolicyRev: 1 });
    await run(writer, reader);
  } finally {
    reader.close();
    writer.close();
    await rm(root, { recursive: true, force: true });
  }
}

function roleChange(): PreparedWalChange {
  return {
    operationId: guard.operationId, actor: "test-owner", requestDigest: "request", accessConfigDigest: candidate,
    expected: { policyRev: 1, accessCommitRev: 1, catalogRev: 0, templateRev: 0 }, deps,
    changedRoleIds: ["demo"], changedAgentIds: ["alice"], checkRows: () => "ok",
    applyPreparedRows(db, accessRev) {
      db.prepare("UPDATE roles SET object_version = 2, updated_commit_rev = ? WHERE role_id = 'demo'").run(accessRev);
      return undefined;
    }
  };
}

function secondChange(): PreparedWalChange {
  return {
    operationId: "fixture-write-next", actor: "test-owner", requestDigest: "request-next", accessConfigDigest: "c".repeat(64),
    expected: { policyRev: 2, accessCommitRev: 2, catalogRev: 0, templateRev: 0 }, deps,
    changedRoleIds: ["demo"], changedAgentIds: ["alice"], checkRows: () => "ok",
    applyPreparedRows(db, accessRev) {
      db.prepare("UPDATE roles SET object_version = 3, updated_commit_rev = ? WHERE role_id = 'demo'").run(accessRev);
      return undefined;
    }
  };
}

function activation() {
  return {
    installGuard: vi.fn(async () => ({ status: "active" as const, mode: "installed" as const })),
    activatePolicy: vi.fn(async () => true),
    confirmCutoff: vi.fn(async () => true),
    reconcileGuard: vi.fn(async () => undefined)
  };
}

function cutoffPeer(cut = true) {
  return {
    confirmCutoff: vi.fn<GuardCutoffDataPlane["confirmCutoff"]>(async () => cut),
    reconcileGuard: vi.fn<GuardCutoffDataPlane["reconcileGuard"]>(async () => undefined)
  };
}

/** Durable `committed_pending_cutoff`: the commit and the activation ack landed, the cutoff reply was dropped. */
async function commitWithDroppedCutoff(writer: Awaited<ReturnType<typeof openPrivateAccessWriter>>) {
  const peer = activation();
  peer.confirmCutoff.mockResolvedValue(false);
  expect(await commitGuardedWalChange(writer, roleChange(), guard, peer))
    .toMatchObject({ status: "recovery_required", receipt: { policyRev: 2, persisted: true, runtimeAck: true } });
}

/** An unrelated claim-level pending guard whose commit never landed. */
function installOpenGuard(writer: Awaited<ReturnType<typeof openPrivateAccessWriter>>) {
  expect(createOperationClaimWriter(writer)
    .claim({ operationId: openGuard.operationId, actor: "test-owner", requestDigest: "request-open" }))
    .toEqual({ status: "claimed" });
  expect(persistWalNarrowingGuard(writer.db, {
    guard: openGuard, currentPolicyRev: 2, actor: "test-owner", requestDigest: "request-open"
  })).toBe(true);
}

function markers(writer: Awaited<ReturnType<typeof openPrivateAccessWriter>>) {
  return writer.db.prepare("SELECT status FROM config_change_log WHERE operation_id = ? ORDER BY id").all(guard.operationId);
}

describe("committed guard cutoff reconcile", () => {
  it("prevents another revision from moving the catalog baseline during an external effect", async () => {
    await withAuthority(async (writer, reader) => {
      const catalog = {
        ...guard, operationId: "catalog-publication", policyRef: prior,
        revokedSubjects: [], catalogSourceKeys: []
      };
      const operations = createOperationClaimWriter(writer);
      const actor = "test-owner";
      const requestDigest = "catalog-request";
      for (const op of [catalog, { ...catalog, operationId: "competing-catalog-publication" }]) {
        expect(operations.claim({ operationId: op.operationId, actor, requestDigest })).toEqual({ status: "claimed" });
        expect(persistWalNarrowingGuard(writer.db, { guard: op, currentPolicyRev: 1, actor, requestDigest }))
          .toBe(op === catalog);
      }
      const peer = activation();
      expect(await commitGuardedWalChange(writer, roleChange(), undefined, peer)).toMatchObject({
        status: "not_committed", reason: "GUARD_CUTOFF_PENDING"
      });
      expect(peer.activatePolicy).not.toHaveBeenCalled();
      expect(reader.db.prepare("SELECT policy_rev FROM authority_metadata WHERE singleton = 1").pluck().get()).toBe(1);

      expect(operations.confirmNotCommitted({ operationId: catalog.operationId, writerGeneration: catalog.writerGeneration }))
        .toMatchObject({ status: "not_committed" });
      expect(await commitGuardedWalChange(writer, { ...roleChange(), operationId: "new-role-attempt" }, undefined, peer))
        .toMatchObject({ status: "committed", receipt: { policyRev: 2, runtimeAck: true } });
    });
  });

  it("releases the exact committed cutoff once the dropped acknowledgement is recovered, and an exact retry only re-reconciles the local copy", async () => {
    await withAuthority(async (writer, reader) => {
      await commitWithDroppedCutoff(writer);
      expect(readWalGuardState(reader.db, guard)).toMatchObject({ state: "committed_pending_cutoff", policyRev: 2 });
      // While the successor-write fence is up, an exact matching receipt still replays.
      expect(unresolvedCommittedGuardCutoff(writer.db))
        .toEqual({ operationId: guard.operationId, writerGeneration: guard.writerGeneration, policyRev: 2 });
      expect(createOperationClaimWriter(writer)
        .claim({ operationId: guard.operationId, actor: "test-owner", requestDigest: "request" }))
        .toMatchObject({ status: "committed", policyRev: 2 });

      const peer = cutoffPeer();
      await expect(reconcileCommittedGuardCutoff(writer.db, identity, peer)).resolves
        .toEqual({ status: "released", policyRev: 2 });
      expect(peer.confirmCutoff).toHaveBeenCalledTimes(1);
      expect(peer.confirmCutoff).toHaveBeenCalledWith(guard, 2);
      expect(peer.reconcileGuard).toHaveBeenCalledTimes(1);
      expect(readWalGuardState(reader.db, guard)).toMatchObject({ state: "committed_and_drained", policyRev: 2 });
      expect(unresolvedCommittedGuardCutoff(writer.db)).toBeNull();
      const before = markers(writer);
      const resolvedAt = writer.db.prepare("SELECT resolved_at FROM revocation_guards WHERE operation_id = ?")
        .pluck().get(guard.operationId);
      expect(resolvedAt).toBeTruthy();

      // Repeated callback after the transition: local IPC reconcile only — no
      // re-confirmation, no duplicate marker, no second durable release.
      await expect(reconcileCommittedGuardCutoff(writer.db, identity, peer)).resolves
        .toEqual({ status: "reconciled", policyRev: 2 });
      expect(peer.confirmCutoff).toHaveBeenCalledTimes(1);
      expect(peer.reconcileGuard).toHaveBeenCalledTimes(2);
      expect(markers(writer)).toEqual(before);
      expect(writer.db.prepare("SELECT resolved_at FROM revocation_guards WHERE operation_id = ?")
        .pluck().get(guard.operationId)).toBe(resolvedAt);

      // Fence down: a fresh successor write commits on the settled current revision.
      expect(await commitGuardedWalChange(writer, secondChange(), undefined, activation()))
        .toMatchObject({ status: "committed", receipt: { policyRev: 3, runtimeAck: true } });
    });
  });

  it("never releases without the exact durable runtime ack, never clears an unproven pending claim, and settles after the ack is recovered", async () => {
    await withAuthority(async (writer, reader) => {
      const pending = activation();
      pending.activatePolicy.mockResolvedValue(false);
      expect(await commitGuardedWalChange(writer, roleChange(), guard, pending))
        .toMatchObject({ status: "committed", receipt: { policyRev: 2, runtimeAck: false } });
      expect(readWalGuardState(reader.db, guard)).toBeNull();

      const peer = cutoffPeer();
      await expect(reconcileCommittedGuardCutoff(writer.db, identity, peer)).resolves
        .toEqual({ status: "unresolved", reason: "ack_unproven", policyRev: 2 });
      expect(peer.confirmCutoff).not.toHaveBeenCalled();
      expect(peer.reconcileGuard).not.toHaveBeenCalled();
      expect(readWalGuardState(reader.db, guard)).toBeNull();

      installOpenGuard(writer);
      await expect(reconcileCommittedGuardCutoff(writer.db, {
        operationId: openGuard.operationId, writerGeneration: openGuard.writerGeneration, activePolicyRev: 2
      }, peer)).resolves.toEqual({ status: "unresolved", reason: "commit_unproven", policyRev: null });
      expect(peer.confirmCutoff).not.toHaveBeenCalled();
      expect(writer.db.prepare("SELECT status FROM idempotency_keys WHERE operation_id = ?")
        .pluck().get(openGuard.operationId)).toBe("claimed");
      expect(writer.db.prepare("SELECT state FROM revocation_guards WHERE operation_id = ?")
        .pluck().get(openGuard.operationId)).toBe("pending");

      // The recovered ack settles the original guard through the same reconcile.
      expect(recordWalRuntimeAck(writer.db, { operationId: guard.operationId, activePolicyRev: 2 })?.runtimeAck).toBe(true);
      await expect(reconcileCommittedGuardCutoff(writer.db, identity, peer)).resolves
        .toEqual({ status: "released", policyRev: 2 });
      expect(peer.confirmCutoff).toHaveBeenCalledTimes(1);
      expect(readWalGuardState(reader.db, guard)).toMatchObject({ state: "committed_and_drained", policyRev: 2 });
      expect(writer.db.prepare("SELECT state FROM revocation_guards WHERE operation_id = ?")
        .pluck().get(openGuard.operationId)).toBe("pending");
    });
  });

  it("converges competing reconcile callbacks onto one durable release and releases no unrelated guard", async () => {
    await withAuthority(async (writer, reader) => {
      await commitWithDroppedCutoff(writer);
      installOpenGuard(writer);
      const first = cutoffPeer();
      const second = cutoffPeer();
      const results = await Promise.all([
        reconcileCommittedGuardCutoff(writer.db, identity, first),
        reconcileCommittedGuardCutoff(writer.db, identity, second)
      ]);
      for (const outcome of results) {
        expect(outcome).not.toBeNull();
        expect(["released", "reconciled"]).toContain((outcome as GuardCutoffReconcileOutcome).status);
      }
      expect(results.map((outcome) => outcome!.status)).toContain("released");
      expect(readWalGuardState(reader.db, guard)).toMatchObject({ state: "committed_and_drained", policyRev: 2 });
      expect(markers(writer)).toEqual([{ status: "committed" }, { status: "runtime_activated" }]);
      expect(writer.db.prepare("SELECT state FROM revocation_guards WHERE operation_id = ?")
        .pluck().get(openGuard.operationId)).toBe("pending");
      expect(writer.db.prepare("SELECT status FROM idempotency_keys WHERE operation_id = ?")
        .pluck().get(openGuard.operationId)).toBe("claimed");
      await expect(reconcileCommittedGuardCutoff(writer.db, identity, cutoffPeer())).resolves
        .toEqual({ status: "reconciled", policyRev: 2 });
    });
  });

  it("binds reconcile to the exact operation, generation and revision, and refuses to release once the authority advanced", async () => {
    await withAuthority(async (writer, reader) => {
      await commitWithDroppedCutoff(writer);
      const peer = cutoffPeer();
      // Wrong generation / operation id: nothing exists under those keys; no IPC is ever attempted.
      await expect(reconcileCommittedGuardCutoff(writer.db, { ...identity, writerGeneration: 4 }, peer)).resolves
        .toEqual({ status: "not_pending" });
      await expect(reconcileCommittedGuardCutoff(writer.db, { ...identity, operationId: "other-operation" }, peer)).resolves
        .toEqual({ status: "not_pending" });
      // The attested active revision is not the guard's committed binding.
      await expect(reconcileCommittedGuardCutoff(writer.db, { ...identity, activePolicyRev: 1 }, peer)).resolves
        .toEqual({ status: "unresolved", reason: "revision_mismatch", policyRev: 2 });
      // Inside a transaction the reconcile refuses outright.
      let nested: Promise<GuardCutoffReconcileOutcome | null> | undefined;
      writer.db.transaction(() => { nested = reconcileCommittedGuardCutoff(writer.db, identity, peer); })();
      await expect(nested!).resolves.toBeNull();
      // A rejected cutoff proof leaves every durable byte untouched.
      await expect(reconcileCommittedGuardCutoff(writer.db, identity, cutoffPeer(false))).resolves
        .toEqual({ status: "unresolved", reason: "cutoff_unconfirmed", policyRev: 2 });
      // The release CAS cannot be pinned off the exact current revision.
      expect(releaseWalGuardAfterCutoff(writer.db, { ...identity, downstreamCut: true, expectedAuthorityRev: 9 })).toBe(false);
      expect(peer.confirmCutoff).not.toHaveBeenCalled();
      expect(readWalGuardState(reader.db, guard)).toMatchObject({ state: "committed_pending_cutoff", policyRev: 2 });

      expect(await commitGuardedWalChange(writer, secondChange(), undefined, activation())).toMatchObject({
        status: "not_committed", reason: "GUARD_CUTOFF_PENDING"
      });
      expect(writer.db.prepare("SELECT 1 FROM idempotency_keys WHERE operation_id = ?")
        .get(secondChange().operationId)).toBeUndefined();
      expect(unresolvedCommittedGuardCutoff(writer.db)).toMatchObject({ policyRev: 2 });
      await expect(reconcileCommittedGuardCutoff(writer.db, identity, cutoffPeer())).resolves
        .toEqual({ status: "released", policyRev: 2 });
      expect(await commitGuardedWalChange(writer, secondChange(), undefined, activation()))
        .toMatchObject({ status: "committed", receipt: { policyRev: 3, runtimeAck: true } });
      expect(unresolvedCommittedGuardCutoff(writer.db)).toBeNull();
      await expect(reconcileCommittedGuardCutoff(writer.db, identity, cutoffPeer())).resolves
        .toEqual({ status: "unresolved", reason: "later_revision", policyRev: 2 });
      expect(readWalGuardState(reader.db, guard)).toMatchObject({ state: "committed_and_drained", policyRev: 2 });
      expect(writer.db.prepare("SELECT COUNT(*) FROM revocation_guards WHERE state = 'released'").pluck().get()).toBe(1);
    });
  });
});
