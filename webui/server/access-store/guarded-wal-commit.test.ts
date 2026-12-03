import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { GUARD_SCHEMA_VERSION, type NarrowingGuard } from "../runtime/authorization-write-liveness.js";
import { commitGuardedWalChange, type WalDataPlaneActivation } from "./guarded-wal-commit.js";
import { importLegacyMigration } from "./wal-migration-import.js";
import { openPrivateAccessReader, openPrivateAccessWriter } from "./wal-location.js";
import type { PreparedWalChange } from "./wal-revision-commit.js";
import { readWalGuardState, recordWalRuntimeAck } from "./wal-runtime-receipts.js";

const deps = { catalogRev: 0, sourceMapVersion: "sources", enabledTablesDigest: "tables", rowPolicyTemplateRev: 0 };
const prior = "a".repeat(64);
const candidate = "b".repeat(64);
const guard: NarrowingGuard = { schemaVersion: GUARD_SCHEMA_VERSION, operationId: "fixture-write", writerGeneration: 3,
  versionRef: prior, policyRef: candidate, effect: "revoke", affected: [], revokedSubjects: ["alice"] };

async function withAuthority(run: (writer: Awaited<ReturnType<typeof openPrivateAccessWriter>>,
  reader: Awaited<ReturnType<typeof openPrivateAccessReader>>) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "lucy-guarded-wal-commit-"));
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

function activation() {
  return {
    installGuard: vi.fn<WalDataPlaneActivation["installGuard"]>(async () => ({ status: "active", mode: "installed" })),
    activatePolicy: vi.fn(async () => true),
    confirmCutoff: vi.fn(async () => true),
    reconcileGuard: vi.fn(async () => undefined)
  };
}

describe("WAL control writer orchestration", () => {
  it("fences guard timeout on the durable row before touching the role", async () => {
    await withAuthority(async (writer, reader) => {
      const peer = activation();
      let observed: ReturnType<typeof readWalGuardState>;
      peer.installGuard.mockImplementation(async () => {
        observed = readWalGuardState(reader.db, guard);
        return { status: "unknown" };
      });
      expect(await commitGuardedWalChange(writer, roleChange(), guard, peer)).toEqual({
        status: "not_committed", operationId: guard.operationId, reason: "ACCESS_GUARD_SYNC_UNAVAILABLE"
      });
      expect(observed!).toMatchObject({ state: "pending" });
      expect(readWalGuardState(reader.db, guard)).toMatchObject({ state: "not_committed" });
      expect(reader.db.prepare("SELECT object_version FROM roles").pluck().get()).toBe(1);
      expect(peer.activatePolicy).not.toHaveBeenCalled();
    });
  });

  it("preserves a durable commit on a missing activation acknowledgment", async () => {
    await withAuthority(async (writer, reader) => {
      const peer = activation();
      peer.activatePolicy.mockResolvedValue(false);
      const result = await commitGuardedWalChange(writer, roleChange(), guard, peer);
      expect(result).toMatchObject({ status: "committed", receipt: { policyRev: 2, persisted: true, runtimeAck: false } });
      expect(reader.db.prepare("SELECT state FROM revocation_guards").pluck().get()).toBe("pending");
      expect(reader.db.prepare("SELECT object_version FROM roles").pluck().get()).toBe(2);
      expect(peer.confirmCutoff).not.toHaveBeenCalled();
    });
  });

  it("releases only after the proved downstream cutoff and replays the exact durable receipt", async () => {
    await withAuthority(async (writer, reader) => {
      const peer = activation();
      expect(await commitGuardedWalChange(writer, roleChange(), guard, peer)).toMatchObject({
        status: "committed", receipt: { policyRev: 2, persisted: true, runtimeAck: true }
      });
      expect(readWalGuardState(reader.db, guard)).toMatchObject({ state: "committed_and_drained", policyRev: 2 });
      expect(await commitGuardedWalChange(writer, roleChange(), guard, peer)).toMatchObject({
        status: "claim_refused", claim: { status: "committed", receipt: { runtimeAck: true } }
      });
      expect(peer.activatePolicy).toHaveBeenCalledTimes(1);
      expect(peer.reconcileGuard).toHaveBeenCalledTimes(1);
    });
  });
});

it("does not open a guard or claim a fresh operation over a pending runtime receipt", async () => {
  await withAuthority(async (writer) => {
    const first = activation();
    first.activatePolicy.mockResolvedValue(false);
    const change = roleChange();
    expect(await commitGuardedWalChange(writer, change, undefined, first))
      .toMatchObject({ status: "committed", receipt: { persisted: true, runtimeAck: false, policyRev: 2 } });
    const next = { ...change, operationId: "next-operation", expected: {
      ...change.expected, policyRev: 2, accessCommitRev: 2
    } };
    const nextGuard = { ...guard, operationId: next.operationId };
    const nextActivation = activation();
    expect(await commitGuardedWalChange(writer, next, nextGuard, nextActivation))
      .toMatchObject({ status: "not_committed", reason: "RUNTIME_ACK_PENDING" });
    expect(nextActivation.installGuard).not.toHaveBeenCalled();
    expect(writer.db.prepare("SELECT operation_id FROM idempotency_keys WHERE operation_id = ?")
      .get(next.operationId)).toBeUndefined();
    expect(await commitGuardedWalChange(writer, change, undefined, first))
      .toMatchObject({ status: "claim_refused", claim: { status: "committed", policyRev: 2 } });
  });
});
