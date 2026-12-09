/**
 * REQ-0228 A1.2 — 运维探针披露合同（ODC，Spec §2.1／§3）。
 *
 * 本模块只做「把各探针项的原始读取结果装配成统一信封」：
 * - **唯一 Item 构造点** `buildItem`：所有分支（ok／stale／unready／forbidden）都经它；
 * - `requested` 由登记的项目录与入参独立构造，不依赖处理结果；
 * - 逐项超时与故障隔离；整体截止后未完成的项一律 `unready`＋`not_returned`；
 * - 实时来源读失败**不回退旧值**；只有 `cacheDeliverable` 项可 `ok`＋`stale_cache`。
 *
 * 不含任何 I/O；具体读取由各探针 handler 以 `ProbeItemDef.read` 注入。
 */

export type ProbeReadState = "ok" | "unready" | "forbidden";
export type ProbeFinding = "normal" | "attention";
export type ProbeCoverage = "observed" | "partial" | "unknown";

export type ProbeStale =
  | { kind: "stale_cache"; cache_age_seconds: number }
  | { kind: "stale_verification"; verified_at: string };

/** 项读取的原始结果：读失败（含原因码）或读到值。 */
export type ProbeRawRead =
  | { outcome: "unreadable"; reasons: string[]; last_known_as_of?: string }
  | {
      outcome: "value";
      as_of: string;
      finding: ProbeFinding;
      coverage?: ProbeCoverage;
      reasons?: string[];
      data: Record<string, unknown>;
      stale?: ProbeStale;
    };

export interface ProbeItemDef {
  id: string;
  /** 数据来源类别（只用固定词汇，不放路径）。 */
  sourceKind: string;
  /** 覆盖敏感项：`unready` 也恒带 `coverage_status:"unknown"`。 */
  coverageSensitive?: boolean;
  /** 仅登记为可交付旧缓存的项允许 `ok`＋`stale_cache`。 */
  cacheDeliverable?: boolean;
  /** 仅「验证与摘要绑定」的项允许 `stale_verification`。 */
  verificationBound?: boolean;
  read: () => Promise<ProbeRawRead>;
}

export interface ProbeItem {
  read_state: ProbeReadState;
  finding?: ProbeFinding;
  as_of: string | null;
  stale?: boolean;
  cache_age_seconds?: number;
  verified_at?: string;
  coverage_status?: ProbeCoverage;
  reason?: string[];
  source_kind: string;
  checked_at: string;
  last_known_as_of?: string;
  data?: Record<string, unknown>;
}

export interface ProbeSummary {
  unready: number;
  attention: number;
  forbidden: number;
  coverage_unknown: number;
}

export interface ProbeEnvelope {
  tool: string;
  checked_at: string;
  requested: string[];
  returned: string[];
  items: Record<string, ProbeItem>;
  summary: ProbeSummary;
  limits: { item_timeout_ms: number; deadline_ms: number } & Record<string, number>;
}

export const DEFAULT_PROBE_ITEM_TIMEOUT_MS = 5_000;
export const DEFAULT_PROBE_DEADLINE_MS = 10_000;

export interface RunProbeOptions {
  tool: string;
  defs: readonly ProbeItemDef[];
  /** 调用入参选定的项（缺省＝全部登记项）。 */
  requested?: readonly string[];
  now?: () => Date;
  itemTimeoutMs?: number;
  deadlineMs?: number;
  /** 项级 ACL；返回 true → `forbidden`，且不调用 `read`。 */
  itemForbidden?: (id: string) => boolean;
  /** 工具自有上限（如窗口、条数），并入信封 `limits`。 */
  extraLimits?: Record<string, number>;
}

type Ctx = { checkedAt: string };

function unready(def: ProbeItemDef, ctx: Ctx, reason: string[], lastKnownAsOf?: string): ProbeItem {
  return {
    read_state: "unready",
    reason,
    as_of: null,
    source_kind: def.sourceKind,
    checked_at: ctx.checkedAt,
    ...(def.coverageSensitive ? { coverage_status: "unknown" as const } : {}),
    ...(lastKnownAsOf ? { last_known_as_of: lastKnownAsOf } : {})
  };
}

function forbidden(def: ProbeItemDef, ctx: Ctx): ProbeItem {
  return {
    read_state: "forbidden",
    reason: ["not_granted"],
    as_of: null,
    source_kind: def.sourceKind,
    checked_at: ctx.checkedAt
  };
}

/** 唯一的 Item 构造点：任何原始读取结果都经此变成合规 Item。 */
function buildItem(def: ProbeItemDef, ctx: Ctx, raw: ProbeRawRead): ProbeItem {
  if (raw.outcome === "unreadable") {
    return unready(def, ctx, raw.reasons.length > 0 ? raw.reasons : ["read_failed"], raw.last_known_as_of);
  }
  const stale = raw.stale;
  if (stale?.kind === "stale_cache" && !def.cacheDeliverable) {
    return unready(def, ctx, ["stale_value_not_deliverable"]);
  }
  if (stale?.kind === "stale_verification" && !def.verificationBound) {
    return unready(def, ctx, ["stale_value_not_deliverable"]);
  }
  const reason = [
    ...(stale ? [stale.kind] : []),
    ...(raw.reasons ?? [])
  ];
  let coverage: ProbeCoverage | undefined;
  if (def.coverageSensitive) {
    if (raw.coverage === undefined) return unready(def, ctx, ["contract_violation"]);
    coverage = raw.coverage;
  }
  // 真值表：stale、或覆盖≠observed 时 reason 必填。
  const needsReason = stale !== undefined || (coverage !== undefined && coverage !== "observed");
  if (needsReason && reason.length === 0) return unready(def, ctx, ["contract_violation"]);
  return {
    read_state: "ok",
    finding: raw.finding,
    as_of: raw.as_of,
    stale: stale !== undefined,
    ...(stale?.kind === "stale_cache" ? { cache_age_seconds: stale.cache_age_seconds } : {}),
    ...(stale?.kind === "stale_verification" ? { verified_at: stale.verified_at } : {}),
    ...(coverage !== undefined ? { coverage_status: coverage } : {}),
    ...(reason.length > 0 ? { reason } : {}),
    source_kind: def.sourceKind,
    checked_at: ctx.checkedAt,
    data: raw.data
  };
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<{ timedOut: true } | { timedOut: false; value: T }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve({ timedOut: true }), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve({ timedOut: false, value });
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

async function resolveItem(def: ProbeItemDef, ctx: Ctx, options: RunProbeOptions, itemTimeoutMs: number): Promise<ProbeItem> {
  if (options.itemForbidden?.(def.id)) return forbidden(def, ctx);
  try {
    const outcome = await withTimeout(def.read(), itemTimeoutMs);
    if (outcome.timedOut) return unready(def, ctx, ["item_timeout"]);
    return buildItem(def, ctx, outcome.value);
  } catch {
    // 故障隔离：只暴露固定原因码，不透出异常文本（可能含路径／凭据）。
    return unready(def, ctx, ["read_failed"]);
  }
}

export function summarize(items: Record<string, ProbeItem>): ProbeSummary {
  const summary: ProbeSummary = { unready: 0, attention: 0, forbidden: 0, coverage_unknown: 0 };
  for (const item of Object.values(items)) {
    if (item.read_state === "unready") summary.unready += 1;
    if (item.read_state === "forbidden") summary.forbidden += 1;
    if (item.read_state === "ok" && item.finding === "attention") summary.attention += 1;
    if (item.coverage_status === "unknown") summary.coverage_unknown += 1;
  }
  return summary;
}

export async function runProbe(options: RunProbeOptions): Promise<ProbeEnvelope> {
  const now = options.now ?? (() => new Date());
  const ctx: Ctx = { checkedAt: now().toISOString() };
  const itemTimeoutMs = options.itemTimeoutMs ?? DEFAULT_PROBE_ITEM_TIMEOUT_MS;
  const deadlineMs = options.deadlineMs ?? DEFAULT_PROBE_DEADLINE_MS;
  const wanted = options.requested ? new Set(options.requested) : undefined;
  // requested 只由登记目录与入参决定，与处理结果无关。
  const selected = options.defs.filter((def) => !wanted || wanted.has(def.id));
  const requested = selected.map((def) => def.id);

  const settled = new Map<string, ProbeItem>();
  const work = selected.map(async (def) => {
    settled.set(def.id, await resolveItem(def, ctx, options, itemTimeoutMs));
  });
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.all(work),
    new Promise<void>((resolve) => {
      deadlineTimer = setTimeout(resolve, deadlineMs);
    })
  ]);
  if (deadlineTimer) clearTimeout(deadlineTimer);

  const items: Record<string, ProbeItem> = {};
  for (const def of selected) {
    items[def.id] = settled.get(def.id) ?? unready(def, ctx, ["not_returned"]);
  }
  return {
    tool: options.tool,
    checked_at: ctx.checkedAt,
    requested,
    returned: requested.filter((id) => items[id]?.read_state === "ok"),
    items,
    summary: summarize(items),
    limits: { ...options.extraLimits, item_timeout_ms: itemTimeoutMs, deadline_ms: deadlineMs }
  };
}

/** L2 入参校验：仅允许 `items`（已登记项 ID 的非空数组）；其它键（含 `on_demand`）一律拒绝。 */
export function parseProbeArguments(
  args: Record<string, unknown>,
  knownIds: readonly string[]
): { ok: true; requested: string[] } | { ok: false } {
  for (const key of Object.keys(args)) {
    if (key !== "items") return { ok: false };
  }
  if (args.items === undefined) return { ok: true, requested: [...knownIds] };
  if (!Array.isArray(args.items) || args.items.length === 0) return { ok: false };
  const wanted = new Set<string>();
  for (const id of args.items) {
    if (typeof id !== "string" || !knownIds.includes(id)) return { ok: false };
    wanted.add(id);
  }
  return { ok: true, requested: knownIds.filter((id) => wanted.has(id)) };
}
