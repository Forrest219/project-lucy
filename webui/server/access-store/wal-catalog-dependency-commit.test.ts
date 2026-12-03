import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { GUARD_SCHEMA_VERSION, type NarrowingGuard } from "../runtime/authorization-write-liveness.js";
import type { WalDataPlaneActivation } from "./guarded-wal-commit.js";
import { importLegacyMigration } from "./wal-migration-import.js";
import { openPrivateAccessReader, openPrivateAccessWriter } from "./wal-location.js";
import {
  commitAuthorizedCatalogDependencyPublication, commitCatalogDependencyPublicationWithEffect,
  type AuthorizedCatalogDependencyEffectPublication, type AuthorizedCatalogDependencyPublication
} from "./wal-catalog-dependency-commit.js";
import { readWalGuardState, recordWalRuntimeAck } from "./wal-runtime-receipts.js";

const importDeps = { catalogRev: 0, sourceMapVersion: "sources", enabledTablesDigest: "tables", rowPolicyTemplateRev: 0 };
const accessDigest = "a".repeat(64);
const guardedOperation = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";
const guard: NarrowingGuard = { schemaVersion: GUARD_SCHEMA_VERSION, operationId: guardedOperation, writerGeneration: 3,
  versionRef: accessDigest, policyRef: accessDigest, effect: "revoke", affected: [], revokedSubjects: ["alice"] };

async function withAuthority(run: (writer: Awaited<ReturnType<typeof openPrivateAccessWriter>>,
  reader: Awaited<ReturnType<typeof openPrivateAccessReader>>) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "lucy-wal-catalog-deps-"));
  const writer = await openPrivateAccessWriter(root);
  const reader = await openPrivateAccessReader(root);
  try {
    expect(importLegacyMigration(writer, {
      sourceDigest: "1".repeat(64), recoveryRequired: false, guards: [], documentMetadata: {},
      roles: [], agents: [], tokens: [], rowPolicyTemplates: [], revokedTokens: [], deps: importDeps
    }, { accessConfigDigest: accessDigest, capabilityDigest: accessDigest }).status).toBe("imported");
    // Runtime readiness fixture: rev-1 receipt is exactly proven active before any fresh write may commit.
    expect(recordWalRuntimeAck(writer.db, { operationId: `migration-import-${"1".repeat(64)}`, activePolicyRev: 1 }))
      .toMatchObject({ policyRev: 1, persisted: true, runtimeAck: true });
    await run(writer, reader);
  } finally {
    reader.close();
    writer.close();
    await rm(root, { recursive: true, force: true });
  }
}

function publication(operationId: string,
  overrides: Partial<AuthorizedCatalogDependencyPublication> = {}): AuthorizedCatalogDependencyPublication {
  return {
    operationId, actor: "mcp-test-owner", requestDigest: "request",
    expected: { policyRev: 1, accessCommitRev: 1, catalogRev: 0, templateRev: 0 }, accessConfigDigest: accessDigest,
    compileProof: { sourceMapVersion: "sources-v2", enabledTablesDigest: "tables-v2", compiledOutsideStoreTransaction: true },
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

type Reader = Awaited<ReturnType<typeof openPrivateAccessReader>>;

function authorityRevisions(reader: Reader) {
  return reader.db.prepare(`SELECT policy_rev AS policyRev, access_commit_rev AS accessCommitRev,
    catalog_rev AS catalogRev, row_policy_template_rev AS templateRev FROM authority_metadata WHERE singleton = 1`)
    .get() as { policyRev: number; accessCommitRev: number; catalogRev: number; templateRev: number };
}

function publishedRevision(reader: Reader, policyRev: number) {
  return reader.db.prepare(`SELECT catalog_rev AS catalogRev, row_policy_template_rev AS templateRev,
    access_config_digest AS accessDigest, source_map_version AS sourceMapVersion, enabled_tables_digest AS enabledTablesDigest,
    changed_role_ids AS changedRoleIds, changed_agent_ids AS changedAgentIds
    FROM policy_revisions WHERE policy_rev = ?`).get(policyRev) as
    { catalogRev: number; templateRev: number; accessDigest: string; sourceMapVersion: string; enabledTablesDigest: string;
      changedRoleIds: string; changedAgentIds: string } | undefined;
}

describe("WAL catalog dependency publication adapter", () => {
  it("commits a verified publication with monotonic catalogRev, constant templateRev and unchanged access digest", async () => {
    await withAuthority(async (writer, reader) => {
      const peer = activation();
      const result = await commitAuthorizedCatalogDependencyPublication(writer,
        publication("9c7b6a5d-4e3f-2109-8765-b4a3c2d1e0f9"), undefined, peer);
      expect(result).toMatchObject({ status: "committed",
        receipt: { operationId: "9c7b6a5d-4e3f-2109-8765-b4a3c2d1e0f9", policyRev: 2, persisted: true, runtimeAck: true } });
      expect(peer.activatePolicy.mock.calls[0]?.[0]).toMatchObject({ baseRev: 1, newRev: 2,
        changedRoleIds: [], changedAgentIds: [],
        deps: { catalogRev: 1, rowPolicyTemplateRev: 0, sourceMapVersion: "sources-v2", enabledTablesDigest: "tables-v2" } });
      expect(authorityRevisions(reader)).toEqual({ policyRev: 2, accessCommitRev: 2, catalogRev: 1, templateRev: 0 });
      expect(publishedRevision(reader, 2)).toEqual({ catalogRev: 1, templateRev: 0, accessDigest,
        sourceMapVersion: "sources-v2", enabledTablesDigest: "tables-v2",
        changedRoleIds: "[]", changedAgentIds: "[]" });
    });
  });

  it("commits a semantic content change whose final source map and enabled tables digests stay identical", async () => {
    await withAuthority(async (writer, reader) => {
      const peer = activation();
      const result = await commitAuthorizedCatalogDependencyPublication(writer,
        publication("1a2b3c4d-5e6f-4a5b-8c7d-9e0f1a2b3c4d", {
          compileProof: { sourceMapVersion: "sources", enabledTablesDigest: "tables", compiledOutsideStoreTransaction: true }
        }), undefined, peer);
      expect(result).toMatchObject({ status: "committed", receipt: { policyRev: 2, runtimeAck: true } });
      expect(peer.activatePolicy.mock.calls[0]?.[0]).toMatchObject({ deps: { catalogRev: 1, sourceMapVersion: "sources",
        enabledTablesDigest: "tables", rowPolicyTemplateRev: 0 } });
      expect(authorityRevisions(reader)).toEqual({ policyRev: 2, accessCommitRev: 2, catalogRev: 1, templateRev: 0 });
    });
  });

  it("preserves the committed access digest even when the caller passes a different digest", async () => {
    await withAuthority(async (writer, reader) => {
      const peer = activation();
      const result = await commitAuthorizedCatalogDependencyPublication(writer,
        publication("749a0f1f-29a4-4594-a494-9fc0f835df2f", { accessConfigDigest: "b".repeat(64) }),
        undefined, peer);
      expect(result).toMatchObject({ status: "not_committed", reason: "OBJECT_VERSION_CHANGED" });
      expect(authorityRevisions(reader).policyRev).toBe(1);
      expect(publishedRevision(reader, 1)?.accessDigest).toBe(accessDigest);
      expect(peer.activatePolicy).not.toHaveBeenCalled();
    });
  });

  it("refuses a stale expected baseline without any effect", async () => {
    await withAuthority(async (writer, reader) => {
      const peer = activation();
      expect(await commitAuthorizedCatalogDependencyPublication(writer,
        publication("2b3c4d5e-6f7a-4b5c-9d8e-0f1a2b3c4d5e",
          { expected: { policyRev: 2, accessCommitRev: 1, catalogRev: 0, templateRev: 0 } }), undefined, peer))
        .toEqual({ status: "not_committed", operationId: "2b3c4d5e-6f7a-4b5c-9d8e-0f1a2b3c4d5e", reason: "DEPENDENCIES_CHANGED" });
      expect(await commitAuthorizedCatalogDependencyPublication(writer,
        publication("3c4d5e6f-7a8b-4c5d-8e9f-0a1b2c3d4e5f",
          { expected: { policyRev: 1, accessCommitRev: 1, catalogRev: 0, templateRev: 1 } }), undefined, peer))
        .toEqual({ status: "not_committed", operationId: "3c4d5e6f-7a8b-4c5d-8e9f-0a1b2c3d4e5f", reason: "DEPENDENCIES_CHANGED" });
      expect(peer.activatePolicy).not.toHaveBeenCalled();
      expect(authorityRevisions(reader)).toEqual({ policyRev: 1, accessCommitRev: 1, catalogRev: 0, templateRev: 0 });
      expect(publishedRevision(reader, 2)).toBeUndefined();
    });
  });

  it("does not commit when the narrowing guard is not confirmed", async () => {
    await withAuthority(async (writer, reader) => {
      const peer = activation();
      peer.installGuard.mockResolvedValue({ status: "unknown" });
      expect(await commitAuthorizedCatalogDependencyPublication(writer, publication(guardedOperation), guard, peer))
        .toEqual({ status: "not_committed", operationId: guardedOperation, reason: "ACCESS_GUARD_SYNC_UNAVAILABLE" });
      expect(readWalGuardState(reader.db, guard)).toMatchObject({ state: "not_committed" });
      expect(peer.activatePolicy).not.toHaveBeenCalled();
      expect(authorityRevisions(reader)).toEqual({ policyRev: 1, accessCommitRev: 1, catalogRev: 0, templateRev: 0 });
    });
  });

  it("refuses an unproven or malformed candidate without claiming an operation row or installing a guard", async () => {
    await withAuthority(async (writer, reader) => {
      const peer = activation();
      expect(await commitAuthorizedCatalogDependencyPublication(writer,
        publication("4d5e6f7a-8b9c-4d5e-8f9a-0b1c2d3e4f5a", {
          compileProof: { sourceMapVersion: "sources-v2", enabledTablesDigest: "tables-v2",
            compiledOutsideStoreTransaction: false }
        }), guard, peer))
        .toEqual({ status: "not_committed", operationId: "4d5e6f7a-8b9c-4d5e-8f9a-0b1c2d3e4f5a",
          reason: "INVALID_CATALOG_PUBLICATION_CANDIDATE" });
      expect(await commitAuthorizedCatalogDependencyPublication(writer,
        publication("5e6f7a8b-9c0d-4e5f-8a9b-0c1d2e3f4a5b", {
          compileProof: { sourceMapVersion: "", enabledTablesDigest: "tables-v2", compiledOutsideStoreTransaction: true }
        }), guard, peer))
        .toEqual({ status: "not_committed", operationId: "5e6f7a8b-9c0d-4e5f-8a9b-0c1d2e3f4a5b",
          reason: "INVALID_CATALOG_PUBLICATION_CANDIDATE" });
      expect(writer.db.prepare("SELECT COUNT(*) AS n FROM idempotency_keys WHERE status = 'claimed'").get() as { n: number })
        .toEqual({ n: 0 });
      expect(peer.installGuard).not.toHaveBeenCalled();
      expect(peer.activatePolicy).not.toHaveBeenCalled();
      expect(authorityRevisions(reader)).toEqual({ policyRev: 1, accessCommitRev: 1, catalogRev: 0, templateRev: 0 });
    });
  });

  it("replays the durable receipt to the same actor and request digest without re-committing", async () => {
    await withAuthority(async (writer, reader) => {
      const peer = activation();
      const first = await commitAuthorizedCatalogDependencyPublication(writer,
        publication("6f7a8b9c-0d1e-4f5a-9b0c-1d2e3f4a5b6c"), undefined, peer);
      expect(first).toMatchObject({ status: "committed", receipt: { policyRev: 2, runtimeAck: true } });
      const replay = await commitAuthorizedCatalogDependencyPublication(writer,
        publication("6f7a8b9c-0d1e-4f5a-9b0c-1d2e3f4a5b6c"), undefined, peer);
      expect(replay).toMatchObject({ status: "claim_refused", claim: { status: "committed", policyRev: 2 } });
      expect(peer.activatePolicy).toHaveBeenCalledTimes(1);
      expect(authorityRevisions(reader)).toEqual({ policyRev: 2, accessCommitRev: 2, catalogRev: 1, templateRev: 0 });
    });
  });

  it("reports the pending receipt when exact activation is unsupported and blocks later writes", async () => {
    await withAuthority(async (writer, reader) => {
      const peer = activation();
      peer.activatePolicy.mockResolvedValue(false);
      expect(await commitAuthorizedCatalogDependencyPublication(writer,
        publication("7a8b9c0d-1e2f-4a5b-8c0d-1e2f3a4b5c6d"), undefined, peer))
        .toEqual({ status: "committed", receipt: { operationId: "7a8b9c0d-1e2f-4a5b-8c0d-1e2f3a4b5c6d",
          policyRev: 2, persisted: true, runtimeAck: false } });
      expect(await commitAuthorizedCatalogDependencyPublication(writer,
        publication("8b9c0d1e-2f3a-4b5c-9d0e-1f2a3b4c5d6e",
          { expected: { policyRev: 2, accessCommitRev: 2, catalogRev: 1, templateRev: 0 } }), undefined, peer))
        .toEqual({ status: "not_committed", operationId: "8b9c0d1e-2f3a-4b5c-9d0e-1f2a3b4c5d6e", reason: "RUNTIME_ACK_PENDING" });
      expect(authorityRevisions(reader)).toEqual({ policyRev: 2, accessCommitRev: 2, catalogRev: 1, templateRev: 0 });
    });
  });
});

describe("guarded protected-directory effect publication", () => {
  function effectCandidate(operationId: string,
    overrides: Partial<AuthorizedCatalogDependencyEffectPublication> = {}): AuthorizedCatalogDependencyEffectPublication {
    return {
      operationId, actor: "mcp-test-owner", requestDigest: "request",
      expected: { policyRev: 1, accessCommitRev: 1, catalogRev: 0, templateRev: 0 }, accessConfigDigest: accessDigest,
      ...overrides
    };
  }

  function compileEffect(directory: string) {
    return vi.fn(async () => {
      await writeFile(join(directory, "catalog.bytes"), "compiled-catalog-bytes", "utf8");
      return { sourceMapVersion: "sources-v2", enabledTablesDigest: "tables-v2", compiledOutsideStoreTransaction: true };
    });
  }

  it("writes the protected effect only inside the active guard window, publishes exact generations and replays with zero repeated effect", async () => {
    await withAuthority(async (writer, reader) => {
      const effects = await mkdtemp(join(tmpdir(), "lucy-catalog-effect-"));
      try {
        const peer = activation();
        const effect = compileEffect(effects);
        let observedInTransaction: boolean | undefined;
        effect.mockImplementationOnce(async () => {
          observedInTransaction = writer.db.inTransaction;
          await writeFile(join(effects, "catalog.bytes"), "compiled-catalog-bytes", "utf8");
          return { sourceMapVersion: "sources-v2", enabledTablesDigest: "tables-v2", compiledOutsideStoreTransaction: true };
        });
        const candidate = effectCandidate(guardedOperation);
        const result = await commitCatalogDependencyPublicationWithEffect(writer, candidate, guard, effect, peer);
        expect(result).toMatchObject({ status: "committed",
          receipt: { operationId: guardedOperation, policyRev: 2, persisted: true, runtimeAck: true } });
        // The external effect ran outside any SQLite transaction, after claim + guard + active ack.
        expect(effect).toHaveBeenCalledTimes(1);
        expect(effect).toHaveBeenCalledWith(candidate);
        expect(observedInTransaction).toBe(false);
        expect(peer.installGuard.mock.invocationCallOrder[0]!).toBeLessThan(effect.mock.invocationCallOrder[0]!);
        expect(effect.mock.invocationCallOrder[0]!).toBeLessThan(peer.activatePolicy.mock.invocationCallOrder[0]!);
        await expect(readFile(join(effects, "catalog.bytes"), "utf8")).resolves.toBe("compiled-catalog-bytes");
        // Exact generations and exact downstream cutoff of the committed revision only.
        expect(peer.activatePolicy.mock.calls[0]?.[0]).toMatchObject({ baseRev: 1, newRev: 2,
          deps: { catalogRev: 1, rowPolicyTemplateRev: 0, sourceMapVersion: "sources-v2", enabledTablesDigest: "tables-v2" } });
        expect(authorityRevisions(reader)).toEqual({ policyRev: 2, accessCommitRev: 2, catalogRev: 1, templateRev: 0 });
        expect(publishedRevision(reader, 2)).toEqual({ catalogRev: 1, templateRev: 0, accessDigest,
          sourceMapVersion: "sources-v2", enabledTablesDigest: "tables-v2",
          changedRoleIds: "[]", changedAgentIds: "[]" });
        expect(peer.confirmCutoff).toHaveBeenCalledWith(guard, 2);
        expect(readWalGuardState(reader.db, guard)).toMatchObject({ state: "committed_and_drained", policyRev: 2 });
        // A completed operation replays its durable receipt with zero repeated effect.
        const repeated = compileEffect(effects);
        expect(await commitCatalogDependencyPublicationWithEffect(writer, candidate, guard, repeated, peer))
          .toMatchObject({ status: "claim_refused", claim: { status: "committed", policyRev: 2,
            receipt: { persisted: true, runtimeAck: true } } });
        expect(repeated).not.toHaveBeenCalled();
        expect(peer.activatePolicy).toHaveBeenCalledTimes(1);
      } finally {
        await rm(effects, { recursive: true, force: true });
      }
    });
  });

  it("never touches the protected directory when the independent guard is not acked active", async () => {
    await withAuthority(async (writer, reader) => {
      const effects = await mkdtemp(join(tmpdir(), "lucy-catalog-effect-"));
      try {
        const peer = activation();
        peer.installGuard.mockResolvedValue({ status: "unknown" });
        const effect = compileEffect(effects);
        expect(await commitCatalogDependencyPublicationWithEffect(writer, effectCandidate(guardedOperation), guard, effect, peer))
          .toEqual({ status: "not_committed", operationId: guardedOperation, reason: "ACCESS_GUARD_SYNC_UNAVAILABLE" });
        expect(effect).not.toHaveBeenCalled();
        expect(peer.activatePolicy).not.toHaveBeenCalled();
        expect(readWalGuardState(reader.db, guard)).toMatchObject({ state: "not_committed" });
        await expect(readFile(join(effects, "catalog.bytes"), "utf8")).rejects.toThrow();
      } finally {
        await rm(effects, { recursive: true, force: true });
      }
    });
  });

  it("keeps the guard pending and claims neither fate when the compile crashes mid-effect, refusing the retry with zero effect", async () => {
    await withAuthority(async (writer, reader) => {
      const effects = await mkdtemp(join(tmpdir(), "lucy-catalog-effect-"));
      try {
        const peer = activation();
        const crashed = vi.fn(async () => {
          await writeFile(join(effects, "catalog.bytes"), "partial", "utf8");
          throw new Error("compiler died");
        });
        expect(await commitCatalogDependencyPublicationWithEffect(writer, effectCandidate(guardedOperation), guard, crashed, peer))
          .toEqual({ status: "recovery_required", operationId: guardedOperation });
        // Crash point preserved exactly: no commit, no not_committed, pending guard, queryable recovery.
        expect(writer.db.prepare("SELECT status FROM idempotency_keys WHERE operation_id = ?").pluck().get(guardedOperation))
          .toBe("recovery_required");
        expect(reader.db.prepare("SELECT state, policy_rev FROM revocation_guards WHERE operation_id = ?").get(guardedOperation))
          .toEqual({ state: "pending", policy_rev: null });
        expect(authorityRevisions(reader)).toEqual({ policyRev: 1, accessCommitRev: 1, catalogRev: 0, templateRev: 0 });
        expect(publishedRevision(reader, 2)).toBeUndefined();
        expect(peer.activatePolicy).not.toHaveBeenCalled();
        expect(peer.reconcileGuard).not.toHaveBeenCalled();
        // The next attempt is refused at the claim without invoking any effect.
        const retry = compileEffect(effects);
        expect(await commitCatalogDependencyPublicationWithEffect(writer, effectCandidate(guardedOperation), guard, retry, peer))
          .toEqual({ status: "claim_refused", claim: { status: "recovery_required" } });
        expect(retry).not.toHaveBeenCalled();
        expect(peer.installGuard).toHaveBeenCalledTimes(1);
      } finally {
        await rm(effects, { recursive: true, force: true });
      }
    });
  });

  it("commits nothing when the compile proof is unverifiable or the baseline moved under the effect", async () => {
    await withAuthority(async (writer, reader) => {
      const peer = activation();
      const opaque = vi.fn(async () =>
        ({ sourceMapVersion: "sources-v2", enabledTablesDigest: "tables-v2", compiledOutsideStoreTransaction: false }));
      expect(await commitCatalogDependencyPublicationWithEffect(writer, effectCandidate(guardedOperation), guard, opaque, peer))
        .toEqual({ status: "recovery_required", operationId: guardedOperation });
      expect(opaque).toHaveBeenCalledTimes(1);
      expect(writer.db.prepare("SELECT status FROM idempotency_keys WHERE operation_id = ?").pluck().get(guardedOperation))
        .toBe("recovery_required");
      expect(reader.db.prepare("SELECT state FROM revocation_guards WHERE operation_id = ?").pluck().get(guardedOperation))
        .toBe("pending");

      const staleOperation = "3f4a5b6c-7d8e-4f5a-9b0c-1d2e3f4a5b6c";
      const staleGuard: NarrowingGuard = { ...guard, operationId: staleOperation };
      const effects = await mkdtemp(join(tmpdir(), "lucy-catalog-effect-"));
      try {
        const compile = compileEffect(effects);
        const candidate = effectCandidate(staleOperation);
        const stale = vi.fn(async () => {
          const proof = await compile();
          writer.db.prepare("UPDATE authority_metadata SET row_policy_template_rev = 1 WHERE singleton = 1").run();
          return proof;
        });
        expect(await commitCatalogDependencyPublicationWithEffect(writer, candidate, staleGuard, stale, peer))
          .toEqual({ status: "recovery_required", operationId: staleOperation });
        expect(stale).toHaveBeenCalledTimes(1);
        expect(writer.db.prepare("SELECT status FROM idempotency_keys WHERE operation_id = ?").pluck().get(staleOperation))
          .toBe("recovery_required");
        expect(reader.db.prepare("SELECT state, policy_rev FROM revocation_guards WHERE operation_id = ?").get(staleOperation))
          .toEqual({ state: "pending", policy_rev: null });
      } finally {
        await rm(effects, { recursive: true, force: true });
      }
      expect(authorityRevisions(reader)).toEqual({ policyRev: 1, accessCommitRev: 1, catalogRev: 0, templateRev: 1 });
      expect(publishedRevision(reader, 2)).toBeUndefined();
      expect(peer.activatePolicy).not.toHaveBeenCalled();
      expect(peer.confirmCutoff).not.toHaveBeenCalled();
      expect(peer.reconcileGuard).not.toHaveBeenCalled();
    });
  });
});
