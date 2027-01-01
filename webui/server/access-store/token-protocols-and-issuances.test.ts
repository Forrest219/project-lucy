import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  evaluateDataApiDeploymentStatus,
  normalizeTokenProtocols,
  parseStoredTokenProtocols
} from "./token-protocols.js";
import {
  ACCESS_STORE_SCHEMA_VERSION,
  openControlWriterConnection,
  openDataPlaneReaderConnection
} from "./wal-schema.js";
import { readWalAccessDocument } from "./wal-document.js";
import {
  claimReservedIssuanceForCommit,
  computeIssuanceRequestDigestV2,
  getTokenIssuanceForActor,
  listTokenIssuancesForActor,
  markIssuanceCommitted,
  markIssuanceRevokedByTokenHash,
  releaseUncommittedIssuanceClaim,
  reserveTokenIssuance,
  verifyIssuanceForConditionalRevoke
} from "./wal-token-issuances.js";
import { createConfirmedTokenHashResolver } from "../proxy/identity.js";
import type { AccessConfig } from "../proxy/identity.js";

describe("REQ-0198 token-protocols & WAL v1->v2 & token_issuances", () => {
  let dir: string;
  let dbPath: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "lucy-req0198-wal-"));
    dbPath = path.join(dir, "access.sqlite");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("canonicalizes protocols in fixed order and rejects empty/duplicates/unknown", () => {
    expect(normalizeTokenProtocols(undefined, { allowUndefined: true })).toEqual(["mcp"]);
    expect(normalizeTokenProtocols(["data_api", "mcp"])).toEqual(["mcp", "data_api"]);
    expect(normalizeTokenProtocols(["data_api"])).toEqual(["data_api"]);
    expect(() => normalizeTokenProtocols([])).toThrow();
    expect(() => normalizeTokenProtocols(["mcp", "mcp"])).toThrow();
    expect(() => normalizeTokenProtocols(["sql"])).toThrow();
  });

  it("evaluates deployment gate strictly for explicit split + full WAL and operator disable", () => {
    expect(evaluateDataApiDeploymentStatus({}).enabled).toBe(false);
    expect(
      evaluateDataApiDeploymentStatus({
        LUCY_SPLIT_READONLY_TEST: "1",
        LUCY_SPLIT_RUNTIME: "1",
        LUCY_SPLIT_WAL_READONLY_TEST: "1"
      }).enabled
    ).toBe(false);
    expect(
      evaluateDataApiDeploymentStatus({
        LUCY_SPLIT_READONLY_TEST: "1",
        LUCY_SPLIT_RUNTIME: "1",
        LUCY_SPLIT_WAL_READONLY_TEST: "1",
        LUCY_SPLIT_WAL_WRITE_TEST: "1"
      }).enabled
    ).toBe(true);
    const disabled = evaluateDataApiDeploymentStatus({
      LUCY_SPLIT_READONLY_TEST: "1",
      LUCY_SPLIT_RUNTIME: "1",
      LUCY_SPLIT_WAL_READONLY_TEST: "1",
      LUCY_SPLIT_WAL_WRITE_TEST: "1",
      LUCY_DATA_API_ENABLED: "0"
    });
    expect(disabled.enabled).toBe(false);
    if (!disabled.enabled) expect(disabled.reason).toBe("disabled_by_operator");
  });

  it("migrates legacy v1 WAL schema to v2 in-place, defaulting legacy tokens to ['mcp']", () => {
    const raw = new Database(dbPath);
    raw.pragma("journal_mode = WAL");
    raw.pragma("application_id = 1280655683"); // 0x4c554143
    raw.exec(`
      CREATE TABLE authority_metadata (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        policy_rev INTEGER NOT NULL, access_commit_rev INTEGER NOT NULL,
        catalog_rev INTEGER NOT NULL, row_policy_template_rev INTEGER NOT NULL,
        guard_watermark INTEGER NOT NULL DEFAULT 0,
        access_document_metadata TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL
      );
      CREATE TABLE migration_state (singleton INTEGER PRIMARY KEY, status TEXT NOT NULL, source_digest TEXT, started_at TEXT, completed_at TEXT);
      CREATE TABLE roles (role_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL, object_version INTEGER NOT NULL, spec TEXT NOT NULL, updated_commit_rev INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE agents (agent_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL, object_version INTEGER NOT NULL, bindings TEXT NOT NULL, updated_commit_rev INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE tokens (token_hash TEXT PRIMARY KEY, agent_id TEXT NOT NULL, issued_at TEXT NOT NULL, expires_at TEXT, issued_rev INTEGER NOT NULL, metadata TEXT NOT NULL DEFAULT '{}');
      CREATE TABLE revoked_tokens (token_hash TEXT PRIMARY KEY, revoked_at TEXT NOT NULL, reason TEXT);
      CREATE TABLE row_policy_templates (template_id TEXT PRIMARY KEY, name TEXT NOT NULL, object_version INTEGER NOT NULL, spec TEXT NOT NULL, updated_template_rev INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE idempotency_keys (operation_id TEXT PRIMARY KEY, actor TEXT NOT NULL, request_digest TEXT NOT NULL, status TEXT NOT NULL, policy_rev INTEGER, persisted INTEGER NOT NULL, runtime_ack INTEGER NOT NULL, receipt TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE policy_revisions (policy_rev INTEGER PRIMARY KEY, base_rev INTEGER NOT NULL, access_commit_rev INTEGER NOT NULL, catalog_rev INTEGER NOT NULL, row_policy_template_rev INTEGER NOT NULL, operation_id TEXT NOT NULL UNIQUE, access_config_digest TEXT NOT NULL, source_map_version TEXT NOT NULL, enabled_tables_digest TEXT NOT NULL, guard_watermark INTEGER NOT NULL, changed_role_ids TEXT NOT NULL, changed_agent_ids TEXT NOT NULL, participating_revs TEXT NOT NULL, committed_at TEXT NOT NULL);
      CREATE TABLE revocation_guards (operation_id TEXT NOT NULL, writer_generation INTEGER NOT NULL, state TEXT NOT NULL, guard TEXT NOT NULL, installed_at TEXT NOT NULL, resolved_at TEXT, policy_rev INTEGER, PRIMARY KEY (operation_id, writer_generation));
      CREATE TABLE config_change_log (id INTEGER PRIMARY KEY AUTOINCREMENT, operation_id TEXT NOT NULL, actor TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, summary TEXT NOT NULL, recorded_at TEXT NOT NULL);
    `);
    const now = "2027-01-01T00:00:00.000Z";
    raw.prepare("INSERT INTO authority_metadata VALUES (1, 1, 1, 0, 0, 0, '{}', ?)").run(now);
    raw.prepare("INSERT INTO migration_state VALUES (1, 'completed', 'abc', ?, ?)").run(now, now);
    raw.prepare("INSERT INTO agents VALUES ('etl-bot', 1, 1, '{}', 1, ?, ?)").run(now, now);
    const legacyHash = `sha256:${"a".repeat(64)}`;
    raw.prepare("INSERT INTO tokens VALUES (?, 'etl-bot', ?, NULL, 1, '{\"label\":\"legacy\"}')").run(legacyHash, now);
    raw.pragma("user_version = 1");
    raw.close();

    const writer = openControlWriterConnection(dbPath);
    try {
      expect(writer.db.pragma("user_version", { simple: true })).toBe(ACCESS_STORE_SCHEMA_VERSION);
      const storedProto = writer.db.prepare("SELECT protocols FROM tokens WHERE token_hash = ?").pluck().get(legacyHash);
      expect(storedProto).toBe('["mcp"]');
      const doc = readWalAccessDocument(writer.db) as unknown as AccessConfig;
      const resolver = createConfirmedTokenHashResolver(doc, []);
      const resolved = resolver(legacyHash);
      expect(resolved.ok).toBe(true);
      if (resolved.ok) expect(resolved.identity.protocols).toEqual(["mcp"]);
    } finally {
      writer.close();
    }

    const reader = openDataPlaneReaderConnection(dbPath);
    reader.close();
  });

  it("isolates corrupted stored protocols fail-closed during identity resolution", () => {
    expect(parseStoredTokenProtocols("not-json").ok).toBe(false);
    expect(parseStoredTokenProtocols("[]").ok).toBe(false);
    const writer = openControlWriterConnection(dbPath);
    try {
      const now = "2027-01-01T00:00:00.000Z";
      writer.db.prepare("INSERT INTO agents VALUES ('bot1', 1, 1, '{}', 1, ?, ?)").run(now, now);
      const badHash = `sha256:${"b".repeat(64)}`;
      writer.db
        .prepare("INSERT INTO tokens (token_hash, agent_id, issued_at, expires_at, issued_rev, protocols, metadata) VALUES (?, 'bot1', ?, NULL, 1, '[\"invalid\"]', '{\"label\":\"bad\"}')")
        .run(badHash, now);
      const doc = readWalAccessDocument(writer.db) as unknown as AccessConfig;
      const resolver = createConfirmedTokenHashResolver(doc, []);
      const res = resolver(badHash);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.reason).toBe("token_protocols_corrupted");
    } finally {
      writer.close();
    }
  });

  it("supports B1 reservation, digest v2 invariance, atomic claim, replay, expiry, and conditional revoke", () => {
    const writer = openControlWriterConnection(dbPath);
    try {
      const t0 = Date.parse("2027-01-01T00:00:00.000Z");
      const d1 = computeIssuanceRequestDigestV2({
        agentId: "etl-bot",
        label: "daily-job",
        deviceName: "  py-worker  ",
        expiryInput: { kind: "relative_days", value: 30 },
        protocols: ["data_api", "mcp"],
        includeClientConfigs: false
      });
      const d2 = computeIssuanceRequestDigestV2({
        agentId: "etl-bot",
        label: "daily-job",
        deviceName: "py-worker",
        expiryInput: { kind: "relative_days", value: 30 },
        protocols: ["mcp", "data_api"],
        includeClientConfigs: false
      });
      expect(d1.requestDigest).toBe(d2.requestDigest);

      const reserved = reserveTokenIssuance(writer.db, {
        actor: "owner-1",
        agentId: "etl-bot",
        expectedAgentVersion: 1,
        digestInput: {
          agentId: "etl-bot",
          label: "daily-job",
          deviceName: "py-worker",
          expiryInput: { kind: "relative_days", value: 30 },
          protocols: ["data_api", "mcp"],
          includeClientConfigs: false
        },
        credentialExpiresAt: "2027-01-31T00:00:00.000Z",
        nowMs: t0
      });
      expect(reserved.status).toBe("reserved");
      expect(reserved.protocols).toEqual(["mcp", "data_api"]);

      // Wrong actor -> null (404)
      expect(getTokenIssuanceForActor(writer.db, { operationId: reserved.operationId, actor: "other", agentId: "etl-bot" }, t0)).toBeNull();

      // List pagination
      const listed = listTokenIssuancesForActor(writer.db, { actor: "owner-1", agentId: "etl-bot" }, t0);
      expect(listed.items).toHaveLength(1);
      expect(listed.items[0]?.operationId).toBe(reserved.operationId);

      // Digest conflict -> conflict
      const hash1 = `sha256:${"c".repeat(64)}`;
      const conflict = claimReservedIssuanceForCommit(writer.db, {
        operationId: reserved.operationId,
        actor: "owner-1",
        agentId: "etl-bot",
        requestDigest: "different-digest",
        tokenHash: hash1,
        nowMs: t0 + 1000
      });
      expect(conflict.kind).toBe("conflict");

      // First commit claim succeeds; second concurrent claim sees already_committed
      const claimed = claimReservedIssuanceForCommit(writer.db, {
        operationId: reserved.operationId,
        actor: "owner-1",
        agentId: "etl-bot",
        requestDigest: d1.requestDigest,
        tokenHash: hash1,
        nowMs: t0 + 2000
      });
      expect(claimed.kind).toBe("claimed_for_commit");

      const second = claimReservedIssuanceForCommit(writer.db, {
        operationId: reserved.operationId,
        actor: "owner-1",
        agentId: "etl-bot",
        requestDigest: d1.requestDigest,
        tokenHash: `sha256:${"d".repeat(64)}`,
        nowMs: t0 + 3000
      });
      expect(second.kind).toBe("already_committed");

      // Release uncommitted claim returns to reserved, then re-claim and commit
      releaseUncommittedIssuanceClaim(writer.db, reserved.operationId, hash1, t0 + 4000);
      const reClaimed = claimReservedIssuanceForCommit(writer.db, {
        operationId: reserved.operationId,
        actor: "owner-1",
        agentId: "etl-bot",
        requestDigest: d1.requestDigest,
        tokenHash: hash1,
        nowMs: t0 + 5000
      });
      expect(reClaimed.kind).toBe("claimed_for_commit");
      markIssuanceCommitted(writer.db, { operationId: reserved.operationId, policyRev: 5, runtimeAck: true, nowMs: t0 + 6000 });

      const activeView = getTokenIssuanceForActor(writer.db, { operationId: reserved.operationId, actor: "owner-1", agentId: "etl-bot" }, t0 + 7000);
      expect(activeView?.view.status).toBe("active");
      expect(activeView?.view.policyRev).toBe(5);

      // Conditional revoke rejects wrong token hash, accepts matching token hash
      expect(verifyIssuanceForConditionalRevoke(writer.db, { issuanceOperationId: reserved.operationId, agentId: "etl-bot", targetTokenHash: `sha256:${"e".repeat(64)}` })).toEqual({ ok: false, reason: "target_mismatch" });
      expect(verifyIssuanceForConditionalRevoke(writer.db, { issuanceOperationId: reserved.operationId, agentId: "etl-bot", targetTokenHash: hash1 })).toEqual({ ok: true });
      markIssuanceRevokedByTokenHash(writer.db, hash1, t0 + 8000);
      const revokedView = getTokenIssuanceForActor(writer.db, { operationId: reserved.operationId, actor: "owner-1", agentId: "etl-bot" }, t0 + 9000);
      expect(revokedView?.view.status).toBe("revoked");
    } finally {
      writer.close();
    }
  });
});
