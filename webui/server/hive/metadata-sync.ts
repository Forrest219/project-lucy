import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse, stringify } from "yaml";
import { assertReadable, safeWriteAtomic } from "../fs-safe.js";
import { withKtxYamlWriteLock } from "../ktx-yaml-write-lock.js";
import { resolveContentPaths } from "../paths.js";
import { readHiveConnections, type HiveConnection } from "./config.js";
import { hiveWorkerConnection } from "./connection-runtime.js";
import { type ManagedHs2Worker } from "./hs2-worker.js";
import { profileFromDescribeFormatted, unknownPartitionProfile, type HivePartitionProfile } from "./partition-profile.js";
import type { HivePublication } from "./publication.js";
import { hiveSourceName, mapHiveColumnType } from "./source-closure.js";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export async function syncHiveMetadata(input: {
  projectRoot: string;
  connection: HiveConnection;
  database: string;
  publish?: HivePublication;
  worker: Pick<ManagedHs2Worker, "listTablesAndColumnsViaThrift" | "describeFormatted">;
}) {
  const { projectRoot, connection, database, worker } = input;
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(database)
    || !/^[a-z][a-z0-9_-]{1,63}$/.test(connection.id)
    || (database !== connection.defaultDatabase && !connection.allowedDatabases.includes(database))) {
    return { ok: false as const, reason: "HIVE_DATABASE_NOT_ALLOWED" };
  }
  const runtime = await hiveWorkerConnection(projectRoot, connection);
  if (!runtime) return { ok: false as const, reason: "HIVE_CONNECTION_INVALID" };
  const listed = await worker.listTablesAndColumnsViaThrift(runtime, database);
  if (!listed.ok) return { ok: false as const, reason: "HIVE_METADATA_UNAVAILABLE" };

  const tables: Array<(typeof listed.tables)[number] & { profile: HivePartitionProfile }> = [];
  for (const table of listed.tables) {
    const described = await worker.describeFormatted(runtime, database, table.name, 5_000);
    const profile = described.ok ? profileFromDescribeFormatted(described.rows) : unknownPartitionProfile();
    tables.push({ ...table, profile });
  }

  return withKtxYamlWriteLock(async () => {
    const current = await readHiveConnections(projectRoot);
    if (!current.ok || JSON.stringify(current.value.connections.find(({ id }) => id === connection.id)) !== JSON.stringify(connection)) {
      return { ok: false as const, reason: "HIVE_CONNECTION_CHANGED" };
    }
    const paths = await resolveContentPaths(projectRoot);
    const relative = path.posix.join("semantic-layer", connection.id, "_schema", `${database}.yaml`);
    let existing: Record<string, unknown> = {};
    try {
      existing = record(parse(await readFile(await assertReadable(paths, projectRoot, relative), "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }

    const oldTables = record(existing.tables);
    const manifest = Object.fromEntries(tables.map(({ name, columns, profile }) => {
      const key = hiveSourceName(database, name);
      const old = record(oldTables[key]);
      const oldColumns = new Map((Array.isArray(old.columns) ? old.columns : []).map((value) => {
        const column = record(value);
        return [column.name, column] as const;
      }));
      return [key, {
        ...old,
        table: `${database}.${name}`,
        columns: columns.map(({ name, type }) => ({ ...oldColumns.get(name), name, type: mapHiveColumnType(type) })),
        partition_keys: profile.status === "unknown" ? null : profile.keys
      }];
    }));
    const content = stringify({ ...existing, tables: manifest });
    const effect = () => safeWriteAtomic(paths, projectRoot, relative, content);
    if (input.publish) {
      const relativePath = path.relative(projectRoot, path.join(paths.configDir, relative)).split(path.sep).join("/");
      await input.publish({ kind: "semantic", connectionId: connection.id, relativePath, content }, effect);
    } else {
      await effect();
    }
    return { ok: true as const, tables: tables.map(({ name, profile }) => ({
      name, physicalTable: `${database}.${name}`, partitionStatus: profile.status, partitionKeys: profile.keys
    })) };
  });
}
