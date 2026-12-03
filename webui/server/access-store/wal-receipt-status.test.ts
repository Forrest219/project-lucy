import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openPrivateAccessReader, openPrivateAccessWriter } from "./wal-location.js";
import type { WalConnection } from "./wal-schema.js";
import { createOperationClaimWriter } from "./wal-operation-claims.js";
import { commitPreparedWalRevision, type PreparedWalChange, type WalCommitBaseline } from "./wal-revision-commit.js";
import { recordWalRuntimeAck } from "./wal-runtime-receipts.js";
import { createWalReceiptStatusLookup, readWalOperationReceipt } from "./wal-receipt-status.js";

async function withAuthority(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "lucy-wal-receipt-status-"));
  try {
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function seedSchemaBaseline(writer: WalConnection): void {
  writer.db.exec(`UPDATE migration_state SET status = 'completed';
    INSERT INTO roles VALUES ('reporting', 1, 1, '{}', 1, 'initial', 'initial');`);
}

function roleEdit(
  operationId: string,
  actor: string,
  base: WalCommitBaseline
): PreparedWalChange {
  return {
    operationId,
    actor,
    requestDigest: `request-${operationId}`,
    expected: base,
    accessConfigDigest: `cfg-${operationId}`,
    changedRoleIds: ["reporting"],
    changedAgentIds: [],
    deps: { catalogRev: 0, rowPolicyTemplateRev: 0, sourceMapVersion: "sources", enabledTablesDigest: "tables" },
    checkRows: () => "ok",
    applyPreparedRows: (db, rev) => {
      db.prepare("UPDATE roles SET object_version = object_version + 1, updated_commit_rev = ? WHERE role_id = 'reporting'")
        .run(rev);
      return undefined;
    }
  };
}

/** Real claim + real short commit against the authority. Returns the new rev. */
function commitRoleEdit(writer: WalConnection, operationId: string, actor: string, base: WalCommitBaseline): number {
  expect(createOperationClaimWriter(writer).claim({
    operationId, actor, requestDigest: `request-${operationId}`
  })).toEqual({ status: "claimed" });
  const baseline = { ...base, policyRev: base.policyRev };
  const outcome = commitPreparedWalRevision(writer.db, roleEdit(operationId, actor, baseline));
  expect(outcome).toMatchObject({ status: "committed", persisted: true, runtimeAck: false });
  if (outcome.status !== "committed") throw new Error("commit failed in test setup");
  return outcome.notice.newRev;
}

const GENESIS: WalCommitBaseline = { policyRev: 0, accessCommitRev: 0, catalogRev: 0, templateRev: 0 };

describe("readWalOperationReceipt (REQ-0171 T06/T09 authoritative receipt lookup)", () => {
  it("reports missing for an unknown operation", async () => {
    await withAuthority(async (root) => {
      const writer = await openPrivateAccessWriter(root);
      const reader = await openPrivateAccessReader(root);
      try {
        seedSchemaBaseline(writer);
        const lookup = createWalReceiptStatusLookup(reader.db);
        expect(lookup.lookupOperationReceipt("OP-UNKNOWN")).toEqual({ kind: "missing" });
      } finally {
        reader.close();
        writer.close();
      }
    });
  });

  it("reports claimed for an in-flight operation through the read-only connection", async () => {
    await withAuthority(async (root) => {
      const writer = await openPrivateAccessWriter(root);
      const reader = await openPrivateAccessReader(root);
      try {
        seedSchemaBaseline(writer);
        expect(createOperationClaimWriter(writer).claim({
          operationId: "OP-CLAIM", actor: "uid-owner", requestDigest: "request-OP-CLAIM"
        })).toEqual({ status: "claimed" });
        expect(createWalReceiptStatusLookup(reader.db).lookupOperationReceipt("OP-CLAIM"))
          .toEqual({ kind: "claimed", operationId: "OP-CLAIM", claimActor: "uid-owner" });
      } finally {
        reader.close();
        writer.close();
      }
    });
  });

  it("reports the recorded not_committed and recovery_required terminal markers", async () => {
    await withAuthority(async (root) => {
      const writer = await openPrivateAccessWriter(root);
      const reader = await openPrivateAccessReader(root);
      try {
        seedSchemaBaseline(writer);
        writer.db.exec(`INSERT INTO idempotency_keys
            (operation_id, actor, request_digest, status, created_at, updated_at)
          VALUES ('OP-NC', 'uid-owner', 'request-OP-NC', 'not_committed', 't', 't'),
                 ('OP-REC', 'uid-owner', 'request-OP-REC', 'recovery_required', 't', 't');`);
        const lookup = createWalReceiptStatusLookup(reader.db);
        expect(lookup.lookupOperationReceipt("OP-NC"))
          .toEqual({ kind: "not_committed", operationId: "OP-NC", claimActor: "uid-owner" });
        expect(lookup.lookupOperationReceipt("OP-REC"))
          .toEqual({ kind: "recovery_required", operationId: "OP-REC", claimActor: "uid-owner" });
      } finally {
        reader.close();
        writer.close();
      }
    });
  });

  it("surfaces persisted commit separately from runtime ack, at the exact policy revision", async () => {
    await withAuthority(async (root) => {
      const writer = await openPrivateAccessWriter(root);
      const reader = await openPrivateAccessReader(root);
      try {
        seedSchemaBaseline(writer);
        const rev = commitRoleEdit(writer, "OP-COMMIT", "uid-owner", GENESIS);
        expect(rev).toBe(1);
        const lookup = createWalReceiptStatusLookup(reader.db);
        expect(lookup.lookupOperationReceipt("OP-COMMIT")).toEqual({
          kind: "committed", operationId: "OP-COMMIT", claimActor: "uid-owner",
          policyRev: 1, runtimeAck: false
        });
        expect(readWalOperationReceipt(writer.db, "OP-COMMIT")).toEqual({
          kind: "committed", operationId: "OP-COMMIT", claimActor: "uid-owner",
          policyRev: 1, runtimeAck: false
        });
        expect(recordWalRuntimeAck(writer.db, { operationId: "OP-COMMIT", activePolicyRev: rev }))
          .toEqual({ operationId: "OP-COMMIT", policyRev: 1, persisted: true, runtimeAck: true });
        expect(lookup.lookupOperationReceipt("OP-COMMIT")).toEqual({
          kind: "committed", operationId: "OP-COMMIT", claimActor: "uid-owner",
          policyRev: 1, runtimeAck: true
        });
      } finally {
        reader.close();
        writer.close();
      }
    });
  });

  it("keeps the ack receipt readable on a cold-restarted control plane", async () => {
    await withAuthority(async (root) => {
      const first = await openPrivateAccessWriter(root);
      seedSchemaBaseline(first);
      const rev = commitRoleEdit(first, "OP-RESTART", "uid-owner", GENESIS);
      expect(rev).toBe(1);
      first.close(); // control plane stops before any data-plane activation lands

      const restarted = await openPrivateAccessWriter(root);
      try {
        expect(recordWalRuntimeAck(restarted.db, { operationId: "OP-RESTART", activePolicyRev: rev }))
          .toMatchObject({ operationId: "OP-RESTART", policyRev: 1, persisted: true, runtimeAck: true });
      } finally {
        restarted.close();
      }

      const reader = await openPrivateAccessReader(root);
      try {
        expect(createWalReceiptStatusLookup(reader.db).lookupOperationReceipt("OP-RESTART")).toEqual({
          kind: "committed", operationId: "OP-RESTART", claimActor: "uid-owner",
          policyRev: 1, runtimeAck: true
        });
      } finally {
        reader.close();
      }
    });
  });

  it("fails closed on a stale or mismatched recorded revision", async () => {
    await withAuthority(async (root) => {
      const writer = await openPrivateAccessWriter(root);
      const reader = await openPrivateAccessReader(root);
      try {
        seedSchemaBaseline(writer);
        const rev = commitRoleEdit(writer, "OP-STALE", "uid-owner", GENESIS);
        expect(recordWalRuntimeAck(writer.db, { operationId: "OP-STALE", activePolicyRev: rev }))
          .toMatchObject({ runtimeAck: true });
        writer.db.prepare("UPDATE idempotency_keys SET policy_rev = 99 WHERE operation_id = ?").run("OP-STALE");
        const lookup = createWalReceiptStatusLookup(reader.db);
        expect(lookup.lookupOperationReceipt("OP-STALE")).toEqual({
          kind: "inconsistent", operationId: "OP-STALE", claimActor: "uid-owner"
        });
      } finally {
        reader.close();
        writer.close();
      }
    });
  });

  it("fails closed when the stored receipt disagrees with the row flags", async () => {
    await withAuthority(async (root) => {
      const writer = await openPrivateAccessWriter(root);
      const reader = await openPrivateAccessReader(root);
      try {
        seedSchemaBaseline(writer);
        commitRoleEdit(writer, "OP-TAMPER", "uid-owner", GENESIS);
        writer.db.prepare(
          "UPDATE idempotency_keys SET receipt = json_set(receipt, '$.runtimeAck', json('true')) WHERE operation_id = ?"
        ).run("OP-TAMPER");
        expect(createWalReceiptStatusLookup(reader.db).lookupOperationReceipt("OP-TAMPER")).toEqual({
          kind: "inconsistent", operationId: "OP-TAMPER", claimActor: "uid-owner"
        });
      } finally {
        reader.close();
        writer.close();
      }
    });
  });

  it("requires the durable runtime_activated audit marker before admitting runtimeAck", async () => {
    await withAuthority(async (root) => {
      const writer = await openPrivateAccessWriter(root);
      const reader = await openPrivateAccessReader(root);
      try {
        seedSchemaBaseline(writer);
        commitRoleEdit(writer, "OP-ACKNOPROOF", "uid-owner", GENESIS);
        writer.db.prepare("UPDATE idempotency_keys SET runtime_ack = 1 WHERE operation_id = ?").run("OP-ACKNOPROOF");
        writer.db.prepare(
          "UPDATE idempotency_keys SET receipt = json_set(receipt, '$.runtimeAck', json('true')) WHERE operation_id = ?"
        ).run("OP-ACKNOPROOF");
        expect(createWalReceiptStatusLookup(reader.db).lookupOperationReceipt("OP-ACKNOPROOF")).toEqual({
          kind: "inconsistent", operationId: "OP-ACKNOPROOF", claimActor: "uid-owner"
        });
      } finally {
        reader.close();
        writer.close();
      }
    });
  });

  it("requires the durable committed audit marker before admitting committed", async () => {
    await withAuthority(async (root) => {
      const writer = await openPrivateAccessWriter(root);
      const reader = await openPrivateAccessReader(root);
      try {
        seedSchemaBaseline(writer);
        commitRoleEdit(writer, "OP-NOAUDIT", "uid-owner", GENESIS);
        writer.db.prepare("DELETE FROM config_change_log WHERE operation_id = ? AND status = 'committed'").run("OP-NOAUDIT");
        expect(createWalReceiptStatusLookup(reader.db).lookupOperationReceipt("OP-NOAUDIT")).toEqual({
          kind: "inconsistent", operationId: "OP-NOAUDIT", claimActor: "uid-owner"
        });
      } finally {
        reader.close();
        writer.close();
      }
    });
  });

  it("fails closed when a claimed operation carries terminal evidence", async () => {
    await withAuthority(async (root) => {
      const writer = await openPrivateAccessWriter(root);
      const reader = await openPrivateAccessReader(root);
      try {
        seedSchemaBaseline(writer);
        expect(createOperationClaimWriter(writer).claim({
          operationId: "OP-PHANTOM", actor: "uid-owner", requestDigest: "request-OP-PHANTOM"
        })).toEqual({ status: "claimed" });
        writer.db.prepare(
          `INSERT INTO config_change_log (operation_id, actor, kind, status, summary, recorded_at)
           VALUES (?, 'uid-owner', 'access_policy', 'committed', ?, 't')`
        ).run("OP-PHANTOM", JSON.stringify({
          operationId: "OP-PHANTOM", policyRev: 1, persisted: true, runtimeAck: false
        }));
        expect(createWalReceiptStatusLookup(reader.db).lookupOperationReceipt("OP-PHANTOM")).toEqual({
          kind: "inconsistent", operationId: "OP-PHANTOM", claimActor: "uid-owner"
        });
      } finally {
        reader.close();
        writer.close();
      }
    });
  });

  it("accepts only the exact committed audit summary (persisted true, runtimeAck false)", async () => {
    await withAuthority(async (root) => {
      const writer = await openPrivateAccessWriter(root);
      const reader = await openPrivateAccessReader(root);
      try {
        seedSchemaBaseline(writer);
        const committedRev = commitRoleEdit(writer, "OP-EXACTC", "uid-owner", GENESIS);
        expect(recordWalRuntimeAck(writer.db, { operationId: "OP-EXACTC", activePolicyRev: committedRev }))
          .toMatchObject({ runtimeAck: true });
        commitRoleEdit(writer, "OP-EXACTP", "uid-owner", { ...GENESIS, policyRev: 1, accessCommitRev: 1 });
        // A committed marker claiming activation is a contradiction, not a faster ack.
        writer.db.prepare(
          "UPDATE config_change_log SET summary = json_set(summary, '$.runtimeAck', json('true')) WHERE operation_id = ? AND status = 'committed'"
        ).run("OP-EXACTC");
        // A committed marker that forgot the persisted stage is contradictory too.
        writer.db.prepare(
          "UPDATE config_change_log SET summary = json_set(summary, '$.persisted', json('false')) WHERE operation_id = ? AND status = 'committed'"
        ).run("OP-EXACTP");
        const lookup = createWalReceiptStatusLookup(reader.db);
        expect(lookup.lookupOperationReceipt("OP-EXACTC"))
          .toEqual({ kind: "inconsistent", operationId: "OP-EXACTC", claimActor: "uid-owner" });
        expect(lookup.lookupOperationReceipt("OP-EXACTP"))
          .toEqual({ kind: "inconsistent", operationId: "OP-EXACTP", claimActor: "uid-owner" });
      } finally {
        reader.close();
        writer.close();
      }
    });
  });

  it("accepts only the exact runtime_activated audit summary (persisted true, runtimeAck true)", async () => {
    await withAuthority(async (root) => {
      const writer = await openPrivateAccessWriter(root);
      const reader = await openPrivateAccessReader(root);
      try {
        seedSchemaBaseline(writer);
        const rev = commitRoleEdit(writer, "OP-EXACTA", "uid-owner", GENESIS);
        expect(recordWalRuntimeAck(writer.db, { operationId: "OP-EXACTA", activePolicyRev: rev }))
          .toMatchObject({ runtimeAck: true });
        commitRoleEdit(writer, "OP-EXACTB", "uid-owner", { ...GENESIS, policyRev: 1, accessCommitRev: 1 });
        expect(recordWalRuntimeAck(writer.db, { operationId: "OP-EXACTB", activePolicyRev: 2 }))
          .toMatchObject({ runtimeAck: true });
        // Activation that forgot persistence never counts as confirmed.
        writer.db.prepare(
          "UPDATE config_change_log SET summary = json_set(summary, '$.persisted', json('false')) WHERE operation_id = ? AND status = 'runtime_activated'"
        ).run("OP-EXACTA");
        // An activation marker without the ack flag is not acknowledgment.
        writer.db.prepare(
          "UPDATE config_change_log SET summary = json_set(summary, '$.runtimeAck', json('false')) WHERE operation_id = ? AND status = 'runtime_activated'"
        ).run("OP-EXACTB");
        const lookup = createWalReceiptStatusLookup(reader.db);
        expect(lookup.lookupOperationReceipt("OP-EXACTA"))
          .toEqual({ kind: "inconsistent", operationId: "OP-EXACTA", claimActor: "uid-owner" });
        expect(lookup.lookupOperationReceipt("OP-EXACTB"))
          .toEqual({ kind: "inconsistent", operationId: "OP-EXACTB", claimActor: "uid-owner" });
      } finally {
        reader.close();
        writer.close();
      }
    });
  });

  it("fails closed on contradictory flags against pending/recovery/terminal markers", async () => {
    await withAuthority(async (root) => {
      const writer = await openPrivateAccessWriter(root);
      const reader = await openPrivateAccessReader(root);
      try {
        seedSchemaBaseline(writer);
        expect(createOperationClaimWriter(writer).claim({
          operationId: "OP-PENDREV", actor: "uid-owner", requestDigest: "request-OP-PENDREV"
        })).toEqual({ status: "claimed" });
        writer.db.exec(`INSERT INTO idempotency_keys
            (operation_id, actor, request_digest, status, created_at, updated_at)
          VALUES ('OP-NCREV', 'uid-owner', 'request-OP-NCREV', 'not_committed', 't', 't'),
                 ('OP-RECREV', 'uid-owner', 'request-OP-RECREV', 'recovery_required', 't', 't');`);
        // A pending claim, a failed terminal or an unresolved recovery must
        // never cite a committed policy revision.
        for (const op of ["OP-PENDREV", "OP-NCREV", "OP-RECREV"]) {
          writer.db.prepare("UPDATE idempotency_keys SET policy_rev = 1 WHERE operation_id = ?").run(op);
        }
        const lookup = createWalReceiptStatusLookup(reader.db);
        for (const op of ["OP-PENDREV", "OP-NCREV", "OP-RECREV"]) {
          expect(lookup.lookupOperationReceipt(op))
            .toEqual({ kind: "inconsistent", operationId: op, claimActor: "uid-owner" });
        }
      } finally {
        reader.close();
        writer.close();
      }
    });
  });

  it("refuses to read inside an enclosing transaction", async () => {
    await withAuthority(async (root) => {
      const writer = await openPrivateAccessWriter(root);
      try {
        seedSchemaBaseline(writer);
        writer.db.transaction(() => {
          expect(() => readWalOperationReceipt(writer.db, "OP-CLAIM")).toThrow(
            "wal_receipt_lookup_requires_own_transaction"
          );
        })();
      } finally {
        writer.close();
      }
    });
  });
});
