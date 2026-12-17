#!/usr/bin/env node
/**
 * REQ-0267 MD-06 — single-slot capacity causality + client disconnect.
 *
 * Requires the isolated stack recreated with MIP_CAPACITY_AGENT=1,
 * MIP_CAPACITY_CONNECTION=2, MIP_CAPACITY_GLOBAL=2.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpClient, auditLatest, auditRecord, containers, STACK } from "./client.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "../../..");
const RUN_DIR = process.env.REQ0267_RUN_DIR ||
  path.join(REPO_ROOT, "docs/qa/uat/suites/mysql-detail-duplicate-preservation/runs", "2026-12-17-36567168");

const SLOW = {
  connectionId: "tblu",
  dimensions: [{ field: "f1_slow.id" }],
  filters: [{ field: "f1_slow.payload", op: "contains", value: "row-1499999-" }],
  limit: 10
};
const FAST = {
  connectionId: "tblu",
  dimensions: [{ field: "qm_dau_weather_month.app_name" }],
  filters: [{ field: "qm_dau_weather_month.month", op: "eq", value: "2026-09" }],
  limit: 20
};

const requests = [];
const cases = [];
let failures = 0;

function payloadOf(result) {
  try { return JSON.parse(result.text); } catch { return null; }
}

async function caseRun(md, sc, name, identity, fn) {
  const started = new Date().toISOString();
  try {
    const detail = await fn();
    cases.push({ md, sc, name, identity, verdict: "PASS", started, ...detail });
  } catch (error) {
    failures += 1;
    cases.push({ md, sc, name, identity, verdict: "FAIL", started, reason: String(error?.message ?? error) });
    console.error(`[cap] FAIL ${md} ${name}: ${error?.message ?? error}`);
  }
}

function sessions() {
  const out = execFileSync("docker", [
    "exec", containers().db, "mysql", "-uroot", "-plucy_demo_root", "--batch", "--raw", "-N", "-e",
    "select ID, USER, DB, COMMAND from information_schema.processlist where USER='lucy'"
  ], { stdio: ["ignore", "pipe", "pipe"] }).toString();
  return out.split("\n").filter(Boolean).map((line) => line.split("\t"));
}

async function main() {
  mkdirSync(RUN_DIR, { recursive: true });
  const interactive = await new McpClient("interactive").open();
  const integration = await new McpClient("integration").open();
  try {
    await caseRun("MD-06", "SC-06", "single-slot-reject", "interactive", async () => {
      const started = performance.now();
      const first = interactive.call("lucy_query", SLOW, { timeoutMs: 60_000 });
      await new Promise((resolve) => setTimeout(resolve, 80));
      const second = integration.call("lucy_query", SLOW, { timeoutMs: 60_000 });
      await new Promise((resolve) => setTimeout(resolve, 80));
      const before = sessions();
      const rejected = await interactive.call("lucy_query", SLOW);
      const rejectedPayload = payloadOf(rejected);
      requests.push({ md: "MD-06", case: "single-slot-reject", ms: Number((performance.now() - started).toFixed(2)), isError: rejected.result?.isError === true, reason: rejected.result?.data?.reason ?? null, rows: rejectedPayload?.rows?.length ?? 0, sessions: before.length });
      if (rejected.result?.isError !== true) throw new Error("third request was not rejected while both global slots were held");
      if ((rejectedPayload?.rows?.length ?? 0) !== 0) throw new Error("rejected request delivered rows");
      const [a, b] = await Promise.all([first, second]);
      if (a.result?.isError === true || b.result?.isError === true) throw new Error("holder requests failed");
      return { rejectedReason: rejected.result?.data?.reason ?? null, sessions: before.length };
    });

    await caseRun("MD-06", "SC-06", "disconnect-then-slot-release", "integration", async () => {
      const controller = new AbortController();
      const pending = interactive.call("lucy_query", SLOW, { timeoutMs: 60_000, signal: controller.signal });
      await new Promise((resolve) => setTimeout(resolve, 150));
      const during = sessions();
      controller.abort();
      const aborted = await pending;
      if (!aborted.aborted) throw new Error("holder request was not aborted");
      // Wait for the lease to be released after the aborted request settles.
      let recovered = null;
      let attempt = 0;
      for (; attempt < 40; attempt += 1) {
        const result = await integration.call("lucy_query", FAST);
        const payload = payloadOf(result);
        if (result.result?.isError !== true) {
          recovered = { rows: payload?.rows?.length ?? 0, attempt };
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      requests.push({ md: "MD-06", case: "disconnect-then-slot-release", attempts: attempt + 1, recovered });
      if (!recovered || recovered.rows !== 12) throw new Error(`slot was not released after disconnect (${JSON.stringify(recovered)})`);
      const after = sessions();
      return { recovered, sessionsDuring: during.length, sessionsAfter: after.length };
    });

    await caseRun("MD-06", "SC-06", "single-terminal", "interactive", async () => {
      const result = await interactive.call("lucy_query", FAST);
      const payload = payloadOf(result);
      if (result.result?.isError === true) throw new Error(`fast query failed: ${result.text.slice(0, 300)}`);
      if (payload?.rows?.length !== 12) throw new Error(`expected 12 rows, got ${payload?.rows?.length}`);
      const traceId = result.result?.data?.recovery?.traceId ?? null;
      const audit = traceId ? await auditRecord(traceId) : null;
      requests.push({ md: "MD-06", case: "single-terminal", rows: 12, traceId, audit: audit ? { outcome: audit.outcome, execution: audit.execution_status } : null });
      return { rows: 12 };
    });
  } finally {
    await Promise.all([interactive.close(), integration.close()]);
  }

  const summary = {
    candidate: process.env.REQ0267_CANDIDATE || "36567168",
    image: execFileSync("docker", ["inspect", `${STACK.project}-lucy-1`, "--format", "{{.Image}}"]).toString().trim(),
    capacity: { agent: 1, connection: 2, global: 2 },
    cases,
    counts: { total: cases.length, pass: cases.filter((item) => item.verdict === "PASS").length, fail: failures },
    requests
  };
  writeFileSync(path.join(RUN_DIR, "capacity.json"), JSON.stringify(summary, null, 2) + "\n");
  console.log(`[cap] ${summary.counts.pass}/${summary.counts.total} PASS, ${failures} FAIL`);
  if (failures) process.exitCode = 1;
}

main().catch((error) => { console.error(`[cap] runner failed: ${error?.stack ?? error}`); process.exitCode = 1; });
