import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { GUARD_SCHEMA_VERSION, type NarrowingGuard } from "../runtime/authorization-write-liveness.js";
import type { WalDataPlaneActivation } from "./guarded-wal-commit.js";
import { importLegacyMigration } from "./wal-migration-import.js";
import { openPrivateAccessReader, openPrivateAccessWriter } from "./wal-location.js";
import {
  commitAuthorizedCatalogDependencyPublication,
  type AuthorizedCatalogDependencyPublication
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
