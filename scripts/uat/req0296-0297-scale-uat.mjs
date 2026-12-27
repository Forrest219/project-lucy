#!/usr/bin/env node
/**
 * REQ-0296 AAGC-04 scale arm: concurrent `GET /api/admin/audit?includeSummary=1`
 * against a ~1M-row audit.sqlite while `/api/livez` is probed every 200ms.
 *
 * 2026-12-25 修复（见 docs/lessons/2026-12-25-uat-greenwash-503-backpressure-and-missing-process-runid-gate.md）：
 * - 禁止 `!== 502` 洗绿：要求所有审计请求 100% 返回 200（任何 503/5xx/4xx/status=0 均硬失败）。
 * - 默认可用性压测（UAT_CACHE_BUST=0）采用双缓冲分钟桶 Epoch 轮换预热：t=0s 单路串行预热 anchor_0，
 *   每 20s 单路递增 epoch 预热新缓存键 `anchor_0 - epoch * 60_000` 全部窗口后原子切换 activeAnchorMs，
 *   避开服务端 30s 固定 TTL（非滑动）到期惊群，使冷未命中并发严格 = 1。
 * - 显式 UAT_CACHE_BUST=1 关闭预热并启用毫秒级抖动时间窗，刻意复现 503 且脚本如实 FAIL（exit 1）。
 * - 进程连续性不再仅靠 docker inspect：强制断言 `processRunId` 前后恒定且窗口内 `unclean_exit_detected == 0`。
 * - FAIL 时以非 0 退出码退出。
 *
 * Env: UAT_WEB, UAT_CONTAINER, UAT_OUT (fallback .owner-password),
 *      LUCY_DEMO_ADMIN_ID / LUCY_DEMO_ADMIN_PASSWORD / LUCY_DEMO_LOGIN_FILE,
 *      UAT_DURATION_MS (60000), UAT_CONCURRENCY (4; cache-bust 8),
 *      UAT_TRACE=1 (UI trace path `traceSchema=1`), UAT_WINDOWS (24h,7d,30d),
 *      UAT_CACHE_BUST=1 (opt-in millisecond-jitter cache-busting; default 0 = epoch-rotated warmup).
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import {
  captureProcessContinuityHttp,
  evaluateProcessContinuity,
  resolveEffectiveSinceMs,
} from "./lib/process-continuity-gate.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (xs, p) => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};
const byStatus = (xs) => xs.reduce((acc, x) => ({ ...acc, [x.status]: (acc[x.status] ?? 0) + 1 }), {});

export function computeEpochAnchorMs(anchor0Ms, epoch) {
  return anchor0Ms - epoch * 60_000;
}

export function createEpochRotationState(anchor0Ms) {
  return { anchor0Ms, epoch: 0, activeAnchorMs: anchor0Ms, activeFirstWarmedAtMs: null };
}

/** 单路串行预热某个 Epoch 锚点的全部目标窗口；任一非 200 或中途停止即记录失败/判定未完成。 */
export async function warmupAllWindows({
  epoch,
  anchorMs,
  windows,
  callSummary,
  onFailure = () => {},
  shouldStop = () => false,
  now = () => Date.now(),
  onFirstWindowWarmed = () => {},
}) {
  let allOk = true;
  let completed = 0;
  for (const w of windows) {
    if (shouldStop()) break;
    const res = await callSummary(anchorMs, w);
    if (completed === 0) onFirstWindowWarmed(now());
    completed += 1;
    if (res.status !== 200) {
      allOk = false;
      onFailure({
        epoch,
        anchorMs,
        window: w.label,
        status: res.status,
        code: res.code ?? null,
        ms: res.ms ?? null,
      });
    }
  }
  return allOk && completed === windows.length;
}

/** 单次 Epoch 轮换：递增 epoch、串行预热新键全部窗口，全部 200 才原子切换 activeAnchorMs。 */
export async function rotateEpochsOnce({
  state,
  windows,
  callSummary,
  onFailure = () => {},
  shouldStop = () => false,
  now = () => Date.now(),
}) {
  const nextEpoch = state.epoch + 1;
  const nextAnchorMs = computeEpochAnchorMs(state.anchor0Ms, nextEpoch);
  let firstWarmedAtMs = null;
  const allOk = await warmupAllWindows({
    epoch: nextEpoch,
    anchorMs: nextAnchorMs,
    windows,
    callSummary,
    onFailure,
    shouldStop,
    now,
    onFirstWindowWarmed: (ms) => {
      firstWarmedAtMs = ms;
    },
  });
  state.epoch = nextEpoch;
  if (allOk) {
    state.activeAnchorMs = nextAnchorMs;
    // fixed-rate 节拍锚点：新 Epoch 首窗完成预热写入缓存的时刻
    if (firstWarmedAtMs !== null) state.activeFirstWarmedAtMs = firstWarmedAtMs;
  }
  return {
    allOk,
    epoch: nextEpoch,
    anchorMs: nextAnchorMs,
    activeAnchorMs: state.activeAnchorMs,
    firstWarmedAtMs,
  };
}

/**
 * fixed-rate 20s 轮换循环：休眠时长扣除当前活跃 Epoch 首窗完成以来的预热耗时，
 * 保证 3 窗串行预热（最坏 3 * 2.4s = 7.2s）在 T_first + 27.2s < T_first + 30s 前切换完毕，
 * 不击穿服务端 30s 固定 TTL。
 */
export async function runEpochRotationLoop({
  state,
  windows,
  callSummary,
  onFailure = () => {},
  intervalMs = 20_000,
  shouldStop = () => false,
  sleepFn = sleep,
  now = () => Date.now(),
}) {
  let lastRotationFailed = false;
  while (!shouldStop()) {
    const waitMs = lastRotationFailed
      ? intervalMs
      : Math.max(
          0,
          intervalMs -
            (now() -
              (typeof state.activeFirstWarmedAtMs === "number" && Number.isFinite(state.activeFirstWarmedAtMs)
                ? state.activeFirstWarmedAtMs
                : now())),
        );
    await sleepFn(waitMs);
    if (shouldStop()) break;
    const rotated = await rotateEpochsOnce({ state, windows, callSummary, onFailure, shouldStop, now });
    lastRotationFailed = !rotated.allOk;
  }
}

/**
 * Epoch 轮换停止控制器。
 * interruptibleSleep 在收到 stopRotator() 时显式 clearTimeout(timer)，杜绝长间隔定时器泄漏，
 * 避免 PASS 后 Node 事件循环被未清理的 20s 定时器挂起。
 */
export function createRotationStopController() {
  let stopped = false;
  let resolveStop = null;
  const stopPromise = new Promise((resolve) => {
    resolveStop = resolve;
  });
  const stopRotator = () => {
    if (stopped) return;
    stopped = true;
    resolveStop?.();
  };
  const interruptibleSleep = (ms) => {
    if (stopped) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      stopPromise.then(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  };
  return { isStopped: () => stopped, stopRotator, interruptibleSleep };
}

function parseLoginText(raw) {
  const text = String(raw || "").replace(/^﻿/, "").trim();
  if (text.startsWith("{")) {
    try {
      const parsed = JSON.parse(text);
      const adminId = String(parsed.adminId ?? parsed.id ?? parsed.username ?? "").trim();
      const password = String(parsed.password ?? parsed.pw ?? parsed.pass ?? "");
      if (adminId && password) return { adminId, password };
    } catch {
      /* fall through to text parsing */
    }
  }
  const namedId = text.match(/(?:姓名|adminId|账号|账号id)[：:]\s*(\S+)/i)?.[1];
  const namedPw = text.match(/(?:密码|password)[：:]\s*(\S+)/i)?.[1];
  if (namedId && namedPw) return { adminId: namedId, password: namedPw };
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .filter((l) => !/^https?:\/\//i.test(l) && !/^(url|mcp|created|note|地址|webui)\b/i.test(l));
  if (lines.length >= 2) return { adminId: lines[0], password: lines[1] };
  throw new Error("login file unparseable");
}

export function resolveLoginCredentials(env = process.env, outDir = "") {
  const envId = String(env.LUCY_DEMO_ADMIN_ID || "").trim();
  const envPw = env.LUCY_DEMO_ADMIN_PASSWORD || "";
  if (envId && envPw) return { adminId: envId, password: envPw };
  const loginFile = String(env.LUCY_DEMO_LOGIN_FILE || "").trim();
  if (loginFile) return parseLoginText(readFileSync(loginFile, "utf8"));
  if (outDir) {
    return {
      adminId: "uatowner0296",
      password: readFileSync(path.join(outDir, ".owner-password"), "utf8").trim(),
    };
  }
  throw new Error("missing LUCY_DEMO_ADMIN_ID/LUCY_DEMO_ADMIN_PASSWORD/LUCY_DEMO_LOGIN_FILE and no fallback .owner-password");
}

/**
 * 评估 AAGC-04 硬门禁（6 项硬红线）：
 * 1. 夹具审计行数 >= 1,000,000
 * 2. /api/livez 100% HTTP 200 且样本数 > 0
 * 3. /api/livez P99 < 200ms
 * 4. 审计请求 100% HTTP 200（含预热 100% 200，零 503/5xx/4xx/超时）
 * 5. 进程连续性门禁通过
 * 6. 容器本身无重启且保持 running
 */
export function evaluateAagc04({
  rows,
  probes,
  calls,
  windows,
  continuityBefore,
  continuityAfter,
  containerBefore,
  containerAfter,
  sinceMs,
  warmupFailures = [],
  warmup = null,
}) {
  const livezMs = probes.map((p) => p.ms);
  const livez = {
    samples: probes.length,
    statuses: byStatus(probes),
    p50Ms: pct(livezMs, 50),
    p99Ms: pct(livezMs, 99),
    maxMs: livezMs.length ? Math.max(...livezMs) : null,
  };

  const perWindow = Object.fromEntries(windows.map((w) => {
    const xs = calls.filter((c) => c.window === w.label);
    const ok = xs.filter((c) => c.status === 200);
    return [w.label, {
      n: xs.length,
      statuses: byStatus(xs),
      errorCodes: [...new Set(xs.map((c) => c.code).filter(Boolean))],
      summaryDegraded: ok.filter((c) => c.summaryDegraded === true).length,
      p50Ms: pct(ok.map((c) => c.ms), 50),
      p95Ms: pct(ok.map((c) => c.ms), 95),
      maxMs: ok.length ? Math.max(...ok.map((c) => c.ms)) : null,
      sampleTotal: ok.find((c) => typeof c.total === "number")?.total ?? null,
    }];
  }));

  const warmupFailureList = Array.isArray(warmupFailures) ? warmupFailures : [];
  const totalCalls = calls.length;
  const non200Calls = calls.filter((c) => c.status !== 200);
  const ok200 = totalCalls - non200Calls.length;
  const count503 = calls.filter((c) => c.status === 503).length;
  const count5xx = calls.filter((c) => c.status >= 500 || c.status === 0).length;
  const ratio503 = totalCalls > 0 ? Number((count503 / totalCalls).toFixed(6)) : 0;
  const ratio503Pct = (ratio503 * 100).toFixed(2);
  const statuses = byStatus(calls);

  const continuity = evaluateProcessContinuity(continuityBefore, continuityAfter, { sinceMs });
  const containerStable = Boolean(
    containerBefore &&
    containerAfter &&
    containerBefore.startedAt === containerAfter.startedAt &&
    containerBefore.restartCount === containerAfter.restartCount &&
    containerAfter.running,
  );

  const livezAll200 = probes.length > 0 && probes.every((p) => p.status === 200);
  const livezP99Ok = livez.p99Ms !== null && livez.p99Ms < 200;
  const auditCallsOk = totalCalls > 0 && non200Calls.length === 0 && warmupFailureList.length === 0;

  const checks = [
    { name: "fixture ≥ 1,000,000 audit rows", pass: rows >= 1_000_000, detail: { rows } },
    { name: "/api/livez 100% 200", pass: livezAll200, detail: livez },
    { name: "/api/livez P99 < 200ms", pass: livezP99Ok, detail: { p99Ms: livez.p99Ms } },
    {
      name: "audit calls 100% HTTP 200 (zero 503/5xx/4xx/timeout) and warmup 100% 200",
      pass: auditCallsOk,
      detail: {
        total: totalCalls,
        ok200,
        non200: non200Calls.length,
        count503,
        ratio503,
        count5xx,
        statuses,
        warmupFailureCount: warmupFailureList.length,
        warmupFailures: warmupFailureList,
      },
    },
    {
      name: "processRunId constant & unclean_exit_detected == 0",
      pass: continuity.pass,
      detail: { ...continuity.detail, violations: continuity.violations },
    },
    {
      name: "container running without restart",
      pass: containerStable,
      detail: { stateBefore: containerBefore, stateAfter: containerAfter },
    },
  ];

  const failureReasons = [];
  if (rows < 1_000_000) failureReasons.push(`fixture rows=${rows} < 1000000`);
  if (!livezAll200) failureReasons.push(`/api/livez 非 100% HTTP 200：samples=${probes.length} statuses=${JSON.stringify(livez.statuses)}`);
  if (!livezP99Ok) failureReasons.push(`/api/livez P99 未达标：p99Ms=${livez.p99Ms}`);
  if (totalCalls === 0) failureReasons.push("audit calls 为空，无可验证样本");
  if (non200Calls.length > 0) {
    failureReasons.push(
      `audit calls non200=${non200Calls.length}/${totalCalls} count503=${count503} ratio503=${ratio503Pct}% count5xx=${count5xx} statuses=${JSON.stringify(statuses)}`,
    );
  }
  if (warmupFailureList.length > 0) {
    failureReasons.push(`缓存预热失败 warmupFailures=${warmupFailureList.length}（首条：${JSON.stringify(warmupFailureList[0])}）`);
  }
  if (!continuity.pass) {
    failureReasons.push(`进程连续性失败：${continuity.violations.map((v) => v.rule).join(",")}`);
  }
  if (!containerStable) failureReasons.push("容器运行状态不一致或已重启");

  const verdict = checks.every((c) => c.pass) ? "PASS" : "FAIL";
  const warmupResult = warmup && typeof warmup === "object"
    ? { ...warmup, failureCount: warmupFailureList.length, failures: warmupFailureList }
    : { failureCount: warmupFailureList.length, failures: warmupFailureList };

  return {
    verdict,
    failureReasons,
    summaryMetrics: {
      totalCalls,
      ok200,
      non200: non200Calls.length,
      count503,
      ratio503,
      count5xx,
    },
    statuses,
    warmup: warmupResult,
    livez,
    perWindow,
    continuity,
    checks,
  };
}

async function login(web, outDir) {
  const cred = resolveLoginCredentials(process.env, outDir);
  const r = await fetch(`${web}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ adminId: cred.adminId, password: cred.password }),
  });
  const cookie = (r.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  if (!cookie) throw new Error(`login failed: HTTP ${r.status}`);
  return cookie;
}

async function timed(url, init) {
  const t0 = performance.now();
  try {
    const res = await fetch(url, init);
    const text = await res.text();
    const retryAfterSec = Number(res.headers.get("retry-after") ?? "");
    return {
      status: res.status,
      ms: Math.round(performance.now() - t0),
      text,
      retryAfterSec: Number.isFinite(retryAfterSec) && retryAfterSec > 0 ? retryAfterSec : null,
    };
  } catch (err) {
    return { status: 0, ms: Math.round(performance.now() - t0), text: String(err), retryAfterSec: null };
  }
}

function containerState(container) {
  const out = execFileSync("docker", ["inspect", "-f", "{{.State.StartedAt}} {{.RestartCount}} {{.State.Running}}", container]).toString().trim();
  const [startedAt, restartCount, running] = out.split(" ");
  return { startedAt, restartCount: Number(restartCount), running: running === "true" };
}

function auditRowCount(container) {
  const script = `const D=require("better-sqlite3");const db=new D("/data/lucy/.ktx-ui/audit.sqlite",{readonly:true});console.log(db.prepare("select count(*) n from access_log").get().n);`;
  return Number(execFileSync("docker", ["exec", "-w", "/app/webui", container, "node", "-e", script]).toString().trim());
}

async function main() {
  const WEB = process.env.UAT_WEB ?? "http://127.0.0.1:55296";
  const CONTAINER = process.env.UAT_CONTAINER ?? "lucy-req0296-0297-lucy-1";
  const OUT = process.env.UAT_OUT;
  const DURATION_MS = Number(process.env.UAT_DURATION_MS ?? 60_000);
  const TRACE = process.env.UAT_TRACE === "1";
  const CACHE_BUST = process.env.UAT_CACHE_BUST === "1";
  const CONCURRENCY = Number(process.env.UAT_CONCURRENCY ?? (CACHE_BUST ? 8 : 4));
  if (!OUT) throw new Error("UAT_OUT is required");
  mkdirSync(OUT, { recursive: true });

  const cookie = await login(WEB, OUT);
  const rows = auditRowCount(CONTAINER);
  const runStartedAtMs = Date.now();
  const containerBefore = containerState(CONTAINER);
  const continuityBefore = await captureProcessContinuityHttp({
    baseUrl: WEB,
    cookie,
    sinceMs: runStartedAtMs,
  });
  const effectiveSinceMs = resolveEffectiveSinceMs(continuityBefore, runStartedAtMs);

  const windows = [
    { label: "24h", days: 1 },
    { label: "7d", days: 7 },
    { label: "30d", days: 30 },
  ].filter((w) => (process.env.UAT_WINDOWS ?? "24h,7d,30d").split(",").includes(w.label));

  const parseAuditPayload = (r) => {
    let summaryDegraded = null;
    let total = null;
    let code = null;
    try {
      const j = JSON.parse(r.text);
      summaryDegraded = j?.data?.summaryDegraded ?? null;
      total = j?.data?.total ?? null;
      code = j?.error?.code ?? null;
    } catch { /* non-json */ }
    return { summaryDegraded, total, code };
  };

  const callAuditSummary = async (anchorMs, win) => {
    const until = new Date(anchorMs).toISOString();
    const since = new Date(anchorMs - win.days * 86_400_000).toISOString();
    const r = await timed(
      `${WEB}/api/admin/audit?limit=50&includeSummary=1&since=${encodeURIComponent(since)}&until=${encodeURIComponent(until)}`,
      { headers: { cookie } },
    );
    const parsed = parseAuditPayload(r);
    return { window: win.label, status: r.status, ms: r.ms, retryAfterSec: r.retryAfterSec, ...parsed };
  };

  const anchor0Ms = Math.floor(runStartedAtMs / 60_000) * 60_000;
  const rotationState = createEpochRotationState(anchor0Ms);
  const warmupFailures = [];
  const recordWarmupFailure = (failure) => warmupFailures.push(failure);

  const warmup = TRACE
    ? { skipped: true, reason: "trace_path" }
    : CACHE_BUST
      ? { skipped: true, reason: "cache_bust" }
      : {
          skipped: false,
          mode: "epoch_rotation",
          anchor0Ms,
          concurrency: CONCURRENCY,
          rotationIntervalMs: 20_000,
          initialWarmupOk: true,
          epochsWarmed: 1,
        };

  const rotationStop = createRotationStopController();
  let rotationPromise = null;

  if (!TRACE && !CACHE_BUST) {
    // t=0s：单路串行预热 epoch=0（anchor_0）全部目标窗口；任一非 200 记入 warmupFailures 判 FAIL。
    let initialFirstWarmedAtMs = null;
    const initialOk = await warmupAllWindows({
      epoch: 0,
      anchorMs: anchor0Ms,
      windows,
      callSummary: callAuditSummary,
      onFailure: recordWarmupFailure,
      shouldStop: rotationStop.isStopped,
      now: () => Date.now(),
      onFirstWindowWarmed: (ms) => {
        initialFirstWarmedAtMs = ms;
      },
    });
    warmup.initialWarmupOk = initialOk;
    rotationState.activeAnchorMs = anchor0Ms;
    rotationState.activeFirstWarmedAtMs = initialFirstWarmedAtMs ?? Date.now();
    rotationPromise = runEpochRotationLoop({
      state: rotationState,
      windows,
      callSummary: callAuditSummary,
      onFailure: recordWarmupFailure,
      intervalMs: 20_000,
      shouldStop: rotationStop.isStopped,
      sleepFn: rotationStop.interruptibleSleep,
    });
  }

  const probes = [];
  let running = true;
  const prober = (async () => {
    while (running) {
      const r = await timed(`${WEB}/api/livez`);
      probes.push({ status: r.status, ms: r.ms });
      await sleep(200);
    }
  })();

  const calls = [];
  const deadline = Date.now() + DURATION_MS;
  const workers = Array.from({ length: CONCURRENCY }, async (_, w) => {
    let i = 0;
    while (Date.now() < deadline) {
      const win = windows[(w + i) % windows.length];
      i += 1;
      // 默认读取轮换中的 activeAnchorMs（双缓冲已预热桶）；UAT_CACHE_BUST=1 使用毫秒级抖动刻意击穿缓存。
      const nowMs = CACHE_BUST
        ? Date.now()
        : TRACE
          ? Math.floor(Date.now() / 60_000) * 60_000
          : rotationState.activeAnchorMs;
      if (TRACE) {
        const since = new Date(nowMs - win.days * 86_400_000).toISOString();
        const r = await timed(
          `${WEB}/api/admin/audit?since=${encodeURIComponent(since)}&includeProtocol=false&accessClass=all&limit=50&offset=0&traceSchema=1`,
          { headers: { cookie } },
        );
        const parsed = parseAuditPayload(r);
        calls.push({ window: win.label, status: r.status, ms: r.ms, ...parsed });
        if (r.status === 503) {
          const backoffMs = Math.min(3000, (r.retryAfterSec ?? 1) * 1000);
          await sleep(Math.min(backoffMs, Math.max(0, deadline - Date.now())));
        }
        continue;
      }
      const until = new Date(nowMs).toISOString();
      const since = new Date(nowMs - win.days * 86_400_000).toISOString();
      const r = await timed(
        `${WEB}/api/admin/audit?limit=50&includeSummary=1&since=${encodeURIComponent(since)}&until=${encodeURIComponent(until)}`,
        { headers: { cookie } },
      );
      const parsed = parseAuditPayload(r);
      calls.push({ window: win.label, status: r.status, ms: r.ms, ...parsed });
      if (r.status === 503) {
        const backoffMs = Math.min(3000, (r.retryAfterSec ?? 1) * 1000);
        await sleep(Math.min(backoffMs, Math.max(0, deadline - Date.now())));
      }
    }
  });
  await Promise.all(workers);
  rotationStop.stopRotator();
  if (rotationPromise) await rotationPromise;
  if (!TRACE && !CACHE_BUST) warmup.epochsWarmed = rotationState.epoch + 1;
  await sleep(1000);
  running = false;
  await prober;

  const containerAfter = containerState(CONTAINER);
  const continuityAfter = await captureProcessContinuityHttp({
    baseUrl: WEB,
    cookie,
    sinceMs: effectiveSinceMs ?? runStartedAtMs,
  });

  const evaluated = evaluateAagc04({
    rows,
    probes,
    calls,
    windows,
    continuityBefore,
    continuityAfter,
    containerBefore,
    containerAfter,
    // 评估侧传原始 runStartedAtMs：evaluateProcessContinuity 内部会再次 resolveEffectiveSinceMs，
    // 避免 before.serverNowMs === null 时重复减去 1000ms。
    sinceMs: runStartedAtMs,
    warmupFailures,
    warmup,
  });

  const record = {
    case: "AAGC-04",
    path: TRACE ? "trace" : "legacy",
    verdict: evaluated.verdict,
    failureReasons: evaluated.failureReasons,
    durationMs: DURATION_MS,
    concurrency: CONCURRENCY,
    cacheBust: CACHE_BUST,
    summaryMetrics: evaluated.summaryMetrics,
    statuses: evaluated.statuses,
    warmup: evaluated.warmup,
    auditCalls: { n: calls.length, statuses: byStatus(calls), perWindow: evaluated.perWindow },
    livez: evaluated.livez,
    processContinuity: evaluated.continuity,
    checks: evaluated.checks,
  };
  writeFileSync(path.join(OUT, "AAGC-04.json"), JSON.stringify(record, null, 2));
  console.log(JSON.stringify({
    verdict: evaluated.verdict,
    failureReasons: evaluated.failureReasons,
    summaryMetrics: evaluated.summaryMetrics,
    warmup: evaluated.warmup,
    rows,
    livez: evaluated.livez,
    processContinuity: evaluated.continuity.detail,
    auditCalls: record.auditCalls,
  }, null, 2));
  if (evaluated.verdict !== "PASS") {
    process.exit(1);
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
