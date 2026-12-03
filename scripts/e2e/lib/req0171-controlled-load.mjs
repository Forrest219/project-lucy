/**
 * REQ-0171 T01 — 受控负载 runner（测试专用）核心库。
 *
 * Spec: docs/specs/lucy-20261202-control-data-plane-decoupling-spec.md（SC-09 配对
 *   压测与企业级容量摸高预案）
 * Plan: docs/plans/lucy-20261202-control-data-plane-decoupling-plan.md（T01）
 *
 * 本库复用 P1-78 的控制面（确定性 Public MCP journey）、固定题库与判官
 * （checkOracleAgainstResult 经 runMcpPerformanceJourney、ABSOLUTE_BUDGETS、
 * 样本下限定理），不重复造题、不重写判定。
 *
 * 两种负载形态：
 * - 车道模式（c20/c35/c50）：有界并发车道，车道同一时刻至多一笔在途问数；
 *   车道被占时到达顺延（记 deferredMs），健康／故障配对使用等长观察窗。
 * - 开放身份模式（e200/e300/e500）：按 30 秒计划周期的开放到达，同一身份的
 *   问数允许重叠在途；本地产生漏发（runner 宿主事件循环停滞）单独计数。
 *
 * 硬约束：
 * - 相位偏移与抖动由指定 seed 决定，逐 Agent 节奏（cycleMs）保持不变；逻辑
 *   ID 与到达计划只依赖 (tier, seed, 身份集, 题组, 窗口参数)，健康与故障两次
 *   跑次产出逐字节一致的计划（digest 可比）。
 * - 偏移量全部使用单调时钟；归窗按首次计划到达时间；每笔问数只在原计划截止
 *   时间内排空；任何重试／迟到结算绝不重复计数（plan item 唯一）。
 * - 注入只做 receipt 核对：操作员在 runner 之外执行具体测试操作并出具人工
 *   回执；本库（及配对 runner）不执行任何 Docker／编排命令，不接触非本机端点。
 * - 负载爬坡与恢复段在计量观察窗之外（phase=ramp/recovery，单列不计入）。
 */

import {
  createMonotonicClock
} from "./mcp-inquiry-performance-client.mjs";
import {
  ABSOLUTE_BUDGETS,
  P95_MIN_SAMPLE_COUNT,
  P99_MIN_SAMPLE_COUNT,
  mapOwnerBudgetClass,
  summarizeLatencies
} from "./mcp-inquiry-performance.mjs";
import {
  canonicalJson,
  sha256Hex
} from "./mcp-inquiry-performance-evidence.mjs";

export const SC09_LOAD_CONTRACT = "lucy-req0171-controlled-load-v1";
export const MANIFEST_KIND = "req0171-controlled-load-manifest";
export const MANIFEST_SCHEMA_VERSION = 1;
export const RECEIPTS_KIND = "req0171-injection-receipts";

/** 每个活跃 Agent 的平均发问周期（Spec 企业级容量目标：30 秒一笔）。 */
export const DEFAULT_CYCLE_MS = 30_000;
/** 本地产生漏发判定阈值：派发时刻晚于计划时刻超过该值 → 漏发（未发送）。 */
export const DEFAULT_MISS_THRESHOLD_MS = 5_000;
/** 配对保有率门槛（SC-09：≥90%）。分子分母同为正整数时按整数比较。 */
export const RETENTION_RATIO_NUM = 9;
export const RETENTION_RATIO_DEN = 10;
/** SC-01 连续性绝对上限：单请求 >30s 视为超时事件。 */
export const HANG_LIMIT_MS = 30_000;

export const TIER_DEFS = Object.freeze({
  c20: Object.freeze({ tierId: "c20", mode: "lanes", agents: 20, minWindowSeconds: 60 }),
  c35: Object.freeze({ tierId: "c35", mode: "lanes", agents: 35, minWindowSeconds: 60 }),
  c50: Object.freeze({ tierId: "c50", mode: "lanes", agents: 50, minWindowSeconds: 60 }),
  e200: Object.freeze({ tierId: "e200", mode: "open", agents: 200, minWindowSeconds: 1800 }),
  e300: Object.freeze({ tierId: "e300", mode: "open", agents: 300, minWindowSeconds: 1800 }),
  e500: Object.freeze({ tierId: "e500", mode: "open", agents: 500, minWindowSeconds: 600 })
});

/**
 * 注入工况词表。serviceInterruption=true 的工况在回执窗口内产生的断连／502／503
 * 记为「计划内」（例如 Proxy/KTX 自身故障注入，归 SC-01 独立取证）；SC-09 的
 * WebUI／控制面工况一律不得造成 7879 中断，故全部记为「非预期」。
 */
export const INJECTION_CONDITIONS = Object.freeze({
  "webui-event-loop-stall": Object.freeze({ serviceInterruption: false }),
  "webui-kill-restart": Object.freeze({ serviceInterruption: false }),
  "control-plane-cpu-pressure": Object.freeze({ serviceInterruption: false }),
  "control-plane-rss-pressure": Object.freeze({ serviceInterruption: false }),
  "publish-contention": Object.freeze({ serviceInterruption: false }),
  "proxy-kill": Object.freeze({ serviceInterruption: true }),
  "ktx-kill": Object.freeze({ serviceInterruption: true })
});

export const HEALTHY_CONDITION = "healthy";
export const RUN_PHASES = Object.freeze(["ramp", "measured", "recovery"]);
export const RUN_VERDICTS = Object.freeze(["PASS", "FAIL", "BLOCKED"]);

const RATE_LIMIT_REASON_CODES = new Set(["query_concurrency_exceeded"]);

function finiteOrNull(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function requirePositiveInt(value, name) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`${name} must be a positive integer, got ${JSON.stringify(value ?? null)}`);
  }
  return n;
}

function requireNonNegativeNumber(value, name) {
  const n = finiteOrNull(value);
  if (n == null || n < 0) {
    throw new Error(`${name} must be a non-negative number, got ${JSON.stringify(value ?? null)}`);
  }
  return n;
}

/** Deterministic PRNG（mulberry32）——同一 seed ⇒ 同一序列。与 P1-78 soak 同款。 */
function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function resolveTier(tierId) {
  const tier = TIER_DEFS[tierId];
  if (!tier) {
    throw new Error(`unknown tier ${JSON.stringify(tierId ?? null)}; expected one of ${Object.keys(TIER_DEFS).join(", ")}`);
  }
  return tier;
}

/**
 * 规格化题组描述符（由 runner 侧从固定题库解析后传入；此处只做结构校验）。
 * 每项：{ caseId, ownerBudgetClass, budgetClass, controls: { begin, query }, oracle }。
 */
export function normalizeCases(cases = []) {
  if (!Array.isArray(cases) || cases.length === 0) {
    throw new Error("cases must be a non-empty array of resolved question-bank cases");
  }
  const seen = new Set();
  const normalized = cases.map((entry) => {
    const caseId = String(entry?.caseId ?? "");
    if (!caseId) throw new Error("every case needs a non-empty caseId");
    if (seen.has(caseId)) throw new Error(`duplicate caseId ${caseId}`);
    seen.add(caseId);
    const mapped = mapOwnerBudgetClass(entry?.ownerBudgetClass);
    if (!mapped.ok) throw new Error(mapped.problems.join("; "));
    const budgetClass = entry?.budgetClass ?? mapped.budgetClass;
    if (!["simple", "complex"].includes(budgetClass)) {
      throw new Error(`case ${caseId}: budgetClass must be simple or complex for the controlled load runner (denial cases are out of scope)`);
    }
    const query = entry?.controls?.query;
    if (!query || typeof query !== "object") throw new Error(`case ${caseId}: controls.query is required`);
    const budgets = ABSOLUTE_BUDGETS.mcp[budgetClass];
    return Object.freeze({
      caseId,
      ownerBudgetClass: mapped.ownerBudgetClass,
      budgetClass,
      controls: Object.freeze({
        begin: entry?.controls?.begin ?? null,
        query
      }),
      oracle: entry?.oracle ?? null,
      warmBudgetMs: budgets.journeyWarmP95Ms,
      deadlineMs: budgets.singleRunDeadlineMs
    });
  });
  return normalized;
}

function caseIndexFor(identityIndex, cycleIndex, caseCount) {
  // 跨身份×周期轮转，窗口内题型比例精确；负周期（爬坡段）同样确定。
  return (((identityIndex + cycleIndex) % caseCount) + caseCount) % caseCount;
}

/**
 * 生成确定性负载计划。相位偏移按身份抽取（均匀分布于一个周期内），可选的逐笔
 * 抖动以同一 PRNG 流按 (身份, 周期) 顺序抽取并夹在 ±jitterMs 内；每个 Agent 的
 * 平均节奏恒等于 cycleMs。全部输出只依赖入参——健康／故障配对跑次得到逐字节
 * 相同的计划。
 */
export function buildLoadPlan({
  tier: tierId,
  seed,
  identities = [],
  cases,
  windowSeconds,
  rampSeconds = 0,
  recoverySeconds = 0,
  cycleMs = DEFAULT_CYCLE_MS,
  jitterMs = 0,
  profile = null,
  missThresholdMs = DEFAULT_MISS_THRESHOLD_MS
} = {}) {
  const tier = resolveTier(tierId);
  const seedInt = requireNonNegativeNumber(seed, "seed");
  if (!Number.isInteger(seedInt)) throw new Error(`seed must be an integer, got ${JSON.stringify(seed)}`);
  const windowMs = requirePositiveInt(windowSeconds, "windowSeconds") * 1000;
  const rampMs = requireNonNegativeNumber(rampSeconds, "rampSeconds") * 1000;
  const recoveryMs = requireNonNegativeNumber(recoverySeconds, "recoverySeconds") * 1000;
  const cycle = requirePositiveInt(cycleMs, "cycleMs");
  const jitter = requireNonNegativeNumber(jitterMs, "jitterMs");
  if (jitter * 4 > cycle) throw new Error(`jitterMs (${jitter}) must not exceed 25% of cycleMs (${cycle})`);
  const missThreshold = requirePositiveInt(missThresholdMs, "missThresholdMs");
  if (windowSeconds < tier.minWindowSeconds) {
    throw new Error(`tier ${tier.tierId} requires windowSeconds >= ${tier.minWindowSeconds}, got ${windowSeconds}`);
  }
  if (!Array.isArray(identities) || identities.length < tier.agents) {
    throw new Error(`tier ${tier.tierId} requires at least ${tier.agents} roster identities, got ${identities.length}`);
  }
  const normalizedCases = normalizeCases(cases);

  const selected = identities
    .map((identity) => ({
      identityId: String(identity?.identityId ?? ""),
      roleClass: identity?.roleClass ?? identity?.role ?? null
    }))
    .filter(({ identityId }) => identityId.length > 0)
    .sort((a, b) => a.identityId.localeCompare(b.identityId))
    .slice(0, tier.agents);
  if (selected.length !== tier.agents || new Set(selected.map(({ identityId }) => identityId)).size !== tier.agents) {
    throw new Error(`tier ${tier.tierId} requires ${tier.agents} distinct identityIds`);
  }

  const random = mulberry32(seedInt);
  const arrivals = [];
  selected.forEach((identity, identityIndex) => {
    const laneId = tier.mode === "lanes"
      ? `lane-${String(identityIndex).padStart(3, "0")}`
      : identity.identityId;
    const phaseOffsetMs = random() * cycle;
    // 爬坡段周期编号为负数，保持与计量窗同一节奏与相位。
    const kMin = rampMs > 0 ? -Math.ceil((rampMs - phaseOffsetMs + jitter) / cycle) : 0;
    const kMax = Math.ceil((windowMs + recoveryMs - phaseOffsetMs + jitter) / cycle) - 1;
    for (let k = kMin; k <= kMax; k += 1) {
      const jitterOffsetMs = jitter > 0 ? (random() * 2 - 1) * jitter : 0;
      const plannedOffsetMs = phaseOffsetMs + k * cycle + jitterOffsetMs;
      if (plannedOffsetMs < -rampMs || plannedOffsetMs >= windowMs + recoveryMs) continue;
      const caseIndex = caseIndexFor(identityIndex, k, normalizedCases.length);
      const caseDef = normalizedCases[caseIndex];
      const phase = plannedOffsetMs < 0 ? "ramp" : plannedOffsetMs < windowMs ? "measured" : "recovery";
      arrivals.push({
        inquiryId: `inq-${identityIndex}-k${k}`,
        identityId: identity.identityId,
        identityIndex,
        laneId,
        cycleIndex: k,
        caseId: caseDef.caseId,
        budgetClass: caseDef.budgetClass,
        ownerBudgetClass: caseDef.ownerBudgetClass,
        phase,
        plannedOffsetMs,
        deadlineMs: caseDef.deadlineMs,
        warmBudgetMs: caseDef.warmBudgetMs
      });
    }
  });
  arrivals.sort((a, b) => a.plannedOffsetMs - b.plannedOffsetMs
    || a.identityIndex - b.identityIndex
    || a.cycleIndex - b.cycleIndex);

  const identitySetDigest = `sha256:${sha256Hex(canonicalJson(selected.map(({ identityId, roleClass }) => ({ identityId, roleClass }))))}`;
  const casesDigest = `sha256:${sha256Hex(canonicalJson(normalizedCases.map((c) => ({
    caseId: c.caseId,
    ownerBudgetClass: c.ownerBudgetClass,
    budgetClass: c.budgetClass,
    oracleKind: c.oracle?.kind ?? null,
    oracleRef: c.oracle?.ref ?? null
  }))))}`;
  const scheduleDigest = `sha256:${sha256Hex(canonicalJson({
    contract: SC09_LOAD_CONTRACT,
    tier: tier.tierId,
    mode: tier.mode,
    seed: seedInt,
    cycleMs: cycle,
    jitterMs: jitter,
    windowSeconds,
    rampSeconds,
    recoverySeconds,
    casesDigest,
    identitySetDigest,
    profile: profile ?? null
  }))}`;

  return Object.freeze({
    contract: SC09_LOAD_CONTRACT,
    tier: tier.tierId,
    mode: tier.mode,
    agentCount: tier.agents,
    seed: seedInt,
    cycleMs: cycle,
    jitterMs: jitter,
    windowSeconds,
    rampSeconds,
    recoverySeconds,
    windowMs,
    rampMs,
    recoveryMs,
    missThresholdMs: missThreshold,
    profile: profile ?? null,
    cases: normalizedCases,
    identities: Object.freeze(selected.map(({ identityId, roleClass }) => Object.freeze({ identityId, roleClass }))),
    arrivals: Object.freeze(arrivals),
    identitySetDigest,
    casesDigest,
    scheduleDigest
  });
}

// ---------------------------------------------------------------------------
// 调度器：派发、排空、截止中止
// ---------------------------------------------------------------------------

function syntheticTimeoutJourney(arrival) {
  return {
    outcome: "timeout",
    correctness: "incorrect",
    errorClass: "deadline_abort",
    errorMessage: `original deadline ${arrival.deadlineMs}ms exhausted`,
    timeoutMs: arrival.deadlineMs,
    journeyMs: arrival.deadlineMs,
    mcpJourneyMs: arrival.deadlineMs,
    initializeRttMs: null,
    oracle: { status: "not_verifiable", reason: "deadline_abort" },
    stages: [],
    mcpCalls: []
  };
}

function syntheticTransportJourney(error) {
  return {
    outcome: "crash",
    correctness: "incorrect",
    errorClass: "transport_error",
    errorMessage: String(error?.message ?? error ?? "executor rejected"),
    timeoutMs: null,
    journeyMs: null,
    mcpJourneyMs: null,
    initializeRttMs: null,
    oracle: { status: "not_verifiable", reason: "executor_rejected" },
    stages: [],
    mcpCalls: []
  };
}

/** 真实 sleep（默认注入）。cancellable 变体让竞速失败的定时器可立即清理，
 *  进程不会因孤儿 setTimeout（最长一个周期 30s）被拖住不放。 */
const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
realSleep.cancellable = (ms) => {
  let timer = null;
  const promise = new Promise((resolve) => { timer = setTimeout(resolve, ms); });
  return { promise, cancel: () => clearTimeout(timer) };
};

/**
 * 执行一份负载计划（时间源全部注入；测试用假时钟与 stub executor）。
 *
 * journeyExecutor(arrival, { signal, deadlineMs }) → Promise<journeyResult>，
 * 其中 journeyResult 形态与 runMcpPerformanceJourney 的返回一致。
 *
 * @returns {{ records: object[], runMeta: object }} records 与 plan.arrivals 一一对应。
 */
export async function runLoadPlan({
  plan,
  journeyExecutor,
  now = null,
  wallNow = () => Date.now(),
  sleep = realSleep
} = {}) {
  if (!plan || typeof plan !== "object" || !Array.isArray(plan.arrivals)) {
    throw new Error("runLoadPlan requires a plan from buildLoadPlan");
  }
  if (typeof journeyExecutor !== "function") throw new Error("runLoadPlan requires journeyExecutor");
  const clock = createMonotonicClock(now ? { now } : {});
  const runStartMono = clock.now();
  const windowStartMono = runStartMono + plan.rampMs;
  const windowStartUtcMs = wallNow() + plan.rampMs;

  // 注入 sleep 的可取消封装：竞速（唤醒定时器 vs 结算通知）的失败者必须能被
  // 取消，否则真实跑次遗留最长 30s 的孤儿定时器、假时钟世界也被孤儿计时器
  // 拖慢甚至卡死；无取消能力的注入 sleep 退化为不可取消（语义不变）。
  const startNap = (delayMs) => {
    if (typeof sleep?.cancellable === "function") return sleep.cancellable(delayMs);
    return { promise: sleep(delayMs), cancel: () => {} };
  };

  const records = plan.arrivals.map((arrival) => ({
    inquiryId: arrival.inquiryId,
    identityId: arrival.identityId,
    identityIndex: arrival.identityIndex,
    laneId: arrival.laneId,
    cycleIndex: arrival.cycleIndex,
    caseId: arrival.caseId,
    budgetClass: arrival.budgetClass,
    phase: arrival.phase,
    plannedOffsetMs: arrival.plannedOffsetMs,
    plannedUtcMs: windowStartUtcMs + arrival.plannedOffsetMs,
    deadlineMs: arrival.deadlineMs,
    warmBudgetMs: arrival.warmBudgetMs,
    sent: false,
    missed: false,
    missedReason: null,
    actualStartOffsetMs: null,
    actualStartUtcMs: null,
    settledOffsetMs: null,
    deferredMs: null,
    journey: null,
    settled: false,
    abortedByDeadline: false
  }));

  const laneFreeAtMono = new Map();
  const laneBusy = new Map();
  const active = new Map(); // index → { abort, deadlineMono, laneId }
  const settledQueue = [];
  let settleNotify = null;
  const signalSettle = () => {
    if (settleNotify) {
      const fn = settleNotify;
      settleNotify = null;
      fn();
    }
  };

  const dispatch = (index) => {
    const arrival = plan.arrivals[index];
    const record = records[index];
    const nowMono = clock.now();
    const plannedMono = windowStartMono + arrival.plannedOffsetMs;
    const freeAt = laneFreeAtMono.get(arrival.laneId) ?? -Infinity;
    const latenessMs = nowMono - plannedMono;
    if (latenessMs > plan.missThresholdMs && freeAt <= plannedMono) {
      // 本地产生漏发：runner 宿主停滞导致未按计划发出——不计入发送。
      record.missed = true;
      record.missedReason = "local_generation_miss";
      record.settled = true;
      return false;
    }
    record.sent = true;
    record.actualStartOffsetMs = nowMono - windowStartMono;
    record.actualStartUtcMs = windowStartUtcMs + record.actualStartOffsetMs;
    record.deferredMs = Math.max(0, latenessMs);
    if (plan.mode === "lanes") laneBusy.set(arrival.laneId, true);
    const abort = new AbortController();
    const deadlineMono = plannedMono + arrival.deadlineMs;
    active.set(index, { abort, deadlineMono, laneId: arrival.laneId });
    Promise.resolve()
      .then(() => journeyExecutor(arrival, { signal: abort.signal, deadlineMs: arrival.deadlineMs }))
      .then((journey) => {
        if (!record.settled) {
          // 结算时刻在 promise 真实落地处捕获——不能在调度器处理队列时再取
          // （那时时钟可能已越过原计划截止，迟到成功会被误收）。
          settledQueue.push({ index, journey, settleMono: clock.now() });
          signalSettle();
        }
        // 已按原截止中止的迟到回调：不再入队、不再发通知（stale wake 零次）。
      })
      .catch((error) => {
        if (!record.settled) {
          settledQueue.push({ index, journey: syntheticTransportJourney(error), settleMono: clock.now() });
          signalSettle();
        }
      });
    return true;
  };

  const settleOne = ({ index, journey, settleMono }) => {
    const record = records[index];
    if (record.settled) return; // 截止中止后的迟到结算绝不重复计数
    const arrival = plan.arrivals[index];
    const entry = active.get(index);
    const deadlineMono = entry?.deadlineMono
      ?? windowStartMono + arrival.plannedOffsetMs + arrival.deadlineMs;
    const settledMono = Number.isFinite(settleMono) ? settleMono : clock.now();
    record.settled = true;
    record.settledOffsetMs = settledMono - windowStartMono;
    active.delete(index);
    if (settledMono >= deadlineMono) {
      // 超过原计划截止的真实成功不作数：有效吞吐只认在原时限内排空（SC-09），
      // 按截止中止一次计入超时名目，绝不以正确结果重复计数。
      record.abortedByDeadline = true;
      record.journey = syntheticTimeoutJourney(arrival);
    } else {
      record.journey = journey;
    }
    if (plan.mode === "lanes") {
      laneBusy.set(record.laneId, false);
      laneFreeAtMono.set(record.laneId, settledMono);
    }
  };

  const sweepDeadlines = () => {
    const nowMono = clock.now();
    for (const [index, entry] of [...active.entries()]) {
      if (nowMono < entry.deadlineMono) continue;
      const record = records[index];
      entry.abort.abort();
      record.settled = true;
      record.abortedByDeadline = true;
      record.journey = syntheticTimeoutJourney(plan.arrivals[index]);
      record.settledOffsetMs = nowMono - windowStartMono;
      active.delete(index);
      if (plan.mode === "lanes") {
        laneBusy.set(record.laneId, false);
        laneFreeAtMono.set(record.laneId, nowMono);
      }
    }
  };

  // 车道模式：按车道队首驱动；开放模式：全局队首驱动。
  const perLaneQueues = new Map();
  if (plan.mode === "lanes") {
    plan.arrivals.forEach((arrival, index) => {
      if (!perLaneQueues.has(arrival.laneId)) perLaneQueues.set(arrival.laneId, []);
      perLaneQueues.get(arrival.laneId).push(index);
    });
  }
  const queuePositions = new Map([...perLaneQueues.keys()].map((laneId) => [laneId, 0]));
  let openHead = 0;

  for (;;) {
    while (settledQueue.length > 0) settleOne(settledQueue.shift());
    sweepDeadlines();

    let dispatched = false;
    if (plan.mode === "lanes") {
      for (const [laneId, queue] of perLaneQueues) {
        if (laneBusy.get(laneId)) continue;
        let position = queuePositions.get(laneId);
        if (position >= queue.length) continue;
        const index = queue[position];
        const plannedMono = windowStartMono + plan.arrivals[index].plannedOffsetMs;
        if (plannedMono > clock.now()) continue;
        dispatch(index);
        queuePositions.set(laneId, position + 1);
        dispatched = true;
      }
    } else {
      while (openHead < plan.arrivals.length) {
        const plannedMono = windowStartMono + plan.arrivals[openHead].plannedOffsetMs;
        if (plannedMono > clock.now()) break;
        dispatch(openHead);
        openHead += 1;
        dispatched = true;
      }
    }
    if (dispatched) continue;

    const queuesDone = plan.mode === "lanes"
      ? [...perLaneQueues.entries()].every(([laneId, queue]) => queuePositions.get(laneId) >= queue.length)
      : openHead >= plan.arrivals.length;
    if (queuesDone && active.size === 0 && settledQueue.length === 0) break;

    // 计算下一次唤醒点：下一个可派发到达或下一个在途截止。
    let wakeAtMono = Infinity;
    if (plan.mode === "lanes") {
      for (const [laneId, queue] of perLaneQueues) {
        if (laneBusy.get(laneId)) continue;
        const position = queuePositions.get(laneId);
        if (position < queue.length) {
          wakeAtMono = Math.min(wakeAtMono, windowStartMono + plan.arrivals[queue[position]].plannedOffsetMs);
        }
      }
    } else if (openHead < plan.arrivals.length) {
      wakeAtMono = Math.min(wakeAtMono, windowStartMono + plan.arrivals[openHead].plannedOffsetMs);
    }
    for (const entry of active.values()) wakeAtMono = Math.min(wakeAtMono, entry.deadlineMono);
    const nap = Number.isFinite(wakeAtMono)
      ? startNap(Math.max(0, wakeAtMono - clock.now()))
      : { promise: new Promise(() => {}), cancel: () => {} };
    await Promise.race([
      nap.promise,
      new Promise((resolve) => { settleNotify = resolve; })
    ]);
    // 竞速失败者立即取消：不留孤儿定时器，也不让迟到的 nap 回调成为 stale wake。
    nap.cancel();
  }

  return {
    records,
    runMeta: {
      runStartOffsetMs: runStartMono - windowStartMono,
      windowStartUtcMs,
      windowEndUtcMs: windowStartUtcMs + plan.windowMs,
      runEndOffsetMs: clock.now() - windowStartMono
    }
  };
}

// ---------------------------------------------------------------------------
// 结果分类
// ---------------------------------------------------------------------------

function collectHttpStatuses(journey) {
  const statuses = [];
  for (const call of journey?.mcpCalls ?? []) {
    const status = finiteOrNull(call?.httpStatus);
    if (status != null) statuses.push(status);
  }
  for (const stage of journey?.stages ?? []) {
    const status = finiteOrNull(stage?.httpStatus);
    if (status != null) statuses.push(status);
  }
  return statuses;
}

function coveredByReceiptWindow(receiptWindows, startUtcMs, endUtcMs) {
  if (!Array.isArray(receiptWindows) || startUtcMs == null) return false;
  const end = endUtcMs ?? startUtcMs;
  return receiptWindows.some((window) => window.expectServiceInterruption === true
    && Number.isFinite(window.startUtcMs) && Number.isFinite(window.endUtcMs)
    && window.startUtcMs <= end && startUtcMs <= window.endUtcMs);
}

/**
 * 归类一笔已结算问数。必须的名目（502/503、限流、超时、断连）按独立旗标计数；
 * errored 与「正确但未验证」是互斥兜底桶，保证 sent 的分解可读：
 *   sent = correctWithinBudget + correctUnverified + errored + timeouts
 *        + 502/503／限流／断连旗标桶（errored 只在无专用旗标时置位，不重复计数）。
 */
export function classifyInquiry({ record, receiptWindows = [] } = {}) {
  const flags = {
    http502: false,
    http503: false,
    rateLimited: false,
    timeout: false,
    transportDisconnect: false,
    disconnectPlanned: false,
    http5xxPlanned: false,
    errored: false,
    denied: false,
    correctVerified: false,
    correctUnverified: false,
    withinWarmBudget: false
  };
  if (!record?.sent || record.missed || !record?.journey) return flags;
  const journey = record.journey;

  const statuses = collectHttpStatuses(journey);
  flags.http502 = statuses.includes(502);
  flags.http503 = statuses.includes(503);
  flags.timeout = record.abortedByDeadline === true
    || journey.outcome === "timeout"
    || journey.errorClass === "timeout"
    || journey.errorClass === "deadline_abort";
  const denialReason = journey.errorClass ?? null;
  flags.rateLimited = statuses.includes(429)
    || (journey.outcome === "denied" && RATE_LIMIT_REASON_CODES.has(denialReason));
  flags.transportDisconnect = !flags.timeout
    && (journey.errorClass === "transport_error" || journey.errorClass === "cancelled");

  const startUtc = record.actualStartUtcMs;
  const endUtc = startUtc != null && Number.isFinite(record.settledOffsetMs)
    ? record.plannedUtcMs + record.settledOffsetMs
    : startUtc;
  const covered = coveredByReceiptWindow(receiptWindows, startUtc, endUtc);
  flags.disconnectPlanned = flags.transportDisconnect && covered;
  flags.http5xxPlanned = (flags.http502 || flags.http503) && covered;

  flags.denied = journey.outcome === "denied" && !flags.rateLimited;
  flags.errored = !flags.timeout && !flags.transportDisconnect && !flags.rateLimited
    && !flags.http502 && !flags.http503
    && (["wrong_answer", "unexpected_deny", "empty_envelope", "crash", "error", "missing_evidence"].includes(journey.outcome)
      || flags.denied);

  const journeyMs = finiteOrNull(journey.journeyMs ?? journey.mcpJourneyMs);
  flags.correctVerified = journey.outcome === "correct" && journey.correctness === "correct";
  flags.correctUnverified = journey.outcome === "correct" && journey.correctness !== "correct";
  flags.withinWarmBudget = flags.correctVerified
    && !flags.timeout
    && journeyMs != null
    && journeyMs <= record.warmBudgetMs;
  return flags;
}

// ---------------------------------------------------------------------------
// 窗口汇总（计数、在途、分车道分位、绝对门禁）
// ---------------------------------------------------------------------------

function summarizeInFlight(intervals, windowMs) {
  // 观测口径：裁剪到计量窗内的时间加权平均与峰值。同一时刻先结算后准入，
  // 与 P1-78 in-flight tracker 的既有约定一致。
  const events = [];
  let integral = 0;
  for (const { startMs, endMs } of intervals) {
    const clampedStart = Math.max(0, Math.min(startMs, windowMs));
    const clampedEnd = Math.max(0, Math.min(endMs, windowMs));
    if (clampedEnd <= clampedStart) continue;
    integral += clampedEnd - clampedStart;
    events.push({ t: clampedStart, delta: 1 });
    events.push({ t: clampedEnd, delta: -1 });
  }
  events.sort((a, b) => (a.t === b.t ? a.delta - b.delta : a.t - b.t));
  let open = 0;
  let peak = 0;
  for (const event of events) {
    open += event.delta;
    peak = Math.max(peak, open);
  }
  return {
    average: windowMs > 0 ? integral / windowMs : 0,
    peak,
    windowSample: intervals.length
  };
}

/**
 * 汇总一次跑次。counts 只覆盖计量窗（phase=measured）；ramp／recovery 单列。
 * 唯一正确数按逻辑问数 ID 去重——同一 plan item 的任何重试／迟到结算至多以
 * 一条 record 存在（调度器保证），此处仍按计划 ID 防御性去重。
 */
export function summarizeRun({ plan, records, receipts = [], runMeta = null } = {}) {
  if (!plan || !Array.isArray(records)) throw new Error("summarizeRun requires plan and records");
  const receiptWindows = normalizeReceiptWindows(receipts);

  const emptyPhaseCounts = () => ({
    scheduled: 0,
    sent: 0,
    missed: 0,
    errored: 0,
    rateLimited: 0,
    timeouts: 0,
    overHangLimit: 0,
    http502: 0,
    http503: 0,
    disconnectsUnexpected: 0,
    disconnectsPlanned: 0,
    http5xxUnexpected: 0,
    http5xxPlanned: 0,
    correctWithinBudget: 0,
    correctUnverified: 0,
    deniedUnexpected: 0
  });
  const phases = Object.fromEntries(RUN_PHASES.map((phase) => [phase, emptyPhaseCounts()]));
  const perLane = new Map();
  const perClassSamples = new Map();
  const initializeSamples = [];
  const inFlightIntervals = [];
  const countedCorrect = new Set();

  for (const record of records) {
    const counts = phases[record.phase] ?? phases.measured;
    counts.scheduled += 1;
    if (record.missed) {
      counts.missed += 1;
      continue;
    }
    if (!record.sent) continue;
    counts.sent += 1;
    const flags = classifyInquiry({ record, receiptWindows });
    if (flags.timeout) counts.timeouts += 1;
    if (flags.http502) counts.http502 += 1;
    if (flags.http503) counts.http503 += 1;
    if (flags.http502 || flags.http503) {
      if (flags.http5xxPlanned) counts.http5xxPlanned += 1;
      else counts.http5xxUnexpected += 1;
    }
    if (flags.transportDisconnect) {
      if (flags.disconnectPlanned) counts.disconnectsPlanned += 1;
      else counts.disconnectsUnexpected += 1;
    }
    if (flags.rateLimited) counts.rateLimited += 1;
    if (flags.errored) counts.errored += 1;
    if (flags.denied) counts.deniedUnexpected += 1;
    if (flags.correctUnverified) counts.correctUnverified += 1;
    if (flags.withinWarmBudget && !countedCorrect.has(record.inquiryId)) {
      countedCorrect.add(record.inquiryId);
      counts.correctWithinBudget += 1;
    }

    const journeyMs = finiteOrNull(record.journey?.journeyMs ?? record.journey?.mcpJourneyMs);
    if (flags.timeout || (journeyMs != null && journeyMs > HANG_LIMIT_MS)) counts.overHangLimit += 1;
    if (journeyMs != null && record.phase === "measured") {
      if (!perLane.has(record.laneId)) perLane.set(record.laneId, []);
      perLane.get(record.laneId).push(journeyMs);
      if (!perClassSamples.has(record.budgetClass)) perClassSamples.set(record.budgetClass, []);
      perClassSamples.get(record.budgetClass).push(journeyMs);
    }
    const initializeMs = finiteOrNull(record.journey?.initializeRttMs);
    if (initializeMs != null && record.phase === "measured") initializeSamples.push(initializeMs);
    // 在途为观测口径：爬坡段发起、窗内仍在途的旅程按窗口裁剪后计入。
    if (record.actualStartOffsetMs != null && record.settledOffsetMs != null) {
      inFlightIntervals.push({ startMs: record.actualStartOffsetMs, endMs: record.settledOffsetMs });
    }
  }

  const measured = phases.measured;
  const laneSummaries = {};
  for (const [laneId, samples] of [...perLane.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    laneSummaries[laneId] = summarizeLatencies(samples);
  }
  const classSummaries = {};
  for (const [budgetClass, samples] of [...perClassSamples.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    classSummaries[budgetClass] = summarizeLatencies(samples);
  }
  const inFlight = summarizeInFlight(inFlightIntervals, plan.windowMs);

  const absoluteGate = evaluateAbsoluteGate({
    plan,
    counts: measured,
    perClassSamples,
    initializeSamples
  });

  const goodputPerMinute = plan.windowSeconds > 0
    ? measured.correctWithinBudget / (plan.windowSeconds / 60)
    : null;
  const loadPlanComplete = measured.missed === 0 && measured.sent === measured.scheduled
    && phases.ramp.missed === 0 && phases.recovery.missed === 0;

  return {
    contract: SC09_LOAD_CONTRACT,
    counts: measured,
    phases: Object.fromEntries(RUN_PHASES.map((phase) => [phase, phases[phase]])),
    goodputPerMinute,
    uniqueCorrectWithinBudget: measured.correctWithinBudget,
    inFlight,
    perLane: laneSummaries,
    perClass: classSummaries,
    initializeSummary: summarizeLatencies(initializeSamples),
    absoluteGate,
    loadPlanComplete,
    runMeta: runMeta ?? null
  };
}

/**
 * SC-02 绝对门禁（观察窗子集）：
 * - 每题型暖态完整旅程 P95（样本 <20 时按中位数回退，与 P1-78 同规约）≤ 暖态预算；
 * - 任何 outcome-timeout（原计划截止耗尽）为 0；
 * - 热 initialize P50 ≤ 200ms；样本足够时 P99 ≤ 2s；单点 >30s 为 0；
 * - 非预期断连、非预期 502/503、产品错误与意外拒绝均为 0。
 */
export function evaluateAbsoluteGate({ plan, counts, perClassSamples, initializeSamples = [] } = {}) {
  const failReasons = [];
  const blockedReasons = [];
  const notes = [];
  const perClass = {};

  const expected = new Map();
  for (const arrival of plan.arrivals) {
    if (arrival.phase !== "measured") continue;
    expected.set(arrival.budgetClass, (expected.get(arrival.budgetClass) ?? 0) + 1);
  }

  for (const [budgetClass, expectedCount] of [...expected.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const samples = (perClassSamples instanceof Map ? perClassSamples.get(budgetClass) : perClassSamples?.[budgetClass]) ?? [];
    const summary = summarizeLatencies(samples);
    const budgetMs = ABSOLUTE_BUDGETS.mcp[budgetClass]?.journeyWarmP95Ms ?? null;
    const entry = {
      expectedCount,
      sampleCount: summary.sampleCount,
      medianMs: summary.medianMs,
      p95Ms: summary.p95Ms,
      budgetMs,
      claim: null,
      verdict: "PASS",
      reasons: []
    };
    if (expectedCount > 0 && summary.sampleCount === 0) {
      entry.verdict = "BLOCKED";
      entry.reasons.push(`class ${budgetClass}: no measured samples`);
    } else if (budgetMs != null && summary.sampleCount > 0) {
      if (summary.sampleCount >= P95_MIN_SAMPLE_COUNT && summary.p95Ms !== "not_estimable") {
        entry.claim = { metric: "p95", value: summary.p95Ms };
      } else {
        entry.claim = { metric: "median(fallback)", value: summary.medianMs };
      }
      if (entry.claim.value != null && entry.claim.value > budgetMs) {
        entry.verdict = "FAIL";
        entry.reasons.push(`class ${budgetClass} ${entry.claim.metric} ${entry.claim.value}ms > warm budget ${budgetMs}ms`);
      }
    }
    if (entry.verdict === "FAIL") failReasons.push(...entry.reasons);
    if (entry.verdict === "BLOCKED") blockedReasons.push(...entry.reasons);
    perClass[budgetClass] = entry;
  }

  const init = summarizeLatencies(initializeSamples);
  const initBudget = ABSOLUTE_BUDGETS.mcp.initializeWarm;
  const initEntry = {
    sampleCount: init.sampleCount,
    p50Ms: init.p50Ms,
    p99Ms: init.p99Ms,
    overHangLimit: initializeSamples.filter((sample) => sample > HANG_LIMIT_MS).length,
    verdict: "PASS",
    reasons: []
  };
  if (init.p50Ms != null && init.p50Ms > initBudget.p50Ms) {
    initEntry.verdict = "FAIL";
    initEntry.reasons.push(`initialize warm p50 ${init.p50Ms}ms > ${initBudget.p50Ms}ms`);
  }
  if (init.sampleCount >= P99_MIN_SAMPLE_COUNT && typeof init.p99Ms === "number" && init.p99Ms > initBudget.p99Ms) {
    initEntry.verdict = "FAIL";
    initEntry.reasons.push(`initialize warm p99 ${init.p99Ms}ms > ${initBudget.p99Ms}ms`);
  }
  if (init.p99Ms === "not_estimable") notes.push("initialize p99 not_estimable (below P99 sample floor)");
  if (initEntry.overHangLimit > 0) {
    initEntry.verdict = "FAIL";
    initEntry.reasons.push(`initialize exceeded ${HANG_LIMIT_MS}ms ${initEntry.overHangLimit} time(s)`);
  }
  if (initEntry.verdict === "FAIL") failReasons.push(...initEntry.reasons);

  if (counts.timeouts > 0) failReasons.push(`${counts.timeouts} deadline timeout(s) in the measured window`);
  if (counts.disconnectsUnexpected > 0) failReasons.push(`${counts.disconnectsUnexpected} unexpected disconnect(s)`);
  if (counts.http5xxUnexpected > 0) failReasons.push(`${counts.http5xxUnexpected} unexpected 502/503 response(s)`);
  if (counts.errored > 0) failReasons.push(`${counts.errored} product error(s) in the measured window`);
  if (counts.deniedUnexpected > 0) failReasons.push(`${counts.deniedUnexpected} unexpected denial(s) of legal inquiries`);
  if (counts.sent === 0 && counts.scheduled > 0) blockedReasons.push("no measured inquiries were sent");

  const verdict = failReasons.length ? "FAIL" : blockedReasons.length ? "BLOCKED" : "PASS";
  return { verdict, reasons: [...failReasons, ...blockedReasons], notes, perClass, initialize: initEntry };
}

// ---------------------------------------------------------------------------
// 注入回执（人工操作凭证；runner 不执行任何注入命令）
// ---------------------------------------------------------------------------

/**
 * 规格化回执为可比的 UTC 窗口；expectServiceInterruption 由工况词表决定，
 * 不采信操作员自报。
 */
export function normalizeReceiptWindows(receipts = []) {
  return (Array.isArray(receipts) ? receipts : []).map((receipt) => {
    const condition = String(receipt?.condition ?? "");
    const known = INJECTION_CONDITIONS[condition] ?? null;
    const startUtcMs = Date.parse(receipt?.startedAtUtc ?? "");
    const endUtcMs = Date.parse(receipt?.endedAtUtc ?? "");
    return {
      injectionId: receipt?.injectionId ?? null,
      condition,
      known,
      expectServiceInterruption: known?.serviceInterruption === true,
      startUtcMs: Number.isFinite(startUtcMs) ? startUtcMs : null,
      endUtcMs: Number.isFinite(endUtcMs) ? endUtcMs : null
    };
  });
}

/**
 * 校验一次跑次的注入回执。健康跑次必须零回执；故障跑次必须至少一条、工况与
 * 跑次一致、窗口有序且与计量观察窗相交。返回 { ok, problems, normalized }。
 */
export function validateInjectionReceipts({
  receipts = [],
  condition,
  windowStartUtcMs = null,
  windowEndUtcMs = null
} = {}) {
  const problems = [];
  const normalized = [];
  const list = Array.isArray(receipts) ? receipts : null;
  if (condition === HEALTHY_CONDITION) {
    if (list && list.length > 0) problems.push("healthy runs must not carry injection receipts");
    return { ok: problems.length === 0, problems, normalized };
  }
  if (!INJECTION_CONDITIONS[condition]) {
    problems.push(`unknown stress condition ${JSON.stringify(condition ?? null)}`);
    return { ok: false, problems, normalized };
  }
  if (!list || list.length === 0) {
    problems.push(`stress condition ${condition} requires at least one manual operator receipt from the separate concrete test operation`);
    return { ok: false, problems, normalized };
  }
  list.forEach((receipt, index) => {
    const where = `receipt[${index}]`;
    if (!receipt || typeof receipt !== "object") {
      problems.push(`${where}: not an object`);
      return;
    }
    const injectionId = String(receipt.injectionId ?? "").trim();
    const operator = String(receipt.operator ?? "").trim();
    const operation = String(receipt.operation ?? "").trim();
    if (!injectionId) problems.push(`${where}: missing injectionId`);
    if (!operator) problems.push(`${where}: missing operator attestation`);
    if (!operation) problems.push(`${where}: missing concrete test operation description`);
    if (String(receipt.condition ?? "") !== condition) {
      problems.push(`${where}: condition ${JSON.stringify(receipt.condition ?? null)} does not match run condition ${condition}`);
    }
    const startUtcMs = Date.parse(receipt.startedAtUtc ?? "");
    const endUtcMs = Date.parse(receipt.endedAtUtc ?? "");
    if (!Number.isFinite(startUtcMs) || !Number.isFinite(endUtcMs)) {
      problems.push(`${where}: startedAtUtc/endedAtUtc must be ISO timestamps`);
      return;
    }
    if (endUtcMs <= startUtcMs) {
      problems.push(`${where}: endedAtUtc must be after startedAtUtc`);
      return;
    }
    if (Number.isFinite(windowStartUtcMs) && Number.isFinite(windowEndUtcMs)
        && (endUtcMs <= windowStartUtcMs || startUtcMs >= windowEndUtcMs)) {
      problems.push(`${where}: injection window [${receipt.startedAtUtc}, ${receipt.endedAtUtc}] does not overlap the measured window`);
      return;
    }
    normalized.push({
      injectionId,
      condition,
      operator,
      operation,
      startedAtUtc: new Date(startUtcMs).toISOString(),
      endedAtUtc: new Date(endUtcMs).toISOString(),
      expectServiceInterruption: INJECTION_CONDITIONS[condition].serviceInterruption,
      note: receipt.note ?? null
    });
  });
  return { ok: problems.length === 0, problems, normalized };
}

// ---------------------------------------------------------------------------
// manifest 与配对评估
// ---------------------------------------------------------------------------

const MANIFEST_REQUIRED_DIGESTS = Object.freeze([
  "identitySetDigest",
  "rosterTokenDigest",
  "casesDigest",
  "scheduleDigest",
  "questionBankDigest"
]);

/** manifest 结构校验（评估前的前置；不重新计量）。 */
export function validateManifest(manifest, { role = "run" } = {}) {
  const problems = [];
  if (!manifest || typeof manifest !== "object") return { ok: false, problems: ["manifest is not an object"] };
  if (manifest.kind !== MANIFEST_KIND) problems.push(`kind must be ${MANIFEST_KIND}`);
  if (manifest.contract !== SC09_LOAD_CONTRACT) problems.push(`contract must be ${SC09_LOAD_CONTRACT}`);
  if (manifest.schemaVersion !== MANIFEST_SCHEMA_VERSION) problems.push(`schemaVersion must be ${MANIFEST_SCHEMA_VERSION}`);
  for (const field of ["runId", "tier", "mode", "condition", "profile", "candidateImageDigest"]) {
    if (typeof manifest[field] !== "string" || manifest[field].trim() === "") problems.push(`missing ${field}`);
  }
  if (manifest.tier && !TIER_DEFS[manifest.tier]) problems.push(`unknown tier ${manifest.tier}`);
  if (manifest.condition && manifest.condition !== HEALTHY_CONDITION && !INJECTION_CONDITIONS[manifest.condition]) {
    problems.push(`unknown condition ${manifest.condition}`);
  }
  if (!Number.isInteger(manifest.seed)) problems.push("seed must be an integer");
  for (const field of ["windowSeconds", "rampSeconds", "recoverySeconds"]) {
    if (!Number.isFinite(manifest[field]) || manifest[field] < 0) problems.push(`invalid ${field}`);
  }
  for (const field of MANIFEST_REQUIRED_DIGESTS) {
    if (typeof manifest[field] !== "string" || !manifest[field].startsWith("sha256:")) problems.push(`invalid digest ${field}`);
  }
  const window = manifest.window ?? {};
  if (!Number.isFinite(Date.parse(window.startUtc ?? "")) || !Number.isFinite(Date.parse(window.endUtc ?? ""))
      || !Number.isFinite(window.seconds) || window.seconds <= 0) {
    problems.push("window.startUtc/endUtc/seconds are required");
  }
  const counts = manifest.counts ?? {};
  for (const field of ["scheduled", "sent", "missed", "errored", "rateLimited", "timeouts",
    "http502", "http503", "disconnectsUnexpected", "correctWithinBudget", "correctUnverified"]) {
    if (!Number.isInteger(counts[field]) || counts[field] < 0) problems.push(`counts.${field} must be a non-negative integer`);
  }
  if (Number.isInteger(counts.scheduled) && Number.isInteger(counts.sent) && Number.isInteger(counts.missed)
      && counts.scheduled !== counts.sent + counts.missed) {
    problems.push(`scheduled (${counts.scheduled}) != sent (${counts.sent}) + missed (${counts.missed})`);
  }
  if (manifest.goodputPerMinute != null && (!Number.isFinite(manifest.goodputPerMinute) || manifest.goodputPerMinute < 0)) {
    problems.push("goodputPerMinute must be a non-negative number or null");
  }
  if (typeof manifest.loadPlanComplete !== "boolean") problems.push("loadPlanComplete must be boolean");
  const gate = manifest.absoluteGate ?? {};
  if (!RUN_VERDICTS.includes(gate.verdict)) problems.push("absoluteGate.verdict must be PASS/FAIL/BLOCKED");
  if (!Array.isArray(manifest.receipts)) problems.push("receipts must be an array");
  const inFlight = manifest.inFlight ?? {};
  if (!Number.isFinite(inFlight.average) || !Number.isInteger(inFlight.peak) || inFlight.peak < 0) {
    problems.push("inFlight.average must be a number and inFlight.peak a non-negative integer");
  }
  if (role === "baseline" && manifest.condition !== HEALTHY_CONDITION) {
    problems.push(`baseline manifest condition must be ${HEALTHY_CONDITION}`);
  }
  return { ok: problems.length === 0, problems };
}

function comparePairField(problems, name, left, right) {
  if (left !== right) {
    problems.push(`pair mismatch on ${name}: baseline ${JSON.stringify(left)} vs stress ${JSON.stringify(right)}`);
    return false;
  }
  return true;
}

/**
 * 配对评估（SC-09 判定）：
 * - 基线证据缺失或配对不可比 ⇒ BLOCKED；
 * - 健康对照计量有效吞吐为 0 ⇒ 健康门禁 FAIL（保有率不可得，ratio=null）；
 * - 每个有效故障配对：保有率 < 90% ⇒ FAIL；任何非预期断连／502/503 或绝对门禁
 *   被突破 ⇒ FAIL；
 * - 仅当基线 manifest 有效、题组／身份／画像／计划／镜像与注入窗口全部精确可比
 *   且所有门禁通过时，才给出 formalPassLabel。
 */
export function evaluatePairedRun({ baseline = null, stress = [] } = {}) {
  const blockers = [];
  const failures = [];
  const pairs = [];

  if (baseline == null) {
    return {
      contract: SC09_LOAD_CONTRACT,
      verdict: "BLOCKED",
      formalPassLabel: false,
      reasons: ["missing baseline manifest"],
      blockers: ["missing baseline manifest"],
      failures: [],
      healthyGate: { ok: false, reasons: ["missing baseline manifest"], goodputPerMinute: null, ratioAvailable: false },
      pairs: []
    };
  }

  const baseCheck = validateManifest(baseline, { role: "baseline" });
  blockers.push(...baseCheck.problems.map((p) => `baseline: ${p}`));

  const stressList = (Array.isArray(stress) ? stress : [stress]).filter((item) => item != null);
  if (stressList.length === 0) blockers.push("no stress manifests provided");

  const stressEntries = stressList.map((manifest, index) => {
    const check = validateManifest(manifest, { role: "stress" });
    const entry = {
      index,
      manifest,
      check,
      comparable: false,
      pairProblems: [],
      receiptCheck: null
    };
    if (!check.ok) {
      blockers.push(...check.problems.map((p) => `stress[${index}]: ${p}`));
      return entry;
    }
    if (baseCheck.ok) {
      comparePairField(entry.pairProblems, "tier", baseline.tier, manifest.tier);
      comparePairField(entry.pairProblems, "mode", baseline.mode, manifest.mode);
      comparePairField(entry.pairProblems, "profile", baseline.profile, manifest.profile);
      comparePairField(entry.pairProblems, "candidateImageDigest", baseline.candidateImageDigest, manifest.candidateImageDigest);
      comparePairField(entry.pairProblems, "casesDigest", baseline.casesDigest, manifest.casesDigest);
      comparePairField(entry.pairProblems, "identitySetDigest", baseline.identitySetDigest, manifest.identitySetDigest);
      comparePairField(entry.pairProblems, "rosterTokenDigest", baseline.rosterTokenDigest, manifest.rosterTokenDigest);
      comparePairField(entry.pairProblems, "scheduleDigest", baseline.scheduleDigest, manifest.scheduleDigest);
      comparePairField(entry.pairProblems, "questionBankDigest", baseline.questionBankDigest, manifest.questionBankDigest);
      comparePairField(entry.pairProblems, "windowSeconds", baseline.windowSeconds, manifest.windowSeconds);
    }
    if (manifest.condition === HEALTHY_CONDITION) {
      entry.pairProblems.push("stress manifest condition must not be healthy");
    } else {
      entry.receiptCheck = validateInjectionReceipts({
        receipts: manifest.receipts,
        condition: manifest.condition,
        windowStartUtcMs: Date.parse(manifest.window.startUtc),
        windowEndUtcMs: Date.parse(manifest.window.endUtc)
      });
      entry.pairProblems.push(...entry.receiptCheck.problems);
    }
    if (manifest.loadPlanComplete !== true) {
      entry.pairProblems.push("stress load was not sent as planned (local generation misses or fewer sends than scheduled)");
    }
    if (entry.pairProblems.length > 0) {
      blockers.push(...entry.pairProblems.map((p) => `stress[${index}]: ${p}`));
    } else {
      entry.comparable = true;
    }
    return entry;
  });

  // 基线侧：零回执与按计划发出负载。
  if (baseCheck.ok) {
    if (Array.isArray(baseline.receipts) && baseline.receipts.length > 0) {
      blockers.push("baseline: healthy runs must not carry injection receipts");
    }
    if (baseline.loadPlanComplete !== true) {
      blockers.push("baseline: the load was not sent as planned (local generation misses or fewer sends than scheduled)");
    }
  }

  // 健康门禁。计量有效吞吐为 0 ⇒ FAIL 且保有率不可得。
  const healthyReasons = [];
  const healthyGoodput = Number.isFinite(baseline?.goodputPerMinute) ? baseline.goodputPerMinute : null;
  let ratioAvailable = true;
  if (baseCheck.ok) {
    if (healthyGoodput == null || healthyGoodput <= 0) {
      healthyReasons.push("measured healthy goodput is zero; the healthy gate fails and the retention ratio is unavailable");
      ratioAvailable = false;
    }
    if ((baseline.absoluteGate?.verdict ?? "BLOCKED") !== "PASS") {
      healthyReasons.push(`baseline absolute gate ${baseline.absoluteGate?.verdict ?? "BLOCKED"}: ${(baseline.absoluteGate?.reasons ?? []).join("; ")}`);
    }
    if ((baseline.counts?.disconnectsUnexpected ?? 0) > 0) {
      healthyReasons.push(`baseline: ${baseline.counts.disconnectsUnexpected} unexpected disconnect(s)`);
    }
    const baseUnexpected5xx = (baseline.counts?.http5xxUnexpected ?? 0)
      || ((baseline.counts?.http502 ?? 0) + (baseline.counts?.http503 ?? 0));
    if (baseUnexpected5xx > 0) healthyReasons.push(`baseline: ${baseUnexpected5xx} unexpected 502/503 response(s)`);
  }
  const healthyGate = {
    ok: baseCheck.ok && healthyReasons.length === 0,
    reasons: healthyReasons,
    goodputPerMinute: healthyGoodput,
    ratioAvailable
  };
  if (baseCheck.ok && healthyReasons.length > 0) failures.push(...healthyReasons.map((r) => `healthy gate: ${r}`));

  // 逐个故障配对判定。
  const healthySuccesses = baseline?.counts?.correctWithinBudget ?? 0;
  for (const entry of stressEntries) {
    const { manifest, index } = entry;
    if (!entry.check.ok) {
      pairs.push({ stressRunId: manifest?.runId ?? null, condition: manifest?.condition ?? null, verdict: "BLOCKED", comparable: false, reasons: entry.check.problems });
      continue;
    }
    if (!entry.comparable) {
      pairs.push({ stressRunId: manifest.runId, condition: manifest.condition, verdict: "BLOCKED", comparable: false, reasons: entry.pairProblems });
      continue;
    }
    const reasons = [];
    const stressGate = manifest.absoluteGate ?? { verdict: "BLOCKED", reasons: [] };
    if (stressGate.verdict !== "PASS") {
      reasons.push(`stress absolute gate ${stressGate.verdict}: ${(stressGate.reasons ?? []).join("; ")}`);
    }
    const unexpectedDisconnects = manifest.counts.disconnectsUnexpected ?? 0;
    const unexpected5xx = (manifest.counts.http5xxUnexpected ?? 0)
      || ((manifest.counts.http502 ?? 0) + (manifest.counts.http503 ?? 0));
    if (unexpectedDisconnects > 0) reasons.push(`${unexpectedDisconnects} unexpected disconnect(s)`);
    if (unexpected5xx > 0) reasons.push(`${unexpected5xx} unexpected 502/503 response(s)`);

    let ratio = null;
    let retentionOk = null;
    const stressGoodput = Number.isFinite(manifest.goodputPerMinute) ? manifest.goodputPerMinute : null;
    if (ratioAvailable && healthyGoodput > 0 && stressGoodput != null) {
      // 保有率按整数分子分母比较，避免浮点边界（窗口等长 ⇒ 吞吐比 == 计数比）。
      ratio = Math.round((stressGoodput / healthyGoodput) * 1e6) / 1e6;
      retentionOk = (manifest.counts.correctWithinBudget ?? 0) * RETENTION_RATIO_DEN
        >= healthySuccesses * RETENTION_RATIO_NUM;
      if (!retentionOk) {
        reasons.push(`stress goodput ${stressGoodput}/min is under 90% of healthy ${healthyGoodput}/min (ratio ${ratio})`);
      }
    } else if (!ratioAvailable) {
      reasons.push("retention ratio unavailable: healthy goodput gate failed");
    }

    const verdict = reasons.length ? "FAIL" : "PASS";
    failures.push(...reasons.map((r) => `stress ${manifest.condition}[${index}]: ${r}`));
    pairs.push({
      stressRunId: manifest.runId,
      condition: manifest.condition,
      verdict,
      comparable: true,
      reasons,
      injectionWindows: entry.receiptCheck?.normalized ?? [],
      goodput: {
        healthyPerMinute: healthyGoodput,
        stressPerMinute: stressGoodput,
        ratio,
        retentionOk
      },
      faults: {
        unexpectedDisconnects,
        unexpected5xx,
        plannedDisconnects: manifest.counts.disconnectsPlanned ?? 0,
        planned5xx: manifest.counts.http5xxPlanned ?? 0
      }
    });
  }

  const anyPairBlocked = pairs.some((pair) => pair.verdict === "BLOCKED");
  const anyPairFail = pairs.some((pair) => pair.verdict === "FAIL");
  let verdict;
  if (anyPairFail || failures.length > 0) verdict = "FAIL";
  else if (blockers.length > 0 || anyPairBlocked) verdict = "BLOCKED";
  else verdict = "PASS";
  const comparabilityOk = blockers.length === 0;

  return {
    contract: SC09_LOAD_CONTRACT,
    verdict,
    // 正式通过字样只在基线有效、题组／身份／画像／计划／镜像与注入窗口全部精确
    // 可比且全部门禁通过时出现。
    formalPassLabel: verdict === "PASS" && comparabilityOk && healthyGate.ok,
    reasons: [...blockers, ...failures],
    blockers,
    failures,
    healthyGate,
    pairs
  };
}
