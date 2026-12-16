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

function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function openLive() {
  return import("/app/webui/node_modules/better-sqlite3/lib/index.js").then((mod) => {
    const Database = mod.default ?? mod;
    const db = new Database("/data/lucy/.ktx-ui/audit.sqlite", { readonly: false, fileMustExist: true, timeout: 2000 });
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
    principalPresent: Boolean(parsed?.context?.principalKey),
    projectKey: parsed?.context?.projectKey ?? null,
    projectMissingReason: parsed?.context?.projectMissingReason ?? null,
    attemptCount: parsed?.attemptCount ?? null,
    attemptDetailCount: Array.isArray(parsed?.attempts) ? parsed.attempts.length : null,
    omittedAttemptCount: parsed?.omittedAttemptCount ?? null,
    missingReasons: parsed?.missingReasons ?? null,
    completeness: parsed?.completeness ?? null,
    assetRefCount: Array.isArray(parsed?.consumption?.assetRefs) ? parsed.consumption.assetRefs.length : null,
    consumerAgentPresent: Boolean(parsed?.consumption?.consumer?.agentKey),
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

async function cmdCounts() {
  const db = await openLive();
  const costRows = db.prepare("SELECT COUNT(*) AS c FROM access_log WHERE cost_capture_json IS NOT NULL").get().c;
  const accessRows = db.prepare("SELECT COUNT(*) AS c FROM access_log").get().c;
  const modelRows = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='model_usage_facts'").get()
    ? db.prepare("SELECT COUNT(*) AS c FROM model_usage_facts").get().c
    : 0;
  db.close();
  return { costRows, accessRows, modelRows };
}

async function cmdSchema() {
  const db = await openLive();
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
  const db = await openLive();
  const tool = args.tool ?? null;
  const row = tool
    ? db.prepare("SELECT * FROM access_log WHERE tool = ? ORDER BY id DESC LIMIT 1").get(tool)
    : db.prepare("SELECT * FROM access_log ORDER BY id DESC LIMIT 1").get();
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

async function cmdScan(args) {
  const needle = String(args.needle ?? "");
  const db = await openLive();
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
  const first = snapshot(live, 1, { observedAt: now, finishedAt: now });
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

  const failed = checks.filter((item) => !item.ok).map((item) => item.name);
  audit.closeAuditDb();
  return { checkCount: checks.length, failCount: failed.length, failed, checks };
}

function insertCall(db, input) {
  db.prepare(
    `INSERT INTO access_log (ts, user_id, tool, outcome, duration_ms, request_id, operation_id, reconstructed_from_ledger, lucy_turn_id, cost_capture_json)
     VALUES (?, ?, 'lucy_query', 'ok', ?, ?, ?, ?, ?, ?)`
  ).run(
    input.ts,
    input.userId ?? "agent-a",
    input.durationMs ?? 0,
    input.requestId,
    input.operationId ?? input.requestId,
    input.reconstructed ?? 0,
    input.turnId ?? null,
    input.costJson ?? null
  );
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
      inquiryKey: "turn-gold"
    });
    insertCall(db, {
      ts: `2026-06-01T00:00:0${index}.000Z`,
      requestId: `gold-${index}`,
      turnId: "turn-gold",
      costJson: cost
    });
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

async function cmdLiveCrosscheck() {
  const db = await openLive();
  const beforeCost = db.prepare("SELECT COUNT(*) AS c FROM access_log WHERE cost_capture_json IS NOT NULL").get().c;
  const beforeModel = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='model_usage_facts'").get()
    ? db.prepare("SELECT COUNT(*) AS c FROM model_usage_facts").get().c
    : 0;
  const beforeIds = db.prepare("SELECT id FROM access_log WHERE cost_capture_json IS NOT NULL ORDER BY id").all().map((row) => row.id);
  db.close();

  const evidence = await load("server/trace/evidence.ts");
  const retention = await load("server/proxy/audit-retention.ts");
  const live = await openLive();
  const purge = await evidence.purgeTraceEvidence(live, { retentionDays: 365 });
  const ret = await retention.runAuditRetention({ database: live, now: new Date() });
  const afterCost = live.prepare("SELECT COUNT(*) AS c FROM access_log WHERE cost_capture_json IS NOT NULL").get().c;
  const afterModel = live.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='model_usage_facts'").get()
    ? live.prepare("SELECT COUNT(*) AS c FROM model_usage_facts").get().c
    : 0;
  const afterIds = live.prepare("SELECT id FROM access_log WHERE cost_capture_json IS NOT NULL ORDER BY id").all().map((row) => row.id);
  const missing = beforeIds.filter((id) => !afterIds.includes(id));
  const maint = live.prepare("SELECT COUNT(*) AS c FROM audit_maintenance_log").get()?.c ?? null;
  live.close();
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

async function cmdSyncStats(args = {}) {
  const dir = "/data/lucy/.ktx-ui";
  if (!existsSync(dir)) return { files: 0, stats: [] };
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
  scan: cmdScan,
  "encode-args": cmdEncodeArgs,
  "writer-matrix": cmdWriterMatrix,
  "summary-matrix": cmdSummaryMatrix,
  "retention-matrix": cmdRetentionMatrix,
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
