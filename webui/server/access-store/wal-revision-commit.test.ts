import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { openPrivateAccessReader, openPrivateAccessWriter } from "./wal-location.js";
import { commitPreparedWalRevision, type PreparedWalChange } from "./wal-revision-commit.js";
import { recordWalRuntimeAck, releaseWalGuardAfterCutoff } from "./wal-runtime-receipts.js";
import { readWalRollbackProof } from "./wal-rollback-proof.js";

async function withAuthority(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "lucy-wal-commit-"));
  try {
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const initial: PreparedWalChange["expected"] = { policyRev: 0, accessCommitRev: 0, catalogRev: 0, templateRev: 0 };
function roleEdit(operationId: string): PreparedWalChange {
  return {
    operationId, actor: "owner", requestDigest: `request-${operationId}`, expected: initial,
    accessConfigDigest: "result", changedRoleIds: ["reporting"], changedAgentIds: [],
    deps: { catalogRev: 0, rowPolicyTemplateRev: 0, sourceMapVersion: "sources", enabledTablesDigest: "tables" },
    checkRows: () => "ok", applyPreparedRows: (db, rev) => {
      db.prepare("UPDATE roles SET object_version = object_version + 1, updated_commit_rev = ? WHERE role_id = 'reporting'").run(rev);
      return undefined;
    }
  };
}

describe("short SQLite authority commit", () => {
  it("publishes one revision and receipt together, then fences a concurrent draft from the same shared baseline", async () => {
    await withAuthority(async (root) => {
      const writer = await openPrivateAccessWriter(root);
      const otherWriter = await openPrivateAccessWriter(root);
      const reader = await openPrivateAccessReader(root);
      try {
        const before = writer.db;
        const observed = reader.db;
        before.exec(`UPDATE migration_state SET status = 'completed';
          INSERT INTO roles VALUES ('reporting', 1, 1, '{}', 1, 'initial', 'initial');
          INSERT INTO idempotency_keys (operation_id, actor, request_digest, status, created_at, updated_at)
          VALUES ('A', 'owner', 'request-A', 'claimed', 'initial', 'initial'), ('B', 'owner', 'request-B', 'claimed', 'initial', 'initial');`);
        expect(before.transaction(() => commitPreparedWalRevision(before, roleEdit("A")))()).toEqual({
          status: "not_committed", code: "INCONSISTENT_AUTHORITY"
        });
        const received = commitPreparedWalRevision(before, {
          ...roleEdit("A"), applyPreparedRows(db, rev) {
            roleEdit("A").applyPreparedRows(db, rev);
            expect(observed.prepare("SELECT object_version FROM roles").pluck().get()).toBe(1);
            expect(observed.prepare("SELECT COUNT(*) FROM policy_revisions").pluck().get()).toBe(0);
            return undefined;
          }
        });
        expect(received).toMatchObject({ status: "committed", persisted: true, runtimeAck: false, notice: { baseRev: 0, newRev: 1 } });
        expect(observed.prepare("SELECT policy_rev, access_commit_rev FROM authority_metadata").get()).toEqual({ policy_rev: 1, access_commit_rev: 1 });
        expect(observed.prepare("SELECT persisted, runtime_ack FROM idempotency_keys WHERE operation_id = 'A'").get()).toEqual({ persisted: 1, runtime_ack: 0 });
        const checkRows = vi.fn<PreparedWalChange["checkRows"]>(() => "ok");
        expect(commitPreparedWalRevision(otherWriter.db, { ...roleEdit("B"), checkRows })).toEqual({ status: "not_committed", code: "DEPENDENCIES_CHANGED" });
        expect(checkRows).not.toHaveBeenCalled();
        expect(observed.prepare("SELECT object_version FROM roles").pluck().get()).toBe(2);
      } finally {
        reader.close();
        otherWriter.close();
        writer.close();
      }
    });
  });

  it("rolls back affected rows when a later durable write fails and keeps the exact guard pending", async () => {
    await withAuthority(async (root) => {
      const writer = await openPrivateAccessWriter(root);
      try {
        const db = writer.db;
        db.exec(`UPDATE migration_state SET status = 'completed';
          INSERT INTO roles VALUES ('reporting', 1, 1, '{}', 1, 'initial', 'initial');
          INSERT INTO idempotency_keys (operation_id, actor, request_digest, status, created_at, updated_at)
          VALUES ('A', 'owner', 'request-A', 'claimed', 'initial', 'initial');
          INSERT INTO revocation_guards (operation_id, writer_generation, state, guard, installed_at)
          VALUES ('A', 7, 'pending', '{}', 'initial');
          CREATE TRIGGER fail_ledger BEFORE INSERT ON config_change_log BEGIN SELECT RAISE(ABORT, 'fixture'); END;`);
        expect(commitPreparedWalRevision(db, roleEdit("A"))).toEqual({ status: "not_committed", code: "GUARD_UNVERIFIED" });
        const attempt = commitPreparedWalRevision(db, { ...roleEdit("A"), guardGeneration: 7 });
        expect(attempt).toEqual({ status: "not_committed", code: "WRITE_TRANSACTION_ROLLED_BACK" });
        expect(db.prepare("SELECT object_version FROM roles").pluck().get()).toBe(1);
        expect(db.prepare("SELECT status FROM idempotency_keys").pluck().get()).toBe("claimed");
        expect(db.prepare("SELECT state, policy_rev FROM revocation_guards").get()).toEqual({ state: "pending", policy_rev: null });
        expect(db.prepare("SELECT COUNT(*) FROM policy_revisions").pluck().get()).toBe(0);
      } finally {
        writer.close();
      }
    });
  });

  it("separates the exact runtime receipt from cutoff proof and releases only its own guard", async () => {
    await withAuthority(async (root) => {
      const writer = await openPrivateAccessWriter(root);
      try {
        const db = writer.db;
        db.exec(`UPDATE migration_state SET status = 'completed';
          INSERT INTO roles VALUES ('reporting', 1, 1, '{}', 1, 'initial', 'initial');
          INSERT INTO idempotency_keys (operation_id, actor, request_digest, status, created_at, updated_at)
          VALUES ('A', 'owner', 'request-A', 'claimed', 'initial', 'initial'), ('B', 'owner', 'request-B', 'claimed', 'initial', 'initial');
          INSERT INTO revocation_guards (operation_id, writer_generation, state, guard, installed_at)
          VALUES ('A', 7, 'pending', '{}', 'initial'), ('B', 8, 'pending', '{}', 'initial');`);
        const received = commitPreparedWalRevision(db, { ...roleEdit("A"), guardGeneration: 7 });
        expect(received).toMatchObject({ status: "committed", runtimeAck: false, notice: { newRev: 1 } });
        const proof = { operationId: "A", writerGeneration: 7, activePolicyRev: 1, downstreamCut: true };
        expect(releaseWalGuardAfterCutoff(db, proof)).toBe(false);
        expect(recordWalRuntimeAck(db, { operationId: "A", activePolicyRev: 2 })).toBeNull();
        expect(recordWalRuntimeAck(db, proof)).toEqual({ operationId: "A", policyRev: 1, persisted: true, runtimeAck: true });
        expect(recordWalRuntimeAck(db, proof)).toMatchObject({ runtimeAck: true });
        expect(releaseWalGuardAfterCutoff(db, { ...proof, downstreamCut: false })).toBe(false);
        expect(releaseWalGuardAfterCutoff(db, { ...proof, writerGeneration: 8 })).toBe(false);
        expect(releaseWalGuardAfterCutoff(db, proof)).toBe(true);
        expect(releaseWalGuardAfterCutoff(db, proof)).toBe(true);
        expect(db.prepare("SELECT operation_id, state FROM revocation_guards ORDER BY operation_id").all()).toEqual([
          { operation_id: "A", state: "released" }, { operation_id: "B", state: "pending" }
        ]);
      } finally {
        writer.close();
      }
    });
  });

  it("admits rollback proof only after active guards and runtime receipts settle, and retains revocations", async () => {
    await withAuthority(async (root) => {
      const writer = await openPrivateAccessWriter(root);
      const reader = await openPrivateAccessReader(root);
      try {
        const db = writer.db;
        expect(readWalRollbackProof(reader)).toEqual({ status: "blocked", reason: "authority_unverified" });
        db.exec(`UPDATE migration_state SET status = 'completed', source_digest = 'verified-old';
          INSERT INTO roles VALUES ('reporting', 1, 1, '{}', 1, 'initial', 'initial');
          INSERT INTO revoked_tokens VALUES ('sha256:already-revoked', 'yesterday', NULL);
          INSERT INTO idempotency_keys (operation_id, actor, request_digest, status, created_at, updated_at)
          VALUES ('A', 'owner', 'request-A', 'claimed', 'initial', 'initial');
          INSERT INTO revocation_guards (operation_id, writer_generation, state, guard, installed_at)
          VALUES ('A', 7, 'pending', '{}', 'initial');`);
        expect(commitPreparedWalRevision(db, { ...roleEdit("A"), guardGeneration: 7 }).status).toBe("committed");
        expect(readWalRollbackProof(reader)).toEqual({ status: "blocked", reason: "active_guards" });
        const proof = { operationId: "A", writerGeneration: 7, activePolicyRev: 1, downstreamCut: true };
        expect(recordWalRuntimeAck(db, proof)?.runtimeAck).toBe(true);
        expect(readWalRollbackProof(reader)).toEqual({ status: "blocked", reason: "active_guards" });
        expect(releaseWalGuardAfterCutoff(db, proof)).toBe(true);
        expect(readWalRollbackProof(reader)).toMatchObject({ status: "verified", policyRev: 1, sourceDigest: "verified-old",
          revokedTokens: [{ tokenHash: "sha256:already-revoked" }], operationReceipts: [{ operationId: "A", policyRev: 1 }] });
        db.exec(`INSERT INTO idempotency_keys (operation_id, actor, request_digest, status, created_at, updated_at)
          VALUES ('B', 'owner', 'request-B', 'claimed', 'initial', 'initial')`);
        expect(readWalRollbackProof(reader)).toEqual({ status: "blocked", reason: "unsettled_operations" });
      } finally {
        reader.close();
        writer.close();
      }
    });
  });

  it("refuses a fresh commit while the current revision's runtime receipt is unacknowledged", async () => {
    await withAuthority(async (root) => {
      const writer = await openPrivateAccessWriter(root);
      try {
        const db = writer.db;
        db.exec(`UPDATE migration_state SET status = 'completed';
          INSERT INTO roles VALUES ('reporting', 1, 1, '{}', 1, 'initial', 'initial');
          INSERT INTO idempotency_keys (operation_id, actor, request_digest, status, created_at, updated_at)
          VALUES ('A', 'owner', 'request-A', 'claimed', 'initial', 'initial'), ('B', 'owner', 'request-B', 'claimed', 'initial', 'initial');`);
        expect(commitPreparedWalRevision(db, roleEdit("A"))).toMatchObject({ status: "committed", notice: { newRev: 1 } });
        // The pending CURRENT runtime confirmation fences the next fresh commit…
        expect(commitPreparedWalRevision(db, { ...roleEdit("B"), expected: { ...initial, policyRev: 1, accessCommitRev: 1 } }))
          .toEqual({ status: "not_committed", code: "RUNTIME_ACK_PENDING" });
        expect(db.prepare("SELECT status FROM idempotency_keys WHERE operation_id = 'B'").pluck().get()).toBe("claimed");
        expect(db.prepare("SELECT COUNT(*) FROM policy_revisions").pluck().get()).toBe(1);
        // …and only the exact durable ack of the current revision unblocks it.
        expect(recordWalRuntimeAck(db, { operationId: "A", activePolicyRev: 1 })?.runtimeAck).toBe(true);
        expect(commitPreparedWalRevision(db, { ...roleEdit("B"), expected: { ...initial, policyRev: 1, accessCommitRev: 1 } }))
          .toMatchObject({ status: "committed", notice: { baseRev: 1, newRev: 2 } });
      } finally {
        writer.close();
      }
    });
  });

  it("bounds each dependency generation to the current generation or exactly one real publication ahead", async () => {
    await withAuthority(async (root) => {
      const writer = await openPrivateAccessWriter(root);
      try {
        const db = writer.db;
        db.exec(`UPDATE migration_state SET status = 'completed';
          INSERT INTO roles VALUES ('reporting', 1, 1, '{}', 1, 'initial', 'initial');
          INSERT INTO idempotency_keys (operation_id, actor, request_digest, status, created_at, updated_at)
          VALUES ('A', 'owner', 'request-A', 'claimed', 'initial', 'initial');`);
        const jump = { ...roleEdit("A"), deps: { ...roleEdit("A").deps, catalogRev: 2 } };
        expect(commitPreparedWalRevision(db, jump)).toEqual({ status: "not_committed", code: "DEPENDENCIES_CHANGED" });
        const templateJump = { ...roleEdit("A"), deps: { ...roleEdit("A").deps, rowPolicyTemplateRev: 2 } };
        expect(commitPreparedWalRevision(db, templateJump)).toEqual({ status: "not_committed", code: "DEPENDENCIES_CHANGED" });
        expect(db.prepare("SELECT COUNT(*) FROM policy_revisions").pluck().get()).toBe(0);
        expect(db.prepare("SELECT catalog_rev, row_policy_template_rev FROM authority_metadata").get())
          .toEqual({ catalog_rev: 0, row_policy_template_rev: 0 });

        const oneAhead = {
          ...roleEdit("A"),
          deps: { ...roleEdit("A").deps, catalogRev: 1, sourceMapVersion: "sources-v2", enabledTablesDigest: "tables-v2" }
        };
        expect(commitPreparedWalRevision(db, oneAhead)).toMatchObject({ status: "committed", notice: { newRev: 1 } });
        expect(db.prepare("SELECT catalog_rev, source_map_version FROM policy_revisions WHERE policy_rev = 1").get())
          .toEqual({ catalog_rev: 1, source_map_version: "sources-v2" });
        expect(db.prepare("SELECT catalog_rev FROM authority_metadata").pluck().get()).toBe(1);
      } finally {
        writer.close();
      }
    });
  });
});
