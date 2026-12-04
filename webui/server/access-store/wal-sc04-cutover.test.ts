import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { openPrivateAccessReader, openPrivateAccessWriter } from "./wal-location.js";
import { openWalDataPlaneReader } from "./wal-reader.js";
import { importLegacyMigration } from "./wal-migration-import.js";
import { readWalAccessDocument } from "./wal-document.js";
import { canonicalAccessDocumentDigest } from "./wal-write-service.js";
import { commitPreparedWalRevision } from "./wal-revision-commit.js";
import { recordWalRuntimeAck } from "./wal-runtime-receipts.js";
import { readWalRollbackProof } from "./wal-rollback-proof.js";
import { readWalRollbackBundleState, publishWalRollbackBundle, stageWalRollbackBundle } from "./wal-rollback-bundle.js";
import type { WalConnection } from "./wal-schema.js";

const ACTIVE_TOKEN = `sha256:${"c".repeat(64)}`;
const CREATED = "2026-01-01T00:00:00.000Z";
const SOURCE_A = "a".repeat(64);

async function withRoot(run: (root: string) => Promise<void>) {
  const base = await mkdtemp(path.join(tmpdir(), "lucy-wal-sc04-"));
  const root = path.join(base, "wal");
  await mkdir(root, { recursive: true, mode: 0o700 });
  try { await run(root); } finally { await rm(base, { recursive: true, force: true }); }
}

async function seedWal(root: string): Promise<WalConnection> {
  const writer = await openPrivateAccessWriter(root);
  const imported = importLegacyMigration(writer, {
    sourceDigest: SOURCE_A,
    documentMetadata: { defaults: { deny_tools: ["sc04-fixture"] } },
    recoveryRequired: false,
    guards: [],
    roles: [{ id: "restricted", enabled: true, spec: { allow: { tools: ["wiki_search"] } } }],
    agents: [{ id: "agent-sc04", enabled: true, bindings: { name: "Agent", role: "restricted", ordinal: 0 } }],
    tokens: [{ hash: ACTIVE_TOKEN, agentId: "agent-sc04", issuedAt: CREATED, expiresAt: null,
      metadata: { label: "SC-04 Active (synthetic)", ordinal: 0 } }],
    rowPolicyTemplates: [],
    revokedTokens: [],
    deps: { catalogRev: 0, sourceMapVersion: "sc04-sources", enabledTablesDigest: "sc04-tables" }
  }, { capabilityDigest: "b".repeat(64), accessConfigDigest: "e".repeat(64) });
  expect(imported).toMatchObject({ status: "imported", policyRev: 1 });
  expect(recordWalRuntimeAck(writer.db, { operationId: `migration-import-${SOURCE_A}`, activePolicyRev: 1 }))
    .toMatchObject({ runtimeAck: true });
  const digest = canonicalAccessDocumentDigest(readWalAccessDocument(writer.db));
  writer.db.prepare("UPDATE policy_revisions SET access_config_digest = ? WHERE policy_rev = 1").run(digest);
  return writer;
}

function commitActiveTokenRevocation(writer: WalConnection, operationId: string) {
  writer.db.prepare(`INSERT INTO idempotency_keys (operation_id, actor, request_digest, status, created_at, updated_at)
    VALUES (?, 'sc04-owner', ?, 'claimed', 'initial', 'initial')`).run(operationId, operationId);
  const digest = canonicalAccessDocumentDigest(readWalAccessDocument(writer.db));
  const outcome = commitPreparedWalRevision(writer.db, {
    operationId,
    actor: "sc04-owner",
    requestDigest: operationId,
    expected: { policyRev: 1, accessCommitRev: 1, catalogRev: 0, templateRev: 0 },
    accessConfigDigest: digest,
    changedRoleIds: [], changedAgentIds: [],
    deps: { catalogRev: 0, rowPolicyTemplateRev: 0, sourceMapVersion: "sc04-sources", enabledTablesDigest: "sc04-tables" },
    checkRows: () => "ok",
    applyPreparedRows: (db, rev) => {
      db.prepare("INSERT INTO revoked_tokens (token_hash, revoked_at, reason) VALUES (?, ?, ?)")
        .run(ACTIVE_TOKEN, CREATED, "sc04-revocation");
      return undefined;
    }
  });
  expect(outcome.status).toBe("committed");
  return outcome;
}

describe("T10 SC-04 — WAL authority cutover", () => {
  it("revokes the ACTIVE token, propagates through WAL, and the rollback bundle carries it (no resurrection)", async () => {
    await withRoot(async (root) => {
      const bundles = path.join(root, "..", "bundles");
      const stage = path.join(root, "..", "stage");
      const writer = await seedWal(root);
      try {
        const initial = await openWalDataPlaneReader(root);
        const cold = await initial.loadColdProof();
        expect(cold.status).toBe("ok");
        if (cold.status !== "ok") return;
        expect(cold.snapshot.revokedTokens).toHaveLength(0);
        await initial.close();

        const outcome = commitActiveTokenRevocation(writer, "revoke-sc04-001");
        expect(outcome.status).toBe("committed");
        if (outcome.status !== "committed") return;
        const notice = outcome.notice;
        recordWalRuntimeAck(writer.db, { operationId: notice.operationId, activePolicyRev: notice.newRev });

        const mid = await openWalDataPlaneReader(root);
        const afterRevoke = await mid.loadColdProof();
        expect(afterRevoke.status).toBe("ok");
        if (afterRevoke.status !== "ok") return;
        expect(afterRevoke.snapshot.revokedTokens.map(r => r.tokenHash)).toContain(ACTIVE_TOKEN);
        expect(afterRevoke.snapshot.policyRev).toBe(notice.newRev);
        await mid.close();

        const reader = await openPrivateAccessReader(root);
        try {
          expect(readWalRollbackProof(reader).status).toBe("verified");
          const read = readWalRollbackBundleState(reader);
          expect(read.status).toBe("verified");
          if (read.status !== "verified") return;
          const published = await publishWalRollbackBundle(bundles, read);
          expect(published.status).toBe("published");
          if (published.status !== "published" && published.status !== "already_published") return;

          const staged = await stageWalRollbackBundle({ bundleDir: published.bundleDir, walRoot: root, stageRoot: stage });
          expect(staged.status === "staged" || staged.status === "already_staged").toBe(true);
          if (staged.status !== "staged" && staged.status !== "already_staged") return;

          const auditPath = path.join(staged.stageDir, ".ktx-ui", "audit.sqlite");
          const audit = new Database(auditPath, { readonly: true });
          try {
            const rows = audit.prepare("SELECT token_hash FROM revoked_tokens").all() as { token_hash: string }[];
            expect(rows.map(r => r.token_hash)).toContain(ACTIVE_TOKEN);
          } finally { audit.close(); }
        } finally { reader.close(); }
      } finally { writer.close(); }
    });
  });

  it("blocks rollback export with unsettled_operations when the revocation commit is not runtime-acked (SC-04 pending gate)", async () => {
    await withRoot(async (root) => {
      const bundles = path.join(root, "..", "bundles");
      const writer = await seedWal(root);
      try {
        commitActiveTokenRevocation(writer, "revoke-no-ack-001");
        const reader = await openPrivateAccessReader(root);
        try {
          expect(readWalRollbackProof(reader)).toMatchObject({ status: "blocked", reason: "unsettled_operations" });
          const read = readWalRollbackBundleState(reader);
          expect(read.status).toBe("blocked");
          if (read.status !== "blocked") return;
          expect(read.reason).toBe("unsettled_operations");
          const published = await publishWalRollbackBundle(bundles, read);
          expect(published.status).toBe("refused");
        } finally { reader.close(); }
      } finally { writer.close(); }
    });
  });
});
