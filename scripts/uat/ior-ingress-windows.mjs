// REQ-0219 SC-07. The app may advance settlement time, never receipt time
// or SSE lifetime. Neither the request nor the oracle supplies live IDs.
import { request } from "node:http";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { blocked, cond, fail, ledgerTerminal, readOperationFacts, sleep, sqliteRows, waitAuditRows } from "./ior-lib.mjs";

const HOUR = 3600000;
const RETENTION = 365 * 24 * HOUR;
const E = "E_sse_spans_two_windows_pending_in_flight";
const F = "F_backfilled_inquiry_not_counted_missing";

async function readWindow(ctx, faults, ws, nowMs = ws + HOUR + 901000) {
  const result = await faults.reconcile({ windowStartMs: ws, nowMs });
  if (!result.ok || !result.data?.nowMsOverridden) throw new Error("reconcile_trigger_failed");
  const summary = result.data.summary;
  const row = sqliteRows(ctx.cfg.container, "audit",
    "SELECT state,pending_reasons,oldest_live_at_ms,missing_keys,duplicate_keys,no_terminal_keys FROM ingress_reconcile_window WHERE window_start_ms=?", [ws])[0];
  if (!row || row.state !== summary.state || JSON.stringify(summary.pendingReasons) !== row.pending_reasons ||
      JSON.stringify(summary.missingKeys) !== row.missing_keys || JSON.stringify(summary.noTerminalKeys) !== row.no_terminal_keys ||
      JSON.stringify(summary.duplicateKeys) !== row.duplicate_keys ||
      (summary.oldestLiveAtMs ?? null) !== row.oldest_live_at_ms) throw new Error("reconcile_persistence_mismatch");
  return summary;
}

export function checkCrossing({ op, receivedAt, observedAt, open, before, after, terminal, reason, rows, frames }) {
  const ws = Math.floor(receivedAt / HOUR) * HOUR;
  return !!op && open === true && frames > 0 && observedAt >= ws + HOUR && observedAt < ws + 2 * HOUR &&
    before.windowStartMs === ws && before.state === "pending" && before.pendingReasons.includes("in_flight") &&
    before.oldestLiveAtMs === receivedAt && after.windowStartMs === ws && after.state === "settled" &&
    ![...after.missingKeys, ...after.duplicateKeys, ...after.noTerminalKeys].includes(op) &&
    rows === 1 && terminal === "response_failed" && reason === "subscription_closed_before_finish";
}

export async function crossHour(ctx, faults) {
  const { env, mcp, container } = ctx.cfg;
  const maxWait = Number(env.IOR_SSE_CROSS_HOUR_MS);
  const boundary = (Math.floor(Date.now() / HOUR) + 1) * HOUR;
  if (!(maxWait > 0 && maxWait <= HOUR && boundary - Date.now() <= maxWait)) {
    return blocked(E, "cross_hour_wait_not_configured", { remainingMs: boundary - Date.now() });
  }
  // Bound the actual stream to a short interval around the real hour boundary.
  await sleep(Math.max(0, boundary - Date.now() - 60000));
  const client = ctx.client("p7-e");
  if ((await client.init()).status !== 200) return blocked(E, "mcp_initialize_failed", {});
  const entry = ctx.m.open("sse_cross_hour", null);
  let req, stream, frames = 0, open = false, before, op, receivedAt, observedAt;
  try {
    stream = await new Promise((resolve, reject) => {
      req = request(mcp, { headers: client.headers({ accept: "text/event-stream" }),
        signal: AbortSignal.timeout(105000) }, resolve);
      req.on("error", reject);
      req.end();
    });
    stream.on("error", () => {});
    stream.setEncoding("utf8");
    let tail = "";
    stream.on("data", chunk => {
      const parts = (tail + chunk).split(/\r?\n\r?\n/);
      tail = parts.pop().slice(-4096);
      frames += parts.filter(Boolean).length;
    });
    op = stream.headers["x-gateway-operation-id"];
    if (stream.statusCode !== 200 || !op || !stream.headers["content-type"]?.includes("text/event-stream")) {
      return fail(E, "sse_receipt_missing", { status: stream.statusCode });
    }
    receivedAt = sqliteRows(container, "security",
      "SELECT created_at FROM security_events WHERE operation_id=? AND phase='received'", [op])[0]?.created_at;
    if (!(receivedAt >= boundary - HOUR && receivedAt < boundary)) return blocked(E, "missed_hour_boundary", {});
    await sleep(Math.max(0, boundary + 1500 - Date.now()));
    before = await readWindow(ctx, faults, boundary - HOUR);
    observedAt = Date.now();
    open = !stream.destroyed && !stream.complete && !ledgerTerminal(readOperationFacts(container, [op]).ledger[op]);
  } finally {
    req?.destroy();
    ctx.m.close(entry, { status: stream?.statusCode ?? 0, gotResponse: !!stream, frames });
  }
  let after, facts;
  for (let n = 0; n < 20; n++) {
    await sleep(500);
    facts = readOperationFacts(container, [op]);
    after = await readWindow(ctx, faults, boundary - HOUR);
    if (after.state === "settled" && facts.access[op]?.length && facts.sop[op]?.state === "failed") break;
  }
  const term = ledgerTerminal(facts.ledger[op]);
  const data = { op, receivedAt, observedAt, open, before, after, terminal: term?.phase, reason: term?.summary?.reason,
    rows: facts.access[op]?.length ?? 0, frames };
  return cond(E, checkCrossing(data) && facts.sop[op]?.detail === data.reason, "cross_hour_delivery_mismatch", data);
}

function retentionCommand(container, command, ...args) {
  const result = spawnSync(process.execPath, ["scripts/uat/ior-retention-fixture.mjs", command, "--container", container,
    "--i-know-this-writes-container", ...args], { timeout: 120000, encoding: "utf8" });
  if (result.status !== 0) throw new Error("retention_fixture_failed_" + command);
}

// The T fixture ages the inquiry and its access rows only. The immutable
// receipt stays real. Advance the existing reconciliation clock to place
// the cutoff just after those receipts, before a live control in the same hour.
export async function retentionWindow(ctx, faults) {
  const { env, container, isolatedContainer } = ctx.cfg;
  if (env.IOR_T_PURGE !== "1" || isolatedContainer !== container || !/^lucy-ior-[a-z0-9-]+-lucy-1$/.test(container)) {
    return blocked(F, "needs_T_fixture", {});
  }
  const client = ctx.client("p7-f");
  if ((await client.init()).status !== 200) return blocked(F, "mcp_initialize_failed", {});
  const id = "ior-t-" + randomUUID();
  const begin = await client.call("lucy_begin_question", { question: id, intentSummary: id }, { id });
  if (begin.status !== 200 || begin.payload.isError) return fail(F, "begin_failed", {});
  const rows = await waitAuditRows(container, [id], { columns: "operation_id,lucy_turn_id" });
  const key = rows[0]?.lucy_turn_id;
  if (rows.length !== 1 || !key || !rows[0].operation_id) return blocked(F, "inquiry_key_unavailable", {});
  const ids = sqliteRows(container, "audit",
    "SELECT operation_id FROM access_log WHERE lucy_turn_id=? OR original_turn_id=? OR effective_turn_id=?", [key,key,key]).map(x => x.operation_id);
  const facts = readOperationFacts(container, ids);
  const receipts = ids.map(op => facts.ledger[op]?.find(e => e.phase === "received")?.created_at);
  if (receipts.some(t => !Number.isFinite(t))) return blocked(F, "receipt_unavailable", {});
  const cutoff = Math.max(...receipts) + 1;
  const ws = Math.floor(cutoff / HOUR) * HOUR;
  const control = await client.rpc("ping", {}, { id: id + "-control" });
  const controls = await waitAuditRows(container, [id + "-control"], { columns: "operation_id" });
  const op = controls[0]?.operation_id;
  const controlTs = op && readOperationFacts(container, [op]).ledger[op]?.find(e => e.phase === "received")?.created_at;
  if (control.status !== 200 || controls.length !== 1 || !(controlTs >= cutoff && controlTs < ws + HOUR) ||
      receipts.some(t => t < ws)) return blocked(F, "cutoff_control_unavailable", {});
  retentionCommand(container, "t-backfill", "--inquiry", key, "--days", "366");
  const aged = sqliteRows(container, "audit", "SELECT created_at FROM conversation_turns WHERE turn_id=?", [key]);
  if (aged.length !== 1 || !(Date.parse(aged[0].created_at) < Date.now() - RETENTION)) return fail(F, "backdate_failed", {});
  retentionCommand(container, "purge", "--until-done");
  const absent = () => !sqliteRows(container, "audit", "SELECT 1 FROM conversation_turns WHERE turn_id=?", [key]).length &&
    !Object.values(readOperationFacts(container, ids).access).flat().length;
  if (!absent()) return fail(F, "inquiry_not_purged", {});
  const now = cutoff + RETENTION;
  const settled = await readWindow(ctx, faults, ws, now);
  if (settled.state !== "settled" || settled.missingKeys.length) return fail(F, "unexpected_window_gaps", { settled });
  const backfill = await faults.backfill({ windowStartMs: ws });
  const rerun = await readWindow(ctx, faults, ws, now);
  const current = readOperationFacts(container, [op]);
  return cond(F, absent() && backfill.ok && backfill.data.items.length === 0 && rerun.state === "settled" &&
    rerun.missingKeys.length === 0 && rerun.ingressCount === 1 && current.access[op]?.length === 1 &&
    ledgerTerminal(current.ledger[op])?.phase === "response_delivered", "expired_key_reappeared",
    { ids, cutoff, controlTs, control: op, settled, rerun, inserted: backfill.data?.items?.length });
}
