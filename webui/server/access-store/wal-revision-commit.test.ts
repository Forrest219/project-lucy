import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { openPrivateAccessReader, openPrivateAccessWriter } from "./wal-location.js";
import { commitPreparedWalRevision, type PreparedWalChange } from "./wal-revision-commit.js";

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
        expect(attempt).toEqual({ status: "uncertain" });
        expect(db.prepare("SELECT object_version FROM roles").pluck().get()).toBe(1);
        expect(db.prepare("SELECT status FROM idempotency_keys").pluck().get()).toBe("claimed");
        expect(db.prepare("SELECT state, policy_rev FROM revocation_guards").get()).toEqual({ state: "pending", policy_rev: null });
        expect(db.prepare("SELECT COUNT(*) FROM policy_revisions").pluck().get()).toBe(0);
      } finally {
        writer.close();
      }
    });
  });
});
