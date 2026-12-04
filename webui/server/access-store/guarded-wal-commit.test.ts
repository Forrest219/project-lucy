import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { GUARD_SCHEMA_VERSION, type NarrowingGuard } from "../runtime/authorization-write-liveness.js";
import {
  commitGuardedWalChange, commitGuardedWalEffect, type GuardedWalEffectIdentity, type WalDataPlaneActivation
} from "./guarded-wal-commit.js";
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

describe("WAL guarded external effect commit", () => {
  const effectIdentity = (operationId: string): GuardedWalEffectIdentity => ({
    operationId, actor: "test-owner", requestDigest: "request", accessConfigDigest: candidate,
    expected: { policyRev: 1, accessCommitRev: 1, catalogRev: 0, templateRev: 0 }
  });

  it("runs the effect only inside the durable guard window and finishes with the exact cutoff", async () => {
    await withAuthority(async (writer, reader) => {
      const peer = activation();
      let observedInTransaction: boolean | undefined;
      let observedGuard: ReturnType<typeof readWalGuardState>;
      let observedClaim: unknown;
      const prepare = vi.fn(async () => {
        observedInTransaction = writer.db.inTransaction;
        observedGuard = readWalGuardState(reader.db, guard);
        observedClaim = reader.db.prepare("SELECT status FROM idempotency_keys WHERE operation_id = ?")
          .pluck().get(guard.operationId);
        return roleChange();
      });
      const result = await commitGuardedWalEffect(writer, effectIdentity(guard.operationId), guard, prepare, peer);
      expect(result).toMatchObject({ status: "committed",
        receipt: { operationId: guard.operationId, policyRev: 2, persisted: true, runtimeAck: true } });
      // Barrier before the effect: durable claim + durable guard + active ack, outside any SQLite transaction.
      expect(prepare).toHaveBeenCalledTimes(1);
      expect(observedInTransaction).toBe(false);
      expect(observedClaim).toBe("claimed");
      expect(observedGuard!).toMatchObject({ state: "pending", guard: { operationId: guard.operationId } });
      expect(peer.installGuard.mock.invocationCallOrder[0]!).toBeLessThan(prepare.mock.invocationCallOrder[0]!);
      expect(prepare.mock.invocationCallOrder[0]!).toBeLessThan(peer.activatePolicy.mock.invocationCallOrder[0]!);
      // Exact activation and cutoff of the committed revision only.
      expect(reader.db.prepare("SELECT object_version FROM roles").pluck().get()).toBe(2);
      expect(peer.confirmCutoff).toHaveBeenCalledWith(guard, 2);
      expect(readWalGuardState(reader.db, guard)).toMatchObject({ state: "committed_and_drained", policyRev: 2 });
    });
  });

  it("fences the effect behind a pending runtime receipt without claiming the operation", async () => {
    await withAuthority(async (writer) => {
      const first = activation();
      first.activatePolicy.mockResolvedValue(false);
      expect(await commitGuardedWalChange(writer, roleChange(), undefined, first))
        .toMatchObject({ status: "committed", receipt: { persisted: true, runtimeAck: false, policyRev: 2 } });
      const fenced = { ...guard, operationId: "fenced-effect" };
      const prepare = vi.fn(async () => roleChange());
      const peer = activation();
      expect(await commitGuardedWalEffect(writer,
        { ...effectIdentity(fenced.operationId), expected: { policyRev: 2, accessCommitRev: 2, catalogRev: 0, templateRev: 0 } },
        fenced, prepare, peer))
        .toEqual({ status: "not_committed", operationId: fenced.operationId, reason: "RUNTIME_ACK_PENDING" });
      expect(prepare).not.toHaveBeenCalled();
      expect(peer.installGuard).not.toHaveBeenCalled();
      expect(writer.db.prepare("SELECT 1 FROM idempotency_keys WHERE operation_id = ?").get(fenced.operationId)).toBeUndefined();
      expect(writer.db.prepare("SELECT 1 FROM revocation_guards WHERE operation_id = ?").get(fenced.operationId)).toBeUndefined();
    });
  });

  it("rechecks the anchored baseline after guard acknowledgement and runs no stale effect", async () => {
    await withAuthority(async (writer, reader) => {
      const peer = activation();
      peer.installGuard.mockImplementationOnce(async () => {
        writer.db.prepare("UPDATE authority_metadata SET catalog_rev = 1 WHERE singleton = 1").run();
        return { status: "active", mode: "installed" };
      });
      const prepare = vi.fn(async () => roleChange());
      expect(await commitGuardedWalEffect(writer, effectIdentity(guard.operationId), guard, prepare, peer)).toEqual({
        status: "not_committed", operationId: guard.operationId, reason: "DEPENDENCIES_CHANGED"
      });
      expect(prepare).not.toHaveBeenCalled();
      expect(peer.activatePolicy).not.toHaveBeenCalled();
      expect(readWalGuardState(reader.db, guard)).toMatchObject({ state: "not_committed" });
    });
  });

  it("replays the exact durable receipt with zero repeated effect", async () => {
    await withAuthority(async (writer) => {
      const peer = activation();
      const prepare = vi.fn(async () => roleChange());
      expect(await commitGuardedWalEffect(writer, effectIdentity(guard.operationId), guard, prepare, peer))
        .toMatchObject({ status: "committed", receipt: { policyRev: 2, runtimeAck: true } });
      const replay = vi.fn(async () => roleChange());
      expect(await commitGuardedWalEffect(writer, effectIdentity(guard.operationId), guard, replay, peer))
        .toMatchObject({ status: "claim_refused",
          claim: { status: "committed", policyRev: 2, receipt: { persisted: true, runtimeAck: true } } });
      expect(replay).not.toHaveBeenCalled();
      expect(prepare).toHaveBeenCalledTimes(1);
      expect(peer.activatePolicy).toHaveBeenCalledTimes(1);
    });
  });

  it("keeps the guard pending and records a queryable recovery point when the effect throws", async () => {
    await withAuthority(async (writer, reader) => {
      const peer = activation();
      const crashed = vi.fn(async (): Promise<PreparedWalChange | null> => {
        throw new Error("compile crashed");
      });
      expect(await commitGuardedWalEffect(writer, effectIdentity(guard.operationId), guard, crashed, peer))
        .toEqual({ status: "recovery_required", operationId: guard.operationId });
      expect(writer.db.prepare("SELECT status FROM idempotency_keys WHERE operation_id = ?").pluck().get(guard.operationId))
        .toBe("recovery_required");
      expect(reader.db.prepare("SELECT state, policy_rev FROM revocation_guards WHERE operation_id = ?").get(guard.operationId))
        .toEqual({ state: "pending", policy_rev: null });
      expect(peer.activatePolicy).not.toHaveBeenCalled();
      expect(peer.reconcileGuard).not.toHaveBeenCalled();
      expect(reader.db.prepare("SELECT object_version FROM roles").pluck().get()).toBe(1);
      // The next attempt with the same identity is refused at the claim with zero effect.
      const retry = vi.fn(async () => roleChange());
      expect(await commitGuardedWalEffect(writer, effectIdentity(guard.operationId), guard, retry, peer))
        .toEqual({ status: "claim_refused", claim: { status: "recovery_required" } });
      expect(retry).not.toHaveBeenCalled();
      expect(peer.installGuard).toHaveBeenCalledTimes(1);
    });
  });

  it("claims neither fate and keeps the guard when the post-effect commit refuses", async () => {
    await withAuthority(async (writer) => {
      // Baseline went stale while the effect ran: the exact commit CAS must refuse.
      const identity = effectIdentity(guard.operationId);
      const peer = activation();
      const prepare = vi.fn(async () => {
        writer.db.prepare("UPDATE authority_metadata SET row_policy_template_rev = 1 WHERE singleton = 1").run();
        return roleChange();
      });
      expect(await commitGuardedWalEffect(writer, identity, guard, prepare, peer))
        .toEqual({ status: "recovery_required", operationId: guard.operationId });
      expect(prepare).toHaveBeenCalledTimes(1);
      expect(writer.db.prepare("SELECT status FROM idempotency_keys WHERE operation_id = ?").pluck().get(guard.operationId))
        .toBe("recovery_required");
      expect(writer.db.prepare("SELECT state FROM revocation_guards WHERE operation_id = ?").pluck().get(guard.operationId))
        .toBe("pending");
      expect(peer.activatePolicy).not.toHaveBeenCalled();
      expect(peer.confirmCutoff).not.toHaveBeenCalled();
      expect(peer.reconcileGuard).not.toHaveBeenCalled();
    });
  });

  it("aborts with zero effect when the independent guard is not acked active", async () => {
    await withAuthority(async (writer, reader) => {
      const peer = activation();
      peer.installGuard.mockResolvedValue({ status: "unknown" });
      const prepare = vi.fn(async () => roleChange());
      expect(await commitGuardedWalEffect(writer, effectIdentity(guard.operationId), guard, prepare, peer))
        .toEqual({ status: "not_committed", operationId: guard.operationId, reason: "ACCESS_GUARD_SYNC_UNAVAILABLE" });
      expect(prepare).not.toHaveBeenCalled();
      expect(readWalGuardState(reader.db, guard)).toMatchObject({ state: "not_committed" });
      expect(reader.db.prepare("SELECT object_version FROM roles").pluck().get()).toBe(1);
      expect(peer.activatePolicy).not.toHaveBeenCalled();
    });
  });
});
