import { createHash, randomUUID } from "node:crypto";
import { quoteMysqlIdent, splitCatalogDatabase } from "../catalog-database.js";
import type { ConnectionInfo } from "../model.js";
import { readConnections } from "../project.js";
import { stableJson } from "../config-digest.js";
import { readHiveConnections } from "../hive/config.js";
import { hiveWorkerConnection } from "../hive/connection-runtime.js";
import { parseDorisDdlPartitionProfile } from "../hive/doris-partition-profile.js";
import { bindHs2Connection, getManagedHs2Worker } from "../hive/hs2-worker.js";
import { detailGrainViewIsCurrent, publishedPlainDetailColumns, resolvePublishedDetailGrain, type DetailGrainView } from "./detail-grain.js";
import { readDorisDetailRows } from "./detail-fetch-doris.js";
import { bindFrozenDetailFilters } from "./detail-fetch-filters.js";
import { verifyFrozenPartitionView } from "./detail-fetch-frozen-view.js";
import type { DetailOrderColumn } from "./detail-fetch-order.js";
import { buildDetailPageReader } from "./detail-fetch-page.js";
import { buildFrozenOrdinalPageReader } from "./detail-fetch-ordinal.js";
import { acceptQualifiedDetailKey, qualifyFrozenDetailKey, type DetailKeyQualification } from "./detail-fetch-qualification.js";
import type { DetailFetchPrepare } from "./detail-fetch-session.js";
import { createFrozenWebHdfs } from "./detail-fetch-webhdfs.js";
import { readFrozenDetailSource } from "./detail-fetch-source-config.js";
import type { ForcedFiltersPayload } from "./row-policy.js";
import { resolveCanonicalSourceKey } from "./acl.js";
import { resolvePlainDorisDetailRoute } from "./plain-detail-source-routing.js";

type AuthorizedPlan = {
  view: DetailGrainView;
  authorization: string;
  leaseCurrent: () => boolean;
  forced?: ForcedFiltersPayload;
  batchSize: number;
};

const qualificationCache = new Map<string, DetailKeyQualification>();

function quoteHiveIdentifier(name: string): string {
  if (!/^[\p{L}_][\p{L}\p{N}_$]*$/u.test(name)) throw new Error("Invalid Hive table identifier");
  return quoteMysqlIdent(name);
}

function resolveFrozenExternalSource(connection: ConnectionInfo, physicalTable: string): [string, string, string] | null {
  const route = resolvePlainDorisDetailRoute(connection, physicalTable);
  if (route.status === "ok") return route.kind === "external_catalog"
    ? [route.catalog, route.schema, physicalTable.split(".").at(-1)!] : null;
  // Preserve old same-default-schema identities: Unicode/quoted names and
  // equivalent full catalog.schema.table versus schema.table representations.
  // A source_not_enabled result may only be a representation false negative;
  // the complete canonical identity must still be present in enabledTables.
  if (route.status !== "unavailable"
    || !["physical_source_invalid", "source_not_enabled"].includes(route.reason)) return null;
  const scope = splitCatalogDatabase(connection.database);
  if (!scope) return null;
  const canonicalParts = (value: string): [string, string, string] | null => {
    const parts = value.split(".").map((part) => /^`[^`]+`$/.test(part) ? part.slice(1, -1) : part);
    if (![2, 3].includes(parts.length)) return null;
    try { parts.forEach(quoteHiveIdentifier); } catch { return null; }
    if (parts.length === 2) parts.unshift(scope.catalog);
    return parts[0] === scope.catalog ? parts as [string, string, string] : null;
  };
  const source = canonicalParts(physicalTable);
  if (!source || source[1] !== scope.database
    || !connection.enabledTables.some((enabled) => canonicalParts(enabled)?.join(".") === source.join("."))) return null;
  return source;
}

function property(ddl: string, name: string): string | null {
  const matches = [...ddl.matchAll(/"([^"]+)"\s*=\s*"([^"]*)"/g)].filter((row) => row[1] === name);
  return matches.length === 1 ? matches[0][2] : null;
}

export function prepareFrozenDorisDetail(
  authorize: (query: Parameters<DetailFetchPrepare>[0]) => Promise<AuthorizedPlan | "authorization_changed" | null>
): DetailFetchPrepare {
  return async (query, previous) => {
    const invalid = { ok: false as const, reason: previous ? "view_changed" as const : "unsupported" as const };
    try {
      const authorized = await authorize(query);
      if (authorized === "authorization_changed") return { ok: false, reason: "authorization_changed" };
      if (!authorized) return invalid;
      if (previous && previous.authorization !== authorized.authorization) {
        return { ok: false, reason: "authorization_changed" };
      }
      const { view } = authorized;
      const { connectionId, sourceName } = view.executionSource;
      const config = await readFrozenDetailSource(connectionId, sourceName);
      const identity = await resolveCanonicalSourceKey(connectionId, sourceName, { sourceMap: view.sourceMap });
      if (!config || !identity) return invalid;
      const connection = (await readConnections(view.projectRoot)).find(({ id }) => id === connectionId);
      if (!connection) return invalid;
      // Frozen full-detail support remains external-catalog only. The default
      // schema is not a restriction on an exact enabled, authorized source.
      const source = resolveFrozenExternalSource(connection, identity.physicalTable);
      if (!source || source[1].toLowerCase() !== identity.schema.toLowerCase()) return invalid;
      const physical = source.map(quoteHiveIdentifier).join(".");
      const read = (sql: string, maxRows: number) => {
        if (!authorized.leaseCurrent()) throw new Error("Authorization changed");
        return readDorisDetailRows(view.projectRoot, connectionId, sql, maxRows);
      };
      const catalogData = await read(`SHOW CREATE CATALOG ${quoteHiveIdentifier(source[0])}`, 1);
      if (!("rows" in catalogData) || catalogData.rows.length !== 1) return invalid;
      const catalog = catalogData.rows[0].find((field) => typeof field === "string" && field.includes("PROPERTIES"));
      const tableData = await read(`SHOW CREATE TABLE ${physical}`, 1);
      if (typeof catalog !== "string" || property(catalog, "type") !== "hms"
        || property(catalog, "hive.metastore.uris") !== config.metastoreUri
        || property(catalog, "fs.defaultFS") !== `hdfs://${config.hdfsAuthority}`
        || property(catalog, "hadoop.username") !== config.reader
        || property(catalog, "file.meta.cache.ttl-second") !== "0"
        || !("rows" in tableData) || tableData.rows.length !== 1) return invalid;
      const ddl = tableData.rows[0].find((field) => typeof field === "string" && field.includes("CREATE"));
      const formatClasses = config.format === "orc"
        ? [/OrcSerde/i, /OrcInputFormat/i, /OrcOutputFormat/i]
        : [/ParquetHiveSerDe/i, /MapredParquetInputFormat/i, /MapredParquetOutputFormat/i];
      if (typeof ddl !== "string" || !formatClasses.every((pattern) => pattern.test(ddl))) return invalid;
      const profile = parseDorisDdlPartitionProfile(ddl);
      if (profile.status !== "partitioned" || profile.keys.length !== 1 || profile.keys[0].name !== config.partitionKey) return invalid;

      const columns = await publishedPlainDetailColumns(view);
      if (!columns) return invalid;
      const grain = await resolvePublishedDetailGrain(view, connectionId, sourceName);
      if (grain.status !== "ok") return invalid;
      const filters = bindFrozenDetailFilters({
        source: sourceName, columns, partitionKey: config.partitionKey, filters: query.filters, forced: authorized.forced
      });
      if (!filters) return invalid;
      const selection = query.dimensions.map(({ field }) => ({
        responseField: field,
        name: field.startsWith(`${sourceName}.`) ? field.slice(sourceName.length + 1) : ""
      }));
      const orderFields = config.pagingMode === "frozen_ordinal"
        ? [...columns] : [...new Set([config.partitionKey, ...grain.columns])];
      if (selection.some(({ name }) => !columns.has(name)) || orderFields.some((name) => !columns.has(name))) return invalid;
      if (config.pagingMode === "frozen_ordinal") {
        // Ordering by hidden values is not an authorization escape. Require
        // the same principal's field/exposure checks for the entire row.
        const completeRow = await authorize({ ...query,
          dimensions: orderFields.map((name) => ({ field: `${sourceName}.${name}` })) });
        if (!completeRow || completeRow === "authorization_changed"
          || completeRow.authorization !== authorized.authorization
          || completeRow.view.proof.servingGenerationId !== view.proof.servingGenerationId
          || !completeRow.leaseCurrent()) return { ok: false, reason: "authorization_changed" };
      }

      const hs = await readHiveConnections(view.projectRoot);
      const metadata = hs.ok && hs.value.connections.find(({ id }) => id === config.hs2ConnectionId);
      if (!metadata || !metadata.enabledTables.includes(`${source[1]}.${source[2]}`)) return invalid;
      const runtime = await hiveWorkerConnection(view.projectRoot, metadata);
      if (!runtime) return invalid;
      const worker = bindHs2Connection(getManagedHs2Worker(), runtime);
      const readMetadata = async (sql: string) => {
        const result = await worker.execute({ sql, deadlineMs: 8000, maxRows: 256, connectionId: metadata.id, correlationId: randomUUID() });
        if (!result.ok || result.value.truncated || result.value.terminalState !== "completed") throw new Error("Hive metadata unavailable");
        return result.value.rows.map((row) => Object.values(row));
      };
      const metastore = await readMetadata("SET hive.metastore.uris");
      if (!metastore.some((row) => row.includes(`hive.metastore.uris=${config.metastoreUri}`))) return invalid;
      const partitions = filters.partitions.length
        ? config.partitions.filter((partition) => filters.partitions.includes(partition.value)) : config.partitions;
      if (filters.partitions.length && partitions.length !== filters.partitions.length) return invalid;
      const probe = {
        ...createFrozenWebHdfs(config),
        location: async (value: string) => {
          const description = await readMetadata(`DESCRIBE FORMATTED ${physical.split(".").slice(1).join(".")}
            PARTITION (${quoteHiveIdentifier(config.partitionKey)}='${value}')`);
          const rows = description.filter((row) => typeof row[0] === "string" && row[0].trim().replace(/:$/, "") === "Location");
          return rows.length === 1 && typeof rows[0][1] === "string" ? rows[0][1].trim() : null;
        }
      };
      const sourceProof = await verifyFrozenPartitionView({ reader: config.reader, source, partitions, probe, format: config.format });
      if (!sourceProof || (await detailGrainViewIsCurrent(view)) !== "current") return invalid;

      const desc = await read(`DESC ${physical}`, 4096);
      if (!("rows" in desc)) return invalid;
      const typedColumns: DetailOrderColumn[] = [];
      for (const name of orderFields) {
        const row = desc.rows.find((item) => item[0] === name);
        if (!row || typeof row[1] !== "string" || typeof row[2] !== "string") return invalid;
        typedColumns.push({ name, type: row[1], nullable: row[2].toLowerCase() !== "no" });
      }
      const version = createHash("sha256").update(stableJson([sourceProof, tableData.rows, catalog,
        view.proof.servingGenerationId, typedColumns,
        // Preserve existing Parquet/keyset bindings across an image upgrade.
        ...(config.pagingMode === "frozen_ordinal" ? [{ pagingMode: config.pagingMode }] : [])])).digest("hex");
      if (previous && previous.view !== version) return invalid;
      if (config.pagingMode === "frozen_ordinal") {
        const page = buildFrozenOrdinalPageReader({ source, predicate: filters.predicate, selection, orderColumns: typedColumns, query: read });
        if (!page || !authorized.leaseCurrent()) return invalid;
        return { ok: true, prepared: {
          authorization: authorized.authorization, view: version, batchSize: authorized.batchSize, read: page
        } };
      }
      const scope = filters.partitionPredicate;
      const cacheKey = stableJson([version, scope]);
      let qualification = qualificationCache.get(cacheKey) ?? null;
      if (!qualification) {
        qualification = await qualifyFrozenDetailKey({
          view: version, scope, source, partitionPredicate: scope, orderColumns: typedColumns,
          query: async (sql) => {
            const result = await read(sql, 1);
            return "rows" in result ? { rows: result.rows, truncated: false } : { rows: [], truncated: true };
          }
        });
        if (qualification) {
          if (qualificationCache.size >= 128) qualificationCache.delete(qualificationCache.keys().next().value!);
          qualificationCache.set(cacheKey, qualification);
        }
      }
      const qualified = acceptQualifiedDetailKey({ view: version, scope, orderColumns: typedColumns, qualification });
      if (!qualified) return { ok: false, reason: "unsupported" };
      const page = buildDetailPageReader({ source, predicate: filters.predicate, selection, orderColumns: qualified, query: read });
      if (!page || !authorized.leaseCurrent()) return invalid;
      return { ok: true, prepared: {
        authorization: authorized.authorization, view: version, batchSize: authorized.batchSize, read: page
      } };
    } catch {
      return invalid;
    }
  };
}
