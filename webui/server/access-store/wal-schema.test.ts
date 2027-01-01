import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  ACCESS_STORE_SCHEMA_VERSION,
  AUTHORITY_TABLES,
  WalSchemaError,
  openControlWriterConnection,
  openDataPlaneReaderConnection
} from "./wal-schema.js";

let dir: string;
let dbPath: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "req0171-wal-"));
  dbPath = path.join(dir, "authority.sqlite");
});

afterEach(async () => rm(dir, { recursive: true, force: true }));

function userTables(file: string): string[] {
  const raw = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const rows = raw
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all() as Array<{ name: string }>;
    return raw.readonly ? rows.map((row) => row.name).sort() : [];
  } finally {
    raw.close();
  }
}

function expectWalError(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(WalSchemaError);
    expect((error as WalSchemaError).code).toBe(code);
    return;
  }
  expect.unreachable(`expected WalSchemaError(${code})`);
}

describe("control writer open", () => {
  it("initializes schema, version, singletons and WAL durability once", () => {
    const writer = openControlWriterConnection(dbPath);
    try {
      expect(writer.role).toBe("control-writer");
      expect(writer.db.pragma("journal_mode", { simple: true })).toBe("wal");
      expect(writer.db.pragma("synchronous", { simple: true })).toBe(2);
      expect(writer.db.pragma("foreign_keys", { simple: true })).toBe(1);
      expect(writer.db.pragma("user_version", { simple: true })).toBe(ACCESS_STORE_SCHEMA_VERSION);

      for (const table of AUTHORITY_TABLES) {
        expect(userTables(dbPath)).toContain(table);
      }

      const metadata = writer.db.prepare("SELECT * FROM authority_metadata WHERE singleton = 1").get() as Record<string, unknown>;
      expect(metadata).toMatchObject({ policy_rev: 0, access_commit_rev: 0, catalog_rev: 0, row_policy_template_rev: 0 });
      const migration = writer.db.prepare("SELECT * FROM migration_state WHERE singleton = 1").get() as Record<string, unknown>;
      expect(migration.status).toBe("");
    } finally {
      writer.close();
      writer.close(); // idempotent
    }
  });

  it("reopens idempotently and preserves committed singleton generations", () => {
    const first = openControlWriterConnection(dbPath);
    first.db.prepare("UPDATE authority_metadata SET policy_rev = 7, access_commit_rev = 9 WHERE singleton = 1").run();
    first.close();

    const reopened = openControlWriterConnection(dbPath);
    try {
      const rows = reopened.db.prepare("SELECT policy_rev, access_commit_rev FROM authority_metadata").all();
      expect(rows).toEqual([{ policy_rev: 7, access_commit_rev: 9 }]);
    } finally {
      reopened.close();
    }
  });

  it("fails safely on an incompatible user_version", () => {
    const raw = new Database(dbPath);
    raw.exec("CREATE TABLE anything (id INTEGER)");
    raw.pragma(`user_version = ${ACCESS_STORE_SCHEMA_VERSION + 1}`);
    raw.close();

    expectWalError(() => openControlWriterConnection(dbPath), "incompatible_user_version");
  });

  it("fails safely on an unrelated nonempty database without mutating it", () => {
    const raw = new Database(dbPath);
    raw.exec("CREATE TABLE widgets (id INTEGER PRIMARY KEY, name TEXT)");
    raw.prepare("INSERT INTO widgets (name) VALUES ('keep-me')").run();
    raw.close();

    expectWalError(() => openControlWriterConnection(dbPath), "unrelated_nonempty_database");

    const probe = new Database(dbPath, { readonly: true });
    try {
      expect(probe.pragma("journal_mode", { simple: true })).toBe("delete");
      expect(probe.pragma("user_version", { simple: true })).toBe(0);
      expect(probe.prepare("SELECT name FROM widgets").all()).toEqual([{ name: "keep-me" }]);
    } finally {
      probe.close();
    }
  });
});

describe("data-plane reader open", () => {
  it("fails when the file does not exist and creates nothing", () => {
    const missing = path.join(dir, "nope.sqlite");
    expectWalError(() => openDataPlaneReaderConnection(missing), "db_open_failed");
    expect(() => new Database(missing, { readonly: true, fileMustExist: true })).toThrow();
  });

  it("fails on an uninitialized database", () => {
    const raw = new Database(dbPath); // zero-byte file, user_version 0
    raw.close();
    expectWalError(() => openDataPlaneReaderConnection(dbPath), "schema_not_initialized");
  });

  it("fails on an incompatible user_version", () => {
    const raw = new Database(dbPath);
    raw.exec("CREATE TABLE anything (id INTEGER)");
    raw.pragma(`user_version = ${ACCESS_STORE_SCHEMA_VERSION + 1}`);
    raw.close();
    expectWalError(() => openDataPlaneReaderConnection(dbPath), "incompatible_user_version");
  });

  it("opens a cleanly closed WAL authority read-only and rejects writes", () => {
    const writer = openControlWriterConnection(dbPath);
    writer.db.exec(
      `INSERT INTO roles (role_id, enabled, object_version, spec, updated_commit_rev, created_at, updated_at)
       VALUES ('role-a', 1, 1, '{"opsGrants":[]}', 1, '2026-12-02T00:00:00.000Z', '2026-12-02T00:00:00.000Z')`
    );
    writer.close();

    const reader = openDataPlaneReaderConnection(dbPath);
    try {
      expect(reader.role).toBe("data-plane-reader");
      expect(reader.db.pragma("query_only", { simple: true })).toBe(1);
      expect(reader.db.pragma("journal_mode", { simple: true })).toBe("wal");
      expect(reader.db.prepare("SELECT role_id FROM roles").all()).toEqual([{ role_id: "role-a" }]);
      expect(() => reader.db.prepare("INSERT INTO revoked_tokens (token_hash, revoked_at) VALUES ('h', 't')").run())
        .toThrowError(/readonly/i);
    } finally {
      reader.close();
    }
  });
});

describe("WAL snapshot isolation", () => {
  it("reader never sees uncommitted work and serves the last committed state during the write transaction", () => {
    const writer = openControlWriterConnection(dbPath);
    const insertRole = writer.db.prepare(
      `INSERT INTO roles (role_id, enabled, object_version, spec, updated_commit_rev, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    insertRole.run("role-a", 1, 1, "{}", 1, "t0", "t0");

    const reader = openDataPlaneReaderConnection(dbPath);
    const readRole = reader.db.prepare("SELECT enabled, object_version AS objectVersion FROM roles WHERE role_id = 'role-a'");
    const countRoles = reader.db.prepare("SELECT COUNT(*) AS count FROM roles");
    try {
      expect(readRole.get()).toEqual({ enabled: 1, objectVersion: 1 });

      writer.db.exec("BEGIN IMMEDIATE");
      writer.db.prepare("UPDATE roles SET enabled = 0, object_version = 2 WHERE role_id = 'role-a'").run();
      insertRole.run("role-b", 1, 1, "{}", 1, "t1", "t1");

      // Uncommitted writer work is invisible; the previous commit keeps flowing, no busy error.
      expect(readRole.get()).toEqual({ enabled: 1, objectVersion: 1 });
      expect(countRoles.get()).toEqual({ count: 1 });

      writer.db.exec("COMMIT");
      expect(readRole.get()).toEqual({ enabled: 0, objectVersion: 2 });
      expect(countRoles.get()).toEqual({ count: 2 });
    } finally {
      if (writer.db.inTransaction) {
        writer.db.exec("ROLLBACK");
      }
      reader.close();
      writer.close();
    }
  });
});

describe("schema constraints", () => {
  it("enforces NOT NULL, unique identity, CHECK and valid-JSON constraints", () => {
    const writer = openControlWriterConnection(dbPath);
    try {
      const claim = writer.db.prepare(
        `INSERT INTO idempotency_keys (operation_id, actor, request_digest, status, created_at, updated_at)
         VALUES (?, ?, ?, 'claimed', ?, ?)`
      );
      claim.run("op-1", "admin", "digest-1", "t0", "t0");
      expect(() => claim.run("op-1", "admin", "digest-different", "t1", "t1")).toThrowError(/UNIQUE/);
      expect(() =>
        writer.db.prepare(
          `INSERT INTO idempotency_keys (operation_id, actor, request_digest, status, created_at, updated_at)
           VALUES ('op-2', 'admin', 'digest-2', 'bogus', 't1', 't1')`
        ).run()
      ).toThrowError(/CHECK/);
      expect(() =>
        writer.db.prepare(
          `INSERT INTO roles (role_id, enabled, object_version, spec, updated_commit_rev, created_at, updated_at)
           VALUES ('bad-json', 1, 1, 'not-json', 1, 't0', 't0')`
        ).run()
      ).toThrowError(/CHECK/);
      expect(() => writer.db.prepare("UPDATE migration_state SET status = 'bogus' WHERE singleton = 1").run())
        .toThrowError(/CHECK/);
      expect(() => writer.db.prepare("INSERT INTO revoked_tokens (token_hash) VALUES ('only-hash')").run())
        .toThrowError(/NOT NULL/);
    } finally {
      writer.close();
    }
  });
});

describe("authority boundary review", () => {
  it("will not claim an unrelated view-only database", () => {
    const raw = new Database(dbPath);
    raw.exec("CREATE VIEW unrelated AS SELECT 1 AS id");
    raw.close();
    expectWalError(() => openControlWriterConnection(dbPath), "unrelated_nonempty_database");
  });

  it("will not admit a reader when the authority is no longer in WAL", () => {
    openControlWriterConnection(dbPath).close();
    const raw = new Database(dbPath);
    raw.pragma("journal_mode = DELETE");
    raw.close();
    expectWalError(() => openDataPlaneReaderConnection(dbPath), "wal_mode_unavailable");
  });

  it("refuses a NULL identity even when it is part of a SQLite primary key", () => {
    const writer = openControlWriterConnection(dbPath);
    try {
      expect(() => writer.db.prepare(
        "INSERT INTO roles (role_id, enabled, object_version, spec, updated_commit_rev, created_at, updated_at) VALUES (NULL, 1, 1, '{}', 1, 'now', 'now')"
      ).run()).toThrow();
    } finally {
      writer.close();
    }
  });
});
