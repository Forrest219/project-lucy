import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { chmod, lstat, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { computeAccessConfigDigest } from "../proxy/acl.js";
import { parseAccessConfigText } from "../proxy/identity.js";
import { stringifySafe } from "../yaml-safe.js";
import { openPrivateAccessReader, openPrivateAccessWriter } from "./wal-location.js";
import { importLegacyMigration } from "./wal-migration-import.js";
import { commitPreparedWalRevision } from "./wal-revision-commit.js";
import { recordWalRuntimeAck } from "./wal-runtime-receipts.js";
import { readWalRollbackProof } from "./wal-rollback-proof.js";
import { runCli } from "./wal-rollback-cli.js";
import {
  publishWalRollbackBundle,
  readWalRollbackBundleState,
  ROLLBACK_STAGE_HANDOVER,
  stageWalRollbackBundle,
  verifyWalRollbackBundle,
  verifyWalRollbackStagedTree
} from "./wal-rollback-bundle.js";
import type { WalConnection } from "./wal-schema.js";

// Synthetic fixtures ONLY: fixed printable strings, no real Token or secret
// material appears in this file or in anything written to disk by these tests.
const SOURCE_A = "a".repeat(64);
const MIGRATION_OPERATION = `migration-import-${SOURCE_A}`;
const ACTIVE_TOKEN = `sha256:${"e".repeat(64)}`;
const REVOKED_TOKEN = `sha256:${"f".repeat(64)}`;
const REVOKED_TOKEN_2 = `sha256:${"7".repeat(64)}`;
const CREATED = "2026-01-01T00:00:00.000Z";
const defaults = { deny_tools: ["lucy_query"] };
const role = { allow: { tools: ["wiki_search"] } };
const canonical = {
  defaults,
  roles: { restricted: role },
  users: [{ name: "Agent", role: "restricted", id: "alice", enabled: true,
    tokens: [{ label: "Fixture", hash: ACTIVE_TOKEN, created: CREATED, expires_at: null }] }]
};

async function withDirs(run: (roots: { wal: string; bundles: string; stage: string }) => Promise<void>) {
  const base = await mkdtemp(path.join(tmpdir(), "lucy-wal-rollback-"));
  const roots = { wal: path.join(base, "wal"), bundles: path.join(base, "bundles"), stage: path.join(base, "stage") };
  try {
    for (const dir of [roots.wal, roots.stage]) await mkdir(dir, { recursive: true, mode: 0o700 });
    await run(roots);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}

async function seedAuthority(root: string, options: { extraRevoked?: boolean } = {}): Promise<WalConnection> {
  const revokedTokens = options.extraRevoked
    ? [{ tokenHash: REVOKED_TOKEN, revokedAt: CREATED, reason: "fixture-revocation" },
       { tokenHash: REVOKED_TOKEN_2, revokedAt: CREATED, reason: "second-revocation" }]
    : [{ tokenHash: REVOKED_TOKEN, revokedAt: CREATED, reason: "fixture-revocation" }];
  const writer = await openPrivateAccessWriter(root);
  const imported = importLegacyMigration(writer, {
    sourceDigest: SOURCE_A,
    documentMetadata: { defaults },
    recoveryRequired: false,
    guards: [],
    roles: [{ id: "restricted", enabled: true, spec: role }],
    agents: [{ id: "alice", enabled: true, bindings: { name: "Agent", role: "restricted", ordinal: 0 } }],
    tokens: [{ hash: ACTIVE_TOKEN, agentId: "alice", issuedAt: CREATED, expiresAt: null, metadata: { label: "Fixture", ordinal: 0 } }],
    rowPolicyTemplates: [],
    revokedTokens,
    deps: { catalogRev: 0, sourceMapVersion: "sources", enabledTablesDigest: "tables" }
  }, { capabilityDigest: "c".repeat(64), accessConfigDigest: computeAccessConfigDigest(parseAccessConfigText(stringifySafe(canonical))) });
  expect(imported).toMatchObject({ status: "imported", policyRev: 1 });
  expect(recordWalRuntimeAck(writer.db, { operationId: MIGRATION_OPERATION, activePolicyRev: 1 }))
    .toMatchObject({ runtimeAck: true });
  return writer;
}

function commitRoleV2(writer: WalConnection) {
  const roleV2 = { allow: { tools: ["lucy_query"] } };
  const canonicalV2 = { ...canonical, roles: { restricted: roleV2 } };
  writer.db.prepare(`INSERT INTO idempotency_keys (operation_id, actor, request_digest, status, created_at, updated_at)
    VALUES ('B', 'owner', 'request-B', 'claimed', 'initial', 'initial')`).run();
  const outcome = commitPreparedWalRevision(writer.db, {
    operationId: "B", actor: "owner", requestDigest: "request-B",
    expected: { policyRev: 1, accessCommitRev: 1, catalogRev: 0, templateRev: 0 },
    accessConfigDigest: computeAccessConfigDigest(parseAccessConfigText(stringifySafe(canonicalV2))),
    changedRoleIds: ["restricted"], changedAgentIds: [],
    deps: { catalogRev: 1, rowPolicyTemplateRev: 0, sourceMapVersion: "sources", enabledTablesDigest: "tables" },
    checkRows: () => "ok",
    applyPreparedRows: (db, rev) => {
      db.prepare("UPDATE roles SET spec = ?, object_version = object_version + 1, updated_commit_rev = ? WHERE role_id = 'restricted'")
        .run(JSON.stringify(roleV2), rev);
      return undefined;
    }
  });
  expect(outcome).toMatchObject({ status: "committed", notice: { baseRev: 1, newRev: 2 } });
  return outcome;
}

function seedLegacyAuditDb(dbPath: string, rows: { tokenHash: string; revokedAt: string; reason: string | null }[]) {
  const db = new Database(dbPath);
  try {
    db.exec(`CREATE TABLE revoked_tokens (token_hash TEXT PRIMARY KEY, revoked_at TEXT NOT NULL, reason TEXT)`);
    const insert = db.prepare("INSERT INTO revoked_tokens (token_hash, revoked_at, reason) VALUES (?, ?, ?)");
    for (const row of rows) insert.run(row.tokenHash, row.revokedAt, row.reason);
  } finally {
    db.close();
  }
}

async function publishFixture(wal: string, bundles: string) {
  const reader = await openPrivateAccessReader(wal);
  try {
    const read = readWalRollbackBundleState(reader);
    return await publishWalRollbackBundle(bundles, read);
  } finally {
    await reader.close();
  }
}

describe("WAL rollback bundle", () => {
  it("blocks a legacy export while any global role definition remains", async () => {
    await withDirs(async ({ wal }) => {
      const writer = await seedAuthority(wal);
      const reader = await openPrivateAccessReader(wal);
      try {
        writer.db.prepare("UPDATE roles SET spec = ? WHERE role_id = 'restricted'").run(JSON.stringify({
          permission_model_version: 2, allow: { source_scope: "all_business_catalog" }
        }));
        expect(readWalRollbackBundleState(reader)).toEqual({ status: "blocked", reason: "incompatible_role_scope" });
      } finally {
        reader.close();
        writer.close();
      }
    });
  });

  it("exports one coherent private bundle and replays publish exactly", async () => {
    await withDirs(async ({ wal, bundles }) => {
      const writer = await seedAuthority(wal);
      const reader = await openPrivateAccessReader(wal);
      try {
        expect(readWalRollbackProof(reader).status).toBe("verified");
        const read = readWalRollbackBundleState(reader);
        expect(read.status).toBe("verified");
        if (read.status !== "verified") return;
        expect(read.state).toMatchObject({ policyRev: 1, accessCommitRev: 1, sourceDigest: SOURCE_A });
        expect(read.state.revokedTokens).toEqual([{ tokenHash: REVOKED_TOKEN, revokedAt: CREATED, reason: "fixture-revocation" }]);
        expect(read.state.receipts).toHaveLength(1);
        expect(read.state.receipts[0]).toMatchObject({ operationId: MIGRATION_OPERATION, policyRev: 1 });
        expect(parseAccessConfigText(read.state.files.accessYaml)).toEqual(canonical);
        expect(read.state.manifest.counts).toEqual({ revokedTokens: 1, receipts: 1 });
      } finally {
        await reader.close();
      }

      const first = await publishFixture(wal, bundles);
      expect(first.status).toBe("published");
      if (first.status !== "published") {
        writer.close();
        return;
      }
      expect(path.basename(first.bundleDir)).toBe(`rollback-1-${first.manifest.bundleSha256}`);
      expect((await lstat(first.bundleDir)).mode & 0o777).toBe(0o700);
      expect((await lstat(bundles)).mode & 0o777).toBe(0o700);
      const entries = (await readdir(first.bundleDir)).sort();
      expect(entries).toEqual(["access.yaml", "manifest.json", "receipts.json", "revoked_tokens.json"]);
      for (const entry of entries) {
        expect((await lstat(path.join(first.bundleDir, entry))).mode & 0o777).toBe(0o400);
      }
      const verified = await verifyWalRollbackBundle(first.bundleDir);
      expect(verified?.manifest).toEqual(first.manifest);
      expect(parseAccessConfigText(verified!.accessYaml)).toEqual(canonical);

      expect(await publishFixture(wal, bundles)).toMatchObject({ status: "already_published", bundleDir: first.bundleDir });
      expect(await readdir(bundles)).toEqual([path.basename(first.bundleDir)]);

      // A same-named directory that is not the verified bundle is never overwritten.
      const clash = path.join(bundles, `rollback-99-${"0".repeat(64)}`);
      await mkdir(clash, { mode: 0o700 });
      await chmod(clash, 0o700);
      await writeFile(path.join(clash, "manifest.json"), "{}");
      const bogusManifest = {
        format: "wal-rollback-bundle-v1" as const, policyRev: 99, accessCommitRev: 99,
        sourceDigest: SOURCE_A, accessConfigDigest: "bogus",
        files: { "access.yaml": "x".repeat(64), "revoked_tokens.json": "y".repeat(64), "receipts.json": "z".repeat(64) },
        counts: { revokedTokens: 0, receipts: 0 }, bundleSha256: "0".repeat(64)
      };
      const bogus = {
        status: "verified" as const,
        state: {
          policyRev: 99, accessCommitRev: 99, sourceDigest: SOURCE_A, accessConfigDigest: "bogus",
          revokedTokens: [], receipts: [],
          files: { accessYaml: "users: []\n", revokedTokensJson: "[]\n", receiptsJson: "[]\n" },
          manifest: bogusManifest
        }
      };
      await expect(publishWalRollbackBundle(bundles, bogus)).resolves.toEqual({ status: "refused", reason: "existing_bundle_mismatch" });
      expect(await readFile(path.join(clash, "manifest.json"), "utf8")).toBe("{}");
      writer.close();
    });
  });

  it("blocks export on active guards and unsettled operations, then verifies after convergence", async () => {
    await withDirs(async ({ wal }) => {
      const writer = await seedAuthority(wal);
      const reader = await openPrivateAccessReader(wal);
      try {
        writer.db.prepare(`INSERT INTO idempotency_keys (operation_id, actor, request_digest, status, created_at, updated_at)
          VALUES ('B', 'owner', 'request-B', 'claimed', 'initial', 'initial')`).run();
        expect(readWalRollbackBundleState(reader)).toEqual({ status: "blocked", reason: "unsettled_operations" });
        writer.db.prepare("UPDATE idempotency_keys SET status = 'recovery_required' WHERE operation_id = 'B'").run();
        expect(readWalRollbackBundleState(reader)).toEqual({ status: "blocked", reason: "unsettled_operations" });
        writer.db.prepare("UPDATE idempotency_keys SET status = 'claimed' WHERE operation_id = 'B'").run();
        writer.db.prepare(`INSERT INTO revocation_guards (operation_id, writer_generation, state, guard, installed_at)
          VALUES ('B', 7, 'pending', '{}', 'initial')`).run();
        expect(readWalRollbackBundleState(reader)).toEqual({ status: "blocked", reason: "active_guards" });
        writer.db.prepare("DELETE FROM revocation_guards").run();
        writer.db.prepare("DELETE FROM idempotency_keys WHERE operation_id = 'B'").run();
        expect(readWalRollbackBundleState(reader)).toMatchObject({ status: "verified" });

        // Committed but runtime-unconfirmed: the gate re-opens only after the exact ack.
        commitRoleV2(writer);
        expect(readWalRollbackBundleState(reader)).toEqual({ status: "blocked", reason: "unsettled_operations" });
        expect(recordWalRuntimeAck(writer.db, { operationId: "B", activePolicyRev: 2 })).toMatchObject({ runtimeAck: true });
        const converged = readWalRollbackBundleState(reader);
        expect(converged.status).toBe("verified");
        if (converged.status !== "verified") return;
        expect(converged.state).toMatchObject({ policyRev: 2, accessCommitRev: 2 });
        expect(converged.state.receipts.map(({ operationId }) => operationId)).toEqual([MIGRATION_OPERATION, "B"]);
        expect(converged.state.manifest.counts).toEqual({ revokedTokens: 1, receipts: 2 });
      } finally {
        await reader.close();
        writer.close();
      }
    });
  });

  it("refuses stale or wrong digests and unsupported receipts", async () => {
    await withDirs(async ({ wal }) => {
      const writer = await seedAuthority(wal);
      const reader = await openPrivateAccessReader(wal);
      try {
        expect(readWalRollbackBundleState(reader).status).toBe("verified");
        writer.db.prepare("UPDATE roles SET spec = '{}' WHERE role_id = 'restricted'").run();
        expect(readWalRollbackBundleState(reader)).toEqual({ status: "blocked", reason: "stale_digest" });
        writer.db.prepare("UPDATE roles SET spec = ? WHERE role_id = 'restricted'").run(JSON.stringify(role));
        expect(readWalRollbackBundleState(reader).status).toBe("verified");
        writer.db.prepare("UPDATE policy_revisions SET access_config_digest = 'bogus' WHERE policy_rev = 1").run();
        expect(readWalRollbackBundleState(reader)).toEqual({ status: "blocked", reason: "stale_digest" });
        writer.db.prepare("UPDATE policy_revisions SET access_config_digest = ? WHERE policy_rev = 1")
          .run(computeAccessConfigDigest(parseAccessConfigText(stringifySafe(canonical))));
        expect(readWalRollbackBundleState(reader).status).toBe("verified");
        writer.db.prepare(`UPDATE idempotency_keys SET receipt = json_set(receipt, '$.runtimeAck', json('false'))
          WHERE operation_id = ?`).run(MIGRATION_OPERATION);
        expect(readWalRollbackBundleState(reader)).toEqual({ status: "blocked", reason: "unsupported_receipt" });
      } finally {
        await reader.close();
        writer.close();
      }
    });
  });

  it("stages a complete private tree and replays verified staged state without writes", async () => {
    await withDirs(async ({ wal, bundles, stage }) => {
      const writer = await seedAuthority(wal);
      const published = await publishFixture(wal, bundles);
      expect(published.status).toBe("published");
      if (published.status !== "published" && published.status !== "already_published") {
        writer.close();
        return;
      }

      const staged = await stageWalRollbackBundle({ bundleDir: published.bundleDir, walRoot: wal, stageRoot: stage });
      expect(staged.status).toBe("staged");
      if (staged.status !== "staged") {
        writer.close();
        return;
      }
      expect(staged.handover).toEqual(ROLLBACK_STAGE_HANDOVER);
      const stageDir = staged.stageDir;
      expect(path.basename(stageDir)).toBe(`staged-1-${published.manifest.bundleSha256}`);
      expect((await readdir(stageDir)).sort()).toEqual([".ktx-ui", "manifest.json", "rollback-receipts.json", "webui"]);
      const layouts: Record<string, number> = {
        "webui": 0o700,
        "webui/config": 0o700,
        ".ktx-ui": 0o700,
        "webui/config/access.yaml": 0o400,
        "rollback-receipts.json": 0o400,
        "manifest.json": 0o400,
        ".ktx-ui/audit.sqlite": 0o600
      };
      for (const [rel, mode] of Object.entries(layouts)) {
        expect((await lstat(path.join(stageDir, rel))).mode & 0o777, rel).toBe(mode);
      }

      const bundle = await verifyWalRollbackBundle(published.bundleDir);
      expect(bundle).not.toBeNull();
      if (!bundle) {
        writer.close();
        return;
      }
      const standalone = await verifyWalRollbackStagedTree(stageDir);
      const crossChecked = await verifyWalRollbackStagedTree(stageDir, bundle);
      expect(crossChecked).not.toBeNull();
      if (!standalone || !crossChecked) {
        writer.close();
        return;
      }
      expect(standalone.manifest).toEqual(staged.manifest);
      expect(crossChecked.manifest.bundleSha256).toBe(bundle.manifest.bundleSha256);
      expect(crossChecked.accessYaml).toBe(bundle.accessYaml);
      expect(crossChecked.revokedTokens).toEqual(bundle.revokedTokens);
      expect(crossChecked.receipts.map(({ operationId }) => operationId)).toEqual([MIGRATION_OPERATION]);
      // Terminal receipts ride the private transferable sidecar byte-identically.
      expect(await readFile(path.join(stageDir, "rollback-receipts.json"), "utf8")).toBe(bundle.contents["receipts.json"]);

      // Replay returns the verified staged state with zero writes: identical
      // mtimes everywhere and no `.staging-*` residue in the stage root.
      const mtimes = new Map<string, number>();
      for (const rel of Object.keys(layouts)) {
        mtimes.set(rel, (await lstat(path.join(stageDir, rel))).mtimeMs);
      }
      const rootListingBefore = (await readdir(stage)).sort();
      expect(rootListingBefore).toEqual([path.basename(stageDir)]);
      const replay = await stageWalRollbackBundle({ bundleDir: published.bundleDir, walRoot: wal, stageRoot: stage });
      expect(replay).toMatchObject({ status: "already_staged", stageDir, manifest: staged.manifest });
      for (const rel of Object.keys(layouts)) {
        expect((await lstat(path.join(stageDir, rel))).mtimeMs, rel).toBe(mtimes.get(rel));
      }
      expect((await readdir(stage)).sort()).toEqual(rootListingBefore);
      writer.close();
    });
  });

  it("revalidates against the current source: stale bundle, blocked or missing source all refuse", async () => {
    await withDirs(async ({ wal, bundles, stage }) => {
      const writer = await seedAuthority(wal);
      const published = await publishFixture(wal, bundles);
      expect(published.status).toBe("published");
      if (published.status !== "published" && published.status !== "already_published") {
        writer.close();
        return;
      }
      const stageCall = () => stageWalRollbackBundle({ bundleDir: published.bundleDir, walRoot: wal, stageRoot: stage });
      expect((await stageCall()).status).toBe("staged");

      // Committed but runtime-unconfirmed: revalidation refuses the bundle.
      commitRoleV2(writer);
      expect(await stageCall()).toEqual({ status: "refused", reason: "source_blocked" });
      expect(recordWalRuntimeAck(writer.db, { operationId: "B", activePolicyRev: 2 })).toMatchObject({ runtimeAck: true });

      // Settled at rev 2: the superseded rev-1 bundle is exactly stale now.
      expect(await stageCall()).toEqual({ status: "refused", reason: "stale_bundle" });

      // Re-export at the new head, then stage the fresh tree alongside.
      const republished = await publishFixture(wal, bundles);
      expect(republished.status).toBe("published");
      if (republished.status !== "published" && republished.status !== "already_published") {
        writer.close();
        return;
      }
      const restage = () => stageWalRollbackBundle({ bundleDir: republished.bundleDir, walRoot: wal, stageRoot: stage });
      const fresh = await restage();
      expect(fresh.status).toBe("staged");
      if (fresh.status === "staged") {
        expect(path.basename(fresh.stageDir)).toBe(`staged-2-${republished.manifest.bundleSha256}`);
      }

      // A revocation landing after export makes even the current bundle stale.
      const lateToken = `sha256:${"3".repeat(64)}`;
      writer.db.prepare("INSERT INTO revoked_tokens (token_hash, revoked_at, reason) VALUES (?, ?, ?)")
        .run(lateToken, "2026-01-02T00:00:00.000Z", "late-revocation");
      expect(await restage()).toEqual({ status: "refused", reason: "stale_bundle" });
      writer.db.prepare("DELETE FROM revoked_tokens WHERE token_hash = ?").run(lateToken);
      expect(await restage()).toMatchObject({ status: "already_staged" });

      // A pending guard refuses even the otherwise-current bundle.
      writer.db.prepare(`INSERT INTO idempotency_keys (operation_id, actor, request_digest, status, created_at, updated_at)
        VALUES ('G', 'owner', 'request-G', 'not_committed', 'initial', 'initial')`).run();
      writer.db.prepare(`INSERT INTO revocation_guards (operation_id, writer_generation, state, guard, installed_at)
        VALUES ('G', 8, 'pending', '{}', 'initial')`).run();
      expect(await restage()).toEqual({ status: "refused", reason: "source_blocked" });
      writer.db.prepare("DELETE FROM revocation_guards").run();
      expect(await restage()).toMatchObject({ status: "already_staged" });

      // A missing source is refused as unverified — never a silent pass.
      expect(await stageWalRollbackBundle({ bundleDir: republished.bundleDir, walRoot: path.join(stage, "no-such-root"), stageRoot: stage }))
        .toEqual({ status: "refused", reason: "source_unverified" });

      // A tampered bundle fails before source or staging is even considered.
      const bundleManifest = path.join(republished.bundleDir, "manifest.json");
      await chmod(bundleManifest, 0o600);
      await writeFile(bundleManifest, "{\"tampered\":true}\n");
      expect(await restage()).toEqual({ status: "refused", reason: "bundle_unverified" });
      writer.close();
    });
  });

  it("never modifies pre-existing project or staged files and stays isolated from the live root", async () => {
    await withDirs(async ({ wal, bundles, stage }) => {
      const writer = await seedAuthority(wal);
      const published = await publishFixture(wal, bundles);
      expect(published.status).toBe("published");
      if (published.status !== "published" && published.status !== "already_published") {
        writer.close();
        return;
      }

      // Seed the stage root with a plausible LIVE legacy tree — no WAL files
      // anywhere, exactly the case review flagged. Staging must leave every
      // byte of it alone and only add its own private subdirectory.
      const legacyYaml = path.join(stage, "webui", "config", "access.yaml");
      const legacyAudit = path.join(stage, ".ktx-ui", "audit.sqlite");
      await mkdir(path.dirname(legacyYaml), { recursive: true, mode: 0o700 });
      await mkdir(path.dirname(legacyAudit), { recursive: true, mode: 0o700 });
      await writeFile(legacyYaml, "users: [live]\n", { mode: 0o600 });
      seedLegacyAuditDb(legacyAudit, [{ tokenHash: REVOKED_TOKEN, revokedAt: "2025-12-31T00:00:00.000Z", reason: "live-revocation" }]);
      const legacyAuditBytesBefore = await readFile(legacyAudit);
      const legacyYamlMtime = (await lstat(legacyYaml)).mtimeMs;
      const legacyAuditMtime = (await lstat(legacyAudit)).mtimeMs;

      const staged = await stageWalRollbackBundle({ bundleDir: published.bundleDir, walRoot: wal, stageRoot: stage });
      expect(staged.status).toBe("staged");
      if (staged.status !== "staged") {
        writer.close();
        return;
      }
      expect(await readFile(legacyYaml, "utf8")).toBe("users: [live]\n");
      expect((await lstat(legacyYaml)).mtimeMs).toBe(legacyYamlMtime);
      expect(await readFile(legacyAudit)).toEqual(legacyAuditBytesBefore);
      expect((await lstat(legacyAudit)).mtimeMs).toBe(legacyAuditMtime);
      const legacyDb = new Database(legacyAudit, { readonly: true, fileMustExist: true });
      try {
        expect(legacyDb.prepare("SELECT token_hash, revoked_at, reason FROM revoked_tokens").all())
          .toEqual([{ token_hash: REVOKED_TOKEN, revoked_at: "2025-12-31T00:00:00.000Z", reason: "live-revocation" }]);
      } finally {
        legacyDb.close();
      }
      expect((await readdir(stage)).sort()).toEqual([".ktx-ui", path.basename(staged.stageDir), "webui"].sort());

      // An unverifiable colliding staged directory is refused, never repaired.
      const collision = path.join(stage, `staged-1-${published.manifest.bundleSha256}`);
      await rm(collision, { recursive: true, force: true });
      await mkdir(collision, { mode: 0o700 });
      await writeFile(path.join(collision, "manifest.json"), "junk");
      expect(await stageWalRollbackBundle({ bundleDir: published.bundleDir, walRoot: wal, stageRoot: stage }))
        .toEqual({ status: "refused", reason: "existing_stage_unverified" });
      expect(await readFile(path.join(collision, "manifest.json"), "utf8")).toBe("junk");
      expect(await readdir(collision)).toEqual(["manifest.json"]);

      // Staging must never land inside (or contain) the live WAL project.
      const walTopBefore = (await readdir(wal)).sort();
      expect(await stageWalRollbackBundle({ bundleDir: published.bundleDir, walRoot: wal, stageRoot: wal }))
        .toEqual({ status: "refused", reason: "not_isolated" });
      await mkdir(path.join(wal, "nested"), { mode: 0o700 });
      expect(await stageWalRollbackBundle({ bundleDir: published.bundleDir, walRoot: wal, stageRoot: path.join(wal, "nested") }))
        .toEqual({ status: "refused", reason: "not_isolated" });
      const missingStage = path.join(wal, "absent", "staging");
      expect(await stageWalRollbackBundle({ bundleDir: published.bundleDir, walRoot: wal, stageRoot: missingStage }))
        .toEqual({ status: "refused", reason: "not_isolated" });
      const alias = path.join(stage, "wal-alias");
      await symlink(wal, alias);
      expect(await stageWalRollbackBundle({ bundleDir: published.bundleDir, walRoot: wal, stageRoot: path.join(alias, "absent") }))
        .toEqual({ status: "refused", reason: "not_isolated" });
      expect((await readdir(wal)).sort()).toEqual([...walTopBefore, "nested"].sort());
      expect(await readdir(path.join(wal, "nested"))).toEqual([]);
      writer.close();
    });
  });

  it("interrupted staging replays cleanly while partial remnants stay untouched", async () => {
    await withDirs(async ({ wal, bundles, stage }) => {
      const writer = await seedAuthority(wal);
      const published = await publishFixture(wal, bundles);
      expect(published.status).toBe("published");
      if (published.status !== "published" && published.status !== "already_published") {
        writer.close();
        return;
      }

      // A killed process can leave a private `.staging-*` remnant mid-build;
      // the next run must neither trust nor mutate it, and must still deliver
      // the complete final tree.
      const remnant = path.join(stage, `.staging-${randomUUID()}`);
      await mkdir(path.join(remnant, "webui", "config"), { recursive: true, mode: 0o700 });
      await writeFile(path.join(remnant, "webui", "config", "access.yaml"), "partial: true\n");
      const staged = await stageWalRollbackBundle({ bundleDir: published.bundleDir, walRoot: wal, stageRoot: stage });
      expect(staged.status).toBe("staged");
      if (staged.status !== "staged") {
        writer.close();
        return;
      }
      expect(await readFile(path.join(remnant, "webui", "config", "access.yaml"), "utf8")).toBe("partial: true\n");
      const bundle = await verifyWalRollbackBundle(published.bundleDir);
      expect(bundle).not.toBeNull();
      expect(await verifyWalRollbackStagedTree(staged.stageDir, bundle!)).not.toBeNull();
      expect((await readdir(stage)).sort())
        .toEqual([path.basename(staged.stageDir), path.basename(remnant)].sort());
      writer.close();
    });
  });

  it("staged carriers preserve the exact revoked-token deny set the legacy runtime reads", async () => {
    await withDirs(async ({ wal, bundles, stage }) => {
      const writer = await seedAuthority(wal, { extraRevoked: true });
      const published = await publishFixture(wal, bundles);
      expect(published.status).toBe("published");
      if (published.status !== "published" && published.status !== "already_published") {
        writer.close();
        return;
      }
      const staged = await stageWalRollbackBundle({ bundleDir: published.bundleDir, walRoot: wal, stageRoot: stage });
      expect(staged.status).toBe("staged");
      if (staged.status !== "staged") {
        writer.close();
        return;
      }

      // The legacy deny source, read straight off the staged real SQLite file
      // via the legacy DDL: both revocations deny; the active token does not.
      const auditDb = new Database(path.join(staged.stageDir, ".ktx-ui", "audit.sqlite"), { readonly: true, fileMustExist: true });
      try {
        const deny = (hash: string) =>
          auditDb.prepare("SELECT token_hash, revoked_at, reason FROM revoked_tokens WHERE token_hash = ?").get(hash) as
            { token_hash: string; revoked_at: string; reason: string } | undefined;
        expect(deny(REVOKED_TOKEN)).toEqual({ token_hash: REVOKED_TOKEN, revoked_at: CREATED, reason: "fixture-revocation" });
        expect(deny(REVOKED_TOKEN_2)).toEqual({ token_hash: REVOKED_TOKEN_2, revoked_at: CREATED, reason: "second-revocation" });
        expect(deny(ACTIVE_TOKEN)).toBeUndefined();
        expect(auditDb.prepare("SELECT token_hash, revoked_at, reason FROM revoked_tokens ORDER BY token_hash COLLATE BINARY").all())
          .toEqual([
            { token_hash: REVOKED_TOKEN_2, revoked_at: CREATED, reason: "second-revocation" },
            { token_hash: REVOKED_TOKEN, revoked_at: CREATED, reason: "fixture-revocation" }
          ]);
      } finally {
        auditDb.close();
      }

      // The staged config is exactly the legacy-readable projection: the
      // active identity remains and no revoked hash leaks into configuration.
      const configText = await readFile(path.join(staged.stageDir, "webui", "config", "access.yaml"), "utf8");
      expect(parseAccessConfigText(configText)).toEqual(canonical);
      expect(configText).toContain(ACTIVE_TOKEN);
      expect(configText).not.toContain(REVOKED_TOKEN);
      expect(configText).not.toContain(REVOKED_TOKEN_2);
      writer.close();
    });
  });

  it("CLI drives export, verify, stage and narrow refusals end to end", async () => {
    await withDirs(async ({ wal, bundles, stage }) => {
      const writer = await seedAuthority(wal);
      const lines: string[] = [];
      const errLines: string[] = [];
      const out = (line: string) => { lines.push(line); };
      const errOut = (line: string) => { errLines.push(line); };
      const lastJson = () => JSON.parse(lines.at(-1) ?? "{}") as Record<string, unknown>;
      try {
        expect(await runCli(["export", "--root", wal, "--bundle-root", bundles], out, errOut)).toBe(0);
        const exported = lastJson();
        expect(exported).toMatchObject({ status: "published", manifest: { policyRev: 1, sourceDigest: SOURCE_A } });
        expect(String(exported.bundleDir)).toContain("rollback-1-");
        // Output pins digests and counts only — never bundle file contents
        // (no Token hashes, no YAML body, no receipt payloads).
        const printed = JSON.stringify(exported);
        expect(printed).not.toContain(REVOKED_TOKEN);
        expect(printed).not.toContain(ACTIVE_TOKEN);
        expect(printed).not.toContain("deny_tools");
        expect(printed).not.toContain("migration-import-");

        expect(await runCli(["export", "--root", wal, "--bundle-root", bundles], out, errOut)).toBe(0);
        expect(lastJson()).toMatchObject({ status: "already_published" });

        const bundleDir = exported.bundleDir as string;
        expect(await runCli(["verify", "--bundle", bundleDir], out, errOut)).toBe(0);
        expect(lastJson()).toMatchObject({ status: "verified", manifest: exported.manifest });

        expect(await runCli(["stage", "--bundle", bundleDir, "--wal-root", wal, "--stage-root", stage], out, errOut)).toBe(0);
        const firstStage = lastJson();
        expect(firstStage).toMatchObject({
          status: "staged",
          manifest: { format: "wal-rollback-staged-v1", policyRev: 1 },
          handover: { activation: "caller_verified_stopped_runtime", preSwitchProof: "rerun_stage_abort_on_refusal" }
        });
        const printedStage = JSON.stringify(firstStage);
        expect(printedStage).not.toContain(REVOKED_TOKEN);
        expect(printedStage).not.toContain(ACTIVE_TOKEN);
        expect(printedStage).not.toContain("deny_tools");
        expect(printedStage).not.toContain("migration-import-");

        expect(await runCli(["stage", "--bundle", bundleDir, "--wal-root", wal, "--stage-root", stage], out, errOut)).toBe(0);
        expect(lastJson()).toMatchObject({ status: "already_staged", stageDir: firstStage.stageDir });

        // Staging is never placed inside the live project root.
        expect(await runCli(["stage", "--bundle", bundleDir, "--wal-root", wal, "--stage-root", wal], out, errOut)).toBe(1);
        expect(lastJson()).toEqual({ status: "refused", reason: "not_isolated" });

        // A live unsettled operation refuses staging at revalidation time.
        writer.db.prepare(`INSERT INTO idempotency_keys (operation_id, actor, request_digest, status, created_at, updated_at)
          VALUES ('C', 'owner', 'request-C', 'claimed', 'initial', 'initial')`).run();
        expect(await runCli(["stage", "--bundle", bundleDir, "--wal-root", wal, "--stage-root", stage], out, errOut)).toBe(1);
        expect(lastJson()).toEqual({ status: "refused", reason: "source_blocked" });

        expect(await runCli(["stage", "--bundle", bundleDir, "--wal-root", wal], out, errOut)).toBe(2);
        expect(JSON.parse(errLines.at(-1) ?? "{}")).toMatchObject({ status: "usage_error" });
        expect(await runCli(["bogus-command"], out, errOut)).toBe(2);
        expect(JSON.parse(errLines.at(-1) ?? "{}")).toMatchObject({ status: "usage_error" });
      } finally {
        writer.close();
      }
    });
  });
});
