/**
 * process-continuity-gate.mjs — 共享的 UAT 进程连续性硬门禁助手。
 *
 * 解决错题 2026-12-25：容器内 supervisor 拉起 Node 进程时，Docker `RestartCount`
 * 与 `State.StartedAt` 保持不变，单靠 `docker inspect` 会漏检 OOM / 未捕获异常重启。
 *
 * 两条硬红线（缺一不可，缺失数据时 fail-closed）：
 * 1. `processRunId` 前后恒定（非空字符串且 `before.processRunId === after.processRunId`）
 * 2. 测试窗口内 `unclean_exit_detected === 0`
 *
 * 支持两条采集通道：
 * - HTTP：管理面诊断端点（`runtime-summary` + `causal`），窗口起点优先采用服务端时钟。
 * - Container：容器内黑盒文件（`runtime-heartbeat.json` / `.prev.json` / `causal-diagnostics.jsonl`）。
 */
import { execFileSync } from "node:child_process";

export const DEFAULT_CONTAINER_BLACKBOX_DIR = "/data/lucy/.ktx-ui";

function normalizeRunId(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function parseTimestampMs(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

/**
 * 计算连续性校验窗口的权威起点（纯服务端时钟锚定）：
 * - 优先使用 `before.serverNowMs`（与 `causal-diagnostics.jsonl` 的 `tsMs` 同源）；
 * - 仅当 `before.serverNowMs === null` 时回退宿主机 `Math.max(0, fallbackSinceMs - 1000)`。
 * 严禁使用 `Math.min(sinceMs, serverNowMs)` 混用两套时钟。
 */
export function resolveEffectiveSinceMs(before, fallbackSinceMs) {
  if (before && typeof before.serverNowMs === "number" && Number.isFinite(before.serverNowMs)) {
    return before.serverNowMs;
  }
  if (typeof fallbackSinceMs === "number" && Number.isFinite(fallbackSinceMs)) {
    return Math.max(0, fallbackSinceMs - 1000);
  }
  return null;
}

function parseServerNowMs(summaryJson) {
  const until = summaryJson?.data?.window?.until;
  if (typeof until === "number" && Number.isFinite(until)) return until;
  if (typeof until === "string" && until.trim()) {
    const ms = Date.parse(until);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

/**
 * 通过管理面 HTTP 诊断端点采集当前进程标识与窗口内 `unclean_exit_detected` 计数。
 * 依赖 `GET /api/admin/diagnostics/runtime-summary?hours=1`（轻量无重活 permit）
 * 与 `GET /api/admin/diagnostics/causal?kind=unclean_exit_detected&sinceMs=...`。
 */
export async function captureProcessContinuityHttp({
  baseUrl,
  cookie,
  sinceMs,
  timeoutMs = 10_000,
  fetchFn = globalThis.fetch,
}) {
  const root = String(baseUrl || "").replace(/\/+$/, "");
  const headers = cookie ? { cookie } : {};
  const init = () => ({ method: "GET", headers, signal: AbortSignal.timeout(timeoutMs) });
  const safeSince = Number.isFinite(Number(sinceMs)) ? Math.max(0, Math.floor(Number(sinceMs))) : 0;

  const [summaryRes, causalRes] = await Promise.all([
    fetchFn(`${root}/api/admin/diagnostics/runtime-summary?hours=1`, init()).catch((err) => ({
      status: 0,
      text: async () => "",
      error: err instanceof Error ? err.message : String(err),
    })),
    fetchFn(
      `${root}/api/admin/diagnostics/causal?kind=unclean_exit_detected&sinceMs=${safeSince}&limit=50`,
      init(),
    ).catch((err) => ({
      status: 0,
      text: async () => "",
      error: err instanceof Error ? err.message : String(err),
    })),
  ]);

  let summaryJson = null;
  if (summaryRes.status === 200) {
    try {
      summaryJson = JSON.parse(await summaryRes.text());
    } catch {
      summaryJson = null;
    }
  }
  let causalJson = null;
  if (causalRes.status === 200) {
    try {
      causalJson = JSON.parse(await causalRes.text());
    } catch {
      causalJson = null;
    }
  }

  const processRunId = normalizeRunId(summaryJson?.data?.processRunId);
  const serverNowMs = parseServerNowMs(summaryJson);
  const startedAt = typeof summaryJson?.data?.startedAt === "string" ? summaryJson.data.startedAt : null;
  const uptimeS = typeof summaryJson?.data?.uptimeS === "number" ? summaryJson.data.uptimeS : null;
  const lastUncleanExit = summaryJson?.data?.lastUncleanExit ?? null;

  const rawEntries = causalJson?.data?.entries;
  const hasCausalEntries = causalRes.status === 200 && Array.isArray(rawEntries);
  let uncleanExitEntries = null;
  let uncleanExitCount = null;
  if (hasCausalEntries) {
    uncleanExitEntries = rawEntries.filter((e) => e && e.kind === "unclean_exit_detected");
    const totalMatched = causalJson?.data?.totalMatched;
    uncleanExitCount = Math.max(
      uncleanExitEntries.length,
      Number.isFinite(totalMatched) ? totalMatched : 0,
    );
  }

  return {
    source: "http",
    capturedAt: new Date().toISOString(),
    sinceMs: safeSince,
    summaryStatus: summaryRes.status,
    causalStatus: causalRes.status,
    processRunId,
    serverNowMs,
    startedAt,
    uptimeS,
    lastUncleanExit,
    uncleanExitCount,
    uncleanExits: uncleanExitEntries === null ? [] : uncleanExitEntries.slice(0, 5),
  };
}

function containerScript({ dir, safeSince }) {
  return `
const fs = require("node:fs");
const dir = ${JSON.stringify(dir)};
const safeSince = ${JSON.stringify(safeSince)};
let hb = null;
let hbValid = false;
try {
  const parsed = JSON.parse(fs.readFileSync(dir + "/runtime-heartbeat.json", "utf8"));
  if (parsed && typeof parsed === "object") {
    hb = parsed;
    if (typeof parsed.processRunId === "string" && parsed.processRunId.trim()) hbValid = true;
  }
} catch {}
const processRunId = hbValid ? String(hb.processRunId).trim() : null;

let causalFileState = "ok";
let causalParseErrors = 0;
let unclean = [];
try {
  const text = fs.readFileSync(dir + "/causal-diagnostics.jsonl", "utf8");
  for (const line of text.split("\\n")) {
    if (!line.trim()) continue;
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      causalParseErrors += 1;
      continue;
    }
    if (!e || typeof e !== "object") {
      causalParseErrors += 1;
      continue;
    }
    const ts = typeof e.tsMs === "number" ? e.tsMs : Date.parse(e.ts);
    if (e.kind === "unclean_exit_detected" && Number.isFinite(ts) && ts >= safeSince) {
      unclean.push(e);
    }
  }
} catch (err) {
  if (err && err.code === "ENOENT") {
    causalFileState = hbValid ? "enoent" : "enoent_unverified";
  } else {
    causalFileState = "read_error";
  }
}

let uncleanExitCount = null;
if (causalFileState === "ok") {
  uncleanExitCount = causalParseErrors > 0 ? null : unclean.length;
} else if (causalFileState === "enoent") {
  uncleanExitCount = 0;
} else {
  uncleanExitCount = null;
}

let prevHeartbeatUnclean = false;
try {
  const prev = JSON.parse(fs.readFileSync(dir + "/runtime-heartbeat.prev.json", "utf8"));
  if (prev && typeof prev === "object" && prev.cleanExit !== true) {
    const updatedMs = Date.parse(prev.updatedAt);
    const prevRunId = typeof prev.processRunId === "string" && prev.processRunId.trim() ? prev.processRunId.trim() : null;
    if (Number.isFinite(updatedMs) && updatedMs >= safeSince - 5000 && prevRunId !== processRunId) {
      prevHeartbeatUnclean = true;
    }
  }
} catch {}

console.log(JSON.stringify({
  processRunId,
  serverNowMs: Date.now(),
  startedAt: typeof hb === "object" && hb && typeof hb.startedAt === "string" ? hb.startedAt : null,
  uptimeS: typeof hb === "object" && hb && typeof hb.uptimeS === "number" ? hb.uptimeS : null,
  uncleanExitCount,
  causalFileState,
  causalParseErrors,
  prevHeartbeatUnclean,
  uncleanExits: unclean.slice(-5),
}));
`;
}

/**
 * 通过容器内黑盒文件采集进程连续性（适用于无管理员会话的脚本）。
 * 读取 `/data/lucy/.ktx-ui/runtime-heartbeat.json`、
 * `runtime-heartbeat.prev.json` 与 `causal-diagnostics.jsonl`。
 */
export function captureProcessContinuityContainer(containerName, sinceMs, options = {}) {
  const safeSince = Number.isFinite(Number(sinceMs)) ? Math.max(0, Math.floor(Number(sinceMs))) : 0;
  const execFn = options.execFn ?? execFileSync;
  const dir = options.dir ?? DEFAULT_CONTAINER_BLACKBOX_DIR;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const script = containerScript({ dir, safeSince });
  const base = {
    source: "container",
    capturedAt: new Date().toISOString(),
    sinceMs: safeSince,
  };

  let raw;
  try {
    raw = execFn("docker", ["exec", containerName, "node", "-e", script], {
      encoding: "utf8",
      timeout: timeoutMs,
    });
  } catch (err) {
    return {
      ...base,
      serverNowMs: null,
      processRunId: null,
      startedAt: null,
      uptimeS: null,
      uncleanExitCount: null,
      causalFileState: "exec_error",
      causalParseErrors: 0,
      prevHeartbeatUnclean: false,
      uncleanExits: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(String(raw).trim());
  } catch {
    parsed = null;
  }
  if (!parsed || typeof parsed !== "object") {
    return {
      ...base,
      serverNowMs: null,
      processRunId: null,
      startedAt: null,
      uptimeS: null,
      uncleanExitCount: null,
      causalFileState: "parse_error",
      causalParseErrors: 0,
      prevHeartbeatUnclean: false,
      uncleanExits: [],
    };
  }

  return {
    ...base,
    serverNowMs: typeof parsed.serverNowMs === "number" && Number.isFinite(parsed.serverNowMs) ? parsed.serverNowMs : null,
    processRunId: normalizeRunId(parsed.processRunId),
    startedAt: typeof parsed.startedAt === "string" ? parsed.startedAt : null,
    uptimeS: typeof parsed.uptimeS === "number" ? parsed.uptimeS : null,
    uncleanExitCount:
      typeof parsed.uncleanExitCount === "number" && Number.isFinite(parsed.uncleanExitCount)
        ? parsed.uncleanExitCount
        : null,
    causalFileState: typeof parsed.causalFileState === "string" ? parsed.causalFileState : "unknown",
    causalParseErrors:
      typeof parsed.causalParseErrors === "number" && Number.isFinite(parsed.causalParseErrors)
        ? parsed.causalParseErrors
        : 0,
    prevHeartbeatUnclean: parsed.prevHeartbeatUnclean === true,
    uncleanExits: Array.isArray(parsed.uncleanExits) ? parsed.uncleanExits : [],
  };
}

/**
 * 评估前后两次进程连续性快照，实现全部 6 条硬红线（缺一不可，缺失数据时 fail-closed）：
 * 1. process_run_id_missing_before
 * 2. process_run_id_missing_after
 * 3. process_run_id_changed
 * 4. unclean_exit_unverified
 * 5. unclean_exit_detected_before_window
 * 6. unclean_exit_detected
 */
export function evaluateProcessContinuity(before, after, options = {}) {
  const allowPreexistingUnclean = options.allowPreexistingUnclean === true;
  const violations = [];
  const beforeId = normalizeRunId(before?.processRunId);
  const afterId = normalizeRunId(after?.processRunId);

  if (!beforeId) {
    violations.push({
      rule: "process_run_id_missing_before",
      detail: `跑前未采到 processRunId（summaryStatus=${before?.summaryStatus ?? "n/a"}）`,
    });
  }
  if (!afterId) {
    violations.push({
      rule: "process_run_id_missing_after",
      detail: `跑后未采到 processRunId（summaryStatus=${after?.summaryStatus ?? "n/a"}）`,
    });
  }
  if (beforeId && afterId && beforeId !== afterId) {
    violations.push({
      rule: "process_run_id_changed",
      detail: `进程在测试窗口内发生重启：processRunId ${beforeId} -> ${afterId}`,
    });
  }

  const beforeCount =
    typeof before?.uncleanExitCount === "number" && Number.isFinite(before.uncleanExitCount)
      ? before.uncleanExitCount
      : null;
  const afterCount =
    typeof after?.uncleanExitCount === "number" && Number.isFinite(after.uncleanExitCount)
      ? after.uncleanExitCount
      : null;
  const beforeParseErrors =
    typeof before?.causalParseErrors === "number" && before.causalParseErrors > 0
      ? before.causalParseErrors
      : 0;
  const afterParseErrors =
    typeof after?.causalParseErrors === "number" && after.causalParseErrors > 0
      ? after.causalParseErrors
      : 0;

  if (beforeCount === null || afterCount === null || beforeParseErrors > 0 || afterParseErrors > 0) {
    violations.push({
      rule: "unclean_exit_unverified",
      detail: `未能核验 unclean_exit_detected（before=${beforeCount} after=${afterCount} causalStatus=${after?.causalStatus ?? "n/a"} parseErrors=${beforeParseErrors}/${afterParseErrors}）`,
    });
  }

  if (!allowPreexistingUnclean && beforeCount !== null && beforeCount > 0) {
    violations.push({
      rule: "unclean_exit_detected_before_window",
      detail: `跑前基线已存在 ${beforeCount} 次 unclean_exit_detected，拒绝在已污染基线上判绿`,
    });
  }

  const fallbackSince =
    typeof options.sinceMs === "number"
      ? options.sinceMs
      : typeof before?.sinceMs === "number"
        ? before.sinceMs
        : null;
  const effectiveSinceMs = resolveEffectiveSinceMs(before, fallbackSince);
  const afterDetectedRaw = after?.lastUncleanExit?.detectedAt ?? after?.lastUncleanExitDetectedAt ?? null;
  const beforeDetectedRaw = before?.lastUncleanExit?.detectedAt ?? before?.lastUncleanExitDetectedAt ?? null;
  const afterDetectedMs = parseTimestampMs(afterDetectedRaw);
  const beforeDetectedMs = parseTimestampMs(beforeDetectedRaw);
  const preexistingBaseline = allowPreexistingUnclean && beforeCount !== null && beforeCount > 0;
  const reasons = [];

  if (afterCount !== null && afterCount > 0) {
    if (preexistingBaseline) {
      const countIncreased = afterCount > beforeCount;
      const newerDetected =
        afterDetectedMs !== null &&
        (beforeDetectedMs === null
          ? effectiveSinceMs !== null
            ? afterDetectedMs >= effectiveSinceMs
            : true
          : afterDetectedMs > beforeDetectedMs);
      if (countIncreased || newerDetected) {
        reasons.push(
          `跑后 unclean_exit_detected 计数 ${afterCount} 超过基线 ${beforeCount}${newerDetected ? ` 或出现新的 detectedAt=${afterDetectedRaw}` : ""}`,
        );
      }
    } else {
      reasons.push(`测试窗口内检测到 ${afterCount} 次 unclean_exit_detected`);
    }
  }

  if (afterDetectedMs !== null && effectiveSinceMs !== null && afterDetectedMs >= effectiveSinceMs) {
    if (preexistingBaseline) {
      if (beforeDetectedMs === null || afterDetectedMs > beforeDetectedMs) {
        reasons.push(`runtime-summary 报告窗口内存在 lastUncleanExit（detectedAt=${afterDetectedRaw} >= since=${effectiveSinceMs}）`);
      }
    } else {
      reasons.push(`runtime-summary 报告窗口内存在 lastUncleanExit（detectedAt=${afterDetectedRaw} >= since=${effectiveSinceMs}）`);
    }
  }

  if (after?.prevHeartbeatUnclean === true) {
    reasons.push("容器 runtime-heartbeat.prev.json 表明上一个进程非干净退出（5s 心跳兜底）");
  }

  if (reasons.length > 0) {
    violations.push({ rule: "unclean_exit_detected", detail: reasons.join("；") });
  }

  return {
    pass: violations.length === 0,
    verdict: violations.length === 0 ? "PASS" : "FAIL",
    violations,
    detail: {
      processRunIdBefore: beforeId,
      processRunIdAfter: afterId,
      uncleanExitCount: afterCount,
      lastUncleanExit: after?.lastUncleanExit ?? null,
      effectiveSinceMs,
    },
  };
}
