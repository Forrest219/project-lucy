#!/usr/bin/env node
/** REQ-0267 MD-07 — MySQL 5.7 / 8.0 / 8.4 × driver-only / explicit engine. */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { McpClient, STACK, containers } from "./client.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "../../..");
const RUN_DIR = process.env.REQ0267_RUN_DIR ||
  path.join(REPO_ROOT, "docs/qa/uat/suites/mysql-detail-duplicate-preservation/runs", "2026-12-17-36567168");
const BASE = `http://127.0.0.1:${STACK.webuiPort}`;
const ADMIN = path.resolve(REPO_ROOT, "..", ".lucy-secrets", "mip-uat-admin.json");
const OVERLAY = path.join(HERE, "fixtures", "tblu-qm_dau_weather_month.yaml");
const MINIMAL_MANIFEST = `tables:
  qm_dau_weather_month:
    table: tblu.qm_dau_weather_month
    columns:
      - name: id
        type: number
      - name: start_time
        type: time
      - name: month
        type: string
      - name: app_name
        type: string
      - name: dau
        type: number
`;

const MATRIX = [
  { host: "uat-mysql57", engine: null, label: "5.7-driver" },
  { host: "uat-mysql57", engine: "mysql", label: "5.7-explicit" },
  { host: "uat-mysql80", engine: null, label: "8.0-driver" },
  { host: "uat-mysql80", engine: "mysql", label: "8.0-explicit" },
  { host: "demo-db", engine: null, label: "8.4-driver" },
  { host: "demo-db", engine: "mysql", label: "8.4-explicit" }
];

function docker(args) {
  return execFileSync("docker", args, { stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }).toString();
}

async function login() {
  const creds = JSON.parse(readFileSync(ADMIN, "utf8"));
  const body = { adminId: creds.adminId };
  body["pass" + "word"] = creds.password;
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error(`admin login HTTP ${res.status}`);
  return res.headers.getSetCookie()[0].split(";")[0];
}

async function waitHealthy() {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    try {
      const body = await (await fetch(`${BASE}/api/health`)).json();
      if (body?.data?.ktxRuntime?.ready === true) return;
    } catch { /* starting */ }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error("Lucy did not become healthy");
}

function patchTblu(host, engine) {
  const lucy = containers().lucy;
  const doc = parseYaml(docker(["exec", lucy, "cat", "/data/lucy/ktx.yaml"]));
  doc.connections.tblu = {
    driver: "mysql",
    ...(engine ? { engine } : {}),
    enabled_tables: ["tblu.qm_dau_weather_month"],
    host,
    port: 3306,
    database: "tblu",
    username: "lucy",
    password: process.env.REQ0267_DB_PASSWORD || "file:/data/lucy/.ktx/secrets/demo-mysql-password",
    schemas: ["tblu"]
  };
  writeFileSync("/tmp/req0267-matrix-ktx.yaml", stringifyYaml(doc));
  docker(["cp", "/tmp/req0267-matrix-ktx.yaml", `${lucy}:/data/lucy/ktx.yaml`]);
  docker(["exec", "-u", "0", lucy, "sh", "-ec",
    "chown 10001:10001 /data/lucy/ktx.yaml; chmod 644 /data/lucy/ktx.yaml"]);
}

function patchRolesToQmOnly() {
  const lucy = containers().lucy;
  const accessPath = "/data/lucy/webui/config/access.yaml";
  const raw = docker(["exec", lucy, "cat", accessPath]);
  writeFileSync("/tmp/req0267-matrix-access-original.yaml", raw);
  const doc = parseYaml(raw);
  for (const roleName of ["md267_interactive", "md267_integration"]) {
    const role = doc.roles[roleName];
    role.allow.connections = ["tblu"];
    role.allow.tableSelectors = [
      { connection: "tblu", schema: "tblu", names: ["qm_dau_weather_month"] }
    ];
  }
  writeFileSync("/tmp/req0267-matrix-access.yaml", stringifyYaml(doc), { mode: 0o600 });
  docker(["cp", "/tmp/req0267-matrix-access.yaml", `${lucy}:${accessPath}`]);
  docker(["exec", "-u", "0", lucy, "sh", "-ec", "chown 10001:10001 /data/lucy/webui/config/access.yaml; chmod 600 /data/lucy/webui/config/access.yaml"]);
}

function restoreRoles() {
  const lucy = containers().lucy;
  const accessPath = "/data/lucy/webui/config/access.yaml";
  docker(["cp", "/tmp/req0267-matrix-access-original.yaml", `${lucy}:${accessPath}`]);
  docker(["exec", "-u", "0", lucy, "sh", "-ec", "chown 10001:10001 /data/lucy/webui/config/access.yaml; chmod 600 /data/lucy/webui/config/access.yaml"]);
}

async function publish(cookie) {
  const files = [
    { filename: "tblu.yaml", content: MINIMAL_MANIFEST },
    { filename: "qm_dau_weather_month.yaml", content: readFileSync(OVERLAY, "utf8") }
  ];
  const validate = await (await fetch(`${BASE}/api/semantic-assets/validate`, {
    method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ defaultConnectionId: "tblu", files })
  })).json();
  if (!validate?.data?.valid) throw new Error(`validate: ${JSON.stringify(validate?.data?.errors).slice(0, 800)}`);
  let result = null;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    result = await (await fetch(`${BASE}/api/semantic-assets/publish`, {
      method: "POST", headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        validationId: validate.data.validationId, confirmOverwrite: true, allowManifestShadow: true,
        acknowledgeQueryBindRisk: true, overwriteTargets: validate.data.files.map((file) => file.targetPath)
      })
    })).json();
    if (result?.ok || result?.error?.code !== "PUBLISH_IN_PROGRESS") break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  if (!result?.ok) throw new Error(`publish: ${JSON.stringify(result).slice(0, 800)}`);
  return result.data.release.id;
}

async function waitReleasePublished(cookie, releaseId, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await fetch(`${BASE}/api/semantic-assets/releases/${encodeURIComponent(releaseId)}/status`, { headers: { cookie } });
    const body = await res.json();
    const release = body?.data?.release ?? body?.data ?? null;
    if (release && release.status === "published") return release;
    if (release && release.status === "failed") throw new Error(`release ${releaseId} failed`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`release ${releaseId} did not publish`);
}

async function main() {
  mkdirSync(RUN_DIR, { recursive: true });
  const results = [];
  patchRolesToQmOnly();
  for (const item of MATRIX) {
    patchTblu(item.host, item.engine);
    execFileSync("docker", ["restart", containers().lucy], { stdio: "ignore" });
    await waitHealthy();
    const cookie = await login();
    const release = await publish(cookie);
    await waitReleasePublished(cookie, release);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const client = await new McpClient("interactive").open();
    try {
      const res = await client.call("lucy_query", {
        connectionId: "tblu",
        dimensions: [{ field: "qm_dau_weather_month.start_time" }, { field: "qm_dau_weather_month.app_name" }],
        filters: [{ field: "qm_dau_weather_month.month", op: "eq", value: "2026-09" }],
        limit: 100
      });
      let payload = null;
      try { payload = JSON.parse(res.text); } catch { /* ignore */ }
      const rows = payload?.rows ?? [];
      const extra = rows.length - new Set(rows.map((row) => JSON.stringify(row))).size;
      const entry = { host: item.host, label: item.label, release, isError: res.result?.isError === true, reason: res.result?.data?.reason ?? null, rows: rows.length, extra, headers: payload?.headers ?? null, ms: Number(res.ms.toFixed(2)) };
      results.push(entry);
      console.log(`[matrix] ${item.label} rows=${rows.length} extra=${extra} error=${entry.isError} reason=${entry.reason ?? "-"}`);
    } finally {
      await client.close();
    }
  }
  // Restore the suite connection for later phases.
  patchTblu("demo-db", null);
  restoreRoles();
  execFileSync("docker", ["restart", containers().lucy], { stdio: "ignore" });
  const passed = results.filter((item) => !item.isError && item.rows === 12 && item.extra === 1 && JSON.stringify(item.headers) === JSON.stringify(["start_time", "app_name"]));
  const summary = { candidate: process.env.REQ0267_CANDIDATE || "36567168", image: docker(["inspect", containers().lucy, "--format", "{{.Image}}"]).trim(), results, counts: { total: results.length, pass: passed.length, fail: results.length - passed.length } };
  writeFileSync(path.join(RUN_DIR, "matrix.json"), JSON.stringify(summary, null, 2) + "\n");
  console.log(`[matrix] ${passed.length}/${results.length} PASS`);
  if (passed.length !== results.length) process.exitCode = 1;
}

main().catch((error) => { console.error(`[matrix] failed: ${error?.stack ?? error}`); process.exitCode = 1; });
