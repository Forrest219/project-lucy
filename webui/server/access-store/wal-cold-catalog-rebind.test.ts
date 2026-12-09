import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { importLegacyMigration } from "./wal-migration-import.js";
import { openPrivateAccessReader, openPrivateAccessWriter } from "./wal-location.js";
import { recordWalRuntimeAck } from "./wal-runtime-receipts.js";
import { currentReceiptRuntimeUnproved } from "./wal-revision-commit.js";
import { rebindWalCatalogDepsForColdStart } from "./wal-cold-catalog-rebind.js";

const accessDigest = "a".repeat(64);
const importDeps = { catalogRev: 0, sourceMapVersion: "sources-old", enabledTablesDigest: "tables-v1", rowPolicyTemplateRev: 0 };

async function withSeededWal(run: (root: string, operationId: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "lucy-fup05-rebind-"));
  const writer = await openPrivateAccessWriter(root);
  try {
    expect(importLegacyMigration(writer, {
      sourceDigest: "1".repeat(64), recoveryRequired: false, guards: [], documentMetadata: {},
      roles: [], agents: [], tokens: [], rowPolicyTemplates: [], revokedTokens: [], deps: importDeps
    }, { accessConfigDigest: accessDigest, capabilityDigest: accessDigest }).status).toBe("imported");
    const operationId = `migration-import-${"1".repeat(64)}`;
    expect(recordWalRuntimeAck(writer.db, { operationId, activePolicyRev: 1 }))
      .toMatchObject({ policyRev: 1, persisted: true, runtimeAck: true });
    writer.close();
    await run(root, operationId);
  } finally {
    try { writer.close(); } catch { /* already closed */ }
    await rm(root, { recursive: true, force: true });
  }
}

describe("RWD-FUP-05 cold catalog rebind", () => {
  it("is a no-op when digests already match", async () => {
    await withSeededWal(async (root, operationId) => {
      const result = await rebindWalCatalogDepsForColdStart({
        projectRoot: root,
        accessConfigDigest: accessDigest,
        sourceMapVersion: "sources-old",
        enabledTablesDigest: "tables-v1",
        current: { operationId, rev: 1, deps: importDeps }
      });
      expect(result).toEqual({ status: "unchanged" });
    });
  });

  it("commits a new revision when the live source map drifted", async () => {
    await withSeededWal(async (root, operationId) => {
      const result = await rebindWalCatalogDepsForColdStart({
        projectRoot: root,
        accessConfigDigest: accessDigest,
        sourceMapVersion: "sources-new",
        enabledTablesDigest: "tables-v1",
        current: { operationId, rev: 1, deps: importDeps }
      });
      expect(result.status).toBe("rebound");
      if (result.status !== "rebound") return;
      expect(result.rev).toBe(2);
      expect(result.deps).toMatchObject({ sourceMapVersion: "sources-new", catalogRev: 1 });
      const reader = await openPrivateAccessReader(root);
      try {
        expect(currentReceiptRuntimeUnproved(reader.db, 2)).toBe(true);
        expect(reader.db.prepare("SELECT source_map_version AS v FROM policy_revisions WHERE policy_rev = 2").get())
          .toEqual({ v: "sources-new" });
      } finally {
        reader.close();
      }
    });
  });
});
