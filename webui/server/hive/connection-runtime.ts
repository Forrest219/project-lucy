import { safeReadSecretPasswordBytesIfExists } from "../fs-safe.js";
import type { HiveConnection } from "./config.js";
import type { HS2WorkerConnection } from "./hs2-worker.js";

export function hivePasswordPath(id: string): string {
  return `.lucy/hive-secrets/${id}-password`;
}

export function hivePasswordReference(id: string): string {
  return `secret://hive/${id}/password`;
}

/** Resolve a managed runtime connection without following caller-supplied credential paths. */
export async function hiveWorkerConnection(
  projectRoot: string,
  connection: HiveConnection,
  password?: string
): Promise<HS2WorkerConnection | null> {
  const { auth } = connection;
  if (connection.tls || (auth.kind !== "none" && auth.kind !== "nosasl" && auth.kind !== "ldap")) return null;
  if (auth.kind === "nosasl" && connection.transport !== "tcp") return null;
  if (auth.kind === "ldap") {
    if (!auth.username || auth.passwordRef !== hivePasswordReference(connection.id)) return null;
    password ??= (await safeReadSecretPasswordBytesIfExists(projectRoot, hivePasswordPath(connection.id)))?.toString("utf8");
    if (!password) return null;
  } else if (password !== undefined) {
    return null;
  }
  return {
    host: connection.host,
    port: connection.port,
    transport: connection.transport,
    httpPath: connection.httpPath,
    authKind: auth.kind,
    username: auth.kind === "ldap" ? auth.username : undefined,
    password,
    defaultDatabase: connection.defaultDatabase
  };
}
