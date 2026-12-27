import Database from "better-sqlite3";
import { lstat } from "node:fs/promises";
import path from "node:path";
import { SecurityStore } from "../security/store.js";
import { SECURITY_DB_FILE, SECURITY_SCHEMA_VERSION } from "../security/schema.js";
let source: { store: SecurityStore; identity: string } | undefined;
let verifiedRoot: string | undefined;

export async function fileIdentity(file: string): Promise<string> {
  const stat = await lstat(file);
  if (!stat.isFile()) throw new Error("persistence_invalid_path");
  return [file, stat.dev, stat.ino].join(":");
}

/** Read the existing ledger only. In particular do not call openSecurityStore,
 * which creates/migrates files and changes permissions. Fail closed on a
 * replacement while the original connection (and its proof) is live. */
export async function getProjectionSource(root: string): Promise<SecurityStore> {
  verifiedRoot = undefined;
  const dir = path.join(root, ".ktx-ui");
  const db = path.join(dir, SECURITY_DB_FILE);
  const sidecars = [db + "-wal", db + "-shm"];
  const parent = await lstat(dir);
  if (!parent.isDirectory() || (parent.mode & 0o077)) throw new Error("projection_source_directory");
  for (const file of [db, ...sidecars]) {
    const stat = await lstat(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return undefined;
    });
    if (stat && (!stat.isFile() || (stat.mode & 0o077))) throw new Error("projection_source_permissions");
  }
  const identity = await fileIdentity(db);
  if (source) {
    if (source.identity !== identity) throw new Error("projection_source_changed");
    verifiedRoot = root;
    return source.store;
  }

  const connection = new Database(db, { readonly: true, fileMustExist: true, timeout: 0 });
  try {
    connection.pragma("query_only = ON");
    if (connection.pragma("journal_mode", { simple: true }) !== "wal" ||
        connection.pragma("user_version", { simple: true }) !== SECURITY_SCHEMA_VERSION ||
        await fileIdentity(db) !== identity) throw new Error("projection_invalid_source");
    const store = new SecurityStore(connection, { dir, db, sidecars }, Date.now);
    source = { store, identity };
    verifiedRoot = root;
    return store;
  } catch (error) {
    connection.close();
    throw error;
  }
}

export function readSequence(root: string): number | null {
  if (root !== verifiedRoot || !source) return null;
  const result = source.store.maxEventSeq();
  if (!result.ok) throw new Error("projection_source_unavailable");
  return result.value;
}

export function closeProjectionSource(): void {
  source?.store.close();
  source = undefined;
  verifiedRoot = undefined;
}
