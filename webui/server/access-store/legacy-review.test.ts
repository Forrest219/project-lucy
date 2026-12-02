import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createLegacyAccessStore } from "./legacy.js";

const accessPath = "webui/config/access.yaml";
const guard = {
  schemaVersion: "awl-guard-v1",
  operationId: "req0171-test",
  writerGeneration: 1,
  versionRef: "rev1",
  policyRef: "policy1",
  effect: "revoke",
  affected: [],
  revokedSubjects: ["synthetic-agent"]
};

let projectRoot: string;
let dbPath: string;

beforeEach(async () => {
  projectRoot = await mkdtemp(path.join(tmpdir(), "req0171-store-"));
  await mkdir(path.join(projectRoot, "webui/config"), { recursive: true });
  await writeFile(path.join(projectRoot, accessPath), "users: []\n");
  dbPath = path.join(projectRoot, "fixture.sqlite");
});

afterEach(async () => rm(projectRoot, { recursive: true, force: true }));

function seed(summary: unknown, status = "committed") {
  const db = new Database(dbPath);
  try {
    db.exec(`
       CREATE TABLE config_change_log (id INTEGER PRIMARY KEY, file_path TEXT, write_status TEXT, new_summary TEXT);
       CREATE TABLE revoked_tokens (token_hash TEXT PRIMARY KEY, revoked_at TEXT, reason TEXT);
    `);
    db.prepare("INSERT INTO config_change_log VALUES (1, ?, ?, ?)").run(
      accessPath, status, summary === null ? null : JSON.stringify(summary)
    );
    db.prepare("INSERT INTO revoked_tokens VALUES (?, ?, ?)").run("a".repeat(64), "2026-12-02T12:00:00.000Z", null);
  } finally {
    db.close();
  }
}

const reader = () => createLegacyAccessStore({ projectRoot, env: { LUCY_AUDIT_DB: dbPath } }).dataPlane;

describe("legacy authority cold proof review", () => {
  it("rejects a declared guard with a corrupt subject tuple", async () => {
    seed({ awlNarrowingGuard: { ...guard, affected: [{ tool: "lucy_query" }] } });
    await expect(reader().loadColdProof()).resolves.toMatchObject({ status: "unavailable", stage: "audit_db" });
  });

  it("refuses an audit row whose guard presence cannot be determined", async () => {
    seed(null);
    const db = new Database(dbPath);
    try {
      db.prepare("UPDATE config_change_log SET new_summary = ?").run("{invalid");
    } finally {
      db.close();
    }
    await expect(reader().loadColdProof()).resolves.toMatchObject({
      status: "unavailable", stage: "audit_db", reason: "access_audit_unprovable"
    });
  });

  it("recovers a valid pending guard and refuses to clear an unconfirmed intent", async () => {
    seed({ awlNarrowingGuard: guard }, "pending");
    await expect(reader().loadColdProof()).resolves.toMatchObject({
      status: "ok",
      snapshot: {
        guards: [guard],
        recovery: { required: true },
        revokedTokens: [{ tokenHash: "a".repeat(64) }]
      }
    });
  });

  it("allows an ordinary legacy row without revocation metadata, with no authority write", async () => {
    seed({ beforeCount: 2, afterCount: 3 });
    const before = await readFile(dbPath);
    await expect(reader().loadColdProof()).resolves.toMatchObject({
      status: "ok", snapshot: { guards: [], recovery: { required: false } }
    });
    expect(await readFile(dbPath)).toEqual(before);
  });

  it("rejects a syntactically valid YAML file with an invalid users shape", async () => {
    await writeFile(path.join(projectRoot, accessPath), "users: unrelated-data\n");
    seed(null);
    await expect(reader().loadColdProof()).resolves.toMatchObject({ status: "unavailable", stage: "access_yaml" });
  });
});
