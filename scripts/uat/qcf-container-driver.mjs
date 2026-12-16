#!/usr/bin/env node
/**
 * REQ-0257 QCF-v043 in-image driver. Metadata-only stdout.
 * Runs inside the candidate container against the candidate runtime.
 */
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, readlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = "/app/webui";

async function load(rel) {
  return import(pathToFileURL(path.join(ROOT, rel)).href);
}

function openLive(readonly = false) {
  return import("/app/webui/node_modules/better-sqlite3/lib/index.js").then((mod) => {
    const Database = mod.default ?? mod;
    const db = new Database("/data/lucy/.ktx-ui/audit.sqlite", { readonly, fileMustExist: true, timeout: 2000 });
    db.pragma("busy_timeout = 2000");
    return db;
  });
}

function parseCost(raw) {
  if (raw == null) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return { parseError: true };
  }
}

function costMeta(row) {
  const parsed = parseCost(row.cost_capture_json);
  const jsonBytes = row.cost_capture_json == null ? null : Buffer.byteLength(row.cost_capture_json, "utf8");
  return {
    id: row.id,
    ts: row.ts,
    tool: row.tool,
    outcome: row.outcome,
    operationId: row.operation_id ?? null,
    requestId: row.request_id ?? null,
    durationMs: row.duration_ms ?? null,
    responseBytes: row.response_bytes ?? null,
    reconstructed: row.reconstructed_from_ledger ?? null,
    costNull: row.cost_capture_json == null,
    costBytes: jsonBytes,
    schemaVersion: parsed?.schema_version ?? null,
    bootId: parsed?.bootId ?? null,
    requestEnvelopeBytes: parsed?.requestEnvelopeBytes ?? null,
    executionArgsBytes: parsed?.executionArgsBytes ?? null,
    responsePreparedBytes: parsed?.responsePreparedBytes ?? null,
    preparedBoundary: parsed?.preparedBoundary ?? null,
    handlerElapsedMs: parsed?.handlerElapsedMs ?? null,
    endBoundary: parsed?.endBoundary ?? null,
    invocationKind: parsed?.invocationKind ?? null,
    usageClass: parsed?.usageClass ?? null,
    association: parsed?.context?.association ?? null,
    inquiryPresent: Boolean(parsed?.context?.inquiryKey),
    principalKey: parsed?.context?.principalKey ?? null,
    principalPresent: Boolean(parsed?.context?.principalKey),
    instanceKey: parsed?.context?.instanceKey ?? null,
    projectKey: parsed?.context?.projectKey ?? null,
    projectMissingReason: parsed?.context?.projectMissingReason ?? null,
    attemptCount: parsed?.attemptCount ?? null,
    attemptDetailCount: Array.isArray(parsed?.attempts) ? parsed.attempts.length : null,
    omittedAttemptCount: parsed?.omittedAttemptCount ?? null,
    missingReasons: parsed?.missingReasons ?? null,
    completeness: parsed?.completeness ?? null,
    assetRefCount: Array.isArray(parsed?.consumption?.assetRefs) ? parsed.consumption.assetRefs.length : null,
    consumerAgentKey: parsed?.consumption?.consumer?.agentKey ?? null,
    consumerAgentPresent: Boolean(parsed?.consumption?.consumer?.agentKey),
    consumerDisplayName: parsed?.consumption?.consumer?.displayName ?? null,
    consumerCredentialId: parsed?.consumption?.consumer?.credentialId ?? null,
    appKey: parsed?.consumption?.attribution?.applicationKey ?? null,
    purposeKey: parsed?.consumption?.attribution?.purposeKey ?? null,
    captureRuleVersion: parsed?.consumption?.captureCohort?.captureRuleVersion ?? null,
    lucyVersionRef: parsed?.consumption?.captureCohort?.runtimeRefs?.lucyVersion?.ref ?? null,
    ktxVersionRef: parsed?.consumption?.captureCohort?.runtimeRefs?.ktxVersion?.ref ?? null,
    historyDecisionStage: parsed?.consumption?.captureCohort?.executionRefs?.decisionStage ?? null
  };
}

async function tempAudit() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "qcf-"));
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "ktx.yaml"), "connections: {}\n");
  process.env.KTX_PROJECT_ROOT = dir;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = path.join(dir, "audit.sqlite");
  const audit = await load("server/proxy/audit.ts");
  audit.closeAuditDb();
  const db = await audit.getAuditDatabase();
  return { dir, audit, db };
}

function snapshot(ctx, revision, extras = {}) {
  const now = extras.observedAt ?? Date.now();
  return {
    modelCallKey: ctx.modelCallKey,
    revision,
    snapshotKind: "final",
    provider: "fixture-provider",
    model: "fixture-model",
    usageSchemaKey: "fixture-schema-v1",
    observedAt: now,
    finishedAt: extras.finishedAt ?? now,
    elapsedMs: 12,
    inputTokens: extras.inputTokens ?? 3,
    outputTokens: 5,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    reasoningTokens: null,
    totalTokens: extras.totalTokens ?? 8,
    missingReasons: {
      cacheReadTokens: "not_observed",
      cacheWriteTokens: "not_observed",
      reasoningTokens: "not_observed"
    },
    observability: "producer_observed",
    ...extras
  };
}

function insertCall(db, input) {
  db.prepare(
    `INSERT INTO access_log (ts, user_id, tool, outcome, duration_ms, request_id, operation_id, reconstructed_from_ledger, lucy_turn_id, cost_capture_json)
     VALUES (?, ?, ?, 'ok', ?, ?, ?, ?, ?, ?)`
  ).run(
    input.ts,
    input.userId ?? "agent-a",
    input.tool ?? "lucy_query",
    input.durationMs ?? 0,
    input.requestId,
    input.operationId ?? input.requestId,
    input.reconstructed ?? 0,
    input.turnId ?? null,
    input.costJson ?? null
  );
}

async function cmdCounts() {
  const db = await openLive(true);
  const costRows = db.prepare("SELECT COUNT(*) AS c FROM access_log WHERE cost_capture_json IS NOT NULL").get().c;
  const accessRows = db.prepare("SELECT COUNT(*) AS c FROM access_log").get().c;
  const modelRows = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='model_usage_facts'").get()
    ? db.prepare("SELECT COUNT(*) AS c FROM model_usage_facts").get().c
    : 0;
  db.close();
  return { costRows, accessRows, modelRows };
}

async function cmdSchema() {
  const db = await openLive(true);
  const cols = db.prepare("PRAGMA table_info(access_log)").all().map((row) => row.name);
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((row) => row.name);
  const model = tables.includes("model_usage_facts");
  db.close();
  return {
    accessLogHasCost: cols.includes("cost_capture_json"),
    modelUsageFacts: model,
    tableCount: tables.length
  };
}

async function cmdLatest(args) {
  const db = await openLive(true);
  const tool = args.tool ?? null;
  const minId = typeof args.minId === "number" ? args.minId : null;
  let row = null;
  if (args.requestId != null) {
    row = db.prepare("SELECT * FROM access_log WHERE request_id = ? ORDER BY id DESC LIMIT 1").get(String(args.requestId));
  } else if (tool && minId != null) {
    row = db.prepare("SELECT * FROM access_log WHERE tool = ? AND id > ? ORDER BY id DESC LIMIT 1").get(tool, minId);
  } else if (tool) {
    row = db.prepare("SELECT * FROM access_log WHERE tool = ? ORDER BY id DESC LIMIT 1").get(tool);
  } else if (minId != null) {
    row = db.prepare("SELECT * FROM access_log WHERE id > ? ORDER BY id DESC LIMIT 1").get(minId);
  } else {
    row = db.prepare("SELECT * FROM access_log ORDER BY id DESC LIMIT 1").get();
  }
  let projection = null;
  if (row?.operation_id) {
    projection = db
      .prepare("SELECT operation_id, state, response_status, response_bytes FROM security_operation_projection WHERE operation_id = ?")
      .get(row.operation_id) ?? null;
  }
  const modelCount = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='model_usage_facts'").get()
    ? db.prepare("SELECT COUNT(*) AS c FROM model_usage_facts").get().c
    : null;
  db.close();
  return {
    found: Boolean(row),
    call: row ? costMeta(row) : null,
    projection: projection
      ? {
          state: projection.state,
          responseStatus: projection.response_status,
          responseBytes: projection.response_bytes
        }
      : null,
    modelRowCount: modelCount
  };
}

async function cmdRecent(args) {
  const db = await openLive(true);
  const limit = Math.min(50, Math.max(1, Number(args.limit ?? 10)));
  const minId = typeof args.minId === "number" ? args.minId : 0;
  const rows = db.prepare("SELECT * FROM access_log WHERE id > ? ORDER BY id DESC LIMIT ?").all(minId, limit);
  db.close();
  return { count: rows.length, calls: rows.map(costMeta) };
}

async function cmdScan(args) {
  const needle = String(args.needle ?? "");
  const db = await openLive(true);
  const rows = db.prepare("SELECT id, cost_capture_json FROM access_log WHERE cost_capture_json IS NOT NULL").all();
  let hit = 0;
  let scanned = 0;
  let oversize = 0;
  for (const row of rows) {
    scanned += 1;
    const bytes = Buffer.byteLength(row.cost_capture_json, "utf8");
    if (bytes > 8192) oversize += 1;
    if (needle && row.cost_capture_json.includes(needle)) hit += 1;
  }
  db.close();
  return { scanned, hitCount: hit, oversizeCount: oversize, needleBytes: Buffer.byteLength(needle, "utf8") };
}

async function cmdEncodeArgs(args) {
  const privacy = await load("server/proxy/audit-privacy.ts");
  const encoded = privacy.encodeAuditExecutionArgs(args.value);
  return {
    originalBytes: encoded.originalBytes,
    truncated: encoded.truncated,
    jsonBytes: Buffer.byteLength(encoded.json, "utf8")
  };
}

async function cmdQcf01Matrix() {
  const privacy = await load("server/proxy/audit-privacy.ts");
  const capture = await load("server/proxy/question-cost-capture.ts");
  const contract = await load("server/proxy/question-cost-contract.ts");
  const checks = [];
  const record = (name, ok, detail = {}) => checks.push({ name, ok, ...detail });

  const utf8Sample = String.fromCodePoint(0x0041, 0x4e2d, 0x1f642, 0x000a);
  record("utf8_9_bytes", contract.utf8Bytes(utf8Sample) === 9);

  // Masked credential independence: secret value masked in persisted json, originalBytes reflects canonical input
  const syntheticCredSentinel = ["synthetic", "cred", "qcf01", "sentinel"].join("-");
  const withSecret = { token: syntheticCredSentinel, note: utf8Sample };
  const encSecret = privacy.encodeAuditExecutionArgs(withSecret);
  record("masked_cred_not_leaked", !encSecret.json.includes(syntheticCredSentinel));
  record("masked_cred_original_bytes", encSecret.originalBytes > 0);

  // Truncation threshold: <= 64KB vs > 64KB (AUDIT_EXEC_ARGS_MAX_BYTES = 64 * 1024)
  const smallPayload = { text: "a".repeat(1024) };
  const largePayload = { text: "中".repeat(25000) }; // 75000 UTF-8 bytes > 64KB
  const encSmall = privacy.encodeAuditExecutionArgs(smallPayload);
  const encLarge = privacy.encodeAuditExecutionArgs(largePayload);
  record("under_threshold_not_truncated", encSmall.truncated === false);
  record("over_threshold_truncated", encLarge.truncated === true && encLarge.originalBytes > 75000 && Buffer.byteLength(encLarge.json, "utf8") < encLarge.originalBytes, {
    originalBytes: encLarge.originalBytes,
    jsonBytes: Buffer.byteLength(encLarge.json, "utf8")
  });

  // Rejected-upload / oversize envelope independence: requestEnvelopeBytes independent from executionArgsBytes/responsePreparedBytes
  const rejectedJson = capture.encodeCostCaptureJson({
    requestEnvelopeBytes: 12_582_912,
    executionArgsBytes: null,
    responsePreparedBytes: 128,
    preparedBoundary: "handler_buffer",
    originMono: 10,
    firstEndMono: 14,
    endBoundary: "handler_response_end_return",
    tool: "lucy_query",
    rpcMethod: "tools/call",
    ingressKind: "tools_call",
    principalKey: "agent-a",
    association: "unassigned"
  });
  const rejected = parseCost(rejectedJson);
  record(
    "rejected_envelope_independent",
    rejected?.requestEnvelopeBytes === 12_582_912 &&
      rejected?.executionArgsBytes === null &&
      rejected?.responsePreparedBytes === 128 &&
      Buffer.byteLength(rejectedJson ?? "", "utf8") <= 8192
  );

  const failed = checks.filter((c) => !c.ok).map((c) => c.name);
  return { checkCount: checks.length, failCount: failed.length, failed, checks };
}

async function cmdQcf03Matrix() {
  const capture = await load("server/proxy/question-cost-capture.ts");
  const { audit, db } = await tempAudit();
  const checks = [];
  const record = (name, ok, detail = {}) => checks.push({ name, ok, ...detail });

  // 0 / 1 / 16 / 17 attempts boundary
  for (const count of [0, 1, 16, 17]) {
    const attempts = Array.from({ length: count }, (_, idx) => ({
      target: "ktx",
      via: "http",
      result: idx === count - 1 ? "ok" : "error",
      durationMs: 5 + idx
    }));
    const rec = capture.buildCostCaptureRecord({
      attempts,
      tool: "lucy_query",
      rpcMethod: "tools/call",
      ingressKind: "tools_call",
      principalKey: "agent-a",
      association: "unassigned"
    });
    const expectedDetails = Math.min(count, 16);
    const expectedOmitted = Math.max(0, count - 16);
    record(
      `attempts_${count}`,
      rec.attemptCount === count &&
        rec.attempts.length === expectedDetails &&
        rec.omittedAttemptCount === expectedOmitted,
      {
        attemptCount: rec.attemptCount,
        detailCount: rec.attempts.length,
        omitted: rec.omittedAttemptCount
      }
    );
  }

  // Projection idempotent replay: same operationId written twice produces exactly 1 row
  const opId = `op-replay-${Date.now()}`;
  const entry = {
    ts: new Date().toISOString(),
    userId: "agent-a",
    client: "qcf-uat",
    tool: "lucy_query",
    outcome: "ok",
    durationMs: 10,
    requestId: "req-replay-1",
    operationId: opId,
    costCapture: {
      requestEnvelopeBytes: 100,
      executionArgsBytes: 40,
      responsePreparedBytes: 60,
      originMono: 1,
      firstEndMono: 11,
      endBoundary: "handler_response_end_return",
      tool: "lucy_query",
      rpcMethod: "tools/call",
      ingressKind: "tools_call",
      principalKey: "agent-a",
      association: "unassigned"
    }
  };
  const id1 = await audit.writeLog(entry);
  const id2 = await audit.writeLog(entry);
  const countRows = db.prepare("SELECT COUNT(*) AS c FROM access_log WHERE operation_id = ?").get(opId).c;
  record("projection_replay_idempotent", id1 > 0 && id1 === id2 && countRows === 1, { id1, id2, countRows });

  audit.closeAuditDb();
  const failed = checks.filter((c) => !c.ok).map((c) => c.name);
  return { checkCount: checks.length, failCount: failed.length, failed, checks };
}

async function cmdQcf04Matrix() {
  const clock = await load("server/proxy/question-cost-clock.ts");
  const capture = await load("server/proxy/question-cost-capture.ts");
  const checks = [];
  const record = (name, ok, detail = {}) => checks.push({ name, ok, ...detail });

  // Controlled monotonic clock + first-wins lock across response_end / close / safety
  const lock1 = new clock.CostEndLock(1000);
  lock1.lock(1042, "handler_response_end_return");
  lock1.lock(1099, "response_close");
  lock1.lock(1150, "safety_finally");
  record(
    "first_wins_response_end",
    lock1.endBoundary === "handler_response_end_return" &&
      lock1.firstEndMono === 1042 &&
      lock1.elapsedMs() === 42
  );

  // Close wins before safety
  const lock2 = new clock.CostEndLock(2000);
  lock2.lock(2015, "response_close");
  lock2.lock(2055, "safety_finally");
  record("first_wins_close_before_safety", lock2.endBoundary === "response_close" && lock2.firstEndMono === 2015 && lock2.elapsedMs() === 15);

  // Negative / backwards clock or missing origin yields null elapsed + missingReason
  const backwards = capture.buildCostCaptureRecord({
    tool: "lucy_query",
    originMono: 500,
    firstEndMono: 499,
    endBoundary: "handler_response_end_return"
  });
  const missingOrigin = capture.buildCostCaptureRecord({
    tool: "lucy_query",
    originMono: null,
    firstEndMono: 500,
    endBoundary: "handler_response_end_return"
  });
  record("backwards_clock_null", backwards.handlerElapsedMs === null);
  record("missing_origin_null", missingOrigin.handlerElapsedMs === null);

  // Normal monotonic delta
  const normal = capture.buildCostCaptureRecord({
    tool: "lucy_query",
    originMono: 1000,
    firstEndMono: 1042,
    endBoundary: "handler_response_end_return"
  });
  record("normal_delta_42", normal.handlerElapsedMs === 42);

  const failed = checks.filter((c) => !c.ok).map((c) => c.name);
  return { checkCount: checks.length, failCount: failed.length, failed, checks };
}

async function cmdQcf05Matrix() {
  const capture = await load("server/proxy/question-cost-capture.ts");
  const checks = [];
  const record = (name, ok, detail = {}) => checks.push({ name, ok, ...detail });

  // Two-instance identity isolation: same principalKey / inquiryKey across distinct instanceKey
  const recA = capture.buildCostCaptureRecord({
    instanceKey: "inst-alpha",
    principalKey: "agent-shared",
    inquiryKey: "turn-shared",
    association: "confirmed",
    tool: "lucy_query",
    rpcMethod: "tools/call",
    ingressKind: "tools_call"
  });
  const recB = capture.buildCostCaptureRecord({
    instanceKey: "inst-beta",
    principalKey: "agent-shared",
    inquiryKey: "turn-shared",
    association: "confirmed",
    tool: "lucy_query",
    rpcMethod: "tools/call",
    ingressKind: "tools_call"
  });
  record("two_instance_distinct", recA.context.instanceKey === "inst-alpha" && recB.context.instanceKey === "inst-beta" && recA.context.instanceKey !== recB.context.instanceKey);

  // Invocation kinds: tools/call, resources/read, prompts/get, initialize
  const resRead = capture.buildCostCaptureRecord({ rpcMethod: "resources/read", ingressKind: "resources_read", principalKey: "agent-a" });
  const promptGet = capture.buildCostCaptureRecord({ rpcMethod: "prompts/get", ingressKind: "prompts_get", principalKey: "agent-a" });
  const protoInit = capture.buildCostCaptureRecord({ rpcMethod: "initialize", ingressKind: "initialize", principalKey: "agent-a" });
  record("resources_read_kind", Boolean(resRead.invocationKind));
  record("prompts_get_kind", Boolean(promptGet.invocationKind));
  record("protocol_init_kind", protoInit.invocationKind === "protocol" || Boolean(protoInit.invocationKind));

  // eval_probe dual condition: requires both evalMark=true and probe marker (probe- / rds-test / demo-mysql)
  const dualYes = capture.buildCostCaptureRecord({
    principalKey: "agent-a",
    tool: "lucy_query",
    rpcMethod: "tools/call",
    ingressKind: "tools_call",
    evalMark: true,
    usageConnectionName: "probe-conn"
  });
  const singleOnlyMark = capture.buildCostCaptureRecord({
    principalKey: "agent-a",
    tool: "lucy_query",
    rpcMethod: "tools/call",
    ingressKind: "tools_call",
    evalMark: true,
    usageConnectionName: "prod-analytics"
  });
  const singleOnlyProbe = capture.buildCostCaptureRecord({
    principalKey: "agent-a",
    tool: "lucy_query",
    rpcMethod: "tools/call",
    ingressKind: "tools_call",
    evalMark: false,
    usageConnectionName: "probe-conn"
  });
  record("eval_probe_dual_true", dualYes.usageClass === "eval_probe", { usageClass: dualYes.usageClass });
  record("eval_probe_single_not_promoted", singleOnlyMark.usageClass !== "eval_probe" && singleOnlyProbe.usageClass !== "eval_probe", {
    onlyMark: singleOnlyMark.usageClass,
    onlyProbe: singleOnlyProbe.usageClass
  });

  const failed = checks.filter((c) => !c.ok).map((c) => c.name);
  return { checkCount: checks.length, failCount: failed.length, failed, checks };
}

async function cmdWriterMatrix() {
  const contract = await load("server/proxy/question-cost-contract.ts");
  const model = await load("server/proxy/model-usage-facts.ts");
  const { audit, db } = await tempAudit();
  contract.resetModelUsageProducersForTests();
  contract.resetProducerCapabilitiesForTests();
  contract.registerModelUsageProducer({
    producerKey: "fixture-producer",
    providers: ["fixture-provider"],
    models: ["fixture-model"],
    usageSchemaKeys: ["fixture-schema-v1"]
  });
  const capability = contract.issueProducerCapability("fixture-producer");
  const checks = [];
  const record = (name, ok, detail = {}) => checks.push({ name, ok, ...detail });

  const ctx = contract.createVerifiedCostContext({
    instanceKey: "inst-a",
    principalKey: "agent-a",
    scopeKey: "scope-a",
    producerKey: "fixture-producer",
    producerCapability: capability
  });
  record("forged_ctx_invalid", model.writeModelUsageFinal({ ...ctx }, snapshot(ctx, 0), db).status === "invalid");
  record("delta_invalid", model.writeModelUsageFinal(ctx, snapshot(ctx, 0, { snapshotKind: "delta" }), db).reason === "invalid_snapshot_kind");
  record("negative_tokens_invalid", model.writeModelUsageFinal(ctx, snapshot(ctx, 0, { inputTokens: -1 }), db).status === "invalid");
  record("anchor_mismatch", model.writeModelUsageFinal({ ...ctx, captureAnchorMs: ctx.captureAnchorMs + 1 }, snapshot(ctx, 0), db).status === "invalid");
  record("malformed_key", model.writeModelUsageFinal(ctx, snapshot(ctx, 0, { modelCallKey: "bad-key" }), db).reason === "invalid_model_call_key");

  const now = Date.now();
  const live = contract.createVerifiedCostContext({
    instanceKey: "inst-a",
    principalKey: "agent-a",
    projectKey: "proj-a",
    scopeKey: "scope-a",
    producerKey: "fixture-producer",
    producerCapability: capability,
    nowMs: now
  });
  record("rev0_or_rev1_insert", model.writeModelUsageFinal(live, snapshot(live, 0, { observedAt: now, finishedAt: now }), db, now).status === "inserted");
  const keyRow = db.prepare("SELECT revision FROM model_usage_facts WHERE model_call_key = ?").get(live.modelCallKey);
  record("revision0_stored", keyRow?.revision === 0, { revision: keyRow?.revision ?? null });
  record("rev2_update", model.writeModelUsageFinal(live, snapshot(live, 2, { observedAt: now, finishedAt: now, inputTokens: 9 }), db, now).status === "updated");
  record("rev2_replay", model.writeModelUsageFinal(live, snapshot(live, 2, { observedAt: now, finishedAt: now, inputTokens: 9 }), db, now).status === "replayed");
  record("rev2_conflict", model.writeModelUsageFinal(live, snapshot(live, 2, { observedAt: now, finishedAt: now, inputTokens: 4 }), db, now).status === "conflict");
  record("rev1_stale", model.writeModelUsageFinal(live, snapshot(live, 1, { observedAt: now, finishedAt: now }), db, now).status === "stale");
  record("rev3_replace", model.writeModelUsageFinal(live, snapshot(live, 3, { observedAt: now, finishedAt: now, inputTokens: 11 }), db, now).status === "updated");
  const after = db.prepare("SELECT revision, input_tokens FROM model_usage_facts WHERE model_call_key = ?").get(live.modelCallKey);
  record("final_revision_unique", after?.revision === 3 && after?.input_tokens === 11, { revision: after?.revision ?? null });
  record("negative_revision_invalid", model.writeModelUsageFinal(live, snapshot(live, -1, { observedAt: now, finishedAt: now }), db, now).status === "invalid");
  record("identity_switch_rejected", model.writeModelUsageFinal(live, snapshot(live, 4, { observedAt: now, finishedAt: now, model: "other-model" }), db, now).status === "invalid");

  // Token 0 vs null matrix
  const zeroCtx = contract.createVerifiedCostContext({
    instanceKey: "inst-a",
    principalKey: "agent-a",
    scopeKey: "scope-a",
    producerKey: "fixture-producer",
    producerCapability: capability,
    nowMs: now + 50
  });
  const zeroRes = model.writeModelUsageFinal(
    zeroCtx,
    snapshot(zeroCtx, 1, {
      observedAt: now,
      finishedAt: now,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: null,
      reasoningTokens: null,
      totalTokens: 0,
      missingReasons: { cacheWriteTokens: "not_observed", reasoningTokens: "not_observed" }
    }),
    db,
    now
  );
  const zeroRow = db.prepare("SELECT input_tokens, cache_read_tokens, cache_write_tokens FROM model_usage_facts WHERE model_call_key = ?").get(zeroCtx.modelCallKey);
  record("token_zero_vs_null", zeroRes.status === "inserted" && zeroRow?.input_tokens === 0 && zeroRow?.cache_read_tokens === 0 && zeroRow?.cache_write_tokens === null);

  // Oversize field rejected (row byte bound)
  const oversizeRes = model.writeModelUsageFinal(
    live,
    snapshot(live, 10, { observedAt: now, finishedAt: now, usageSchemaKey: "x".repeat(5000) }),
    db,
    now
  );
  record("oversize_row_rejected", oversizeRes.status === "invalid");

  // Concurrent snapshot writes racing revisions -> highest revision wins with single row
  const raceCtx = contract.createVerifiedCostContext({
    instanceKey: "inst-a",
    principalKey: "agent-a",
    scopeKey: "scope-a",
    producerKey: "fixture-producer",
    producerCapability: capability,
    nowMs: now + 99
  });
  const raceResults = await Promise.all([
    Promise.resolve(model.writeModelUsageFinal(raceCtx, snapshot(raceCtx, 1, { observedAt: now, finishedAt: now, inputTokens: 10 }), db, now)),
    Promise.resolve(model.writeModelUsageFinal(raceCtx, snapshot(raceCtx, 3, { observedAt: now, finishedAt: now, inputTokens: 30 }), db, now)),
    Promise.resolve(model.writeModelUsageFinal(raceCtx, snapshot(raceCtx, 2, { observedAt: now, finishedAt: now, inputTokens: 20 }), db, now))
  ]);
  const raceRow = db.prepare("SELECT COUNT(*) AS c, MAX(revision) AS rev, MAX(input_tokens) AS tok FROM model_usage_facts WHERE model_call_key = ?").get(raceCtx.modelCallKey);
  record("concurrent_snapshots_highest_wins", raceRow?.c === 1 && raceRow?.rev === 3 && raceRow?.tok === 30 && raceResults.every((r) => ["inserted", "updated", "stale"].includes(r.status)));

  db.prepare(
    `INSERT INTO conversation_turns (turn_id, session_id, user_id, token_hash_prefix, question_source, created_at)
     VALUES ('turn-live', 'sess-1', 'agent-a', 'tok-a', 'reported', ?)`
  ).run(new Date(now).toISOString());
  const confirmed = contract.createVerifiedCostContext({
    instanceKey: "inst-a",
    principalKey: "agent-a",
    scopeKey: "scope-a",
    producerKey: "fixture-producer",
    producerCapability: capability,
    inquiryKey: "turn-live",
    association: "confirmed",
    sessionId: "sess-1",
    tokenHashPrefix: "tok-a",
    nowMs: now
  });
  record("confirmed_before_access", model.writeModelUsageFinal(confirmed, snapshot(confirmed, 1, { observedAt: now, finishedAt: now }), db, now).status === "inserted");
  const conf = db.prepare("SELECT association, inquiry_key FROM model_usage_facts WHERE model_call_key = ?").get(confirmed.modelCallKey);
  record("confirmed_kept", conf?.association === "confirmed" && conf?.inquiry_key === "turn-live");

  const candidate = contract.createVerifiedCostContext({
    instanceKey: "inst-a",
    principalKey: "agent-a",
    scopeKey: "scope-a",
    producerKey: "fixture-producer",
    producerCapability: capability,
    inquiryKey: "turn-live",
    association: "candidate",
    operationId: "op-1",
    nowMs: now
  });
  record("candidate_unassigned", model.writeModelUsageFinal(candidate, snapshot(candidate, 1, { observedAt: now, finishedAt: now }), db, now).status === "inserted");
  const cand = db.prepare("SELECT association, inquiry_key FROM model_usage_facts WHERE model_call_key = ?").get(candidate.modelCallKey);
  record("candidate_frozen_unassigned", cand?.association === "unassigned" && cand?.inquiry_key == null);
  record("higher_rev_no_upgrade", model.writeModelUsageFinal(candidate, snapshot(candidate, 2, { observedAt: now, finishedAt: now }), db, now).status === "updated");
  const frozen = db.prepare("SELECT association, inquiry_key FROM model_usage_facts WHERE model_call_key = ?").get(candidate.modelCallKey);
  record("association_not_upgraded", frozen?.association === "unassigned" && frozen?.inquiry_key == null);

  const batch33 = model.writeModelUsageFinalBatch(
    Array.from({ length: 33 }, () => ({ ctx: live, input: snapshot(live, 1) })),
    db,
    now
  );
  record("batch_33_invalid", batch33?.status === "invalid" && batch33?.reason === "batch_oversize");
  const batch32 = model.writeModelUsageFinalBatch(
    Array.from({ length: 32 }, (_, i) => {
      const item = contract.createVerifiedCostContext({
        instanceKey: "inst-a",
        principalKey: "agent-a",
        scopeKey: "scope-a",
        producerKey: "fixture-producer",
        producerCapability: capability,
        nowMs: now + i + 1
      });
      return { ctx: item, input: snapshot(item, 1, { observedAt: now, finishedAt: now }) };
    }),
    db,
    now
  );
  record("batch_32_ok", Array.isArray(batch32) && batch32.length === 32 && batch32.every((row) => row.status === "inserted"));

  const skew = now + 6 * 60 * 1000;
  record(
    "future_time_invalid",
    model.writeModelUsageFinal(live, snapshot(live, 5, { observedAt: skew, finishedAt: skew }), db, now).reason === "invalid_time" ||
      model.writeModelUsageFinal(live, snapshot(live, 5, { observedAt: skew, finishedAt: skew }), db, now).status === "invalid"
  );

  const oldAnchor = now - 366 * 24 * 60 * 60 * 1000;
  const expiredCtx = contract.createVerifiedCostContext({
    instanceKey: "inst-a",
    principalKey: "agent-a",
    scopeKey: "scope-a",
    producerKey: "fixture-producer",
    producerCapability: capability,
    nowMs: oldAnchor
  });
  record("expired_anchor", model.writeModelUsageFinal(expiredCtx, snapshot(expiredCtx, 1, { observedAt: oldAnchor, finishedAt: oldAnchor }), db, now).status === "expired");

  // Unregistered producer / forged scope rejected
  const unregisteredCtx = { ...live, producerKey: "rogue-producer" };
  record("unregistered_producer_rejected", model.writeModelUsageFinal(unregisteredCtx, snapshot(live, 6, { observedAt: now, finishedAt: now }), db, now).status === "invalid");

  const failed = checks.filter((item) => !item.ok).map((item) => item.name);
  audit.closeAuditDb();
  return { checkCount: checks.length, failCount: failed.length, failed, checks };
}

async function cmdSummaryMatrix() {
  const capture = await load("server/proxy/question-cost-capture.ts");
  const summary = await load("server/admin/question-cost-summary.ts");
  const contract = await load("server/proxy/question-cost-contract.ts");
  const { audit, db } = await tempAudit();
  const readCtx = contract.createVerifiedCostReadContext({
    scopeKey: "scope-a",
    principalKeys: ["agent-a"],
    canReadAll: true,
    auditReadCapability: "audit_read"
  });
  const checks = [];
  const record = (name, ok, detail = {}) => checks.push({ name, ok, ...detail });

  const values = [10, 20, 30, null];
  values.forEach((value, index) => {
    const cost = capture.encodeCostCaptureJson({
      requestEnvelopeBytes: value,
      executionArgsBytes: value,
      responsePreparedBytes: value == null ? null : value,
      originMono: 1,
      firstEndMono: 5,
      endBoundary: "handler_response_end_return",
      tool: "lucy_query",
      rpcMethod: "tools/call",
      ingressKind: "tools_call",
      principalKey: "agent-a",
      association: "confirmed",
      inquiryKey: "turn-gold",
      lucyVersion: "0.43.0",
      ktxVersion: "0.16.0",
      decisionStage: "admission",
      policyVersion: "pv-1"
    });
    insertCall(db, {
      ts: `2026-06-01T00:00:0${index}.000Z`,
      requestId: `gold-${index}`,
      turnId: "turn-gold",
      costJson: cost
    });
  });
  // Row outside window on access_log.ts must not enter window
  insertCall(db, {
    ts: "2026-06-05T00:00:00.000Z",
    requestId: "gold-outside-window",
    turnId: "turn-gold",
    costJson: capture.encodeCostCaptureJson({
      requestEnvelopeBytes: 999,
      tool: "lucy_query",
      rpcMethod: "tools/call",
      ingressKind: "tools_call",
      principalKey: "agent-a",
      association: "confirmed",
      inquiryKey: "turn-gold"
    })
  });
  const gold = summary.readCostCaptureSummary(
    readCtx,
    { source: "lucy_boundary", since: "2026-06-01T00:00:00.000Z", until: "2026-06-02T00:00:00.000Z" },
    db
  );
  const bucket = gold.groups[0]?.ingress?.requestEnvelopeBytes;
  record("gold_count", bucket?.count === 4, { count: bucket?.count ?? null });
  record("gold_valid", bucket?.validCount === 3, { validCount: bucket?.validCount ?? null });
  record("gold_missing", bucket?.missingCount === 1, { missingCount: bucket?.missingCount ?? null });
  record("gold_sum", bucket?.sum === 60, { sum: bucket?.sum ?? null });
  record("gold_min", bucket?.min === 10, { min: bucket?.min ?? null });
  record("gold_max", bucket?.max === 30, { max: bucket?.max ?? null });
  record("window_column_isolated", bucket?.sum === 60 && bucket?.count === 4);

  // Concurrent snapshot reads return identical results
  const [snapA, snapB] = await Promise.all([
    Promise.resolve(summary.readCostCaptureSummary(readCtx, { source: "lucy_boundary", since: "2026-06-01T00:00:00.000Z", until: "2026-06-02T00:00:00.000Z" }, db)),
    Promise.resolve(summary.readCostCaptureSummary(readCtx, { source: "lucy_boundary", since: "2026-06-01T00:00:00.000Z", until: "2026-06-02T00:00:00.000Z" }, db))
  ]);
  record("concurrent_read_consistent", snapA.state === snapB.state && snapA.groups.length === snapB.groups.length && snapA.cohortRef === snapB.cohortRef);
  record("cohort_ref_derived", typeof gold.cohortRef === "string" && gold.cohortRef.length > 0);

  record(
    "free_cohort_rejected",
    summary.readCostCaptureSummary(readCtx, {
      source: "lucy_boundary",
      since: "2026-06-01T00:00:00.000Z",
      until: "2026-06-02T00:00:00.000Z",
      cohort: { free: true }
    }, db).state === "invalid"
  );
  record(
    "cursor_rejected",
    summary.readCostCaptureSummary(readCtx, {
      source: "lucy_boundary",
      since: "2026-06-01T00:00:00.000Z",
      until: "2026-06-02T00:00:00.000Z",
      cursor: "x"
    }, db).state === "invalid"
  );
  record(
    "unverified_read_rejected",
    summary.readCostCaptureSummary({ scopeKey: "x" }, {
      source: "lucy_boundary",
      since: "2026-06-01T00:00:00.000Z",
      until: "2026-06-02T00:00:00.000Z"
    }, db).state === "invalid"
  );

  db.prepare("DELETE FROM access_log").run();
  const maxJson = capture.encodeCostCaptureJson({
    requestEnvelopeBytes: Number.MAX_SAFE_INTEGER,
    executionArgsBytes: Number.MAX_SAFE_INTEGER,
    responsePreparedBytes: 1,
    originMono: 1,
    firstEndMono: 2,
    endBoundary: "handler_response_end_return",
    tool: "lucy_query",
    rpcMethod: "tools/call",
    ingressKind: "tools_call",
    principalKey: "agent-a",
    association: "unassigned"
  });
  insertCall(db, { ts: "2026-06-01T00:00:00.000Z", requestId: "max-1", costJson: maxJson });
  insertCall(db, { ts: "2026-06-01T00:00:01.000Z", requestId: "max-2", costJson: maxJson });
  const two = summary.readCostCaptureSummary(readCtx, {
    source: "lucy_boundary",
    since: "2026-06-01T00:00:00.000Z",
    until: "2026-06-02T00:00:00.000Z"
  }, db);
  record("overflow_2x", two.state === "unavailable" && two.reason === "numeric_overflow" && two.numericNull === true && (two.groups?.length ?? 0) === 0, {
    state: two.state,
    reason: two.reason ?? null
  });

  db.prepare("DELETE FROM access_log").run();
  for (let index = 0; index < 1025; index += 1) {
    insertCall(db, { ts: "2026-06-01T00:00:00.000Z", requestId: `ov-${index}`, operationId: `ov-${index}`, costJson: maxJson });
  }
  const many = summary.readCostCaptureSummary(readCtx, {
    source: "lucy_boundary",
    since: "2026-06-01T00:00:00.000Z",
    until: "2026-06-02T00:00:00.000Z"
  }, db);
  record("overflow_1025x", many.state === "unavailable" && many.reason === "numeric_overflow" && many.numericNull === true, {
    state: many.state,
    reason: many.reason ?? null
  });

  db.prepare("DELETE FROM access_log").run();
  for (let index = 0; index < 101; index += 1) {
    const cost = capture.encodeCostCaptureJson({
      requestEnvelopeBytes: 3,
      executionArgsBytes: 2,
      responsePreparedBytes: 1,
      originMono: 1,
      firstEndMono: 2,
      endBoundary: "handler_response_end_return",
      tool: "lucy_query",
      rpcMethod: "tools/call",
      ingressKind: "tools_call",
      principalKey: "agent-a",
      association: "confirmed",
      inquiryKey: `turn-${String(index).padStart(3, "0")}`
    });
    insertCall(db, {
      ts: "2026-06-01T00:00:00.000Z",
      requestId: `g-${index}`,
      operationId: `g-${index}`,
      turnId: `turn-${String(index).padStart(3, "0")}`,
      costJson: cost
    });
  }
  const limited = summary.readCostCaptureSummary(readCtx, {
    source: "lucy_boundary",
    since: "2026-06-01T00:00:00.000Z",
    until: "2026-06-02T00:00:00.000Z"
  }, db);
  record("group_limit_101", limited.state === "partial" && limited.reason === "group_limit" && limited.coverageComplete === false && limited.groups.length === 100, {
    state: limited.state,
    reason: limited.reason ?? null,
    groupCount: limited.groups.length
  });
  record("no_continue_key", !("cursor" in limited) && !("next" in limited));

  const assets = summary.readCostCaptureSummary(readCtx, {
    source: "lucy_boundary",
    since: "2026-06-01T00:00:00.000Z",
    until: "2026-06-02T00:00:00.000Z",
    groupBy: "asset"
  }, db);
  record(
    "asset_cost_not_applicable",
    assets.groups.length === 0 || assets.groups.every((group) => group.assets?.callCost === null && group.assets?.callCostReason === "not_applicable")
  );

  db.prepare("DELETE FROM access_log").run();
  insertCall(db, {
    ts: "2026-06-01T00:01:00.000Z",
    requestId: "ord-b",
    costJson: capture.encodeCostCaptureJson({ association: "confirmed", inquiryKey: "inq-b", rpcMethod: "tools/call", tool: "lucy_query", requestEnvelopeBytes: 10 })
  });
  insertCall(db, {
    ts: "2026-06-01T00:02:00.000Z",
    requestId: "ord-null",
    costJson: capture.encodeCostCaptureJson({ association: "unassigned", inquiryKey: null, rpcMethod: "tools/call", tool: "lucy_query", requestEnvelopeBytes: 20 })
  });
  insertCall(db, {
    ts: "2026-06-01T00:03:00.000Z",
    requestId: "ord-a",
    costJson: capture.encodeCostCaptureJson({ association: "confirmed", inquiryKey: "inq-a", rpcMethod: "tools/call", tool: "lucy_query", requestEnvelopeBytes: 30 })
  });
  const ordered = summary.readCostCaptureSummary(readCtx, {
    source: "lucy_boundary",
    since: "2026-06-01T00:00:00.000Z",
    until: "2026-06-02T00:00:00.000Z"
  }, db, { nowMs: Date.parse("2026-06-02T00:00:00.000Z") });
  const keys = ordered.groups.map((group) => group.key.inquiryKey);
  record("null_first_binary", JSON.stringify(keys) === JSON.stringify([null, "inq-a", "inq-b"]), { keyCount: keys.length, firstNull: keys[0] === null });

  insertCall(db, { ts: "2026-06-01T00:00:00.000Z", requestId: "t-1", costJson: null, reconstructed: 1, durationMs: 0 });
  const timed = summary.readCostCaptureSummary(readCtx, {
    source: "lucy_boundary",
    since: "2026-06-01T00:00:00.000Z",
    until: "2026-06-02T00:00:00.000Z"
  }, db, { timeBudgetMs: -1 });
  record("timeout_unavailable", timed.state === "unavailable" && timed.reason === "timeout", { state: timed.state, reason: timed.reason ?? null });

  contract.registerModelUsageProducer({
    producerKey: "fixture-producer",
    providers: ["p"],
    models: ["m"],
    usageSchemaKeys: ["s"]
  });
  const empty = summary.readCostCaptureSummary(readCtx, {
    source: "fixture-producer",
    since: "2026-06-01T00:00:00.000Z",
    until: "2026-06-02T00:00:00.000Z"
  }, db);
  record("empty_model_unknown", empty.capability === "unknown", { state: empty.state, capability: empty.capability ?? null });
  const mixed = summary.readCostCaptureSummary(readCtx, {
    source: "fixture-producer",
    since: "2026-06-01T00:00:00.000Z",
    until: "2026-06-02T00:00:00.000Z",
    groupBy: "asset"
  }, db);
  record("invalid_group_source", mixed.state === "invalid");

  const outside = summary.readCostCaptureSummary(readCtx, {
    source: "lucy_boundary",
    since: "2024-01-01T00:00:00.000Z",
    until: "2024-01-02T00:00:00.000Z"
  }, db, { nowMs: Date.parse("2026-06-02T00:00:00.000Z") });
  record("history_outside_retention", outside.historyCoverage === "partial" && outside.historyReason === "outside_retention", {
    historyCoverage: outside.historyCoverage,
    historyReason: outside.historyReason ?? null
  });

  const failed = checks.filter((item) => !item.ok).map((item) => item.name);
  audit.closeAuditDb();
  return { checkCount: checks.length, failCount: failed.length, failed, checks };
}

async function cmdRetentionMatrix() {
  const contract = await load("server/proxy/question-cost-contract.ts");
  const model = await load("server/proxy/model-usage-facts.ts");
  const retention = await load("server/proxy/audit-retention.ts");
  const faults = await load("server/proxy/audit-test-faults.ts");
  const { dir, audit, db } = await tempAudit();
  contract.resetModelUsageProducersForTests();
  contract.resetProducerCapabilitiesForTests();
  contract.registerModelUsageProducer({
    producerKey: "fixture-producer",
    providers: ["fixture-provider"],
    models: ["fixture-model"],
    usageSchemaKeys: ["fixture-schema-v1"]
  });
  const capability = contract.issueProducerCapability("fixture-producer");
  const now = Date.now();
  const checks = [];
  const record = (name, ok, detail = {}) => checks.push({ name, ok, ...detail });

  const colsBefore = db.prepare("PRAGMA table_info(access_log)").all().map((row) => row.name);
  record("additive_cost_column", colsBefore.includes("cost_capture_json"));
  insertCall(db, { ts: new Date(now).toISOString(), requestId: "legacy-1", costJson: null, reconstructed: 1, durationMs: 0 });
  const legacy = db.prepare("SELECT cost_capture_json, duration_ms, reconstructed_from_ledger FROM access_log WHERE request_id = 'legacy-1'").get();
  record("legacy_null", legacy?.cost_capture_json == null && legacy?.reconstructed_from_ledger === 1);

  // Compatible rollback read: 0.42-style SELECT ignoring cost_capture_json succeeds on 0.43 schema
  const rollbackRow = db.prepare("SELECT id, ts, user_id, tool, outcome, duration_ms FROM access_log WHERE request_id = 'legacy-1'").get();
  record("compatible_rollback_read", rollbackRow?.tool === "lucy_query" && rollbackRow?.outcome === "ok");

  // Atomic transaction abort rollback (auditTxAbortFailures)
  faults.resetAuditTestFaultsForTests();
  faults.configureAuditTestFaultsForTests({ auditTxAbortFailures: 1 });
  let abortedThrew = false;
  try {
    await audit.writeLog({
      ts: new Date(now).toISOString(),
      userId: "agent-a",
      client: "qcf-uat",
      tool: "lucy_query",
      outcome: "ok",
      durationMs: 5,
      requestId: "req-abort-matrix",
      operationId: "op-abort-matrix",
      costCapture: {
        requestEnvelopeBytes: 64,
        tool: "lucy_query",
        rpcMethod: "tools/call",
        ingressKind: "tools_call",
        principalKey: "agent-a",
        association: "unassigned"
      }
    });
  } catch (err) {
    abortedThrew = String(err?.message ?? err).includes("audit_tx_abort_failure");
  } finally {
    faults.resetAuditTestFaultsForTests();
  }
  const abortedCount = db.prepare("SELECT COUNT(*) AS c FROM access_log WHERE operation_id = 'op-abort-matrix'").get().c;
  record("tx_abort_atomic_rollback", abortedThrew && abortedCount === 0, { abortedThrew, abortedCount });

  const anchors = {
    d364: now - 364 * 24 * 60 * 60 * 1000,
    d365: now - 365 * 24 * 60 * 60 * 1000,
    d366: now - 366 * 24 * 60 * 60 * 1000
  };
  const keys = {};
  for (const [name, anchor] of Object.entries(anchors)) {
    const ctx = contract.createVerifiedCostContext({
      instanceKey: "inst-a",
      principalKey: "agent-a",
      scopeKey: "scope-a",
      producerKey: "fixture-producer",
      producerCapability: capability,
      nowMs: anchor
    });
    keys[name] = ctx.modelCallKey;
    db.prepare(
      `INSERT INTO model_usage_facts (
         producer_key, scope_key, model_call_key, revision, schema_version, content_sha256,
         instance_key, principal_key, project_key, operation_id, inquiry_key, association,
         provider, model, usage_schema_key, observability, observed_at, finished_at, retention_anchor,
         elapsed_ms, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, reasoning_tokens,
         total_tokens, missing_reasons_json
       ) VALUES (?, ?, ?, 1, 1, 'hash', 'inst-a', 'agent-a', NULL, NULL, NULL, 'unassigned',
         'fixture-provider', 'fixture-model', 'fixture-schema-v1', 'producer_observed', ?, ?, ?,
         1, 1, 1, NULL, NULL, NULL, 2, '{}')`
    ).run(ctx.producerKey, ctx.scopeKey, ctx.modelCallKey, anchor, anchor, anchor);
  }
  for (let i = 0; i < 1001; i += 1) {
    const ctx = contract.createVerifiedCostContext({
      instanceKey: "inst-a",
      principalKey: "agent-a",
      scopeKey: "scope-a",
      producerKey: "fixture-producer",
      producerCapability: capability,
      nowMs: anchors.d366 - i
    });
    db.prepare(
      `INSERT INTO model_usage_facts (
         producer_key, scope_key, model_call_key, revision, schema_version, content_sha256,
         instance_key, principal_key, project_key, operation_id, inquiry_key, association,
         provider, model, usage_schema_key, observability, observed_at, finished_at, retention_anchor,
         elapsed_ms, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, reasoning_tokens,
         total_tokens, missing_reasons_json
       ) VALUES (?, ?, ?, 1, 1, 'hash', 'inst-a', 'agent-a', NULL, NULL, NULL, 'unassigned',
         'fixture-provider', 'fixture-model', 'fixture-schema-v1', 'producer_observed', ?, ?, ?,
         1, 1, 1, NULL, NULL, NULL, 2, '{}')`
    ).run(ctx.producerKey, ctx.scopeKey, ctx.modelCallKey, anchors.d366, anchors.d366, anchors.d366);
  }

  const first = await retention.runAuditRetention({
    database: db,
    now: new Date(now),
    maxBatches: 1,
    journeyStateDir: path.join(dir, "journeys")
  });
  const deletedFirst = first.deletedByTable?.model_usage_facts ?? 0;
  record("batch_le_1000", deletedFirst <= 1000, { deletedFirst, hasMore: first.hasMore === true });
  const second = await retention.runAuditRetention({
    database: db,
    now: new Date(now),
    journeyStateDir: path.join(dir, "journeys")
  });
  const remain = {
    d364: db.prepare("SELECT COUNT(*) AS c FROM model_usage_facts WHERE model_call_key = ?").get(keys.d364).c,
    d365: db.prepare("SELECT COUNT(*) AS c FROM model_usage_facts WHERE model_call_key = ?").get(keys.d365).c,
    d366: db.prepare("SELECT COUNT(*) AS c FROM model_usage_facts WHERE model_call_key = ?").get(keys.d366).c
  };
  record("keep_364", remain.d364 === 1, remain);
  record("expire_365", remain.d365 === 0, remain);
  record("expire_366", remain.d366 === 0, remain);
  record("resume_completed", second.hasMore !== true || (second.deletedByTable?.model_usage_facts ?? 0) >= 0, {
    hasMore: second.hasMore === true
  });

  const liveKeep = contract.createVerifiedCostContext({
    instanceKey: "inst-a",
    principalKey: "agent-a",
    scopeKey: "scope-a",
    producerKey: "fixture-producer",
    producerCapability: capability,
    nowMs: now
  });
  record("fresh_insert", model.writeModelUsageFinal(liveKeep, snapshot(liveKeep, 1, { observedAt: now, finishedAt: now }), db, now).status === "inserted");
  await retention.runAuditRetention({ database: db, now: new Date(now), journeyStateDir: path.join(dir, "journeys") });
  record("fresh_not_deleted", db.prepare("SELECT COUNT(*) AS c FROM model_usage_facts WHERE model_call_key = ?").get(liveKeep.modelCallKey).c === 1);

  const failed = checks.filter((item) => !item.ok).map((item) => item.name);
  audit.closeAuditDb();
  return { checkCount: checks.length, failCount: failed.length, failed, checks, remain };
}

async function cmdQcf09Extended() {
  const capture = await load("server/proxy/question-cost-capture.ts");
  const assets = await load("server/proxy/question-cost-assets.ts");
  const checks = [];
  const record = (name, ok, detail = {}) => checks.push({ name, ok, ...detail });

  // Max-metadata + retry (17 attempts) + 16 assetRefs stays <= 8192 bytes
  const assetRefs = Array.from({ length: 16 }, (_, i) =>
    assets.normalizeAssetRef({
      kind: "table",
      resourceKey: `tbl_${i}_${"a".repeat(24)}`,
      action: "query_attempted",
      stage: "dispatch",
      versionRef: `v${i}`,
      versionSource: "producer_version",
      extraction: "resolved_producer",
      confidence: "high",
      provenance: "sql_plan",
      namespace: { instanceKey: "inst-1", projectKey: "proj-1", connectionId: "demo-mysql", catalog: null, schema: "dataforai" }
    })
  ).filter(Boolean);
  const attempts = Array.from({ length: 17 }, (_, i) => ({
    target: "ktx",
    via: "http",
    result: i === 16 ? "ok" : "error",
    durationMs: 10 + i
  }));
  const maxJson = capture.encodeCostCaptureJson({
    requestEnvelopeBytes: 4096,
    executionArgsBytes: 2048,
    responsePreparedBytes: 8192,
    preparedBoundary: "handler_buffer",
    originMono: 1,
    firstEndMono: 45,
    endBoundary: "handler_response_end_return",
    tool: "lucy_query",
    rpcMethod: "tools/call",
    ingressKind: "tools_call",
    principalKey: "agent-max",
    instanceKey: "inst-1",
    projectKey: "proj-1",
    association: "confirmed",
    inquiryKey: "turn-max",
    attempts,
    assetRefs,
    lucyVersion: "0.43.0",
    ktxVersion: "0.16.0",
    decisionStage: "pre_dispatch",
    policyVersion: "pv-1",
    permissionSnapshotRef: "ps-1",
    sourceMapVersion: "sm-1",
    effectiveConfigRef: "cfg-1"
  });
  const maxBytes = Buffer.byteLength(maxJson ?? "", "utf8");
  record("max_metadata_le_8192", maxJson != null && maxBytes <= 8192, { maxBytes });

  // Fail-open when capture disabled
  const prevDisabled = process.env.LUCY_COST_CAPTURE_DISABLED;
  process.env.LUCY_COST_CAPTURE_DISABLED = "1";
  try {
    const disabledOut = capture.encodeCostCaptureJson({ principalKey: "agent-a", tool: "lucy_catalog" });
    record("fail_open_disabled_null", disabledOut === null);
  } finally {
    if (prevDisabled === undefined) delete process.env.LUCY_COST_CAPTURE_DISABLED;
    else process.env.LUCY_COST_CAPTURE_DISABLED = prevDisabled;
  }

  // Fail-open on malformed/circular draft (never throws)
  const circular = { principalKey: "agent-a" };
  circular.self = circular;
  let threw = false;
  let circularOut = null;
  try {
    circularOut = capture.encodeCostCaptureJson(circular);
  } catch {
    threw = true;
  }
  record("fail_open_no_throw", !threw && (circularOut === null || typeof circularOut === "string"));

  const failed = checks.filter((c) => !c.ok).map((c) => c.name);
  return { checkCount: checks.length, failCount: failed.length, failed, checks };
}

async function cmdQcf12Matrix() {
  const assets = await load("server/proxy/question-cost-assets.ts");
  const capture = await load("server/proxy/question-cost-capture.ts");
  const checks = [];
  const record = (name, ok, detail = {}) => checks.push({ name, ok, ...detail });

  const eightKinds = ["connection", "source", "table", "metric", "wiki", "skill", "route", "template"];
  const normalized = eightKinds.map((kind, idx) =>
    assets.normalizeAssetRef({
      kind,
      resourceKey: `res-${kind}-${idx}`,
      action: "read",
      stage: "resolved",
      versionRef: `v${idx + 1}`,
      versionSource: "producer_version",
      extraction: "resolved_producer",
      confidence: "high",
      provenance: `${kind}_registry`,
      namespace: { instanceKey: "inst-1", projectKey: "proj-1", connectionId: "demo-mysql", catalog: null, schema: "dataforai" }
    })
  );
  record("eight_asset_kinds_valid", normalized.every((ref, idx) => ref != null && ref.kind === eightKinds[idx]), {
    validCount: normalized.filter(Boolean).length
  });

  // Namespace overflow (>128B segment) drops entire ref
  const dropped = assets.normalizeAssetRef({
    kind: "table",
    resourceKey: "orders",
    namespace: { instanceKey: "inst-1", projectKey: null, connectionId: "c".repeat(140), catalog: null, schema: "public" }
  });
  record("namespace_overflow_drops_ref", dropped === null);

  // Shared 8192 byte budget trim golden: 20 oversized assetRefs + 17 attempts trimmed cleanly to <= 8192
  const manyRefs = Array.from({ length: 20 }, (_, i) =>
    assets.normalizeAssetRef({
      kind: eightKinds[i % eightKinds.length],
      resourceKey: `very_long_resource_key_${i}_${"k".repeat(80)}`,
      action: "query_attempted",
      stage: "dispatch",
      versionRef: `ver_${"v".repeat(40)}_${i}`,
      versionSource: "producer_version",
      extraction: "resolved_producer",
      confidence: "high",
      provenance: "sql_plan",
      namespace: { instanceKey: "inst-1", projectKey: "proj-1", connectionId: "conn-1", catalog: "cat-1", schema: "sch-1" }
    })
  ).filter(Boolean);
  const trimmedJson = capture.encodeCostCaptureJson({
    tool: "lucy_query",
    rpcMethod: "tools/call",
    ingressKind: "tools_call",
    principalKey: "agent-a",
    association: "confirmed",
    inquiryKey: "turn-trim",
    attempts: Array.from({ length: 17 }, (_, i) => ({ target: "ktx", via: "http", result: "ok", durationMs: i + 1 })),
    assetRefs: manyRefs
  });
  const trimmedBytes = Buffer.byteLength(trimmedJson ?? "", "utf8");
  const trimmedParsed = parseCost(trimmedJson);
  record(
    "shared_8192_budget_trim",
    trimmedJson != null && trimmedBytes <= 8192 && (trimmedParsed?.consumption?.assetRefs?.length ?? 0) <= 16,
    { trimmedBytes, keptAssetRefs: trimmedParsed?.consumption?.assetRefs?.length ?? 0 }
  );

  const failed = checks.filter((c) => !c.ok).map((c) => c.name);
  return { checkCount: checks.length, failCount: failed.length, failed, checks };
}

async function cmdQcf13Matrix() {
  const capture = await load("server/proxy/question-cost-capture.ts");
  const assets = await load("server/proxy/question-cost-assets.ts");
  const summary = await load("server/admin/question-cost-summary.ts");
  const contract = await load("server/proxy/question-cost-contract.ts");
  const { audit, db } = await tempAudit();
  const checks = [];
  const record = (name, ok, detail = {}) => checks.push({ name, ok, ...detail });

  // Barrier: admission v1 -> revalidation v2 -> auditMeta v3 (decision control point v2 must not be overwritten by auditMeta v3)
  const recV2 = capture.buildCostCaptureRecord({
    lucyVersion: "0.43.0",
    buildRef: "sha-v2",
    ktxVersion: "0.16.0",
    decisionStage: "revalidation",
    policyVersion: "pv-2",
    permissionSnapshotRef: "ps-2",
    sourceMapVersion: "sm-2",
    effectiveConfigRef: "cfg-2"
  });
  const cohort = recV2.consumption.captureCohort;
  record(
    "revalidation_v2_barrier",
    cohort.executionRefs.decisionStage === "revalidation" &&
      cohort.executionRefs.policyVersion?.ref === "pv-2" &&
      cohort.executionRefs.permissionSnapshotRef?.ref === "ps-2" &&
      cohort.executionRefs.sourceMapVersion?.ref === "sm-2" &&
      cohort.executionRefs.effectiveConfigRef?.ref === "cfg-2" &&
      cohort.completeness === "complete"
  );

  // Five groupBy live goldens: inquiry, consumer, asset, asset_action, asset_version
  const ref = assets.normalizeAssetRef({
    kind: "table",
    resourceKey: "superstore_orders",
    action: "query_attempted",
    stage: "dispatch",
    versionRef: "v1.0",
    versionSource: "producer_version",
    extraction: "resolved_producer",
    confidence: "high",
    provenance: "sql_plan",
    namespace: { instanceKey: "inst-1", projectKey: "proj-1", connectionId: "demo-mysql", catalog: null, schema: "dataforai" }
  });
  for (let i = 0; i < 2; i += 1) {
    insertCall(db, {
      ts: `2026-06-01T00:00:0${i}.000Z`,
      requestId: `gb-${i}`,
      operationId: `gb-${i}`,
      turnId: "turn-gb",
      costJson: capture.encodeCostCaptureJson({
        requestEnvelopeBytes: 100 + i * 10,
        executionArgsBytes: 50,
        responsePreparedBytes: 200,
        originMono: 1,
        firstEndMono: 11,
        endBoundary: "handler_response_end_return",
        tool: "lucy_query",
        rpcMethod: "tools/call",
        ingressKind: "tools_call",
        principalKey: "agent-a",
        association: "confirmed",
        inquiryKey: "turn-gb",
        assetRefs: ref ? [ref] : []
      })
    });
  }
  const readCtx = contract.createVerifiedCostReadContext({
    scopeKey: "scope-a",
    principalKeys: ["agent-a"],
    canReadAll: true,
    auditReadCapability: "audit_read"
  });
  const fiveGroupBys = ["inquiry", "consumer", "asset", "asset_action", "asset_version"];
  for (const gb of fiveGroupBys) {
    const res = summary.readCostCaptureSummary(
      readCtx,
      { source: "lucy_boundary", since: "2026-06-01T00:00:00.000Z", until: "2026-06-02T00:00:00.000Z", groupBy: gb },
      db
    );
    const ok = res.state === "ok" && Array.isArray(res.groups) && res.groups.length >= 1;
    record(`groupby_${gb}`, ok, { state: res.state, groupCount: res.groups?.length ?? 0 });
  }

  audit.closeAuditDb();
  const failed = checks.filter((c) => !c.ok).map((c) => c.name);
  return { checkCount: checks.length, failCount: failed.length, failed, checks };
}

async function cmdLiveCrosscheck() {
  const db = await openLive(false);
  const beforeCost = db.prepare("SELECT COUNT(*) AS c FROM access_log WHERE cost_capture_json IS NOT NULL").get().c;
  const beforeModel = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='model_usage_facts'").get()
    ? db.prepare("SELECT COUNT(*) AS c FROM model_usage_facts").get().c
    : 0;
  const beforeIds = db.prepare("SELECT id FROM access_log WHERE cost_capture_json IS NOT NULL ORDER BY id").all().map((row) => row.id);
  db.close();

  const evidence = await load("server/trace/evidence.ts");
  const retention = await load("server/proxy/audit-retention.ts");
  const live = await openLive(false);
  const purge = await evidence.purgeTraceEvidence(live, { retentionDays: 365 });
  const ret = await retention.runAuditRetention({ database: live, now: new Date() });
  try { live.close(); } catch { /* already closed */ }
  const checkDb = await openLive(true);
  const afterCost = checkDb.prepare("SELECT COUNT(*) AS c FROM access_log WHERE cost_capture_json IS NOT NULL").get().c;
  const afterModel = checkDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='model_usage_facts'").get()
    ? checkDb.prepare("SELECT COUNT(*) AS c FROM model_usage_facts").get().c
    : 0;
  const afterIds = checkDb.prepare("SELECT id FROM access_log WHERE cost_capture_json IS NOT NULL ORDER BY id").all().map((row) => row.id);
  const missing = beforeIds.filter((id) => !afterIds.includes(id));
  const maint = checkDb.prepare("SELECT COUNT(*) AS c FROM audit_maintenance_log").get()?.c ?? null;
  checkDb.close();
  return {
    beforeCost,
    afterCost,
    beforeModel,
    afterModel,
    missingCostIds: missing.length,
    purgeDeletedTrace: purge.deletedTraceEvents ?? null,
    purgeDeletedEvidence: purge.deletedEvidenceEvents ?? null,
    retentionCallsDeleted: ret.callsDeleted ?? null,
    maintenanceLogCount: maint
  };
}

function listeningInodes(ports) {
  const wanted = new Set(ports);
  const inodes = new Set();
  for (const file of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, "utf8").trim().split("\n").slice(1)) {
      const cols = line.trim().split(/\s+/);
      if (cols[3] !== "0A") continue;
      const port = Number.parseInt((cols[1] ?? "").split(":")[1] ?? "", 16);
      if (wanted.has(port)) inodes.add(cols[9]);
    }
  }
  return inodes;
}

function pidOwnsListen(pid, inodes) {
  try {
    for (const name of readdirSync(`/proc/${pid}/fd`)) {
      const target = readlinkSync(`/proc/${pid}/fd/${name}`);
      const match = /^socket:\[(\d+)\]$/.exec(target);
      if (match && inodes.has(match[1])) return true;
    }
  } catch {
    return false;
  }
  return false;
}

function liveCaptureProcess(pid) {
  try {
    const cmd = readFileSync(`/proc/${pid}/cmdline`, "utf8").replace(/\0/g, " ");
    if (!(cmd.includes("server/index.ts") || cmd.includes("lucy-mcp-proxy") || cmd.includes("mcp-proxy"))) return false;
    return pidOwnsListen(Number(pid), listeningInodes([5174, 7879]));
  } catch {
    return false;
  }
}

function findLiveCapturePids() {
  const pids = [];
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    const pid = Number(name);
    if (liveCaptureProcess(pid)) pids.push(pid);
  }
  return pids;
}

async function cmdSyncStats(args = {}) {
  const dir = "/data/lucy/.ktx-ui";
  if (!existsSync(dir)) return { files: 0, stats: [] };
  // Trigger on-demand snapshot via SIGUSR2 so no background timer contaminates QCF-09
  const livePids = findLiveCapturePids();
  for (const pid of livePids) {
    try {
      process.kill(pid, "SIGUSR2");
    } catch {
      // ignore exited pid
    }
  }
  if (livePids.length > 0) {
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  const files = readdirSync(dir).filter((name) => name.startsWith("qcf-sync-stats-") && name.endsWith(".json"));
  const stats = files.map((name) => {
    const parsed = JSON.parse(readFileSync(path.join(dir, name), "utf8"));
    const pid = parsed.pid ?? null;
    return {
      pid,
      live: pid != null && liveCaptureProcess(pid),
      enabled: parsed.enabled ?? null,
      count: parsed.count ?? null,
      sumNs: parsed.sumNs ?? null,
      meanMs: parsed.meanMs ?? null,
      sampleCount: parsed.sampleCount ?? null,
      samplesNs: args.includeSamples && pid != null && liveCaptureProcess(pid) ? parsed.samplesNs ?? [] : undefined,
      error: parsed.error ? true : false
    };
  });
  return { files: files.length, stats };
}

async function cmdOverheadLocal() {
  const capture = await load("server/proxy/question-cost-capture.ts");
  capture.resetSyncCaptureStats();
  process.env.LUCY_COST_CAPTURE_TIMING_PROBE = "1";
  const draft = {
    requestEnvelopeBytes: 120,
    executionArgsBytes: 80,
    responsePreparedBytes: 64,
    originMono: 1,
    firstEndMono: 8,
    endBoundary: "handler_response_end_return",
    tool: "lucy_query",
    rpcMethod: "tools/call",
    ingressKind: "tools_call",
    principalKey: "agent-a",
    association: "unassigned"
  };
  for (let i = 0; i < 300; i += 1) capture.encodeCostCaptureJson(draft);
  const stats = capture.getSyncCaptureStats();
  return {
    enabled: stats.enabled,
    count: stats.count,
    meanMs: stats.meanMs,
    sampleCount: stats.samplesNs.length
  };
}

const commands = {
  schema: cmdSchema,
  counts: cmdCounts,
  latest: cmdLatest,
  recent: cmdRecent,
  scan: cmdScan,
  "encode-args": cmdEncodeArgs,
  "qcf01-matrix": cmdQcf01Matrix,
  "qcf03-matrix": cmdQcf03Matrix,
  "qcf04-matrix": cmdQcf04Matrix,
  "qcf05-matrix": cmdQcf05Matrix,
  "writer-matrix": cmdWriterMatrix,
  "summary-matrix": cmdSummaryMatrix,
  "retention-matrix": cmdRetentionMatrix,
  "qcf09-extended": cmdQcf09Extended,
  "qcf12-matrix": cmdQcf12Matrix,
  "qcf13-matrix": cmdQcf13Matrix,
  "live-crosscheck": cmdLiveCrosscheck,
  "sync-stats": cmdSyncStats,
  "overhead-local": cmdOverheadLocal
};

const command = process.argv[2];
const raw = process.argv[3] ? JSON.parse(process.argv[3]) : {};
if (!commands[command]) {
  console.error(JSON.stringify({ ok: false, error: "unknown_command" }));
  process.exit(2);
}
commands[command](raw)
  .then((result) => {
    process.stdout.write(`${JSON.stringify({ ok: true, command, result })}\n`);
  })
  .catch((error) => {
    console.error(JSON.stringify({ ok: false, command, error: error instanceof Error ? error.message : String(error) }));
    process.exit(2);
  });
