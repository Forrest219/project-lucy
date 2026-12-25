#!/usr/bin/env node
/**
 * process-continuity-gate.mjs — UAT 进程连续性硬门禁（REQ-0317 §3.1）。
 *
 * HTTP 权威入口：GET /api/admin/diagnostics/runtime-summary 与
 * GET /api/admin/diagnostics/causal。容器黑盒入口：
 * /data/lucy/.ktx-ui/runtime-heartbeat.json、runtime-heartbeat.prev.json、
 * causal-diagnostics.jsonl。诊断缺失一律 fail-closed。
 */
import { execFileSync } from "node:child_process";

const HEARTBEAT_PATH = "/data/lucy/.ktx-ui/runtime-heartbeat.json";
const PREV_HEARTBEAT_PATH = "/data/lucy/.ktx-ui/runtime-heartbeat.prev.json";
const CAUSAL_PATH = "/data/lucy/.ktx-ui/causal-diagnostics.jsonl";
const PREV_HEARTBEAT_GRACE_MS = 5_000;

function nonEmptyId(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function parseServerNowMs(until) {
  if (typeof until !== "string" || !until.trim()) return null;
  const ms = Date.parse(until);
  return Number.isFinite(ms) ? ms : null;
}

function parseDetectedAtMs(lastUncleanExit) {
  const raw = lastUncleanExit && typeof lastUncleanExit === "object" ? lastUncleanExit.detectedAt : null;
  if (typeof raw !== "string" || !raw.trim()) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

function entryTsMs(entry) {
  if (!entry || typeof entry !== "object") return null;
  if (typeof entry.tsMs === "number" && Number.isFinite(entry.tsMs)) return entry.tsMs;
  if (typeof entry.ts === "string") {
    const parsed = Date.parse(entry.ts);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

async function probeJson(fetchFn, url, init, timeoutMs) {
  try {
    const res = await fetchFn(url, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: res.status, json, error: null };
  } catch (err) {
    return {
      status: 0,
      json: null,
      error: err instanceof Error ? err.message.slice(0, 160) : String(err).slice(0, 160),
    };
  }
}

/**
 * 窗口权威起点：优先 before.serverNowMs；仅当缺失时回退宿主机 sinceMs-1000。
 * 禁止 Math.min(sinceMs, serverNowMs) 混用两套时钟。
 */
export function resolveEffectiveSinceMs(before, sinceMs) {
  if (before && Number.isFinite(before.serverNowMs)) return before.serverNowMs;
  const host = Number.isFinite(sinceMs) ? sinceMs : (Number.isFinite(before?.sinceMs) ? before.sinceMs : Date.now());
  return Math.max(0, host - 1000);
}

export async function captureProcessContinuityHttp({
  baseUrl,
  cookie,
  sinceMs,
  timeoutMs = 8_000,
  fetchFn = globalThis.fetch,
} = {}) {
  const root = String(baseUrl || "").replace(/\/+$/, "");
  const safeSince = Number.isFinite(sinceMs) ? sinceMs : 0;
  const headers = cookie ? { cookie } : {};
  const [summaryRes, causalRes] = await Promise.all([
    probeJson(fetchFn, `${root}/api/admin/diagnostics/runtime-summary?hours=1`, { method: "GET", headers }, timeoutMs),
    probeJson(
      fetchFn,
      `${root}/api/admin/diagnostics/causal?kind=unclean_exit_detected&sinceMs=${encodeURIComponent(String(safeSince))}&limit=50`,
      { method: "GET", headers },
      timeoutMs,
    ),
  ]);

  const summaryData = summaryRes.status === 200 && summaryRes.json?.data && typeof summaryRes.json.data === "object"
    ? summaryRes.json.data
    : null;
  const processRunId = nonEmptyId(summaryData?.processRunId);
  const serverNowMs = parseServerNowMs(summaryData?.window?.until);
  const lastUncleanExit = summaryData?.lastUncleanExit && typeof summaryData.lastUncleanExit === "object"
    ? summaryData.lastUncleanExit
    : null;

  let uncleanExitCount = null;
  let totalMatched = null;
  const causalData = causalRes.status === 200 && causalRes.json?.data && typeof causalRes.json.data === "object"
    ? causalRes.json.data
    : null;
  if (summaryRes.status === 200 && causalRes.status === 200 && Array.isArray(causalData?.entries)) {
    const filtered = causalData.entries.filter((entry) => {
      const ts = entryTsMs(entry);
      return ts === null ? true : ts >= safeSince;
    });
    const matched = Number(causalData.totalMatched);
    totalMatched = Number.isFinite(matched) ? matched : 0;
    uncleanExitCount = Math.max(filtered.length, Number.isFinite(matched) ? matched : 0);
  }

  return {
    channel: "http",
    processRunId,
    serverNowMs,
    startedAt: typeof summaryData?.startedAt === "string" ? summaryData.startedAt : null,
    uptimeS: typeof summaryData?.uptimeS === "number" ? summaryData.uptimeS : null,
    lastUncleanExit,
    lastUncleanExitDetectedAt: parseDetectedAtMs(lastUncleanExit),
    uncleanExitCount,
    totalMatched,
    summaryStatus: summaryRes.status,
    causalStatus: causalRes.status,
    sinceMs: safeSince,
    prevHeartbeatUnclean: false,
    error: summaryRes.error || causalRes.error || null,
  };
}

function defaultContainerRead(containerName, filePath) {
  try {
    const stdout = execFileSync(
      "docker",
      ["exec", containerName, "cat", filePath],
      { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
    );
    return stdout;
  } catch (err) {
    const wrapped = new Error(err instanceof Error ? err.message : String(err));
    const stderr = typeof err?.stderr === "string" ? err.stderr : "";
    if (/No such file|ENOENT/i.test(stderr) || /No such file|ENOENT/i.test(wrapped.message)) {
      wrapped.code = "ENOENT";
    } else if (/Permission denied|EACCES/i.test(stderr) || /Permission denied|EACCES/i.test(wrapped.message)) {
      wrapped.code = "EACCES";
    } else {
      wrapped.code = err?.code || "EIO";
    }
    throw wrapped;
  }
}

async function readContainerFile(containerName, filePath, deps) {
  if (typeof deps.readFile === "function") {
    return deps.readFile(filePath, containerName);
  }
  return defaultContainerRead(containerName, filePath);
}

function parseJsonObject(text) {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

export async function captureProcessContinuityContainer(containerName, sinceMs, deps = {}) {
  const safeSince = Number.isFinite(sinceMs) ? sinceMs : 0;
  const nowMs = typeof deps.now === "function" ? deps.now() : Date.now();
  const result = {
    channel: "container",
    processRunId: null,
    serverNowMs: nowMs,
    startedAt: null,
    uptimeS: null,
    lastUncleanExit: null,
    lastUncleanExitDetectedAt: null,
    uncleanExitCount: null,
    causalFileState: null,
    causalParseErrors: 0,
    prevHeartbeatUnclean: false,
    sinceMs: safeSince,
    pid: null,
    error: null,
  };

  let heartbeat = null;
  let heartbeatOk = false;
  try {
    const raw = await readContainerFile(containerName, HEARTBEAT_PATH, deps);
    heartbeat = parseJsonObject(raw);
    const runId = nonEmptyId(heartbeat?.processRunId);
    if (heartbeat && runId) {
      heartbeatOk = true;
      result.processRunId = runId;
      result.startedAt = typeof heartbeat.startedAt === "string" ? heartbeat.startedAt : null;
      result.pid = Number.isInteger(heartbeat.pid) ? heartbeat.pid : null;
    }
  } catch (err) {
    result.error = err instanceof Error ? err.message.slice(0, 160) : String(err).slice(0, 160);
    heartbeatOk = false;
  }

  let causalText = null;
  let causalEnoent = false;
  try {
    causalText = await readContainerFile(containerName, CAUSAL_PATH, deps);
    result.causalFileState = "ok";
  } catch (err) {
    if (err?.code === "ENOENT") {
      causalEnoent = true;
      result.causalFileState = heartbeatOk ? "enoent" : "enoent_without_heartbeat";
    } else {
      result.causalFileState = "read_error";
      result.error = err instanceof Error ? err.message.slice(0, 160) : String(err).slice(0, 160);
      result.uncleanExitCount = null;
    }
  }

  if (result.causalFileState === "ok") {
    const lines = String(causalText || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    let parseErrors = 0;
    let matched = 0;
    let latestUnclean = null;
    for (const line of lines) {
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        parseErrors += 1;
        continue;
      }
      if (entry?.kind !== "unclean_exit_detected") continue;
      const ts = entryTsMs(entry);
      if (ts !== null && ts >= safeSince) {
        matched += 1;
        if (!latestUnclean || (entryTsMs(latestUnclean) ?? 0) <= ts) latestUnclean = entry;
      }
    }
    result.causalParseErrors = parseErrors;
    if (parseErrors > 0) {
      result.uncleanExitCount = null;
    } else {
      result.uncleanExitCount = matched;
      if (latestUnclean) {
        const detectedAt = typeof latestUnclean.ts === "string"
          ? latestUnclean.ts
          : new Date(entryTsMs(latestUnclean)).toISOString();
        result.lastUncleanExit = { detectedAt, processRunId: latestUnclean.processRunId ?? null };
        result.lastUncleanExitDetectedAt = entryTsMs(latestUnclean);
      }
    }
  } else if (causalEnoent && heartbeatOk) {
    result.uncleanExitCount = 0;
  } else if (causalEnoent && !heartbeatOk) {
    result.uncleanExitCount = null;
  }

  try {
    const prevRaw = await readContainerFile(containerName, PREV_HEARTBEAT_PATH, deps);
    const prev = parseJsonObject(prevRaw);
    const prevUpdated = Date.parse(prev?.updatedAt);
    const prevRunId = nonEmptyId(prev?.processRunId);
    if (
      prev &&
      prev.cleanExit !== true &&
      Number.isFinite(prevUpdated) &&
      prevUpdated >= safeSince - PREV_HEARTBEAT_GRACE_MS &&
      prevRunId &&
      result.processRunId &&
      prevRunId !== result.processRunId
    ) {
      result.prevHeartbeatUnclean = true;
    }
  } catch (err) {
    if (err?.code !== "ENOENT") {
      // prev 文件读错不单独作为唯一判据；当前心跳无效时已 fail-closed。
    }
  }

  return result;
}

function rule(name, detail) {
  return { rule: name, detail };
}

export function evaluateProcessContinuity(before, after, options = {}) {
  const allowPreexistingUnclean = options.allowPreexistingUnclean === true;
  const effectiveSinceMs = Number.isFinite(options.sinceMs)
    ? options.sinceMs
    : resolveEffectiveSinceMs(before, before?.sinceMs);
  const violations = [];

  const beforeId = nonEmptyId(before?.processRunId);
  const afterId = nonEmptyId(after?.processRunId);
  if (!beforeId) violations.push(rule("process_run_id_missing_before", "before.processRunId missing"));
  if (!afterId) violations.push(rule("process_run_id_missing_after", "after.processRunId missing"));
  if (beforeId && afterId && beforeId !== afterId) {
    violations.push(rule("process_run_id_changed", `${beforeId} -> ${afterId}`));
  }

  const beforeCount = before?.uncleanExitCount;
  const afterCount = after?.uncleanExitCount;
  if (beforeCount === null || beforeCount === undefined || afterCount === null || afterCount === undefined) {
    violations.push(rule("unclean_exit_unverified", "uncleanExitCount unverified"));
  }
  if (!allowPreexistingUnclean && Number.isFinite(beforeCount) && beforeCount > 0) {
    violations.push(rule("unclean_exit_detected_before_window", `before.uncleanExitCount=${beforeCount}`));
  }

  const beforeDetectedAtMs = parseDetectedAtMs(before?.lastUncleanExit);
  const afterDetectedAtMs = parseDetectedAtMs(after?.lastUncleanExit)
    ?? (Number.isFinite(after?.lastUncleanExitDetectedAt) ? after.lastUncleanExitDetectedAt : null);

  let uncleanDetected = false;
  if (Number.isFinite(afterCount) && afterCount > 0) {
    if (!allowPreexistingUnclean) {
      uncleanDetected = true;
    } else {
      const beforeN = Number.isFinite(beforeCount) ? beforeCount : 0;
      if (afterCount > beforeN) uncleanDetected = true;
      if (afterDetectedAtMs !== null && (beforeDetectedAtMs === null || afterDetectedAtMs > beforeDetectedAtMs)) {
        uncleanDetected = true;
      }
    }
  }
  if (afterDetectedAtMs !== null && afterDetectedAtMs >= effectiveSinceMs) {
    if (!allowPreexistingUnclean) {
      uncleanDetected = true;
    } else if (beforeDetectedAtMs === null || afterDetectedAtMs > beforeDetectedAtMs) {
      uncleanDetected = true;
    }
  }
  if (after?.prevHeartbeatUnclean === true) uncleanDetected = true;
  if (uncleanDetected) {
    violations.push(rule("unclean_exit_detected", `after.uncleanExitCount=${afterCount}`));
  }

  const pass = violations.length === 0;
  return {
    pass,
    verdict: pass ? "PASS" : "FAIL",
    violations,
    detail: {
      processRunIdBefore: beforeId,
      processRunIdAfter: afterId,
      uncleanExitCount: afterCount ?? null,
      lastUncleanExit: after?.lastUncleanExit ?? null,
      effectiveSinceMs,
    },
  };
}
