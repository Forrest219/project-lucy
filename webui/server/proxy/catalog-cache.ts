/**
 * REQ-0133 Phase B — 独立 `lucy_catalog` 两层增量富化缓存（Spec §2.2 / Plan Task 5-7）。
 *
 * L1：跨 Agent 共享表级语义富化缓存。键 `(catalogEpoch, connectionId, schema, sourceName)`，
 * 值为描述索引原始条目（manifest 描述 + overlay grain）。8192 字符共享预算在响应装配时按
 * `assembleSourceEntry` 重新应用，保证与未缓存基线逐字节一致。键不含 agentId /
 * permissionGeneration：`access.yaml` 变更只递增 permissionGeneration，不误杀 L1。
 *
 * L2：有界 LRU 权限视图响应缓存。键 `(catalogEpoch, permissionGeneration, agentId, filterHash)`；
 * permissionGeneration 变化时整体失效，L1 存活。
 *
 * 双纪元使用共享 `epoch-counters.ts`（REQ-0132 §2.4）。acl 提交路径尚未接入事件表，
 * 本模块以摘要变化补充递增事件，与共享计数器单调叠加：
 * - permissionGeneration ← `accessConfigDigest` 变化或策略降级态变化；
 * - catalogEpoch ← `sourceMapVersion` / `enabledTablesDigest` 变化；另有低频描述指纹对账
 *   （复用 `loadDescriptionIndexes` 的 coalesced stat 扫描）兜底无事件的外部改动。
 */

import { createHash } from "node:crypto";
import { countEntryPerf } from "../entry-performance-timing.js";
import { loadContentPaths } from "../paths.js";
import { getPolicyRuntimeStatus, lucyCatalog } from "./acl.js";
import {
  bumpCatalogEpoch,
  bumpPermissionGeneration,
  getCatalogEpoch,
  getPermissionGeneration
} from "./epoch-counters.js";
import type { Identity } from "./identity.js";
import {
  MAX_TOTAL_DESCRIPTION_CHARS,
  assembleSourceEntry,
  descriptionIndexKey,
  loadDescriptionIndexes,
  normalizeCatalogRef,
  type CatalogSourceEntry,
  type DescriptionBudget,
  type DescriptionIndexes,
  type ManifestDescEntry,
  type OverlayDescEntry
} from "./source-descriptions.js";

export type CatalogPayload = Awaited<ReturnType<typeof lucyCatalog>>;

const L1_MAX_ENTRIES = 3000;
const L2_MAX_ENTRIES = 512;
const L2_MAX_TOTAL_BYTES = 64 * 1024 * 1024;
const RECONCILE_INTERVAL_MS = 30_000;

export const catalogCacheTestHooks: {
  reconcileIntervalMs?: number;
  l1MaxEntries?: number;
  l2MaxEntries?: number;
  l2MaxTotalBytes?: number;
  beforeBuild?: () => Promise<void>;
  duringReconcileLoad?: () => Promise<void>;
  afterBuild?: () => Promise<void>;
} = {};

interface L1Entry {
  manifest: ManifestDescEntry | null;
  overlay: OverlayDescEntry | null;
}

interface L2Entry {
  payload: CatalogPayload;
  bytes: number;
}

const l1Cache = new Map<string, L1Entry>();
const l2Cache = new Map<string, L2Entry>();
interface BuildWaiter {
  resolve: (payload: CatalogPayload) => void;
  reject: (error: unknown) => void;
}
interface InflightBuild {
  waiters: Set<BuildWaiter>;
  settled: { payload: CatalogPayload } | { error: unknown } | null;
}
const l2Inflight = new Map<string, InflightBuild>();
const l1Stats = { hits: 0, misses: 0 };
const l2Stats = { hits: 0, misses: 0, bytes: 0 };

let lastAccessConfigDigest: string | null = null;
let lastSourceMapVersion: string | null = null;
let lastEnabledTablesDigest: string | null = null;
let lastDegradedKey = "";
let lastSeenCatalogEpoch = -1;
let lastSeenPermissionGeneration = -1;
let lastReconcileRoot: string | null = null;
let lastReconcileAt = 0;
let resetGeneration = 0;

/** Phase B 独立回滚：关闭缓存即回到未缓存基线路径（Spec §2.0）。 */
export function catalogCacheDisabled(): boolean {
  return process.env.LUCY_CATALOG_CACHE_DISABLED === "true";
}

export function catalogCacheStats(): {
  catalogEpoch: number;
  permissionGeneration: number;
  l1: { entries: number; hits: number; misses: number };
  l2: { entries: number; hits: number; misses: number; bytes: number };
} {
  return {
    catalogEpoch: getCatalogEpoch(),
    permissionGeneration: getPermissionGeneration(),
    l1: { entries: l1Cache.size, hits: l1Stats.hits, misses: l1Stats.misses },
    l2: { entries: l2Cache.size, hits: l2Stats.hits, misses: l2Stats.misses, bytes: l2Stats.bytes }
  };
}

export function resetCatalogCacheForTests(): void {
  l1Cache.clear();
  l2Cache.clear();
  l2Inflight.clear();
  resetGeneration += 1;
  l1Stats.hits = 0;
  l1Stats.misses = 0;
  l2Stats.hits = 0;
  l2Stats.misses = 0;
  l2Stats.bytes = 0;
  lastAccessConfigDigest = null;
  lastSourceMapVersion = null;
  lastEnabledTablesDigest = null;
  lastDegradedKey = "";
  lastSeenCatalogEpoch = -1;
  lastSeenPermissionGeneration = -1;
  lastReconcileRoot = null;
  lastReconcileAt = 0;
  delete catalogCacheTestHooks.reconcileIntervalMs;
  delete catalogCacheTestHooks.l1MaxEntries;
  delete catalogCacheTestHooks.l2MaxEntries;
  delete catalogCacheTestHooks.l2MaxTotalBytes;
  delete catalogCacheTestHooks.beforeBuild;
  delete catalogCacheTestHooks.duringReconcileLoad;
  delete catalogCacheTestHooks.afterBuild;
}

function clearL2(): void {
  l2Cache.clear();
  l2Stats.bytes = 0;
}

function clearCatalogCaches(): void {
  l1Cache.clear();
  clearL2();
}

function syncEpochs(): void {
  const sharedCatalogEpoch = getCatalogEpoch();
  const sharedPermissionGeneration = getPermissionGeneration();
  if (lastSeenCatalogEpoch !== -1 && sharedCatalogEpoch !== lastSeenCatalogEpoch) clearCatalogCaches();
  if (lastSeenPermissionGeneration !== -1 && sharedPermissionGeneration !== lastSeenPermissionGeneration) clearL2();
  const status = getPolicyRuntimeStatus();
  const degradedKey = `${status.degradedGlobal ? "global" : ""}|${[...status.degradedAgents].sort().join(",")}`;
  if (lastAccessConfigDigest !== null) {
    if (status.accessConfigDigest !== lastAccessConfigDigest || degradedKey !== lastDegradedKey) {
      bumpPermissionGeneration();
      clearL2();
    }
    if (status.sourceMapVersion !== lastSourceMapVersion || status.enabledTablesDigest !== lastEnabledTablesDigest) {
      bumpCatalogEpoch();
      clearCatalogCaches();
    }
  }
  lastAccessConfigDigest = status.accessConfigDigest;
  lastSourceMapVersion = status.sourceMapVersion;
  lastEnabledTablesDigest = status.enabledTablesDigest;
  lastDegradedKey = degradedKey;
  lastSeenCatalogEpoch = getCatalogEpoch();
  lastSeenPermissionGeneration = getPermissionGeneration();
}

function l1KeyOf(epoch: number, source: CatalogSourceEntry): string {
  return [epoch, source.connectionId, source.schema, source.sourceName].join("\u0000");
}

function l1Get(epoch: number, source: CatalogSourceEntry): L1Entry | undefined {
  const entry = l1Cache.get(l1KeyOf(epoch, source));
  if (entry === undefined) {
    l1Stats.misses += 1;
    return undefined;
  }
  l1Stats.hits += 1;
  return entry;
}

function l1Set(epoch: number, source: CatalogSourceEntry, entry: L1Entry): void {
  const key = l1KeyOf(epoch, source);
  l1Cache.delete(key);
  l1Cache.set(key, entry);
  const maxEntries = catalogCacheTestHooks.l1MaxEntries ?? L1_MAX_ENTRIES;
  while (l1Cache.size > maxEntries) {
    const oldest = l1Cache.keys().next().value;
    if (oldest === undefined) break;
    l1Cache.delete(oldest);
  }
}

function l2KeyOf(epoch: number, permissionGenerationValue: number, agentId: string, filterHash: string): string {
  return [epoch, permissionGenerationValue, agentId, filterHash].join("\u0000");
}

function l2Get(key: string): L2Entry | undefined {
  const entry = l2Cache.get(key);
  if (entry === undefined) {
    l2Stats.misses += 1;
    return undefined;
  }
  l2Stats.hits += 1;
  l2Cache.delete(key);
  l2Cache.set(key, entry);
  return entry;
}

function l2Set(key: string, payload: CatalogPayload): void {
  const bytes = Buffer.byteLength(JSON.stringify(payload, null, 2), "utf8");
  const maxTotalBytes = catalogCacheTestHooks.l2MaxTotalBytes ?? L2_MAX_TOTAL_BYTES;
  if (bytes > maxTotalBytes) return;
  const existing = l2Cache.get(key);
  if (existing !== undefined) {
    l2Stats.bytes -= existing.bytes;
    l2Cache.delete(key);
  }
  l2Cache.set(key, { payload, bytes });
  l2Stats.bytes += bytes;
  const maxEntries = catalogCacheTestHooks.l2MaxEntries ?? L2_MAX_ENTRIES;
  while (l2Cache.size > maxEntries || l2Stats.bytes > maxTotalBytes) {
    const oldest = l2Cache.keys().next().value;
    if (oldest === undefined) break;
    const evicted = l2Cache.get(oldest);
    if (evicted !== undefined) l2Stats.bytes -= evicted.bytes;
    l2Cache.delete(oldest);
  }
}

function uniqueSortedStrings(values: string[]): string[] {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}

function sourceIndexUnreliable(source: CatalogSourceEntry, indexes: DescriptionIndexes): boolean {
  if (indexes.failedConnections.has(normalizeCatalogRef(source.connectionId))) return true;
  return indexes.failedSourceKeys.has(descriptionIndexKey(source.connectionId, source.schema, source.sourceName));
}

function valueEquals(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function l1EntryEquals(
  entry: L1Entry,
  manifest: ManifestDescEntry | null | undefined,
  overlay: OverlayDescEntry | null | undefined
): boolean {
  if ((entry.manifest === null) !== (manifest == null)) return false;
  if (entry.manifest !== null && manifest != null) {
    if (entry.manifest.physicalTable !== manifest.physicalTable) return false;
    if (!valueEquals(entry.manifest.descriptionDb, manifest.descriptionDb)) return false;
  }
  if ((entry.overlay === null) !== (overlay == null)) return false;
  if (entry.overlay !== null && overlay != null) {
    if (entry.overlay.boundPhysicalTable !== overlay.boundPhysicalTable) return false;
    if (!valueEquals(entry.overlay.grain, overlay.grain)) return false;
  }
  return true;
}

/**
 * 低频描述指纹对账（REQ-0132 §2.3 同构兜底）：复用 `loadDescriptionIndexes` 的
 * coalesced stat 扫描，把 L1 原始条目与最新索引逐 source 对比；任一不一致视为
 * 目录代次变更（catalogEpoch += 1，清空 L1/L2 后按新索引重建）。索引装载失败
 * 视为暂时无法证伪，不动缓存。语义层根路径变化强制触发一次对账。
 */
async function reconcileCatalogEpoch(
  sources: CatalogSourceEntry[],
  semanticLayerRoot: string
): Promise<{ epochChanged: boolean; indexes?: DescriptionIndexes; epochBefore?: number; epochAfter?: number }> {
  const now = Date.now();
  const interval = catalogCacheTestHooks.reconcileIntervalMs ?? RECONCILE_INTERVAL_MS;
  if (
    sources.length === 0 ||
    (lastReconcileRoot === semanticLayerRoot && now - lastReconcileAt < interval)
  ) {
    return { epochChanged: false };
  }
  lastReconcileRoot = semanticLayerRoot;
  lastReconcileAt = now;
  const epochBefore = getCatalogEpoch();
  let indexes: DescriptionIndexes;
  try {
    await catalogCacheTestHooks.duringReconcileLoad?.();
    indexes = await loadDescriptionIndexes(
      semanticLayerRoot,
      uniqueSortedStrings(sources.map((source) => source.connectionId))
    );
  } catch {
    return { epochChanged: false };
  }
  // Indexes loaded across an external generation change are of unknown age:
  // never reconcile them against (or seed) the newer generation.
  if (getCatalogEpoch() !== epochBefore) return { epochChanged: false };
  for (const source of sources) {
    const cached = l1Cache.get(l1KeyOf(epochBefore, source));
    if (cached === undefined) continue;
    const key = descriptionIndexKey(source.connectionId, source.schema, source.sourceName);
    if (!l1EntryEquals(cached, indexes.manifestIndex.get(key), indexes.overlayIndex.get(key))) {
      bumpCatalogEpoch();
      clearCatalogCaches();
      lastSeenCatalogEpoch = getCatalogEpoch();
      break;
    }
  }
  const epochAfter = getCatalogEpoch();
  return { epochChanged: epochAfter !== epochBefore, indexes, epochBefore, epochAfter };
}

/**
 * `validEpoch`：本次结果可写入 L2 的 catalogEpoch。构建自身的描述对账若从起始代次递增，
 * 结果按新索引装配，对新代次有效；其余代次变化（外部事件）使结果无处可写（null）。
 */
async function buildCatalogPayload(
  identity: Identity,
  options: { channel?: "canonical" | "lucy_catalog"; signal?: AbortSignal; timings?: Record<string, number> },
  semanticLayerRoot: string,
  startEpoch: number
): Promise<{ payload: CatalogPayload; validEpoch: number | null }> {
  const base = await lucyCatalog(identity, {
    channel: options.channel ?? "lucy_catalog",
    enrichDescriptions: false,
    signal: options.signal,
    timings: options.timings
  });
  options.signal?.throwIfAborted();
  const sources = [...base.sources].sort((a, b) => a.sourceName.localeCompare(b.sourceName));
  if (sources.length === 0) {
    return { payload: { connections: base.connections, sources: [], examples: base.examples }, validEpoch: startEpoch };
  }
  const reconcile = await reconcileCatalogEpoch(sources, semanticLayerRoot);
  options.signal?.throwIfAborted();
  const validEpoch = !reconcile.epochChanged
    ? startEpoch
    : reconcile.epochBefore === startEpoch ? reconcile.epochAfter ?? null : null;
  const epoch = validEpoch ?? -1;
  const freshIndexes = reconcile.indexes;
  const lookups = sources.map((source) => ({
    source,
    l1Entry: freshIndexes !== undefined && sourceIndexUnreliable(source, freshIndexes)
      ? undefined
      : l1Get(epoch, source),
    fallback: undefined as L1Entry | undefined
  }));
  if (lookups.some((lookup) => lookup.l1Entry === undefined && lookup.fallback === undefined)) {
    let indexes = freshIndexes;
    let loadFailed = false;
    if (indexes === undefined) {
      try {
        indexes = await loadDescriptionIndexes(
          semanticLayerRoot,
          uniqueSortedStrings(sources.map((source) => source.connectionId))
        );
      } catch {
        loadFailed = true;
      }
      options.signal?.throwIfAborted();
    }
    if (loadFailed) {
      // 与未缓存基线一致：索引整根装载失败时本响应全部按 missing 返回，且不写入 L1。
      for (const lookup of lookups) {
        lookup.l1Entry = undefined;
        lookup.fallback = undefined;
      }
    } else if (indexes !== undefined) {
      for (const lookup of lookups) {
        if (lookup.l1Entry !== undefined) continue;
        const key = descriptionIndexKey(lookup.source.connectionId, lookup.source.schema, lookup.source.sourceName);
        const fromFresh: L1Entry = {
          manifest: indexes.manifestIndex.get(key) ?? null,
          overlay: indexes.overlayIndex.get(key) ?? null
        };
        lookup.fallback = fromFresh;
        if (!sourceIndexUnreliable(lookup.source, indexes)) {
          if (getCatalogEpoch() === epoch) l1Set(epoch, lookup.source, fromFresh);
          lookup.l1Entry = fromFresh;
        }
      }
    }
  }
  const budget: DescriptionBudget = { remaining: MAX_TOTAL_DESCRIPTION_CHARS };
  const enrichedSources = lookups.map((lookup) => {
    const entry = lookup.l1Entry ?? lookup.fallback;
    const source = assembleSourceEntry(lookup.source, entry?.manifest ?? null, entry?.overlay ?? null, budget);
    return lookup.source.partitionStatus
      ? { ...source, partitionStatus: lookup.source.partitionStatus, partitionKeys: lookup.source.partitionKeys }
      : source;
  });
  return { payload: { connections: base.connections, sources: enrichedSources, examples: base.examples }, validEpoch };
}

/**
 * 同一 L2 键的冷构建单飞（REQ-0173 SC-13）。共享构建不绑定任一调用方的 signal，
 * 取消只结束该调用方自己的等待；构建开始时捕获代次，完成时代次或权限代已变则不回写。
 * 失败或完成后按实例条件移除，后到者不会接入已结束或旧代的构建。
 */
function sharedCatalogBuild(
  identity: Identity,
  l2Key: string,
  filterHash: string,
  semanticLayerRoot: string,
  timings: Record<string, number> | undefined,
  channel?: "canonical" | "lucy_catalog"
): InflightBuild {
  const startEpoch = getCatalogEpoch();
  const startPermissionGeneration = getPermissionGeneration();
  const startResetGeneration = resetGeneration;
  const entry: InflightBuild = { waiters: new Set(), settled: null };
  const finish = (settled: NonNullable<InflightBuild["settled"]>): void => {
    entry.settled = settled;
    if (l2Inflight.get(l2Key) === entry) l2Inflight.delete(l2Key);
    const waiters = [...entry.waiters];
    entry.waiters.clear();
    for (const waiter of waiters) {
      if ("payload" in settled) waiter.resolve(settled.payload);
      else waiter.reject(settled.error);
    }
  };
  l2Inflight.set(l2Key, entry);
  void (async () => {
    await catalogCacheTestHooks.beforeBuild?.();
    countEntryPerf("catalogPayloadBuilds");
    const { payload, validEpoch } = await buildCatalogPayload(identity, { timings, channel }, semanticLayerRoot, startEpoch);
    await catalogCacheTestHooks.afterBuild?.();
    if (
      validEpoch !== null &&
      resetGeneration === startResetGeneration &&
      getCatalogEpoch() === validEpoch &&
      getPermissionGeneration() === startPermissionGeneration
    ) {
      l2Set(l2KeyOf(validEpoch, startPermissionGeneration, identity.userId, filterHash), payload);
    }
    return payload;
  })().then(
    (payload) => finish({ payload }),
    (error: unknown) => finish({ error })
  );
  return entry;
}

function subscribe(build: InflightBuild, signal: AbortSignal | undefined): Promise<CatalogPayload> {
  const settled = build.settled;
  if (settled !== null) return "payload" in settled ? Promise.resolve(settled.payload) : Promise.reject(settled.error);
  return new Promise<CatalogPayload>((resolve, reject) => {
    const onAbort = (): void => {
      build.waiters.delete(waiter);
      reject(signal?.reason);
    };
    const waiter: BuildWaiter = {
      resolve: (payload) => {
        signal?.removeEventListener("abort", onAbort);
        resolve(payload);
      },
      reject: (error) => {
        signal?.removeEventListener("abort", onAbort);
        reject(error);
      }
    };
    build.waiters.add(waiter);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * 已无等待方、仍在运行的共享构建数。调用方的并发名额随其等待结束而释放，
 * 这些构建须另行计入上限，直到实际结束。
 */
export function detachedCatalogBuilds(): number {
  let detached = 0;
  for (const build of l2Inflight.values()) if (build.waiters.size === 0) detached += 1;
  return detached;
}

export function catalogBuildSubscribersForTests(): number[] {
  return [...l2Inflight.values()].map((build) => build.waiters.size);
}

export async function cachedLucyCatalog(
  identity: Identity,
  options: { channel?: "canonical" | "lucy_catalog"; signal?: AbortSignal; timings?: Record<string, number>; filter?: unknown } = {}
): Promise<CatalogPayload> {
  if (catalogCacheDisabled()) {
    return lucyCatalog(identity, {
      channel: options.channel ?? "lucy_catalog",
      signal: options.signal,
      timings: options.timings
    });
  }
  options.signal?.throwIfAborted();
  syncEpochs();
  const paths = await loadContentPaths();
  const filterHash = createHash("sha256").update(JSON.stringify([options.channel ?? "lucy_catalog", options.filter ?? null])).digest("hex");
  const l2Key = l2KeyOf(getCatalogEpoch(), getPermissionGeneration(), identity.userId, filterHash);
  const hit = l2Get(l2Key);
  if (hit !== undefined) {
    const reconcile = await reconcileCatalogEpoch(hit.payload.sources, paths.semanticLayer);
    options.signal?.throwIfAborted();
    if (
      !reconcile.epochChanged &&
      l2KeyOf(getCatalogEpoch(), getPermissionGeneration(), identity.userId, filterHash) === l2Key
    ) return hit.payload;
  }
  const buildKey = l2KeyOf(getCatalogEpoch(), getPermissionGeneration(), identity.userId, filterHash);
  options.signal?.throwIfAborted();
  const build = l2Inflight.get(buildKey)
    ?? sharedCatalogBuild(identity, buildKey, filterHash, paths.semanticLayer, options.timings, options.channel);
  return subscribe(build, options.signal);
}
