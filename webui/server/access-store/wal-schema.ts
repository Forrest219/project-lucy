/**
 * REQ-0171 T09 / Spec §4 — WAL SQLite authority kernel (schema + open/close).
 *
 * Scope guard for THIS slice: physical schema, schema versioning and the two
 * connection contracts only. No `AccessStore` wiring (see `types.ts`), no
 * routes, no stage/Docker work, no YAML projection and NO migration of
 * existing data — the migration carrier is only a marker row with an EMPTY
 * status until the import slice lands.
 *
 * Contracts:
 *
 * `openControlWriterConnection` — the control-plane sole writer.
 *   - Owns the file: creates it when absent; enforces `journal_mode = WAL`
 *     (verified), `synchronous = FULL`, `foreign_keys = ON` and a bounded
 *     busy timeout.
 *   - Initializes tables, the two singleton metadata rows and `user_version`
 *     once inside ONE immediate transaction. Durability pragmas are applied
 *     only AFTER compatibility is established, so an unrelated nonempty
 *     database is never mutated (not even its journal mode).
 *   - Fails safely with `WalSchemaError` on an incompatible `user_version`
 *     or an existing unrelated nonempty database.
 *
 * `openDataPlaneReaderConnection` — the data-plane read-only open.
 *   - Never creates files (`fileMustExist`) and never writes schema, journal
 *     or version settings; the only pragmas are the connection-local
 *     `busy_timeout` / `query_only`.
 *   - Requires the existing schema at exactly `ACCESS_STORE_SCHEMA_VERSION`.
 *   - WAL isolation: never reads uncommitted writer work, and keeps serving
 *     the previous committed state while a write transaction is open.
 */

import Database from "better-sqlite3";

/** Physical schema generation stored in `PRAGMA user_version`. */
export const ACCESS_STORE_SCHEMA_VERSION = 2;
const ACCESS_STORE_PREVIOUS_SCHEMA_VERSION = 1;
const ACCESS_APPLICATION_ID = 0x4c554143; // LUAC

/** The authoritative REQ-0171 + REQ-0198 tables (Spec §4 / §2.5). */
export const AUTHORITY_TABLES = [
  "roles",
  "agents",
  "tokens",
  "revoked_tokens",
  "row_policy_templates",
  "policy_revisions",
  "revocation_guards",
  "idempotency_keys",
  "config_change_log",
  "token_issuances"
] as const;

/** Kernel bookkeeping singletons on top of the nine authority tables. */
const KERNEL_TABLES = ["authority_metadata", "migration_state"] as const;

const EXPECTED_TABLES: readonly string[] = [...AUTHORITY_TABLES, ...KERNEL_TABLES];

export type WalSchemaErrorCode =
  | "db_open_failed"
  | "wal_mode_unavailable"
  | "incompatible_user_version"
  | "unrelated_nonempty_database"
  | "schema_not_initialized";

export class WalSchemaError extends Error {
  readonly code: WalSchemaErrorCode;

  constructor(code: WalSchemaErrorCode, message: string) {
    super(message);
    this.name = "WalSchemaError";
    this.code = code;
  }
}

export interface OpenWalConnectionOptions {
  /**
   * Bounded busy timeout in ms; clamped to [100, 10_000]. Writer default
   * 5000 ms, reader default 1000 ms.
   */
  busyTimeoutMs?: number;
}

export interface WalConnection {
  readonly role: "control-writer" | "data-plane-reader";
  readonly dbPath: string;
  readonly db: Database.Database;
  /** Idempotent. */
  close(): void;
}

const DEFAULT_WRITER_BUSY_TIMEOUT_MS = 5_000;
const DEFAULT_READER_BUSY_TIMEOUT_MS = 1_000;
const BUSY_TIMEOUT_MIN_MS = 100;
const BUSY_TIMEOUT_MAX_MS = 10_000;

const AUTHORITY_DDL = `
CREATE TABLE authority_metadata (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  policy_rev INTEGER NOT NULL CHECK (policy_rev >= 0),
  access_commit_rev INTEGER NOT NULL CHECK (access_commit_rev >= 0),
  catalog_rev INTEGER NOT NULL CHECK (catalog_rev >= 0),
  row_policy_template_rev INTEGER NOT NULL CHECK (row_policy_template_rev >= 0),
  guard_watermark INTEGER NOT NULL DEFAULT 0 CHECK (guard_watermark >= 0),
  access_document_metadata TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(access_document_metadata)),
  updated_at TEXT NOT NULL
);

CREATE TABLE migration_state (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  status TEXT NOT NULL DEFAULT '' CHECK (status IN ('', 'in_progress', 'completed', 'aborted')),
  source_digest TEXT,
  started_at TEXT,
  completed_at TEXT
);

CREATE TABLE roles (
  role_id TEXT PRIMARY KEY NOT NULL,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  object_version INTEGER NOT NULL CHECK (object_version >= 1),
  spec TEXT NOT NULL CHECK (json_valid(spec)),
  updated_commit_rev INTEGER NOT NULL CHECK (updated_commit_rev >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE agents (
  agent_id TEXT PRIMARY KEY NOT NULL,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  object_version INTEGER NOT NULL CHECK (object_version >= 1),
  bindings TEXT NOT NULL CHECK (json_valid(bindings)),
  updated_commit_rev INTEGER NOT NULL CHECK (updated_commit_rev >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE tokens (
  token_hash TEXT PRIMARY KEY NOT NULL,
  agent_id TEXT NOT NULL REFERENCES agents (agent_id),
  issued_at TEXT NOT NULL,
  expires_at TEXT,
  issued_rev INTEGER NOT NULL CHECK (issued_rev >= 1),
  protocols TEXT NOT NULL DEFAULT '["mcp"]' CHECK (json_valid(protocols)),
  metadata TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(metadata))
);

CREATE TABLE revoked_tokens (
  token_hash TEXT PRIMARY KEY NOT NULL,
  revoked_at TEXT NOT NULL,
  reason TEXT
);

CREATE TABLE row_policy_templates (
  template_id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  object_version INTEGER NOT NULL CHECK (object_version >= 1),
  spec TEXT NOT NULL CHECK (json_valid(spec)),
  updated_template_rev INTEGER NOT NULL CHECK (updated_template_rev >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE idempotency_keys (
  operation_id TEXT PRIMARY KEY NOT NULL,
  actor TEXT NOT NULL,
  request_digest TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('claimed', 'committed', 'not_committed', 'recovery_required')),
  policy_rev INTEGER CHECK (policy_rev IS NULL OR policy_rev >= 1),
  persisted INTEGER NOT NULL DEFAULT 0 CHECK (persisted IN (0, 1)),
  runtime_ack INTEGER NOT NULL DEFAULT 0 CHECK (runtime_ack IN (0, 1)),
  receipt TEXT CHECK (receipt IS NULL OR json_valid(receipt)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (runtime_ack = 0 OR persisted = 1),
  CHECK ((status = 'committed') = (persisted = 1)),
  CHECK (persisted = 0 OR policy_rev IS NOT NULL)
);

CREATE TABLE policy_revisions (
  policy_rev INTEGER PRIMARY KEY CHECK (policy_rev >= 1),
  base_rev INTEGER NOT NULL CHECK (base_rev = policy_rev - 1),
  access_commit_rev INTEGER NOT NULL CHECK (access_commit_rev >= 1),
  catalog_rev INTEGER NOT NULL CHECK (catalog_rev >= 0),
  row_policy_template_rev INTEGER NOT NULL CHECK (row_policy_template_rev >= 0),
  operation_id TEXT NOT NULL UNIQUE REFERENCES idempotency_keys (operation_id),
  access_config_digest TEXT NOT NULL CHECK (length(access_config_digest) > 0),
  source_map_version TEXT NOT NULL CHECK (length(source_map_version) > 0),
  enabled_tables_digest TEXT NOT NULL CHECK (length(enabled_tables_digest) > 0),
  guard_watermark INTEGER NOT NULL CHECK (guard_watermark >= 0),
  changed_role_ids TEXT NOT NULL CHECK (json_valid(changed_role_ids)),
  changed_agent_ids TEXT NOT NULL CHECK (json_valid(changed_agent_ids)),
  participating_revs TEXT NOT NULL CHECK (json_valid(participating_revs)),
  committed_at TEXT NOT NULL
);

CREATE TABLE revocation_guards (
  operation_id TEXT NOT NULL REFERENCES idempotency_keys (operation_id),
  writer_generation INTEGER NOT NULL CHECK (writer_generation >= 0),
  state TEXT NOT NULL CHECK (state IN ('pending', 'released', 'not_committed')),
  guard TEXT NOT NULL CHECK (json_valid(guard)),
  installed_at TEXT NOT NULL,
  resolved_at TEXT,
  policy_rev INTEGER REFERENCES policy_revisions (policy_rev),
  CHECK (state <> 'released' OR policy_rev IS NOT NULL),
  PRIMARY KEY (operation_id, writer_generation)
);

CREATE TABLE config_change_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  operation_id TEXT NOT NULL,
  actor TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  summary TEXT NOT NULL CHECK (json_valid(summary)),
  recorded_at TEXT NOT NULL
);
CREATE INDEX config_change_log_operation_id ON config_change_log (operation_id);

CREATE TABLE token_issuances (
  operation_id TEXT PRIMARY KEY NOT NULL,
  actor TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  request_digest TEXT NOT NULL,
  digest_version INTEGER NOT NULL DEFAULT 2 CHECK (digest_version >= 1),
  canonical_payload TEXT NOT NULL CHECK (json_valid(canonical_payload)),
  expected_agent_version INTEGER NOT NULL CHECK (expected_agent_version >= 1),
  status TEXT NOT NULL CHECK (status IN ('reserved', 'pending', 'active', 'revoked', 'expired')),
  token_hash TEXT,
  token_label TEXT NOT NULL,
  protocols TEXT NOT NULL CHECK (json_valid(protocols)),
  policy_rev INTEGER CHECK (policy_rev IS NULL OR policy_rev >= 1),
  expires_at TEXT NOT NULL,
  credential_expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  resolved_at TEXT
);
CREATE INDEX token_issuances_actor_agent_created ON token_issuances (actor, agent_id, created_at DESC, operation_id DESC);
CREATE INDEX token_issuances_token_hash ON token_issuances (token_hash);
`;

const V1_TO_V2_MIGRATION_DDL = `
CREATE TABLE IF NOT EXISTS token_issuances (
  operation_id TEXT PRIMARY KEY NOT NULL,
  actor TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  request_digest TEXT NOT NULL,
  digest_version INTEGER NOT NULL DEFAULT 2 CHECK (digest_version >= 1),
  canonical_payload TEXT NOT NULL CHECK (json_valid(canonical_payload)),
  expected_agent_version INTEGER NOT NULL CHECK (expected_agent_version >= 1),
  status TEXT NOT NULL CHECK (status IN ('reserved', 'pending', 'active', 'revoked', 'expired')),
  token_hash TEXT,
  token_label TEXT NOT NULL,
  protocols TEXT NOT NULL CHECK (json_valid(protocols)),
  policy_rev INTEGER CHECK (policy_rev IS NULL OR policy_rev >= 1),
  expires_at TEXT NOT NULL,
  credential_expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  resolved_at TEXT
);
CREATE INDEX IF NOT EXISTS token_issuances_actor_agent_created ON token_issuances (actor, agent_id, created_at DESC, operation_id DESC);
CREATE INDEX IF NOT EXISTS token_issuances_token_hash ON token_issuances (token_hash);
`;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function clampBusyTimeout(requested: number | undefined, fallback: number): number {
  if (requested === undefined || !Number.isFinite(requested)) {
    return fallback;
  }
  return Math.min(BUSY_TIMEOUT_MAX_MS, Math.max(BUSY_TIMEOUT_MIN_MS, Math.floor(requested)));
}

function listUserTables(db: Database.Database): string[] {
  const rows = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all() as Array<{ name: string }>;
  return rows.map((row) => row.name);
}

function listTableColumns(db: Database.Database, table: string): string[] {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return rows.map((row) => row.name);
}

function requireExpectedTables(db: Database.Database, existing: string[], expectedTables: readonly string[] = EXPECTED_TABLES): void {
  if (db.pragma("application_id", { simple: true }) !== ACCESS_APPLICATION_ID) {
    throw new WalSchemaError("schema_not_initialized", "database is missing the access authority marker");
  }
  const missing = expectedTables.filter((name) => !existing.includes(name));
  if (missing.length > 0) {
    throw new WalSchemaError(
      "schema_not_initialized",
      `authority database at user_version ${ACCESS_STORE_SCHEMA_VERSION} is missing objects: ${missing.join(", ")}`
    );
  }
}

const V1_EXPECTED_TABLES = EXPECTED_TABLES.filter((t) => t !== "token_issuances");

function migrateV1ToV2(db: Database.Database, existing: string[]): void {
  requireExpectedTables(db, existing, V1_EXPECTED_TABLES);
  const tokenCols = listTableColumns(db, "tokens");
  if (!tokenCols.includes("protocols")) {
    // Spec §2.5: only provably legacy v1 rows receive default ["mcp"].
    db.exec(`ALTER TABLE tokens ADD COLUMN protocols TEXT NOT NULL DEFAULT '["mcp"]' CHECK (json_valid(protocols))`);
  }
  db.exec(V1_TO_V2_MIGRATION_DDL);
  db.pragma(`user_version = ${ACCESS_STORE_SCHEMA_VERSION}`);
}

function initializeSchemaOnce(db: Database.Database): void {
  db.transaction(() => {
    const userVersion = db.pragma("user_version", { simple: true }) as number;
    const existing = listUserTables(db);
    if (userVersion !== 0 && userVersion !== ACCESS_STORE_SCHEMA_VERSION && userVersion !== ACCESS_STORE_PREVIOUS_SCHEMA_VERSION) {
      throw new WalSchemaError(
        "incompatible_user_version",
        `authority database user_version ${userVersion} is not supported (expected ${ACCESS_STORE_SCHEMA_VERSION})`
      );
    }
    if (userVersion === ACCESS_STORE_PREVIOUS_SCHEMA_VERSION) {
      migrateV1ToV2(db, existing);
      requireExpectedTables(db, listUserTables(db));
      return;
    }
    if (userVersion === ACCESS_STORE_SCHEMA_VERSION) {
      requireExpectedTables(db, existing);
      const tokenCols = listTableColumns(db, "tokens");
      if (!tokenCols.includes("protocols")) {
        throw new WalSchemaError(
          "schema_not_initialized",
          `authority database at user_version ${ACCESS_STORE_SCHEMA_VERSION} is missing column tokens.protocols`
        );
      }
      return;
    }
    const unrelated = db.prepare("SELECT 1 FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' LIMIT 1").get();
    if (unrelated || db.pragma("application_id", { simple: true }) !== 0) {
      throw new WalSchemaError("unrelated_nonempty_database", "refusing to claim an unrelated database");
    }
    const createdAt = new Date().toISOString();
    db.exec(AUTHORITY_DDL);
    db.prepare(
      `INSERT INTO authority_metadata
         (singleton, policy_rev, access_commit_rev, catalog_rev, row_policy_template_rev, updated_at)
       VALUES (1, 0, 0, 0, 0, ?)`
    ).run(createdAt);
    db.prepare("INSERT INTO migration_state (singleton, status) VALUES (1, '')").run();
    db.pragma(`application_id = ${ACCESS_APPLICATION_ID}`);
    db.pragma(`user_version = ${ACCESS_STORE_SCHEMA_VERSION}`);
  }).immediate();
}

function enforceWriterPragmas(db: Database.Database): void {
  const mode = db.pragma("journal_mode = WAL", { simple: true }) as string;
  if (mode !== "wal") {
    throw new WalSchemaError("wal_mode_unavailable", `journal_mode did not switch to WAL (got ${String(mode)})`);
  }
  db.pragma("synchronous = FULL");
  db.pragma("foreign_keys = ON");
}

function makeConnection(db: Database.Database, dbPath: string, role: WalConnection["role"]): WalConnection {
  let closed = false;
  return {
    role,
    dbPath,
    db,
    close() {
      if (!closed) {
        closed = true;
        db.close();
      }
    }
  };
}

/** Control-plane sole writer. See the file header for the full contract. */
export function openControlWriterConnection(
  dbPath: string,
  options: OpenWalConnectionOptions = {}
): WalConnection {
  let db: Database.Database;
  try {
    db = new Database(dbPath, { timeout: clampBusyTimeout(options.busyTimeoutMs, DEFAULT_WRITER_BUSY_TIMEOUT_MS) });
  } catch (error) {
    throw new WalSchemaError("db_open_failed", `cannot open authority database at ${dbPath}: ${messageOf(error)}`);
  }
  try {
    initializeSchemaOnce(db);
    enforceWriterPragmas(db);
  } catch (error) {
    try {
      db.close();
    } catch {
      // best effort: failing to clean up the handle must not mask the real error
    }
    throw error;
  }
  return makeConnection(db, dbPath, "control-writer");
}

/** Data-plane read-only open. Never creates files, never writes. */
export function openDataPlaneReaderConnection(
  dbPath: string,
  options: OpenWalConnectionOptions = {}
): WalConnection {
  let db: Database.Database;
  try {
    db = new Database(dbPath, {
      readonly: true,
      fileMustExist: true,
      timeout: clampBusyTimeout(options.busyTimeoutMs, DEFAULT_READER_BUSY_TIMEOUT_MS)
    });
  } catch (error) {
    throw new WalSchemaError(
      "db_open_failed",
      `authority database at ${dbPath} is missing or unreadable: ${messageOf(error)}`
    );
  }
  try {
    // Connection-local only: no CREATE, no journal_mode / user_version writes.
    db.pragma("query_only = ON");
    const userVersion = db.pragma("user_version", { simple: true }) as number;
    if (userVersion === 0) {
      throw new WalSchemaError("schema_not_initialized", `authority database at ${dbPath} has no REQ-0171 schema`);
    }
    if (userVersion !== ACCESS_STORE_SCHEMA_VERSION) {
      throw new WalSchemaError(
        "incompatible_user_version",
        `authority database user_version ${userVersion} is not supported (expected ${ACCESS_STORE_SCHEMA_VERSION})`
      );
    }
    requireExpectedTables(db, listUserTables(db));
    const tokenCols = listTableColumns(db, "tokens");
    if (!tokenCols.includes("protocols")) {
      throw new WalSchemaError(
        "schema_not_initialized",
        `authority database at user_version ${ACCESS_STORE_SCHEMA_VERSION} is missing column tokens.protocols`
      );
    }
    if (db.pragma("journal_mode", { simple: true }) !== "wal") {
      throw new WalSchemaError("wal_mode_unavailable", "the access authority is not in WAL mode");
    }
  } catch (error) {
    try {
      db.close();
    } catch {
      // best effort cleanup; the real error below is authoritative
    }
    throw error;
  }
  return makeConnection(db, dbPath, "data-plane-reader");
}
