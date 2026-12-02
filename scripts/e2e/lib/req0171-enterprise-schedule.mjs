/**
 * REQ-0171 T01 — 企业级 open-loop 到达调度器（纯计划生成 + 依赖注入执行环）。
 *
 * 到达模型：恰好 200 / 300 / 500 个 Agent 身份，每个 Agent 每 30_000ms 一次到达；
 * 首次偏移由 seed 哈希决定并铺满一个 30s 周期；同一 seed 产出完全相同的计划，
 * healthy / stress 两条腿共用同一份计划，便于成对对比。
 *
 * open-loop 语义：执行环保底按原始计划时刻派发，前一次请求再慢也不平移
 * 已排定的到达；本地派发晚于传入 graceMs 时记录 missed route，并按计划时
 * 记录的原始 deadline 保留在途任务（不等待完成、不取消、互不影响）。
 *
 * 本模块不写文件、不发网络请求、不改 MCP 客户端，也不做成对判定。
 */

export const AGENT_COUNT_CHOICES = Object.freeze([200, 300, 500]);
export const DEFAULT_AGENT_COUNT = 200;
export const ARRIVAL_INTERVAL_MS = 30_000;
export const DEFAULT_DURATION_MS = 10 * ARRIVAL_INTERVAL_MS;
export const DEFAULT_SEED = "req0171-t01-enterprise";
export const DEFAULT_GRACE_MS = 1_000;

function fnv1a32(input) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function mix32(value) {
  let hash = value >>> 0;
  hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d);
  hash = Math.imul(hash ^ (hash >>> 15), 0x846ca68b);
  return (hash ^ (hash >>> 16)) >>> 0;
}

export function buildAgentIdentities(agentCount = DEFAULT_AGENT_COUNT) {
  if (!AGENT_COUNT_CHOICES.includes(agentCount)) {
    throw new RangeError(
      `agentCount must be one of ${AGENT_COUNT_CHOICES.join("/")}, got ${agentCount}`
    );
  }
  const width = String(agentCount - 1).length;
  const identities = [];
  for (let index = 0; index < agentCount; index += 1) {
    identities.push(`agent-${String(index).padStart(width, "0")}`);
  }
  return identities;
}

export function firstOffsetForAgent(seed, agentId, intervalMs = ARRIVAL_INTERVAL_MS) {
  return mix32(fnv1a32(`${seed}|${agentId}`)) % intervalMs;
}

export function planEnterpriseArrivals(options = {}) {
  const {
    agentCount = DEFAULT_AGENT_COUNT,
    seed = DEFAULT_SEED,
    durationMs = DEFAULT_DURATION_MS,
    intervalMs = ARRIVAL_INTERVAL_MS,
    requestDeadlineMs = intervalMs
  } = options;
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    throw new RangeError(`durationMs must be a positive number, got ${durationMs}`);
  }
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
    throw new RangeError(`intervalMs must be a positive number, got ${intervalMs}`);
  }
  if (!Number.isFinite(requestDeadlineMs) || requestDeadlineMs <= 0) {
    throw new RangeError(
      `requestDeadlineMs must be a positive number, got ${requestDeadlineMs}`
    );
  }
  const agents = buildAgentIdentities(agentCount);
  const arrivals = [];
  for (const agentId of agents) {
    const first = firstOffsetForAgent(seed, agentId, intervalMs);
    for (let offsetMs = first, seq = 0; offsetMs < durationMs; offsetMs += intervalMs, seq += 1) {
      arrivals.push({
        id: `${agentId}#${seq}`,
        agentId,
        seq,
        offsetMs,
        deadlineMs: offsetMs + requestDeadlineMs,
        route: `open-loop/${agentId}`
      });
    }
  }
  arrivals.sort(
    (left, right) =>
      left.offsetMs - right.offsetMs ||
      (left.agentId < right.agentId ? -1 : left.agentId > right.agentId ? 1 : 0) ||
      left.seq - right.seq
  );
  return { seed, agentCount, intervalMs, durationMs, requestDeadlineMs, agents, arrivals };
}

export function planHealthyStressPair(options = {}) {
  return {
    healthy: planEnterpriseArrivals(options),
    stress: planEnterpriseArrivals(options)
  };
}

export async function runEnterpriseSchedule(plan, deps = {}) {
  const { now, sleep, execute, onMissedRoute } = deps;
  const graceMs = deps.graceMs ?? DEFAULT_GRACE_MS;
  if (typeof now !== "function" || typeof sleep !== "function" || typeof execute !== "function") {
    throw new TypeError("runEnterpriseSchedule requires injectable now(), sleep() and execute()");
  }
  if (!Number.isFinite(graceMs) || graceMs < 0) {
    throw new RangeError(`graceMs must be a non-negative number, got ${graceMs}`);
  }
  const startedAtMs = now();
  const missedRoutes = [];
  const tasks = [];
  for (const arrival of plan.arrivals) {
    const targetAtMs = startedAtMs + arrival.offsetMs;
    const waitMs = targetAtMs - now();
    if (waitMs > 0) {
      await sleep(waitMs);
    }
    const dispatchedAtMs = now();
    const latenessMs = dispatchedAtMs - targetAtMs;
    const originalDeadlineMs = startedAtMs + arrival.deadlineMs;
    const task = {
      id: arrival.id,
      agentId: arrival.agentId,
      route: arrival.route,
      seq: arrival.seq,
      offsetMs: arrival.offsetMs,
      originalDeadlineMs,
      dispatchedAtMs,
      latenessMs,
      overdue: latenessMs > graceMs,
      settled: false,
      errored: false,
      error: null,
      settledAtMs: null,
      settledAfterDeadline: false,
      promise: null
    };
    if (task.overdue) {
      const missed = {
        id: task.id,
        agentId: task.agentId,
        route: task.route,
        seq: task.seq,
        offsetMs: task.offsetMs,
        targetAtMs,
        dispatchedAtMs,
        latenessMs,
        graceMs,
        originalDeadlineMs
      };
      missedRoutes.push(missed);
      if (typeof onMissedRoute === "function") {
        onMissedRoute(missed, arrival);
      }
    }
    let outcome;
    try {
      outcome = execute({ arrival, task, startedAtMs });
    } catch (error) {
      outcome = Promise.reject(error);
    }
    task.promise = Promise.resolve(outcome).then(
      () => {
        task.settled = true;
        task.settledAtMs = now();
        task.settledAfterDeadline = task.settledAtMs > task.originalDeadlineMs;
      },
      (error) => {
        task.settled = true;
        task.errored = true;
        task.error = error;
        task.settledAtMs = now();
        task.settledAfterDeadline = task.settledAtMs > task.originalDeadlineMs;
      }
    );
    tasks.push(task);
  }
  return {
    startedAtMs,
    finishedAtMs: now(),
    planned: plan.arrivals.length,
    dispatched: tasks.length,
    overdue: missedRoutes.length,
    missedRoutes,
    tasks
  };
}
