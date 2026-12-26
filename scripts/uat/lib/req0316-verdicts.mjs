// Keep first failures and evidence gaps separate. A missing sample is never 0.
export function combinedVerdict(verdicts) {
  if (verdicts.includes("FAIL")) return "FAIL";
  return verdicts.length && verdicts.every(v => v === "PASS") ? "PASS" : "BLOCKED";
}

function continuityVerdict(check) {
  if (check?.pass === true) return "PASS";
  const gaps = ["process_run_id_missing_before", "process_run_id_missing_after", "unclean_exit_unverified"];
  return check?.violations?.some(v => !gaps.includes(v.rule)) ? "FAIL" : "BLOCKED";
}

export function traceVerdict(d) {
  const legacy = d.autoVacuum === 0;
  const control = d.autoVacuum === 2;
  const continuity = continuityVerdict(d.continuity);
  const failed = continuity === "FAIL" || d.p99Ms >= 150 || d.serverEventLoopMaxMs >= 50
    || d.confirmedStall || d.dbstat || d.vacuumWarns > 1 || (control && d.vacuumWarns > 0)
    || d.purge?.errors > 0 || (d.probeSampleCount > 0 && d.probe200Count < d.probeSampleCount)
    || d.healthFailures > 0 || d.cleanup?.remaining > 0 || d.purgeFailed;
  const complete = (legacy || control) && d.seed?.ok === true && d.seed.auto === d.autoVacuum
    && (!legacy || d.seed.bytes >= 512 * 1024 ** 2)
    && d.seed.inserted === 50_000 && d.purge?.triggered === true && d.purge.errors === 0
    && Number.isSafeInteger(d.purge.remaining) && d.purge.remaining >= 0 && d.purge.remaining < 50_000
    && d.probeSampleCount > 0 && d.probe200Count === d.probeSampleCount
    && d.healthSampleCount > 0 && d.healthFailures === 0 && d.cleanEventLoopWindow?.clean === true
    && Number.isFinite(d.p99Ms) && Number.isFinite(d.serverEventLoopMaxMs)
    && d.cleanup?.remaining === 0 && d.purgeFailed === false
    && d.dbstat === false && d.confirmedStall === false && Number.isSafeInteger(d.vacuumWarns)
    && continuity === "PASS";
  const modeVerdict = failed ? "FAIL" : !complete ? "BLOCKED"
    : d.vacuumWarns === (legacy ? 1 : 0) ? "PASS" : "FAIL";
  return { modeVerdict, verdict: !legacy && modeVerdict === "PASS" ? "BLOCKED" : modeVerdict };
}

// Only the main process's commit of this batch may supply slice timings.
// Emit a small projection of the original rows for independent replay.
export function compileEvidence(entries, { processRunId, sinceMs, untilMs, policyVersion, previousVersion, compileGeneration }) {
  const rows = [];
  if (processRunId && policyVersion && previousVersion && policyVersion !== previousVersion
      && Number.isFinite(sinceMs) && Number.isFinite(untilMs) && Array.isArray(entries)) {
    for (const e of entries) {
      if (e?.kind !== "policy_compile" || e.origin !== "commitEffectivePolicy" || e.outcome !== "slice"
          || e.processRunId !== processRunId || e.evidence?.policyVersion !== policyVersion
          || !Number.isFinite(e.tsMs) || e.tsMs < sinceMs || e.tsMs > untilMs
          || !Number.isInteger(compileGeneration) || compileGeneration <= 0 || e.evidence.compileGeneration !== compileGeneration
          || !Number.isInteger(e.evidence.rowPolicyCount) || e.evidence.rowPolicyCount < 500) continue;
      rows.push({ tsMs: e.tsMs, processRunId, policyVersion, origin: e.origin,
        compileGeneration: e.evidence.compileGeneration, rowPolicyCount: e.evidence.rowPolicyCount,
        maxSliceMs: e.timingsMs?.maxSliceMs ?? null });
    }
  }
  const values = rows.map(r => r.maxSliceMs).filter(n => Number.isFinite(n) && n > 0);
  return { entries: rows.length, rows, sinceMs, untilMs, processRunId, policyVersion, previousVersion,
    maxSliceMs: values.length ? Math.max(...values) : null,
    complete: rows.length > 0 && values.length === rows.length };
}

// PUT enabled-tables can acknowledge persistence without a successful
// runtime commit. Export a safe projection only, never a cookie or body.
export function policyCommit(response) {
  const { status, ms, json } = response;
  const { written, policyRuntimeAck, policyVersion } = json?.data ?? {};
  const rejected = status !== 200 || json?.ok === false || written === false || policyRuntimeAck === false;
  const ok = status === 200 && json?.ok === true && written === true && policyRuntimeAck === true
    && typeof policyVersion === "string" && policyVersion.length > 0;
  return { status, ms, ok, written, policyRuntimeAck, policyVersion,
    verdict: rejected ? "FAIL" : ok ? "PASS" : "BLOCKED" };
}

export function policyVerdict(d) {
  const diag = d.compileDiagnostic;
  const p = d.compile;
  const continuity = continuityVerdict(d.continuity);
  const failures = [];
  const gaps = [];
  if (continuity === "FAIL") failures.push("continuity");
  if (continuity === "BLOCKED") gaps.push("continuity");
  if (d.batch?.rolesAdded !== 500 || d.batch.userAdded !== 1) gaps.push("fixture");
  if (p?.put?.verdict === "FAIL") failures.push("commit");
  else if (p?.put?.verdict !== "PASS") gaps.push("commit_ack");
  if (p?.put?.policyVersion && diag?.policyVersion && p.put.policyVersion !== diag.policyVersion) {
    failures.push("commit_version_mismatch");
  }
  if (!p || !Number.isFinite(p.p99Ms) || !p.sampleCount) gaps.push("livez");
  if (p?.p99Ms >= 150 || p?.okCount < p?.sampleCount) failures.push("livez");
  if (diag?.maxSliceMs >= 50) failures.push("slice");
  if (!diag?.complete || !diag.rows?.length || !Number.isFinite(diag.maxSliceMs)) gaps.push("live_compile");
  if (!d.generationObserved) gaps.push("generation");
  else if (!d.generation.consistent) failures.push("generation");
  if (!d.cleanup?.restoreShaMatchesBackup || d.cleanup.commitStatus !== 200
      || d.cleanup.residualRoles !== 0 || d.cleanup.residualUsers?.length !== 0) failures.push("cleanup");
  if (d.cleanup?.commitAttempts?.some(attempt => attempt.verdict === "FAIL")) failures.push("restore_commit");
  const restoredVersion = d.cleanup?.commitAttempts?.at(-1);
  if (restoredVersion?.verdict !== "PASS" || !d.generation?.policyVersionBefore || !d.cleanup?.postPolicyVersion) {
    gaps.push("restore_ack");
  } else if (restoredVersion.policyVersion !== d.generation.policyVersionBefore
      || d.cleanup.postPolicyVersion !== d.generation.policyVersionBefore) failures.push("restore_version_mismatch");
  if (d.guardProbe && !d.guardProbe.ok) failures.push("ordinary_query");
  if (!d.guardProbe) gaps.push("ordinary_query");
  if (d.error) gaps.push("collection");
  const compileVerdict = failures.length ? "FAIL" : gaps.length ? "BLOCKED" : "PASS";
  // Completed catalog hits are not proof-verifier hits. No authoritative producer
  // for both ordinary and afterRecovery, invalidation and revocation exists yet.
  gaps.push(d.guardBefore?.verifierAvailable === false ? "verifier_unavailable" : "live_verifier_evidence_missing");
  return { verdict: failures.length ? "FAIL" : "BLOCKED", compileVerdict, cacheVerdict: "BLOCKED", failures, gaps };
}

// SC-05. A 409 from an unrelated conflict is not evidence of single-flight.
export function diagnosticReply({ status, json }) {
  const id = json?.data?.opId;
  return { status, busy: status === 409 && json?.ok === false && json.error?.code === "OPS_STEP_UAT_BUSY",
    opId: status === 202 && json?.ok === true && /^ops_[0-9a-f]{32}$/.test(id) ? id : null };
}

// One collector runs at a time with its periodic timer paused. Require both the
// unique op's probe lifecycle and a single matching-window child close. No raw
// log lines or arbitrary fields are included in the report.
export function diagnosticWindow(logs, opId, sinceMs, untilMs) {
  if (typeof logs !== "string" || !opId || !(untilMs > sinceMs)) return null;
  const steps = [], closed = [];
  for (const line of logs.split(/\r?\n/)) {
    const timestamp = Date.parse(line.split(" ", 1)[0]);
    if (!(timestamp >= sinceMs && timestamp <= untilMs)) continue;
    const match = /\[diagnostic-collector\] closed pid=(\d+) aborted=(true|false) code=(\S+) signal=(\S+)/.exec(line);
    if (match) {
      closed.push({ pid: Number(match[1]), aborted: match[2] === "true", code: match[3], signal: match[4] });
    }
    if (!line.includes(opId)) continue;
    let event;
    try { event = JSON.parse(line.slice(line.indexOf("{"))); } catch { continue; }
    if (event.op === "diagnostic_collect" && event.op_id === opId && event.step === "probe_execution") {
      steps.push(event.phase === "fail" ? event.reason_code : event.phase);
    }
  }
  return { opId, sinceMs, untilMs, steps, closed };
}

export function collectorVerdict(d) {
  const failures = [], gaps = [];
  const continuity = continuityVerdict(d.continuity);
  if (continuity !== "PASS") (continuity === "FAIL" ? failures : gaps).push("continuity");
  if (d.warnings > 0) failures.push("listener_warning");
  else if (d.warnings !== 0) gaps.push("logs");
  if (!d.paused) gaps.push("background_pause");
  if (d.restored === false) failures.push("background_restore");
  else if (!d.restored) gaps.push("background_restore");
  const s = d.streams;
  if (s?.initialized !== 100 || s.sessions !== 100 || s.waves?.length !== 2) gaps.push("sse_setup_or_reconnect");
  if (s?.deleted < s?.sessions) failures.push("sse_cleanup");
  else if (s?.deleted !== 100) gaps.push("sse_cleanup");
  for (const wave of s?.waves ?? []) {
    if (wave.premature > 0) failures.push("premature_close");
    if (wave.attempted !== 100 || wave.statuses?.[200] !== 100 || wave.arrived !== 100 ||
        wave.open !== 100 || wave.premature !== 0 || wave.aborted !== 100 || wave.serverClosed !== 100) {
      gaps.push("sse_coverage");
    }
  }
  const burst = d.burst;
  const replies = burst?.replies ?? [];
  const accepted = replies.filter(r => r.status === 202);
  const busy = replies.filter(r => r.busy === true && r.status === 409);
  if (accepted.length > 1) failures.push("multiple_accepts");
  if (replies.length !== 5 || accepted.length !== 1 || busy.length !== 4) gaps.push("diagnostic_burst");
  if (!Number.isFinite(burst?.elapsedMs) || burst.elapsedMs <= 0 || burst.elapsedMs > 5000) gaps.push("burst_window");
  if (![burst?.before, burst?.after].every(n => Number.isSafeInteger(n) && n >= 0)) gaps.push("skip_counter");
  else if (burst.after - burst.before !== 4 && accepted.length === 1 && busy.length === 4) failures.push("skip_delta");
  const timeout = d.timeout;
  if (timeout?.reply?.status === 409) gaps.push("timeout_injection_409");
  if (timeout?.reply?.status !== 202) gaps.push("timeout_injection");
  for (const [name, reply, evidence, expected] of [
    ["burst", accepted[0], burst?.evidence, "enter,leave"],
    ["timeout", timeout?.reply, timeout?.evidence, "enter,aborted"],
  ]) {
    if (evidence?.closed?.length > 1) failures.push(name + "_children");
    if (!reply?.opId || reply.opId !== evidence?.opId || evidence?.closed?.length !== 1 ||
        !(evidence.sinceMs >= d.sinceMs && evidence.untilMs <= d.untilMs && evidence.sinceMs < evidence.untilMs) ||
        evidence.steps?.join(",") !== expected) {
      gaps.push(name + "_child_evidence");
      continue;
    }
    const child = evidence.closed[0];
    if (name === "burst" && (child.aborted || child.code !== "0" || child.signal !== "null")) failures.push("burst_close");
    if (name === "timeout" && (!child.aborted || child.signal !== "SIGTERM")) failures.push("timeout_close");
  }
  if (burst?.evidence && timeout?.evidence &&
      (burst.evidence.opId === timeout.evidence.opId || burst.evidence.untilMs >= timeout.evidence.sinceMs ||
       burst.evidence.closed[0]?.pid === timeout.evidence.closed[0]?.pid)) gaps.push("reused_child");
  return { verdict: failures.length ? "FAIL" : gaps.length ? "BLOCKED" : "PASS", failures, gaps,
    scope: "live SSE disconnects, collector single-flight and cooperative timeout",
    separateEvidence: ["per-response listener peak", "non-cooperative TERM to KILL escalation"] };
}
