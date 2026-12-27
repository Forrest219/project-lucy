/**
 * REQ-0191 D4/D5 — read-only `better-sqlite3` metadata access for SQLite
 * connections. Every read opens the file with `readonly: true,
 * fileMustExist: true` and closes it immediately, so metadata reads never hold
 * the file or write WAL/journal sidecars while the KTX execution process runs.
 */
import path from "node:path";
import Database from "better-sqlite3";
import type { ConnectionInfo } from "./model";
import { OPS_EVIDENCE_CONNECTION_ID } from "./ops-evidence/contract.js";
import { isTelemetryConnectionId } from "../src/lib/builtinIds.js";
import { resolveSafeSqlitePath } from "./sqlite-path-guard";
import {
  buildObjectTypeEvidence,
  normalizeObjectType,
  type ObjectType,
  type ObjectTypeEvidence
} from "./object-types";

export type SqliteTableEntry = {
  table: string;
  tableType: ObjectType;
  objectTypeEvidence?: ObjectTypeEvidence;
};

export class SqliteSchemaNotFoundError extends Error {
  code = "SCHEMA_NOT_FOUND";
  statusCode = 400;

  constructor(schema: string) {
    super(`SQLite 仅提供单一逻辑 Schema「main」，未找到「${schema}」`);
    this.name = "SqliteSchemaNotFoundError";
  }
}

export function assertSqliteSchema(schema: string): void {
  if (schema !== "main") {
    throw new SqliteSchemaNotFoundError(schema);
  }
}

export async function openSqliteReadonly(
  projectRoot: string,
  conn: ConnectionInfo
): Promise<Database.Database> {
  const rawPath = typeof conn.database === "string" ? conn.database.trim() : "";
  if (!rawPath) {
    throw new Error(`Connection '${conn.id}' has no sqlite path`);
  }
  // REQ-0191 D1/D5 — re-verify the path sandbox before reading metadata so
  // headless ktx.yaml edits or post-creation symlink swaps cannot escape
  // allowed directories. `lucy-ops` legitimately targets `.ktx-ui/audit.sqlite`
  // (Spec 149) and stays exempted.
  const absPath =
    (isTelemetryConnectionId(conn.id) || conn.id === OPS_EVIDENCE_CONNECTION_ID)
      ? (path.isAbsolute(rawPath) ? rawPath : path.resolve(projectRoot, rawPath))
      : (await resolveSafeSqlitePath(projectRoot, rawPath, process.env)).probeAbsolutePath;
  return new Database(absPath, { readonly: true, fileMustExist: true });
}

/**
 * REQ-0293 D2/D9 — User tables and views; `sqlite_%` internals are excluded.
 * Prefers `PRAGMA table_list` (SQLite >= 3.37) to distinguish `table`, `view`,
 * `virtual`, and `shadow`; virtual/shadow/unclassified objects remain `UNKNOWN`
 * with machine-readable `detail` and NEVER fold into `BASE TABLE`.
 */
export function readSqliteTables(db: Database.Database, observedAt = new Date().toISOString()): SqliteTableEntry[] {
  try {
    const pragmaRows = db
      .prepare(
        "SELECT name, type FROM pragma_table_list WHERE schema = 'main' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name"
      )
      .all() as Array<{ name: string; type: string }>;
    return pragmaRows.map((row) => {
      const raw = String(row.type ?? "").trim().toLowerCase();
      const tableType = normalizeObjectType(raw, "sqlite");
      const isKnown = tableType === "BASE TABLE" || tableType === "VIEW";
      const detail = raw === "virtual" ? "sqlite:virtual" : raw === "shadow" ? "sqlite:shadow" : `sqlite:${raw || "unknown"}`;
      return {
        table: row.name,
        tableType,
        objectTypeEvidence: buildObjectTypeEvidence(
          isKnown ? "catalog" : "unknown",
          isKnown ? "high" : "low",
          observedAt,
          detail
        )
      };
    });
  } catch {
    // Fallback for SQLite < 3.37 without pragma_table_list.
  }
  const rows = db
    .prepare(
      "SELECT name, type, sql FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name"
    )
    .all() as Array<{ name: string; type: string; sql: string | null }>;
  return rows.map((row) => {
    const isVirtual = /^\s*CREATE\s+VIRTUAL\s+TABLE\b/i.test(String(row.sql ?? ""));
    const tableType: ObjectType = isVirtual
      ? "UNKNOWN"
      : normalizeObjectType(row.type, "sqlite");
    const isKnown = tableType === "BASE TABLE" || tableType === "VIEW";
    return {
      table: row.name,
      tableType,
      objectTypeEvidence: buildObjectTypeEvidence(
        isKnown ? "catalog" : "unknown",
        isKnown ? "high" : "low",
        observedAt,
        isVirtual ? "sqlite:virtual" : `sqlite:${row.type}`
      )
    };
  });
}

export function quoteSqliteIdent(table: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(table)) {
    throw new Error(`Invalid SQLite identifier: ${table}`);
  }
  return `"${table}"`;
}

export type SqliteColumnRow = {
  name: string;
  type: string;
  notnull: number;
  pk: number;
};

export function readSqliteTableColumns(db: Database.Database, table: string): SqliteColumnRow[] {
  return db
    .prepare(`PRAGMA table_info(${quoteSqliteIdent(table)})`)
    .all() as SqliteColumnRow[];
}

/** REQ-0293 D9 — Counts supported user tables & views (excludes virtual/shadow UNKNOWN objects). */
export function countSqliteUserTables(db: Database.Database): number {
  return readSqliteTables(db).filter((row) => row.tableType !== "UNKNOWN").length;
}
