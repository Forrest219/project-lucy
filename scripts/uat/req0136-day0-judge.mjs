/**
 * REQ-0136 Day-0 AP-00 / AP-01 minimal acceptance — 纯判定器与脱敏助手。
 *
 * 判定真源：docs/qa/uat/suites/req0136-async-persistence-isolation/cases.md（AP-00/AP-01）
 * 与 Spec D1/D2/D4：
 *   - FAIL：产品可观察违约（探活非成功、P99 ≥ 150 ms、事件循环最大值 > 1,000 ms、
 *     问数错误/错误真值、进程换代、非干净退出、静默漏账等）；
 *   - BLOCKED：身份、注入真实性、基线/样本/证据不足（缺采、错镜像、锁未命中、
 *     写未等待、锁未释放等）；
 *   - PASS：全部必做证据齐备且满足门槛。
 *
 * 本模块不读取凭据文件/环境文件，不发起网络或 Docker 调用；仅做确定性重算。
 */

export const SUITE_ID = "UAT-SUITE-REQ0136-ASYNC-PERSISTENCE-ISOLATION";
export const EXPECTED_TRUTH = Object.freeze({ rowCount: 6, totalAmount: 600 });

export const THRESHOLDS = Object.freeze({
  probeIntervalMs: 200,
  probeTimeoutMs: 3000,
  probeP99MaxMs: 150,
  eventLoopMaxMs: 1000,
  lockHoldMs: 1550,
  lockHoldMinMs: 1450,
  lockHoldMaxMs: 2500,
  observeMinMs: 60000,
  minProbeSamplesPerEndpoint: 10,
  probeStartGapMs: 1000,
  probeEndGapMs: 1500,
  maxProbeGapMs: 1000,
  maxClockSkewMs: 1000,
  sixWayMaxStartSpreadMs: 1000,
  lockWindowSkewToleranceMs: 500,
  delayedToleranceMs: 200,
  queryTimeoutMs: 15000,
});

export function makeRule(rule, detail = "") {
  return detail === "" || detail === null || detail === undefined ? { rule } : { rule, detail: String(detail) };
}

export function safeCode(value) {
  const text = typeof value === "string" ? value : value === null || value === undefined ? "" : String(value);
  return /^[A-Za-z0-9_.:-]{1,80}$/.test(text) ? text : "error";
}

export function round1(value) {
  return Number.isFinite(value) ? Math.round(value * 10) / 10 : null;
}

export function nearestRankPercentile(values, p) {
  const clean = (Array.isArray(values) ? values : []).filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (clean.length === 0) return null;
  const rank = Math.ceil(p * clean.length);
  const index = Math.min(clean.length - 1, Math.max(0, rank - 1));
  return clean[index];
}

export function dedupeRules(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    if (!item || !item.rule) continue;
    const key = item.rule + "|" + (item.detail ?? "");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export function verdictFrom(failures, missing) {
  if (failures.length > 0) return "FAIL";
  if (missing.length > 0) return "BLOCKED";
  return "PASS";
}

function normalizeLoopbackUrl(raw, name, missing, invalid) {
  const text = String(raw ?? "").trim();
  if (!text) {
    missing.push(name);
    return null;
  }
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    invalid.push(`${name}_invalid_url`);
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  const loopback = host === "127.0.0.1" || host === "::1" || host === "[::1]" || host === "localhost";
  if (parsed.protocol !== "http:" || !loopback) {
    invalid.push(`${name}_must_be_loopback_http`);
    return null;
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== "/") {
    invalid.push(`${name}_must_be_origin_only`);
    return null;
  }
  return parsed.origin;
}

function normalizeMcpUrl(raw, missing, invalid) {
  const text = String(raw ?? "").trim();
  if (!text) {
    missing.push("mcp");
    return null;
  }
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    invalid.push("mcp_invalid_url");
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  const loopback = host === "127.0.0.1" || host === "::1" || host === "[::1]" || host === "localhost";
  if (parsed.protocol !== "http:" || !loopback) {
    invalid.push("mcp_must_be_loopback_http");
    return null;
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    invalid.push("mcp_must_not_carry_credentials_or_query");
    return null;
  }
  if (!parsed.pathname || parsed.pathname === "/") {
    invalid.push("mcp_path_required");
    return null;
  }
  return parsed.origin + parsed.pathname;
}

export function validateConfig(raw = {}) {
  const missing = [];
  const invalid = [];
  const container = String(raw.container ?? "").trim();
  if (!container) missing.push("LUCY_UAT_CONTAINER");
  else if (/^lucy-demo(?:$|-)/i.test(container)) invalid.push("shared_demo_container_refused");
  const web = normalizeLoopbackUrl(raw.web, "web", missing, invalid);
  const mcp = normalizeMcpUrl(raw.mcp, missing, invalid);

  const expectedImage = String(raw.expectedImage ?? "").trim();
  if (!expectedImage) missing.push("LUCY_UAT_EXPECTED_IMAGE");
  else if (!/^(?:sha256:[0-9a-f]{64}|[^@\s]+@sha256:[0-9a-f]{64})$/i.test(expectedImage)) {
    invalid.push("expected_image_not_immutable_digest");
  }
  const expectedGitSha = String(raw.expectedGitSha ?? "").trim();
  if (expectedGitSha && !/^[0-9a-f]{40}$/i.test(expectedGitSha)) invalid.push("expected_git_sha_invalid");

  const adminCookie = String(raw.adminCookie ?? "").trim();
  if (!adminCookie) missing.push("LUCY_UAT_ADMIN_COOKIE");
  else if (/[\r\n]/.test(adminCookie)) invalid.push("admin_cookie_invalid");
  const mcpToken = String(raw.mcpToken ?? "").trim();
  if (!mcpToken) missing.push("LUCY_UAT_MCP_TOKEN");
  else if (/[\s\r\n]/.test(mcpToken)) invalid.push("mcp_token_invalid");
  const authFingerprints = {
    cookie: adminCookie ? adminCookie : null,
    token: mcpToken ? mcpToken : null,
  };

  const observeMs = raw.observeMs === undefined || raw.observeMs === null || raw.observeMs === ""
    ? THRESHOLDS.observeMinMs
    : Number(raw.observeMs);
  if (!Number.isFinite(observeMs) || observeMs < THRESHOLDS.observeMinMs) invalid.push("observe_ms_below_60s");

  const containerWebPort = raw.containerWebPort === undefined || raw.containerWebPort === null || raw.containerWebPort === ""
    ? 5174
    : Number(raw.containerWebPort);
  if (!Number.isInteger(containerWebPort) || containerWebPort < 1 || containerWebPort > 65535) {
    invalid.push("container_web_port_invalid");
  }

  const outDir = String(raw.outDir ?? "").trim();
  if (!outDir) missing.push("LUCY_UAT_OUT");
  const armLabel = String(raw.armLabel ?? "unlabeled").trim() || "unlabeled";
  if (!/^[a-z0-9][a-z0-9-]{0,23}$/.test(armLabel)) invalid.push("arm_label_invalid");

  const ok = missing.length === 0 && invalid.length === 0;
  return {
    ok,
    missing,
    invalid,
    config: {
      container,
      web,
      mcp,
      expectedImage: expectedImage || null,
      expectedGitSha: expectedGitSha || null,
      observeMs: Number.isFinite(observeMs) ? observeMs : THRESHOLDS.observeMinMs,
      containerWebPort: Number.isInteger(containerWebPort) ? containerWebPort : 5174,
      outDir,
      armLabel,
    },
    _secrets: authFingerprints,
  };
}

// ── 查询 / 探活 / 事件循环 / 进程连续性 ──────────────────────────────────────

export function evaluateQueryResult(query, label = "query") {
  const failures = [];
  const missing = [];
  const fail = (rule, detail) => failures.push(makeRule(rule, detail));
  const miss = (rule, detail) => missing.push(makeRule(rule, detail));

  if (!query || typeof query !== "object") {
    miss("query_missing", label);
    return { failures, missing, ok: false };
  }
  const timingOk = Number.isFinite(query.startMs) && Number.isFinite(query.endMs) && query.endMs >= query.startMs;
  if (!timingOk) miss("query_timing_missing", label);
  if (query.harnessError) miss("query_harness_error", `${label}:${safeCode(query.harnessError)}`);
  if (query.transportError) fail("query_transport_error", `${label}:${safeCode(query.transportError)}`);
  else if (query.status === 0) fail("query_transport_error", `${label}:status_0`);
  else if (query.status !== 200) fail("query_http_error", `${label}:http_${query.status}`);
  if (query.jsonRpcError) fail("proxy_jsonrpc_error", `${label}:${safeCode(query.jsonRpcError.code ?? "error")}`);
  if (query.isError === true) fail("query_tool_error", `${label}:${safeCode(query.errorCode ?? "is_error")}`);
  else if (query.isError !== false) miss("query_error_flag_missing", label);

  const envelopeOk = query.status === 200 && !query.transportError && !query.jsonRpcError && query.isError === false;
  if (envelopeOk) {
    if (query.resultPresent !== true) {
      fail("query_result_missing", label);
    } else if (!query.observed || typeof query.observed !== "object") {
      fail("query_truth_missing", label);
    } else {
      const rcRaw = query.observed.rowCount;
      const taRaw = query.observed.totalAmount;
      const rcOk = rcRaw !== null && rcRaw !== undefined && Number.isFinite(Number(rcRaw));
      const taOk = taRaw !== null && taRaw !== undefined && Number.isFinite(Number(taRaw));
      if (!rcOk || !taOk) fail("query_truth_unparseable", label);
      else if (Number(rcRaw) !== EXPECTED_TRUTH.rowCount || Number(taRaw) !== EXPECTED_TRUTH.totalAmount) {
        fail("query_truth_mismatch", label);
      }
      if (query.resultRowCount !== 1) {
        fail("query_result_row_count", `${label}:${query.resultRowCount === null || query.resultRowCount === undefined ? "missing" : query.resultRowCount}`);
      }
    }
  }
  return { failures, missing, ok: failures.length === 0 && missing.length === 0 };
}

function evaluateBaselineTruth(query) {
  const failures = [];
  const missing = [];
  if (!query || typeof query !== "object") {
    missing.push(makeRule("baseline_truth_missing", "ap00_truth"));
    return { failures, missing };
  }
  const unavailable = Boolean(query.transportError) || query.status === 0 || query.status !== 200
    || Boolean(query.jsonRpcError) || query.isError === true;
  if (unavailable) {
    missing.push(makeRule("baseline_truth_unavailable",
      `ap00_truth:${safeCode(query.errorCode ?? query.transportError ?? "http_" + query.status)}`));
    return { failures, missing };
  }
  if (query.isError !== false) missing.push(makeRule("baseline_truth_unavailable", "ap00_truth:error_flag_missing"));
  if (query.resultPresent !== true) {
    failures.push(makeRule("query_result_missing", "ap00_truth"));
  } else if (!query.observed || typeof query.observed !== "object") {
    failures.push(makeRule("query_truth_missing", "ap00_truth"));
  } else {
    const rcRaw = query.observed.rowCount;
    const taRaw = query.observed.totalAmount;
    const rcOk = rcRaw !== null && rcRaw !== undefined && Number.isFinite(Number(rcRaw));
    const taOk = taRaw !== null && taRaw !== undefined && Number.isFinite(Number(taRaw));
    if (!rcOk || !taOk) failures.push(makeRule("query_truth_unparseable", "ap00_truth"));
    else if (Number(rcRaw) !== EXPECTED_TRUTH.rowCount || Number(taRaw) !== EXPECTED_TRUTH.totalAmount) {
      failures.push(makeRule("query_truth_mismatch", "ap00_truth"));
    }
    if (query.resultRowCount !== 1) failures.push(makeRule("query_result_row_count", "ap00_truth"));
  }
  return { failures, missing };
}

export function evaluateProbeEndpoint(name, samples, plannedStartAtMs, plannedEndAtMs) {
  const failures = [];
  const missing = [];
  const fail = (rule, detail) => failures.push(makeRule(rule, detail));
  const miss = (rule, detail) => missing.push(makeRule(rule, detail));

  if (!Array.isArray(samples) || samples.length === 0) {
    miss("probe_samples_missing", name);
    return { failures, missing, summary: { samples: 0, malformed: 0, success: 0, nonSuccess: 0, p99Ms: null, maxMs: null } };
  }
  const valid = [];
  let malformed = 0;
  for (const sample of samples) {
    const wellFormed = sample && typeof sample === "object"
      && typeof sample.status === "number"
      && typeof sample.ok === "boolean"
      && Number.isFinite(sample.startMs)
      && Number.isFinite(sample.endMs)
      && Number.isFinite(sample.durationMs)
      && sample.endMs >= sample.startMs;
    if (!wellFormed) {
      malformed += 1;
      continue;
    }
    valid.push(sample);
  }
  if (malformed > 0) miss("probe_sample_malformed", `${name}:${malformed}`);
  if (valid.length < THRESHOLDS.minProbeSamplesPerEndpoint) miss("probe_sample_count_low", `${name}:${valid.length}`);

  const successes = valid.filter((sample) => sample.status === 200 && sample.ok === true);
  const nonSuccess = valid.filter((sample) => !(sample.status === 200 && sample.ok === true)).length + malformed;
  if (nonSuccess > 0) fail("probe_non_success", `${name}:${nonSuccess}`);

  const durations = successes.map((sample) => sample.durationMs).filter((value) => Number.isFinite(value));
  const p99 = nearestRankPercentile(durations, 0.99);
  const maxMs = durations.length ? Math.max(...durations) : null;
  if (valid.length > 0 && p99 === null) miss("probe_success_samples_missing", name);
  else if (p99 !== null && !(p99 < THRESHOLDS.probeP99MaxMs)) fail("probe_p99_exceeded", `${name}:${round1(p99)}`);

  if (valid.length > 0 && Number.isFinite(plannedStartAtMs) && Number.isFinite(plannedEndAtMs)) {
    const starts = valid.map((sample) => sample.startMs).sort((a, b) => a - b);
    if (starts[0] - plannedStartAtMs > THRESHOLDS.probeStartGapMs) {
      miss("probe_start_gap", `${name}:${round1(starts[0] - plannedStartAtMs)}`);
    }
    if (plannedEndAtMs - starts[starts.length - 1] > THRESHOLDS.probeEndGapMs) {
      miss("probe_end_gap", `${name}:${round1(plannedEndAtMs - starts[starts.length - 1])}`);
    }
    for (let i = 1; i < starts.length; i += 1) {
      const gap = starts[i] - starts[i - 1];
      if (gap > THRESHOLDS.maxProbeGapMs) {
        miss("probe_gap", `${name}:${round1(gap)}`);
        break;
      }
    }
  }

  return {
    failures,
    missing,
    summary: {
      samples: valid.length,
      malformed,
      success: successes.length,
      nonSuccess,
      p99Ms: p99,
      maxMs,
    },
  };
}

export function evaluateProbeEvidence(probe) {
  const failures = [];
  const missing = [];
  if (!probe || typeof probe !== "object") {
    missing.push(makeRule("probe_evidence_missing", "probe"));
    return { failures, missing, summary: null };
  }
  if (probe.spawnError) missing.push(makeRule("probe_process_spawn_failed", safeCode(probe.spawnError)));
  if (probe.startSeen !== true) missing.push(makeRule("probe_start_missing", "probe"));
  if (probe.endSeen !== true) missing.push(makeRule("probe_end_missing", "probe"));
  if (probe.exitCode !== 0) {
    missing.push(makeRule("probe_process_incomplete",
      probe.exitCode === null || probe.exitCode === undefined ? "exit_missing" : `exit_${probe.exitCode}`));
  }
  const plannedStart = Number.isFinite(probe.plannedStartAtMs) ? probe.plannedStartAtMs : null;
  const plannedEnd = Number.isFinite(probe.plannedEndAtMs) ? probe.plannedEndAtMs : null;
  if (plannedStart === null || plannedEnd === null || plannedEnd <= plannedStart) {
    missing.push(makeRule("probe_window_missing", "probe"));
  }
  const summary = {};
  for (const [name, samples] of [
    ["livez", probe.samples && probe.samples.livez],
    ["livenessProgress", probe.samples && probe.samples.livenessProgress],
  ]) {
    const endpoint = evaluateProbeEndpoint(name, samples, plannedStart, plannedEnd);
    summary[name] = endpoint.summary;
    failures.push(...endpoint.failures);
    missing.push(...endpoint.missing);
  }
  return { failures, missing, summary };
}

export function evaluateEventLoopEvidence(eventLoop, label) {
  const failures = [];
  const missing = [];
  if (!eventLoop || typeof eventLoop !== "object" || !eventLoop.after || typeof eventLoop.after !== "object") {
    missing.push(makeRule("event_loop_evidence_missing", label));
    return { failures, missing, summary: null };
  }
  const afterMaxRaw = eventLoop.after.maxMs;
  const afterMax = afterMaxRaw === null || afterMaxRaw === undefined ? NaN : Number(afterMaxRaw);
  const beforeMax = eventLoop.before && eventLoop.before.maxMs !== null && eventLoop.before.maxMs !== undefined
    ? Number(eventLoop.before.maxMs)
    : null;
  if (!Number.isFinite(afterMax)) {
    missing.push(makeRule("event_loop_evidence_missing", label));
  } else if (afterMax > THRESHOLDS.eventLoopMaxMs) {
    failures.push(makeRule("event_loop_max_exceeded", `${label}:${round1(afterMax)}`));
  }
  return {
    failures,
    missing,
    summary: {
      beforeMaxMs: Number.isFinite(beforeMax) ? beforeMax : null,
      afterMaxMs: Number.isFinite(afterMax) ? afterMax : null,
      afterP99Ms: eventLoop.after.p99Ms !== null && eventLoop.after.p99Ms !== undefined && Number.isFinite(Number(eventLoop.after.p99Ms))
        ? Number(eventLoop.after.p99Ms)
        : null,
    },
  };
}

export function evaluateProcessContinuityResult(continuity, label = "process") {
  const failures = [];
  const missing = [];
  if (!continuity || typeof continuity !== "object" || !continuity.evaluated
      || !Array.isArray(continuity.evaluated.violations)) {
    missing.push(makeRule("process_continuity_missing", label));
    return { failures, missing, summary: null };
  }
  const detail = continuity.evaluated.detail || {};
  const beforeId = detail.processRunIdBefore ?? continuity.before?.processRunId ?? null;
  const afterId = detail.processRunIdAfter ?? continuity.after?.processRunId ?? null;
  if (!beforeId || !afterId) {
    missing.push(makeRule("process_identity_missing", label));
  } else if (beforeId !== afterId) {
    failures.push(makeRule("process_replaced", label));
  }
  for (const violation of continuity.evaluated.violations) {
    const ruleName = violation && violation.rule;
    if (ruleName === "process_run_id_missing_before" || ruleName === "process_run_id_missing_after") {
      missing.push(makeRule("process_identity_missing", label));
    } else if (ruleName === "unclean_exit_unverified") {
      missing.push(makeRule("process_continuity_unverified", label));
    } else if (ruleName === "unclean_exit_detected_before_window") {
      missing.push(makeRule("process_continuity_preexisting_unclean", label));
    } else if (ruleName === "process_run_id_changed") {
      failures.push(makeRule("process_replaced", label));
    } else if (ruleName === "unclean_exit_detected") {
      failures.push(makeRule("unclean_exit_detected", label));
    } else if (ruleName) {
      failures.push(makeRule("process_continuity_violation", `${label}:${safeCode(ruleName)}`));
    }
  }
  const unclean = detail.uncleanExitCount;
  if (typeof unclean === "number" && unclean > 0 && !failures.some((item) => item.rule === "unclean_exit_detected")) {
    failures.push(makeRule("unclean_exit_detected", label));
  }
  return {
    failures,
    missing,
    summary: {
      before: beforeId,
      after: afterId,
      uncleanExitCount: typeof unclean === "number" ? unclean : null,
      pass: continuity.evaluated.pass === true,
    },
  };
}

// ── 六路 / 顺序三笔 / 故障注入 ───────────────────────────────────────────────

export function summarizeSixWayTiming(queries, lockWindow = null) {
  const list = Array.isArray(queries) ? queries : [];
  const timed = list.filter((q) => q && Number.isFinite(q.startMs) && Number.isFinite(q.endMs) && q.endMs >= q.startMs);
  if (list.length !== 6 || timed.length !== 6) {
    return { count: list.length, timed: timed.length, startSpreadMs: null, overlapCount: null, delayedCount: null, startedDuringLock: null, maxDurationMs: null };
  }
  const starts = list.map((q) => q.startMs);
  const startSpreadMs = Math.max(...starts) - Math.min(...starts);
  const durations = list.map((q) => Number.isFinite(q.durationMs) ? q.durationMs : q.endMs - q.startMs);
  let overlapCount = null;
  let delayedCount = null;
  let startedDuringLock = null;
  if (lockWindow && Number.isFinite(lockWindow.acquiredAtMs) && Number.isFinite(lockWindow.releasedAtMs)
      && lockWindow.releasedAtMs > lockWindow.acquiredAtMs) {
    const acq = lockWindow.acquiredAtMs;
    const rel = lockWindow.releasedAtMs;
    startedDuringLock = list.filter((q) => q.startMs < rel && q.startMs >= acq - THRESHOLDS.lockWindowSkewToleranceMs).length;
    overlapCount = list.filter((q) => q.startMs < rel && q.endMs > acq).length;
    delayedCount = list.filter((q) => q.startMs < rel && q.endMs >= rel - THRESHOLDS.delayedToleranceMs).length;
  }
  return {
    count: list.length,
    timed: timed.length,
    startSpreadMs,
    overlapCount,
    delayedCount,
    startedDuringLock,
    maxDurationMs: Math.max(...durations),
  };
}

export function evaluateSixWayEvidence(queries, { lockWindow = null } = {}) {
  const failures = [];
  const missing = [];
  const list = Array.isArray(queries) ? queries : [];
  if (list.length !== 6) missing.push(makeRule("six_way_count", `got_${list.length}`));
  list.forEach((query, index) => {
    const result = evaluateQueryResult(query, `six_${index}`);
    failures.push(...result.failures);
    missing.push(...result.missing);
  });
  const timing = summarizeSixWayTiming(list, lockWindow);
  if (timing.startSpreadMs !== null && timing.startSpreadMs > THRESHOLDS.sixWayMaxStartSpreadMs) {
    missing.push(makeRule("six_way_not_simultaneous", `${round1(timing.startSpreadMs)}ms`));
  }
  if (lockWindow) {
    if (timing.overlapCount === null) {
      missing.push(makeRule("fault_window_missing", "six_way_overlap"));
    } else if (timing.overlapCount !== 6) {
      missing.push(makeRule("six_way_lock_overlap_incomplete", `${timing.overlapCount}/6`));
    }
  }
  return { failures, missing, summary: timing };
}

export function evaluateFollowupEvidence(queries, label = "recovery", expectedCount = 3) {
  const failures = [];
  const missing = [];
  const list = Array.isArray(queries) ? queries : [];
  if (list.length !== expectedCount) missing.push(makeRule(`${label}_count`, `got_${list.length}`));
  let sequential = true;
  list.forEach((query, index) => {
    const result = evaluateQueryResult(query, `${label}_${index}`);
    failures.push(...result.failures);
    missing.push(...result.missing);
    if (index > 0 && query && list[index - 1]
        && Number.isFinite(query.startMs) && Number.isFinite(list[index - 1].endMs)
        && query.startMs < list[index - 1].endMs) {
      sequential = false;
    }
  });
  if (!sequential) missing.push(makeRule(`${label}_not_sequential`));
  return { failures, missing, summary: { count: list.length, sequential } };
}

export function computeTargetDelta(dbKey, before, after) {
  if (!before || !after || before.ok === false || after.ok === false) return null;
  const deltaNum = (b, a) => (Number.isFinite(b) && Number.isFinite(a) ? a - b : null);
  if (dbKey === "security") {
    const b = before.security && before.security.counts && before.security.counts.securityEvents;
    const a = after.security && after.security.counts && after.security.counts.securityEvents;
    if (!b || !a) return null;
    const countDelta = deltaNum(b.count, a.count);
    const maxSeqDelta = deltaNum(b.maxSeq, a.maxSeq);
    if (countDelta === null && maxSeqDelta === null) return null;
    return {
      changed: (countDelta !== null && countDelta > 0) || (maxSeqDelta !== null && maxSeqDelta > 0),
      securityEventsCount: countDelta,
      securityEventsMaxSeq: maxSeqDelta,
    };
  }
  if (dbKey === "audit") {
    const b = before.audit && before.audit.counts;
    const a = after.audit && after.audit.counts;
    if (!b || !a) return null;
    const parts = {
      accessLogCount: deltaNum(b.accessLog?.count, a.accessLog?.count),
      accessLogMaxId: deltaNum(b.accessLog?.maxId, a.accessLog?.maxId),
      budgetRows: deltaNum(b.questionBudgetState?.rows, a.questionBudgetState?.rows),
      budgetMaxUpdatedAt: deltaNum(b.questionBudgetState?.maxUpdatedAt, a.questionBudgetState?.maxUpdatedAt),
      budgetCallsSum: deltaNum(b.questionBudgetState?.callsSum, a.questionBudgetState?.callsSum),
      budgetAttemptsSum: deltaNum(b.questionBudgetState?.attemptsSum, a.questionBudgetState?.attemptsSum),
      budgetIdempotencyCount: deltaNum(b.questionBudgetIdempotency?.count, a.questionBudgetIdempotency?.count),
      traceEventsCount: deltaNum(b.traceEvents?.count, a.traceEvents?.count),
    };
    if (Object.values(parts).every((value) => value === null)) return null;
    return {
      changed: Object.values(parts).some((value) => value !== null && value > 0),
      ...parts,
    };
  }
  return null;
}

export function evaluateFaultInjection(arm) {
  const failures = [];
  const missing = [];
  const fail = (rule, detail) => failures.push(makeRule(rule, detail));
  const miss = (rule, detail) => missing.push(makeRule(rule, detail));
  const lock = arm && arm.lock;
  if (!lock || typeof lock !== "object") {
    miss("lock_evidence_missing", "lock");
  } else {
    if (lock.spawnError) miss("lock_process_spawn_failed", safeCode(lock.spawnError));
    if (lock.acquired !== true) miss("lock_not_acquired", safeCode(lock.failure ?? "not_acquired"));
    if (lock.rolledBack !== true) miss("lock_not_rolled_back", safeCode(lock.failure ?? "rollback_unconfirmed"));
    if (lock.acquired === true) {
      const held = Number(lock.heldMs);
      if (!Number.isFinite(held)) miss("lock_hold_missing", "lock");
      else if (held < THRESHOLDS.lockHoldMinMs) miss("lock_hold_too_short", `${round1(held)}ms`);
      else if (held > THRESHOLDS.lockHoldMaxMs) miss("lock_hold_out_of_spec", `${round1(held)}ms`);
      if (lock.processExitCode !== 0) {
        miss("lock_process_incomplete",
          lock.processExitCode === null || lock.processExitCode === undefined ? "exit_missing" : `exit_${lock.processExitCode}`);
      }
    }
    const contention = lock.contention;
    if (!contention || contention.busy !== true) {
      miss("lock_contention_not_observed", safeCode(contention?.code ?? "not_busy"));
    }
  }
  const window = arm && arm.faultWindow;
  if (!window || !Number.isFinite(window.acquiredAtMs) || !Number.isFinite(window.releasedAtMs)
      || window.releasedAtMs <= window.acquiredAtMs) {
    miss("fault_window_missing", "lock");
  }
  const delta = computeTargetDelta(arm?.dbKey, arm?.db?.before, arm?.db?.afterQueries);
  if (delta === null) miss("db_delta_unavailable", safeCode(arm?.dbKey ?? "unknown"));
  else if (delta.changed !== true) fail("target_write_not_observed", safeCode(arm?.dbKey ?? "unknown"));

  const timing = summarizeSixWayTiming(arm?.sixWay, window || null);
  if (timing.delayedCount === null) {
    miss("six_way_timing_missing", "six");
  } else if (delta !== null && delta.changed === true && timing.delayedCount < 1) {
    miss("write_wait_not_observed", safeCode(arm?.dbKey ?? "unknown"));
  }
  return {
    failures,
    missing,
    summary: {
      heldMs: lock && Number.isFinite(Number(lock.heldMs)) ? Number(lock.heldMs) : null,
      contentionBusy: Boolean(lock && lock.contention && lock.contention.busy === true),
      delayedCount: timing.delayedCount,
      overlapCount: timing.overlapCount,
      targetDelta: delta,
    },
  };
}

export function evaluateArm(arm, options = {}) {
  const failures = [];
  const missing = [];
  if (!arm || typeof arm !== "object") {
    missing.push(makeRule("arm_evidence_missing", "arm"));
    return { verdict: "BLOCKED", failures: dedupeRules(failures), missing: dedupeRules(missing), summary: null };
  }
  if (arm.harnessError) missing.push(makeRule("harness_error", safeCode(arm.harnessError)));
  const kind = arm.kind;
  const lockWindow = kind === "injected" ? arm.faultWindow : null;

  const probe = evaluateProbeEvidence(arm.probe);
  failures.push(...probe.failures);
  missing.push(...probe.missing);

  const eventLoop = evaluateEventLoopEvidence(arm.eventLoop, kind === "injected" ? "injected" : "control");
  failures.push(...eventLoop.failures);
  missing.push(...eventLoop.missing);

  const sixWay = evaluateSixWayEvidence(arm.sixWay, { lockWindow });
  failures.push(...sixWay.failures);
  missing.push(...sixWay.missing);

  let followup = null;
  let fault = null;
  if (kind === "injected") {
    const recoveryQueries = arm.recovery && arm.recovery.queries;
    const recovery = evaluateFollowupEvidence(recoveryQueries, "recovery", 3);
    failures.push(...recovery.failures);
    missing.push(...recovery.missing);
    followup = recovery;
    if (!arm.recovery || typeof arm.recovery !== "object") {
      missing.push(makeRule("recovery_evidence_missing", "recovery"));
    } else if (!arm.recovery.lockCleared || arm.recovery.lockCleared.acquired !== true) {
      missing.push(makeRule("lock_not_cleared", safeCode(arm.recovery.lockCleared?.code ?? "not_cleared")));
    }
    fault = evaluateFaultInjection(arm);
    failures.push(...fault.failures);
    missing.push(...fault.missing);
  } else {
    const control = evaluateFollowupEvidence(arm.followup, "followup", 3);
    failures.push(...control.failures);
    missing.push(...control.missing);
    followup = control;
  }

  const continuity = evaluateProcessContinuityResult(arm.process?.continuity, "arm");
  failures.push(...continuity.failures);
  missing.push(...continuity.missing);
  if (options.expectedProcessRunId) {
    const beforeId = arm.process?.continuity?.before?.processRunId ?? null;
    const afterId = arm.process?.continuity?.after?.processRunId ?? null;
    if (!beforeId || !afterId) {
      missing.push(makeRule("process_identity_missing", "arm"));
    } else if (beforeId !== options.expectedProcessRunId || afterId !== options.expectedProcessRunId) {
      failures.push(makeRule("process_replaced", "arm"));
    }
  }

  const failureRules = dedupeRules(failures);
  const missingRules = dedupeRules(missing);
  return {
    verdict: verdictFrom(failureRules, missingRules),
    failures: failureRules,
    missing: missingRules,
    summary: {
      dbKey: arm.dbKey ?? null,
      kind: kind ?? null,
      probe: probe.summary,
      sixWay: sixWay.summary,
      followup: followup ? followup.summary : null,
      eventLoop: eventLoop.summary,
      process: continuity.summary,
      fault: fault ? fault.summary : null,
      recoveryLockCleared: arm.recovery?.lockCleared ?? null,
    },
  };
}

// ── AP-00 ────────────────────────────────────────────────────────────────────

export function imageMatchesExpected(expectedImage, stack = {}) {
  if (typeof expectedImage !== "string" || !expectedImage) return false;
  const expected = expectedImage.toLowerCase();
  if (expected.startsWith("sha256:")) {
    return String(stack.imageId || "").toLowerCase() === expected;
  }
  if (expected.includes("@sha256:")) {
    const digests = Array.isArray(stack.repoDigests) ? stack.repoDigests.map((item) => String(item).toLowerCase()) : [];
    return digests.includes(expected) || String(stack.configImage || "").toLowerCase() === expected;
  }
  return false;
}

export function evaluateAp00(evidence) {
  const failures = [];
  const missing = [];
  const fail = (rule, detail) => failures.push(makeRule(rule, detail));
  const miss = (rule, detail) => missing.push(makeRule(rule, detail));
  const ev = evidence && typeof evidence === "object" ? evidence : {};

  const stack = ev.stack && typeof ev.stack === "object" ? ev.stack : {};
  if (stack.inspectOk !== true) miss("container_inspect_failed", "stack");
  if (stack.running !== true) miss("container_not_running", "stack");
  const sharedDemo = stack.sharedDemoContainer === true
    || String(stack.composeProject || "").toLowerCase() === "lucy-demo"
    || stack.volumeIsSharedDemo === true
    || /^lucy-demo(?:$|-)/i.test(String(stack.containerName || ""));
  if (sharedDemo) miss("shared_demo_stack_refused", "stack");
  if (!String(stack.composeProject || "").trim()) miss("compose_project_missing", "stack");
  if (stack.volumeType !== "volume" || !String(stack.volumeName || "").trim()) miss("volume_unverified", "stack");

  const expectedImage = String(stack.expectedImage || "").trim();
  const immutable = /^(?:sha256:[0-9a-f]{64}|[^@\s]+@sha256:[0-9a-f]{64})$/i.test(expectedImage);
  if (!expectedImage || !immutable) miss("expected_image_missing_or_non_immutable", "stack");
  else if (!imageMatchesExpected(expectedImage, stack)) miss("image_mismatch", "stack");

  const version = ev.version && typeof ev.version === "object" ? ev.version : {};
  if (version.transportError || version.status !== 200 || version.ok !== true) {
    miss("version_unverified", safeCode(version.transportError ?? "http_" + version.status));
  } else {
    if (!String(version.gitSha || "").trim()) miss("git_sha_missing", "version");
    if (typeof version.gitDirty !== "boolean") miss("git_dirty_missing", "version");
    if (version.expectedGitSha && String(version.gitSha || "").toLowerCase() !== String(version.expectedGitSha).toLowerCase()) {
      miss("git_sha_mismatch", "version");
    }
  }

  const clock = ev.clock && typeof ev.clock === "object" ? ev.clock : {};
  if (!Number.isFinite(clock.skewMs)) miss("clock_unverified", "clock");
  else if (Math.abs(clock.skewMs) > THRESHOLDS.maxClockSkewMs) miss("clock_skew_exceeded", `${round1(clock.skewMs)}ms`);

  const admin = ev.admin && typeof ev.admin === "object" ? ev.admin : {};
  if (admin.transportError || admin.status !== 200) {
    miss("admin_identity_unverified", safeCode(admin.transportError ?? "http_" + admin.status));
  } else if (admin.ok !== true || admin.idPresent !== true || admin.enabled !== true || !String(admin.role || "").trim()) {
    miss("admin_identity_incomplete", "admin");
  }

  const mcp = ev.mcp && typeof ev.mcp === "object" ? ev.mcp : {};
  if (mcp.sessionPoolSize !== 6 || mcp.sessionsOk !== 6) {
    miss("mcp_session_pool_incomplete", `${mcp.sessionsOk ?? 0}/${mcp.sessionPoolSize ?? 0}`);
  }
  if (mcp.initTransportError || mcp.initStatus !== 200 || mcp.initOk !== true || mcp.sessionIdPresent !== true) {
    miss("mcp_identity_unverified", safeCode(mcp.initTransportError ?? "http_" + mcp.initStatus));
  }
  const toolsList = mcp.toolsList && typeof mcp.toolsList === "object" ? mcp.toolsList : {};
  if (toolsList.transportError || toolsList.status !== 200 || toolsList.ok !== true) {
    miss("mcp_tools_list_unverified", safeCode(toolsList.transportError ?? "http_" + toolsList.status));
  } else if (toolsList.hasLucyQuery !== true) {
    miss("mcp_query_tool_missing", "tools/list");
  }

  const truth = evaluateBaselineTruth(ev.truth);
  failures.push(...truth.failures);
  missing.push(...truth.missing);

  const database = ev.database && typeof ev.database === "object" ? ev.database : {};
  for (const dbKey of ["security", "audit"]) {
    const db = database[dbKey];
    if (!db || typeof db !== "object") {
      miss("db_snapshot_missing", dbKey);
      continue;
    }
    if (db.exists !== true) miss("db_file_missing", dbKey);
    else {
      if (db.writable !== true) miss("db_not_writable", dbKey);
      if (db.error) miss("db_unreadable", `${dbKey}:${safeCode(db.error)}`);
      if (db.journalMode !== "wal") miss("db_not_wal", `${dbKey}:${safeCode(db.journalMode ?? "unknown")}`);
      if (db.synchronous !== 2) miss("db_not_full_sync", `${dbKey}:${safeCode(db.synchronous ?? "unknown")}`);
    }
  }
  const recon = database.recon && typeof database.recon === "object" ? database.recon : null;
  if (!recon) {
    miss("db_reconciliation_missing", "recon");
  } else {
    if (recon.readable !== true) miss("db_reconciliation_missing", "recon");
    if (recon.requiredTablesPresent !== true) miss("required_table_missing", "recon");
    if (recon.budgetRowsReadable !== true) miss("budget_rows_unverified", "recon");
    if (recon.cursorAheadOfSource === true) fail("projection_cursor_ahead_of_source", "recon");
    else if (recon.cursorAheadOfSource === null || recon.cursorAheadOfSource === undefined) {
      miss("projection_cursor_unverified", "recon");
    }
  }

  const ownership = ev.ownership && typeof ev.ownership === "object" ? ev.ownership : {};
  const heartbeat = ownership.heartbeat && typeof ownership.heartbeat === "object" ? ownership.heartbeat : null;
  if (!heartbeat || !Number.isInteger(heartbeat.pid) || heartbeat.pid <= 0 || !String(heartbeat.processRunId || "").trim()) {
    miss("heartbeat_unavailable", "ownership");
  }
  if (!ownership.threads || !Number.isInteger(ownership.threads.count) || ownership.threads.count < 1) {
    miss("thread_ownership_unverified", "ownership");
  }
  if (ownership.appHoldsSecurity !== true || ownership.appHoldsAudit !== true) {
    miss("db_handle_ownership_unverified", "ownership");
  }
  if (Array.isArray(ownership.otherHolderPids) && ownership.otherHolderPids.length > 0) {
    miss("unexpected_db_holder", String(ownership.otherHolderPids.length));
  }
  const faultSwitches = ownership.faultSwitches && typeof ownership.faultSwitches === "object"
    ? ownership.faultSwitches
    : null;
  if (!faultSwitches || faultSwitches.checked !== true) {
    miss("fault_switches_unverified", "ownership");
  } else if (Array.isArray(faultSwitches.enabled) && faultSwitches.enabled.length > 0) {
    miss("fault_switch_enabled", faultSwitches.enabled.map((key) => safeCode(key)).join(","));
  }

  const continuity = evaluateProcessContinuityResult(ev.continuity, "ap00");
  failures.push(...continuity.failures);
  missing.push(...continuity.missing);

  const selfTest = ev.detectorSelfTest && typeof ev.detectorSelfTest === "object" ? ev.detectorSelfTest : null;
  if (!selfTest) {
    miss("detector_self_test_missing", "detector");
  } else if (selfTest.pass !== true) {
    const failedNames = Array.isArray(selfTest.cases)
      ? selfTest.cases.filter((item) => item && item.pass !== true).map((item) => safeCode(item.name)).join(",")
      : "";
    fail("detector_self_test_failed", failedNames || "unknown");
  }

  const failureRules = dedupeRules(failures);
  const missingRules = dedupeRules(missing);
  return {
    verdict: verdictFrom(failureRules, missingRules),
    failures: failureRules,
    missing: missingRules,
    summary: {
      image: {
        matched: imageMatchesExpected(expectedImage, stack),
        expectedImmutable: immutable,
        imageIdRecorded: Boolean(stack.imageId),
      },
      version: {
        gitSha: version.gitSha ?? null,
        gitDirty: typeof version.gitDirty === "boolean" ? version.gitDirty : null,
      },
      clockSkewMs: Number.isFinite(clock.skewMs) ? clock.skewMs : null,
      database: recon ? {
        requiredTablesPresent: recon.requiredTablesPresent === true,
        securityMaxSeq: recon.securityMaxSeq ?? null,
        projectionCursorMax: recon.projectionCursorMax ?? null,
        projectionLag: recon.projectionLag ?? null,
        budgetRowsReadable: recon.budgetRowsReadable === true,
      } : null,
      threads: ownership.threads ?? null,
      continuity: continuity.summary,
      detectorSelfTestPass: selfTest ? selfTest.pass === true : null,
    },
  };
}

// ── 整套判定 ─────────────────────────────────────────────────────────────────

export function evaluateRun({ configValidation, ap00, armResults, overallContinuity, redaction } = {}) {
  const failures = [];
  const missing = [];
  if (!configValidation || configValidation.ok !== true) {
    for (const item of configValidation?.missing ?? ["config_missing"]) missing.push(makeRule(`config_missing:${item}`));
    for (const item of configValidation?.invalid ?? []) missing.push(makeRule(`config_invalid:${item}`));
  }
  if (configValidation && configValidation.ok === true) {
    if (!ap00 || typeof ap00 !== "object") {
      missing.push(makeRule("ap00_missing", "ap00"));
    } else {
      failures.push(...(ap00.failures ?? []));
      missing.push(...(ap00.missing ?? []));
      if (ap00.verdict !== "PASS") {
        const failureRules = dedupeRules(failures);
        const missingRules = dedupeRules(missing);
        return {
          verdict: verdictFrom(failureRules, missingRules),
          failures: failureRules,
          missing: missingRules,
          summary: { ap00: ap00.verdict, arms: null },
        };
      }
      for (const dbKey of ["security", "audit"]) {
        for (const kind of ["control", "injected"]) {
          const result = armResults && armResults[dbKey] ? armResults[dbKey][kind] : null;
          if (!result) {
            missing.push(makeRule("arm_missing", `${dbKey}:${kind}`));
          } else {
            failures.push(...(result.failures ?? []));
            missing.push(...(result.missing ?? []));
          }
        }
      }
      const continuity = evaluateProcessContinuityResult(overallContinuity, "overall");
      failures.push(...continuity.failures);
      missing.push(...continuity.missing);
    }
  }
  if (!redaction || !redaction.leakCheck || redaction.leakCheck.clean !== true) {
    missing.push(makeRule("redaction_unverified", "report"));
  }
  const failureRules = dedupeRules(failures);
  const missingRules = dedupeRules(missing);
  const armVerdicts = {};
  for (const dbKey of ["security", "audit"]) {
    armVerdicts[dbKey] = {};
    for (const kind of ["control", "injected"]) {
      const result = armResults && armResults[dbKey] ? armResults[dbKey][kind] : null;
      armVerdicts[dbKey][kind] = result ? result.verdict : null;
    }
  }
  return {
    verdict: verdictFrom(failureRules, missingRules),
    failures: failureRules,
    missing: missingRules,
    summary: {
      ap00: ap00 ? ap00.verdict : null,
      arms: armVerdicts,
      continuity: overallContinuity?.evaluated?.pass === true,
    },
  };
}

// ── 脱敏 ─────────────────────────────────────────────────────────────────────

const SECRET_KEY_RE = /^(?:password|passwd|pwd|token|secret|api[_-]?key|authorization|cookie|credential|credentials|bearer|session_?id|mcp[-_]?session[-_]?id|headers|rawBody|bodyText|sql|sql_text|query_preview|args_summary|message)$/i;

export function buildSecretList({ adminCookie, mcpToken } = {}) {
  const values = new Set();
  const add = (value) => {
    const text = String(value ?? "").trim();
    if (text.length >= 4) values.add(text);
  };
  add(adminCookie);
  add(mcpToken);
  if (typeof adminCookie === "string") {
    for (const part of adminCookie.split(";")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      add(trimmed);
      const idx = trimmed.indexOf("=");
      if (idx >= 0) add(trimmed.slice(idx + 1).trim());
    }
  }
  return [...values].sort((a, b) => b.length - a.length);
}

export function sanitizeReport(value, secrets = []) {
  const list = Array.isArray(secrets) ? secrets.filter((item) => typeof item === "string" && item.length >= 4) : [];
  const scrubString = (text) => {
    let out = String(text);
    for (const secret of list) out = out.split(secret).join("[REDACTED]");
    out = out.replace(/\bBearer\s+[A-Za-z0-9._~+\/-]{8,}/gi, "Bearer [REDACTED]");
    return out;
  };
  const walk = (node, depth = 0) => {
    if (depth > 24) return "[TRUNCATED]";
    if (node === null || node === undefined) return node;
    if (typeof node === "string") return scrubString(node);
    if (typeof node === "number" || typeof node === "boolean") return node;
    if (Array.isArray(node)) return node.map((item) => walk(item, depth + 1));
    if (typeof node === "object") {
      const out = {};
      for (const [key, item] of Object.entries(node)) {
        if (SECRET_KEY_RE.test(key)) {
          out[key] = "[REDACTED]";
        } else {
          out[key] = walk(item, depth + 1);
        }
      }
      return out;
    }
    return scrubString(String(node));
  };
  return walk(value, 0);
}

export function scanReportForLeaks(serialized, secrets = []) {
  const text = String(serialized ?? "");
  const categories = new Set();
  const list = Array.isArray(secrets) ? secrets.filter((item) => typeof item === "string" && item.length >= 6) : [];
  for (const secret of list) {
    if (text.includes(secret)) {
      categories.add("secret_literal");
      break;
    }
  }
  if (/\bBearer\s+[A-Za-z0-9._~+\/-]{16,}/.test(text)) categories.add("bearer_pattern");
  return { clean: categories.size === 0, categories: [...categories] };
}

// ── 判定器负控自证（AP-00 要求：识别遗漏、伪成功、额外进程更替） ──────────────

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function syntheticContinuity(runId = "run-synthetic-1") {
  return {
    before: { processRunId: runId, uncleanExitCount: 0, sinceMs: 1_700_000_000_000 },
    after: { processRunId: runId, uncleanExitCount: 0, lastUncleanExit: null },
    evaluated: {
      pass: true,
      verdict: "PASS",
      violations: [],
      detail: { processRunIdBefore: runId, processRunIdAfter: runId, uncleanExitCount: 0 },
    },
  };
}

function syntheticProbe() {
  const observeMs = THRESHOLDS.observeMinMs;
  const start = 1_700_000_000_000;
  const ticks = Math.ceil(observeMs / THRESHOLDS.probeIntervalMs);
  const livez = [];
  const livenessProgress = [];
  for (let i = 0; i < ticks; i += 1) {
    const t = start + i * THRESHOLDS.probeIntervalMs;
    livez.push({ tickId: i, endpoint: "livez", startMs: t, endMs: t + 4, durationMs: 4, status: 200, ok: true, error: null });
    livenessProgress.push({ tickId: i, endpoint: "liveness-progress", startMs: t, endMs: t + 5, durationMs: 5, status: 200, ok: true, error: null });
  }
  return {
    exitCode: 0,
    spawnError: null,
    startSeen: true,
    endSeen: true,
    plannedStartAtMs: start,
    plannedEndAtMs: start + observeMs,
    endedAtMs: start + observeMs + 50,
    eventCount: ticks * 2 + 2,
    stderrBytes: 0,
    samples: { livez, livenessProgress },
  };
}

function syntheticQuery(startMs, durationMs = 50) {
  return {
    label: "synthetic",
    sessionIndex: 0,
    startMs,
    endMs: startMs + durationMs,
    durationMs,
    status: 200,
    transportError: null,
    jsonRpcError: null,
    isError: false,
    errorCode: null,
    resultPresent: true,
    observed: { rowCount: EXPECTED_TRUTH.rowCount, totalAmount: EXPECTED_TRUTH.totalAmount },
    resultRowCount: 1,
  };
}

function syntheticDatabaseSnapshot({ securityCount = 10, securityMaxSeq = 10, accessLogCount = 5, budgetUpdatedAt = 100, budgetCalls = 2 } = {}) {
  return {
    ok: true,
    security: {
      exists: true,
      writable: true,
      mode: "600",
      uid: 10001,
      gid: 10001,
      sizeBytes: 4096,
      journalMode: "wal",
      synchronous: 2,
      tables: { security_events: true, projection_cursors: true, pending_operations: true, schema_meta: true },
      counts: {
        securityEvents: { count: securityCount, maxSeq: securityMaxSeq },
        projectionCursors: [{ projector: "audit", lastSeq: securityMaxSeq }],
        pendingOperations: { count: 0 },
      },
      error: null,
    },
    audit: {
      exists: true,
      writable: true,
      mode: "600",
      uid: 10001,
      gid: 10001,
      sizeBytes: 8192,
      journalMode: "wal",
      synchronous: 2,
      tables: { access_log: true, question_budget_state: true, question_budget_idempotency: true, trace_events: true },
      counts: {
        accessLog: { count: accessLogCount, maxId: accessLogCount },
        questionBudgetState: { rows: 1, maxUpdatedAt: budgetUpdatedAt, callsSum: budgetCalls, attemptsSum: budgetCalls },
        questionBudgetIdempotency: { count: budgetCalls },
        traceEvents: { count: 3 },
      },
      error: null,
    },
    recon: {
      readable: true,
      requiredTablesPresent: true,
      securityMaxSeq,
      projectionCursorMax: securityMaxSeq,
      projectionLag: 0,
      cursorAheadOfSource: false,
      budgetRowsReadable: true,
      errors: [],
    },
    error: null,
  };
}

function syntheticArm(dbKey, kind) {
  const observeMs = THRESHOLDS.observeMinMs;
  const start = 1_800_000_000_000;
  const probe = syntheticProbe();
  const before = syntheticDatabaseSnapshot();
  const after = dbKey === "security"
    ? syntheticDatabaseSnapshot({ securityCount: 16, securityMaxSeq: 16, accessLogCount: 5, budgetUpdatedAt: 100, budgetCalls: 2 })
    : syntheticDatabaseSnapshot({ securityCount: 10, securityMaxSeq: 10, accessLogCount: 11, budgetUpdatedAt: 110000, budgetCalls: 8 });
  let queries;
  let followup = null;
  let recovery = null;
  let lock = null;
  let faultWindow = null;
  if (kind === "injected") {
    const acquiredAtMs = start + 700;
    const releasedAtMs = acquiredAtMs + THRESHOLDS.lockHoldMs;
    queries = Array.from({ length: 6 }, (_, i) => syntheticQuery(acquiredAtMs + 10 + i, releasedAtMs - acquiredAtMs + 60));
    const firstStart = releasedAtMs + 200;
    const recoveryQueries = [0, 1, 2].map((i) => syntheticQuery(firstStart + i * 60, 30));
    recovery = {
      queries: recoveryQueries,
      lockCleared: { acquired: true, elapsedMs: 3, code: null },
      lockClearError: null,
    };
    lock = {
      acquired: true,
      dbKey,
      acquiredAtMs,
      releasedAtMs,
      heldMs: releasedAtMs - acquiredAtMs,
      requestedHoldMs: THRESHOLDS.lockHoldMs,
      rolledBack: true,
      contention: { busy: true, elapsedMs: 120, code: "SQLITE_BUSY" },
      processExitCode: 0,
      spawnError: null,
      failure: null,
    };
    faultWindow = { acquiredAtMs, releasedAtMs, clockSkewMs: 0 };
  } else {
    queries = Array.from({ length: 6 }, (_, i) => syntheticQuery(start + 1000 + i, 50));
    const firstStart = start + 1100;
    followup = [0, 1, 2].map((i) => syntheticQuery(firstStart + i * 60, 30));
  }
  return {
    id: `${dbKey}:${kind}`,
    dbKey,
    kind,
    startedAtMs: start,
    endedAtMs: start + observeMs + 100,
    observeMs,
    harnessError: null,
    probe,
    eventLoop: { before: { maxMs: 10, p99Ms: 2 }, after: { maxMs: 15, p99Ms: 3 } },
    sixWay: queries,
    followup,
    lock,
    faultWindow,
    db: { before, afterQueries: after, deltaWaitMs: 100, snapshotError: null },
    recovery,
    process: {
      continuity: syntheticContinuity(kind === "injected" ? "run-synthetic-1" : "run-synthetic-1"),
      processRunIdBefore: "run-synthetic-1",
      processRunIdAfter: "run-synthetic-1",
    },
  };
}

function syntheticAp00() {
  const imageId = "sha256:" + "a".repeat(64);
  return {
    configOk: true,
    stack: {
      inspectOk: true,
      running: true,
      containerName: "lucy-req0136-uat-lucy-1",
      sharedDemoContainer: false,
      composeProject: "lucy-req0136-uat",
      composeService: "lucy",
      volumeName: "lucy-req0136-uat_lucy-data",
      volumeType: "volume",
      volumeIsSharedDemo: false,
      imageId,
      configImage: "project-lucy:req0136",
      repoDigests: [],
      expectedImage: imageId,
    },
    version: {
      status: 200,
      ok: true,
      gitSha: "b".repeat(40),
      gitDirty: false,
      expectedGitSha: null,
      transportError: null,
    },
    clock: { skewMs: 2, hostMs: 1_700_000_000_000, containerMs: 1_700_000_000_002 },
    admin: {
      status: 200,
      ok: true,
      mode: "required",
      role: "owner",
      enabled: true,
      idPresent: true,
      transportError: null,
    },
    mcp: {
      sessionsOk: 6,
      sessionPoolSize: 6,
      initStatus: 200,
      initOk: true,
      sessionIdPresent: true,
      initTransportError: null,
      toolsList: { status: 200, ok: true, count: 12, hasLucyQuery: true, transportError: null },
    },
    truth: syntheticQuery(1_700_000_000_000),
    database: syntheticDatabaseSnapshot(),
    ownership: {
      heartbeat: {
        pid: 1234,
        processRunId: "run-synthetic-1",
        generation: 1,
        startedAt: "2026-12-27T00:00:00.000Z",
        updatedAt: "2026-12-27T00:01:00.000Z",
        cleanExit: false,
      },
      threads: { count: 8, names: { node: 1, libuv: 4 } },
      holders: {
        security: [{ pid: 1234, comm: "node", isApp: true }],
        audit: [{ pid: 1234, comm: "node", isApp: true }],
      },
      appHoldsSecurity: true,
      appHoldsAudit: true,
      otherHolderPids: [],
      faultSwitches: { checked: true, enabled: [], observedKeys: [] },
    },
    continuity: syntheticContinuity("run-synthetic-1"),
    detectorSelfTest: { pass: true, cases: [] },
  };
}

export function runDetectorSelfTest() {
  const cases = [];
  const record = (name, expected, result) => {
    const actual = result.verdict;
    cases.push({
      name,
      expected,
      actual,
      pass: actual === expected,
      failures: (result.failures ?? []).map((item) => item.rule),
      missing: (result.missing ?? []).map((item) => item.rule),
    });
  };

  const baseAp00 = syntheticAp00();
  const baseControl = syntheticArm("security", "control");
  const baseInjected = syntheticArm("security", "injected");

  record("positive_ap00_pass", "PASS", evaluateAp00(baseAp00));
  record("positive_control_pass", "PASS", evaluateArm(baseControl));
  record("positive_injected_pass", "PASS", evaluateArm(baseInjected));

  const wrongImage = cloneJson(baseAp00);
  wrongImage.stack.imageId = "sha256:" + "f".repeat(64);
  record("wrong_image_blocks", "BLOCKED", evaluateAp00(wrongImage));

  const missingCapture = cloneJson(baseControl);
  missingCapture.probe.startSeen = false;
  missingCapture.probe.endSeen = false;
  missingCapture.probe.exitCode = null;
  missingCapture.probe.samples.livez = [];
  record("missing_capture_blocks", "BLOCKED", evaluateArm(missingCapture));

  const fakeSuccess = cloneJson(baseInjected);
  fakeSuccess.sixWay[0].observed.rowCount = 5;
  record("fake_success_detected", "FAIL", evaluateArm(fakeSuccess));

  const proxyOnlyError = cloneJson(baseInjected);
  proxyOnlyError.sixWay[2].jsonRpcError = { code: -32000 };
  proxyOnlyError.sixWay[2].resultPresent = false;
  record("proxy_only_error_detected", "FAIL", evaluateArm(proxyOnlyError));

  const processReplacement = cloneJson(baseInjected);
  processReplacement.process.continuity.after.processRunId = "run-synthetic-2";
  processReplacement.process.continuity.evaluated.detail.processRunIdAfter = "run-synthetic-2";
  record("process_replacement_detected", "FAIL", evaluateArm(processReplacement));

  const faultNotHit = cloneJson(baseInjected);
  faultNotHit.lock.contention = { busy: false, elapsedMs: 12, code: null };
  record("fault_not_hit_blocks", "BLOCKED", evaluateArm(faultNotHit));

  const writeNotWaited = cloneJson(baseInjected);
  const rel = writeNotWaited.faultWindow.releasedAtMs;
  const acq = writeNotWaited.faultWindow.acquiredAtMs;
  writeNotWaited.sixWay.forEach((query) => {
    query.startMs = acq + 20;
    query.endMs = rel - 400;
    query.durationMs = query.endMs - query.startMs;
  });
  record("write_wait_unproven_blocks", "BLOCKED", evaluateArm(writeNotWaited));

  const configValidation = validateConfig({
    container: "lucy-req0136-uat-lucy-1",
    web: "http://127.0.0.1:55181",
    mcp: "http://127.0.0.1:57883/mcp",
    expectedImage: baseAp00.stack.expectedImage,
    adminCookie: "placeholder",
    mcpToken: "placeholder",
    outDir: "/tmp/req0136-selftest-out",
    observeMs: THRESHOLDS.observeMinMs,
  });
  const fullArmResults = () => ({
    security: {
      control: evaluateArm(syntheticArm("security", "control")),
      injected: evaluateArm(syntheticArm("security", "injected")),
    },
    audit: {
      control: evaluateArm(syntheticArm("audit", "control")),
      injected: evaluateArm(syntheticArm("audit", "injected")),
    },
  });
  const ap00Result = evaluateAp00(baseAp00);
  const overallPositive = evaluateRun({
    configValidation,
    ap00: ap00Result,
    armResults: fullArmResults(),
    overallContinuity: syntheticContinuity("run-synthetic-1"),
    redaction: { leakCheck: { clean: true, categories: [] } },
  });
  record("positive_overall_pass", "PASS", overallPositive);

  const missingArmResults = fullArmResults();
  missingArmResults.audit.injected = null;
  const overallMissingArm = evaluateRun({
    configValidation,
    ap00: ap00Result,
    armResults: missingArmResults,
    overallContinuity: syntheticContinuity("run-synthetic-1"),
    redaction: { leakCheck: { clean: true, categories: [] } },
  });
  record("missing_arm_blocks", "BLOCKED", overallMissingArm);

  const replacedArmResults = fullArmResults();
  const replacedContinuity = syntheticContinuity("run-synthetic-1");
  replacedContinuity.after.processRunId = "run-synthetic-2";
  replacedContinuity.evaluated.pass = false;
  replacedContinuity.evaluated.detail.processRunIdAfter = "run-synthetic-2";
  replacedContinuity.evaluated.violations = [{ rule: "process_run_id_changed" }];
  const overallReplaced = evaluateRun({
    configValidation,
    ap00: ap00Result,
    armResults: replacedArmResults,
    overallContinuity: replacedContinuity,
    redaction: { leakCheck: { clean: true, categories: [] } },
  });
  record("overall_process_replacement_detected", "FAIL", overallReplaced);

  return { pass: cases.every((item) => item.pass), cases };
}
