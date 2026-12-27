import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import {
  THRESHOLDS,
  buildSecretList,
  evaluateArm,
  evaluateAp00,
  evaluateProbeEndpoint,
  evaluateProbeEvidence,
  evaluateProcessContinuityResult,
  evaluateQueryResult,
  evaluateRun,
  nearestRankPercentile,
  runDetectorSelfTest,
  sanitizeReport,
  scanReportForLeaks,
  validateConfig,
} from "./req0136-day0-judge.mjs";
import {
  DB_PATHS,
  buildClockScript,
  buildLockClearScript,
  buildLockHolderScript,
  buildOwnershipScript,
  buildProbeScript,
  buildSnapshotScript,
  lastJsonLine,
} from "./req0136-day0-container.mjs";

function probeSamples({ durationMs = 4, count = 300, observeMs = 60000, mutate = null } = {}) {
  const start = 1_700_000_000_000;
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const t = start + (i * observeMs) / count;
    const sample = { tickId: i, endpoint: "livez", startMs: t, endMs: t + durationMs, durationMs, status: 200, ok: true, error: null };
    if (mutate) mutate(sample, i);
    out.push(sample);
  }
  return { samples: out, plannedStartAtMs: start, plannedEndAtMs: start + observeMs };
}

test("config requires loopback targets, isolated container and immutable image digest", () => {
  const base = {
    container: "lucy-req0136-uat-lucy-1",
    web: "http://127.0.0.1:55181",
    mcp: "http://127.0.0.1:57883/mcp",
    expectedImage: "sha256:" + "a".repeat(64),
    adminCookie: "placeholder",
    mcpToken: "placeholder",
    outDir: "/tmp/req0136-out",
    observeMs: "60000",
    armLabel: "candidate",
  };
  const ok = validateConfig(base);
  assert.equal(ok.ok, true);
  assert.equal(ok.config.web, "http://127.0.0.1:55181");
  assert.equal(ok.config.mcp, "http://127.0.0.1:57883/mcp");
  assert.equal(ok.config.observeMs, 60000);

  for (const bad of [
    { ...base, container: "lucy-demo-lucy-1" },
    { ...base, web: "http://example.com:55181" },
    { ...base, web: "https://127.0.0.1:55181" },
    { ...base, mcp: "http://127.0.0.1:57883/mcp?token=x" },
    { ...base, mcp: "http://user:pass@127.0.0.1:57883/mcp" },
    { ...base, expectedImage: "project-lucy:latest" },
    { ...base, expectedImage: "sha256:abc" },
    { ...base, observeMs: "59999" },
    { ...base, containerWebPort: "70000" },
    { ...base, adminCookie: "" },
    { ...base, mcpToken: "" },
  ]) {
    const checked = validateConfig(bad);
    assert.equal(checked.ok, false, JSON.stringify(bad));
  }
});

test("nearest-rank P99 uses successful sample rank and reports null when empty", () => {
  assert.equal(nearestRankPercentile([], 0.99), null);
  assert.equal(nearestRankPercentile([42], 0.99), 42);
  assert.equal(nearestRankPercentile([1, 2, 3, 100], 0.5), 2);
  assert.equal(nearestRankPercentile([1, 2, 3, 100], 0.99), 100);
  const hundred = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.equal(nearestRankPercentile(hundred, 0.99), 99);
});

test("probe endpoint enforces all-200, nearest-rank P99 < 150 ms and coverage", () => {
  const good = probeSamples();
  const pass = evaluateProbeEndpoint("livez", good.samples, good.plannedStartAtMs, good.plannedEndAtMs);
  assert.equal(pass.failures.length, 0);
  assert.equal(pass.missing.length, 0);
  assert.equal(pass.summary.p99Ms, 4);

  const boundaryFast = probeSamples({ durationMs: 149 });
  const fast = evaluateProbeEndpoint("livez", boundaryFast.samples, boundaryFast.plannedStartAtMs, boundaryFast.plannedEndAtMs);
  assert.equal(fast.failures.length, 0);
  const boundarySlow = probeSamples({ durationMs: 150 });
  const slow = evaluateProbeEndpoint("livez", boundarySlow.samples, boundarySlow.plannedStartAtMs, boundarySlow.plannedEndAtMs);
  assert.ok(slow.failures.some((item) => item.rule === "probe_p99_exceeded"));

  const withError = probeSamples({ mutate: (sample, index) => { if (index === 10) { sample.status = 503; sample.ok = false; sample.error = "http"; } } });
  const errored = evaluateProbeEndpoint("livez", withError.samples, withError.plannedStartAtMs, withError.plannedEndAtMs);
  assert.ok(errored.failures.some((item) => item.rule === "probe_non_success"));

  const missing = evaluateProbeEndpoint("livez", [], 0, 60000);
  assert.ok(missing.missing.some((item) => item.rule === "probe_samples_missing"));

  const gap = probeSamples({ count: 20 });
  const gapped = evaluateProbeEndpoint("livez", gap.samples, gap.plannedStartAtMs, gap.plannedEndAtMs);
  assert.ok(gapped.missing.some((item) => item.rule === "probe_gap"));
});

test("probe evidence requires complete process, start/end and both endpoints", () => {
  const livez = probeSamples();
  const progress = probeSamples();
  const probe = {
    exitCode: 0,
    spawnError: null,
    startSeen: true,
    endSeen: true,
    plannedStartAtMs: livez.plannedStartAtMs,
    plannedEndAtMs: livez.plannedEndAtMs,
    samples: { livez: livez.samples, livenessProgress: progress.samples },
  };
  const ok = evaluateProbeEvidence(probe);
  assert.equal(ok.failures.length, 0);
  assert.equal(ok.missing.length, 0);

  const missing = evaluateProbeEvidence({ ...probe, endSeen: false, exitCode: null });
  assert.ok(missing.missing.some((item) => item.rule === "probe_end_missing"));
  assert.ok(missing.missing.some((item) => item.rule === "probe_process_incomplete"));
});

test("query truth requires HTTP 200 envelope, no proxy error, 6/600 and single row", () => {
  const good = {
    startMs: 100,
    endMs: 150,
    durationMs: 50,
    status: 200,
    transportError: null,
    jsonRpcError: null,
    isError: false,
    errorCode: null,
    resultPresent: true,
    observed: { rowCount: 6, totalAmount: 600 },
    resultRowCount: 1,
  };
  assert.equal(evaluateQueryResult(good, "q").failures.length, 0);
  assert.equal(evaluateQueryResult(good, "q").missing.length, 0);

  const wrongTruth = evaluateQueryResult({ ...good, observed: { rowCount: 5, totalAmount: 600 } }, "q");
  assert.ok(wrongTruth.failures.some((item) => item.rule === "query_truth_mismatch"));

  const proxyError = evaluateQueryResult({ ...good, jsonRpcError: { code: -32000 } }, "q");
  assert.ok(proxyError.failures.some((item) => item.rule === "proxy_jsonrpc_error"));

  const toolError = evaluateQueryResult({ ...good, isError: true, errorCode: "tool_forbidden" }, "q");
  assert.ok(toolError.failures.some((item) => item.rule === "query_tool_error"));

  const missing = evaluateQueryResult(null, "q");
  assert.ok(missing.missing.some((item) => item.rule === "query_missing"));
});

test("process continuity maps replacement/unclean to FAIL and missing evidence to BLOCKED", () => {
  const pass = evaluateProcessContinuityResult({
    before: { processRunId: "run-a" },
    after: { processRunId: "run-a" },
    evaluated: { pass: true, violations: [], detail: { processRunIdBefore: "run-a", processRunIdAfter: "run-a", uncleanExitCount: 0 } },
  });
  assert.equal(pass.failures.length + pass.missing.length, 0);

  const replaced = evaluateProcessContinuityResult({
    before: { processRunId: "run-a" },
    after: { processRunId: "run-b" },
    evaluated: {
      pass: false,
      violations: [{ rule: "process_run_id_changed", detail: "run-a -> run-b" }],
      detail: { processRunIdBefore: "run-a", processRunIdAfter: "run-b", uncleanExitCount: 0 },
    },
  });
  assert.ok(replaced.failures.some((item) => item.rule === "process_replaced"));

  const missing = evaluateProcessContinuityResult({ before: null, after: null, evaluated: { pass: false, violations: [{ rule: "unclean_exit_unverified" }], detail: {} } });
  assert.ok(missing.missing.some((item) => item.rule === "process_continuity_unverified"));
});

test("arm judge requires fault hit, target write, delayed write evidence and lock cleanup", () => {
  const selftest = runDetectorSelfTest();
  const byName = Object.fromEntries(selftest.cases.map((item) => [item.name, item]));
  assert.equal(selftest.pass, true, JSON.stringify(selftest.cases.filter((item) => !item.pass)));
  assert.equal(byName.positive_injected_pass.actual, "PASS");
  assert.equal(byName.wrong_image_blocks.actual, "BLOCKED");
  assert.equal(byName.missing_capture_blocks.actual, "BLOCKED");
  assert.equal(byName.fake_success_detected.actual, "FAIL");
  assert.equal(byName.proxy_only_error_detected.actual, "FAIL");
  assert.equal(byName.process_replacement_detected.actual, "FAIL");
  assert.equal(byName.fault_not_hit_blocks.actual, "BLOCKED");
  assert.equal(byName.write_wait_unproven_blocks.actual, "BLOCKED");
  assert.equal(byName.positive_overall_pass.actual, "PASS");
  assert.equal(byName.missing_arm_blocks.actual, "BLOCKED");
  assert.equal(byName.overall_process_replacement_detected.actual, "FAIL");
});

test("AP-00 judge rejects wrong image, missing truth and incomplete ownership", () => {
  const selftest = runDetectorSelfTest();
  assert.equal(selftest.pass, true);

  const blockedConfig = evaluateRun({ configValidation: { ok: false, missing: ["LUCY_UAT_CONTAINER"], invalid: [] } });
  assert.equal(blockedConfig.verdict, "BLOCKED");
  assert.ok(blockedConfig.missing.some((item) => item.rule === "config_missing:LUCY_UAT_CONTAINER"));

  const emptyAp00 = evaluateAp00({});
  assert.equal(emptyAp00.verdict, "BLOCKED");
  assert.ok(emptyAp00.missing.some((item) => item.rule === "container_inspect_failed"));
});

test("report sanitization redacts secrets/keys and leak scan detects raw secrets", () => {
  const secrets = {
    adminCookie: "sid=abc123SECRET; theme=dark",
    mcpToken: "TOKEN-very-private-1234567890",
  };
  const list = buildSecretList(secrets);
  const report = {
    parameters: { container: "lucy-req0136-uat-lucy-1" },
    token: secrets.mcpToken,
    nested: { cookie: secrets.adminCookie, note: `sent Bearer ${secrets.mcpToken} ok` },
    echoed: `cookie=${secrets.adminCookie}`,
    samples: [{ status: 200, ok: true }],
  };
  const rawScan = scanReportForLeaks(JSON.stringify(report), list);
  assert.equal(rawScan.clean, false);
  const sanitized = sanitizeReport(report, list);
  const serialized = JSON.stringify(sanitized);
  assert.equal(scanReportForLeaks(serialized, list).clean, true);
  assert.equal(sanitized.token, "[REDACTED]");
  assert.equal(sanitized.nested.cookie, "[REDACTED]");
  assert.ok(!serialized.includes("TOKEN-very-private-1234567890"));
  assert.ok(!serialized.includes("abc123SECRET"));
  assert.deepEqual(sanitized.samples, [{ status: 200, ok: true }]);
});

test("container scripts are syntactically valid CommonJS and embed contract constants", () => {
  const scripts = {
    clock: buildClockScript(),
    probe: buildProbeScript({ port: 5174, observeMs: THRESHOLDS.observeMinMs, intervalMs: 200, timeoutMs: 3000 }),
    lock: buildLockHolderScript({ dbPath: DB_PATHS.security, dbKey: "security", holdMs: 1550 }),
    lockClear: buildLockClearScript({ dbPath: DB_PATHS.audit, busyMs: 1500 }),
    snapshot: buildSnapshotScript({ securityPath: DB_PATHS.security, auditPath: DB_PATHS.audit }),
    ownership: buildOwnershipScript({
      securityPath: DB_PATHS.security,
      auditPath: DB_PATHS.audit,
      heartbeatPath: "/data/lucy/.ktx-ui/runtime-heartbeat.json",
    }),
  };
  for (const [name, source] of Object.entries(scripts)) {
    assert.doesNotThrow(() => new vm.Script(source, { filename: `${name}.cjs` }), name);
  }
  assert.match(scripts.probe, /\/api\/livez/);
  assert.match(scripts.probe, /\/api\/internal\/liveness-progress/);
  assert.match(scripts.probe, /AbortSignal\.timeout/);
  assert.match(scripts.lock, /BEGIN IMMEDIATE/);
  assert.match(scripts.lock, /ROLLBACK/);
  assert.match(scripts.lock, /1550/);
  assert.match(scripts.lock, /SQLITE_BUSY/);
  assert.match(scripts.snapshot, /security_events/);
  assert.match(scripts.snapshot, /question_budget_state/);
  assert.match(scripts.snapshot, /journal_mode/);
  assert.match(scripts.snapshot, /projection_cursors/);
  assert.match(scripts.ownership, /runtime-heartbeat/);
  assert.match(scripts.ownership, /LUCY_AUDIT_TEST_FAULTS/);
  assert.match(scripts.ownership, /\/\^\\d\+\$\//);
});

test("lastJsonLine picks the final parseable JSON record", () => {
  assert.deepEqual(lastJsonLine("noise\n{\"a\":1}\n{\"b\":2}\n"), { b: 2 });
  assert.equal(lastJsonLine("not json"), null);
});
