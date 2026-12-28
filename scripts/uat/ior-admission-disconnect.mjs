// IOR-08b diagnostic. Keep the early-disconnect sample separate from the
// post-admission sample. Never attribute a neighboring operation by proximity.
import { randomUUID } from "node:crypto";
import { readOperationFacts, sqliteRows, sleep, ledgerTerminal } from "./ior-lib.mjs";

export async function probeAdmissionDisconnect(ctx, client, trigger) {
  if (trigger !== 6 && trigger !== "admitted") throw new Error("invalid_disconnect_trigger");
  const { container, connectionId, ordersSource } = ctx.cfg;
  const id = "ior-close-" + randomUUID();
  const seq = () => sqliteRows(container, "security", "SELECT COALESCE(MAX(seq),0) AS n FROM security_events")[0].n;
  const floor = seq();
  const ac = new AbortController();
  const start = performance.now();
  const call = client.call("lucy_query", {
    connectionId, measures: [ordersSource + ".order_count"], dimensions: [{ field: ordersSource + ".region" }]
  }, { id, signal: ac.signal });
  let admitted;
  try {
    if (trigger === 6) await sleep(6);
    else {
      do {
        await sleep(15);
        const rows = sqliteRows(container, "security",
          "SELECT operation_id FROM security_events WHERE seq>? AND phase='request_admitted'", [floor]);
        if (rows.length > 1) throw new Error("ambiguous_admission");
        admitted = rows[0]?.operation_id;
      } while (!admitted && performance.now() - start < 2000);
    }
  } finally {
    ac.abort();
  }
  const elapsed = Math.round(performance.now() - start);
  const result = await call;
  await sleep(2500);
  const rows = sqliteRows(container, "security",
    "SELECT operation_id FROM security_events WHERE seq>? AND phase='received'", [floor]);
  const sample = { trigger, elapsed, received:result.entry.gotResponse, ingressCount:rows.length };
  if (rows.length !== 1) return sample;
  const op = rows[0].operation_id;
  const facts = readOperationFacts(container, [op]);
  const terminal = ledgerTerminal(facts.ledger[op]);
  const access = facts.access[op] ?? [];
  return { ...sample, op, phases:facts.ledger[op].map(r => r.phase), matchedAdmission:admitted === op,
    access:access.length, matchedRequest:access.length === 1 && access[0].request_id === id,
    ingressKind:access[0]?.ingress_kind,
    terminal:terminal?.phase, reason:terminal?.summary?.reason,
    projection:facts.sop[op]?.state, detail:facts.sop[op]?.detail };
}

// Write completion, not a sleep, triggers the disconnect. Use only on an idle
// isolated stack. No RPC ID is assumed observable when the body was unread.
export async function probeFlushDisconnect(ctx, client, partial) {
  const { request } = await import("node:http");
  const { container, mcp } = ctx.cfg;
  const floor = sqliteRows(container, "security", "SELECT COALESCE(MAX(seq),0) n FROM security_events")[0].n;
  const body = JSON.stringify({ jsonrpc: "2.0", id: randomUUID(), method: "ping" });
  let flushed = false;
  let responded = false;
  await new Promise(resolve => {
    const req = request(mcp, {
      method: "POST", agent: false, headers: client.headers({ "content-length": Buffer.byteLength(body) }),
      signal: AbortSignal.timeout(5000)
    });
    req.once("response", () => { responded = true; req.destroy(); });
    req.once("error", () => {});
    req.once("close", resolve);
    const close = () => { flushed = true; req.destroy(); };
    if (partial) req.write(body.slice(0, -1), close);
    else req.end(body, close);
  });
  let sample;
  const deadline = Date.now() + 7000;
  do {
    await sleep(250);
    const rows = sqliteRows(container, "security",
      "SELECT operation_id FROM security_events WHERE seq>? AND phase='received'", [floor]);
    sample = { partial, flushed, responded, received: rows.length };
    if (rows.length > 1) break;
    if (rows.length === 1) {
      const op = rows[0].operation_id;
      const facts = readOperationFacts(container, [op]);
      sample = { ...sample, ...closeFacts(facts, op) };
      if (sample.access && sample.projection === "failed") break;
    }
  } while (Date.now() < deadline);
  return { ...sample, pass: flushed && !responded && sample.received === 1 && isEarlyFailure(sample) };
}

export function closeFacts(facts, op) {
  const rows = facts.access[op] ?? [];
  const events = facts.ledger[op] ?? [];
  return {
    op, phases: events.map(row => row.phase), access: rows.length,
    direct: Number(rows[0]?.direct_write) === 1, reconstructed: Number(rows[0]?.reconstructed_from_ledger) === 1,
    reason: ledgerTerminal(events)?.summary?.reason,
    projection: facts.sop[op]?.state, detail: facts.sop[op]?.detail
  };
}

export function isEarlyFailure(sample) {
  return sample.phases?.join(",") === "received,response_failed" && sample.access === 1 &&
    sample.direct === false && sample.reconstructed === false && sample.projection === "failed" &&
    sample.reason === "client_closed_before_send" && sample.detail === sample.reason;
}
