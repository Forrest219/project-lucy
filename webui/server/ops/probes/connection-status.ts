/**
 * REQ-0228 A2.1 — `lucy_ops_connection_status`（只读，无副作用，**无 `on_demand`**）。
 *
 * 三个项（Spec D4③／D6、N-02／N-11）：
 * - `inventory`：连接清单（白名单字段）＋已启用／已发现表**计数**；不含 host／port／库名／凭据来源；
 * - `last_test_result`（N-02，`cacheDeliverable`）：**最近一次已存**连通结果＋时效；不触发新测试，
 *   自由文本／命令输出一律不外送；缓存不在本进程 → `cache_not_reachable`；
 * - `column_drift`（N-11，`cacheDeliverable`）：只读**已验证缓存**（持久快照，与 Admin 同一 `diffTableLists`）；
 *   无已验证快照 → `no_verified_cache`，文件损坏 → `corrupt_cache`，不归一为「无漂移」。
 *
 * 不得：连客户库、调 KTX、写任何文件。依赖经 `ConnectionStatusDeps` 注入。
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { ConnectionInfo } from "../../model.js";
import type { ProbeItemDef, ProbeRawRead } from "./odc.js";

export interface PeekedTestResult {
  data: unknown;
  at: number;
  generation: number;
}

export interface ConnectionStatusDeps {
  projectRoot: string;
  now: () => Date;
  readConnections: (projectRoot: string) => Promise<ConnectionInfo[]>;
  scanCatalog: (projectRoot: string, connectionId: string) => Promise<{ logicalNames: readonly string[] }>;
  /** 最近连通结果的内存缓存是否位于**本进程**（否则只能如实 `cache_not_reachable`）。 */
  cacheReachable: () => boolean;
  peekTestResult: (projectRoot: string, connectionId: string) => PeekedTestResult | null;
  currentGeneration: () => number | null;
  /** 持久快照文件原文；不存在返回 null；其它读错误须抛出。 */
  readSnapshotsText: (projectRoot: string) => Promise<string | null>;
}

export const CONNECTION_STATUS_ITEM_IDS = ["inventory", "last_test_result", "column_drift"] as const;

const SNAPSHOTS_REL = path.join(".ktx-ui", "live-table-snapshots.json");
export const DRIFT_LIST_MAX = 200;

export async function defaultConnectionStatusDeps(projectRoot: string): Promise<ConnectionStatusDeps> {
  const [{ readUnifiedConnections }, { scannedTableCatalog }, display, { displayGenerations }] = await Promise.all([
    import("../../project.js"),
    import("../../enabled-tables.js"),
    import("../../display-http.js"),
    import("../../display-generation.js")
  ]);
  return {
    projectRoot,
    now: () => new Date(),
    readConnections: readUnifiedConnections,
    scanCatalog: scannedTableCatalog,
    cacheReachable: display.isProbeCacheOwner,
    peekTestResult: (root, connectionId) => display.peekProbeResult("test", root, connectionId),
    currentGeneration: () => displayGenerations().L,
    readSnapshotsText: async (root) => {
      try {
        return await readFile(path.join(root, SNAPSHOTS_REL), "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    }
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

const seconds = (ms: number) => Math.max(0, Math.floor(ms / 1000));

// ─── inventory ───────────────────────────────────────────────────────────────

async function readInventory(deps: ConnectionStatusDeps, connections: () => Promise<ConnectionInfo[]>): Promise<ProbeRawRead> {
  let list: ConnectionInfo[];
  try {
    list = await connections();
  } catch {
    return { outcome: "unreadable", reasons: ["state_io_error"] };
  }
  let scanFailed = false;
  const rows: Array<Record<string, unknown>> = [];
  for (const connection of list) {
    let discovered: number | null = null;
    try {
      discovered = (await deps.scanCatalog(deps.projectRoot, connection.id)).logicalNames.length;
    } catch {
      scanFailed = true;
    }
    rows.push({
      id: connection.id,
      origin: connection.origin ?? "ktx",
      driver: connection.driver ?? null,
      engine: connection.engine ?? null,
      wire_protocol: connection.wireProtocol ?? null,
      schemas_count: connection.schemas.length,
      enabled_tables_count: connection.enabledTables.length,
      discovered_tables_count: discovered
    });
  }
  return {
    outcome: "value",
    as_of: deps.now().toISOString(),
    finding: scanFailed ? "attention" : "normal",
    coverage: scanFailed ? "partial" : "observed",
    ...(scanFailed ? { reasons: ["catalog_scan_failed"] } : {}),
    data: { connections_total: rows.length, connections: rows }
  };
}

// ─── N-02 last stored test result ────────────────────────────────────────────

function whitelistedResult(raw: unknown): { status: string; latency_ms: number | null; exit_code: number | null } {
  const record = isRecord(raw) ? raw : {};
  return {
    status: record.status === "ok" || record.status === "error" ? record.status : "unknown",
    latency_ms: typeof record.latencyMs === "number" && Number.isFinite(record.latencyMs) ? record.latencyMs : null,
    exit_code: typeof record.exitCode === "number" && Number.isFinite(record.exitCode) ? record.exitCode : null
  };
}

async function readLastTestResult(
  deps: ConnectionStatusDeps,
  connections: () => Promise<ConnectionInfo[]>
): Promise<ProbeRawRead> {
  if (!deps.cacheReachable()) return { outcome: "unreadable", reasons: ["cache_not_reachable"] };
  let list: ConnectionInfo[];
  try {
    list = await connections();
  } catch {
    return { outcome: "unreadable", reasons: ["state_io_error"] };
  }
  const nowMs = deps.now().getTime();
  const generation = deps.currentGeneration();
  const hits: Array<Record<string, unknown>> = [];
  let oldestAt = Number.POSITIVE_INFINITY;
  let maxAge = 0;
  let anyProblem = false;
  let anyOldGeneration = false;
  for (const connection of list) {
    const peeked = deps.peekTestResult(deps.projectRoot, connection.id);
    if (!peeked) continue;
    const result = whitelistedResult(peeked.data);
    const age = seconds(nowMs - peeked.at);
    const current = generation !== null && peeked.generation === generation;
    if (result.status !== "ok") anyProblem = true;
    if (!current) anyOldGeneration = true;
    oldestAt = Math.min(oldestAt, peeked.at);
    maxAge = Math.max(maxAge, age);
    hits.push({ connection_id: connection.id, ...result, cached_age_seconds: age, generation_current: current });
  }
  if (hits.length === 0) return { outcome: "unreadable", reasons: ["no_cached_result"] };
  return {
    outcome: "value",
    as_of: new Date(oldestAt).toISOString(),
    finding: anyProblem || anyOldGeneration ? "attention" : "normal",
    ...(anyOldGeneration ? { reasons: ["generation_changed"] } : {}),
    stale: { kind: "stale_cache", cache_age_seconds: maxAge },
    data: { connections: hits, connections_without_result: list.length - hits.length }
  };
}

// ─── N-11 column drift from the verified persisted snapshots ─────────────────

type Snapshot = { connectionId: string; schema: string; generation: number; fetchedAt: string; tables: Array<{ table: string; columnCount: number }> };

function parseSnapshot(value: unknown): Snapshot | null {
  if (!isRecord(value)) return null;
  const { connectionId, schema, generation, fetchedAt, tables } = value;
  if (typeof connectionId !== "string" || typeof schema !== "string" || typeof generation !== "number") return null;
  if (typeof fetchedAt !== "string" || Number.isNaN(Date.parse(fetchedAt)) || !Array.isArray(tables)) return null;
  const parsed: Snapshot["tables"] = [];
  for (const table of tables) {
    if (!isRecord(table) || typeof table.table !== "string" || typeof table.columnCount !== "number") return null;
    parsed.push({ table: table.table, columnCount: table.columnCount });
  }
  return { connectionId, schema, generation, fetchedAt, tables: parsed };
}

function parsePairs(text: string): Array<{ current: Snapshot; previous: Snapshot | null }> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.version !== 1 || !isRecord(parsed.entries)) return null;
  const pairs: Array<{ current: Snapshot; previous: Snapshot | null }> = [];
  for (const entry of Object.values(parsed.entries)) {
    if (!isRecord(entry)) return null;
    const current = parseSnapshot(entry.current);
    if (!current) return null;
    const previous = entry.previous === undefined ? null : parseSnapshot(entry.previous);
    if (entry.previous !== undefined && !previous) return null;
    pairs.push({ current, previous });
  }
  return pairs;
}

async function readColumnDrift(deps: ConnectionStatusDeps): Promise<ProbeRawRead> {
  let text: string | null;
  try {
    text = await deps.readSnapshotsText(deps.projectRoot);
  } catch {
    return { outcome: "unreadable", reasons: ["state_io_error"] };
  }
  if (text === null) return { outcome: "unreadable", reasons: ["no_verified_cache"] };
  const pairs = parsePairs(text);
  if (!pairs) return { outcome: "unreadable", reasons: ["corrupt_cache"] };
  const generation = deps.currentGeneration();
  if (generation === null) return { outcome: "unreadable", reasons: ["generation_unknown"] };
  // 只认当前配置代次的快照：旧代次快照不是「已验证」缓存（与 Admin 同口径）。
  const verified = pairs.filter((pair) => pair.current.generation === generation);
  if (verified.length === 0) return { outcome: "unreadable", reasons: ["no_verified_cache"] };

  const { diffTableLists } = await import("../../live-table-discovery.js");
  const drifted: Array<{ connection_id: string; table: string; columns_before: number; columns_after: number }> = [];
  let compared = 0;
  let withoutBaseline = 0;
  for (const pair of verified) {
    if (!pair.previous) {
      withoutBaseline += 1;
      continue;
    }
    compared += 1;
    const diff = diffTableLists(pair.current.schema, pair.previous.tables as never, pair.current.tables as never);
    for (const change of diff.columnCountChanged) {
      drifted.push({ connection_id: pair.current.connectionId, table: change.table, columns_before: change.before, columns_after: change.after });
    }
  }
  drifted.sort((a, b) => (`${a.connection_id}\u0000${a.table}` < `${b.connection_id}\u0000${b.table}` ? -1 : 1));
  const oldestFetched = Math.min(...verified.map((pair) => Date.parse(pair.current.fetchedAt)));
  const attention = drifted.length > 0 || withoutBaseline > 0;
  return {
    outcome: "value",
    as_of: new Date(oldestFetched).toISOString(),
    finding: attention ? "attention" : "normal",
    // 缓存只能证明「上次轮询时」的状态，覆盖恒为 partial（Spec §1.3 N-11）。
    coverage: "partial",
    ...(withoutBaseline > 0 ? { reasons: ["no_baseline"] } : {}),
    stale: { kind: "stale_cache", cache_age_seconds: seconds(deps.now().getTime() - oldestFetched) },
    data: {
      drifted_tables_total: drifted.length,
      drifted_tables: drifted.slice(0, DRIFT_LIST_MAX),
      drifted_tables_truncated: drifted.length > DRIFT_LIST_MAX,
      schemas_compared: compared,
      schemas_without_baseline: withoutBaseline
    }
  };
}

export function connectionStatusDefs(deps: ConnectionStatusDeps): ProbeItemDef[] {
  // 三项共用一次 ktx.yaml 读取；失败时各项各自 `unready`。
  let memo: Promise<ConnectionInfo[]> | null = null;
  const connections = () => (memo ??= deps.readConnections(deps.projectRoot));
  return [
    { id: "inventory", sourceKind: "project_config", coverageSensitive: true, read: () => readInventory(deps, connections) },
    { id: "last_test_result", sourceKind: "process_cache", cacheDeliverable: true, read: () => readLastTestResult(deps, connections) },
    { id: "column_drift", sourceKind: "persisted_cache", coverageSensitive: true, cacheDeliverable: true, read: () => readColumnDrift(deps) }
  ];
}
