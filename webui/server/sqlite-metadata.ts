/**
 * REQ-0191 D4/D5 — read-only `better-sqlite3` metadata access for SQLite
 * connections. Every read opens the file with `readonly: true,
 * fileMustExist: true` and closes it immediately, so metadata reads never hold
 * the file or write WAL/journal sidecars while the KTX execution process runs.
 */
import path from "node:path";
import Database from "better-sqlite3";
import type { ConnectionInfo } from "./model";

export type SqliteTableEntry = {
  table: string;
  tableType: "BASE TABLE" | "VIEW";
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

export function openSqliteReadonly(projectRoot: string, conn: ConnectionInfo): Database.Database {
  const rawPath = typeof conn.database === "string" ? conn.database.trim() : "";
  if (!rawPath) {
    throw new Error(`Connection '${conn.id}' has no sqlite path`);
  }
  const absPath = path.isAbsolute(rawPath) ? rawPath : path.resolve(projectRoot, rawPath);
  return new Database(absPath, { readonly: true, fileMustExist: true });
}

/** User tables and views only; `sqlite_%` internals are excluded. */
export function readSqliteTables(db: Database.Database): SqliteTableEntry[] {
  const rows = db
    .prepare(
      "SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name"
    )
    .all() as Array<{ name: string; type: string }>;
  return rows.map((row) => ({
    table: row.name,
    tableType: row.type === "view" ? "VIEW" : "BASE TABLE"
  }));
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

export function countSqliteUserTables(db: Database.Database): number {
  const row = db
    .prepare(
      "SELECT COUNT(*) AS n FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'"
    )
    .get() as { n: number };
  return row.n;
}
