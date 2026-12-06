#!/usr/bin/env tsx
/**
 * REQ-0171 D171-03 (SC-07) — has this volume finished the legacy→WAL import?
 *
 * `openPrivateAccessWriter` creates the database file before the import runs,
 * so the file existing proves nothing: an import that crashed leaves an empty
 * or schema-only database behind. The import commits the `completed` marker
 * and the first `policy_revisions` row in one transaction, so both together
 * are the completion proof.
 *
 *   - `absent`: no `.lucy-access/access.sqlite`;
 *   - `pending`: the file exists but carries no completed import (empty file,
 *     schema not initialized, or no committed marker + revision);
 *   - `completed`: marker `completed` and at least one policy revision.
 *
 * Anything else (foreign or newer database, unverified directory or file
 * ownership) throws: the caller must stop rather than stage over it.
 *
 * ```text
 * tsx server/access-store/wal-migration-status.ts --root <projectRoot>
 * ```
 * prints `{"status":"absent"|"pending"|"completed"}` and exits 0; exits 1 with
 * `{"status":"error","reason":...}` when the state cannot be established.
 */
import { lstat } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { openPrivateAccessReader } from "./wal-location.js";
import { WalSchemaError } from "./wal-schema.js";

export type WalMigrationStatus = "absent" | "pending" | "completed";

export async function readWalMigrationStatus(projectRoot: string): Promise<WalMigrationStatus> {
  const database = path.resolve(projectRoot, ".lucy-access", "access.sqlite");
  try {
    await lstat(database);
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return "absent";
    throw error;
  }
  let connection;
  try {
    connection = await openPrivateAccessReader(projectRoot);
  } catch (error: unknown) {
    // Interrupted before the writer initialized the schema or switched to WAL.
    if (error instanceof WalSchemaError && (error.code === "schema_not_initialized" || error.code === "wal_mode_unavailable")) {
      return "pending";
    }
    throw error;
  }
  try {
    const marker = connection.db.prepare("SELECT status FROM migration_state WHERE singleton = 1").pluck().get();
    const revision = connection.db.prepare("SELECT 1 FROM policy_revisions LIMIT 1").get();
    return marker === "completed" && revision !== undefined ? "completed" : "pending";
  } finally {
    connection.close();
  }
}

const invokedDirectly = (() => {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(path.resolve(entry)).href;
  } catch {
    return false;
  }
})();

if (invokedDirectly) {
  const [flag, root, ...rest] = process.argv.slice(2);
  if (flag !== "--root" || !root || rest.length > 0) {
    console.error(JSON.stringify({ status: "usage_error", error: "usage: wal-migration-status.ts --root <projectRoot>" }));
    process.exitCode = 2;
  } else {
    readWalMigrationStatus(root).then((status) => {
      console.log(JSON.stringify({ status }));
    }, (cause: unknown) => {
      const reason = cause instanceof WalSchemaError ? cause.code : cause instanceof Error ? cause.message : "status_unverified";
      console.log(JSON.stringify({ status: "error", reason }));
      process.exitCode = 1;
    });
  }
}
