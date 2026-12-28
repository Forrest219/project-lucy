// IQC-10: the alias and demo-mysql point at the same isolated orders data.
// Only the second name matches the probe rule. Expected classes are fixed
// before dispatch. No tool arguments, messages or credentials go to evidence.
import { randomUUID } from "node:crypto";
import { IqcMcpClient, dockerInspect, sqliteQuery } from "./iqc-driver-lib.mjs";

export function checkAccessOrder(order, facts) {
  let current = "interactive";
  return order.length > 0 && facts.length === order.length && order.every((expected, index) => {
    if (expected === "probe") current = "probe";
    const row = facts[index];
    return row.ok && row.linked && row.callClass === expected && row.base === "interactive"
      && row.current === current && row.marked;
  });
}

export async function runAccessSequences(ctx) {
  const target = dockerInspect(ctx.lucyContainer);
  const project = target.Config.Labels["com.docker.compose.project"];
  if (!/^lucy-(trace-|iqc-)/.test(project) || project !== ctx.manifest.environment.projectName
    || !target.NetworkSettings.Ports["7879/tcp"]?.some(p =>
      p.HostIp === "127.0.0.1" && ctx.mcpUrl === "http://127.0.0.1:" + p.HostPort + "/mcp")) {
    throw new Error("iqc_isolated_target_required");
  }
  const sql = (text, args = []) => sqliteQuery(ctx.lucyContainer, "audit", text, args);
  const records = [];
  const add = (name, ok, observed) => records.push({ name, ok: Boolean(ok), observed });
  const next = () => "iqc-seq-" + randomUUID();
  const callRows = id => sql(`SELECT a.outcome,a.eval_mark,a.call_access_class,a.lucy_turn_id,
    t.inquiry_base_access_class AS base,t.inquiry_access_class AS current
    FROM access_log a LEFT JOIN conversation_turns t ON t.turn_id=a.lucy_turn_id WHERE a.request_id=?`, [id]);
  async function open(label) {
    const id = next();
    const client = new IqcMcpClient({ mcpUrl: ctx.mcpUrl, token: ctx.tokens[label].token, label: id });
    const init = await client.init();
    if (init.status !== 200 || !init.json?.result || !client.transportSessionId) throw new Error("iqc_session_missing");
    return { client, handshake: callRows(id + "-init") };
  }
  async function query(client, connectionId, turn) {
    const id = next();
    const args = { connectionId, measures: ["superstore_orders.total_sales"],
      dimensions: [{ field: "superstore_orders.order_year" }], limit: 5 };
    if (!turn) args.question = id;
    const r = await client.call("lucy_query", args, { id, headers: turn ? { "x-lucy-turn-id": turn } : {} });
    const rows = callRows(id);
    const row = rows[0];
    return {
      ok: rows.length === 1 && r.status === 200 && !r.payload.isError && Array.isArray(r.payload.parsed?.rows) && row.outcome === "ok",
      rejected: rows.length === 1 && r.payload.isError && row.outcome === "denied",
      linked: turn ? row?.lucy_turn_id === turn : !!row?.lucy_turn_id,
      marked: row?.eval_mark === 1, callClass: row?.call_access_class, base: row?.base, current: row?.current
    };
  }
  for (const order of [["interactive","probe"], ["probe","interactive"]]) {
    const { client } = await open("ID-P");
    const id = next();
    const begin = await client.call("lucy_begin_question", { intentSummary: id, question: id }, { id });
    const turn = begin.payload.parsed?.correlationKey;
    const rows = callRows(id);
    const facts = [];
    const started = !!turn && begin.payload.parsed?.ok === true && rows.length === 1
      && rows[0].lucy_turn_id === turn && rows[0].call_access_class === "interactive"
      && rows[0].base === "interactive" && rows[0].current === "interactive";
    if (started) {
      for (const cls of order) facts.push(await query(client, cls === "probe" ? "demo-mysql" : "iqc-orders", turn));
    }
    add("begin_" + order.join("_"), started && checkAccessOrder(order, facts), { started, facts });
  }
  const { client, handshake } = await open("ID-P");
  const after = await query(client, "demo-mysql");
  add("handshake_then_probe", handshake.length === 1 && handshake[0].call_access_class === "interactive"
    && !handshake[0].lucy_turn_id && checkAccessOrder(["probe"], [after]), { handshakeClass: handshake[0]?.call_access_class, after });
  const denied = await query((await open("ID-B")).client, "demo-mysql");
  add("denied_call", denied.rejected && !denied.marked && denied.callClass === "interactive"
    && (!denied.linked || (denied.base === "interactive" && denied.current === "interactive")), denied);

  // A request rejected before JSON parsing has no RPC ID. Bound the read by
  // the prior high-water mark and require exactly one matching direct write.
  const floor = sql("SELECT max(id) AS id FROM access_log")[0].id;
  const early = await client.post({ jsonrpc:"2.0", method:"ping", id:next(), params:{ pad:"x".repeat(1048577) } });
  const earlyRows = sql(`SELECT call_access_class AS cls, lucy_turn_id IS NULL AS unlinked, direct_write
    FROM access_log WHERE id>? AND error_detail='request_body_too_large'`, [floor]);
  add("request_buffer_limit", early.status === 413 && earlyRows.length === 1 && earlyRows[0].cls === "interactive"
    && earlyRows[0].unlinked === 1 && earlyRows[0].direct_write === 1, { status: early.status, rows: earlyRows });
  const control = await query(client, "iqc-orders");
  add("legal_query_after_rejection", checkAccessOrder(["interactive"], [control]), control);
  return records;
}

// Engineering replay only. These observations come from separate restarts,
// so they cannot promote the strict runner's single-run verdict.
export function checkIdentityChange(flip) {
  const matches = (row, cls) => row?.call === cls && row.base === cls && row.current === cls;
  return flip?.originalRestored === true && matches(flip.before, "integration")
    && matches(flip.after, "interactive") && flip.previous?.length === 1
    && matches(flip.previous[0], "integration") && matches(flip.restored, "integration");
}

export function checkResponseBuffer({ before, capped, restored }) {
  return [before, capped, restored].every((batch, index) => {
    if (!Array.isArray(batch) || batch.length !== 4) return false;
    return ["ID-I", "ID-P"].every(label => [1000, 5].every(limit => {
      const item = batch.find(i => i.label === label && i.limit === limit);
      if (item?.http !== 200 || item.row?.length !== 1) return false;
      const row = item.row[0];
      const cls = label === "ID-P" ? "probe" : "interactive";
      const limited = index === 1 && limit === 1000;
      return row.cls === cls && row.base === "interactive" && row.current === cls
        && row.marked === Number(label === "ID-P")
        && item.isError === limited && item.oversize === limited
        && (limited ? row.limited === 1 && row.outcome === "error" && item.count == null
          : row.outcome === "ok" && item.count === limit && !row.limited);
    }));
  });
}
