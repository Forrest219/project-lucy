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
    terminal:terminal?.phase, reason:terminal?.summary?.reason,
    projection:facts.sop[op]?.state, detail:facts.sop[op]?.detail };
}
