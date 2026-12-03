import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Database from "better-sqlite3";
import { describe, expect, it, vi } from "vitest";
import { GUARD_SCHEMA_VERSION, type NarrowingGuard } from "../runtime/authorization-write-liveness.js";
import type { WalDataPlaneActivation } from "./guarded-wal-commit.js";
import { importLegacyMigration } from "./wal-migration-import.js";
import { openPrivateAccessReader, openPrivateAccessWriter } from "./wal-location.js";
import { commitAuthorizedRoleSpecUpdate, type AuthorizedRoleSpecUpdate } from "./wal-role-update.js";
import { readWalGuardState, recordWalRuntimeAck } from "./wal-runtime-receipts.js";

const deps = { catalogRev: 0, sourceMapVersion: "sources", enabledTablesDigest: "tables", rowPolicyTemplateRev: 0 };
const prior = "a".repeat(64);
const compiled = "b".repeat(64);
const guardedOperation = "guarded-role-update";
const guard: NarrowingGuard = { schemaVersion: GUARD_SCHEMA_VERSION, operationId: guardedOperation, writerGeneration: 3,
  versionRef: prior, policyRef: compiled, effect: "revoke", affected: [], revokedSubjects: ["alice"] };

async function withAuthority(run: (writer: Awaited<ReturnType<typeof openPrivateAccessWriter>>,
  reader: Awaited<ReturnType<typeof openPrivateAccessReader>>) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "lucy-wal-role-update-"));
  const writer = await openPrivateAccessWriter(root);
  const reader = await openPrivateAccessReader(root);
  try {
    expect(importLegacyMigration(writer, {
      sourceDigest: "1".repeat(64), recoveryRequired: false, guards: [], documentMetadata: {},
      roles: [{ id: "demo", enabled: true, spec: {} }], agents: [], tokens: [], rowPolicyTemplates: [], revokedTokens: [], deps
    }, { accessConfigDigest: prior, capabilityDigest: prior }).status).toBe("imported");
    // What the startup reconciliation proves on the data plane (exact cold activation): rev-1 receipt is settled.
    recordWalRuntimeAck(writer.db, { operationId: `migration-import-${"1".repeat(64)}`, activePolicyRev: 1 });
    await run(writer, reader);
  } finally {
    reader.close();
    writer.close();
    await rm(root, { recursive: true, force: true });
  }
}

function roleUpdate(operationId: string, overrides: Partial<AuthorizedRoleSpecUpdate> = {}): AuthorizedRoleSpecUpdate {
  return {
    operationId, actor: "test-owner", requestDigest: "request", accessConfigDigest: compiled,
    expected: { policyRev: 1, accessCommitRev: 1, catalogRev: 0, templateRev: 0 }, deps,
    roleId: "demo", expectedRoleObjectVersion: 1, nextSpec: { description: "updated" },
    transactionalRecheck: () => "ok",
    ...overrides
  };
}

function activation() {
  return {
    installGuard: vi.fn<WalDataPlaneActivation["installGuard"]>(async () => ({ status: "active", mode: "installed" })),
    activatePolicy: vi.fn<WalDataPlaneActivation["activatePolicy"]>(async () => true),
    confirmCutoff: vi.fn(async () => true),
    reconcileGuard: vi.fn(async () => undefined)
  };
}

function demoRole(reader: Awaited<ReturnType<typeof openPrivateAccessReader>>) {
  return reader.db.prepare("SELECT spec, object_version, updated_commit_rev FROM roles WHERE role_id = 'demo'").get() as
    { spec: string; object_version: number; updated_commit_rev: number };
}

describe("WAL role spec update adapter", () => {
  it("commits a version-pinned update that the reader observes with the durable receipt", async () => {
    await withAuthority(async (writer, reader) => {
      const peer = activation();
      const recheck = vi.fn((db: Database.Database) => {
        expect(db.inTransaction).toBe(true);
        return "ok" as const;
      });
      const result = await commitAuthorizedRoleSpecUpdate(writer,
        roleUpdate("role-update-committed", { transactionalRecheck: recheck }), undefined, peer);
      expect(result).toMatchObject({ status: "committed",
        receipt: { operationId: "role-update-committed", policyRev: 2, persisted: true, runtimeAck: true } });
      expect(recheck).toHaveBeenCalledTimes(1);
      expect(peer.activatePolicy.mock.calls[0]?.[0]).toMatchObject({ newRev: 2, changedRoleIds: ["demo"] });
      expect(demoRole(reader)).toEqual({
        spec: JSON.stringify({ description: "updated" }), object_version: 2, updated_commit_rev: 2
      });
    });
  });

  it("refuses a stale version or a non-enabled role without touching the row", async () => {
    await withAuthority(async (writer, reader) => {
      const peer = activation();
      expect(await commitAuthorizedRoleSpecUpdate(writer,
        roleUpdate("role-update-stale", { transactionalRecheck: () => "OBJECT_VERSION_CHANGED" }), undefined, peer))
        .toEqual({ status: "not_committed", operationId: "role-update-stale", reason: "OBJECT_VERSION_CHANGED" });
      expect(await commitAuthorizedRoleSpecUpdate(writer,
        roleUpdate("role-update-missing", { roleId: "ghost" }), undefined, peer))
        .toEqual({ status: "not_committed", operationId: "role-update-missing", reason: "OBJECT_VERSION_CHANGED" });
      expect(peer.activatePolicy).not.toHaveBeenCalled();
      expect(demoRole(reader)).toEqual({ spec: "{}", object_version: 1, updated_commit_rev: 1 });
    });
  });

  it("refuses a stale expectedRoleObjectVersion against the live row without running the recheck", async () => {
    await withAuthority(async (writer, reader) => {
      const peer = activation();
      const recheck = vi.fn(() => "ok" as const);
      expect(await commitAuthorizedRoleSpecUpdate(writer,
        roleUpdate("role-update-version-mismatch", { expectedRoleObjectVersion: 2, transactionalRecheck: recheck }),
        undefined, peer))
        .toEqual({ status: "not_committed", operationId: "role-update-version-mismatch", reason: "OBJECT_VERSION_CHANGED" });
      expect(recheck).not.toHaveBeenCalled();
      expect(peer.activatePolicy).not.toHaveBeenCalled();
      expect(demoRole(reader)).toEqual({ spec: "{}", object_version: 1, updated_commit_rev: 1 });
    });
  });

  it("does not commit when the narrowing guard is not confirmed", async () => {
    await withAuthority(async (writer, reader) => {
      const peer = activation();
      peer.installGuard.mockResolvedValue({ status: "unknown" });
      expect(await commitAuthorizedRoleSpecUpdate(writer, roleUpdate(guardedOperation), guard, peer))
        .toEqual({ status: "not_committed", operationId: guardedOperation, reason: "ACCESS_GUARD_SYNC_UNAVAILABLE" });
      expect(readWalGuardState(reader.db, guard)).toMatchObject({ state: "not_committed" });
      expect(peer.activatePolicy).not.toHaveBeenCalled();
      expect(demoRole(reader)).toEqual({ spec: "{}", object_version: 1, updated_commit_rev: 1 });
    });
  });

  it("refuses a malformed candidate without claiming an operation row or installing a guard", async () => {
    await withAuthority(async (writer, reader) => {
      const peer = activation();
      const scalarToJson = { toJSON: () => "not-an-object" } as unknown as Readonly<Record<string, unknown>>;
      expect(await commitAuthorizedRoleSpecUpdate(writer,
        roleUpdate("role-update-malformed", { nextSpec: scalarToJson }), guard, peer))
        .toEqual({ status: "not_committed", operationId: "role-update-malformed", reason: "INVALID_ROLE_UPDATE_CANDIDATE" });
      expect(writer.db.prepare("SELECT COUNT(*) AS n FROM idempotency_keys WHERE operation_id = ?")
        .get("role-update-malformed")).toEqual({ n: 0 });
      const undefinedToJson = { toJSON: () => undefined } as unknown as Readonly<Record<string, unknown>>;
      expect(await commitAuthorizedRoleSpecUpdate(writer,
        roleUpdate("role-update-undefined", { nextSpec: undefinedToJson }), guard, peer))
        .toEqual({ status: "not_committed", operationId: "role-update-undefined", reason: "INVALID_ROLE_UPDATE_CANDIDATE" });
      expect(writer.db.prepare("SELECT COUNT(*) AS n FROM idempotency_keys WHERE operation_id = ?")
        .get("role-update-undefined")).toEqual({ n: 0 });
      expect(peer.installGuard).not.toHaveBeenCalled();
      expect(peer.activatePolicy).not.toHaveBeenCalled();
      expect(demoRole(reader)).toEqual({ spec: "{}", object_version: 1, updated_commit_rev: 1 });
    });
  });
});
