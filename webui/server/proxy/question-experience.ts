/**
 * Spec 162 — question budget, failure dimensions, filter-pushdown guard,
 * published version metadata, and usage actor grouping.
 * KTX is not modified. These functions fail closed inside the Lucy proxy.
 */

import { randomUUID } from "node:crypto";
import { isUnscopedMetadataDenial } from "./unscoped-metadata-denial.js";

/** Defaults: REQ-0122 analyst workflow revision (was P1-12 60／300s／4；P1-74 active=1). */
export const QUESTION_BUDGET_MAX_CALLS = 60;
export const QUESTION_BUDGET_MAX_WALL_MS = 300_000;
/** D3 默认 900s；可用 `QUESTION_BUDGET_MAX_BUSY_MS` 覆盖。 */
export const QUESTION_BUDGET_MAX_BUSY_MS = 900_000;
/** D2 默认 8；可用 `QUESTION_BUDGET_MAX_INFLIGHT` 覆盖。 */
export const QUESTION_BUDGET_MAX_INFLIGHT = 8;
export const QUESTION_BUDGET_ABS_EXEC_MS = 120_000;
/** D4／OQ-4：失败／超时单次 busy 封顶默认 30s。 */
export const QUESTION_BUDGET_FAILED_CALL_CAP_MS = 30_000;
/** D1：轻工具独立窗上限。 */
export const QUESTION_BUDGET_MAX_META_CALLS = 200;

/**
 * P1-74／REQ-0122 D6 —— begin active 默认 3 档（可用
 * `QUESTION_BUDGET_MAX_CONTINUATIONS_WHEN_BEGIN_ACTIVE` 覆盖）；
 * begin inactive／不可用时默认 5 档（初始窗＋5 次续查＝至多 6 窗）。
 */
export const QUESTION_BUDGET_ACTIVE_MAX_CONTINUATIONS = 3;
export const QUESTION_BUDGET_INACTIVE_MAX_CONTINUATIONS = 5;

export function questionBudgetMaxBusyMs(): number {
  const configured = Number(process.env.QUESTION_BUDGET_MAX_BUSY_MS);
  if (!Number.isFinite(configured) || configured <= 0) return QUESTION_BUDGET_MAX_BUSY_MS;
  return Math.floor(configured);
}

export function questionBudgetMaxInflight(): number {
  const configured = Number(process.env.QUESTION_BUDGET_MAX_INFLIGHT);
  if (!Number.isFinite(configured) || configured <= 0) return QUESTION_BUDGET_MAX_INFLIGHT;
  return Math.floor(configured);
}

export function questionBudgetFailedCallCapMs(): number {
  const configured = Number(process.env.QUESTION_BUDGET_FAILED_CALL_CAP_MS);
  if (!Number.isFinite(configured) || configured < 0) return QUESTION_BUDGET_FAILED_CALL_CAP_MS;
  return Math.floor(configured);
}

export function questionBudgetMaxMetaCalls(): number {
  const configured = Number(process.env.QUESTION_BUDGET_MAX_META_CALLS);
  if (!Number.isFinite(configured) || configured <= 0) return QUESTION_BUDGET_MAX_META_CALLS;
  return Math.floor(configured);
}

export function questionBudgetActiveMaxContinuations(): number {
  const configured = Number(process.env.QUESTION_BUDGET_MAX_CONTINUATIONS_WHEN_BEGIN_ACTIVE);
  if (!Number.isFinite(configured) || configured < 0) return QUESTION_BUDGET_ACTIVE_MAX_CONTINUATIONS;
  return Math.floor(configured);
}

export function questionBudgetInactiveMaxContinuations(): number {
  const configured = Number(process.env.QUESTION_BUDGET_MAX_CONTINUATIONS_WHEN_BEGIN_INACTIVE);
  if (!Number.isFinite(configured) || configured < 0) return QUESTION_BUDGET_INACTIVE_MAX_CONTINUATIONS;
  return Math.floor(configured);
}

/**
 * P1-74 —— 停机载荷的结构化下一步。预算是软信封（D8）：本字段与 reason 一起
 * 表达「预算终止、不是权限拒绝」，并给出当前实况下可达的逃生动作。
 */
export type BudgetNextStep =
  | { action: "lucy_continue_question"; mode: "continue" | "new_question"; then: "retry_data_tool" }
  | { action: "lucy_begin_question"; then: "retry_data_tool" }
  | { action: "hard_budget_stop"; hints: ["ops_clear_scope"] };

/** D7：默认 settled。elapsed 只把时间判定退回流逝时间。 */
export function questionBudgetWallMode(): "settled" | "elapsed" {
  return process.env.LUCY_QUESTION_BUDGET_WALL_MODE === "elapsed" ? "elapsed" : "settled";
}

/** D7：默认 stable。legacy 回到 `turn:` / `scope:` 键。 */
export function questionBudgetScopeMode(): "stable" | "legacy" {
  return process.env.LUCY_QUESTION_BUDGET_SCOPE === "legacy" ? "legacy" : "stable";
}

/** D9：默认纳管认证路由与报表模板。off 时这两条入口不消耗预算。 */
export function questionBudgetBypassEnabled(): boolean {
  return process.env.LUCY_QUESTION_BUDGET_BYPASS !== "off";
}

/**
 * REQ-0125／案 A：默认开启。触顶后 Proxy 可内联 continue／new_question。
 * `LUCY_BUDGET_AUTO_ESCAPE=0|false|off|no` 回退 P1-74 显式-only。
 */
export function budgetAutoEscapeEnabled(): boolean {
  const raw = String(process.env.LUCY_BUDGET_AUTO_ESCAPE ?? "1").trim().toLowerCase();
  return !(raw === "0" || raw === "false" || raw === "off" || raw === "no");
}

export type BudgetAutoEscapeRound = {
  mode: "continue" | "new_question";
  ok: boolean;
  reason?: string;
};

/**
 * REQ-0125：对 `question_budget_exhausted` 停机决策尝试内联声明＋再消费。
 * 不处理 `lucy_begin_question` 硬停（仍须调用方 begin）；不突破续档上界。
 */
export async function applyBudgetAutoEscape(input: {
  budget: QuestionBudget;
  decision: BudgetDecision;
  declareScopeKey: string;
  now?: number;
  maxRounds?: number;
  consumeAgain: (continueToken: string) => Promise<BudgetDecision>;
}): Promise<{ decision: BudgetDecision; escapes: BudgetAutoEscapeRound[] }> {
  const escapes: BudgetAutoEscapeRound[] = [];
  if (!budgetAutoEscapeEnabled()) {
    return { decision: input.decision, escapes };
  }
  let decision = input.decision;
  const maxRounds = Math.max(1, Math.min(16, input.maxRounds ?? 8));
  const now = input.now ?? Date.now();
  while (
    escapes.length < maxRounds
    && decision.action === "stop"
    && decision.reason === "question_budget_exhausted"
  ) {
    const token = typeof decision.continueToken === "string" ? decision.continueToken : "";
    if (!token) break;

    let mode: ContinuationMode | null = null;
    if (decision.continuable === true) {
      mode = "continue";
    } else if (
      decision.nextStep
      && decision.nextStep.action === "lucy_continue_question"
      && decision.nextStep.mode === "new_question"
    ) {
      mode = "new_question";
    } else {
      break;
    }

    const declared = await input.budget.declareContinuation(
      input.declareScopeKey,
      token,
      now,
      mode
    );
    if (!declared.ok) {
      escapes.push({ mode, ok: false, reason: declared.reason });
      break;
    }
    escapes.push({ mode, ok: true });
    decision = await input.consumeAgain(token);
  }
  return { decision, escapes };
}

/** 与 Spec §6.1 一致：`userId|tokenHashPrefix`。字段同 turn 归属身份，分隔符用 `|` 以便从作用域键还原。 */
export function budgetIdentityKey(userId: string, tokenHashPrefix: string): string {
  return `${userId}|${tokenHashPrefix}`;
}

export function budgetScopeKey(identityKey: string, sessionId?: string | null): string {
  const session = sessionId && sessionId.length > 0 ? sessionId : "-";
  return `bq:${identityKey}:${session}`;
}

/** D1：重查询主桶（次数／busy／query inflight）。 */
const QUERY_TIER_TOOLS = new Set([
  "lucy_query",
  "lucy_certified_route",
  "lucy_report_template",
]);

/** D1：轻元数据／Wiki／Metric 独立窗计数（不占 calls／busy／query inflight）。 */
const METADATA_TIER_TOOLS = new Set([
  "lucy_read_source",
  "lucy_freshness",
  "lucy_explain_query",
  "wiki_search",
  "wiki_read",
  "metric_search",
  "metric_get",
  "lucy_metric_search",
  "lucy_metric_read",
]);

/**
 * 走通用 `tools/call` 预算闸的工具（lucy_query ∪ metadata）。
 * `lucy_certified_route`／`lucy_report_template` 仍属 query-tier，但只由旁路入口计费，
 * 不得再进本集合，否则会与旁路 double-charge（SC-36／SC-46）。
 */
const DATA_TOOLS = new Set(["lucy_query", ...METADATA_TIER_TOOLS]);

export type BudgetToolTier = "query" | "metadata" | "none";

export function classifyBudgetTier(toolName: string | undefined): BudgetToolTier {
  if (!toolName) return "none";
  if (QUERY_TIER_TOOLS.has(toolName)) return "query";
  if (METADATA_TIER_TOOLS.has(toolName)) return "metadata";
  return "none";
}

const ACL_REASONS = new Set([
  "wiki_forbidden",
  "raw_query_forbidden",
  "agent_disabled",
]);


export type FailureDimension = "" | "引擎超时与并发" | "过滤条件下推" | "用法与语义" | "权限拒绝";
export type UsageGroup = "使用人" | "Agent" | "自动化调用";
export type ActorKind = "person" | "automation";

export type PublishedVersion = {
  version: string;
  businessDate: string;
  valueKind: "实际" | "预测";
};

/** `meta`＝D1 轻工具窗触顶（停机 reason 仍为 question_budget_exhausted；OQ-6＝A）。 */
export type BudgetExhaustedBy = "calls" | "busy" | "wall" | "both" | "meta";
export type BudgetSnapshotEventKind = "budget_stop" | "continuation_rollover";

/** REQ-030-035／P1-14 — retrospective audit snapshot (args_summary.budgetSnapshot). */
export type BudgetSnapshot = {
  schemaVersion: "lucy-budget-snapshot/v1";
  eventKind: BudgetSnapshotEventKind;
  exhaustedBy: BudgetExhaustedBy;
  calls: number;
  busyMs: number;
  elapsedMs: number | null;
  attempts: number;
  maxCalls: number;
  maxBusyMs: number;
  maxWallMs: number;
  wallMode: "settled" | "elapsed";
  windowId: number;
  round: number;
  continuations: number;
  archivedBusyMsByWindow: Record<string, number>;
};

export type BudgetStop = {
  action: "stop";
  reason: "question_budget_exhausted" | "question_budget_unavailable";
  partial: true;
  continueToken: string;
  continuable: boolean;
  continuationPresented?: boolean;
  continuationMatched?: boolean;
  continuationCreditLeft?: boolean;
  canContinueByCapability?: boolean;
  /** P1-74 / D4：结构化下一步；active 硬停指向 begin，inactive 硬停指向 mode=new_question。 */
  nextStep?: BudgetNextStep;
  /** Present on real exhaustion stops; never on unavailable. */
  budgetSnapshot?: BudgetSnapshot;
};

export type BudgetConcurrencyNextStep = {
  action: "reduce_concurrency_and_retry";
  max_inflight: number;
};

/** REQ-0122 D2：预算层查询并发超限信封（可重试）。 */
export type BudgetConcurrencyReject = {
  action: "reject";
  reason: "question_budget_concurrency_exceeded";
  retryable: true;
  retryAfterMs: number;
  nextStep: BudgetConcurrencyNextStep;
};

export function budgetConcurrencyReject(
  maxInflight = questionBudgetMaxInflight(),
  retryAfterMs = 1_000
): BudgetConcurrencyReject {
  return {
    action: "reject",
    reason: "question_budget_concurrency_exceeded",
    retryable: true,
    retryAfterMs,
    nextStep: { action: "reduce_concurrency_and_retry", max_inflight: maxInflight }
  };
}

/** REQ-0122 D4／OQ-4：窄失败封顶集合；`no_data` 不封顶。 */
export type BudgetFailedKind =
  | "timed_out"
  | "upstream_disconnect"
  | "tool_is_error"
  | "no_data";

const FAILED_KIND_CAP_ELIGIBLE = new Set<BudgetFailedKind>([
  "timed_out",
  "upstream_disconnect",
  "tool_is_error",
]);

export function isFailedKindCapEligible(kind: BudgetFailedKind | null | undefined): boolean {
  return Boolean(kind && FAILED_KIND_CAP_ELIGIBLE.has(kind));
}

export type BudgetSettleFlags = {
  timeoutUnconfirmed?: boolean;
  clientDisconnected?: boolean;
  failedKind?: BudgetFailedKind;
};

export type BudgetSettlementResult = {
  settled: boolean;
  timeoutUnconfirmed?: boolean;
  clientDisconnected?: boolean;
  rawDeltaMs?: number;
  billedBusyMs?: number;
  failedKind?: BudgetFailedKind;
};

export type BudgetReceipt = {
  scopeKey: string;
  windowId: number;
  round: number;
  generation?: number;
  requestId: string;
};

function sameWindow(a: BudgetState, b: BudgetState | BudgetReceipt): boolean {
  return (a.round ?? 0) === (b.round ?? 0) && (a.windowId ?? 0) === (b.windowId ?? 0)
    && (b.generation === undefined || (a.generation ?? 0) === b.generation);
}

export type BudgetTicket = BudgetReceipt & {
  startMonoMs: number;
  settled: boolean;
  /** 代理在结算前可写入；settle 优先读 flags.failedKind，其次本字段。 */
  failedKind?: BudgetFailedKind;
};

export type BudgetAllow = {
  action: "allow";
  ticket?: BudgetTicket;
  metaReceipt?: BudgetReceipt;
  continued?: boolean;
  /** P1-74：本次准入兑现了一个 mode=new_question 重开声明（新问询生命周期）。 */
  reopened?: boolean;
  /** Pre-rollover snapshot when `continued` is true (REQ-030-035 R3b). */
  budgetSnapshot?: BudgetSnapshot;
};

export type BudgetDecision = BudgetAllow | BudgetStop | BudgetConcurrencyReject;

/**
 * Classify which budget dimension(s) are exhausted at `now`.
 * Query predicates match `isQueryExhausted`；仅轻工具触顶时返回 `meta`。
 */
export function classifyExhaustion(state: BudgetState, now: number): BudgetExhaustedBy | null {
  const wallMode = questionBudgetWallMode();
  const callsExhausted = (state.calls ?? 0) >= QUESTION_BUDGET_MAX_CALLS;
  const timeExhausted = wallMode === "elapsed"
    ? now - state.startedAt >= QUESTION_BUDGET_MAX_WALL_MS
    : (state.busyMs ?? 0) >= questionBudgetMaxBusyMs();
  if (callsExhausted || timeExhausted) {
    if (callsExhausted && timeExhausted) return "both";
    if (callsExhausted) return "calls";
    return wallMode === "elapsed" ? "wall" : "busy";
  }
  if ((state.metaCalls ?? 0) >= questionBudgetMaxMetaCalls()) return "meta";
  return null;
}

/** Build a desensitized retrospective snapshot. Throws if state is not exhausted. */
export function buildBudgetSnapshot(input: {
  eventKind: BudgetSnapshotEventKind;
  state: BudgetState;
  now: number;
}): BudgetSnapshot {
  const exhaustedBy = classifyExhaustion(input.state, input.now);
  if (!exhaustedBy) {
    throw new Error("buildBudgetSnapshot: state is not exhausted");
  }
  const wallMode = questionBudgetWallMode();
  const archived = { ...(input.state.archivedBusyMsByWindow ?? {}) };
  return {
    schemaVersion: "lucy-budget-snapshot/v1",
    eventKind: input.eventKind,
    exhaustedBy,
    calls: input.state.calls ?? 0,
    busyMs: input.state.busyMs ?? 0,
    elapsedMs: wallMode === "elapsed" ? Math.max(0, input.now - input.state.startedAt) : null,
    attempts: input.state.attempts ?? 0,
    maxCalls: QUESTION_BUDGET_MAX_CALLS,
    maxBusyMs: questionBudgetMaxBusyMs(),
    maxWallMs: QUESTION_BUDGET_MAX_WALL_MS,
    wallMode,
    windowId: input.state.windowId ?? 0,
    round: input.state.round ?? 0,
    continuations: input.state.continuations ?? 0,
    archivedBusyMsByWindow: archived
  };
}

/**
 * P1-74 / REQ-030-095 — 逃生模式。`continue`＝同一问询续查换窗；
 * `new_question`＝inactive 硬停后的预算专用重开（无 begin 副作用）。
 * 旧客户端只传 token 时按 `continue` 处理。
 */
export type ContinuationMode = "continue" | "new_question";

export type ContinuationDeclaration =
  | { ok: true; idempotent?: boolean; declared?: boolean; reopen?: boolean; windowId?: number; round?: number }
  | {
      ok: false;
      reason:
        | "question_budget_unavailable"
        | "pending_exists"
        | "no_credit"
        | "not_exhausted"
        | "not_hard_stopped"
        | "use_begin_question"
        | "mismatch"
        | "invalid_arguments";
    };

/**
 * A budget stop caused by the durable store being unreadable/unwritable, not by
 * the budget being spent. It must never be recorded as a budget-termination
 * credential: doing so would let a storage fault masquerade as a legitimate
 * `budget_stopped` fact in the audit trail.
 */
export function isBudgetUnavailable(stop: BudgetStop): boolean {
  return stop.reason === "question_budget_unavailable";
}

export type BudgetState = {
  /** Budget window. A continuation resets this. */
  startedAt: number;
  /** Question age for the slow mark. A continuation does not reset this. */
  originStartedAt: number;
  calls: number;
  continuations: number;
  /**
   * Lucy v0.25 / L25-09 B16 —— 预算四维：
   *   1. 业务调用数（data tool 调用）
   *   2. 尝试次数（execution attempts，含被拒与重试）
   *   3. 墙钟（originStartedAt 起算，续跑不重置）
   *   4. 并发占用（peakConcurrency）
   *
   * **重连与省略 `begin_question` 不重置任何一档**（Spec §10.3）。
   */
  attempts: number;
  peakConcurrency: number;
  currentConcurrency: number;
  /**
   * 兜底作用域键（无 turnId 时使用）。按凭证 / 会话级上限兜底，
   * 不再直接放行（Spec §10.3 / B24）。
   *
   * 可选：持久化实现不需要重复存它（键就是主键）。
   */
  scopeKey?: string | null;
  round?: number;
  turnId?: string | null;
  windowId?: number;
  busyMs?: number;
  inflight?: number;
  /** D1：轻工具本窗计数；缺省／旧行视为 0。换窗与 begin 同步清零。 */
  metaCalls?: number;
  pendingToken?: string | null;
  presentedToken?: string | null;
  /**
   * P1-74 / D2：续查档数策略在**问询生命周期建立时**快照 —— begin 建立时记
   * `active`（1 档）；无 begin 的新生命周期记 `inactive`（默认 5 档）。
   * 旧行缺该字段时仅按持久 turnId 推导一次（有 turn=active，否则 inactive）
   * 并在下一次同事务提交中落库；重启后不得按当前参与态重新快照。
   */
  continuationPolicy?: "active" | "inactive";
  /** P1-74 / Task 1b：代次。begin／续查换窗／重开均 +1；幂等键含代次，旧凭证不得跨代兑现。 */
  generation?: number;
  /** P1-74 / Task 2：mode=new_question 的两段式声明（与 pendingToken 互斥）。 */
  pendingReopen?: { token: string; round: number; windowId: number; generation: number } | null;
  archivedBusyMsByWindow?: Record<string, number>;
  /** 内存标志：已从持久层装载。不是「内存里已有键」。 */
  loaded?: boolean;
  /** 只存在于本进程内存，不写入预算表。 */
  processUnavailable?: boolean;
  commitUnverified?: boolean;
  unverifiedKey?: string | null;
};

export type BudgetLoadResult = BudgetState | { row: BudgetState; appliedKeys?: string[] } | null;

/**
 * B16 / B24 —— 预算持久化接口。
 *
 * `save` 在支持幂等键的实现里返回权威行。返回 void 的旧实现仍可用：
 * 调用方把候选态当作已发布行。重复键不得覆盖已提交行。
 */
export interface BudgetPersistence {
  /** The SQLite adapter uses optimistic preconditions and a shared scope deadline. */
  versioned?: boolean;
  load(scopeKey: string, deadlineMs?: number, recovery?: boolean): Promise<BudgetLoadResult>;
  save(
    scopeKey: string,
    state: BudgetState,
    idempotencyKey?: string,
    expected?: BudgetState | null,
    deadlineMs?: number,
    recovery?: boolean
  ): Promise<void | { row: BudgetState; appliedKeys: string[]; duplicate?: boolean }>;
  listScopes(): Promise<string[]>;
}
/**
 * Spec 162 §7.2 之外的兜底上限（无显式 turnId 时按凭证 / 会话级兜底）。
 * 取值与显式问询的默认上限同量级，避免「省略 begin_question 即可无限调用」。
 */
export const SCOPE_BUDGET_MAX_CALLS = QUESTION_BUDGET_MAX_CALLS;
export const SCOPE_BUDGET_MAX_WALL_MS = QUESTION_BUDGET_MAX_WALL_MS;

export function questionBudgetEnabled(): boolean {
  return process.env.LUCY_QUESTION_BUDGET !== "off";
}

export function filterPushdownGuardEnabled(): boolean {
  return process.env.LUCY_FILTER_PUSHDOWN_GUARD !== "off";
}

export function isQuestionDataTool(tool: string | undefined): boolean {
  return Boolean(tool && DATA_TOOLS.has(tool));
}

class StaleBudgetSnapshot extends Error {}

export class QuestionBudget {
  private readonly turns = new Map<string, BudgetState>();
  private persistence: BudgetPersistence | null = null;

  /**
   * D-24：同一作用域的「加载持久态 → 判定 → 落库」必须**串行**。
   *
   * 缺陷：首次消费某个作用域时，状态要从持久层 `await load()`。两个并发请求
   * 会同时看到「内存里没有这个作用域」，各自 load 到同一份旧计数（如 calls=19），
   * 各自 +1 后都判定为放行 —— 于是**实际执行次数会超过上限**，而落库仍按上限封顶，
   * 硬上限被并发在途请求穿透。
   *
   * 修法：按作用域串行化这一段。**不引入多副本锁** —— Lucy 是单实例／单副本
   * 边界，进程内串行即已封住这个窗口。
   */
  private readonly scopeQueues = new Map<string, Promise<void>>();
  private readonly deadlines = new Map<string, number>();
  private readonly durable = new Map<string, BudgetState | null>();
  private readonly unconfirmed = new Map<string, BudgetState>();
  private readonly pendingSettlements = new Map<string, Map<string, { ticket: BudgetTicket; billed: number }>>();
  private readonly lastMeta = new Map<string, BudgetReceipt>();

  private remaining(scopeKey: string): number {
    return Math.max(0, (this.deadlines.get(scopeKey) ?? performance.now() + 2000) - performance.now());
  }

  /** D-24：把 fn 排进 scopeKey 的串行队列（前一环失败不影响后一环）。 */
  private async withScopeSerialization<T>(scopeKey: string, fn: () => Promise<T>, waitMs = 2000): Promise<T> {
    const deadline = performance.now() + Math.min(2000, waitMs);
    const previous = this.scopeQueues.get(scopeKey) ?? Promise.resolve();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate);
    this.scopeQueues.set(scopeKey, tail);
    await previous;
    this.deadlines.set(scopeKey, deadline);
    try {
      for (;;) {
        // Reload durable state before deciding. Worker replacement never ends
        // an in-flight request; the main process keeps its live occupancy.
        const state = this.turns.get(scopeKey);
        if (state && this.persistence?.versioned && !state.commitUnverified) state.loaded = false;
        try {
          return await fn();
        } catch (error) {
          if (!(error instanceof StaleBudgetSnapshot)) throw error;
          // Only CAS conflicts are safe to re-decide. The original deadline stays fixed.
        }
      }
    } finally {
      this.deadlines.delete(scopeKey);
      release();
      // 只有仍是队尾时才清掉，避免把后来者的等待句柄删掉。
      if (this.scopeQueues.get(scopeKey) === tail) this.scopeQueues.delete(scopeKey);
    }
  }

  /** B16：注入持久化实现（生产由调用方在启动时装配）。 */
  setPersistence(persistence: BudgetPersistence | null): void {
    this.persistence = persistence;
  }

  /**
   * B16 / B24 —— 预算作用域键。
   *
   * 有 turnId → `turn:<turnId>`。
   * 无 turnId → `scope:<credential/session>`（兜底作用域）。
   * 两者都**不**因重连或省略 `begin_question` 而重置。
   */
  private scopeKeyFor(turnId: string | undefined, fallbackScope?: string): string {
    if (turnId) return `turn:${turnId}`;
    return `scope:${fallbackScope ?? "anonymous"}`;
  }

  /**
   * 消费预算（同步路径）。
   *
   * - 有 turnId → 问询级上限。
   * - 无 turnId → 按**凭证 / 会话级上限兜底**（B24），不再直接放行。
   *
   * 生产代理使用 `consumePersisted`（异步、落库）；本同步方法保留给
   * 纯内存场景与既有测试。
   */
  private readonly memoryKeys = new Map<string, Set<string>>();
  private monoClock: () => number = () => performance.now();

  /** 测试注入单调时钟。生产用 `performance.now()`。 */
  setMonoClock(clock: () => number): void {
    this.monoClock = clock;
  }

  monoNow(): number {
    return this.monoClock();
  }

  consume(
    turnId: string | undefined,
    now: number,
    continueToken?: string,
    fallbackScope?: string
  ): BudgetAllow | BudgetStop {
    const scopeKey = this.scopeKeyFor(turnId, fallbackScope);
    let state = this.turns.get(scopeKey);
    if (!state) {
      state = this.freshState(scopeKey, now);
      state.loaded = true;
      this.turns.set(scopeKey, state);
    }
    const decision = this.applyConsume(scopeKey, state, now, continueToken, turnId, true, false);
    return decision.action === "reject"
      ? {
          action: "stop",
          reason: "question_budget_exhausted",
          partial: true,
          continueToken: state.presentedToken ?? turnId ?? "",
          continuable: false
        }
      : decision;
  }

  /**
   * 消费预算（持久化路径）。
   *
   * 有 `identityKey` 且作用域模式为 stable 时，键是 `bq:<identity>:<session>`。
   * 未传身份时保持 `turn:` / `scope:`，供既有并发测试使用。
   * 持久化不可用时失败关闭，原因是 `question_budget_unavailable`。
   */
  async consumePersisted(
    turnId: string | undefined,
    now: number,
    continueToken?: string,
    fallbackScope?: string,
    options?: {
      identityKey?: string;
      sessionId?: string | null;
      canContinue?: boolean;
      /** P1-74：该身份是否可调用 `lucy_begin_question`（active 硬停的 next_step 指向 begin）。 */
      canBegin?: boolean;
      /** REQ-0122 D1：工具分层；缺省按 query（旁路入口／旧调用方）。 */
      toolName?: string;
      canDispatch?: () => boolean;
      /** Remaining time after this admission's prior persistence waits. */
      persistenceWaitMs?: number;
    }
  ): Promise<BudgetDecision> {
    const scopeKey = this.resolveScopeKey(turnId, fallbackScope, options);
    const tier = classifyBudgetTier(options?.toolName ?? "lucy_query");
    if (tier === "none") {
      return { action: "allow" };
    }
    const waitMs = options?.persistenceWaitMs ?? 2000;
    if (!Number.isFinite(waitMs) || waitMs <= 0) return this.unavailableStop();
    return this.withScopeSerialization(scopeKey, async () => {
      if (this.remaining(scopeKey) <= 0) return this.unavailableStop();
      const state = await this.loadState(scopeKey, now);
      if (state.processUnavailable) return this.unavailableStop(state);
      // 查询并发只约束 query-tier；轻工具不占 query inflight。
      if (tier === "query" && (state.inflight ?? 0) >= questionBudgetMaxInflight()) {
        return budgetConcurrencyReject();
      }
      const canContinue = options?.canContinue ?? true;
      const canBegin = options?.canBegin ?? false;
      const decision = this.decideConsume(state, now, continueToken, turnId, canContinue, canBegin, tier);
      if (decision.kind === "reject") {
        return budgetConcurrencyReject();
      }
      if (options?.canDispatch?.() === false) return this.unavailableStop(state);
      const committed = await this.commit(scopeKey, decision.candidate, decision.idempotencyKey, now);
      if (!committed) return this.unavailableStop(state);
      if (decision.kind === "stop") {
        return this.stopFrom(
          committed,
          canContinue,
          canBegin,
          decision.presented,
          decision.matched,
          decision.exhaustionSnapshot
        );
      }
      // A confirmed debit can outlive its client. Reconcile this operation
      // under the same key on the next scope read; never dispatch it late.
      if (options?.canDispatch?.() === false || this.remaining(scopeKey) <= 0) {
        this.markUnconfirmed(scopeKey, state, committed, decision.idempotencyKey);
        return this.unavailableStop(state);
      }
      const receipt: BudgetReceipt = {
        scopeKey, windowId: committed.windowId ?? 0, round: committed.round ?? 0,
        generation: committed.generation ?? 0, requestId: decision.requestId
      };
      if (decision.kind === "allow-meta") {
        this.lastMeta.set(scopeKey, receipt);
        return {
          action: "allow",
          metaReceipt: receipt,
          continued: decision.continued,
          reopened: decision.reopened,
          ...(decision.exhaustionSnapshot ? { budgetSnapshot: decision.exhaustionSnapshot } : {})
        };
      }
      const ticket: BudgetTicket = {
        ...receipt,
        startMonoMs: this.monoNow(),
        settled: false
      };
      return {
        action: "allow",
        ticket,
        continued: decision.continued,
        reopened: decision.reopened,
        ...(decision.exhaustionSnapshot ? { budgetSnapshot: decision.exhaustionSnapshot } : {})
      };
    }, waitMs);
  }

  /** 装载作用域，供归属冻结之前恢复 turnId。 */
  async preload(identityKey: string, sessionId: string | null | undefined, now = Date.now()): Promise<BudgetState | null> {
    if (questionBudgetScopeMode() !== "stable") return null;
    const scopeKey = budgetScopeKey(identityKey, sessionId);
    return this.withScopeSerialization(scopeKey, () => this.loadState(scopeKey, now));
  }

  /**
   * REQ-0218 D2 ② — 只读本次请求预算作用域的续查策略。
   *
   * 作用域与现有 `beginQuestion` / `consumePersisted` 同一解析规则：
   * - `stable`：身份键＋`lucySessionId`；
   * - `legacy`：请求头执行 turn 键，无 turn 时为兜底作用域。
   *
   * 读取失败或持久态不可用（`processUnavailable` / `commitUnverified`）返回
   * `readable: false`；调用方据此拒绝「仅登记」，与预算可见性异常时隐藏的方向一致。
   */
  async readContinuationPolicy(input: {
    identityKey?: string;
    sessionId?: string | null;
    turnId?: string;
    fallbackScope?: string;
    now?: number;
  }): Promise<
    | { readable: true; continuationPolicy: "active" | "inactive" }
    | { readable: false; reason: "question_budget_unavailable" }
  > {
    const scopeKey = this.resolveScopeKey(
      input.turnId,
      input.fallbackScope,
      input.identityKey ? { identityKey: input.identityKey, sessionId: input.sessionId } : undefined
    );
    // 只读判定：不得把本次探测写进进程预算缓存（T02b 复审 P2）。
    const state = await this.loadState(scopeKey, input.now ?? Date.now(), false);
    if (state.processUnavailable || state.commitUnverified) {
      return { readable: false, reason: "question_budget_unavailable" };
    }
    return {
      readable: true,
      continuationPolicy: state.continuationPolicy === "active" ? "active" : "inactive"
    };
  }

  /**
   * P1-74 —— `lucy_continue_question` 两段式声明（永不直接换窗／消费）。
   *
   * `mode=continue`（默认）：同一问询续查。旧客户端只传 token 即走此分支。
   * `mode=new_question`：inactive 硬停后的预算专用重开 —— 仅接受 inactive 已硬停
   * 状态，校验硬停凭证；active 生命周期必须走 `lucy_begin_question`。
   * 两类 pending 互斥；幂等键含 round＋windowId＋generation＋token。
   */
  async declareContinuation(
    scopeKey: string,
    token: string,
    now = Date.now(),
    mode: ContinuationMode = "continue"
  ): Promise<ContinuationDeclaration> {
    if (mode !== "continue" && mode !== "new_question") {
      return { ok: false, reason: "invalid_arguments" };
    }
    return this.withScopeSerialization(scopeKey, async () => {
      const state = await this.loadState(scopeKey, now);
      if (state.processUnavailable) return { ok: false, reason: "question_budget_unavailable" };

      if (mode === "new_question") {
        if (state.continuationPolicy === "active") return { ok: false, reason: "use_begin_question" };
        if (!this.isExhausted(state, now) || (state.continuations ?? 0) < this.maxContinuationsFor(state)) {
          // 不得用新开绕过同一问询的剩余续查档。
          return { ok: false, reason: "not_hard_stopped" };
        }
        if (token !== state.presentedToken) return { ok: false, reason: "mismatch" };
        const pending = state.pendingReopen;
        if (
          pending
          && pending.token === token
          && pending.round === (state.round ?? 0)
          && pending.windowId === (state.windowId ?? 0)
          && pending.generation === (state.generation ?? 0)
        ) {
          return { ok: true, idempotent: true, reopen: true };
        }
        if (this.hasPending(state)) return { ok: false, reason: "pending_exists" };
        const candidate = this.cloneState(state);
        candidate.pendingReopen = {
          token,
          round: state.round ?? 0,
          windowId: state.windowId ?? 0,
          generation: state.generation ?? 0
        };
        const published = await this.commit(
          scopeKey,
          candidate,
          `reopen:${candidate.round}:${candidate.windowId}:${candidate.generation}:${token}`,
          now
        );
        if (!published) return { ok: false, reason: "question_budget_unavailable" };
        return { ok: true, declared: true, reopen: true, windowId: published.windowId, round: published.round };
      }

      if (state.pendingToken === token) return { ok: true, idempotent: true };
      if (this.hasPending(state)) return { ok: false, reason: "pending_exists" };
      if ((state.continuations ?? 0) >= this.maxContinuationsFor(state)) return { ok: false, reason: "no_credit" };
      if (!this.isExhausted(state, now)) return { ok: false, reason: "not_exhausted" };
      if (token !== state.presentedToken) return { ok: false, reason: "mismatch" };
      const candidate = this.cloneState(state);
      candidate.pendingToken = token;
      const published = await this.commit(
        scopeKey,
        candidate,
        `declare:${candidate.round}:${candidate.windowId}:${candidate.generation}:${token}`,
        now
      );
      if (!published) return { ok: false, reason: "question_budget_unavailable" };
      return { ok: true, declared: true, windowId: published.windowId, round: published.round };
    });
  }

  async beginQuestion(input: {
    identityKey: string;
    sessionId?: string | null;
    turnId: string;
    now?: number;
  }): Promise<{ ok: true; previousTurnId: string | null; state: BudgetState } | { ok: false; reason: "question_budget_unavailable" }> {
    const now = input.now ?? Date.now();
    const scopeKey = questionBudgetScopeMode() === "legacy"
      ? this.scopeKeyFor(input.turnId)
      : budgetScopeKey(input.identityKey, input.sessionId);
    return this.withScopeSerialization(scopeKey, async () => {
      const state = await this.loadState(scopeKey, now);
      if (state.processUnavailable || state.commitUnverified) {
        return { ok: false, reason: "question_budget_unavailable" };
      }
      const candidate = this.cloneState(state);
      // Spec 162 §6.5：`state.turnId != null` 判空（空串也是「有旧轮次」），
      // 与伪代码一致，避免空串 turnId 让轮次不推进。
      if (state.turnId != null || (state.calls ?? 0) > 0 || (state.busyMs ?? 0) > 0 || (state.metaCalls ?? 0) > 0) {
        this.addArchived(candidate, state.round ?? 0, state.windowId ?? 0, state.busyMs ?? 0);
      }
      if (state.turnId != null) candidate.round = (state.round ?? 0) + 1;
      else candidate.round = Math.max(1, state.round ?? 0);
      const previousTurnId = state.turnId ?? null;
      candidate.turnId = input.turnId;
      candidate.calls = 0;
      candidate.busyMs = 0;
      candidate.metaCalls = 0;
      candidate.windowId = (state.windowId ?? 0) + 1;
      candidate.continuations = 0;
      candidate.pendingToken = null;
      candidate.presentedToken = null;
      // P1-74：begin 建立 active 生命周期 —— 续查档数快照为 1（D2），代次前进，
      // 并清掉两类 pending（旧窗口凭证不得跨代兑现）。
      candidate.continuationPolicy = "active";
      candidate.generation = (state.generation ?? 0) + 1;
      candidate.pendingReopen = null;
      candidate.originStartedAt = now;
      candidate.startedAt = now;
      const published = await this.commit(scopeKey, candidate, `begin:${input.turnId}`, now);
      if (!published) return { ok: false, reason: "question_budget_unavailable" };
      return { ok: true, previousTurnId, state: published };
    });
  }

  async settle(
    ticket: BudgetTicket,
    endMonoMs: number,
    flags?: BudgetSettleFlags
  ): Promise<BudgetSettlementResult> {
    if (ticket.settled) return { settled: true };
    return this.withScopeSerialization(ticket.scopeKey, async () => {
      if (ticket.settled) return { settled: true };
      const rawDelta = Math.min(
        QUESTION_BUDGET_ABS_EXEC_MS,
        Math.max(0, endMonoMs - ticket.startMonoMs)
      );
      const failedKind = flags?.failedKind ?? ticket.failedKind;
      const billedDelta = isFailedKindCapEligible(failedKind)
        ? Math.min(rawDelta, questionBudgetFailedCallCapMs())
        : rawDelta;
      const backlog = this.pendingSettlements.get(ticket.scopeKey) ?? new Map();
      if (!backlog.has(ticket.requestId)) backlog.set(ticket.requestId, { ticket, billed: billedDelta });
      this.pendingSettlements.set(ticket.scopeKey, backlog);
      const state = await this.loadState(ticket.scopeKey, Date.now());
      const committed = !state.processUnavailable && ticket.settled;
      if (!committed) {
        return {
          settled: false,
          timeoutUnconfirmed: flags?.timeoutUnconfirmed,
          clientDisconnected: flags?.clientDisconnected,
          rawDeltaMs: rawDelta,
          billedBusyMs: billedDelta,
          ...(failedKind ? { failedKind } : {})
        };
      }
      ticket.settled = true;
      return {
        settled: true,
        timeoutUnconfirmed: flags?.timeoutUnconfirmed,
        clientDisconnected: flags?.clientDisconnected,
        rawDeltaMs: rawDelta,
        billedBusyMs: billedDelta,
        ...(failedKind ? { failedKind } : {})
      };
    });
  }

  /**
   * REQ-0122／UAT F1 修复：容量舱壁拒绝后的对称退账（query 桶）。
   *
   * 预算层 consume 先于 capacity tryAcquire；capacity 拒绝时该次调用不会产生
   * settle，若不退账则 calls／inflight 各泄漏 1（审计铁证：8 成交＋1 拒绝 ⇒
   * calls=9）。本方法按 ticket 幂等退回 admit 的全部计数；窗口已滚动或已
   * settle 时不退（避免跨窗误退／双退）。
   */
  async refundQueryAdmission(ticket: BudgetTicket): Promise<{ refunded: boolean }> {
    if (ticket.settled) return { refunded: false };
    return this.withScopeSerialization(ticket.scopeKey, async () => {
      if (ticket.settled) return { refunded: false };
      const state = await this.loadState(ticket.scopeKey, Date.now());
      if (state.processUnavailable || state.commitUnverified) return { refunded: false };
      if (!sameWindow(state, ticket) || this.memoryKeys.get(ticket.scopeKey)?.has(`settle:${ticket.requestId}`)) {
        return { refunded: false };
      }
      const candidate = this.cloneState(state);
      candidate.calls = Math.max(0, (candidate.calls ?? 0) - 1);
      candidate.attempts = Math.max(0, (candidate.attempts ?? 0) - 1);
      candidate.inflight = Math.max(0, (candidate.inflight ?? 0) - 1);
      candidate.currentConcurrency = Math.max(0, (candidate.currentConcurrency ?? 0) - 1);
      const committed = await this.commit(ticket.scopeKey, candidate, `refund:${ticket.requestId}`, Date.now());
      if (!committed) return { refunded: false };
      ticket.settled = true;
      return { refunded: true };
    });
  }

  /**
   * REQ-0122／UAT F1 修复：容量舱壁（元数据池）拒绝后的对称退账（meta 桶）。
   * Reuse the admission identity on every retry. Production always supplies
   * the receipt; the single-request API can still use the last admission.
   */
  async refundMetaAdmission(scopeKey: string, receipt = this.lastMeta.get(scopeKey)): Promise<{ refunded: boolean }> {
    if (!receipt || receipt.scopeKey !== scopeKey) return { refunded: false };
    return this.withScopeSerialization(scopeKey, async () => {
      const state = await this.loadState(scopeKey, Date.now());
      const refundKey = `refund-meta:${receipt.requestId}`;
      const keys = this.memoryKeys.get(scopeKey);
      if (state.processUnavailable || state.commitUnverified || !sameWindow(state, receipt)
          || !keys?.has(`admit-meta:${receipt.requestId}`) || keys.has(refundKey) || !state.metaCalls) {
        return { refunded: false };
      }
      const candidate = this.cloneState(state);
      candidate.metaCalls = state.metaCalls - 1;
      candidate.attempts = Math.max(0, candidate.attempts - 1);
      const committed = await this.commit(scopeKey, candidate, refundKey, Date.now());
      return { refunded: Boolean(committed) };
    });
  }

  private applyConsume(
    scopeKey: string,
    state: BudgetState,
    now: number,
    continueToken: string | undefined,
    turnId: string | undefined,
    canContinue: boolean,
    canBegin: boolean,
    tier: BudgetToolTier = "query"
  ): BudgetDecision {
    const decided = this.decideConsume(state, now, continueToken, turnId, canContinue, canBegin, tier);
    if (decided.kind === "reject") {
      return budgetConcurrencyReject();
    }
    Object.assign(state, decided.candidate);
    this.turns.set(scopeKey, state);
    if (decided.kind === "stop") {
      return this.stopFrom(state, canContinue, canBegin, decided.presented, decided.matched, decided.exhaustionSnapshot);
    }
    if (decided.kind === "allow-meta") {
      return {
        action: "allow",
        continued: decided.continued,
        reopened: decided.reopened,
        ...(decided.exhaustionSnapshot ? { budgetSnapshot: decided.exhaustionSnapshot } : {})
      };
    }
    return {
      action: "allow",
      continued: decided.continued,
      reopened: decided.reopened,
      ...(decided.exhaustionSnapshot ? { budgetSnapshot: decided.exhaustionSnapshot } : {})
    };
  }

  /** 释放一次并发占用。稳定作用域下优先按票据结算，这里只服务旧的 `turn:` 键。 */
  async release(turnId: string | undefined, fallbackScope?: string): Promise<void> {
    const scopeKey = this.scopeKeyFor(turnId, fallbackScope);
    await this.withScopeSerialization(scopeKey, async () => {
      if (!this.turns.has(scopeKey)) return;
      const state = await this.loadState(scopeKey, Date.now());
      if (state.processUnavailable) return;
      const candidate = this.cloneState(state);
      candidate.currentConcurrency = Math.max(0, candidate.currentConcurrency - 1);
      candidate.inflight = Math.max(0, (candidate.inflight ?? 0) - 1);
      try {
        await this.persistence?.save(scopeKey, candidate, undefined, this.durable.get(scopeKey), this.remaining(scopeKey));
        this.publish(candidate);
      } catch (error) {
        if (this.retryStale(scopeKey, error)) throw new StaleBudgetSnapshot();
        // Legacy releases have no operation key. Only release the known local
        // slot; a subsequent durable read is required before using this scope.
        this.markUnconfirmed(scopeKey, candidate, candidate, null);
      }
    });
  }

  ensureTurn(turnId: string | undefined, now: number): void {
    if (!turnId || questionBudgetScopeMode() === "stable") return;
    const scopeKey = this.scopeKeyFor(turnId);
    if (this.turns.has(scopeKey)) return;
    const state = this.freshState(scopeKey, now);
    state.loaded = false;
    this.turns.set(scopeKey, state);
  }

  /** 问询年龄。稳定作用域读该 turn 所在行的 originStartedAt，不再读 `turn:<id>` 桶。 */
  wallClockMs(turnId: string | undefined, now: number): number | null {
    if (!turnId) return null;
    for (const state of this.turns.values()) {
      if (state.turnId === turnId) return Math.max(0, now - state.originStartedAt);
    }
    const legacy = this.turns.get(this.scopeKeyFor(turnId));
    if (!legacy) return null;
    return Math.max(0, now - legacy.originStartedAt);
  }

  snapshot(turnId: string | undefined, fallbackScope?: string): BudgetState | null {
    return this.turns.get(this.scopeKeyFor(turnId, fallbackScope)) ?? null;
  }

  snapshotScope(scopeKey: string): BudgetState | null {
    return this.turns.get(scopeKey) ?? null;
  }

  resetForTests(): void {
    this.turns.clear();
    this.memoryKeys.clear();
    this.unconfirmed.clear();
    this.lastMeta.clear();
    this.pendingSettlements.clear();
    this.durable.clear();
  }

  private resolveScopeKey(
    turnId: string | undefined,
    fallbackScope: string | undefined,
    options?: { identityKey?: string; sessionId?: string | null }
  ): string {
    if (questionBudgetScopeMode() === "stable" && options?.identityKey) {
      return budgetScopeKey(options.identityKey, options.sessionId);
    }
    return this.scopeKeyFor(turnId, fallbackScope);
  }

  private freshState(scopeKey: string, now: number): BudgetState {
    return {
      scopeKey,
      round: 0,
      turnId: null,
      windowId: 0,
      calls: 0,
      busyMs: 0,
      metaCalls: 0,
      inflight: 0,
      attempts: 0,
      peakConcurrency: 0,
      currentConcurrency: 0,
      continuations: 0,
      pendingToken: null,
      presentedToken: null,
      continuationPolicy: "inactive",
      generation: 0,
      pendingReopen: null,
      archivedBusyMsByWindow: {},
      startedAt: now,
      originStartedAt: now,
      loaded: false,
      processUnavailable: false,
      commitUnverified: false,
      unverifiedKey: null
    };
  }

  private cloneState(state: BudgetState): BudgetState {
    return {
      ...state,
      archivedBusyMsByWindow: { ...(state.archivedBusyMsByWindow ?? {}) }
    };
  }

  private addArchived(state: BudgetState, round: number, windowId: number, delta: number): void {
    const key = `${round}:${windowId}`;
    const archived = { ...(state.archivedBusyMsByWindow ?? {}) };
    archived[key] = (archived[key] ?? 0) + delta;
    state.archivedBusyMsByWindow = archived;
  }

  /** 重查询主桶耗尽（calls／busy／elapsed wall）。不含 meta。 */
  private isQueryExhausted(state: BudgetState, now: number): boolean {
    const callsExhausted = (state.calls ?? 0) >= QUESTION_BUDGET_MAX_CALLS;
    const timeExhausted = questionBudgetWallMode() === "elapsed"
      ? now - state.startedAt >= QUESTION_BUDGET_MAX_WALL_MS
      : (state.busyMs ?? 0) >= questionBudgetMaxBusyMs();
    return callsExhausted || timeExhausted;
  }

  /** D1：轻工具本窗触顶。 */
  private isMetaExhausted(state: BudgetState): boolean {
    return (state.metaCalls ?? 0) >= questionBudgetMaxMetaCalls();
  }

  /**
   * 可声明续查／重开的耗尽条件：主桶或轻工具任一触顶（SC-02b）。
   * 查询准入仍只看主桶；轻工具准入只看 meta。
   */
  private isExhausted(state: BudgetState, now: number): boolean {
    return this.isQueryExhausted(state, now) || this.isMetaExhausted(state);
  }

  /** P1-74／REQ-0122 D6：续查档数按快照参与态分支（active=默认 3，inactive=默认 5）。 */
  private maxContinuationsFor(state: BudgetState): number {
    return state.continuationPolicy === "active"
      ? questionBudgetActiveMaxContinuations()
      : questionBudgetInactiveMaxContinuations();
  }

  private hasPending(state: BudgetState): boolean {
    return state.pendingToken != null || state.pendingReopen != null;
  }

  private presentToken(state: BudgetState, turnId: string | undefined): string {
    if (state.presentedToken) return state.presentedToken;
    if (turnId) return turnId;
    return randomUUID();
  }

  private decideConsume(
    state: BudgetState,
    now: number,
    continueToken: string | undefined,
    turnId: string | undefined,
    canContinue: boolean,
    canBegin: boolean,
    tier: BudgetToolTier = "query"
  ):
    | { kind: "reject" }
    | {
        kind: "stop" | "allow" | "allow-meta";
        candidate: BudgetState;
        idempotencyKey: string;
        requestId: string;
        continued: boolean;
        reopened: boolean;
        presented: boolean;
        matched: boolean;
        exhaustionSnapshot?: BudgetSnapshot;
      } {
    const headerPresented = typeof continueToken === "string" && continueToken.length > 0;
    // Spec 162 §6.3：可信头部**只有**两种 —— 已下发的 `presentedToken`，
    // 或作用域行上已落库的**活跃 turnId**。请求解析出的 turnId 不作数：
    // 它可能指向已失效或陈旧的轮次，用它换窗等于多出一条不核对凭证的续查入口。
    const headerTrusted = headerPresented && (
      continueToken === state.presentedToken
      || (state.turnId != null && continueToken === state.turnId)
    );
    const toolTrusted = state.pendingToken != null;
    // SC-02b：主桶或轻工具触顶均可兑现续查／重开（换窗同步清零 metaCalls）。
    const exhausted = this.isExhausted(state, now);
    // P1-74 / D2：续查档数按快照策略（active=默认 3，inactive=默认 5）。
    const maxContinuations = this.maxContinuationsFor(state);
    // P1-74 / Task 2：reopen 声明优先兑现；与续查声明互斥（两类 pending 不共存）。
    const pendingReopen = state.pendingReopen;
    const reopenMatches = Boolean(
      pendingReopen
      && pendingReopen.token === state.presentedToken
      && pendingReopen.round === (state.round ?? 0)
      && pendingReopen.windowId === (state.windowId ?? 0)
      && pendingReopen.generation === (state.generation ?? 0)
    );
    const useReopen = exhausted && reopenMatches;
    const useContinuation = !useReopen && exhausted && (state.continuations ?? 0) < maxContinuations && (toolTrusted || headerTrusted);
    const candidate = this.cloneState(state);
    // REQ-030-035 R3：换窗前快照必须用清零前读数。
    let rolloverSnapshot: BudgetSnapshot | undefined;
    if (useReopen) {
      rolloverSnapshot = buildBudgetSnapshot({
        eventKind: "continuation_rollover",
        state: candidate,
        now
      });
      this.addArchived(candidate, candidate.round ?? 0, candidate.windowId ?? 0, candidate.busyMs ?? 0);
      // 新问询生命周期：窗／续查计数归零，round／window／generation 前进；
      // 不生成上报 turn，预算行解除旧归属（不写 conversation turn／BindingSession）。
      candidate.round = (candidate.round ?? 0) + 1;
      candidate.windowId = (candidate.windowId ?? 0) + 1;
      candidate.generation = (candidate.generation ?? 0) + 1;
      candidate.calls = 0;
      candidate.busyMs = 0;
      candidate.metaCalls = 0;
      candidate.continuations = 0;
      candidate.turnId = null;
      candidate.continuationPolicy = "inactive";
      candidate.startedAt = now;
      candidate.originStartedAt = now;
      candidate.pendingReopen = null;
      candidate.pendingToken = null;
      // 每窗轮换 presentedToken（Task 1b）：旧凭证不得跨窗／跨代兑现。
      candidate.presentedToken = randomUUID();
    } else if (useContinuation) {
      rolloverSnapshot = buildBudgetSnapshot({
        eventKind: "continuation_rollover",
        state: candidate,
        now
      });
      this.addArchived(candidate, candidate.round ?? 0, candidate.windowId ?? 0, candidate.busyMs ?? 0);
      candidate.calls = 0;
      candidate.busyMs = 0;
      candidate.metaCalls = 0;
      candidate.startedAt = now;
      candidate.windowId = (candidate.windowId ?? 0) + 1;
      candidate.generation = (candidate.generation ?? 0) + 1;
      candidate.continuations = (candidate.continuations ?? 0) + 1;
      candidate.pendingToken = null;
      candidate.pendingReopen = null;
      // 每窗轮换 presentedToken（Task 1b）；SC-E9b：幂等键含 window／代次。
      candidate.presentedToken = randomUUID();
    }
    const presented = headerPresented || toolTrusted;
    const matched = Boolean(useContinuation || useReopen);

    // D1：轻工具分支 —— 不占 calls／busy／query inflight；仅独立 metaCalls 上限。
    if (tier === "metadata") {
      if (this.isMetaExhausted(candidate)) {
        if (!candidate.presentedToken) {
          candidate.presentedToken = this.presentToken(candidate, turnId ?? state.turnId ?? undefined);
        }
        const token = candidate.presentedToken;
        return {
          kind: "stop",
          candidate,
          idempotencyKey: `stop-meta:${candidate.round ?? 0}:${candidate.windowId ?? 0}:${candidate.generation ?? 0}:${token}`,
          requestId: "",
          continued: false,
          reopened: false,
          presented,
          matched: headerPresented ? Boolean(headerTrusted) : false,
          exhaustionSnapshot: buildBudgetSnapshot({
            eventKind: "budget_stop",
            state: candidate,
            now
          })
        };
      }
      const requestId = randomUUID();
      candidate.metaCalls = (candidate.metaCalls ?? 0) + 1;
      candidate.attempts = (candidate.attempts ?? 0) + 1;
      void canContinue;
      void canBegin;
      return {
        kind: "allow-meta",
        candidate,
        idempotencyKey: `admit-meta:${requestId}`,
        requestId,
        continued: useContinuation,
        reopened: useReopen,
        presented,
        matched,
        ...(rolloverSnapshot ? { exhaustionSnapshot: rolloverSnapshot } : {})
      };
    }

    // 重查询分支：主桶耗尽才停机（meta 触顶不挡查数）。
    if (this.isQueryExhausted(candidate, now)) {
      if (!candidate.presentedToken) candidate.presentedToken = this.presentToken(candidate, turnId ?? state.turnId ?? undefined);
      const token = candidate.presentedToken;
      const stopSource = useContinuation || useReopen ? state : candidate;
      return {
        kind: "stop",
        candidate,
        idempotencyKey: `stop:${candidate.round ?? 0}:${candidate.windowId ?? 0}:${candidate.generation ?? 0}:${token}`,
        requestId: "",
        continued: false,
        reopened: false,
        presented,
        matched: headerPresented ? Boolean(headerTrusted) : false,
        exhaustionSnapshot: buildBudgetSnapshot({
          eventKind: "budget_stop",
          state: stopSource,
          now
        })
      };
    }
    const requestId = randomUUID();
    candidate.calls = (candidate.calls ?? 0) + 1;
    candidate.attempts = (candidate.attempts ?? 0) + 1;
    candidate.inflight = (candidate.inflight ?? 0) + 1;
    candidate.currentConcurrency = (candidate.currentConcurrency ?? 0) + 1;
    candidate.peakConcurrency = Math.max(candidate.peakConcurrency ?? 0, candidate.currentConcurrency);
    void canContinue;
    void canBegin;
    return {
      kind: "allow",
      candidate,
      idempotencyKey: `admit:${requestId}`,
      requestId,
      continued: useContinuation,
      reopened: useReopen,
      presented,
      matched,
      ...(rolloverSnapshot ? { exhaustionSnapshot: rolloverSnapshot } : {})
    };
  }

  /**
   * P1-74 / D4：组装停机载荷 —— 软信封＋结构化 next_step。
   *
   * - 有续查额度且逃生工具可达 → `mode=continue`；
   * - active 硬停 → 指向 `lucy_begin_question`（不得靠 new_question 绕过绑定合同）；
   * - inactive 硬停且逃生工具可达 → 指向 `mode=new_question`（预算专用重开）；
   * - 都不可达 → `hard_budget_stop`（仅运维清桶）。
   * 任何分支都不是权限拒绝。
   */
  private stopFrom(
    state: BudgetState,
    canContinue: boolean,
    canBegin: boolean,
    presented: boolean,
    matched: boolean,
    budgetSnapshot?: BudgetSnapshot
  ): BudgetStop {
    const token = state.presentedToken ?? "";
    const policy = state.continuationPolicy === "active" ? "active" : "inactive";
    const creditLeft = (state.continuations ?? 0) < this.maxContinuationsFor(state);
    const continuable = canContinue && creditLeft;
    const canReopen = !creditLeft && (policy === "active" ? canBegin : canContinue);
    const nextStep: BudgetNextStep | undefined = continuable
      ? { action: "lucy_continue_question", mode: "continue", then: "retry_data_tool" }
      : canReopen && policy === "active"
        ? { action: "lucy_begin_question", then: "retry_data_tool" }
        : canReopen
          ? { action: "lucy_continue_question", mode: "new_question", then: "retry_data_tool" }
          : { action: "hard_budget_stop", hints: ["ops_clear_scope"] };
    return {
      action: "stop",
      reason: "question_budget_exhausted",
      partial: true,
      continueToken: token,
      continuable,
      continuationPresented: presented,
      continuationMatched: matched,
      continuationCreditLeft: creditLeft,
      canContinueByCapability: canContinue,
      nextStep,
      ...(budgetSnapshot ? { budgetSnapshot } : {})
    };
  }

  private unavailableStop(state?: BudgetState): BudgetStop {
    return {
      action: "stop",
      reason: "question_budget_unavailable",
      partial: true,
      continueToken: state?.presentedToken ?? state?.turnId ?? "",
      continuable: false,
      canContinueByCapability: false
    };
  }

  // Keep a bounded receipt for each already occupied slot, including when
  // loading the durable state fails before we can issue the settlement.
  private async flushSettlements(scopeKey: string, state: BudgetState): Promise<BudgetState> {
    const backlog = this.pendingSettlements.get(scopeKey);
    if (!backlog) return state;
    for (const [id, { ticket, billed }] of backlog) {
      const keys = this.memoryKeys.get(scopeKey);
      if (!keys?.has(`settle:${id}`) && !keys?.has(`refund:${id}`)) {
        const candidate = this.cloneState(state);
        if (sameWindow(state, ticket)) candidate.busyMs = (candidate.busyMs ?? 0) + billed;
        else this.addArchived(candidate, ticket.round, ticket.windowId, billed);
        candidate.inflight = Math.max(0, (candidate.inflight ?? 0) - 1);
        candidate.currentConcurrency = Math.max(0, candidate.currentConcurrency - 1);
        const committed = await this.commit(scopeKey, candidate, `settle:${id}`, Date.now(), state);
        if (!committed) {
          state.processUnavailable = true;
          return state;
        }
        state = committed;
      }
      ticket.settled = true;
      backlog.delete(id);
    }
    this.pendingSettlements.delete(scopeKey);
    return state;
  }

  private async loadState(scopeKey: string, now: number, store = true): Promise<BudgetState> {
    if (!store) {
      const existing = this.turns.get(scopeKey);
      if (existing) return existing;
      let state = this.freshState(scopeKey, now);
      if (this.persistence) {
        let loaded: BudgetLoadResult;
        try {
          loaded = await this.persistence.load(scopeKey);
        } catch {
          state.processUnavailable = true;
          return state;
        }
        const normalized = this.normalizeLoad(loaded);
        if (normalized.row) {
          state = this.cloneState({ ...this.freshState(scopeKey, now), ...normalized.row, scopeKey });
          if (normalized.row.continuationPolicy !== "active" && normalized.row.continuationPolicy !== "inactive") {
            state.continuationPolicy = state.turnId != null ? "active" : "inactive";
          }
          state.generation = normalized.row.generation ?? 0;
          if (normalized.row.pendingReopen === undefined) state.pendingReopen = null;
        }
        state.loaded = true;
        state.processUnavailable = false;
        state.commitUnverified = false;
        state.unverifiedKey = null;
      }
      return state;
    }
    let state = this.turns.get(scopeKey);
    if (!state) {
      state = this.freshState(scopeKey, now);
      this.turns.set(scopeKey, state);
    }
    if (this.persistence && !state.loaded) {
      let loaded: BudgetLoadResult;
      try {
        if (this.remaining(scopeKey) <= 0) throw new Error("question_budget_deadline");
        loaded = await this.persistence.load(scopeKey, this.remaining(scopeKey));
      } catch {
        state.processUnavailable = true;
        return state;
      }
      const normalized = this.normalizeLoad(loaded);
      if (!normalized.row && this.durable.get(scopeKey)) {
        state.processUnavailable = true;
        return state;
      }
      this.durable.set(scopeKey, normalized.row);
      if (normalized.row) {
        const live = state;
        state = this.cloneState({ ...this.freshState(scopeKey, now), ...normalized.row, scopeKey });
        // P1-74 / SC-E9b：旧行缺 continuationPolicy 时仅按持久 turnId 推导一次
        // （有 turn=active，否则 inactive）；推导值随下一次同事务提交落库。
        // 不得在同一生命周期重启后按当前参与态重新快照。
        if (normalized.row.continuationPolicy !== "active" && normalized.row.continuationPolicy !== "inactive") {
          state.continuationPolicy = state.turnId != null ? "active" : "inactive";
        }
        state.generation = normalized.row.generation ?? 0;
        if (normalized.row.pendingReopen === undefined) state.pendingReopen = null;
        state.inflight = live.inflight ?? 0;
        state.currentConcurrency = live.currentConcurrency ?? 0;
        this.turns.set(scopeKey, state);
        this.memoryKeys.set(scopeKey, new Set(normalized.appliedKeys));
      }
      state.loaded = true;
      state.processUnavailable = false;
      state.commitUnverified = false;
      state.unverifiedKey = null;
    }
    if (state.commitUnverified) {
      const recovered = await this.recover(state);
      if (!recovered) return state;
      state = recovered.row;
    }
    return this.flushSettlements(scopeKey, state);
  }

  private normalizeLoad(raw: BudgetLoadResult): { row: BudgetState | null; appliedKeys: string[] } {
    if (!raw) return { row: null, appliedKeys: [] };
    if ("row" in raw && raw.row && typeof raw.row === "object" && "calls" in raw.row) {
      return { row: raw.row, appliedKeys: raw.appliedKeys ?? [] };
    }
    if ("calls" in raw && "startedAt" in raw) return { row: raw, appliedKeys: [] };
    return { row: null, appliedKeys: [] };
  }

  private retryStale(scopeKey: string, error: unknown): boolean {
    return this.persistence?.versioned === true && this.remaining(scopeKey) > 0
      && (error as { code?: string } | null)?.code === "question_budget_stale";
  }

  private markUnconfirmed(scopeKey: string, current: BudgetState, candidate: BudgetState, key: string | null): void {
    this.unconfirmed.set(scopeKey, candidate);
    current.commitUnverified = true;
    current.processUnavailable = true;
    current.unverifiedKey = key;
    this.turns.set(scopeKey, current);
  }

  private async recover(current: BudgetState, abandoned = true): Promise<{ row: BudgetState; keyApplied: boolean } | null> {
    if (!current.commitUnverified) return { row: current, keyApplied: false };
    const scopeKey = current.scopeKey ?? "";
    const pending = this.unconfirmed.get(scopeKey);
    if (!this.persistence || !pending || this.remaining(scopeKey) <= 0) return null;
    let loaded: BudgetLoadResult;
    try {
      loaded = await this.persistence.load(scopeKey, this.remaining(scopeKey), true);
    } catch {
      current.processUnavailable = true;
      return null;
    }
    const normalized = this.normalizeLoad(loaded);
    if (!normalized.row && this.durable.get(scopeKey)) return null;
    const key = current.unverifiedKey ?? "";
    let keyApplied = normalized.appliedKeys.includes(key);
    const compensated = key.replace(/^admit(-meta)?:/, "refund$1:");
    const admission = key !== compensated;
    if (abandoned && admission && keyApplied && normalized.row && sameWindow(normalized.row, pending)
        && !normalized.appliedKeys.includes(compensated)) {
      // Confirmed debit, no dispatch. Never transfer a refund to another window.
      const refund = this.cloneState(normalized.row);
      if (key.startsWith("admit-meta:")) {
        if (!refund.metaCalls) return null;
        refund.metaCalls -= 1;
      } else {
        if (!refund.calls) return null;
        refund.calls -= 1;
      }
      refund.attempts = Math.max(0, refund.attempts - 1);
      refund.currentConcurrency = current.currentConcurrency;
      refund.inflight = current.inflight;
      try {
        const saved = await this.persistence.save(scopeKey, refund, compensated, normalized.row, this.remaining(scopeKey), true);
        if (!saved || !saved.appliedKeys.includes(compensated)) return null;
        normalized.row = saved.row;
        normalized.appliedKeys = saved.appliedKeys;
      } catch {
        return null;
      }
    } else if (!keyApplied && /^(settle|refund|refund-meta):/.test(key) && this.persistence.versioned) {
      // A completion is never re-issued against a newer snapshot.
      try {
        const saved = await this.persistence.save(scopeKey, pending, key, this.durable.get(scopeKey), this.remaining(scopeKey), true);
        if (!saved || !saved.appliedKeys.includes(key)) return null;
        normalized.row = saved.row;
        normalized.appliedKeys = saved.appliedKeys;
        keyApplied = true;
      } catch {
        return null;
      }
    }
    this.durable.set(scopeKey, normalized.row);
    this.memoryKeys.set(scopeKey, new Set(normalized.appliedKeys));
    this.unconfirmed.delete(scopeKey);
    const row = normalized.row
      ? this.cloneState({ ...this.freshState(current.scopeKey ?? "", current.startedAt), ...normalized.row })
      : this.freshState(current.scopeKey ?? "", current.startedAt);
    if (
      normalized.row
      && normalized.row.continuationPolicy !== "active"
      && normalized.row.continuationPolicy !== "inactive"
    ) {
      row.continuationPolicy = row.turnId != null ? "active" : "inactive";
    }
    row.generation = normalized.row?.generation ?? 0;
    if (!normalized.row || normalized.row.pendingReopen === undefined) row.pendingReopen = null;
    row.loaded = true;
    row.processUnavailable = false;
    row.commitUnverified = false;
    row.unverifiedKey = null;
    const live = keyApplied && !(admission && abandoned) ? pending : current;
    row.inflight = live.inflight ?? 0;
    row.currentConcurrency = live.currentConcurrency ?? 0;
    this.turns.set(scopeKey, row);
    return { row, keyApplied };
  }

  private publish(row: BudgetState): void {
    const published = this.cloneState(row);
    published.loaded = true;
    published.processUnavailable = false;
    published.commitUnverified = false;
    published.unverifiedKey = null;
    if (published.scopeKey) this.turns.set(published.scopeKey, published);
  }

  private async commit(
    scopeKey: string, candidate: BudgetState, idempotencyKey: string, now: number, snapshot?: BudgetState
  ): Promise<BudgetState | null> {
    const current = snapshot ?? await this.loadState(scopeKey, now);
    if (current.processUnavailable || current.commitUnverified) return null;
    const known = this.memoryKeys.get(scopeKey);
    const admission = /^admit(-meta)?:/.test(idempotencyKey);
    if (known?.has(idempotencyKey)) return admission ? null : this.turns.get(scopeKey) ?? current;
    candidate.scopeKey = scopeKey;
    if (!this.persistence) {
      this.publish(candidate);
      const keys = known ?? new Set<string>();
      keys.add(idempotencyKey);
      this.memoryKeys.set(scopeKey, keys);
      return this.turns.get(scopeKey) ?? candidate;
    }
    try {
      const saved = await this.persistence.save(
        scopeKey, candidate, idempotencyKey, this.durable.get(scopeKey), this.remaining(scopeKey)
      );
      if (saved?.duplicate && admission) return null;
      const row = saved && typeof saved === "object" && "row" in saved ? saved.row : candidate;
      this.durable.set(scopeKey, this.cloneState(row));
      row.scopeKey = scopeKey;
      // REQ-0122／UAT F2：inflight／currentConcurrency 是进程本地并发占用计数，
      // 持久化表不含 `inflight` 列（currentConcurrency 虽有列但语义同为进程本地）。
      // 生产 save 返回 DB 回读行，二者会在此丢失——缓存被无 inflight 的行覆盖后，
      // 预算层并发闸（`inflight >= MAX_INFLIGHT`）永远读到 0，从不在 capacity 层之前
      // 触发（UAT 铁证：8 成交＋1 capacity 拒绝 ⇒ calls=9 且预算层 reason 缺席）。
      // 这里从 candidate 补回，保证本进程内的并发闸精确；跨进程重启仍由
      // loadState 归零（并发占用不跨进程存活）。
      row.inflight = candidate.inflight ?? 0;
      row.currentConcurrency = candidate.currentConcurrency ?? 0;
      if (saved && typeof saved === "object" && "appliedKeys" in saved) {
        this.memoryKeys.set(scopeKey, new Set(saved.appliedKeys));
      } else {
        const keys = known ?? new Set<string>();
        keys.add(idempotencyKey);
        this.memoryKeys.set(scopeKey, keys);
      }
      this.publish(row);
      return this.turns.get(scopeKey) ?? row;
    } catch (error) {
      if (this.retryStale(scopeKey, error)) throw new StaleBudgetSnapshot();
      this.markUnconfirmed(scopeKey, current, candidate, idempotencyKey);
      if ((error as { writeUnconfirmed?: boolean } | null)?.writeUnconfirmed || this.remaining(scopeKey) <= 0) return null;
      const recovered = await this.recover(current, false);
      if (!recovered) return null;
      if (recovered.keyApplied) return recovered.row;
      return null;
    }
  }
}

export const questionBudget = new QuestionBudget();

/**
 * B16 —— 装配**生产**预算持久化（`proxy/audit.ts` 的 `question_budget_state` 表）。
 *
 * 由代理在启动时调用一次；不装配时预算仍是内存态（测试 / 嵌入式场景）。
 */
/**
 * 装配持久化预算。
 *
 * 传 `null` 表示**持久层未装配** → 预算降级为进程内计数（仍然生效）。
 * 持久层已装配但读写失败 → 失败关闭（见 `consumePersisted`）。
 */
export function installBudgetPersistence(persistence: BudgetPersistence | null): void {
  questionBudget.setPersistence(persistence);
}

/** "AS field" together with "AS op" or "STRUCT(", plus the truncated `...RUCT(` engine fragment. */
export function isFilterPushdownText(text: string): boolean {
  if (/\.\.\.RUCT\s*\(/i.test(text)) return true;
  const hasAsField = /\bAS\s+field\b/i.test(text);
  const hasAsOp = /\bAS\s+op\b/i.test(text);
  const hasStruct = /STRUCT\s*\(/i.test(text);
  return hasAsField && (hasAsOp || hasStruct);
}

export function classifyFailure(input: {
  outcome?: string;
  decisionReason?: string;
  errorDetail?: string;
}): FailureDimension {
  const reason = input.decisionReason ?? "";
  const text = input.errorDetail ?? "";
  // REQ-0246 D2/D4 — 方言标签优先于过滤下推文本复测；即使错误文本同时
  // 满足 `AS field` + `STRUCT(`，也归“用法与语义”而不是“过滤条件下推”。
  if (reason.startsWith("upstream_dialect_error:")) return "用法与语义";
  if (input.outcome === "budget_stop" || reason === "question_budget_exhausted") return "";
  if (reason === "wiki_not_found" || reason === "explicit_table_required:<empty>") return "用法与语义";
  if (reason.startsWith("explicit_table_required:") && reason !== "explicit_table_required:<empty>") return "权限拒绝";
  if (
    ACL_REASONS.has(reason)
    || isUnscopedMetadataDenial(reason)
    || reason.startsWith("table_forbidden:")
    || reason.startsWith("unknown_or_forbidden_connection:")
    || reason.startsWith("tool_unclassified:")
    || reason.startsWith("wiki_forbidden")
  ) {
    return "权限拒绝";
  }
  if (reason === "timeout" || reason === "query_concurrency_exceeded" || text.includes("Timeout")) {
    return "引擎超时与并发";
  }
  // Spec 162 §6.2：并发超限是并发问题，不是用法问题（与 audit-classification 同口径）。
  if (reason === "question_budget_concurrency_exceeded") {
    return "引擎超时与并发";
  }
  // Spec 162 §6.3：续查声明被拒是调用者用错了续查通道。
  // P1-74：续查加档（D2）与重开前置（Task 2）同属「用法与语义」，不是权限拒绝。
  if (
    reason === "pending_exists" || reason === "no_credit" || reason === "not_exhausted"
    || reason === "not_hard_stopped" || reason === "use_begin_question" || reason === "mismatch"
  ) {
    return "用法与语义";
  }
  if (isFilterPushdownText(text) || reason === "filter_pushdown") return "过滤条件下推";
  if (input.outcome && input.outcome !== "ok") return "用法与语义";
  return "";
}

const FILTER_HINT = "这次过滤条件无法下推。请改成等值、包含或枚举条件后再查。";
const MEASURE_HINT = "请改用当前角色已授权的 source-qualified 指标名。";

export function repairHint(
  input: { failureDimension: string; suggestedSources?: string[] },
  allowedSources: ReadonlySet<string>,
): string | null {
  const suggested = input.suggestedSources ?? [];
  const safe = suggested.filter((name) => name.length > 0 && allowedSources.has(name));
  const leaked = suggested.filter((name) => name.length > 0 && !allowedSources.has(name));
  if (input.failureDimension === "过滤条件下推") {
    const text = safe.length > 0 ? `${FILTER_HINT}可用来源：${safe.join("、")}。` : FILTER_HINT;
    return leaked.some((name) => text.includes(name)) ? FILTER_HINT : text;
  }
  if (input.failureDimension === "用法与语义" || input.failureDimension === "权限拒绝") {
    if (safe.length === 0) return input.failureDimension === "权限拒绝" ? null : MEASURE_HINT;
    const text = `请改用当前角色已授权的来源：${safe.join("、")}。`;
    return leaked.some((name) => text.includes(name)) ? MEASURE_HINT : text;
  }
  return null;
}

const publications = new Map<string, PublishedVersion>();

export function registerPublishedVersion(sourceName: string, publication: PublishedVersion | null): void {
  if (!publication?.version) {
    publications.delete(sourceName);
    return;
  }
  publications.set(sourceName, publication);
}

export function lookupPublishedVersion(sourceName: string | undefined): PublishedVersion | null {
  if (!sourceName) return null;
  return publications.get(sourceName) ?? null;
}

export function publishedSourceName(args: Record<string, unknown>, fallback?: string): string | undefined {
  for (const key of ["sourceName", "source_name", "source", "table"]) {
    const value = args[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  const measures = args.measures;
  if (Array.isArray(measures)) {
    const qualified = measures.find((item) => typeof item === "string" && item.includes("."));
    if (typeof qualified === "string") return qualified.slice(0, qualified.lastIndexOf("."));
  }
  return fallback;
}

export function resolveAppliedVersion(
  args: { version?: string },
  publication: PublishedVersion | null | undefined,
): PublishedVersion | null {
  if (!publication?.version || !publication.businessDate || !publication.valueKind) return null;
  if (typeof args.version === "string" && args.version.trim()) return null;
  return {
    version: publication.version,
    businessDate: publication.businessDate,
    valueKind: publication.valueKind,
  };
}

export function actorFromToken(token: {
  label?: string;
  actor_id?: string | null;
  actor_kind?: string | null;
}): { actorId?: string; actorKind?: ActorKind } {
  const actorId = typeof token.actor_id === "string" ? token.actor_id.trim() : "";
  const actorKind = token.actor_kind === "person" || token.actor_kind === "automation" ? token.actor_kind : undefined;
  if (!actorId || !actorKind) return {};
  return { actorId, actorKind };
}

/**
 * Spec 162 / WO-13 T6 — 评测标记. Optional explicit Token field `eval_mark`.
 * Absent or `false` means unmarked. Never inferred from User-Agent,
 * `token_label`, connection name, or `actor_kind`.
 */
export function evalMarkFromToken(token: { eval_mark?: unknown } | null | undefined): boolean {
  return token?.eval_mark === true;
}


/**
 * Spec 162 §8 / WO-14 T1 / SC-20 — the new 慢调用 definition.
 *
 * A call is slow when `lucy_query` takes at least 5 seconds, or when the
 * question's wall clock reaches 120 seconds. A 1.6s successful query is not
 * slow, and other tools (`wiki_read`, `discover_data`, …) are not marked by
 * this definition at all — Spec 143's own call-monitor threshold and the
 * question drill-down's `isSlowCall` (above window P95) are separate metrics
 * and are not replaced here.
 */
export const SLOW_CALL_MIN_DURATION_MS = 5_000;
export const SLOW_TURN_WALL_CLOCK_MS = 120_000;
/** Usage-signal slow mark. Distinct from the P95 「慢于多数请求」 card. */
export const SLOW_DEFINITION_EFFECTIVE_AT = "2026-10-12T00:00:00.000Z";

/** The only tool whose single-call duration counts as slow under SC-20. */
export const SLOW_CALL_TOOLS = new Set(["lucy_query"]);

export function slowCallThresholdMs(): number {
  const configured = Number(process.env.LUCY_SLOW_CALL_MIN_MS ?? SLOW_CALL_MIN_DURATION_MS);
  return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : SLOW_CALL_MIN_DURATION_MS;
}

export function slowTurnWallClockMs(): number {
  const configured = Number(process.env.LUCY_SLOW_TURN_WALL_CLOCK_MS ?? SLOW_TURN_WALL_CLOCK_MS);
  return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : SLOW_TURN_WALL_CLOCK_MS;
}

export type SlowCallVerdict = { slow: boolean; basis: "call_duration" | "turn_wall_clock" | null };

/**
 * SC-20 — one predicate for the new slow mark. `turnWallClockMs` only counts
 * when the row belongs to a question; a business call outside any question
 * cannot inherit a turn's wall clock.
 */
export function isSlowCall(input: {
  tool?: string | null;
  durationMs?: number | null;
  turnWallClockMs?: number | null;
  minDurationMs?: number;
  turnThresholdMs?: number;
}): SlowCallVerdict {
  const callThreshold = input.minDurationMs ?? slowCallThresholdMs();
  const turnThreshold = input.turnThresholdMs ?? slowTurnWallClockMs();
  if (typeof input.turnWallClockMs === "number" && input.turnWallClockMs >= turnThreshold) {
    return { slow: true, basis: "turn_wall_clock" };
  }
  if (!input.tool || !SLOW_CALL_TOOLS.has(input.tool)) {
    // Other tools are not marked slow by this definition, even at 60 seconds.
    return { slow: false, basis: null };
  }
  if (typeof input.durationMs === "number" && input.durationMs >= callThreshold) {
    return { slow: true, basis: "call_duration" };
  }
  return { slow: false, basis: null };
}

/**
 * SC-20 — the mark stored on an access-log row. Wall clock comes from the
 * question's original start, which `writeLog` fills into `turn_wall_clock_ms`.
 */
export function usageSlowMark(entry: {
  tool?: string | null;
  durationMs?: number | null;
  lucyTurnId?: string | null;
  now?: number;
}): { turnWallClockMs: number | null; isSlowCall: boolean; slowBasis: SlowCallVerdict["basis"] } {
  const now = entry.now ?? Date.now();
  const turnWallClockMs = entry.lucyTurnId ? questionBudget.wallClockMs(entry.lucyTurnId, now) : null;
  const verdict = isSlowCall({
    tool: entry.tool,
    durationMs: entry.durationMs,
    turnWallClockMs
  });
  return { turnWallClockMs, isSlowCall: verdict.slow, slowBasis: verdict.basis };
}

/** SC-20 — a successful call that returned zero rows. */
export function isEmptyResult(input: {
  outcome?: string | null;
  responseRowCount?: number | null;
}): boolean {
  if (input.outcome !== "ok") return false;
  return input.responseRowCount === 0;
}

/**
 * Spec 189 — the authoritative implementation now lives in the shared usage
 * classification module. This file keeps the historical export so existing
 * callers (and Spec 162 tests) keep working.
 */
export { hasProbeName, isEvalProbeCall, defaultUsageExcluded, PROBE_NAME_MARKERS } from "./usage-classification.js";

/**
 * Spec 162 §7.6 — a probe call leaves the default usage view only when BOTH
 * hold: the args or connection name looks like a probe, and the Token carries
 * an explicit `eval_mark`. Name-only matches stay in the default view.
 */


/**
 * Spec 162 §7.3 — the single allow-list function shared by every permission
 * denial payload. Names outside the caller's ACL must never appear (SC-14).
 */
export function denialAllowList(
  permissions: { connections?: readonly string[]; sources?: ReadonlyArray<{ sourceName?: string; table?: string }> },
): { connections: string[]; sources: string[] } {
  const connections = [...new Set((permissions.connections ?? []).filter(Boolean))].sort();
  const sources = [...new Set(
    (permissions.sources ?? [])
      .map((source) => source.sourceName || source.table || "")
      .filter(Boolean)
  )].sort();
  return { connections, sources };
}

export const TRUNCATION_REPAIR_HINT = "结果已截断，改为聚合后再取明细。";

/**
 * Spec 162 §7.5 / SC-10 — `lucy_query` success rows always carry
 * `response_truncated` as 0 or 1. Hitting the row cap forces 1 and adds the
 * aggregate repair hint. `lucy_freshness` / `lucy_explain_query` keep their
 * own existing 0.
 */
export function resolveResponseTruncated(input: {
  upstreamTruncated?: boolean;
  rowCount?: number | null;
  rowCap?: number | null;
}): { responseTruncated: 0 | 1; repair?: string } {
  const hitRowCap = typeof input.rowCount === "number"
    && typeof input.rowCap === "number"
    && input.rowCap > 0
    && input.rowCount >= input.rowCap;
  if (input.upstreamTruncated === true || hitRowCap) {
    return { responseTruncated: 1, repair: TRUNCATION_REPAIR_HINT };
  }
  return { responseTruncated: 0 };
}

/**
 * Spec 162 §7.8 / T4 + REQ-0232 B — `count(*)` or `count(1)` with no source.
 * Only forms that execute are named: `count(<来源>.<列>)` always works; `<来源>.row_count`
 * works only where the source declares that measure, so it is conditional. The old
 * literal `row_count(source)` is not a valid expression on any source.
 */
export function rowCountRepairHint(source?: string | null): string {
  const name = source && source.trim() ? source.trim() : "<来源>";
  return `无来源的 count(*) 不可用。请改用带来源前缀的聚合，例如 count(${name}.<列>)（选主键或非空列，count(列) 不计空值）；`
    + `若 lucy_read_source 的 measures 里已有 row_count，直接用 ${name}.row_count。`;
}

export const ROW_COUNT_MEASURE_HINT = rowCountRepairHint();

/**
 * REQ-0232 B — `explicit_table_required:<empty>` is what an unqualified field or measure
 * (`row_count` instead of `detail_dt.row_count`) runs into. Real-client runs hit it once per
 * question. Says how to write the reference; empty for every other denial.
 */
export function qualifiedReferenceTip(reason: string, usableSources: readonly string[]): string {
  if (reason !== "explicit_table_required:<empty>") return "";
  const source = usableSources.find((name) => name.trim())?.trim() ?? "<来源>";
  return `字段与度量须带来源前缀，写成「来源.名称」，例如 ${source}.<列> 或 ${source}.<度量名>。`;
}

const COUNT_WITHOUT_SOURCE = /^(?:count\s*\(\s*(?:\*|1)\s*\)|count\s+\*)$/i;
const AGGREGATE_WRAPPER = /^(sum|avg|min|max|count)\s*\(\s*(.+?)\s*\)$/i;

export type BuiltinMeasureDecision =
  | { action: "compile"; measure: string }
  | { action: "repair"; reason: string; repair: string }
  | { action: "reject"; reason: string; message: string };

/**
 * Spec 162 §7.8 / SC-15 — built-in measure guardrails.
 * - `count(*)` / `count(1)` without a source → repair hint to `row_count(source)`.
 * - `sum()` over an already aggregated published measure → never `sum(sum())`.
 * - completeness without a declared denominator → refuse to compile.
 */
export function compileBuiltinMeasure(input: {
  measure: string;
  source?: string | null;
  aggregatedMeasures?: readonly string[];
  completenessDenominator?: string | null;
}): BuiltinMeasureDecision {
  const raw = input.measure.trim();
  if (!raw) return { action: "repair", reason: "measure_missing", repair: ROW_COUNT_MEASURE_HINT };

  const source = typeof input.source === "string" && input.source.trim() ? input.source.trim() : null;
  const aggregated = new Set(
    (input.aggregatedMeasures ?? []).map((name) => name.trim().toLowerCase()).filter(Boolean)
  );
  const unqualified = source && raw.toLowerCase().startsWith(`${source.toLowerCase()}.`)
    ? raw.slice(source.length + 1)
    : raw;

  if (/completeness|完整度/i.test(unqualified)) {
    const denominator = input.completenessDenominator?.trim();
    if (!denominator) {
      return {
        action: "reject",
        reason: "completeness_denominator_required",
        message: "完整度度量必须声明分子与分母 grain，缺少分母时拒绝编译。"
      };
    }
    return { action: "compile", measure: raw };
  }

  if (!source && COUNT_WITHOUT_SOURCE.test(raw)) {
    return { action: "repair", reason: "count_without_source", repair: ROW_COUNT_MEASURE_HINT };
  }

  const wrapper = AGGREGATE_WRAPPER.exec(raw);
  if (wrapper) {
    const inner = wrapper[2].trim();
    const sourcePrefix = source ? `${source.toLowerCase()}.` : "";
    // Compare the inner name in every shape it can legitimately arrive in:
    // as written, stripped of the source prefix, and re-qualified.
    const candidates = new Set([inner.toLowerCase()]);
    if (sourcePrefix && inner.toLowerCase().startsWith(sourcePrefix)) {
      candidates.add(inner.toLowerCase().slice(sourcePrefix.length));
    }
    if (source) candidates.add(`${sourcePrefix}${inner.toLowerCase()}`);
    const wrapsAggregate = [...candidates].some((candidate) => aggregated.has(candidate));
    const nestedAggregate = AGGREGATE_WRAPPER.test(inner.trim());
    if (wrapsAggregate || nestedAggregate) {
      return {
        action: "repair",
        reason: "aggregate_of_aggregate",
        repair: `请直接使用已发布的度量名 ${inner}，不要对它再套 ${wrapper[1].toLowerCase()}。`
      };
    }
  }

  return { action: "compile", measure: raw };
}

export function usageGroup(row: {
  actorId?: string | null;
  actorKind?: string | null;
  userId: string;
  client?: string | null;
}): UsageGroup {
  if (row.actorKind === "automation" && row.actorId) return "自动化调用";
  if (row.actorKind === "person" && row.actorId) return "使用人";
  return "Agent";
}

// ─── B15：repairHint 可用性闭环（Spec §10.3 / A12）──────────────────────────
//
// 旧实现的 repairHint 只做一件事：把「建议来源」与「允许来源」取交集后
// 拼一句话。它**没有验证**被建议的目标是否真的可用，于是会推荐一个
// 不存在、不可见或不可编译的对象。
//
// 本闭环要求每条建议在给出之前通过五项检查：
//   1. 真实 Schema：对象确实存在（无证据 = 不可判定，不得放行）；
//   2. 主体可见性：当前主体对该对象有权限；
//   3. 编译能力：该来源的语义模型已完成（completion=done）；
//   4. 参数形态：本次调用的参数形态对该目标合法；
//   5. 可调用性：调用入口本身可用（工具在允许列表内）。
//
// **不得发真实数据查询**：本闭环只读取 Schema / 权限 / 发布元数据，
// 绝不触发取数。

export type RepairRejectReason =
  /** 无真实 Schema 证据（不可判定）。 */
  | "schema_evidence_unavailable"
  /** 真实 Schema 中不存在该对象。 */
  | "object_not_found"
  /** 当前主体不可见。 */
  | "not_visible_to_principal"
  /** 语义模型未完成 / 校验失败，不可编译。 */
  | "not_compiled"
  /** 参数形态对该目标不合法。 */
  | "invalid_parameter_shape"
  /** 调用入口不可用（工具不在允许列表）。 */
  | "not_callable";

export type RepairTargetEvidence = {
  /** 建议目标（来源名）。 */
  target: string;
  /** 真实 Schema 中是否存在；`null` = 无 Schema 证据（不可判定）。 */
  schemaExists: boolean | null;
  /** 主体可见性。 */
  visibleToPrincipal: boolean;
  /** 编译能力（语义模型已完成）。 */
  compiled: boolean;
  /** 参数形态合法性。 */
  parameterShapeValid: boolean;
  /** 调用入口可用性。 */
  callable: boolean;
};

export type RepairRejection = { target: string; reason: RepairRejectReason };

export type RepairClosure = {
  /** 通过全部检查、可以推荐的目标。 */
  usableTargets: string[];
  /** 被拒目标与**事实性**原因。 */
  rejected: RepairRejection[];
  /** 无合法目标时的事实性错误说明；有合法目标时为 null。 */
  factualError: string | null;
  /** 可直接呈现给调用方的提示文本。 */
  text: string;
};

/**
 * 逐项判定单个目标是否可用。
 *
 * 检查顺序固定，保证同一输入永远得到同一原因（便于断言与审计留痕）。
 */
export function evaluateRepairTarget(
  evidence: RepairTargetEvidence
): { ok: true } | { ok: false; reason: RepairRejectReason } {
  if (evidence.schemaExists === null) return { ok: false, reason: "schema_evidence_unavailable" };
  if (evidence.schemaExists === false) return { ok: false, reason: "object_not_found" };
  if (!evidence.visibleToPrincipal) return { ok: false, reason: "not_visible_to_principal" };
  if (!evidence.compiled) return { ok: false, reason: "not_compiled" };
  if (!evidence.parameterShapeValid) return { ok: false, reason: "invalid_parameter_shape" };
  if (!evidence.callable) return { ok: false, reason: "not_callable" };
  return { ok: true };
}

const REPAIR_REASON_TEXT: Record<RepairRejectReason, string> = {
  schema_evidence_unavailable: "缺少真实 Schema 证据，无法判定",
  object_not_found: "Schema 中不存在该对象",
  not_visible_to_principal: "当前主体不可见",
  not_compiled: "语义模型未完成或校验失败，无法编译",
  invalid_parameter_shape: "本次参数形态对该目标不合法",
  not_callable: "调用入口不可用"
};

/**
 * 构造 repairHint 的可用性闭环结果。
 *
 * 有合法目标 → 只推荐通过全部检查的目标。
 * 无合法目标 → 给**事实性错误**（逐条原因）+ **可用候选**
 * （`availableCandidates`，通常是主体可见但未通过其他检查的目标）。
 */
export function buildRepairClosure(input: {
  failureDimension: string;
  candidates: readonly RepairTargetEvidence[];
  /** 主体可见但未通过其他检查的候选（用于「可用候选」提示）。 */
  availableCandidates?: readonly string[];
}): RepairClosure {
  const usableTargets: string[] = [];
  const rejected: RepairRejection[] = [];
  for (const candidate of input.candidates) {
    const verdict = evaluateRepairTarget(candidate);
    if (verdict.ok) usableTargets.push(candidate.target);
    else rejected.push({ target: candidate.target, reason: verdict.reason });
  }

  if (usableTargets.length > 0) {
    return {
      usableTargets,
      rejected,
      factualError: null,
      text: `可用来源：${usableTargets.join("、")}。`
    };
  }

  const details = rejected
    .map((entry) => `${entry.target}（${REPAIR_REASON_TEXT[entry.reason]}）`)
    .join("；");
  const available = (input.availableCandidates ?? []).filter((name) => name.length > 0);
  const availableText = available.length > 0 ? `可用候选：${available.join("、")}。` : "";
  const factualError =
    rejected.length > 0
      ? `当前没有可用的合法目标：${details}。`
      : "当前没有可用的合法目标：未找到通过可用性检查的来源。";
  return {
    usableTargets,
    rejected,
    factualError,
    text: `${factualError}${availableText}`
  };
}

/**
 * 空结果下一步指导（Spec 20261107 v0.7-draft §5.1 / D1–D15；D3＝A 已冻结）。
 *
 * 只复用响应链路上**已经解析出**的事实。不断言 grain / 数据可用周期 /
 * 指标清单。指导是 fail-open 的建议层，不是授权，也不是结论。
 *
 * `filters` 只能经 `filtersSummary`（已去值）进入。
 */
export type NextStep = {
  kind: "empty_result" | "scope_intersection_empty";
  summary: string;
  query?: Record<string, unknown>;
  suggestions: string[];
  next_tools: string[];
  hint: string;
};

export const EMPTY_RESULT_SUMMARY = "本次查询返回 0 行事实数据。";
export const SCOPE_SUMMARY =
  "本次查询返回 0 行：当前的等值过滤与该角色的行权限范围没有交集，或同一字段的多个等值条件互相矛盾。";
export const EMPTY_RESULT_HINT =
  "在核对粒度、期间与过滤条件之前，不要用近似值或上一期实际代替本次结果。";
export const NO_TOOL_HINT =
  "当前角色没有可用的核对工具（next_tools 为空），以上建议只能人工核对；在核对粒度、期间与过滤条件之前，不要用近似值或上一期实际代替本次结果。";
export const RELAX_FILTER_SUGGESTION = "放宽过滤条件（公司 / 产品线 / 时间范围）后重查";
export const SCOPE_SUGGESTION =
  "移除或调整与行权限范围冲突的等值过滤条件，或检查同一字段的多个等值条件是否互相矛盾";
export const CHECK_PERIOD_SUGGESTION = "确认目标期间落在该 source 的数据可用周期内";
export const CHECK_GRAIN_SUGGESTION = "确认问题的时间粒度与该 source 的粒度一致";
export const NEXT_STEP_TOOLS = ["lucy_read_source", "lucy_freshness"] as const;

function shapeMeasures(value: unknown): unknown[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: unknown[] = [];
  for (const item of value) {
    if (typeof item === "string" && item.length > 0) {
      out.push(item);
      continue;
    }
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const expr = (item as Record<string, unknown>).expr;
      if (typeof expr === "string" && expr.length > 0) out.push({ expr });
    }
  }
  return out.length > 0 ? out : undefined;
}

function shapeDimensions(value: unknown): unknown[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: unknown[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.field !== "string" || rec.field.length === 0) continue;
    const dim: Record<string, unknown> = { field: rec.field };
    if (typeof rec.granularity === "string") dim.granularity = rec.granularity;
    out.push(dim);
  }
  return out.length > 0 ? out : undefined;
}

function shapeOrderBy(value: unknown): unknown[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: unknown[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.field !== "string" || rec.field.length === 0) continue;
    const row: Record<string, unknown> = { field: rec.field };
    if (rec.direction === "asc" || rec.direction === "desc") row.direction = rec.direction;
    out.push(row);
  }
  return out.length > 0 ? out : undefined;
}

export interface NextToolReachabilityGates {
  /** Gate 1: Caller's allowed tools from `allow.tools` / `allowedToolNames`. */
  allowedTools: Iterable<string>;
  /** Target connectionId & sourceName when evaluating source-scoped tools. */
  connectionId?: string;
  sourceName?: string;
  /**
   * Gate 2: Caller's effective source capabilities (`{ tool, connectionId, sourceName }`).
   * When provided, source-scoped tools (`lucy_read_source`, `lucy_freshness`, `lucy_query`)
   * require a matching capability for `(tool, connectionId, sourceName)` (or at least one
   * matching capability when target source is unspecified).
   */
  capabilities?: ReadonlyArray<{
    tool: string;
    connectionId: string;
    sourceName: string;
  }>;
  /**
   * Gate 3: Field exposure snapshot health for `lucy_read_source`
   * (`false` when `admitReadSourceDiscovery` / `admitSourceForDiscovery` returns `field_exposure_unavailable`).
   */
  fieldExposureHealthy?: boolean;
  /**
   * Gate 4: Semantic source existence & enabled state (`false` when source is disabled or missing).
   */
  sourcePresentAndEnabled?: boolean;
}

const SOURCE_SCOPED_NEXT_TOOLS: ReadonlySet<string> = new Set([
  "lucy_read_source",
  "lucy_freshness",
  "lucy_query"
]);

/**
 * REQ-0278 §4.4 — Filter `next_tools` / `data.nextTools` candidates through the
 * 4 locally decidable reachability gates so recommendations never point to a dead end:
 *   1. `allow.tools`
 *   2. `connectionId + sourceName` capability match
 *   3. Field exposure snapshot health (not `field_exposure_unavailable`) for `lucy_read_source`
 *   4. Semantic source exists & is enabled
 */
export function filterReachableNextTools(
  candidates: readonly string[],
  gates: NextToolReachabilityGates
): string[] {
  const allowedSet = new Set(gates.allowedTools);
  const conn = gates.connectionId?.trim();
  const src = gates.sourceName?.trim();
  const caps = gates.capabilities;

  return candidates.filter((tool) => {
    // Gate 1: allow.tools
    if (!allowedSet.has("*") && !allowedSet.has(tool)) {
      return false;
    }
    const isSourceScoped = SOURCE_SCOPED_NEXT_TOOLS.has(tool);
    // Gate 4: semantic source present & enabled
    if (isSourceScoped && gates.sourcePresentAndEnabled === false) {
      return false;
    }
    // Gate 3: field exposure snapshot healthy for lucy_read_source
    if (tool === "lucy_read_source" && gates.fieldExposureHealthy === false) {
      return false;
    }
    // Gate 2: connectionId + sourceName capability match
    if (isSourceScoped && caps !== undefined) {
      if (conn && src) {
        const matched = caps.some(
          (c) =>
            c.tool === tool &&
            c.connectionId === conn &&
            c.sourceName.toLowerCase() === src.toLowerCase()
        );
        if (!matched) return false;
      } else {
        const hasAnyForTool = caps.some((c) => c.tool === tool);
        if (!hasAnyForTool) return false;
      }
    }
    return true;
  });
}

export function buildEmptyResultNextStep(input: {
  toolName: string;
  rowCount?: number | null;
  scopeIntersectionEmpty?: boolean;
  provenance?: Record<string, unknown>;
  filtersSummary?: Record<string, unknown> | null;
  visibleTools?: readonly string[];
  reachabilityGates?: Omit<NextToolReachabilityGates, "allowedTools">;
}): NextStep | null {
  if (input.toolName !== "lucy_query") return null;
  // D8／F09：严格零；与 isEmptyResult 同口径。禁止 `rowCount > 0` 假对称。
  if (typeof input.rowCount !== "number" || !Number.isFinite(input.rowCount) || input.rowCount !== 0) {
    return null;
  }

  const scopeConflict = input.scopeIntersectionEmpty === true;
  const provenance = input.provenance ?? {};
  const query: Record<string, unknown> = {};
  if (provenance.connectionId != null) query.connectionId = provenance.connectionId;
  if (provenance.sourceName != null) query.sourceName = provenance.sourceName;
  const orderBy = shapeOrderBy(provenance.orderBy ?? provenance.order_by);
  if (orderBy) query.orderBy = orderBy;
  const measures = shapeMeasures(provenance.measures);
  if (measures) query.measures = measures;
  const dimensions = shapeDimensions(provenance.dimensions);
  if (dimensions) query.dimensions = dimensions;
  if (input.filtersSummary && typeof input.filtersSummary === "object") {
    query.filters = input.filtersSummary;
  }

  const suggestions = scopeConflict
    ? [SCOPE_SUGGESTION, CHECK_PERIOD_SUGGESTION, CHECK_GRAIN_SUGGESTION]
    : [RELAX_FILTER_SUGGESTION, CHECK_PERIOD_SUGGESTION, CHECK_GRAIN_SUGGESTION];

  const visible = input.visibleTools ?? [];
  const nextTools = input.reachabilityGates
    ? filterReachableNextTools(NEXT_STEP_TOOLS, {
        allowedTools: visible,
        connectionId:
          input.reachabilityGates.connectionId ??
          (typeof provenance.connectionId === "string" ? provenance.connectionId : undefined),
        sourceName:
          input.reachabilityGates.sourceName ??
          (typeof provenance.sourceName === "string" ? provenance.sourceName : undefined),
        capabilities: input.reachabilityGates.capabilities,
        fieldExposureHealthy: input.reachabilityGates.fieldExposureHealthy,
        sourcePresentAndEnabled: input.reachabilityGates.sourcePresentAndEnabled
      })
    : NEXT_STEP_TOOLS.filter((tool) => visible.includes(tool));

  return {
    kind: scopeConflict ? "scope_intersection_empty" : "empty_result",
    summary: scopeConflict ? SCOPE_SUMMARY : EMPTY_RESULT_SUMMARY,
    ...(Object.keys(query).length > 0 ? { query } : {}),
    suggestions,
    next_tools: [...nextTools],
    hint: nextTools.length > 0 ? EMPTY_RESULT_HINT : NO_TOOL_HINT
  };
}
