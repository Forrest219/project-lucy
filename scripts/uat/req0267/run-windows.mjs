#!/usr/bin/env node
/**
 * REQ-0267 MD-05 (response_before_send publish-generation window) and MD-08
 * (audit / budget / single-terminal reconciliation).
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpClient, auditRecord, auditLatest, containers, STACK } from "./client.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "../../..");
const RUN_DIR = process.env.REQ0267_RUN_DIR ||
  path.join(REPO_ROOT, "docs/qa/uat/suites/mysql-detail-duplicate-preservation/runs", "2026-12-17-0c5d2766");
const BASE = `http://127.0.0.1:${STACK.webuiPort}`;
const ADMIN_FILE = path.resolve(REPO_ROOT, "..", ".lucy-secrets", "mip-uat-admin.json");
const OVERLAY_FILE = path.join(HERE, "fixtures", "tblu-qm_dau_weather_month.yaml");
const SCHEMA_FILE = path.join(HERE, "fixtures", "tblu-schema.yaml");

const requests = [];
const cases = [];
let failures = 0;

const ARGS = {
  connectionId: "tblu",
  dimensions: [{ field: "qm_dau_weather_month.start_time" }, { field: "qm_dau_weather_month.app_name" }],
  filters: [{ field: "qm_dau_weather_month.month", op: "eq", value: "2026-09" }],
  limit: 100
};

async function login() {
  const creds = JSON.parse(readFileSync(ADMIN_FILE, "utf8"));
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ adminId: creds.adminId, password: creds.password })
  });
  if (!res.ok) throw new Error(`admin login HTTP ${res.status}`);
  return res.headers.getSetCookie()[0].split(";")[0];
}

async function setFaults(cookie, config) {
  const res = await fetch(`${BASE}/api/admin/audit/test-faults`, {
    method: "PUT",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(config)
  });
  const body = await res.json();
  if (!body.ok) throw new Error(`fault config failed: ${JSON.stringify(body).slice(0, 500)}`);
  return body;
}

async function readFaults(cookie) {
  const res = await fetch(`${BASE}/api/admin/audit/test-faults`, { headers: { cookie } });
  const body = await res.json();
  if (!body.ok) throw new Error(`fault read failed: ${JSON.stringify(body).slice(0, 500)}`);
  return body;
}

async function releaseHold(cookie, operationId) {
  const res = await fetch(`${BASE}/api/admin/audit/test-faults/release`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ operationId })
  });
  const body = await res.json();
  if (!body.ok) throw new Error(`fault release failed: ${JSON.stringify(body).slice(0, 500)}`);
  return body;
}

async function waitReleasePublished(cookie, releaseId, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await fetch(`${BASE}/api/semantic-assets/releases/${encodeURIComponent(releaseId)}/status`, { headers: { cookie } });
    const body = await res.json();
    const release = body?.data?.release ?? body?.data ?? null;
    if (release && (release.status === "published" || release.status === "failed")) return release;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`release ${releaseId} did not reach a terminal status`);
}

async function clearFaults(cookie) {
  await fetch(`${BASE}/api/admin/audit/test-faults?writeHealth=1`, { method: "DELETE", headers: { cookie } });
}

async function publish(cookie, overlayText) {
  const files = [
    { filename: "tblu.yaml", content: readFileSync(SCHEMA_FILE, "utf8") },
    { filename: "qm_dau_weather_month.yaml", content: overlayText },
    ...["f1_detail", "f1_quota", "f1_boundary", "f1_slow"].map((source) => ({
      filename: `${source}.yaml`,
      content: readFileSync(path.join(HERE, "fixtures", `tblu-${source}.yaml`), "utf8")
    }))
  ];
  const validate = await (await fetch(`${BASE}/api/semantic-assets/validate`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ defaultConnectionId: "tblu", files })
  })).json();
  if (!validate?.data?.valid) throw new Error(`validation failed: ${JSON.stringify(validate?.data?.errors).slice(0, 800)}`);
  const result = await (await fetch(`${BASE}/api/semantic-assets/publish`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({
      validationId: validate.data.validationId,
      confirmOverwrite: true,
      allowManifestShadow: true,
      acknowledgeQueryBindRisk: true,
      overwriteTargets: validate.data.files.map((file) => file.targetPath)
    })
  })).json();
  if (!result?.ok) throw new Error(`publish failed: ${JSON.stringify(result).slice(0, 1200)}`);
  return result.data.release.id;
}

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
    console.error(`[win] FAIL ${md} ${name}: ${error?.message ?? error}`);
  }
}

async function main() {
  mkdirSync(RUN_DIR, { recursive: true });
  const cookie = await login();
  const interactive = await new McpClient("interactive").open();
  const original = readFileSync(OVERLAY_FILE, "utf8");
  try {
    await caseRun("MD-05", "SC-05", "response_before_send-generation", "interactive", async () => {
      const firstRelease = await publish(cookie, original);
      await waitReleasePublished(cookie, firstRelease);
      await setFaults(cookie, { stopAt: ["response_prepared_hold"], stopHoldMs: 30_000 });
      const pending = interactive.call("lucy_query", ARGS);
      let operationId = null;
      for (let attempt = 0; attempt < 200 && !operationId; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        const state = await readFaults(cookie);
        const event = (state.events ?? []).find((item) => item.kind === "stop_point" && item.detail === "response_prepared_hold");
        operationId = event?.operationId ?? null;
      }
      if (!operationId) throw new Error("response_prepared_hold was never reached");
      const releaseId = await publish(cookie, `${original}\n# generation-rotation-window\n`);
      await waitReleasePublished(cookie, releaseId);
      await releaseHold(cookie, operationId);
      const result = await pending;
      const payload = payloadOf(result);
      requests.push({ md: "MD-05", case: "window", operationId, releaseId, http: result.http, ms: Number(result.ms.toFixed(2)), isError: result.result?.isError === true, reason: result.result?.data?.reason ?? null, rows: payload?.rows?.length ?? 0 });
      if (result.result?.isError !== true) throw new Error("old result was delivered after a publish generation change");
      if ((payload?.rows?.length ?? 0) !== 0) throw new Error("old rows were delivered");
      const traceId = result.result?.data?.recovery?.traceId ?? null;
      const audit = traceId ? await auditRecord(traceId) : null;
      if (audit) {
        requests.push({ md: "MD-05", case: "window-audit", traceId, outcome: audit.outcome, responseRows: audit.response_row_count, execution: audit.execution_status, delivery: audit.delivery_status });
        if (audit.response_row_count !== null) throw new Error("access audit recorded delivered rows for a discarded response");
      }
      return { operationId, releaseId, traceId, rows: 0 };
    });

    await caseRun("MD-05", "SC-05", "recovery-after-window", "interactive", async () => {
      await clearFaults(cookie);
      const recoveryRelease = await publish(cookie, original);
      await waitReleasePublished(cookie, recoveryRelease);
      const result = await interactive.call("lucy_query", ARGS);
      const payload = payloadOf(result);
      requests.push({ md: "MD-05", case: "recovery", http: result.http, ms: Number(result.ms.toFixed(2)), isError: result.result?.isError === true, rows: payload?.rows?.length ?? 0 });
      if (result.result?.isError === true) throw new Error(`recovery failed: ${result.text.slice(0, 300)}`);
      if (payload?.rows?.length !== 12) throw new Error(`expected 12 rows after recovery, got ${payload?.rows?.length}`);
      return { rows: 12 };
    });

    await caseRun("MD-08", "SC-08", "audit-one-terminal", "interactive", async () => {
      const traces = [];
      for (let index = 0; index < 5; index += 1) {
        const result = await interactive.call("lucy_query", ARGS);
        const payload = payloadOf(result);
        if (result.result?.isError === true) throw new Error(`query ${index} failed`);
        if (payload?.rows?.length !== 12) throw new Error(`query ${index} rows ${payload?.rows?.length}`);
        traces.push(result.result?.data?.recovery?.traceId ?? null);
      }
      let audited = 0;
      for (const traceId of traces.filter(Boolean)) {
        const audit = await auditRecord(traceId);
        if (audit) audited += 1;
      }
      const latest = await auditLatest("md267_interactive");
      const budget = execFileSync("docker", ["exec", containers().lucy, "node", "-e",
        "const D=require('/app/node_modules/better-sqlite3');const db=new D('/data/lucy/.ktx-ui/audit.sqlite',{readonly:true});" +
        "const rows=db.prepare('select * from question_budget_state order by rowid desc limit 5').all();process.stdout.write(JSON.stringify(rows));"
      ], { stdio: ["ignore", "pipe", "pipe"] }).toString();
      requests.push({ md: "MD-08", case: "audit-budget", queries: 5, audited, latestId: latest?.id ?? null, budget: JSON.parse(budget || "[]") });
      return { queries: 5, audited, latestId: latest?.id ?? null };
    });
  } finally {
    await clearFaults(cookie).catch(() => undefined);
    await interactive.close();
  }

  const summary = {
    candidate: process.env.REQ0267_CANDIDATE || "0c5d2766",
    image: execFileSync("docker", ["inspect", `${STACK.project}-lucy-1`, "--format", "{{.Image}}"]).toString().trim(),
    cases,
    counts: { total: cases.length, pass: cases.filter((item) => item.verdict === "PASS").length, fail: failures },
    requests
  };
  writeFileSync(path.join(RUN_DIR, "windows.json"), JSON.stringify(summary, null, 2) + "\n");
  console.log(`[win] ${summary.counts.pass}/${summary.counts.total} PASS, ${failures} FAIL`);
  if (failures) process.exitCode = 1;
}

main().catch((error) => { console.error(`[win] runner failed: ${error?.stack ?? error}`); process.exitCode = 1; });
