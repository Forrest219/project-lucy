import {
  readPublishAuthority,
  type PublishAuthorityUnavailableReason,
  type PublishAuthorityVerdict
} from "./publish-authority.js";
import {
  readPublishPendingSnapshot,
  sha256,
  type PublishPendingChange,
  type PublishPendingSnapshot
} from "./publish-workbench-state.js";
import {
  PROOF_REASON_MAP,
  type PublishSyncDetailReason
} from "./proxy/detail-sync-guidance.js";

export type SourceDetailPublishStatus =
  | "no_pending_change"
  | PublishSyncDetailReason
  | "state_unavailable";

export interface SourcePublishAuthorityPendingItem {
  logicalPath: string;
  changeType: PublishPendingChange["changeType"];
  kind: PublishPendingChange["kind"];
}

export interface SourcePublishAuthorityEvaluation {
  state: "proven" | "unavailable";
  generation?: number;
  reason?: PublishAuthorityUnavailableReason;
  observedGeneration?: number;
  /** REQ-0212: source-scoped (or global) status enum for WebUI banners & direct guidance. */
  detailStatus: SourceDetailPublishStatus;
  /** True only when row-level detail queries are currently blocked by publish authority. */
  detailBlocked: boolean;
  /** REQ-0212 §2.1: true when previous published release is still proven & serving despite pending edits. */
  servingPreviousRelease: boolean;
  action: "none" | "run_sync_index" | "resolve_recovery" | "check_publish_authority";
  hint: string;
  globalPendingDigest: string | null;
  sourcePendingDigest: string | null;
  pendingChanges: SourcePublishAuthorityPendingItem[];
  totalPendingCount: number;
  affectedSources: string[];
}

export interface SourcePublishAuthorityQuery {
  connectionId?: string;
  sourceName?: string;
  schema?: string;
}

interface PendingSnapshotCacheEntry {
  key: string;
  cachedAtMs: number;
  snapshot: PublishPendingSnapshot;
  pendingPathsByConn: Map<string, Set<string>>;
  allPendingPaths: Set<string>;
}

const MCP_PENDING_CACHE_TTL_MS = 15_000;
const pendingSnapshotCache = new Map<string, PendingSnapshotCacheEntry>();

export function invalidateSourcePendingCache(projectRoot?: string): void {
  if (!projectRoot) {
    pendingSnapshotCache.clear();
    return;
  }
  for (const key of pendingSnapshotCache.keys()) {
    if (key.startsWith(`${projectRoot}\0`)) {
      pendingSnapshotCache.delete(key);
    }
  }
}

function normalizeToken(value: string | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

export function extractSourceKeyFromLogicalPath(logicalPath: string): {
  connectionId: string | null;
  sourceKey: string | null;
} {
  const normalized = logicalPath.replace(/\\/g, "/").replace(/^\/+/, "");
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length >= 3 && parts[0] === "semantic-layer") {
    const conn = parts[1];
    const file = parts[parts.length - 1];
    const base = file.replace(/\.(ya?ml|json)$/i, "");
    return { connectionId: conn, sourceKey: `${conn}/${base}` };
  }
  if (parts.length >= 2 && (parts[0] === "schema" || parts[0] === "manifests")) {
    const conn = parts[1];
    return { connectionId: conn, sourceKey: conn };
  }
  return { connectionId: null, sourceKey: null };
}

export function matchesSourceFilter(
  logicalPath: string,
  filter: SourcePublishAuthorityQuery
): boolean {
  const conn = normalizeToken(filter.connectionId);
  const src = normalizeToken(filter.sourceName);
  const schema = normalizeToken(filter.schema);
  if (!conn && !src && !schema) return true;

  const lowerPath = logicalPath.replace(/\\/g, "/").toLowerCase();
  if (conn && !lowerPath.includes(`/${conn}/`) && !lowerPath.startsWith(`${conn}/`) && !lowerPath.includes(`${conn}.`)) {
    // Allow global manifest/config files to match connection-scoped queries only if path mentions conn.
    return false;
  }
  if (src) {
    const shortName = src.includes(".") ? src.split(".").pop()! : src;
    const matchedDirect =
      lowerPath.includes(`/${src}.`) ||
      lowerPath.endsWith(`/${src}`) ||
      lowerPath.includes(`/${shortName}.`) ||
      lowerPath.endsWith(`/${shortName}`);
    const matchedManifest =
      lowerPath.includes("manifest") && (!conn || lowerPath.includes(conn));
    if (!matchedDirect && !matchedManifest) return false;
  }
  if (schema && !lowerPath.includes(schema) && !lowerPath.includes("manifest")) {
    return false;
  }
  return true;
}

function buildPendingIndex(snapshot: PublishPendingSnapshot): {
  pendingPathsByConn: Map<string, Set<string>>;
  allPendingPaths: Set<string>;
} {
  const pendingPathsByConn = new Map<string, Set<string>>();
  const allPendingPaths = new Set<string>();
  for (const change of snapshot.changes) {
    const lp = change.logicalPath.replace(/\\/g, "/").toLowerCase();
    allPendingPaths.add(lp);
    const { connectionId } = extractSourceKeyFromLogicalPath(change.logicalPath);
    if (connectionId) {
      const ck = connectionId.toLowerCase();
      let set = pendingPathsByConn.get(ck);
      if (!set) {
        set = new Set();
        pendingPathsByConn.set(ck, set);
      }
      set.add(lp);
    }
  }
  return { pendingPathsByConn, allPendingPaths };
}

/**
 * REQ-0212 §2.1: Generation-bound in-memory pending diff cache for MCP hot path.
 * Never scans disk on every query; returns `null` (fail-closed) on any read error.
 */
export async function readSourcePendingFlagCached(
  projectRoot: string,
  generationKey: string,
  connectionId: string,
  sourceName: string,
  options?: {
    clock?: () => number;
    readSnapshot?: (root: string) => Promise<PublishPendingSnapshot>;
  }
): Promise<boolean | null> {
  const now = options?.clock ? options.clock() : Date.now();
  const cacheKey = `${projectRoot}\0${generationKey}`;
  const existing = pendingSnapshotCache.get(cacheKey);
  if (existing && now - existing.cachedAtMs <= MCP_PENDING_CACHE_TTL_MS) {
    return hasPendingForSource(existing, connectionId, sourceName);
  }
  try {
    const reader = options?.readSnapshot ?? ((root: string) => readPublishPendingSnapshot(root));
    const snapshot = await reader(projectRoot);
    if (!snapshot.complete) {
      return null;
    }
    const indexed = buildPendingIndex(snapshot);
    const entry: PendingSnapshotCacheEntry = {
      key: cacheKey,
      cachedAtMs: now,
      snapshot,
      ...indexed
    };
    pendingSnapshotCache.set(cacheKey, entry);
    return hasPendingForSource(entry, connectionId, sourceName);
  } catch {
    return null;
  }
}

function hasPendingForSource(
  entry: PendingSnapshotCacheEntry,
  connectionId: string,
  sourceName: string
): boolean {
  if (entry.snapshot.changes.length === 0) return false;
  for (const change of entry.snapshot.changes) {
    if (matchesSourceFilter(change.logicalPath, { connectionId, sourceName })) {
      return true;
    }
  }
  return false;
}

function computeSourcePendingDigest(
  baselineGeneration: number,
  changes: SourcePublishAuthorityPendingItem[]
): string {
  const payload = JSON.stringify({
    baselineGeneration,
    changes: changes.map((c) => `${c.logicalPath}:${c.changeType}:${c.kind}`).sort()
  });
  return `sha256:${sha256(payload)}`;
}

function hintForDetailStatus(
  status: SourceDetailPublishStatus,
  servingPreviousRelease: boolean
): string {
  switch (status) {
    case "no_pending_change":
      return "当前发布权威已证明，无待同步的语义变更。";
    case "index_not_synced":
      return servingPreviousRelease
        ? "存在待发布变更；当前明细查询仍按旧发布继续服务，执行「同步索引并生效」后新变更才会生效。"
        : "存在尚未同步生效的语义变更，纯明细查询按保护策略暂不可用。请由管理员在低并发时段执行「同步索引并生效」；系统不会自动恢复。";
    case "recovery_pending":
      return "上一笔语义写入存在未关闭的恢复状态，明细查询按保护策略暂不可用。请先完成或关闭恢复流程，禁止直接执行一键同步索引。";
    case "execution_unconfirmed":
      return "语义发布激活态或执行层确认未闭合，纯明细查询按保护策略暂不可用。请由管理员核对发布状态并在确认后执行「同步索引并生效」。";
    case "generation_mismatch":
      return "当前服务代次与发布基线不一致，纯明细查询按保护策略暂不可用。请由管理员核对代次状态并执行「同步索引并生效」。";
    case "state_unavailable":
    default:
      return "发布权威或待发布快照暂不可读，纯明细查询保持保护性拒绝。请检查发布工作台状态后由管理员处理。";
  }
}

export async function evaluateSourcePublishAuthority(
  projectRoot: string,
  query: SourcePublishAuthorityQuery = {},
  deps?: {
    readAuthority?: (root: string) => Promise<PublishAuthorityVerdict>;
    readPending?: (root: string) => Promise<PublishPendingSnapshot>;
  }
): Promise<SourcePublishAuthorityEvaluation> {
  const readAuthority = deps?.readAuthority ?? ((root: string) => readPublishAuthority(root));
  const readPending = deps?.readPending ?? ((root: string) => readPublishPendingSnapshot(root));

  let verdict: PublishAuthorityVerdict;
  let snapshot: PublishPendingSnapshot | null = null;
  try {
    verdict = await readAuthority(projectRoot);
  } catch {
    return {
      state: "unavailable",
      detailStatus: "state_unavailable",
      detailBlocked: true,
      servingPreviousRelease: false,
      action: "check_publish_authority",
      hint: hintForDetailStatus("state_unavailable", false),
      globalPendingDigest: null,
      sourcePendingDigest: null,
      pendingChanges: [],
      totalPendingCount: 0,
      affectedSources: []
    };
  }

  try {
    snapshot = await readPending(projectRoot);
  } catch {
    snapshot = null;
  }

  const allChanges = snapshot?.complete ? snapshot.changes : [];
  const filteredChanges: SourcePublishAuthorityPendingItem[] = allChanges
    .filter((c) => matchesSourceFilter(c.logicalPath, query))
    .map((c) => ({
      logicalPath: c.logicalPath,
      changeType: c.changeType,
      kind: c.kind
    }));

  const affectedSet = new Set<string>();
  for (const c of allChanges) {
    const { sourceKey } = extractSourceKeyFromLogicalPath(c.logicalPath);
    if (sourceKey) affectedSet.add(sourceKey);
  }
  const affectedSources = [...affectedSet].sort();
  const globalPendingDigest = snapshot?.pendingDigest ?? null;
  const sourcePendingDigest = snapshot
    ? computeSourcePendingDigest(snapshot.baselineGeneration, filteredChanges)
    : null;

  if (verdict.state === "proven") {
    const hasPending = filteredChanges.length > 0;
    const detailStatus: SourceDetailPublishStatus = hasPending
      ? "index_not_synced"
      : "no_pending_change";
    const servingPreviousRelease = hasPending;
    return {
      state: "proven",
      generation: verdict.generation,
      detailStatus,
      detailBlocked: false,
      servingPreviousRelease,
      action: hasPending ? "run_sync_index" : "none",
      hint: hintForDetailStatus(detailStatus, servingPreviousRelease),
      globalPendingDigest,
      sourcePendingDigest,
      pendingChanges: filteredChanges,
      totalPendingCount: allChanges.length,
      affectedSources
    };
  }

  const mapped = PROOF_REASON_MAP[verdict.reason];
  let detailStatus: SourceDetailPublishStatus;
  let action: SourcePublishAuthorityEvaluation["action"];

  if (verdict.reason === "recovery_open" || (mapped.kind === "sync_reason" && mapped.reason === "recovery_pending")) {
    detailStatus = "recovery_pending";
    // REQ-0212 §2.1: NEVER offer one-click run_sync_index while recovery is open.
    action = "resolve_recovery";
  } else if (mapped.kind === "sync_reason") {
    detailStatus = mapped.reason;
    action = "run_sync_index";
  } else if (mapped.kind === "conditional_index_not_synced") {
    const hasPending = filteredChanges.length > 0 || allChanges.length > 0;
    detailStatus = hasPending ? "index_not_synced" : "state_unavailable";
    action = hasPending ? "run_sync_index" : "check_publish_authority";
  } else {
    detailStatus = "state_unavailable";
    action = "check_publish_authority";
  }

  return {
    state: "unavailable",
    reason: verdict.reason,
    ...(verdict.observedGeneration !== undefined
      ? { observedGeneration: verdict.observedGeneration }
      : {}),
    detailStatus,
    detailBlocked: true,
    servingPreviousRelease: false,
    action,
    hint: hintForDetailStatus(detailStatus, false),
    globalPendingDigest,
    sourcePendingDigest,
    pendingChanges: filteredChanges,
    totalPendingCount: allChanges.length,
    affectedSources
  };
}
