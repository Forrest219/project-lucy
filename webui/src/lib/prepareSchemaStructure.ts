import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { ApiError, apiPost } from "./apiClient";
import { readSchemaTableRejection } from "../../shared/schema-table-rejection";
import { fetchCatalogSchemaManifest, uploadCatalogAsset, validateCatalogAsset } from "./catalog-assets";
import type {
  CatalogAssetValidateRequest,
  CatalogAssetValidateResponse,
  CatalogReloadRun,
  SourcesResponse
} from "./types";

export type SchemaStructureOpsStepRef = {
  table: string;
  opsStepId: string;
};

export type SchemaStructurePreview = {
  schema: string;
  readable: boolean;
  yaml: string;
  tableCount: number;
  columnCount: number;
  namesOnly?: boolean;
  opsStepId?: string;
  mapped: { number: number; string: number; time: number };
  downgraded: Array<{ table: string; column: string; rawType: string }>;
  /** Batch/schema-wide reads; see `server/schema-structure.ts`. */
  rejections?: Array<{ table: string; reason: string; message: string }>;
  /** Any request size (F03): tables left unread by the call budget; ask again. */
  deferred?: string[];
};

export type WriteManifestResult =
  | { status: "invalid"; message: string; validation: CatalogAssetValidateResponse }
  | { status: "exists" }
  | { status: "written"; tables: number; reloadStatus: string | undefined }
  | { status: "cancelled"; tablesWritten: number; totalTables: number };

/** REQ-0162：达到该表数启用分批写 Manifest。 */
export const MANIFEST_WRITE_CHUNK_THRESHOLD = 200;
/** REQ-0162：每批累积写入表数。 */
export const MANIFEST_WRITE_CHUNK_SIZE = 150;

export type WriteManifestChunkProgress = {
  writtenTables: number;
  totalTables: number;
  chunkIndex: number;
  chunkCount: number;
};

export function countReadyTables(
  sources: SourcesResponse | undefined,
  connectionId: string,
  schema: string
): number {
  if (!schema) return 0;
  return (sources?.tables ?? []).filter(
    (table) => table.conn === connectionId && table.schema === schema
  ).length;
}

export function manifestKnown(
  sources: SourcesResponse | undefined,
  connectionId: string,
  schema: string
): boolean {
  if (!schema) return false;
  const listed = (sources?.manifestSchemas ?? []).some(
    (item) => item.conn === connectionId && item.schema === schema
  );
  return listed || countReadyTables(sources, connectionId, schema) > 0;
}

export async function fetchSchemaStructure(
  connectionId: string,
  schema: string,
  tables?: string[],
  signal?: AbortSignal
): Promise<SchemaStructurePreview> {
  return apiPost<SchemaStructurePreview>(
    `/api/connections/${encodeURIComponent(connectionId)}/schema-structure`,
    tables?.length ? { schema, tables } : { schema },
    signal ? { signal } : undefined
  );
}

/** Same as `MAX_TABLES_PER_CALL` in `server/schema-structure-batch.ts`. */
const TABLES_PER_REQUEST = 50;
const REJECTION_LISTED_LIMIT = 10;

const REJECTION_REASON_TEXT: Record<string, string> = {
  ambiguous: "对应多张表",
  permission: "没有读取权限",
  timeout: "读取超时",
  too_wide: "字段数超过一次可读取的上限",
  too_large: "字段数超过一次可读取的上限",
  type_unsupported: "对象类型暂不支持接入",
  unknown: "对象状态暂无法确认，请稍后重试",
  // P1-34 §11 C6: single-table consecutive deferral
  deferred: "这次没有读完，请稍后重试。"
};

type TableRejection = { table: string; reason: string; message?: string; opsStepId?: string };

type RequestOpsStep = {
  tables: string[];
  opsStepId?: string;
};

function readOpsStepId(value: unknown): string | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const opsStepId = (value as { opsStepId?: unknown }).opsStepId;
  return typeof opsStepId === "string" && opsStepId ? opsStepId : undefined;
}

export function schemaStructureOpsStepId(error: unknown): string | undefined {
  return error instanceof ApiError ? readOpsStepId(error.detail) : undefined;
}

export function schemaStructureOpsStepRefs(error: unknown): SchemaStructureOpsStepRef[] {
  if (!(error instanceof ApiError)) return [];
  const value = (error.detail as { opsStepRefs?: unknown } | undefined)?.opsStepRefs;
  if (!Array.isArray(value)) return [];
  const refs: SchemaStructureOpsStepRef[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const table = (item as { table?: unknown }).table;
    const opsStepId = (item as { opsStepId?: unknown }).opsStepId;
    if (typeof table !== "string" || !table || typeof opsStepId !== "string" || !opsStepId || seen.has(table)) continue;
    seen.add(table);
    refs.push({ table, opsStepId });
  }
  return refs;
}

function readFailureMessage(failures: TableRejection[]): string {
  const listed = failures
    .slice(0, REJECTION_LISTED_LIMIT)
    .map((item) => `表「${item.table}」${REJECTION_REASON_TEXT[item.reason] ?? "没有读到字段"}`)
    .join("；");
  const rest = failures.length - REJECTION_LISTED_LIMIT;
  return `有 ${failures.length} 张表没有读到字段：${listed}${rest > 0 ? `；另有 ${rest} 张未列出` : ""}。`;
}

/**
 * Read columns for the checked tables in batches of up to 50 (P1-34 §11 C2–C6).
 * - C2: all-deferred with no rejections → halve batch size (min 1), not "no progress" error.
 * - C5: each table in a batch must appear in yaml OR rejections OR deferred; missing → error naming it.
 * - C6: single table deferred twice consecutively → record as failure "这次没有读完", continue rest.
 */
export async function readCheckedTableColumns(
  connectionId: string,
  schema: string,
  tables: string[],
  onProgress?: (done: number, total: number, table: string) => void,
  signal?: AbortSignal
): Promise<SchemaStructurePreview> {
  if (tables.length === 0) {
    throw new ApiError({ code: "BAD_REQUEST", message: "请至少选择一张表。" });
  }
  const entries: Record<string, unknown> = Object.create(null);
  const downgraded: SchemaStructurePreview["downgraded"] = [];
  const mapped = { number: 0, string: 0, time: 0 };
  const failures: TableRejection[] = [];
  const selected = [...new Set(tables)];
  let columnCount = 0;
  let done = 0;
  let pending = [...selected];
  // C2: adaptive batch size (halved on all-deferred, min 1).
  let batchSize = TABLES_PER_REQUEST;
  // C6: strikes map for single-table consecutive deferred.
  const strikes = new Map<string, number>();
  while (pending.length > 0) {
    if (signal?.aborted) {
      throw new ApiError({ code: "ABORTED", message: "已取消读取。" });
    }
    const batch = pending.slice(0, batchSize);
    const requestOpsStep: RequestOpsStep = { tables: batch };
    onProgress?.(done, selected.length, batch[0]!);
    if (signal?.aborted) {
      throw new ApiError({ code: "ABORTED", message: "已取消读取。" });
    }
    let part: SchemaStructurePreview;
    try {
      part = await fetchSchemaStructure(connectionId, schema, batch, signal);
      requestOpsStep.opsStepId = readOpsStepId(part);
    } catch (error) {
      if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) {
        throw new ApiError({ code: "ABORTED", message: "已取消读取。" });
      }
      requestOpsStep.opsStepId = error instanceof ApiError ? readOpsStepId(error.detail) : undefined;
      const rejection = error instanceof ApiError && error.code === "READ_FAILED"
        ? readSchemaTableRejection((error.detail as { tableRejection?: unknown } | undefined)?.tableRejection)
        : undefined;
      if (batch.length !== 1 || !rejection || rejection.table !== batch[0]) throw error;
      failures.push({ ...rejection, opsStepId: requestOpsStep.opsStepId });
      strikes.delete(batch[0]);
      pending = pending.slice(1);
      done += 1;
      continue;
    }
    if (part.namesOnly) {
      throw new ApiError({ code: "READ_FAILED", message: `读取表「${batch[0]}」的字段失败。` });
    }
    const deferred = part.deferred ?? [];
    const rejections = part.rejections ?? [];
    const readTables = tablesMapping(part.yaml);
    const failResponse = (name: string): never => {
      throw new ApiError({ code: "READ_FAILED", message: `读取表「${name}」的字段失败。` });
    };
    if (!Array.isArray(deferred) || !Array.isArray(rejections)) failResponse(batch[0]);
    const batchKeyByRequested = new Map<string, string>();
    for (const name of batch) {
      const yamlKey = matchManifestTableKey(name, readTables);
      if (yamlKey) batchKeyByRequested.set(name, yamlKey);
    }
    const outcomes = new Map<string, number>();
    for (const name of [
      ...Object.keys(readTables), ...deferred, ...rejections.map((r) => r?.table)
    ]) {
      if (typeof name !== "string") failResponse(batch[0]);
      const matchesBatch =
        batch.includes(name)
        || [...batchKeyByRequested.entries()].some(([requested, key]) => key === name || requested === name);
      if (!matchesBatch) failResponse(batch[0]);
      const outcomeName =
        batch.includes(name)
          ? name
          : ([...batchKeyByRequested.entries()].find(([, key]) => key === name)?.[0] ?? name);
      outcomes.set(outcomeName, (outcomes.get(outcomeName) ?? 0) + 1);
    }
    // A response is a partition, not merely a list that mentions every table.
    for (const name of batch) {
      if (!outcomes.has(name)) {
        throw new ApiError({
          code: "READ_FAILED",
          message: `服务端没有返回表「${name}」的读取结果，读取终止。`
        });
      }
      if (outcomes.get(name) !== 1) failResponse(name);
      const yamlKey = batchKeyByRequested.get(name);
      if (yamlKey) {
        const columns = (readTables[yamlKey] as { columns?: unknown } | null)?.columns;
        if (!columns || typeof columns !== "object" || Object.keys(columns).length === 0) failResponse(name);
      }
    }
    // C6: handle consecutive deferral for single-table batches.
    const deferredSet = new Set(deferred);
    const dropped: string[] = [];
    for (const t of deferred) {
      if (batch.length === 1) {
        // Single-table: increment strike counter.
        const count = (strikes.get(t) ?? 0) + 1;
        strikes.set(t, count);
        if (count >= 2) {
          // C6: two consecutive deferred → record as failure, stop retrying this table.
          failures.push({
            table: t,
            reason: "deferred",
            message: `表「${t}」这次没有读完，请稍后重试。`,
            opsStepId: requestOpsStep.opsStepId
          });
          dropped.push(t);
          deferredSet.delete(t);
        }
      } else {
        strikes.delete(t); // reset strike on non-singleton batch
      }
    }
    // C2: if all-deferred with no rejections, halve batch size.
    if (deferred.length === batch.length && batch.length > 1) {
      batchSize = Math.ceil(batch.length / 2);
    }
    // Terminals reduce pending; otherwise batch size shrinks, or a singleton consumes one
    // of two deferrals. This bounds retries without imposing a global request-count cap.
    // Accumulate results for tables that were actually read (YAML keyed by sourceName).
    for (const name of batch) {
      if (!deferredSet.has(name) && !rejections.some((r) => r.table === name) && !dropped.includes(name)) {
        const yamlKey = batchKeyByRequested.get(name) ?? name;
        if (Object.prototype.hasOwnProperty.call(readTables, yamlKey)) entries[yamlKey] = readTables[yamlKey];
      }
    }
    failures.push(...rejections.map((rejection) => ({
      ...rejection,
      opsStepId: requestOpsStep.tables.includes(rejection.table) ? requestOpsStep.opsStepId : undefined
    })));
    downgraded.push(...part.downgraded);
    mapped.number += part.mapped.number;
    mapped.string += part.mapped.string;
    mapped.time += part.mapped.time;
    columnCount += part.columnCount;
    done += batch.length - deferredSet.size;
    // Next pending: deferred (minus dropped) first, then remaining unread tables.
    pending = [...deferredSet, ...pending.slice(batch.length)];
  }
  onProgress?.(done, selected.length, selected.at(-1)!);
  const result: SchemaStructurePreview = {
    schema,
    readable: downgraded.length === 0,
    yaml: stringifyYaml({ tables: entries }),
    tableCount: Object.keys(entries).length,
    columnCount,
    namesOnly: false,
    mapped,
    downgraded
  };
  if (failures.length > 0) {
    const opsStepRefs: SchemaStructureOpsStepRef[] = [];
    const seen = new Set<string>();
    for (const failure of failures) {
      if (!failure.opsStepId || seen.has(failure.table)) continue;
      seen.add(failure.table);
      opsStepRefs.push({ table: failure.table, opsStepId: failure.opsStepId });
    }
    throw new ApiError(
      { code: "READ_FAILED", message: readFailureMessage(failures), detail: { opsStepRefs } },
      { partial: result }
    );
  }
  return result;
}

export async function fetchExistingSchemaManifest(
  connectionId: string,
  schema: string
): Promise<string> {
  const asset = await fetchCatalogSchemaManifest(connectionId, schema);
  return asset.content;
}

function tablesMapping(yaml: string): Record<string, unknown> {
  const doc = parseYaml(yaml);
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return {};
  const tables = (doc as Record<string, unknown>).tables;
  if (!tables || typeof tables !== "object" || Array.isArray(tables)) return {};
  return tables as Record<string, unknown>;
}

function barePhysicalFromQualified(tableField: string): string {
  const trimmed = tableField.trim();
  const dot = trimmed.lastIndexOf(".");
  return dot >= 0 ? trimmed.slice(dot + 1) : trimmed;
}

/** Map a requested batch name (sourceName or physical) to the YAML source key. */
export function matchManifestTableKey(
  requested: string,
  readTables: Record<string, unknown>
): string | undefined {
  if (Object.prototype.hasOwnProperty.call(readTables, requested)) return requested;
  for (const [key, def] of Object.entries(readTables)) {
    if (!def || typeof def !== "object" || Array.isArray(def)) continue;
    const qualified = (def as { table?: unknown }).table;
    if (typeof qualified !== "string" || !qualified) continue;
    if (qualified === requested || barePhysicalFromQualified(qualified) === requested) return key;
  }
  return undefined;
}

export type ManifestTableIdentity = { sourceName: string; physical: string; qualified: string };

/** Dual identity from Schema Manifest YAML: sourceName key + physical `table:` field. */
export function manifestTableIdentities(yaml: string): ManifestTableIdentity[] {
  const identities: ManifestTableIdentity[] = [];
  for (const [sourceName, def] of Object.entries(tablesMapping(yaml))) {
    if (!def || typeof def !== "object" || Array.isArray(def)) continue;
    const qualified = (def as { table?: unknown }).table;
    if (typeof qualified !== "string" || !qualified.trim()) continue;
    identities.push({
      sourceName,
      qualified: qualified.trim(),
      physical: barePhysicalFromQualified(qualified)
    });
  }
  return identities;
}

export function manifestTableNames(yaml: string): string[] {
  return Object.keys(tablesMapping(yaml)).sort();
}

export function newTablesFromGenerated(existingYaml: string, generatedYaml: string): string[] {
  const existing = new Set(manifestTableNames(existingYaml));
  return manifestTableNames(generatedYaml).filter((name) => !existing.has(name));
}

/** Keep every existing table entry; append only selected tables from the database scan. */
export function mergeManifestTables(
  existingYaml: string,
  generatedYaml: string,
  addTables: string[]
): string {
  const existingDoc = parseYaml(existingYaml);
  const root =
    existingDoc && typeof existingDoc === "object" && !Array.isArray(existingDoc)
      ? { ...(existingDoc as Record<string, unknown>) }
      : {};
  const existingTables = tablesMapping(existingYaml);
  const generatedTables = tablesMapping(generatedYaml);
  const nextTables = { ...existingTables };
  for (const name of addTables) {
    if (!Object.prototype.hasOwnProperty.call(generatedTables, name)) continue;
    if (Object.prototype.hasOwnProperty.call(existingTables, name)) continue;
    nextTables[name] = generatedTables[name];
  }
  root.tables = nextTables;
  return stringifyYaml(root);
}

function manifestRequest(connectionId: string, schema: string, yaml: string): CatalogAssetValidateRequest {
  return {
    connectionId,
    schema,
    assetKind: "schema_manifest",
    filename: `${schema}.yaml`,
    content: yaml
  };
}

export async function writeMinimalManifest(
  connectionId: string,
  schema: string,
  yaml: string,
  options: {
    confirmOverwrite?: boolean;
    deferCatalogReload?: boolean;
  } = {}
): Promise<WriteManifestResult> {
  const request = manifestRequest(connectionId, schema, yaml);
  const checked = await validateCatalogAsset(request);
  if (!checked.valid) {
    return {
      status: "invalid",
      message: checked.errors[0]?.message || "生成结果未通过校验。",
      validation: checked
    };
  }
  if (checked.exists && options.confirmOverwrite !== true) return { status: "exists" };
  try {
    const uploaded = await uploadCatalogAsset({
      ...request,
      ...(options.confirmOverwrite === true ? { confirmOverwrite: true } : {}),
      ...(options.deferCatalogReload === true ? { deferCatalogReload: true } : {})
    });
    return {
      status: "written",
      tables: uploaded.validation.tables,
      reloadStatus: uploaded.reload?.status
    };
  } catch (err) {
    if (err instanceof ApiError && err.code === "TARGET_EXISTS") return { status: "exists" };
    throw err;
  }
}

/**
 * REQ-0162：大 Manifest 按批累积上传；中间批 `deferCatalogReload`，末批才 reload。
 * 表数低于 {@link MANIFEST_WRITE_CHUNK_THRESHOLD} 时退回单次 {@link writeMinimalManifest}。
 */
export async function writeManifestInChunks(
  connectionId: string,
  schema: string,
  yaml: string,
  options: {
    confirmOverwrite?: boolean;
    signal?: AbortSignal;
    onProgress?: (progress: WriteManifestChunkProgress) => void;
  } = {}
): Promise<WriteManifestResult> {
  const names = manifestTableNames(yaml);
  if (names.length < MANIFEST_WRITE_CHUNK_THRESHOLD) {
    return writeMinimalManifest(connectionId, schema, yaml, {
      confirmOverwrite: options.confirmOverwrite
    });
  }

  const existingDoc = parseYaml(yaml);
  const rootBase =
    existingDoc && typeof existingDoc === "object" && !Array.isArray(existingDoc)
      ? { ...(existingDoc as Record<string, unknown>) }
      : {};
  const mapping = tablesMapping(yaml);
  const chunkCount = Math.ceil(names.length / MANIFEST_WRITE_CHUNK_SIZE);
  const accumulated: Record<string, unknown> = {};
  let lastResult: WriteManifestResult | null = null;

  for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex += 1) {
    if (options.signal?.aborted) {
      return {
        status: "cancelled",
        tablesWritten: Object.keys(accumulated).length,
        totalTables: names.length
      };
    }
    const start = chunkIndex * MANIFEST_WRITE_CHUNK_SIZE;
    const slice = names.slice(start, start + MANIFEST_WRITE_CHUNK_SIZE);
    for (const name of slice) {
      if (Object.prototype.hasOwnProperty.call(mapping, name)) {
        accumulated[name] = mapping[name];
      }
    }
    const chunkYaml = stringifyYaml({ ...rootBase, tables: { ...accumulated } });
    const isLast = chunkIndex === chunkCount - 1;
    const isFirst = chunkIndex === 0;
    const result = await writeMinimalManifest(connectionId, schema, chunkYaml, {
      confirmOverwrite: isFirst ? options.confirmOverwrite === true : true,
      deferCatalogReload: !isLast
    });
    if (result.status === "invalid" || result.status === "exists") return result;
    lastResult = result;
    options.onProgress?.({
      writtenTables: Object.keys(accumulated).length,
      totalTables: names.length,
      chunkIndex: chunkIndex + 1,
      chunkCount
    });
  }

  return lastResult ?? { status: "written", tables: 0, reloadStatus: undefined };
}

export async function reloadPreparedCatalog(
  connectionId: string,
  schema: string
): Promise<CatalogReloadRun> {
  return apiPost<CatalogReloadRun>("/api/catalog/reload", { connectionId, schema });
}
