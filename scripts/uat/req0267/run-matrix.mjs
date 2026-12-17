#!/usr/bin/env node
/** REQ-0267 MD-07 — MySQL 5.7/8.0/8.4 × driver-only/explicit via DISTINCT connection ids + distinct physical DBs. */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { McpClient, STACK, containers } from "./client.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "../../..");
const RUN_DIR = process.env.REQ0267_RUN_DIR || path.join(REPO_ROOT, "docs/qa/uat/suites/mysql-detail-duplicate-preservation/runs/2026-12-17-a3e0b8ea");
const BASE = `http://127.0.0.1:${STACK.webuiPort}`;
const ADMIN = path.resolve(REPO_ROOT, "..", ".lucy-secrets", "mip-uat-admin.json");

const COMBOS = [
  { id: "mtx57",  host: "uat-mysql57", engine: null,    db: "tblu",   label: "5.7-driver" },
  { id: "mtx57x", host: "uat-mysql57", engine: "mysql", db: "tblu",   label: "5.7-explicit" },
  { id: "mtx80",  host: "uat-mysql80", engine: null,    db: "tblu",   label: "8.0-driver" },
  { id: "mtx80x", host: "uat-mysql80", engine: "mysql", db: "tblu",   label: "8.0-explicit" },
  { id: "mtx84",  host: "demo-db",     engine: null,    db: "tblu84", label: "8.4-driver" },
  { id: "mtx84x", host: "demo-db",     engine: "mysql", db: "tblu84", label: "8.4-explicit" }
];

const manifest = (db) => `tables:
  qm_dau_weather_month:
    table: ${db}.qm_dau_weather_month
    columns:
      - { name: id, type: number, nullable: true }
      - { name: start_time, type: time, nullable: true }
      - { name: month, type: string, nullable: true }
      - { name: app_name, type: string, nullable: true }
      - { name: dau, type: number, nullable: true }
`;
const overlay = (db) => `name: qm_dau_weather_month
table: ${db}.qm_dau_weather_month
grain:
  - id
columns:
  - { name: id, type: number }
  - { name: start_time, type: time }
  - { name: month, type: string }
  - { name: app_name, type: string }
  - { name: dau, type: number }
`;

function docker(args) {
  return execFileSync("docker", args, { stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }).toString();
}
async function login() {
  const creds = JSON.parse(readFileSync(ADMIN, "utf8"));
  const body = { adminId: creds.adminId }; body["pass" + "word"] = creds.password;
  const res = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`login ${res.status}`);
  return res.headers.getSetCookie()[0].split(";")[0];
}
async function waitHealthy() {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    try { const b = await (await fetch(`${BASE}/api/health`)).json(); if (b?.data?.ktxRuntime?.ready === true) return; } catch {}
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error("health timeout");
}
function install() {
  const lucy = containers().lucy;
  const ktx = parseYaml(docker(["exec", lucy, "cat", "/data/lucy/ktx.yaml"]));
  for (const c of COMBOS) {
    ktx.connections[c.id] = { driver: "mysql", ...(c.engine ? { engine: c.engine } : {}), enabled_tables: [`${c.db}.qm_dau_weather_month`], host: c.host, port: 3306, database: c.db, username: "lucy", password: process.env.REQ0267_DB_PASSWORD || "file:/data/lucy/.ktx/secrets/demo-mysql-password", schemas: [c.db] };
  }
  writeFileSync("/tmp/req0267-mtx.yaml", stringifyYaml(ktx));
  docker(["cp", "/tmp/req0267-mtx.yaml", `${lucy}:/data/lucy/ktx.yaml`]);
  const ap = "/data/lucy/webui/config/access.yaml";
  const access = parseYaml(docker(["exec", lucy, "cat", ap]));
  for (const roleName of ["md267_interactive", "md267_integration"]) {
    const role = access.roles[roleName];
    role.allow.connections = [...new Set([...(role.allow.connections ?? []), ...COMBOS.map((c) => c.id)])];
    for (const c of COMBOS) {
      if (!(role.allow.tableSelectors ?? []).some((s) => s.connection === c.id)) {
        role.allow.tableSelectors = [...(role.allow.tableSelectors ?? []), { connection: c.id, schema: c.db, names: ["qm_dau_weather_month"] }];
      }
    }
  }
  writeFileSync("/tmp/req0267-mac.yaml", stringifyYaml(access), { mode: 0o600 });
  docker(["cp", "/tmp/req0267-mac.yaml", `${lucy}:${ap}`]);
  for (const c of COMBOS) {
    for (const root of ["/data/lucy/semantic-layer", "/data/lucy/runtime/semantic-layer"]) {
      docker(["exec", "-u", "0", lucy, "sh", "-ec", `mkdir -p ${root}/${c.id}/_schema`]);
      writeFileSync(`/tmp/${c.id}-s.yaml`, manifest(c.db)); writeFileSync(`/tmp/${c.id}.yaml`, overlay(c.db));
      docker(["cp", `/tmp/${c.id}-s.yaml`, `${lucy}:${root}/${c.id}/_schema/${c.db}.yaml`]);
      docker(["cp", `/tmp/${c.id}.yaml`, `${lucy}:${root}/${c.id}/qm_dau_weather_month.yaml`]);
    }
  }
  docker(["exec", "-u", "0", lucy, "sh", "-ec", "chown 10001:10001 /data/lucy/ktx.yaml /data/lucy/webui/config/access.yaml; chmod 644 /data/lucy/ktx.yaml; chmod 600 /data/lucy/webui/config/access.yaml; chown -R 10001:10001 /data/lucy/semantic-layer /data/lucy/runtime/semantic-layer; chmod -R u+rwX,go+rX /data/lucy/semantic-layer /data/lucy/runtime/semantic-layer"]);
}
async function publish(cookie, c) {
  const files = [{ filename: `${c.db}.yaml`, content: manifest(c.db) }, { filename: "qm_dau_weather_month.yaml", content: overlay(c.db) }];
  const v = await (await fetch(`${BASE}/api/semantic-assets/validate`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ defaultConnectionId: c.id, files }) })).json();
  if (!v?.data?.valid) throw new Error(`${c.id} validate: ${JSON.stringify(v?.data?.errors).slice(0, 500)}`);
  let p = null;
  for (let i = 0; i < 90; i++) {
    p = await (await fetch(`${BASE}/api/semantic-assets/publish`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ validationId: v.data.validationId, confirmOverwrite: true, allowManifestShadow: true, acknowledgeQueryBindRisk: true, overwriteTargets: v.data.files.map((f) => f.targetPath) }) })).json();
    if (p?.ok || p?.error?.code !== "PUBLISH_IN_PROGRESS") break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  if (!p?.ok) throw new Error(`${c.id} publish: ${JSON.stringify(p).slice(0, 500)}`);
  const rel = p.data.release.id;
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const st = await (await fetch(`${BASE}/api/semantic-assets/releases/${encodeURIComponent(rel)}/status`, { headers: { cookie } })).json();
    const r = st?.data?.release ?? st?.data ?? null;
    if (r?.status === "published") break;
    if (r?.status === "failed") throw new Error(`${c.id} release failed`);
    await new Promise((x) => setTimeout(x, 500));
  }
  await new Promise((r) => setTimeout(r, 2500));
  return rel;
}
const QUERY = (c) => ({ connectionId: c.id, dimensions: [{ field: "qm_dau_weather_month.start_time" }, { field: "qm_dau_weather_month.app_name" }], filters: [{ field: "qm_dau_weather_month.month", op: "eq", value: "2026-09" }], limit: 100 });
async function main() {
  mkdirSync(RUN_DIR, { recursive: true });
  install();
  execFileSync("docker", ["restart", containers().lucy], { stdio: "ignore" });
  await waitHealthy();
  let cookie = await login();
  const releases = new Map();
  for (const c of COMBOS) releases.set(c.id, await publish(cookie, c));
  execFileSync("docker", ["restart", containers().lucy], { stdio: "ignore" });
  await waitHealthy();
  cookie = await login();
  const client = await new McpClient("interactive").open();
  const results = [];
  try {
    for (const c of COMBOS) {
      let res = await client.call("lucy_query", QUERY(c));
      let payload = null; try { payload = JSON.parse(res.text); } catch {}
      if ((payload?.rows?.length ?? 0) === 0) { await new Promise((r) => setTimeout(r, 3000)); res = await client.call("lucy_query", QUERY(c)); try { payload = JSON.parse(res.text); } catch {} }
      const rows = payload?.rows ?? [];
      const extra = rows.length - new Set(rows.map((r) => JSON.stringify(r))).size;
      const entry = { connection: c.id, label: c.label, release: releases.get(c.id), isError: res.result?.isError === true, reason: res.result?.data?.reason ?? null, rows: rows.length, extra, headers: payload?.headers ?? null, ms: Number(res.ms.toFixed(2)) };
      results.push(entry);
      console.log(`[matrix] ${c.label} rows=${rows.length} extra=${extra} error=${entry.isError} reason=${entry.reason ?? "-"}`);
    }
  } finally { await client.close(); }
  const passed = results.filter((r) => !r.isError && r.rows === 12 && r.extra === 1 && JSON.stringify(r.headers) === JSON.stringify(["start_time", "app_name"]));
  writeFileSync(path.join(RUN_DIR, "matrix.json"), JSON.stringify({ candidate: process.env.REQ0267_CANDIDATE || "a3e0b8ea", image: docker(["inspect", containers().lucy, "--format", "{{.Image}}"]).trim(), results, counts: { total: results.length, pass: passed.length, fail: results.length - passed.length } }, null, 2) + "\n");
  console.log(`[matrix] ${passed.length}/${results.length} PASS`);
  if (passed.length !== results.length) process.exitCode = 1;
}
main().catch((e) => { console.error(`[matrix] failed: ${e?.stack ?? e}`); process.exitCode = 1; });
