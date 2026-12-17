#!/usr/bin/env node
/** REQ-0267 MD-07 — native Hive / Doris legal-request and no-hijack negative control. */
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

const COLUMNS = `      - name: id
        type: number
        nullable: true
        descriptions: { db: 行 ID, ai: Row id. }
      - name: start_time
        type: time
        nullable: true
        descriptions: { db: 开始日期, ai: Calendar date. }
      - name: month
        type: string
        nullable: true
        descriptions: { db: 月份, ai: Month. }
      - name: app_name
        type: string
        nullable: true
        descriptions: { db: 应用名, ai: App name. }
      - name: dau
        type: number
        nullable: true
        descriptions: { db: 日活, ai: DAU. }`;

const manifest = (table) => `tables:
  qm_dau_weather_month:
    table: ${table}
    columns:
${COLUMNS}
`;
const overlay = (table) => `name: qm_dau_weather_month
table: ${table}
grain:
  - id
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

const TARGETS = [
  {
    id: "hive-uat", label: "native-hive",
    connection: { driver: "mysql", engine: "mysql", wire_protocol: "mysql", host: "fe", port: 9030, database: "hive.default", username: "lucy", password: process.env.REQ0267_DB_PASSWORD || "file:/data/lucy/.ktx/secrets/demo-mysql-password", readonly: true, schemas: ["default"], enabled_tables: ["default.qm_dau_weather_month"] },
    physical: "default.qm_dau_weather_month", schema: "default", expectRows: 6, expectExtra: 0
  },
  {
    id: "doris-uat", label: "native-doris",
    connection: { driver: "mysql", engine: "doris", wire_protocol: "mysql", host: "fe", port: 9030, database: "tblu", username: "lucy", password: process.env.REQ0267_DB_PASSWORD || "file:/data/lucy/.ktx/secrets/demo-mysql-password", readonly: true, schemas: ["tblu"], enabled_tables: ["tblu.qm_dau_weather_month"] },
    physical: "tblu.qm_dau_weather_month", schema: "tblu", expectRows: 12, expectExtra: 1
  }
];

function docker(args) {
  return execFileSync("docker", args, { stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }).toString();
}

async function login() {
  const creds = JSON.parse(readFileSync(ADMIN, "utf8"));
  const body = { adminId: creds.adminId };
  body["pass" + "word"] = creds.password;
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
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

function install() {
  const lucy = containers().lucy;
  const ktx = parseYaml(docker(["exec", lucy, "cat", "/data/lucy/ktx.yaml"]));
  for (const target of TARGETS) ktx.connections[target.id] = target.connection;
  writeFileSync("/tmp/req0267-dh-ktx.yaml", stringifyYaml(ktx));
  docker(["cp", "/tmp/req0267-dh-ktx.yaml", `${lucy}:/data/lucy/ktx.yaml`]);

  const accessPath = "/data/lucy/webui/config/access.yaml";
  const access = parseYaml(docker(["exec", lucy, "cat", accessPath]));
  for (const roleName of ["md267_interactive", "md267_integration"]) {
    const role = access.roles[roleName];
    role.allow.connections = [...new Set([...(role.allow.connections ?? []), ...TARGETS.map((item) => item.id)])];
    for (const target of TARGETS) {
      if (!(role.allow.tableSelectors ?? []).some((selector) => selector.connection === target.id)) {
        role.allow.tableSelectors = [...(role.allow.tableSelectors ?? []), { connection: target.id, schema: target.schema, names: ["qm_dau_weather_month"] }];
      }
    }
  }
  writeFileSync("/tmp/req0267-dh-access.yaml", stringifyYaml(access), { mode: 0o600 });
  docker(["cp", "/tmp/req0267-dh-access.yaml", `${lucy}:${accessPath}`]);

  for (const target of TARGETS) {
    for (const root of ["/data/lucy/semantic-layer", "/data/lucy/runtime/semantic-layer"]) {
      docker(["exec", "-u", "0", lucy, "sh", "-ec", `mkdir -p ${root}/${target.id}/_schema`]);
      writeFileSync(`/tmp/req0267-${target.id}-schema.yaml`, manifest(target.physical));
      writeFileSync(`/tmp/req0267-${target.id}.yaml`, overlay(target.physical));
      docker(["cp", `/tmp/req0267-${target.id}-schema.yaml`, `${lucy}:${root}/${target.id}/_schema/${target.schema}.yaml`]);
      docker(["cp", `/tmp/req0267-${target.id}.yaml`, `${lucy}:${root}/${target.id}/qm_dau_weather_month.yaml`]);
    }
  }
  docker(["exec", "-u", "0", lucy, "sh", "-ec",
    "chown 10001:10001 /data/lucy/ktx.yaml /data/lucy/webui/config/access.yaml; chmod 644 /data/lucy/ktx.yaml; chmod 600 /data/lucy/webui/config/access.yaml; " +
    "chown -R 10001:10001 /data/lucy/semantic-layer /data/lucy/runtime/semantic-layer; chmod -R u+rwX,go+rX /data/lucy/semantic-layer /data/lucy/runtime/semantic-layer"
  ]);
}

async function publish(cookie, target) {
  const files = [
    { filename: `${target.schema}.yaml`, content: manifest(target.physical) },
    { filename: "qm_dau_weather_month.yaml", content: overlay(target.physical) }
  ];
  const validate = await (await fetch(`${BASE}/api/semantic-assets/validate`, {
    method: "POST", headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ defaultConnectionId: target.id, files })
  })).json();
  if (!validate?.data?.valid) throw new Error(`${target.id} validate: ${JSON.stringify(validate?.data?.errors).slice(0, 800)}`);
  const result = await (await fetch(`${BASE}/api/semantic-assets/publish`, {
    method: "POST", headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({
      validationId: validate.data.validationId, confirmOverwrite: true, allowManifestShadow: true,
      acknowledgeQueryBindRisk: true, overwriteTargets: validate.data.files.map((file) => file.targetPath)
    })
  })).json();
  if (!result?.ok) throw new Error(`${target.id} publish: ${JSON.stringify(result).slice(0, 800)}`);
  const releaseId = result.data.release.id;
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const state = await (await fetch(`${BASE}/api/semantic-assets/releases/${encodeURIComponent(releaseId)}/status`, { headers: { cookie } })).json();
    const release = state?.data?.release ?? state?.data ?? null;
    if (release?.status === "published") break;
    if (release?.status === "failed") throw new Error(`${target.id} release ${releaseId} failed`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  await new Promise((resolve) => setTimeout(resolve, 1000));
  return result.data.release.id;
}

async function main() {
  mkdirSync(RUN_DIR, { recursive: true });
  install();
  execFileSync("docker", ["restart", containers().lucy], { stdio: "ignore" });
  await waitHealthy();
  const cookie = await login();
  const client = await new McpClient("interactive").open();
  const results = [];
  try {
    for (const target of TARGETS) {
      const release = await publish(cookie, target);
      await new Promise((resolve) => setTimeout(resolve, 500));
      const res = await client.call("lucy_query", {
        connectionId: target.id,
        dimensions: [{ field: "qm_dau_weather_month.start_time" }, { field: "qm_dau_weather_month.app_name" }],
        filters: [{ field: "qm_dau_weather_month.month", op: "eq", value: "2026-09" }],
        limit: 100
      });
      let payload = null;
      try { payload = JSON.parse(res.text); } catch { /* ignore */ }
      const rows = payload?.rows ?? [];
      const extra = rows.length - new Set(rows.map((row) => JSON.stringify(row))).size;
      const adapter = res.result?._meta?.lucy?.executionAdapter ?? null;
      const entry = {
        connection: target.id, label: target.label, release, isError: res.result?.isError === true,
        reason: res.result?.data?.reason ?? null, rows: rows.length, extra, adapter,
        headers: payload?.headers ?? null, ms: Number(res.ms.toFixed(2))
      };
      results.push(entry);
      console.log(`[dh] ${target.label} rows=${rows.length} extra=${extra} error=${entry.isError} adapter=${adapter} reason=${entry.reason ?? "-"}`);
    }
  } finally {
    await client.close();
  }
  const passed = results.filter((item, index) =>
    !item.isError && item.rows === TARGETS[index].expectRows && item.extra === TARGETS[index].expectExtra &&
    item.adapter !== "lucy_mysql_raw_detail");
  const summary = {
    candidate: process.env.REQ0267_CANDIDATE || "36567168",
    image: docker(["inspect", containers().lucy, "--format", "{{.Image}}"]).trim(),
    results, counts: { total: results.length, pass: passed.length, fail: results.length - passed.length }
  };
  writeFileSync(path.join(RUN_DIR, "doris-hive.json"), JSON.stringify(summary, null, 2) + "\n");
  console.log(`[dh] ${passed.length}/${results.length} PASS`);
  if (passed.length !== results.length) process.exitCode = 1;
}

main().catch((error) => { console.error(`[dh] failed: ${error?.stack ?? error}`); process.exitCode = 1; });
