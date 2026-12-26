/**
 * REQ-0222 D10 — request-scoped catalog partition projection.
 * Always strips the four partition fields first. warn restores keys only when
 * the same identity can query the source and both dimension and filter refs
 * resolve to an exposed column. Any proof failure omits the unproven fields.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { loadContentPaths } from "../paths.js";
import { readPartitionGuardMode, readUnifiedConnections, resolveProjectRoot } from "../project.js";
import type { ConnectionInfo } from "../model.js";
import { committedSourceMap, effectivePermissions } from "./acl.js";
import {
  exposureDecision,
  loadExposureSet,
  loadServingGeneration,
  normalizeColumnName,
  resolveRefToIdentityAndColumn
} from "./field-exposure.js";
import type { Identity } from "./identity.js";

const PARTITION_FIELDS = ["partitionKeys", "partitionStatus", "partition_keys", "partition_status"] as const;
const MYSQL_ENGINES = new Set(["mysql", "doris", "apache-doris"]);

type CatalogKey = { name: string; position: number; type: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function fold(value: string): string {
  return value.trim().toLowerCase();
}

export function stripPartitionFields<T>(source: T): T {
  if (!isRecord(source)) return source;
  const next = { ...source };
  for (const field of PARTITION_FIELDS) delete next[field];
  return next as T;
}

export function stripCatalogPartitionData(data: unknown): unknown {
  if (!isRecord(data) || !Array.isArray(data.sources)) return data;
  return {
    ...data,
    sources: data.sources.map((source) => stripPartitionFields(source))
  };
}

function canonicalKeys(raw: unknown): CatalogKey[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const keys: CatalogKey[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isRecord(item) || typeof item.name !== "string" || !item.name.trim()) return null;
    if (typeof item.position !== "number" || !Number.isInteger(item.position)) return null;
    if (typeof item.type !== "string" || !item.type.trim()) return null;
    const name = item.name.trim();
    const folded = normalizeColumnName(name);
    if (seen.has(folded)) return null;
    seen.add(folded);
    keys.push({ name, position: item.position, type: item.type.trim() });
  }
  return keys;
}

function connectionIdOf(source: Record<string, unknown>): string {
  const left = typeof source.connectionId === "string" ? source.connectionId.trim() : "";
  const right = typeof source.connection_id === "string" ? source.connection_id.trim() : "";
  if (left && right && left !== right) return "";
  return left || right;
}

function hiveProven(connection: ConnectionInfo): boolean {
  const originHive = connection.origin === "hive";
  const engineHive = fold(connection.engine ?? "") === "hive";
  if (!originHive && !engineHive) return false;
  if (originHive && connection.engine && fold(connection.engine) !== "hive") return false;
  if (engineHive && connection.origin && connection.origin !== "hive") return false;
  return true;
}

function mysqlScope(connection: ConnectionInfo): boolean {
  if (hiveProven(connection)) return false;
  const engine = fold(connection.engine ?? "");
  const driver = fold(connection.driver ?? "");
  return connection.wireProtocol === "mysql" || driver.includes("mysql") || MYSQL_ENGINES.has(engine);
}

function unrelatedEngineProven(connection: ConnectionInfo): boolean {
  if (hiveProven(connection) || mysqlScope(connection)) return false;
  const engine = fold(connection.engine ?? "");
  return Boolean(engine) && engine !== "unknown";
}

async function readYaml(filePath: string): Promise<Record<string, unknown> | null> {
  try {
    const parsed = parse(await readFile(filePath, "utf8"));
    return isRecord(parsed) ? parsed : null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function manifestColumns(manifest: Record<string, unknown> | null, sourceName: string, table: string): string[] | null {
  if (!manifest || !isRecord(manifest.tables)) return null;
  const definition = manifest.tables[sourceName];
  if (!isRecord(definition) || typeof definition.table !== "string") return null;
  if (fold(definition.table) !== fold(table)) return null;
  if (!Array.isArray(definition.columns)) return null;
  const names: string[] = [];
  for (const column of definition.columns) {
    const name = typeof column === "string"
      ? column
      : isRecord(column) && typeof column.name === "string"
        ? column.name
        : "";
    if (!name.trim()) return null;
    names.push(name.trim());
  }
  return names;
}

function overlayExcludes(overlay: Record<string, unknown> | null, key: string): boolean {
  if (!overlay) return false;
  for (const field of ["exclude_columns", "excluded_columns"]) {
    const excluded = overlay[field];
    if (excluded == null) continue;
    if (!Array.isArray(excluded) || excluded.some((item) => typeof item !== "string")) return true;
    if (excluded.some((item) => normalizeColumnName(String(item)) === normalizeColumnName(key))) return true;
  }
  return false;
}

function uniqueColumn(columns: string[], key: string): string | null {
  const folded = normalizeColumnName(key);
  const hits = columns.filter((column) => normalizeColumnName(column) === folded);
  return hits.length === 1 ? hits[0]! : null;
}

function restoreOriginalProjection(base: Record<string, unknown>, original: Record<string, unknown>): Record<string, unknown> {
  const restored = { ...base };
  for (const field of PARTITION_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(original, field)) restored[field] = original[field];
  }
  return restored;
}

export async function partitionKeysEligibleForIdentity(input: {
  identity: Identity;
  connectionId: string;
  schema: string;
  sourceName: string;
  table: string;
  keys: CatalogKey[];
}): Promise<boolean> {
  try {
    if (!input.keys.length) return false;
    const resolved = await effectivePermissions(input.identity);
    if (!resolved.ok) return false;
    const capability = resolved.permissions.capabilities.find((item) =>
      item.tool === "lucy_query"
      && fold(item.connectionId) === fold(input.connectionId)
      && fold(item.schema) === fold(input.schema)
      && fold(item.sourceName) === fold(input.sourceName)
      && fold(item.physicalTable) === fold(input.table)
    );
    if (!capability || capability.rowGrant == null) return false;
    const sourceMap = await committedSourceMap();
    if (sourceMap.compileError) return false;
    const matches = [...sourceMap.forward.values()].filter((entry) =>
      fold(entry.connectionId) === fold(input.connectionId)
      && fold(entry.sourceName) === fold(input.sourceName)
    );
    if (matches.length !== 1) return false;
    const entry = matches[0]!;
    if (fold(entry.schema) !== fold(input.schema) || fold(entry.physicalTable) !== fold(input.table)) return false;
    const serving = await loadServingGeneration();
    const exposure = loadExposureSet(input.connectionId, input.schema, input.sourceName, serving);
    const decision = exposureDecision(exposure, "lucy_query", {
      connectionId: input.connectionId,
      schema: input.schema,
      sourceName: input.sourceName
    });
    if (!decision.allow) return false;
    const paths = await loadContentPaths();
    const schemaFile = entry.schemaDisplay || input.schema;
    const manifest = await readYaml(path.join(paths.semanticLayer, input.connectionId, "_schema", `${schemaFile}.yaml`));
    const columns = manifestColumns(manifest, input.sourceName, input.table);
    if (!columns) return false;
    const overlay = await readYaml(path.join(paths.semanticLayer, input.connectionId, `${input.sourceName}.yaml`));
    const lookup = {
      resolveSource: (sourceName: string, connectionId?: string) => {
        if (fold(sourceName) !== fold(input.sourceName)) return null;
        if (connectionId && fold(connectionId) !== fold(input.connectionId)) return null;
        return { connectionId: input.connectionId, schema: input.schema, sourceName: input.sourceName };
      }
    };
    for (const key of input.keys) {
      const column = uniqueColumn(columns, key.name);
      if (!column || overlayExcludes(overlay, column)) return false;
      if (decision.mode === "trimmed" && decision.excluded?.has(normalizeColumnName(column))) return false;
      for (const carrier of ["dimensions", "filters"] as const) {
        const resolvedRef = resolveRefToIdentityAndColumn(
          { raw: `${input.sourceName}.${column}`, carrier, columnHint: column },
          input.connectionId,
          lookup
        );
        if (resolvedRef.kind !== "IDENTITY_COLUMN") return false;
        if (fold(resolvedRef.conn) !== fold(input.connectionId)) return false;
        if (fold(resolvedRef.schema) !== fold(input.schema)) return false;
        if (fold(resolvedRef.sourceName) !== fold(input.sourceName)) return false;
        if (normalizeColumnName(resolvedRef.column) !== normalizeColumnName(column)) return false;
      }
    }
    const servingAfter = await loadServingGeneration();
    return servingAfter.generationId === serving.generationId;
  } catch {
    return false;
  }
}

export async function projectCatalogPartitionData(identity: Identity, data: unknown): Promise<unknown> {
  const stripped = stripCatalogPartitionData(data);
  try {
    if (!isRecord(data) || !Array.isArray(data.sources) || !isRecord(stripped) || !Array.isArray(stripped.sources)) {
      return stripped;
    }
    const projectRoot = await resolveProjectRoot();
    const connections = await readUnifiedConnections(projectRoot);
    const connMeta = new Map(connections.map((connection) => [connection.id, connection]));
    const sourceMap = await committedSourceMap();
    const nextSources = [];
    for (let index = 0; index < data.sources.length; index += 1) {
      const original = data.sources[index];
      const base = stripped.sources[index];
      if (!isRecord(original) || !isRecord(base)) {
        nextSources.push(base);
        continue;
      }
      const connectionId = connectionIdOf(original);
      const meta = connectionId ? connMeta.get(connectionId) : undefined;
      if (!connectionId || !meta) {
        nextSources.push(base);
        continue;
      }
      if (hiveProven(meta) || unrelatedEngineProven(meta)) {
        nextSources.push(restoreOriginalProjection(base, original));
        continue;
      }
      if (!mysqlScope(meta)) {
        nextSources.push(base);
        continue;
      }
      const mode = await readPartitionGuardMode(projectRoot, connectionId);
      if (mode !== "warn") {
        nextSources.push(base);
        continue;
      }
      const schema = typeof original.schema === "string" ? original.schema.trim() : "";
      const sourceName = typeof original.sourceName === "string" ? original.sourceName.trim() : "";
      const table = typeof original.table === "string" ? original.table.trim() : "";
      const status = typeof original.partitionStatus === "string"
        ? original.partitionStatus
        : typeof original.partition_status === "string"
          ? original.partition_status
          : "";
      if (!schema || !sourceName || !table || !status) {
        nextSources.push(base);
        continue;
      }
      const mapped = [...sourceMap.forward.values()].filter((entry) =>
        fold(entry.connectionId) === fold(connectionId) && fold(entry.sourceName) === fold(sourceName)
      );
      if (mapped.length !== 1 || fold(mapped[0]!.schema) !== fold(schema) || fold(mapped[0]!.physicalTable) !== fold(table)) {
        nextSources.push(base);
        continue;
      }
      const profile = mapped[0]!.hivePartition;
      if (!profile || profile.status !== status) {
        nextSources.push(base);
        continue;
      }
      const restored: Record<string, unknown> = { ...base, partitionStatus: status };
      if (status !== "partitioned") {
        nextSources.push(restored);
        continue;
      }
      const keys = canonicalKeys(original.partitionKeys ?? original.partition_keys);
      const profileKeys = canonicalKeys(profile.keys);
      if (!keys || !profileKeys || keys.length !== profileKeys.length) {
        nextSources.push(restored);
        continue;
      }
      const sameKeys = keys.every((key, index) =>
        key.name === profileKeys[index]!.name
        && key.position === profileKeys[index]!.position
        && key.type === profileKeys[index]!.type
      );
      if (!sameKeys) {
        nextSources.push(restored);
        continue;
      }
      const eligible = await partitionKeysEligibleForIdentity({
        identity,
        connectionId,
        schema,
        sourceName,
        table,
        keys
      });
      if (!eligible) {
        nextSources.push(restored);
        continue;
      }
      restored.partitionKeys = keys;
      nextSources.push(restored);
    }
    return { ...stripped, sources: nextSources };
  } catch {
    return stripCatalogPartitionData(data);
  }
}
