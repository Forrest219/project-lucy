// Direct-only Day-0 check against the isolated SQLite fixture. No production
// targets, fault injection, credential logging or claims about the gateway.
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { checkContinuity } from "./req0310-continuity.mjs";

async function observe(fn) {
  try { return await fn(); }
  catch { return { status: 0, ok: false, error: "transport_or_result" }; }
}

export async function directSmoke({ seconds, admin, mcp, probe, readState, log }) {
  if (!Number.isSafeInteger(seconds) || seconds < 2 || seconds > 600) throw new Error("invalid Day-0 duration");
  const runId = randomUUID();
  const plan = { seconds, runId, admin: seconds, mcp: seconds, directOnly: true };
  const initial = await readState();
  const rows = [];
  const start = performance.now();
  for (let tick = 0; tick < seconds; tick++) {
    await delay(Math.max(0, start + tick * 1000 - performance.now()));
    const tsMs = Date.now();
    const late = performance.now() - start - tick * 1000;
    const [state, readyz, health, livez, management, query] = await Promise.all([
      readState().catch(() => null),
      ...["readyz", "health", "livez"].map(route => observe(() => probe(route))),
      observe(admin), observe(() => mcp(tick))
    ]);
    const row = { tick, runId, tsMs, heartbeat: state?.heartbeat,
      oomKills: state?.oom - initial.oom, newUncleanExits: state?.unclean - initial.unclean,
      direct: { readyz, health, livez }, requests: [
        { id: "admin-" + tick, kind: "admin", ...management },
        { id: "mcp-" + tick, kind: "mcp", ...query }
      ] };
    if (late >= 1000) row.tick = null;
    rows.push(row);
    log(row);
  }
  const result = checkContinuity(plan, rows);
  if (rows.some(row => row.heartbeat && row.heartbeat.processRunId !== initial.heartbeat.processRunId)) {
    result.verdict = "FAIL";
    result.failures.push("startup_generation_changed");
  }
  log(result);
  if (result.verdict !== "PASS") throw new Error("REQ-0310 direct smoke " + result.verdict);
}
