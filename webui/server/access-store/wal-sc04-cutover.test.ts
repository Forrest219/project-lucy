import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { parseAccessConfigText } from "../proxy/identity.js";
import { stringifySafe } from "../yaml-safe.js";
import { openPrivateAccessReader, openPrivateAccessWriter } from "./wal-location.js";
import { openWalDataPlaneReader } from "./wal-reader.js";
import { importLegacyMigration } from "./wal-migration-import.js";
import { stageWalAuthorityMigration } from "./wal-migrate.js";
import { readWalAccessDocument } from "./wal-document.js";
import { canonicalAccessDocumentDigest } from "./wal-write-service.js";
import { commitPreparedWalRevision } from "./wal-revision-commit.js";
import { recordWalRuntimeAck } from "./wal-runtime-receipts.js";
import { readWalRollbackProof } from "./wal-rollback-proof.js";
import {
  readWalRollbackBundleState,
  publishWalRollbackBundle,
  stageWalRollbackBundle,
  verifyWalRollbackBundle,
  verifyWalRollbackStagedTree
} from "./wal-rollback-bundle.js";
import { evaluateReq0143RetirementGate } from "./wal-0143-retirement-gate.js";
import type { WalConnection } from "./wal-schema.js";

const ACTIVE_TOKEN = `sha256:${"c".repeat(64)}`;
const LEGACY_REVOKED_TOKEN = `sha256:${"d".repeat(64)}`;
const CREATED = "2026-01-01T00:00:00.000Z";
const SOURCE_A = "a".repeat(64);

async function withRoot(run: (root: string) => Promise<void>) {
  const base = await mkdtemp(path.join(tmpdir(), "lucy-wal-sc04-"));
  const root = path.join(base, "wal");
  await mkdir(root, { recursive: true, mode: 0o700 });
  const priorAuditDb = process.env.LUCY_AUDIT_DB;
  const priorRoot = process.env.KTX_PROJECT_ROOT;
  const priorContentRoot = process.env.LUCY_CONTENT_ROOT;
  process.env.KTX_PROJECT_ROOT = root;
  process.env.LUCY_CONTENT_ROOT = ".";
  await writeFile(path.join(root, "ktx.yaml"), "connections: {}\n");
  process.env.LUCY_AUDIT_DB = path.join(root, ".ktx-ui", "audit.sqlite");
  try { await run(root); } finally {
    if (priorAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
    else process.env.LUCY_AUDIT_DB = priorAuditDb;
    if (priorRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
    else process.env.KTX_PROJECT_ROOT = priorRoot;
    if (priorContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
    else process.env.LUCY_CONTENT_ROOT = priorContentRoot;
    await rm(base, { recursive: true, force: true });
  }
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
  const meta = writer.db.prepare(`SELECT policy_rev, access_commit_rev, catalog_rev, row_policy_template_rev
    FROM authority_metadata WHERE singleton = 1`).get() as {
      policy_rev: number; access_commit_rev: number; catalog_rev: number; row_policy_template_rev: number;
    };
  const head = writer.db.prepare(`SELECT source_map_version, enabled_tables_digest
    FROM policy_revisions WHERE policy_rev = ?`).get(meta.policy_rev) as {
      source_map_version: string; enabled_tables_digest: string;
    };
  const digest = canonicalAccessDocumentDigest(readWalAccessDocument(writer.db));
  const outcome = commitPreparedWalRevision(writer.db, {
    operationId,
    actor: "sc04-owner",
    requestDigest: operationId,
    expected: {
      policyRev: meta.policy_rev,
      accessCommitRev: meta.access_commit_rev,
      catalogRev: meta.catalog_rev,
      templateRev: meta.row_policy_template_rev
    },
    accessConfigDigest: digest,
    changedRoleIds: [], changedAgentIds: [],
    deps: {
      catalogRev: meta.catalog_rev,
      rowPolicyTemplateRev: meta.row_policy_template_rev,
      sourceMapVersion: head.source_map_version,
      enabledTablesDigest: head.enabled_tables_digest
    },
    checkRows: () => "ok",
    applyPreparedRows: (db) => {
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

  it("blocks rollback export and staging when an active narrowing guard is pending, then recovers after release", async () => {
    await withRoot(async (root) => {
      const bundles = path.join(root, "..", "bundles");
      const stage = path.join(root, "..", "stage");
      const writer = await seedWal(root);
      const reader = await openPrivateAccessReader(root);
      try {
        // Export a clean bundle first so we can also test stage-time revalidation refusal.
        const initialRead = readWalRollbackBundleState(reader);
        expect(initialRead.status).toBe("verified");
        if (initialRead.status !== "verified") return;
        const published = await publishWalRollbackBundle(bundles, initialRead);
        expect(published.status).toBe("published");
        if (published.status !== "published") return;

        // Install an active pending guard (even with operation marked not_committed).
        writer.db.prepare(`INSERT INTO idempotency_keys (operation_id, actor, request_digest, status, created_at, updated_at)
          VALUES ('guard-active-001', 'sc04-owner', 'guard-req-001', 'not_committed', 'initial', 'initial')`).run();
        writer.db.prepare(`INSERT INTO revocation_guards (operation_id, writer_generation, state, guard, installed_at)
          VALUES ('guard-active-001', 1, 'pending', '{}', 'initial')`).run();

        expect(readWalRollbackProof(reader)).toEqual({ status: "blocked", reason: "active_guards" });
        const blockedRead = readWalRollbackBundleState(reader);
        expect(blockedRead).toEqual({ status: "blocked", reason: "active_guards" });
        expect(await publishWalRollbackBundle(bundles, blockedRead)).toEqual({
          status: "refused",
          reason: "state_not_verified"
        });
        expect(await stageWalRollbackBundle({
          bundleDir: published.bundleDir,
          walRoot: root,
          stageRoot: stage
        })).toEqual({ status: "refused", reason: "source_blocked" });

        // Once the guard is released, rollback proof and staging succeed again.
        writer.db.prepare("DELETE FROM revocation_guards WHERE operation_id = 'guard-active-001'").run();
        expect(readWalRollbackProof(reader).status).toBe("verified");
        const staged = await stageWalRollbackBundle({
          bundleDir: published.bundleDir,
          walRoot: root,
          stageRoot: stage
        });
        expect(staged.status).toBe("staged");
      } finally {
        await reader.close();
        writer.close();
      }
    });
  });

  it("migrates a dedicated legacy volume end-to-end, cuts over to WAL, revokes token, and prevents resurrection on rollback", async () => {
    await withRoot(async (projectRoot) => {
      const bundles = path.join(projectRoot, "..", "bundles");
      const stage = path.join(projectRoot, "..", "stage");

      // 1. Seed a dedicated legacy project volume (access.yaml + .ktx-ui/audit.sqlite).
      await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true, mode: 0o700 });
      await mkdir(path.join(projectRoot, ".ktx-ui"), { recursive: true, mode: 0o700 });
      const legacyYaml = stringifySafe({
        defaults: { deny_tools: ["sc04-dedicated"] },
        roles: { restricted: { allow: { tools: ["wiki_search"] } } },
        users: [{
          id: "agent-dedicated",
          name: "Dedicated Agent",
          role: "restricted",
          enabled: true,
          tokens: [{ label: "Dedicated Active", hash: ACTIVE_TOKEN, created: CREATED, expires_at: null }]
        }]
      });
      await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), legacyYaml, "utf8");
      const legacyAudit = new Database(path.join(projectRoot, ".ktx-ui", "audit.sqlite"));
      try {
        legacyAudit.exec(`
          CREATE TABLE config_change_log (id INTEGER PRIMARY KEY, file_path TEXT, write_status TEXT, new_summary TEXT);
          CREATE TABLE revoked_tokens (token_hash TEXT PRIMARY KEY, revoked_at TEXT NOT NULL, reason TEXT);
        `);
        legacyAudit.prepare("INSERT INTO revoked_tokens (token_hash, revoked_at, reason) VALUES (?, ?, ?)")
          .run(LEGACY_REVOKED_TOKEN, CREATED, "pre-migration-revocation");
      } finally {
        legacyAudit.close();
      }

      // 2. Run dedicated-volume migration and verify read-only backup + idempotent noop replay.
      const firstMigration = await stageWalAuthorityMigration(projectRoot);
      expect(firstMigration).toMatchObject({ status: "imported", policyRev: 1 });
      if (firstMigration.status !== "imported") return;
      const replayMigration = await stageWalAuthorityMigration(projectRoot);
      expect(replayMigration).toEqual({ status: "noop", sourceDigest: firstMigration.sourceDigest, policyRev: 1 });
      const accessDirEntries = await readdir(path.join(projectRoot, ".lucy-access"));
      expect(accessDirEntries.some((name) => name.endsWith(".pre-migration.bak"))).toBe(true);

      // 3. Cut over to WAL: runtime-ack migration, commit ACTIVE_TOKEN revocation, and ack.
      const writer = await openPrivateAccessWriter(projectRoot);
      try {
        expect(recordWalRuntimeAck(writer.db, {
          operationId: `migration-import-${firstMigration.sourceDigest}`,
          activePolicyRev: 1
        })).toMatchObject({ runtimeAck: true });

        const outcome = commitActiveTokenRevocation(writer, "revoke-dedicated-001");
        expect(outcome.status).toBe("committed");
        if (outcome.status !== "committed") return;
        expect(recordWalRuntimeAck(writer.db, {
          operationId: outcome.notice.operationId,
          activePolicyRev: outcome.notice.newRev
        })).toMatchObject({ runtimeAck: true });

        // 4. Export -> verify -> stage rollback bundle and prove neither pre-migration
        //    nor post-cutover revoked tokens resurrect in the staged legacy carrier.
        const reader = await openPrivateAccessReader(projectRoot);
        try {
          const read = readWalRollbackBundleState(reader);
          expect(read.status).toBe("verified");
          if (read.status !== "verified") return;
          const published = await publishWalRollbackBundle(bundles, read);
          expect(published.status).toBe("published");
          if (published.status !== "published") return;
          const verified = await verifyWalRollbackBundle(published.bundleDir);
          expect(verified).not.toBeNull();
          const staged = await stageWalRollbackBundle({
            bundleDir: published.bundleDir,
            walRoot: projectRoot,
            stageRoot: stage
          });
          expect(staged.status).toBe("staged");
          if (staged.status !== "staged") return;
          expect(await verifyWalRollbackStagedTree(staged.stageDir, verified!)).not.toBeNull();

          const stagedAudit = new Database(path.join(staged.stageDir, ".ktx-ui", "audit.sqlite"), { readonly: true });
          try {
            const hashes = (stagedAudit.prepare("SELECT token_hash FROM revoked_tokens").all() as { token_hash: string }[])
              .map((row) => row.token_hash);
            expect(hashes).toContain(LEGACY_REVOKED_TOKEN);
            expect(hashes).toContain(ACTIVE_TOKEN);
          } finally {
            stagedAudit.close();
          }
          const stagedYaml = await readFile(path.join(staged.stageDir, "webui", "config", "access.yaml"), "utf8");
          expect(parseAccessConfigText(stagedYaml).users.map((u) => u.id)).toEqual(["agent-dedicated"]);
        } finally {
          await reader.close();
        }
      } finally {
        writer.close();
      }
    });
  });

  it("keeps REQ-0143 legacy protection retirement blocked until WAL SC-04 cutover is converged and proven", async () => {
    await withRoot(async (root) => {
      const writer = await seedWal(root);
      const reader = await openPrivateAccessReader(root);
      try {
        const outcome = commitActiveTokenRevocation(writer, "revoke-0143-gate-001");
        expect(outcome.status).toBe("committed");
        if (outcome.status !== "committed") return;

        // Before runtimeAck: retirement gate MUST block with unsettled_operations.
        expect(evaluateReq0143RetirementGate(reader, {
          policyRev: outcome.notice.newRev,
          sourceDigest: SOURCE_A,
          checks: {
            ackTimeoutFenced: true,
            streamCutoff2s: true,
            gapRecovery: true,
            commitFailureRelease: true,
            proxyRestartColdLoad: true,
            rollbackNoResurrection: true
          }
        })).toEqual({ status: "blocked", reason: "unsettled_operations" });

        // After runtimeAck: incomplete SC-04 evidence still blocks retirement.
        recordWalRuntimeAck(writer.db, { operationId: outcome.notice.operationId, activePolicyRev: outcome.notice.newRev });
        expect(evaluateReq0143RetirementGate(reader, {
          policyRev: outcome.notice.newRev,
          sourceDigest: SOURCE_A,
          checks: {
            ackTimeoutFenced: true,
            streamCutoff2s: true,
            gapRecovery: false,
            commitFailureRelease: true,
            proxyRestartColdLoad: true,
            rollbackNoResurrection: true
          }
        })).toEqual({
          status: "blocked",
          reason: "sc04_check_incomplete",
          missingChecks: ["gapRecovery"]
        });

        // Full matching SC-04 evidence after convergence unlocks eligibility.
        expect(evaluateReq0143RetirementGate(reader, {
          policyRev: outcome.notice.newRev,
          sourceDigest: SOURCE_A,
          checks: {
            ackTimeoutFenced: true,
            streamCutoff2s: true,
            gapRecovery: true,
            commitFailureRelease: true,
            proxyRestartColdLoad: true,
            rollbackNoResurrection: true
          }
        })).toMatchObject({
          status: "eligible",
          policyRev: outcome.notice.newRev,
          sourceDigest: SOURCE_A
        });
      } finally {
        await reader.close();
        writer.close();
      }
    });
  });
});
