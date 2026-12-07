import type { HivePublication } from "./publication.js";
import { readConnections } from "../project.js";
import { previewDiff } from "../diff.js";
import { HIVE_CONNECTIONS_REL_PATH, mutateHiveConnections, readHiveConnections, serializeHiveConnections } from "./config.js";
import { readHivePublishedGeneration } from "./source-closure.js";

export async function updateHiveEnabledTables(
  root: string,
  id: string,
  enabledTables: unknown,
  dryRun: boolean,
  publish?: HivePublication
) {
  const snapshot = await readHiveConnections(root);
  if (!snapshot.ok) throw Object.assign(new Error("无法读取 Hive 连接配置"), { statusCode: 500 });
  const connection = snapshot.value.connections.find((entry) => entry.id === id);
  if (!connection) return undefined;
  if ((await readConnections(root)).some((entry) => entry.id === id)) {
    throw Object.assign(new Error("连接 ID 已存在"), { statusCode: 409 });
  }
  const invalid = () => Object.assign(new Error("Hive 启用表须来自已采集的表清单"), { statusCode: 400 });
  if (!Array.isArray(enabledTables) || !enabledTables.every((table) => typeof table === "string"
    && /^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$/.test(table))) throw invalid();
  const generation = await readHivePublishedGeneration(root, id);
  const known = new Set(generation.ok ? generation.value.manifests.flatMap((shard) =>
    Object.values(shard.tables).flatMap((table) => table && typeof table === "object" && "table" in table ? [table.table] : [])
  ) : []);
  const newEnabledTables = [...new Set<string>(enabledTables)].sort();
  if (newEnabledTables.some((table) => !known.has(table))) throw invalid();
  const oldEnabledTables = connection.enabledTables;
  const next = { ...connection, enabledTables: newEnabledTables };
  const oldYaml = serializeHiveConnections(snapshot.value.connections);
  const proposedYaml = serializeHiveConnections(snapshot.value.connections.map((entry) => entry.id === id ? next : entry));
  const diff = previewDiff(oldYaml, proposedYaml, HIVE_CONNECTIONS_REL_PATH);
  if (!dryRun) {
    const outcome = await mutateHiveConnections(root, (current) => {
      if (serializeHiveConnections(current) !== oldYaml) {
        return { ok: false, code: "hive_connection_id_conflict", message: "Hive 连接配置已变更，请重试" };
      }
      return { ok: true, value: undefined, connections: current.map((entry) => entry.id === id ? next : entry) };
    }, () => ({ publish, connectionId: id }));
    if (!outcome.ok) throw Object.assign(new Error(outcome.message), { statusCode: 409 });
  }
  return { diff, proposedYaml, oldEnabledTables, newEnabledTables, warnings: [], written: !dryRun };
}
