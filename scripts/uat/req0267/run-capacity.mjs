#!/usr/bin/env node
/** REQ-0267 MD-06 — single-slot capacity causality + client disconnect (fast holder). */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpClient, auditRecord, containers, STACK } from "./client.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "../../..");
const RUN_DIR = process.env.REQ0267_RUN_DIR || path.join(REPO_ROOT, "docs/qa/uat/suites/mysql-detail-duplicate-preservation/runs/2026-12-17-a3e0b8ea");
const FAST = { connectionId: "tblu", dimensions: [{ field: "qm_dau_weather_month.start_time" }, { field: "qm_dau_weather_month.app_name" }], filters: [{ field: "qm_dau_weather_month.month", op: "eq", value: "2026-09" }], limit: 20 };
const requests = []; const cases = []; let failures = 0;
const payloadOf = (r) => { try { return JSON.parse(r.text); } catch { return null; } };
async function caseRun(name, identity, fn) { try { cases.push({ name, identity, verdict: "PASS", ...(await fn()) }); } catch (e) { failures += 1; cases.push({ name, identity, verdict: "FAIL", reason: String(e?.message ?? e) }); console.error(`[cap] FAIL ${name}: ${e?.message ?? e}`); } }
function sessions() {
  return execFileSync("docker", ["exec", containers().db, "mysql", "-uroot", "-plucy_demo_root", "--batch", "--raw", "-N", "-e", "select ID,USER,DB,COMMAND from information_schema.processlist where USER='lucy'"], { stdio: ["ignore", "pipe", "pipe"] }).toString().split("\n").filter(Boolean);
}
async function main() {
  mkdirSync(RUN_DIR, { recursive: true });
  const interactive = await new McpClient("interactive").open();
  const integration = await new McpClient("integration").open();
  try {
    await caseRun("single-slot-reject", "interactive", async () => {
      const a = interactive.call("lucy_query", FAST);
      const b = integration.call("lucy_query", FAST);
      const before = sessions().length;
      const rejected = await interactive.call("lucy_query", FAST);
      const rp = payloadOf(rejected);
      requests.push({ case: "single-slot-reject", isError: rejected.result?.isError === true, reason: rejected.result?.data?.reason ?? null, rows: rp?.rows?.length ?? 0, sessions: before });
      if (rejected.result?.isError !== true) throw new Error("third request was not rejected");
      if ((rp?.rows?.length ?? 0) !== 0) throw new Error("rejected request delivered rows");
      const [ra, rb] = await Promise.all([a, b]);
      if (ra.result?.isError === true || rb.result?.isError === true) throw new Error("holder requests failed");
      return { rejectedReason: rejected.result?.data?.reason ?? null, sessions: before };
    });
    await caseRun("disconnect-then-slot-release", "integration", async () => {
      const controller = new AbortController();
      const pending = interactive.call("lucy_query", FAST, { timeoutMs: 60_000, signal: controller.signal });
      await new Promise((r) => setTimeout(r, 5));
      controller.abort();
      const aborted = await pending;
      if (!aborted.aborted) throw new Error("holder request was not aborted");
      let recovered = null;
      for (let i = 0; i < 40; i++) {
        const res = await integration.call("lucy_query", FAST);
        const p = payloadOf(res);
        if (res.result?.isError !== true) { recovered = { rows: p?.rows?.length ?? 0, attempt: i + 1 }; break; }
        await new Promise((r) => setTimeout(r, 250));
      }
      requests.push({ case: "disconnect-then-slot-release", recovered });
      if (!recovered || recovered.rows !== 12) throw new Error(`slot not released (${JSON.stringify(recovered)})`);
      return recovered;
    });
    await caseRun("single-terminal", "interactive", async () => {
      const res = await interactive.call("lucy_query", FAST);
      const p = payloadOf(res);
      if (res.result?.isError === true) throw new Error(`fast query failed: ${res.text.slice(0, 200)}`);
      if (p?.rows?.length !== 12) throw new Error(`expected 12 rows, got ${p?.rows?.length}`);
      const traceId = res.result?.data?.recovery?.traceId ?? null;
      const audit = traceId ? await auditRecord(traceId) : null;
      requests.push({ case: "single-terminal", rows: 12, traceId, audit: audit ? { outcome: audit.outcome, execution: audit.execution_status } : null });
      return { rows: 12 };
    });
  } finally { await Promise.all([interactive.close(), integration.close()]); }
  const summary = { candidate: process.env.REQ0267_CANDIDATE || "a3e0b8ea", image: execFileSync("docker", ["inspect", `${STACK.project}-lucy-1`, "--format", "{{.Image}}"]).toString().trim(), capacity: { agent: 1, connection: 2, global: 2 }, cases, counts: { total: cases.length, pass: cases.filter((c) => c.verdict === "PASS").length, fail: failures }, requests };
  writeFileSync(path.join(RUN_DIR, "capacity.json"), JSON.stringify(summary, null, 2) + "\n");
  console.log(`[cap] ${summary.counts.pass}/${summary.counts.total} PASS, ${failures} FAIL`);
  if (failures) process.exitCode = 1;
}
main().catch((e) => { console.error(`[cap] failed: ${e?.stack ?? e}`); process.exitCode = 1; });
