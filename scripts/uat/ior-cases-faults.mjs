/**
 * REQ-0219 IOR-06（入口类别 X）／IOR-07（Wf 写入故障与对账）／IOR-08（交付终态矩阵）。
 * 期望由客户端清单 M、故障点注入清单与账本事实（security.sqlite 只读）独立得出，不读 Lucy 对账 API。
 */
import { crossHour, retentionWindow } from "./ior-ingress-windows.mjs";
import { isEarlyFailure, probeAdmissionDisconnect, probeFlushDisconnect } from "./ior-admission-disconnect.mjs";
import http from "node:http";
import { spawnSync } from "node:child_process";
import {
  adminFetch, blocked, fail, blockedCase, caseResult, cond, deriveDelivery, info, killAuthorization, ledgerTerminal, pass, readLedgerReceived,
  readOperationFacts, reconcileIndependent, safeJson, sameSet, sleep, sqliteRows, waitReady
} from "./ior-lib.mjs";

const sh = (cmd) => spawnSync("sh", ["-c", cmd], { encoding: "utf8", timeout: 120_000 });

/** [fromMs, toMs] 内本客户端（actor 已知时按 actor 过滤）的账本入口。 */
function opsIn(ctx, fromMs, toMs) {
  const rows = readLedgerReceived(ctx.cfg.container, fromMs - 100, toMs + 300);
  return ctx.actor ? rows.filter((r) => r.actor === ctx.actor) : rows;
}

async function settleProjection(ctx, ops, timeoutMs = 25_000) {
  const deadline = Date.now() + timeoutMs;
  let facts;
  while (Date.now() < deadline) {
    facts = readOperationFacts(ctx.cfg.container, ops);
    if (ops.every((op) => (facts.access[op] ?? []).length > 0)) return facts;
    await sleep(500);
  }
  return facts ?? readOperationFacts(ctx.cfg.container, ops);
}

function rawGet(url, headers, { holdMs, abort = false }) {
  return new Promise((resolve) => {
    const frames = [];
    const u = new URL(url);
    const t0 = Date.now();
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method: "GET", headers }, (res) => {
      res.setEncoding("utf8");
      let buf = "";
      res.on("data", (d) => { buf += d; const parts = buf.split(/\n\n/); buf = parts.pop() ?? ""; frames.push(...parts.filter(Boolean)); });
      res.on("error", () => {});
      setTimeout(() => { req.destroy(); resolve({ status: res.statusCode, frames, openedMs: t0, closedMs: Date.now() }); }, holdMs);
    });
    req.on("error", () => resolve({ status: 0, frames, openedMs: t0, closedMs: Date.now() }));
    req.end();
    void abort;
  });
}

/** 请求体读到一半断开（Content-Length 声明 5000，只写 120 字节）。 */
function rawTruncatedPost(mcpUrl, token, sessionId) {
  return new Promise((resolve) => {
    const u = new URL(mcpUrl);
    const t0 = Date.now();
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname, method: "POST", headers: { "content-type": "application/json", "content-length": "5000", authorization: `Bearer ${token}`, accept: "application/json, text/event-stream", ...(sessionId ? { "mcp-session-id": sessionId } : {}) } }, () => {});
    req.on("error", () => {});
    req.write(`{"jsonrpc":"2.0","id":"x","method":"tools/call","params":{"name":"lucy_catalog","arguments":{"pad":"${"a".repeat(60)}`);
    setTimeout(() => { req.destroy(); resolve({ openedMs: t0, closedMs: Date.now() }); }, 300);
  });
}

// ── IOR-06 ───────────────────────────────────────────────────────────────────

export async function ior06(ctx) {
  const { cfg } = ctx;
  const client = ctx.client("p6");
  const tInit0 = Date.now();
  if ((await client.init()).status !== 200) return blockedCase("IOR-06", "mcp_initialize_failed");
  const tInit1 = Date.now();
  await sleep(500);
  const steps = [];
  const checks = [];
  const T0 = tInit0 - 100;
  // 窗口只覆盖本步的发送期（动作返回即截止）；步间 700 ms 间隔保证相邻步的 [t0-100, t1+300] 不重叠，
  // 否则下一步的账本入口会被算进上一步（曾导致每步 ops:2 的假失败）。
  const run = async (category, expectedKind, action, settleLedger = false) => {
    const t0 = Date.now();
    const meta = await action();
    // 读体中断等由关闭回调补写入口的步骤：客户端在 destroy 时即返回，服务端感知关闭后才落盘。
    // 先等入口出现再截止窗口，否则该入口会落到窗口外，同时触发 ledger_ingress_missing 与"幻影入口"。
    if (settleLedger) {
      const deadline = Date.now() + 5000;
      while (opsIn(ctx, t0, Date.now()).length === 0 && Date.now() < deadline) await sleep(100);
    }
    const t1 = Date.now();
    await sleep(700);
    steps.push({ category, expectedKind, t0, t1, meta });
  };
  await run("tools_call", "tools_call", () => client.call("lucy_catalog", {}, { id: ctx.rid("p6-call") }));
  const actorProbe = readLedgerReceived(cfg.container, steps[0].t0 - 100, steps[0].t1 + 300);
  ctx.actor = actorProbe.length === 1 ? actorProbe[0].actor : ctx.actor;
  await run("protocol", "protocol", () => client.rpc("tools/list", {}, { id: ctx.rid("p6-proto") }));
  await run("notification", "notification", () => client.post({ jsonrpc: "2.0", method: "notifications/initialized" }, { kind: "notification", rpcId: null }));
  const sseHold = Number(cfg.env.IOR_SSE_HOLD_MS || 6000);
  let sse = null;
  await run("sse_stream", "stream", async () => {
    const entry = ctx.m.open("sse_get", null);
    sse = await rawGet(cfg.mcp, { accept: "text/event-stream", authorization: `Bearer ${cfg.token}`, ...(client.sessionId ? { "mcp-session-id": client.sessionId } : {}) }, { holdMs: sseHold });
    ctx.m.close(entry, { status: sse.status, gotResponse: sse.status === 200, frames: sse.frames.length });
    return sse;
  });
  await run("batch_envelope_rejected", "admission_reject", () => client.post([{ jsonrpc: "2.0", id: ctx.rid("p6-b1"), method: "tools/list" }, { jsonrpc: "2.0", id: ctx.rid("p6-b2"), method: "tools/list" }], { kind: "batch", rpcId: null }));
  await run("body_parse_failure", "admission_reject", () => client.post(null, { kind: "bad_json", rpcId: null, rawBody: "{not-json" }));
  await run("body_read_interrupted", "admission_reject", async () => {
    const entry = ctx.m.open("body_interrupted", null);
    const r = await rawTruncatedPost(cfg.mcp, cfg.token, client.sessionId);
    ctx.m.close(entry, { gotResponse: false });
    return r;
  }, true);
  await run("client_disconnect_before_response", "tools_call", async () => {
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 8);
    return client.call("lucy_query", { connectionId: cfg.connectionId, measures: [`${cfg.ordersSource}.order_count`], dimensions: [{ field: `${cfg.ordersSource}.region` }] }, { id: ctx.rid("p6-abort"), signal: ac.signal });
  }, true);
  // 8 ms 定时断开可能落在准入之前或之后（B4 已证不能按延时判定阶段）；Spec D1 只要求行带操作 ID，
  // 入口类别取请求自身类别（POST＝tools_call）或 admission_reject 均可，与下方账本准入失败步骤同一口径。
  steps.at(-1).acceptKinds = ["tools_call", "admission_reject"];
  const hookBuf = cfg.env.IOR_F_BUFFER_OVERFLOW;
  if (hookBuf) {
    const spec = safeJson(hookBuf);
    await run("buffer_overflow", "tools_call", () => client.call(spec.tool, spec.arguments, { id: ctx.rid("p6-buf") }));
  } else checks.push(blocked("buffer_overflow", "fixture_X_buffer_overflow_unconfigured", { hint: "IOR_F_BUFFER_OVERFLOW" }));
  if (cfg.env.IOR_X_PAUSE_UPSTREAM_CMD && cfg.env.IOR_X_RESUME_CMD) {
    await run("upstream_timeout", "tools_call", async () => {
      sh(cfg.env.IOR_X_PAUSE_UPSTREAM_CMD);
      try { return await client.call("lucy_query", { connectionId: cfg.connectionId, measures: [`${cfg.ordersSource}.order_count`] }, { id: ctx.rid("p6-timeout"), signal: AbortSignal.timeout(Number(cfg.env.IOR_X_UPSTREAM_TIMEOUT_MS || 90_000)) }); } finally { sh(cfg.env.IOR_X_RESUME_CMD); }
    }, true);
  } else checks.push(blocked("upstream_timeout", "fixture_X_upstream_pause_unconfigured", { hint: "IOR_X_PAUSE_UPSTREAM_CMD／IOR_X_RESUME_CMD／IOR_X_UPSTREAM_TIMEOUT_MS" }));
  const faults = await ctx.faults();
  if (faults.available) {
    await faults.clear();
    for (const scope of ["post", "sse"]) {
      await faults.put({ ledgerAdmitFailures: { [scope]: 1 } });
      let injected = null;
      await run(`ledger_admit_failure_${scope}`, "admission_reject", async () => {
        if (scope === "post") return client.call("lucy_catalog", {}, { id: ctx.rid("p6-admit-post") });
        const entry = ctx.m.open("sse_get", null);
        const r = await rawGet(cfg.mcp, { accept: "text/event-stream", authorization: `Bearer ${cfg.token}`, ...(client.sessionId ? { "mcp-session-id": client.sessionId } : {}) }, { holdMs: 1500 });
        ctx.m.close(entry, { status: r.status, gotResponse: r.status === 200 });
        return r;
      });
      injected = (await faults.get())?.events?.find((e) => e.kind === `ledger_admit_failure_${scope}`);
      steps.at(-1).injectedOp = injected?.operationId ?? null;
      // Spec D1 只要求行带操作 ID（直接写出观察点）；入口类别取请求自身类别（POST＝tools_call、SSE＝stream）或 admission_reject 均可
      steps.at(-1).acceptKinds = scope === "post" ? ["admission_reject", "tools_call"] : ["admission_reject", "stream"];
      await faults.clear();
    }
  } else for (const scope of ["post", "sse"]) checks.push(blocked(`ledger_admit_failure_${scope}`, faults.reason, { hint: "LUCY_AUDIT_TEST_FAULTS=1 + admin 凭据" }));
  // 映射与比对
  const allOps = [];
  for (const s of steps) { s.ops = opsIn(ctx, s.t0, s.t1); allOps.push(...s.ops.map((o) => o.operation_id)); }
  const facts = await settleProjection(ctx, allOps);
  const kinds = new Set();
  const table = [];
  for (const s of steps) {
    const ops = s.ops.map((o) => o.operation_id);
    const rows = ops.flatMap((op) => facts.access[op] ?? []);
    const one = ops.length === 1;
    checks.push(cond(`${s.category}:exactly_one_ledger_ingress`, one, ops.length === 0 ? "ledger_ingress_missing" : "ledger_ingress_duplicated", { ops: ops.length }));
    checks.push(cond(`${s.category}:exactly_one_projection_row`, one && rows.length === 1, rows.length === 0 ? "projection_row_missing" : "projection_row_duplicated", { rows: rows.length, ledgerOps: ops.length }));
    const row = rows[0];
    if (row) {
      kinds.add(row.ingress_kind);
      const allowed = s.acceptKinds ?? [s.expectedKind];
      checks.push(cond(`${s.category}:ingress_kind`, allowed.includes(row.ingress_kind), "ingress_kind_mismatch", { got: row.ingress_kind, want: allowed }));
      checks.push(cond(`${s.category}:has_operation_id`, row.operation_id === ops[0], "operation_id_not_equal_ledger_key", { row: row.operation_id, ledger: ops[0] }));
    }
    if (s.injectedOp) checks.push(cond(`${s.category}:row_keyed_by_injected_operation_id`, rows.some((r) => r.operation_id === s.injectedOp), "admit_failure_row_missing_operation_id", { injectedOp: s.injectedOp }));
    table.push([s.category, s.expectedKind, ops.length, rows.length, row?.ingress_kind ?? "—"]);
  }
  const sseStep = steps.find((s) => s.category === "sse_stream");
  const sseRows = (sseStep?.ops ?? []).flatMap((o) => facts.access[o.operation_id] ?? []);
  checks.push(cond("sse_frames_do_not_form_rows", sseRows.length <= 1, "sse_frames_became_rows", { rows: sseRows.length }));
  checks.push(sse?.frames?.length >= 3 ? pass("sse_at_least_3_frames_observed", { frames: sse.frames.length }) : blocked("sse_at_least_3_frames_observed", "fixture_X_sse_fewer_than_3_frames", { frames: sse?.frames?.length ?? 0, holdMs: sseHold }));
  checks.push(cond("kinds_distinguishable", ["tools_call", "protocol", "notification", "stream", "admission_reject"].every((k) => kinds.has(k) || steps.every((s) => s.expectedKind !== k)), "ingress_kinds_not_all_distinct", { seen: [...kinds] }));
  // 无幻影入口：全窗口内本 actor 的账本入口总数＝各步映射总数
  const T1 = Date.now() + 300;
  const windowOps = opsIn(ctx, T0, T1).map((o) => o.operation_id);
  const initOps = opsIn(ctx, tInit0, tInit1).map((o) => o.operation_id);
  const mapped = new Set([...allOps, ...initOps]);
  const phantom = windowOps.filter((op) => !mapped.has(op));
  checks.push(cond("no_unmapped_ledger_ingress_in_window", phantom.length === 0, "ledger_ingress_not_in_M", { phantom: phantom.slice(0, 10) }));
  checks.push(info("M_list", { entries: ctx.m.entries.length, sample: ctx.m.entries.slice(0, 4).map((e) => ({ kind: e.kind, status: e.status, gotResponse: e.gotResponse })) }));
  return caseResult("IOR-06", checks, { table: { head: ["类别", "期望类别", "账本入口数", "投影行数", "实际类别"], rows: table } });
}

// ── IOR-07 ───────────────────────────────────────────────────────────────────

const queryArgs = (cfg) => ({ connectionId: cfg.connectionId, measures: [`${cfg.ordersSource}.order_count`], dimensions: [{ field: `${cfg.ordersSource}.region` }] });

function independentRecon(ctx, opsList) {
  const facts = readOperationFacts(ctx.cfg.container, opsList);
  const counts = Object.fromEntries(opsList.map((op) => [op, (facts.access[op] ?? []).length]));
  const terminal = new Set(opsList.filter((op) => ledgerTerminal(facts.ledger[op])));
  const direct = new Set(opsList.filter((op) => (facts.access[op] ?? []).some((r) => Number(r.direct_write) === 1)));
  const rec = reconcileIndependent(opsList, counts, terminal);
  rec.noTerminal = rec.noTerminal.filter((op) => !direct.has(op));
  return { rec, facts };
}

const WINDOW_MS = 3_600_000;
const SETTLE_GRACE_MS = 900_000;

/**
 * 经产品对账入口（LUCY_AUDIT_TEST_FAULTS=1 的 test-faults/reconcile）算一个小时窗口，再读审计库行核对持久化。
 * settle＝true 时把结算时钟推到「窗口结束＋15 分钟」之后（只覆盖时钟，差集仍由产品读账本与两个投影得出）；
 * settle＝false 用真实时钟（未结束的窗口必为 pending）。
 */
async function reconcileWindowOf(ctx, faults, opId, { settle }) {
  const ts = readLedgerReceivedOne(ctx, opId);
  if (!ts) return { blocked: "ledger_event_not_found", detail: {} };
  const ws = Math.floor(ts / WINDOW_MS) * WINDOW_MS;
  const res = await faults.reconcile({ windowStartMs: ws, ...(settle ? { nowMs: ws + WINDOW_MS + SETTLE_GRACE_MS + 1000 } : {}) });
  if (res.unavailable) return { blocked: "reconcile_window_not_computed_by_product", detail: { windowStartMs: ws, route: res.unavailable } };
  if (!res.ok) return { blocked: "reconcile_trigger_failed", detail: { windowStartMs: ws, status: res.status, error: res.error } };
  const rows = sqliteRows(ctx.cfg.container, "audit", "SELECT state, pending_reasons, missing_keys, no_terminal_keys FROM ingress_reconcile_window WHERE window_start_ms=?", [ws]);
  return { ws, summary: res.data.summary, row: rows[0] ?? null };
}

async function windowRowCheck(ctx, faults, name, opId, expectMissing) {
  const w = await reconcileWindowOf(ctx, faults, opId, { settle: true });
  if (w.blocked) return blocked(name, w.blocked, w.detail);
  if (!w.row) return fail(name, "reconcile_window_not_persisted", { windowStartMs: w.ws, summary: w.summary?.state });
  const keys = safeJson(w.row.missing_keys) ?? [];
  return w.row.state === "settled"
    ? cond(name, expectMissing.every((k) => keys.includes(k)), "window_missing_keys_differ_from_injected", { state: w.row.state, windowKeys: keys.length, injected: expectMissing })
    : blocked(name, "reconcile_window_not_settled", { state: w.row.state, reasons: w.row.pending_reasons });
}

async function windowPendingCheck(ctx, faults, name, opId, reason) {
  const w = await reconcileWindowOf(ctx, faults, opId, { settle: false });
  if (w.blocked) return blocked(name, w.blocked, w.detail);
  const reasons = w.summary?.pendingReasons ?? [];
  return cond(name, w.summary?.state === "pending" && reasons.includes(reason), "window_not_pending_with_expected_reason", { state: w.summary?.state, reasons });
}

function readLedgerReceivedOne(ctx, op) {
  return sqliteRows(ctx.cfg.container, "security", "SELECT created_at FROM security_events WHERE operation_id=? AND phase='received'", [op])[0]?.created_at ?? null;
}

/** A：手动补记注入键 → 再对账：这些键移出漏记并计入「仅补元数据」。 */
async function backfillCheck(ctx, faults, injected) {
  const name = "A_manual_backfill_counts_metadata_only";
  const done = await faults.backfill({ operationIds: injected });
  if (done.unavailable) return blocked(name, "manual_backfill_trigger_absent", { route: done.unavailable });
  const items = done.data?.items ?? [];
  if (!done.ok || items.length !== injected.length || items.some((i) => !i.inserted)) return fail(name, "backfill_not_inserted_for_all_injected", { status: done.status, items });
  const w = await reconcileWindowOf(ctx, faults, injected[0], { settle: true });
  if (w.blocked) return blocked(name, w.blocked, w.detail);
  const missingNow = safeJson(w.row?.missing_keys) ?? [];
  return cond(name, injected.every((k) => !missingNow.includes(k)) && Number(w.summary?.metadataOnlyCount) >= injected.length,
    "backfilled_keys_not_counted_metadata_only", { metadataOnlyCount: w.summary?.metadataOnlyCount, stillMissing: injected.filter((k) => missingNow.includes(k)) });
}

/** D：窗口结算后，终态缺失键计入「缺终态」，交付终态 unknown（no_terminal）。 */
async function settledNoTerminalCheck(ctx, faults, dOp) {
  const name = "D_delivery_unknown_no_terminal_after_settle";
  const w = await reconcileWindowOf(ctx, faults, dOp, { settle: true });
  if (w.blocked) return blocked(name, w.blocked, w.detail);
  const noTerminal = safeJson(w.row?.no_terminal_keys) ?? [];
  const facts = readOperationFacts(ctx.cfg.container, [dOp]);
  const derived = deriveDelivery({ ledgerEvents: facts.ledger[dOp], sop: facts.sop[dOp], accessRows: facts.access[dOp], sopCursor: facts.cursor, windowSettled: w.row?.state === "settled" });
  return cond(name, w.row?.state === "settled" && noTerminal.includes(dOp) && derived.state === "unknown" && derived.reason === "no_terminal",
    "no_terminal_not_counted_or_not_unknown", { state: w.row?.state, inNoTerminalKeys: noTerminal.includes(dOp), derived });
}

/** G：准入拒绝键补记后，交付终态为 unknown（no_terminal），不还原为 admission_direct_write。 */
async function backfilledDeliveryCheck(ctx, faults, gOp) {
  const name = "G_after_backfill_delivery_unknown_no_terminal";
  const done = await faults.backfill({ operationIds: [gOp] });
  if (done.unavailable) return blocked(name, "manual_backfill_trigger_absent", { route: done.unavailable });
  if (!done.ok || !(done.data?.items ?? []).every((i) => i.inserted)) return fail(name, "backfill_not_inserted", { status: done.status, items: done.data?.items });
  const w = await reconcileWindowOf(ctx, faults, gOp, { settle: true });
  if (w.blocked) return blocked(name, w.blocked, w.detail);
  const facts = readOperationFacts(ctx.cfg.container, [gOp]);
  const derived = deriveDelivery({ ledgerEvents: facts.ledger[gOp], sop: facts.sop[gOp], accessRows: facts.access[gOp], sopCursor: facts.cursor, windowSettled: w.row?.state === "settled" });
  return cond(name, derived.state === "unknown" && derived.reason === "no_terminal", "backfilled_delivery_not_unknown_no_terminal", { derived, windowState: w.row?.state });
}

export async function ior07(ctx) {
  const { cfg } = ctx;
  const faults = await ctx.faults();
  if (!faults.available) return blockedCase("IOR-07", faults.reason, { hint: "容器 LUCY_AUDIT_TEST_FAULTS=1；LUCY_ADMIN_ID／LUCY_ADMIN_PASSWORD" });
  const checks = [];
  const client = ctx.client("p7");
  if ((await client.init()).status !== 200) return blockedCase("IOR-07", "mcp_initialize_failed");
  await faults.resetHealth();
  try {
    // A：投影写入失败 N 次
    const N = 3;
    const t0 = Date.now();
    await faults.put({ projectionWriteFailures: N });
    const calls = [];
    for (let i = 0; i < N + 3; i += 1) calls.push(await client.call("lucy_query", queryArgs(cfg), { id: ctx.rid(`p7-a${i}`) }));
    const state = await faults.get();
    await faults.clear();
    const injected = (state?.events ?? []).filter((e) => e.kind === "projection_write_failure").map((e) => e.operationId).filter(Boolean);
    checks.push(cond("A_all_queries_succeeded", calls.every((c) => c.status === 200 && !c.payload.isError), "query_failed_during_injection", { failed: calls.filter((c) => c.payload.isError).length }));
    checks.push(cond("A_budget_normal", calls.every((c) => !c.payload.text.includes("question_budget_exhausted")), "budget_exhausted_by_injection", {}));
    checks.push(cond("A_injected_count_equals_N", injected.length === N, "injected_count_wrong", { injected: injected.length, N }));
    await sleep(3000);
    const status = await adminFetch(cfg.webui, faults.cookie, "/api/admin/audit/status");
    const rf = status.json?.writeHealth?.recentFailures;
    checks.push(cond("A_current_health_shows_N_in_15min", rf?.byKind?.projection === N && rf?.windowMs === 900_000, "write_health_not_N", { recentFailures: rf }));
    const opsA = opsIn(ctx, t0, Date.now()).map((o) => o.operation_id).filter((op) => (readOperationFacts(cfg.container, [op]).ledger[op] ?? []).length > 0);
    const { rec } = independentRecon(ctx, opsA);
    checks.push(cond("A_missing_keys_equal_injected_list", sameSet(rec.missing, injected), "missing_keys_differ_from_injected", { missing: rec.missing, injected }));
    checks.push(injected[0] ? await windowRowCheck(ctx, faults, "A_product_window_missing_keys", injected[0], injected) : blocked("A_product_window_missing_keys", "no_injected_key", {}));
    checks.push(injected[0] ? await backfillCheck(ctx, faults, injected) : blocked("A_manual_backfill_counts_metadata_only", "no_injected_key", {}));
    // B：暂停投影调度
    await faults.put({ pauseProjectionScheduler: true });
    const bCall = await client.call("lucy_query", queryArgs(cfg), { id: ctx.rid("p7-b") });
    await sleep(3500);
    const bOp = opsIn(ctx, Date.now() - 6000, Date.now()).map((o) => o.operation_id).at(-1);
    const bf = bOp ? readOperationFacts(cfg.container, [bOp]) : null;
    const bDerived = bf ? deriveDelivery({ ledgerEvents: bf.ledger[bOp], sop: bf.sop[bOp], accessRows: bf.access[bOp], sopCursor: bf.cursor }) : null;
    checks.push(cond("B_paused_cursor_lags_and_delivery_pending", bCall.status === 200 && bDerived?.state === "pending" && bDerived?.reason === "cursor_lag", "cursor_not_lagging_while_paused", { derived: bDerived, cursor: bf?.cursor, lastSeq: bf?.lastSeq }));
    checks.push(bOp ? await windowPendingCheck(ctx, faults, "B_window_pending_cursor_lag", bOp, "cursor_lag") : blocked("B_window_pending_cursor_lag", "no_op", {}));
    await faults.clear();
    let caughtUp = false;
    for (let i = 0; i < 40 && bOp; i += 1) { const f = readOperationFacts(cfg.container, [bOp]); if (f.cursor >= f.lastSeq && (f.access[bOp] ?? []).length) { caughtUp = true; break; } await sleep(500); }
    checks.push(cond("B_resume_catches_up", caughtUp, "projection_did_not_catch_up_after_resume", {}));
    // D：终态写入失败
    await faults.put({ terminalWriteFailures: 1 });
    const dCall = await client.call("lucy_query", queryArgs(cfg), { id: ctx.rid("p7-d") });
    const dEv = (await faults.get())?.events?.find((e) => e.kind === "terminal_write_failure");
    await faults.clear();
    await sleep(2500);
    const dOp = dEv?.operationId;
    const { rec: dRec, facts: dFacts } = dOp ? independentRecon(ctx, [dOp]) : { rec: null, facts: null };
    checks.push(cond("D_injected_no_terminal_key_detected", Boolean(dOp) && dRec?.noTerminal.includes(dOp), "no_terminal_key_not_detected", { dOp, noTerminal: dRec?.noTerminal }));
    // 终态写入故障点在响应交给传输层之后才触发（response-commit.terminal）：客户端照常收到完整响应、连接正常关闭，只是账本没有终态事件。
    checks.push(cond("D_connection_closed_after_complete_exchange", dCall.status !== 0 && !dCall.error, "connection_not_closed_cleanly", { status: dCall.status }));
    checks.push(info("D_client_received_response", { gotResponse: dCall.entry.gotResponse, status: dCall.status, note: "终态缺失与客户端是否收到响应无关；客户端清单与交付终态分列" }));
    const dDerived = dOp ? deriveDelivery({ ledgerEvents: dFacts.ledger[dOp], sop: dFacts.sop[dOp], accessRows: dFacts.access[dOp], sopCursor: dFacts.cursor, windowSettled: false }) : null;
    checks.push(dOp ? await settledNoTerminalCheck(ctx, faults, dOp) : blocked("D_delivery_unknown_no_terminal_after_settle", "no_injected_key", { derivedNow: dDerived }));
    // G：准入拒绝的投影写入失败
    await faults.put({ projectionWriteFailures: 1 });
    const gStart = Date.now();
    await client.post([{ jsonrpc: "2.0", id: "g1", method: "tools/list" }], { kind: "batch", rpcId: null });
    const gEv = (await faults.get())?.events?.find((e) => e.kind === "projection_write_failure");
    await faults.clear();
    await sleep(2500);
    const gOp = gEv?.operationId ?? opsIn(ctx, gStart, Date.now()).at(-1)?.operation_id;
    const { rec: gRec } = gOp ? independentRecon(ctx, [gOp]) : { rec: null };
    checks.push(cond("G_admission_reject_both_missing_and_no_terminal", Boolean(gOp) && gRec.missing.includes(gOp) && gRec.noTerminal.includes(gOp), "admission_reject_not_in_both_gaps", { gOp, rec: gRec }));
    checks.push(gOp ? await backfilledDeliveryCheck(ctx, faults, gOp) : blocked("G_after_backfill_delivery_unknown_no_terminal", "no_injected_key", {}));
    // C：杀进程停点
    const kill = killAuthorization(cfg);
    if (!kill.ok) checks.push(blocked("C_kill_at_handoff_stop_point", kill.reason, { hint: kill.hint }));
    else {
      await faults.put({ stopAt: ["response_handed_to_transport_before_projection"], stopAction: "exit" });
      const kClient = ctx.client("p7-kill");
      await kClient.init();
      const k0 = Date.now();
      await kClient.call("lucy_query", queryArgs(cfg), { id: ctx.rid("p7-kill") });
      const ready = await waitReady(cfg.webui, cfg.container);
      checks.push(cond("C_service_ready_after_restart", ready, "service_not_ready_after_kill", {}));
      const kOps = opsIn(ctx, k0, Date.now()).map((o) => o.operation_id);
      const { rec: kRec } = independentRecon(ctx, kOps);
      checks.push(cond("C_killed_key_detected_as_missing", kRec.missing.length >= 1, "killed_key_not_missing", { missing: kRec.missing }));
      ctx.faultsHandle = null;
    }
    const active = await ctx.faults(true);
    if (active.available) {
      checks.push(await crossHour(ctx, active));
      checks.push(await retentionWindow(ctx, active));
    } else {
      checks.push(blocked("E_sse_spans_two_windows_pending_in_flight", active.reason, {}));
      checks.push(blocked("F_backfilled_inquiry_not_counted_missing", active.reason, {}));
    }
  } finally {
    try { const f = await ctx.faults(true); if (f.available) await f.clear(); } catch { /* 容器可能仍在重启 */ }
  }
  return caseResult("IOR-07", checks);
}

// ── IOR-08 ───────────────────────────────────────────────────────────────────

/** Spec §2.3：投影明细的实际原因码（response-commit.ts）。 */
const BEFORE_SEND_REASONS = new Set(["client_closed", "client_closed_before_send"]);
const MID_SEND_REASON = "client_closed_before_finish";

async function oneOp(ctx, fn) {
  const t0 = Date.now();
  const out = await fn();
  await sleep(2500);
  const ops = opsIn(ctx, t0, Date.now()).map((o) => o.operation_id);
  const op = ops.at(-1);
  const facts = op ? readOperationFacts(ctx.cfg.container, [op]) : null;
  const derived = facts ? deriveDelivery({ ledgerEvents: facts.ledger[op], sop: facts.sop[op], accessRows: facts.access[op], sopCursor: facts.cursor }) : null;
  return { out, op, ops, facts, derived, ledgerTerm: facts ? ledgerTerminal(facts.ledger[op]) : null };
}

function rawLargeGet(ctx, client, bodyObj, destroyAfterFirstChunk) {
  return new Promise((resolve) => {
    const u = new URL(ctx.cfg.mcp);
    const body = JSON.stringify(bodyObj);
    let total = 0;
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname, method: "POST", headers: { "content-type": "application/json", accept: "application/json", authorization: `Bearer ${ctx.cfg.token}`, "mcp-session-id": client.sessionId, "content-length": Buffer.byteLength(body) } }, (res) => {
      res.on("data", (d) => { total += d.length; if (destroyAfterFirstChunk) { req.destroy(); resolve({ total, destroyed: true }); } });
      res.on("end", () => resolve({ total, destroyed: false }));
      res.on("error", () => resolve({ total, destroyed: true }));
    });
    req.on("error", () => resolve({ total, destroyed: true }));
    req.end(body);
  });
}

export async function ior08(ctx) {
  const { cfg } = ctx;
  const client = ctx.client("p8");
  if ((await client.init()).status !== 200) return blockedCase("IOR-08", "mcp_initialize_failed");
  await sleep(400);
  const checks = [];
  const table = [];
  const add = (label, derived, mEntry, extra = {}) => table.push([label, derived ? `${derived.state}${derived.reason ? `(${derived.reason})` : ""}` : "—", mEntry ? (mEntry.gotResponse ? "收到响应" : "未收到") : "—", JSON.stringify(extra).slice(0, 120)]);
  // a 正常 delivered
  const a = await oneOp(ctx, () => client.call("lucy_query", queryArgs(cfg), { id: ctx.rid("p8-a") }));
  checks.push(cond("a_normal_delivered", a.derived?.state === "delivered" && a.out.entry.gotResponse, "normal_call_not_delivered", { derived: a.derived, clientGotResponse: a.out.entry.gotResponse }));
  add("正常", a.derived, a.out.entry);
  // b 客户端在发送前断开
  const b = await oneOp(ctx, async () => {
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 6);
    return client.call("lucy_query", queryArgs(cfg), { id: ctx.rid("p8-b"), signal: ac.signal });
  });
  // Spec §2.3：原因取投影明细的实际码。响应尚未写出时客户端关闭＝`client_closed`（提交门 onClose，响应未 ended）；
  // 已准备完成、写出前发现连接已关＝`client_closed_before_send`。两者都是「发送前断开」，且都不是 `client_closed_before_finish`。
  checks.push(cond("b_client_closed_before_send_failed", b.derived?.state === "failed" && BEFORE_SEND_REASONS.has(b.derived.reason ?? ""), "before_send_reason_wrong", { derived: b.derived, ledger: b.ledgerTerm, allowed: [...BEFORE_SEND_REASONS] }));
  add("发送前断开", b.derived, b.out.entry);
  // b2 写完成即断连：以传输层写完成（而非延时）固定在入口持久化之后、准入之前断开，响应不得到达客户端。
  // B4 的 6 ms 定时曾落到准入之后并留下两条无 request_admitted 的漏行，故不以延时判定断连阶段。
  for (const partial of [false, true]) {
    const flush = await probeFlushDisconnect(ctx, client, partial);
    const derived = flush.projection ? { state: flush.projection, reason: flush.reason } : null;
    checks.push(cond(partial ? "b2_partial_body_flush_disconnect_early_failed" : "b2_flush_disconnect_early_failed",
      flush.flushed === true && flush.responded === false && isEarlyFailure(flush), "flush_disconnect_not_early_failure", flush));
    add(partial ? "写完成即断连（缺 1 字节）" : "写完成即断连", derived, { gotResponse: flush.responded }, { phases: flush.phases, access: flush.access });
  }
  // b3 对照：观察到 request_admitted 之后再断开，须与早断连区分，并按请求 ID 匹配到唯一访问记录。
  const admitted = await probeAdmissionDisconnect(ctx, client, "admitted");
  checks.push(cond("b3_admitted_disconnect_control", admitted.matchedAdmission && admitted.matchedRequest && admitted.access === 1
    && admitted.terminal === "response_failed" && admitted.projection === "failed" && admitted.ingressKind === "tools_call",
    "admitted_disconnect_control_mismatch", admitted));
  add("准入后断连（对照）", admitted.projection ? { state: admitted.projection, reason: admitted.reason } : null, { gotResponse: admitted.received }, { phases: admitted.phases, access: admitted.access });
  // c 客户端在发送中断开：先试自然路径（响应 ≥ 64 KiB，首块后客户端销毁连接）。
  // 响应须小于隔离栈上游缓冲上限（1 MiB）；1000 行×4 维≈116 KB。
  const faults = await ctx.faults();
  const bigArgs = { connectionId: cfg.connectionId, measures: [`${cfg.ordersSource}.order_count`], dimensions: ["order_id", "customer_name", "product_name", "city"].map((f) => ({ field: `${cfg.ordersSource}.${f}` })), limit: 1000 };
  const sizeProbe = await rawLargeGet(ctx, client, { jsonrpc: "2.0", id: ctx.rid("p8-c0"), method: "tools/call", params: { name: "lucy_query", arguments: bigArgs } }, false);
  const midSendOk = (d) => d?.state === "failed" && d.reason === MID_SEND_REASON;
  const cNatural = sizeProbe.total < 65_536 ? null
    : await oneOp(ctx, () => rawLargeGet(ctx, client, { jsonrpc: "2.0", id: ctx.rid("p8-c"), method: "tools/call", params: { name: "lucy_query", arguments: bigArgs } }, true));
  if (cNatural && midSendOk(cNatural.derived)) {
    checks.push(pass("c_client_closed_mid_send_failed", { via: "client_destroy_after_first_chunk", derived: cNatural.derived }));
    add("发送中断开", cNatural.derived, null);
  } else if (cNatural?.derived?.state === "failed") {
    checks.push(fail("c_client_closed_mid_send_failed", "mid_send_reason_wrong", { via: "client_destroy_after_first_chunk", derived: cNatural.derived, ledger: cNatural.ledgerTerm }));
  } else {
    // 响应被主机 TCP／Docker 端口代理缓冲整段吃下（实测 4～8 维、20～250 KB 均 `delivered`）：客户端销毁在「交给传输层」之后，
    // 不是发送中断开。改用 Wf 响应写入故障点（提交门在 watchDelivery 之后销毁连接，走同一条 close-before-finish 路径），并如实标注来源。
    checks.push(info("c_natural_mid_send_abort_not_reproducible", { bytes: sizeProbe.total, derived: cNatural?.derived ?? null, note: "自然断开被传输层缓冲吸收，未形成发送中断开" }));
    if (!faults.available) checks.push(blocked("c_client_closed_mid_send_failed", "mid_send_abort_absorbed_by_transport_and_faults_unavailable", { reason: faults.reason }));
    else {
      await faults.clear();
      await faults.put({ responseWriteFailures: 1 });
      const c = await oneOp(ctx, () => client.call("lucy_query", queryArgs(cfg), { id: ctx.rid("p8-c-fault") }));
      const ev = (await faults.get())?.events?.find((e) => e.kind === "response_write_failure");
      await faults.clear();
      checks.push(cond("c_client_closed_mid_send_failed", Boolean(ev) && midSendOk(c.derived), "mid_send_reason_wrong", { via: "fault:responseWriteFailures", injectedOp: ev?.operationId ?? null, op: c.op, derived: c.derived, ledger: c.ledgerTerm }));
      add("发送中断（写响应故障点）", c.derived, c.out.entry);
    }
  }
  // d 响应准备失败 / j 顺序钩子（需故障点）
  if (!faults.available) {
    for (const n of ["d_response_prepare_failed", "j_order_terminal_first_equals_projection_first", "g_pending_cursor_lag"]) checks.push(blocked(n, faults.reason, {}));
  } else {
    await faults.clear();
    try {
      await faults.put({ responsePrepareFailures: 1 });
      const d = await oneOp(ctx, () => client.call("lucy_query", queryArgs(cfg), { id: ctx.rid("p8-d") }));
      const ev = (await faults.get())?.events?.find((e) => e.kind === "response_prepare_failure");
      checks.push(cond("d_response_prepare_failed_with_actual_reason", Boolean(ev) && d.derived?.state === "failed" && Boolean(d.derived.reason) && !/client_closed/.test(d.derived.reason), "prepare_failure_reason_wrong", { derived: d.derived, injectedOp: ev?.operationId, op: d.op }));
      add("响应准备失败", d.derived, d.out.entry, { clientStatus: d.out.status });
      await faults.clear();
      const orders = {};
      for (const order of ["terminal_before_projection", "projection_before_terminal"]) {
        await faults.put({ order });
        orders[order] = await oneOp(ctx, () => client.call("lucy_query", queryArgs(cfg), { id: ctx.rid(`p8-j-${order}`) }));
        await faults.clear();
      }
      const [x, y] = Object.values(orders);
      checks.push(cond("j_both_write_orders_display_same", JSON.stringify(x.derived) === JSON.stringify(y.derived) && x.derived?.state === "delivered", "write_order_changes_delivery_state", { terminalFirst: x.derived, projectionFirst: y.derived }));
      add("先写终态", x.derived, x.out.entry); add("先写投影", y.derived, y.out.entry);
      await faults.put({ pauseProjectionScheduler: true });
      const g = await oneOp(ctx, () => client.call("lucy_query", queryArgs(cfg), { id: ctx.rid("p8-g") }));
      await faults.clear();
      checks.push(cond("g_pending_cursor_lag", g.derived?.state === "pending" && g.derived.reason === "cursor_lag", "pending_not_shown_while_cursor_lags", { derived: g.derived }));
      add("投影游标落后", g.derived, g.out.entry);
    } finally { await faults.clear(); }
  }
  // e SSE 中途关闭
  const sseEntry = ctx.m.open("sse_get", null);
  const e = await oneOp(ctx, async () => { const r = await rawGet(cfg.mcp, { accept: "text/event-stream", authorization: `Bearer ${cfg.token}`, "mcp-session-id": client.sessionId }, { holdMs: 1500 }); ctx.m.close(sseEntry, { status: r.status, gotResponse: r.status === 200 }); return r; });
  checks.push(cond("e_sse_closed_midway_failed", e.derived?.state === "failed" && /subscription_closed_before_finish/.test(e.derived.reason ?? ""), "sse_close_reason_wrong", { derived: e.derived, ledger: e.ledgerTerm }));
  add("SSE 中途关闭", e.derived, sseEntry);
  // h 准入拒绝
  const h = await oneOp(ctx, () => client.post([{ jsonrpc: "2.0", id: "h", method: "tools/list" }], { kind: "batch", rpcId: null }));
  checks.push(cond("h_admission_reject_unknown_direct_write", h.derived?.state === "unknown" && h.derived.reason === "admission_direct_write", "admission_reject_not_unknown_direct_write", { derived: h.derived }));
  const hRec = h.op ? independentRecon(ctx, [h.op]).rec : null;
  checks.push(cond("h_not_counted_as_no_terminal", Boolean(hRec) && !hRec.noTerminal.includes(h.op), "admission_reject_counted_as_no_terminal", { rec: hRec }));
  add("准入拒绝", h.derived, h.out.entry);
  // i legacy
  const legacy = sqliteRows(cfg.container, "audit", "SELECT request_id FROM access_log WHERE operation_id IS NULL OR operation_id='' LIMIT 1")[0];
  checks.push(legacy ? cond("i_legacy_row_unknown_legacy", deriveDelivery({ ledgerEvents: [], sop: null }).reason === "legacy", "legacy_not_unknown_legacy", { requestId: legacy.request_id }) : blocked("i_legacy_row_unknown_legacy", "no_pre_change_rows_in_audit_db", {}));
  // f 重启前响应 → interrupted；h' 重启后仍 admission_direct_write
  const kill8 = killAuthorization(cfg);
  if (!kill8.ok || !faults.available) checks.push(blocked("f_restart_before_response_interrupted", !faults.available ? faults.reason : kill8.reason, { hint: kill8.hint ?? "故障点" }));
  else {
    await faults.put({ stopAt: ["response_before_send"], stopAction: "exit" });
    const kc = ctx.client("p8-kill");
    await kc.init();
    const k0 = Date.now();
    const killCall = await kc.call("lucy_query", queryArgs(cfg), { id: ctx.rid("p8-kill") });
    const ready = await waitReady(cfg.webui, cfg.container);
    // SIGKILL 之后，interrupted 由恢复后的进程补写。就绪瞬间查一次会落空。
    let kop = null;
    let kd = null;
    const deadline = Date.now() + 12_000;
    while (Date.now() < deadline) {
      const rows = opsIn(ctx, k0, Date.now() + 5_000);
      for (const row of rows) {
        const facts = readOperationFacts(cfg.container, [row.operation_id]);
        const derived = deriveDelivery({ ledgerEvents: facts.ledger[row.operation_id], sop: facts.sop[row.operation_id], accessRows: facts.access[row.operation_id], sopCursor: facts.cursor });
        if (derived?.state === "interrupted") { kop = row.operation_id; kd = derived; }
      }
      if (kd?.state === "interrupted") break;
      await sleep(500);
    }
    checks.push(cond("f_restart_before_response_interrupted", ready && kd?.state === "interrupted", "restart_op_not_interrupted", { ready, derived: kd, op: kop, callStatus: killCall.status }));
    const h2 = h.op ? readOperationFacts(cfg.container, [h.op]) : null;
    const hd = h2 ? deriveDelivery({ ledgerEvents: h2.ledger[h.op], sop: h2.sop[h.op], accessRows: h2.access[h.op], sopCursor: h2.cursor }) : null;
    checks.push(cond("h_admission_reject_still_unknown_after_restart", hd?.state === "unknown" && hd.reason === "admission_direct_write", "admission_reject_changed_after_restart", { derived: hd }));
    add("响应前重启", kd, null);
  }
  // 非本条出口（不记 PASS、不记 BLOCKED）：Spec「闭口层级·不在本条出口」把页面／读出展示归 REQ-0220；附录 A.1 要点 1：新增列与读数
  // 当前没有读出面。存活集合只在进程内存，D5 交付终态读数的产品读出面随 REQ-0220 交付。
  // 场景 a–f／g／h／i／j 仍由账本事实独立推导并逐项判定（见上），本两项不为它们背书。
  checks.push(info("in_flight_pending_reason", { note: "存活集合只在进程内存（D4），无读出面；读出面归 REQ-0220（Spec 闭口层级·不在本条出口、附录 A.1 要点 1）。脚本无法独立观测 in_flight，故不判定", status: "NOT_ASSERTED" }));
  checks.push(info("product_delivery_readout_vs_derived", { note: "交付终态读出面归 REQ-0220；本用例按 §2.3 由账本事实独立推导并逐场景比对（a–j），不与产品读数比对", status: "NOT_ASSERTED" }));
  const received = ctx.m.entries.filter((m) => m.gotResponse).length;
  checks.push(info("M_received_vs_delivered", { mEntries: ctx.m.entries.length, clientReceivedResponses: received, note: "delivered＝交给传输层，不等于客户端确认；两清单分开列在表中" }));
  return caseResult("IOR-08", checks, { table: { head: ["场景", "独立推导交付终态", "M 接收清单", "备注"], rows: table } });
}

