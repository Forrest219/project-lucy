import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { peekResidentCatalogYaml, readCatalogYaml } from "./catalog-yaml-cache";
import {
  OFF_THREAD_YAML_THRESHOLD_BYTES,
  parseManifestOffMainThread,
  shouldOffloadYamlParse,
  terminateIdleYamlParseWorker
} from "./yaml-parse-async";
import { stringifySafe } from "./yaml-safe";
import { safeWrite } from "./fs-safe";
import { loadContentPaths } from "./paths";
import { bumpDisplayGeneration } from "./display-generation";

// Mirrors webui/src/lib/types.ts CatalogReloadRun. Keeping a local copy avoids a
// server→src cycle just for the JSON shape. Fields must stay in lock-step.
/** `deferred` = Manifest 已写入但本请求跳过 catalog reload（REQ-0162 中间批）。 */
export type CatalogReloadStatus = "success" | "failed" | "deferred";

export type CatalogReloadWarning = {
  code:
    | "SCHEMA_MANIFEST_MISSING"
    | "SCHEMA_MANIFEST_EMPTY"
    | "ENABLED_TABLE_NOT_SCANNED"
    | "MANIFEST_PARSE_FAILED";
  connectionId: string;
  schema?: string;
  table?: string;
  filePath?: string;
  message: string;
};

export type CatalogReloadRun = {
  id: string;
  status: CatalogReloadStatus;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  requestedConnectionId?: string;
  requestedSchema?: string;
  connections: number;
  // Concrete list of connections the run inspected. Required for accurate
  // `lastByConnection` mapping on global reloads, where the run covers every
  // connection but `requestedConnectionId` is undefined.
  connectionIds: string[];
  configuredSchemas: number;
  manifestSchemas: number;
  tables: number;
  enabledTables: number;
  warnings: CatalogReloadWarning[];
  source: "static-yaml";
  deprecatedIngestAlias?: boolean;
};

export type CatalogReloadsResponse = {
  runs: CatalogReloadRun[];
  last: CatalogReloadRun | null;
  lastByConnection: Record<string, CatalogReloadRun>;
};

export type ReloadCatalogInput = {
  connectionId?: string;
  schema?: string;
  deprecatedIngestAlias?: boolean;
};

export class CatalogReloadConnectionNotFoundError extends Error {
  code = "CONNECTION_NOT_FOUND";
  statusCode = 404;

  constructor(connectionId: string) {
    super(`Connection '${connectionId}' not found in ktx.yaml`);
    this.name = "CatalogReloadConnectionNotFoundError";
  }
}

const REL_PATH = ".ktx-ui/catalog-reloads.json";
const MAX_RUNS = 20;

type CatalogReloadsFile = {
  version: 1;
  runs: CatalogReloadRun[];
  lastByConnection?: Record<string, CatalogReloadRun>;
};

function emptyFile(): CatalogReloadsFile {
  return { version: 1, runs: [] };
}

function emptyResponse(): CatalogReloadsResponse {
  return { runs: [], last: null, lastByConnection: {} };
}

function normalize(value: unknown): CatalogReloadsFile {
  if (!value || typeof value !== "object") return emptyFile();
  const record = value as { version?: unknown; runs?: unknown; lastByConnection?: unknown };
  const runs = Array.isArray(record.runs) ? (record.runs as CatalogReloadRun[]) : [];
  const cleaned: CatalogReloadRun[] = runs
    .filter((item): item is CatalogReloadRun => Boolean(item) && typeof item === "object")
    .map((item) => ({ ...item }));

  // Persisted map is optional; old sidecars predate the field and still
  // work because the read path can rebuild lastByConnection from `runs`.
  let lastByConnection: Record<string, CatalogReloadRun> | undefined;
  if (record.lastByConnection && typeof record.lastByConnection === "object") {
    const rawMap = record.lastByConnection as Record<string, unknown>;
    const cloned: Record<string, CatalogReloadRun> = {};
    for (const [connId, raw] of Object.entries(rawMap)) {
      if (raw && typeof raw === "object") {
        cloned[connId] = { ...(raw as CatalogReloadRun) };
      }
    }
    lastByConnection = cloned;
  }

  const out: CatalogReloadsFile = { version: 1, runs: cleaned };
  if (lastByConnection) out.lastByConnection = lastByConnection;
  return out;
}

function pad2(value: number): string {
  return value.toString().padStart(2, "0");
}

function pad3(value: number): string {
  return value.toString().padStart(3, "0");
}

function formatTimestamp(date: Date): string {
  return (
    `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}_` +
    `${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}_${pad3(date.getMilliseconds())}`
  );
}

function buildLastByConnection(
  runs: CatalogReloadRun[],
  base: Record<string, CatalogReloadRun> | null = null
): Record<string, CatalogReloadRun> {
  const out: Record<string, CatalogReloadRun> = base ? { ...base } : {};
  // Runs are stored oldest-first; iterate in reverse so the most recent run
  // for a connection wins. For connection-targeted runs we use
  // `requestedConnectionId`; for global runs we use the `connectionIds` list
  // captured when the run was recorded.
  //
  // When `base` carries entries for connections whose most recent reload
  // has already been truncated out of `runs`, those entries must survive.
  // We only overlay a run when its `startedAt` is greater than or equal to
  // the existing entry's `startedAt` — otherwise the persisted entry is
  // the newest known record for that connection and we leave it alone.
  for (let i = runs.length - 1; i >= 0; i -= 1) {
    const run = runs[i];
    if (!run) continue;
    const coveredConnIds = run.requestedConnectionId
      ? [run.requestedConnectionId]
      : run.connectionIds;
    for (const connId of coveredConnIds) {
      const existing = out[connId];
      if (!existing || run.startedAt >= existing.startedAt) {
        out[connId] = run;
      }
    }
  }
  return out;
}

function buildResponse(
  runs: CatalogReloadRun[],
  base: Record<string, CatalogReloadRun> | null = null
): CatalogReloadsResponse {
  return {
    runs,
    last: runs.length > 0 ? runs[runs.length - 1] ?? null : null,
    lastByConnection: buildLastByConnection(runs, base)
  };
}

export async function readCatalogReloads(projectRoot: string): Promise<CatalogReloadsResponse> {
  try {
    const text = await readFile(path.join(projectRoot, REL_PATH), "utf8");
    const file = normalize(JSON.parse(text) as unknown);
    return buildResponse(file.runs, file.lastByConnection ?? null);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return emptyResponse();
    }
    throw error;
  }
}

export async function appendCatalogReload(
  projectRoot: string,
  run: CatalogReloadRun
): Promise<CatalogReloadsResponse> {
  const current = await readCatalogReloads(projectRoot);
  const nextRuns: CatalogReloadRun[] = [...current.runs, run].slice(-MAX_RUNS);
  // Overlay the persisted map for the connections THIS run covers so that
  // other connections' mapping entries (whose most recent reload may have
  // already been truncated out of `runs`) survive untouched.
  const nextMap: Record<string, CatalogReloadRun> = { ...current.lastByConnection };
  const coveredConnIds = run.requestedConnectionId
    ? [run.requestedConnectionId]
    : run.connectionIds;
  for (const connId of coveredConnIds) {
    nextMap[connId] = run;
  }
  const file: CatalogReloadsFile = { version: 1, runs: nextRuns, lastByConnection: nextMap };
  const paths = await loadContentPaths();
  await safeWrite(paths, projectRoot, REL_PATH, `${JSON.stringify(file, null, 2)}\n`);
  return buildResponse(nextRuns, nextMap);
}

type ProjectConfig = {
  connections: Record<string, {
    schemas: string[];
    enabled_tables: string[];
  }>;
};

type ManifestEntry = {
  schema: string;
  filePath: string;
  tables: string[];
  parseFailed: boolean;
};

async function readProjectConfig(projectRoot: string): Promise<ProjectConfig> {
  const doc = await readCatalogYaml(path.join(projectRoot, "ktx.yaml"));
  if (!doc || typeof doc !== "object") {
    return { connections: {} };
  }
  const root = doc as { connections?: unknown };
  const conns = (root.connections && typeof root.connections === "object"
    ? root.connections
    : {}) as Record<string, unknown>;

  const out: ProjectConfig["connections"] = {};
  for (const [id, raw] of Object.entries(conns)) {
    const rec = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const schemas = Array.isArray(rec.schemas)
      ? rec.schemas.filter((value): value is string => typeof value === "string")
      : [];
    const enabled_tables = Array.isArray(rec.enabled_tables)
      ? rec.enabled_tables.filter((value): value is string => typeof value === "string")
      : [];
    out[id] = { schemas, enabled_tables };
  }
  return { connections: out };
}

/**
 * REQ-0171 D171-06 (SC-08) — cold-start friendly manifest scan helpers.
 *
 * The scan yields to the event loop on a wall-clock budget so a 10k-table
 * catalog never blocks the loop for the whole reload, and it never retains the
 * full per-column YAML AST of a cold manifest (only `{ tables }` is needed).
 */
const REFRESH_YIELD_BUDGET_MS = 15;

function createYielder(budgetMs = REFRESH_YIELD_BUDGET_MS): () => Promise<void> {
  let last = performance.now();
  return async () => {
    if (performance.now() - last < budgetMs) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
    last = performance.now();
  };
}

type ManifestScanResult = { tables: string[]; parseFailed: boolean };

async function physicalTablesFromDoc(parsed: unknown, schema: string, yieldIfDue: () => Promise<void>): Promise<string[]> {
  const doc = (parsed && typeof parsed === "object" ? parsed : {}) as { tables?: unknown };
  const tables = doc.tables && typeof doc.tables === "object" ? (doc.tables as Record<string, unknown>) : {};
  const physical: string[] = [];
  for (const [sourceName, value] of Object.entries(tables)) {
    await yieldIfDue();
    if (!value || typeof value !== "object") continue;
    const tableDef = value as Record<string, unknown>;
    if (typeof tableDef.table === "string" && tableDef.table.trim()) {
      physical.push(tableDef.table.trim());
    } else {
      physical.push(`${schema}.${sourceName}`);
    }
  }
  return physical;
}

/**
 * Large cold manifest: extract only the table names in the YAML Worker and keep
 * nothing resident. Same result as the full-AST path, except that a non-object
 * table value (malformed manifest) is counted like an object without `table`.
 */
async function physicalTablesOffMainThread(text: string, schema: string, yieldIfDue: () => Promise<void>): Promise<ManifestScanResult> {
  let outcome: Awaited<ReturnType<typeof parseManifestOffMainThread>>;
  try {
    outcome = await parseManifestOffMainThread(text);
  } catch {
    return { tables: [], parseFailed: true };
  }
  if (outcome.status === "yaml_error") return { tables: [], parseFailed: true };
  if (outcome.status !== "ok" && outcome.status !== "invalid_tables") return { tables: [], parseFailed: false };
  const physical: string[] = [];
  if (Array.isArray(outcome.reloadTableSpecs)) {
    for (const [sourceName, explicit] of outcome.reloadTableSpecs) {
      await yieldIfDue();
      physical.push(explicit ?? `${schema}.${sourceName}`);
    }
    return { tables: physical, parseFailed: false };
  }
  if (outcome.status !== "ok") return { tables: [], parseFailed: false };
  const sourceNames = outcome.objectTableNames ?? outcome.tableNames;
  for (const sourceName of sourceNames) {
    await yieldIfDue();
    const entry = Object.prototype.hasOwnProperty.call(outcome.tableEntries, sourceName)
      ? outcome.tableEntries[sourceName]
      : undefined;
    physical.push(entry && entry.table.trim() ? entry.table.trim() : `${schema}.${sourceName}`);
  }
  return { tables: physical, parseFailed: false };
}

async function readManifestTables(
  absPath: string,
  schema: string,
  size: number,
  yieldIfDue: () => Promise<void>
): Promise<ManifestScanResult> {
  const resident = await peekResidentCatalogYaml(absPath);
  if (resident) return { tables: await physicalTablesFromDoc(resident.value, schema, yieldIfDue), parseFailed: false };
  if (size >= OFF_THREAD_YAML_THRESHOLD_BYTES) {
    let text: string | null = null;
    try {
      text = await readFile(absPath, "utf8");
    } catch {
      return { tables: [], parseFailed: true };
    }
    if (shouldOffloadYamlParse(text)) return physicalTablesOffMainThread(text, schema, yieldIfDue);
  }
  let parsed: unknown;
  try {
    parsed = await readCatalogYaml(absPath);
  } catch {
    return { tables: [], parseFailed: true };
  }
  return { tables: await physicalTablesFromDoc(parsed, schema, yieldIfDue), parseFailed: false };
}

/**
 * Visits the connection's manifests one at a time in stable schema order so
 * only one manifest's table list is alive at once. Manifests outside the
 * requested schema scope are skipped before any read/parse.
 */
async function scanManifests(
  connId: string,
  scopeSchemas: Set<string> | null,
  yieldIfDue: () => Promise<void>,
  visit: (manifest: ManifestEntry) => void
): Promise<void> {
  const paths = await loadContentPaths();
  const dir = path.join(paths.semanticLayer, connId, "_schema");
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".yaml"))
    .map((entry) => ({ name: entry.name, schema: entry.name.replace(/\.yaml$/, "") }))
    .filter((file) => !scopeSchemas || scopeSchemas.has(file.schema));
  // Stable, predictable order so test assertions are deterministic.
  files.sort((a, b) => a.schema.localeCompare(b.schema));
  for (const { name, schema } of files) {
    await yieldIfDue();
    const absPath = path.join(dir, name);
    const filePath = path.posix.join("semantic-layer", connId, "_schema", name);
    const fileInfo = await stat(absPath).catch(() => null);
    if (!fileInfo || fileInfo.size === 0) {
      visit({ schema, filePath, tables: [], parseFailed: true });
      continue;
    }
    const scanned = await readManifestTables(absPath, schema, fileInfo.size, yieldIfDue);
    visit({ schema, filePath, ...scanned });
  }
}

export async function reloadCatalog(
  projectRoot: string,
  input: ReloadCatalogInput = {}
): Promise<CatalogReloadRun> {
  try {
    return await reloadCatalogUnnotified(projectRoot, input);
  } finally {
    // Spec 174 §3.2 — an explicit catalog reload invalidates catalog-derived display data.
    bumpDisplayGeneration(["D", "P"]);
    // REQ-0171 D171-06 — free the idle YAML Worker isolate before the next heavy cold-start phase.
    await terminateIdleYamlParseWorker().catch(() => undefined);
  }
}

async function reloadCatalogUnnotified(
  projectRoot: string,
  input: ReloadCatalogInput
): Promise<CatalogReloadRun> {
  const startedAt = new Date();
  const manifestWarnings: CatalogReloadWarning[] = [];
  const configWarnings: CatalogReloadWarning[] = [];

  const config = await readProjectConfig(projectRoot);
  const configConnIds = Object.keys(config.connections);
  if (input.connectionId && !config.connections[input.connectionId]) {
    throw new CatalogReloadConnectionNotFoundError(input.connectionId);
  }
  const targetConnIds = input.connectionId ? [input.connectionId] : configConnIds;
  const scopeSchemas = input.schema ? new Set([input.schema]) : null;
  const yieldIfDue = createYielder();

  // Counters: prefer the connection filter when present, otherwise aggregate.
  // One connection at a time: its table/schema sets are dropped before the next
  // connection starts. Manifest warnings for every connection precede the
  // config-derived warnings, as before.
  let configuredSchemas = 0;
  let manifestSchemas = 0;
  let tables = 0;
  let enabledTables = 0;
  for (const connId of targetConnIds) {
    await new Promise<void>((resolve) => setImmediate(resolve));
    const tableSet = new Set<string>();
    const schemaSet = new Set<string>();
    await scanManifests(connId, scopeSchemas, yieldIfDue, (m) => {
      schemaSet.add(m.schema);
      for (const table of m.tables) tableSet.add(table);
      if (m.parseFailed) {
        manifestWarnings.push({
          code: "MANIFEST_PARSE_FAILED",
          connectionId: connId,
          schema: m.schema,
          filePath: m.filePath,
          message: `无法解析 ${m.filePath}，已跳过该 schema 的表清单。`
        });
      } else if (m.tables.length === 0) {
        manifestWarnings.push({
          code: "SCHEMA_MANIFEST_EMPTY",
          connectionId: connId,
          schema: m.schema,
          filePath: m.filePath,
          message: `${m.schema} 的 manifest 存在但未声明任何表。`
        });
      }
    });

    const cfg = config.connections[connId];
    if (!cfg) continue;
    const enabledSet = new Set(cfg.enabled_tables);
    const derivedFromEnabled = enabledSet.size > 0 ? new Set<string>() : null;
    if (derivedFromEnabled) {
      for (const et of enabledSet) {
        const [schema] = et.split(".");
        if (schema) derivedFromEnabled!.add(schema);
      }
    }
    const explicitSchemas = new Set(cfg.schemas);
    const combined = derivedFromEnabled
      ? new Set<string>([...explicitSchemas, ...derivedFromEnabled])
      : explicitSchemas;
    const scopedConfiguredSchemas = scopeSchemas
      ? new Set([...combined].filter((schema) => scopeSchemas.has(schema)))
      : combined;
    const scopedEnabledTables = scopeSchemas
      ? [...enabledSet].filter((table) => {
          const [schema] = table.split(".");
          return Boolean(schema && scopeSchemas.has(schema));
        })
      : [...enabledSet];
    configuredSchemas += scopedConfiguredSchemas.size;
    manifestSchemas += schemaSet.size;
    tables += tableSet.size;
    enabledTables += scopedEnabledTables.length;

    // SCHEMA_MANIFEST_MISSING: configured schema has no local manifest file.
    for (const schema of scopedConfiguredSchemas) {
      if (!schemaSet.has(schema)) {
        configWarnings.push({
          code: "SCHEMA_MANIFEST_MISSING",
          connectionId: connId,
          schema,
          filePath: `semantic-layer/${connId}/_schema/${schema}.yaml`,
          message: `${schema} 已在连接配置中启用，但本地 semantic-layer/${connId}/_schema/${schema}.yaml 不存在。`
        });
      }
    }

    // ENABLED_TABLE_NOT_SCANNED: enabled_tables points to tables not in any
    // local manifest.
    for (const table of scopedEnabledTables) {
      await yieldIfDue();
      if (!tableSet.has(table)) {
        configWarnings.push({
          code: "ENABLED_TABLE_NOT_SCANNED",
          connectionId: connId,
          table,
          message: `enabled_tables 中的 ${table} 未出现在本地 manifest 中。`
        });
      }
    }
  }
  const warnings: CatalogReloadWarning[] = [...manifestWarnings, ...configWarnings];

  const finishedAt = new Date();
  const status: CatalogReloadStatus = "success";
  const run: CatalogReloadRun = {
    id: `rel_${formatTimestamp(startedAt)}`,
    status,
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    durationMs: finishedAt.getTime() - startedAt.getTime(),
    requestedConnectionId: input.connectionId,
    requestedSchema: input.schema,
    connections: targetConnIds.length,
    connectionIds: targetConnIds,
    configuredSchemas,
    manifestSchemas,
    tables,
    enabledTables,
    warnings,
    source: "static-yaml",
    ...(input.deprecatedIngestAlias ? { deprecatedIngestAlias: true } : {})
  };

  await appendCatalogReload(projectRoot, run);
  return run;
}

// Re-export so routes can import the YAML serializer without pulling yaml
// directly. Not part of the public surface.
export { stringifySafe as _stringifyYaml };

// Sanity check helper used by tests: returns the project root's mtime for the
// ktx.yaml file, or null if missing. This is a pure FS probe and is never
// called from the production reload path.
export async function _probeKtxYamlMtime(projectRoot: string): Promise<Date | null> {
  try {
    const info = await stat(path.join(projectRoot, "ktx.yaml"));
    return info.mtime;
  } catch {
    return null;
  }
}
