/**
 * REQ-0171 T03 — focused storage tests for the legacy-carrier `AccessStore`.
 *
 * Slices covered:
 *  - data-plane cold proof combining the REAL validated ACL, durable token
 *    revocations and active narrowing guards from the legacy carriers;
 *  - fail-closed typing: unresolved / corrupt authority is distinguished from
 *    an empty-but-valid set; legacy audit rows without a guard still load;
 *  - read-only guarantees: the data-plane face never creates, initializes,
 *    repairs, writes, locks or signals anything;
 *  - control facade delegations to the existing sole-writer helpers.
 */
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createLegacyAccessStore } from "../access-store/legacy";
import { accessWriteResponseBody, readAccessYamlVersion, recordGuardSyncAbort, ACCESS_GUARD_SYNC_UNAVAILABLE, ACCESS_YAML_REL, type YamlAccessConfig } from "../admin/access-config";
import { resetAuditDbForTests } from "../admin/audit";
import { closeAuditDb } from "../proxy/audit";
import { invalidateAccessConfigCache } from "../proxy/identity";
import { invalidateContentPathsCache } from "../paths";
import {
  embedNarrowingGuardInSummary,
  markDownstreamDrainedInSummary,
  markNarrowingGuardReleasedInSummary,
  markProxyPolicyActivatedInSummary
} from "../proxy/authorization-barrier";
import {
  activeNarrowingGuards,
  GUARD_SCHEMA_VERSION,
  resetAuthorizationWriteLivenessForTests,
  type NarrowingGuard
} from "../runtime/authorization-write-liveness";
import {
  clearInMemoryRecoveryRequiredSync as clearLatch
} from "../access-recovery";

function makeGuard(operationId: string, tokenHashes: string[] = []): NarrowingGuard {
  return {
    schemaVersion: GUARD_SCHEMA_VERSION,
    operationId,
    writerGeneration: 1,
    versionRef: "v-test",
    policyRef: "p-test",
    effect: "revoke",
    affected: [],
    tokenHashes
  };
}

const MINIMAL_ACCESS_YAML = `roles:
  test_role:
    description: Test role
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tools:
        - lucy_query
users:
  - id: agent_1
    name: Agent One
    enabled: true
    role: test_role
    tokens: []
defaults:
  deny_tools: []
`;

interface AuditSeedRow {
  writeStatus: string;
  newSummary: string | null;
  filePath?: string;
}

function auditDbPath(root: string): string {
  return path.join(root, ".ktx-ui", "audit.sqlite");
}

/** Fixture writer — the test's own handle, not the store under test. */
async function seedAuditDb(
  root: string,
  input: {
    revoked?: Array<{ tokenHash: string; revokedAt?: string; reason?: string | null }>;
    rows?: AuditSeedRow[];
  }
): Promise<void> {
  await mkdir(path.dirname(auditDbPath(root)), { recursive: true });
  const db = new Database(auditDbPath(root));
  try {
    db.exec(`
      CREATE TABLE revoked_tokens (
        token_hash TEXT PRIMARY KEY,
        revoked_at TEXT NOT NULL,
        reason     TEXT
      );
      CREATE TABLE config_change_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts TEXT NOT NULL,
        actor TEXT NOT NULL,
        session_id TEXT,
        file_path TEXT NOT NULL,
        change_type TEXT NOT NULL,
        target_id TEXT,
        old_summary TEXT,
        new_summary TEXT,
        diff TEXT,
        request_id TEXT,
        write_status TEXT,
        error_reason TEXT
      );
    `);
    const revokeStmt = db.prepare(
      "INSERT OR REPLACE INTO revoked_tokens (token_hash, revoked_at, reason) VALUES (?, ?, ?)"
    );
    for (const token of input.revoked ?? []) {
      revokeStmt.run(
        token.tokenHash,
        token.revokedAt ?? "2026-12-02T00:00:00.000Z",
        token.reason ?? null
      );
    }
    const auditStmt = db.prepare(
      `INSERT INTO config_change_log
         (ts, actor, file_path, change_type, new_summary, write_status)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const row of input.rows ?? []) {
      auditStmt.run(
        "2026-12-02T00:00:00.000Z",
        "fixture",
        row.filePath ?? ACCESS_YAML_REL,
        "update",
        row.newSummary,
        row.writeStatus
      );
    }
  } finally {
    db.close();
  }
}

async function writeAccessYaml(root: string, content: string = MINIMAL_ACCESS_YAML): Promise<void> {
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await writeFile(path.join(root, ACCESS_YAML_REL), content, "utf8");
}

function legacyStore(root: string, env: NodeJS.ProcessEnv = {}) {
  return createLegacyAccessStore({ projectRoot: root, env });
}

describe("legacy AccessStore — data-plane cold proof", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "lucy-access-store-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("proves only the exact pending guard or the verified rolled-back guard at its durable audit row", async () => {
    const pending = makeGuard("pending-operation");
    const rolledBack = makeGuard("aborted-operation");
    const committed = makeGuard("committed-operation");
    const unknown = makeGuard("unknown-operation");
    const pendingCutoff = makeGuard("activated-pending-cutoff");
    const drained = makeGuard("activated-and-drained");
    await seedAuditDb(root, {
      rows: [
        { writeStatus: "pending", newSummary: JSON.stringify(embedNarrowingGuardInSummary({}, pending)) },
        { writeStatus: "rolled_back", newSummary: JSON.stringify(markNarrowingGuardReleasedInSummary(embedNarrowingGuardInSummary({}, rolledBack))) },
        // Committed without Proxy activation markers — still not proof of remote switch/drain.
        { writeStatus: "committed", newSummary: JSON.stringify(markNarrowingGuardReleasedInSummary(embedNarrowingGuardInSummary({}, committed))) },
        { writeStatus: "failed", newSummary: JSON.stringify(markNarrowingGuardReleasedInSummary(embedNarrowingGuardInSummary({}, unknown))) },
        {
          writeStatus: "committed",
          newSummary: JSON.stringify(markProxyPolicyActivatedInSummary(embedNarrowingGuardInSummary({}, pendingCutoff), 7))
        },
        {
          writeStatus: "committed",
          newSummary: JSON.stringify(
            markDownstreamDrainedInSummary(
              markProxyPolicyActivatedInSummary(embedNarrowingGuardInSummary({}, drained), 8)
            )
          )
        }
      ]
    });
    const { dataPlane } = legacyStore(root);
    const key = (guard: NarrowingGuard, legacyAuditId: number) => ({
      operationId: guard.operationId, writerGeneration: guard.writerGeneration, legacyAuditId
    });
    await expect(dataPlane.readGuardState(key(pending, 1))).resolves.toEqual({ state: "pending", guard: pending });
    await expect(dataPlane.readGuardState(key(rolledBack, 2))).resolves.toEqual({
      state: "not_committed", identity: key(rolledBack, 2)
    });
    await expect(dataPlane.readGuardState(key(pending, 2))).resolves.toBeNull();
    await expect(dataPlane.readGuardState({ ...key(pending, 1), writerGeneration: 2 })).resolves.toBeNull();
    await expect(dataPlane.readGuardState(key(committed, 3))).resolves.toBeNull();
    await expect(dataPlane.readGuardState(key(unknown, 4))).resolves.toBeNull();
    await expect(dataPlane.readGuardState(key(pendingCutoff, 5))).resolves.toEqual({
      state: "committed_pending_cutoff", guard: pendingCutoff, policyRev: 7
    });
    await expect(dataPlane.readGuardState(key(drained, 6))).resolves.toEqual({
      state: "committed_and_drained", identity: key(drained, 6), policyRev: 8
    });
    await dataPlane.close();
    await expect(dataPlane.readGuardState(key(pending, 1))).resolves.toBeNull();
  });

  it("fences only a matching pending guard and provides a durable non-commit receipt", async () => {
    const affected = makeGuard("write-precommit");
    const unrelated = makeGuard("write-unrelated");
    const summary = (guard: NarrowingGuard) => JSON.stringify(embedNarrowingGuardInSummary({}, guard));
    await seedAuditDb(root, {
      rows: [
        { writeStatus: "pending", newSummary: summary(affected) },
        { writeStatus: "pending", newSummary: summary(unrelated) },
        { writeStatus: "committed", newSummary: summary(affected) }
      ]
    });
    const { dataPlane } = legacyStore(root);
    const db = new Database(auditDbPath(root));
    try {
      expect(recordGuardSyncAbort(db, 99, affected)).toBe(false);
      expect(recordGuardSyncAbort(db, 1, { ...affected, writerGeneration: 9 })).toBe(false);
      expect(recordGuardSyncAbort(db, 2, affected)).toBe(false);
      expect(recordGuardSyncAbort(db, 3, affected)).toBe(false);
      expect(recordGuardSyncAbort(db, 1, affected)).toBe(true);
      expect(recordGuardSyncAbort(db, 1, affected)).toBe(false);
      expect(db.prepare("SELECT error_reason FROM config_change_log WHERE id = 1").get()).toEqual({
        error_reason: ACCESS_GUARD_SYNC_UNAVAILABLE
      });
      expect(accessWriteResponseBody({
        status: "guard_sync_unavailable", written: false, runtimeAck: false, recoveryRequired: false,
        policyVersion: "", policyRuntimeAck: false, auditId: 1, terminalAudit: "rolled_back"
      })).toMatchObject({
        statusCode: 503, body: {
          error: { code: ACCESS_GUARD_SYNC_UNAVAILABLE, detail: { auditId: 1 } },
          data: { persisted: false, runtimeAck: false }
        }
      });
      const identity = { operationId: affected.operationId, writerGeneration: affected.writerGeneration, legacyAuditId: 1 };
      await expect(dataPlane.readGuardState(identity)).resolves.toEqual({ state: "not_committed", identity });
      await expect(dataPlane.readGuardState({
        operationId: unrelated.operationId, writerGeneration: unrelated.writerGeneration, legacyAuditId: 2
      })).resolves.toEqual({ state: "pending", guard: unrelated });
    } finally {
      db.close();
      await dataPlane.close();
    }
  });

  it("combines validated ACL, durable revocations and active guards", async () => {
    await writeAccessYaml(root);
    const guard = makeGuard("op-narrow-1", ["tokenhash_a"]);
    const releasedGuard = makeGuard("op-narrow-2");
    await seedAuditDb(root, {
      revoked: [
        { tokenHash: "deadbeef_revoked", reason: "token_revoked" },
        { tokenHash: "cafe_revoked_2", revokedAt: "2026-12-02T01:00:00.000Z" }
      ],
      rows: [
        // Active guard on a committed row.
        { writeStatus: "committed", newSummary: JSON.stringify(embedNarrowingGuardInSummary({}, guard)) },
        // Registered legacy row legitimately carrying NO guard — must still load.
        { writeStatus: "committed", newSummary: JSON.stringify({ legacy: "roles_update", note: "no guard" }) },
        // Released guard — parsed to null by the shared summary parser.
        {
          writeStatus: "committed",
          newSummary: JSON.stringify(markNarrowingGuardReleasedInSummary(embedNarrowingGuardInSummary({}, releasedGuard)))
        },
        // Guard on a rolled_back row — the status filter excludes it.
        { writeStatus: "rolled_back", newSummary: JSON.stringify(embedNarrowingGuardInSummary({}, makeGuard("op-narrow-3"))) },
        // Guard on an unrelated asset path — excluded.
        { writeStatus: "committed", filePath: "ktx.yaml", newSummary: JSON.stringify(embedNarrowingGuardInSummary({}, makeGuard("op-narrow-4"))) }
      ]
    });

    const store = legacyStore(root);
    const proof = await store.dataPlane.loadColdProof();
    expect(proof.status).toBe("ok");
    if (proof.status !== "ok") return;

    // Real validated ACL + real content version (no synthesized placeholder).
    expect(proof.snapshot.config.users.map((user) => user.id)).toEqual(["agent_1"]);
    const direct = await readAccessYamlVersion(root);
    expect(proof.snapshot.version).toBe(direct.version);
    expect(proof.snapshot.raw).toBe(direct.raw);

    // Durable revocations, ordered by revoked_at.
    expect(proof.snapshot.revokedTokens.map((row) => row.tokenHash)).toEqual([
      "deadbeef_revoked",
      "cafe_revoked_2"
    ]);
    expect(proof.snapshot.revokedTokens[0].reason).toBe("token_revoked");

    // Exactly one active guard survives (the committed, unreleased one).
    expect(proof.snapshot.guards).toHaveLength(1);
    expect(proof.snapshot.guards[0].operationId).toBe("op-narrow-1");
    expect(proof.snapshot.authority).toMatchObject({
      auditDbPath: auditDbPath(root),
      revokedTokenCount: 2,
      guardCount: 1
    });
    expect(proof.snapshot.recovery.required).toBe(false);
    await store.dataPlane.close();
  });

  it("reports an empty-but-valid authority set as ok", async () => {
    await writeAccessYaml(root);
    await seedAuditDb(root, {});

    const store = legacyStore(root);
    const proof = await store.dataPlane.loadColdProof();
    expect(proof.status).toBe("ok");
    if (proof.status !== "ok") return;
    expect(proof.snapshot.revokedTokens).toEqual([]);
    expect(proof.snapshot.guards).toEqual([]);
    expect(proof.snapshot.recovery).toEqual({ required: false });
    await store.dataPlane.close();
  });

  it("treats a missing audit database as UNRESOLVED and never creates it", async () => {
    await writeAccessYaml(root);
    // No `.ktx-ui` at all: the reader must not mkdir or create the database.
    const ktxUi = path.join(root, ".ktx-ui");

    const store = legacyStore(root);
    const proof = await store.dataPlane.loadColdProof();
    expect(proof.status).toBe("unavailable");
    if (proof.status !== "unavailable") return;
    expect(proof.stage).toBe("audit_db");
    expect(proof.reason).toContain("audit_db_open_failed");
    expect(existsSync(ktxUi)).toBe(false);

    const revoked = await store.dataPlane.isTokenRevoked("anything");
    expect(revoked.ok).toBe(false);
    expect(existsSync(ktxUi)).toBe(false);
    await store.dataPlane.close();
  });

  it("honours LUCY_AUDIT_DB from the provided env (not process.env)", async () => {
    await writeAccessYaml(root);
    const store = legacyStore(root, { LUCY_AUDIT_DB: path.join(root, "elsewhere", "audit.sqlite") });
    const proof = await store.dataPlane.loadColdProof();
    expect(proof.status).toBe("unavailable");
    if (proof.status !== "unavailable") return;
    expect(proof.stage).toBe("audit_db");
    expect(existsSync(path.join(root, "elsewhere"))).toBe(false);
    await store.dataPlane.close();
  });

  it("fails closed when access.yaml is missing or invalid", async () => {
    await seedAuditDb(root, {});

    const missing = legacyStore(root);
    const missingProof = await missing.dataPlane.loadColdProof();
    expect(missingProof).toMatchObject({
      status: "unavailable",
      stage: "access_yaml",
      reason: "access_yaml_missing"
    });
    await missing.dataPlane.close();

    await writeAccessYaml(root, "roles: [not, a, map\n  bad-indent:");
    const invalid = legacyStore(root);
    const invalidProof = await invalid.dataPlane.loadColdProof();
    expect(invalidProof.status).toBe("unavailable");
    if (invalidProof.status !== "unavailable") return;
    expect(invalidProof.stage).toBe("access_yaml");
    expect(invalidProof.reason).toMatch(/^access_yaml_invalid/);
    await invalid.dataPlane.close();
  });

  it("fails closed on an unreadable/corrupt recovery marker", async () => {
    await writeAccessYaml(root);
    await seedAuditDb(root, {});
    await writeFile(path.join(root, ".ktx-ui", "access-recovery.json"), "{not-json", "utf8");

    const store = legacyStore(root);
    const proof = await store.dataPlane.loadColdProof();
    expect(proof.status).toBe("unavailable");
    if (proof.status !== "unavailable") return;
    expect(proof.stage).toBe("recovery_marker");
    expect(proof.reason).toContain("recovery_state_unprovable:corrupt");
    await store.dataPlane.close();
  });

  it("surfaces a well-formed required marker as a KNOWN closed state", async () => {
    await writeAccessYaml(root);
    await seedAuditDb(root, {});
    await writeFile(
      path.join(root, ".ktx-ui", "access-recovery.json"),
      JSON.stringify({ required: true, reason: "manual_recovery", operationId: "op-rec-1" }),
      "utf8"
    );

    const store = legacyStore(root);
    const proof = await store.dataPlane.loadColdProof();
    expect(proof.status).toBe("ok");
    if (proof.status !== "ok") return;
    expect(proof.snapshot.recovery).toMatchObject({
      required: true,
      reason: "manual_recovery",
      operationId: "op-rec-1"
    });
    await store.dataPlane.close();
  });

  it("performs a pure cold read: no byte changes, no extra files, no handle leak", async () => {
    await writeAccessYaml(root);
    await seedAuditDb(root, {
      revoked: [{ tokenHash: "deadbeef_revoked" }],
      rows: [{ writeStatus: "committed", newSummary: JSON.stringify(embedNarrowingGuardInSummary({}, makeGuard("op-x")))}]
    });
    const before = await readdir(path.join(root, ".ktx-ui"));
    const beforeStat = await stat(auditDbPath(root));

    const store = legacyStore(root);
    const proof = await store.dataPlane.loadColdProof();
    expect(proof.status).toBe("ok");
    expect(await store.dataPlane.isTokenRevoked("deadbeef_revoked")).toEqual({ ok: true, value: true });
    expect(await store.dataPlane.isTokenRevoked("unknown")).toEqual({ ok: true, value: false });

    expect(await readdir(path.join(root, ".ktx-ui"))).toEqual(before);
    const afterStat = await stat(auditDbPath(root));
    expect(afterStat.mtimeMs).toBe(beforeStat.mtimeMs);
    expect(afterStat.size).toBe(beforeStat.size);

    await store.dataPlane.close();
    const afterClose = await store.dataPlane.isTokenRevoked("deadbeef_revoked");
    expect(afterClose).toEqual({ ok: false, reason: "reader_closed" });
    await store.dataPlane.close(); // idempotent
  });
});
