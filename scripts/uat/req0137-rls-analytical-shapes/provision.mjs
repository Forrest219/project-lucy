#!/usr/bin/env node
/**
 * REQ-0137 UAT provisioning (isolated stack only).
 *
 * Steps (all through the public admin API):
 *   1. Owner bootstrap/login on the isolated Lucy WebUI.
 *   2. Create the Hive outlet connection `hive-hs2` (HS2, auth none), sync
 *      metadata, enable orders/dim_channel/orders_archive, import overlays.
 *   3. Publish field-exposure ledgers trimming `margin_secret` for the KTX
 *      sources orders / orders_archive (all four KTX connections).
 *
 * Env:
 *   LUCY_REQ0137_WEBUI   default http://127.0.0.1:55147
 *   LUCY_REQ0137_SKIP_HIVE=1  skip the Hive outlet provisioning arm
 *   LUCY_REQ0137_SKIP_LEDGER=1 skip exposure ledger publishing
 */
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const WEB = process.env.LUCY_REQ0137_WEBUI ?? "http://127.0.0.1:55147";
const BOOTSTRAP_FILE = process.env.LUCY_REQ0137_BOOTSTRAP_FILE
  ?? path.resolve("deploy/compose/secrets/webui-bootstrap-token");
const OWNER_ID = "req0137-owner";
const OWNER_PASSWORD = process.env.LUCY_REQ0137_OWNER_PASSWORD || "req0137-owner-password-1";
const HIVE_DB = "lucy_hive_uat";
const HIVE_CONN_ID = "hive-hs2";
const HIDE_COLUMN = "margin_secret";
const KTX_CONNECTIONS = [
  { id: "mysql-uat", schema: "lucy_uat" },
  { id: "pg-uat", schema: "public" },
  { id: "doris-uat", schema: "lucy_uat" },
  { id: "starrocks-uat", schema: "lucy_uat" }
];
const LEDGER_SOURCES = ["orders", "orders_archive"];

let cookie = "";

async function api(pathname, { method = "GET", body, headers = {} } = {}) {
  const response = await fetch(`${WEB}${pathname}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(120_000)
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return { status: response.status, ok: response.ok, json, text, headers: response.headers };
}

function cookieOf(headers) {
  const raw = headers.get("set-cookie");
  return raw ? raw.split(";")[0] : "";
}

async function waitForWebUi(timeoutMs = 180_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${WEB}/api/auth/status`, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return;
    } catch { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error(`WebUI did not answer /api/auth/status within ${timeoutMs} ms`);
}

async function ownerSession() {
  await waitForWebUi();
  const bootstrapToken = (await readFile(BOOTSTRAP_FILE, "utf8")).trim();
  const boot = await api("/api/auth/bootstrap", {
    method: "POST",
    headers: { "x-lucy-bootstrap-token": bootstrapToken },
    body: { adminId: OWNER_ID, displayName: "REQ-0137 UAT Owner", password: OWNER_PASSWORD }
  });
  if (boot.ok) { cookie = cookieOf(boot.headers); return "bootstrap"; }
  if ([403, 409].includes(boot.status)) {
    const login = await api("/api/auth/login", {
      method: "POST",
      body: { adminId: OWNER_ID, password: OWNER_PASSWORD }
    });
    if (login.ok) { cookie = cookieOf(login.headers); return "login"; }
    throw new Error(`owner login failed: ${login.status} ${login.text.slice(0, 200)}`);
  }
  throw new Error(`owner bootstrap failed: ${boot.status} ${boot.text.slice(0, 200)}`);
}

const HIVE_OVERLAYS = [
  ["orders", `name: ${HIVE_DB}_orders
grain:
  - id
column_overrides:
  - name: ${HIDE_COLUMN}
    visibility: hidden
measures:
  - name: total_sales
    expr: sum(sales)
  - name: total_profit
    expr: sum(profit)
  - name: total_amount
    expr: sum(amount)
  - name: order_count
    expr: count(distinct order_id)
`],
  ["dim_channel", `name: ${HIVE_DB}_dim_channel
grain:
  - channel
measures:
  - name: channel_count
    expr: count(channel)
`],
  ["orders_archive", `name: ${HIVE_DB}_orders_archive
grain:
  - archive_id
measures:
  - name: archive_amount
    expr: sum(amount)
  - name: archive_count
    expr: count(order_id)
`]
];

async function provisionHive() {
  const steps = [];
  const create = await api("/api/admin/hive/connections", {
    method: "POST",
    body: {
      connection: {
        id: HIVE_CONN_ID,
        host: "hs2",
        port: 10000,
        default_database: HIVE_DB,
        allowed_databases: [HIVE_DB],
        enabled_tables: [],
        transport: "tcp",
        auth: { kind: "none" }
      },
      dryRun: false
    }
  });
  steps.push({ step: "create-connection", status: create.status, ok: create.ok, detail: create.ok ? undefined : create.text.slice(0, 400) });

  const sync = await api(`/api/admin/hive/connections/${HIVE_CONN_ID}/sync-metadata`, {
    method: "POST",
    body: { database: HIVE_DB }
  });
  const tableNames = (sync.json?.data?.tables ?? []).map((t) => t.name ?? t.table ?? t);
  steps.push({ step: "sync-metadata", status: sync.status, ok: sync.ok, tables: tableNames, detail: sync.ok ? undefined : sync.text.slice(0, 400) });

  const enabled = await api(`/api/connections/${HIVE_CONN_ID}/enabled-tables`, {
    method: "PUT",
    body: { enabledTables: [`${HIVE_DB}.orders`, `${HIVE_DB}.dim_channel`, `${HIVE_DB}.orders_archive`], dryRun: false }
  });
  steps.push({ step: "enable-tables", status: enabled.status, ok: enabled.ok, detail: enabled.ok ? undefined : enabled.text.slice(0, 400) });

  const imports = [];
  for (const [table, yaml] of HIVE_OVERLAYS) {
    // Hive source names are `<database>_<table>` (hiveSourceName in source-closure.ts).
    const sourceName = `${HIVE_DB}_${table}`;
    const res = await api(`/api/sources/${HIVE_CONN_ID}/${HIVE_DB}/${sourceName}/import`, {
      method: "POST",
      body: { yaml, dryRun: false }
    });
    imports.push({ table: sourceName, status: res.status, ok: res.ok, detail: res.ok ? undefined : res.text.slice(0, 300) });
  }
  steps.push({ step: "import-overlays", imports });
  return steps;
}

function buildLedgerYaml(conn, schema, source) {
  return [
    "version: 1",
    "source:",
    `  connectionId: ${conn}`,
    `  schema: ${schema}`,
    `  sourceName: ${source}`,
    "excluded_columns:",
    `  - ${HIDE_COLUMN}`,
    `updated_at: ${new Date().toISOString()}`,
    ""
  ].join("\n");
}

async function waitForRelease(releaseId, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    const res = await api(`/api/semantic-assets/releases/${encodeURIComponent(releaseId)}/status`);
    const release = res.json?.data?.release ?? null;
    last = release;
    if (release) {
      const terminal = ["published", "failed", "rolled_back"].includes(release.status);
      if (terminal && (release.status !== "published" || release.activationStatus !== "unconfirmed")) return release;
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  return last;
}

async function publishLedger(conn, schema, source) {
  const content = buildLedgerYaml(conn, schema, source);
  const validated = await api("/api/semantic-assets/validate", {
    method: "POST",
    body: { defaultConnectionId: conn, files: [{ filename: `${source}.yaml`, content }] }
  });
  const vData = validated.json?.data;
  if (!validated.ok || !vData?.valid || !vData?.validationId) {
    return { conn, source, ok: false, phase: "validate", status: validated.status, detail: validated.text.slice(0, 400) };
  }
  const published = await api("/api/semantic-assets/publish", {
    method: "POST",
    body: { validationId: vData.validationId, confirmOverwrite: true }
  });
  if (!published.ok) {
    return { conn, source, ok: false, phase: "publish", status: published.status, detail: published.text.slice(0, 400) };
  }
  const releaseId = published.json?.data?.release?.id ?? published.json?.data?.releaseId ?? null;
  if (!releaseId) return { conn, source, ok: false, phase: "publish", detail: "no releaseId" };
  const terminal = await waitForRelease(releaseId);
  return {
    conn, source, ok: terminal?.status === "published" && terminal?.activationStatus === "confirmed",
    releaseId, releaseStatus: terminal?.status, activationStatus: terminal?.activationStatus
  };
}

async function main() {
  const surface = await ownerSession();
  const out = { web: WEB, owner: surface, hive: null, ledgers: [] };
  if (process.env.LUCY_REQ0137_SKIP_HIVE !== "1") {
    try { out.hive = await provisionHive(); }
    catch (error) { out.hive = [{ step: "error", detail: String(error) }]; }
  }
  if (process.env.LUCY_REQ0137_SKIP_LEDGER !== "1") {
    for (const conn of KTX_CONNECTIONS) {
      for (const source of LEDGER_SOURCES) {
        try { out.ledgers.push(await publishLedger(conn.id, conn.schema, source)); }
        catch (error) { out.ledgers.push({ conn: conn.id, source, ok: false, detail: String(error) }); }
      }
    }
  }
  const evidenceDir = process.env.LUCY_REQ0137_EVIDENCE_DIR ?? "/tmp/req0137-evidence";
  await mkdir(evidenceDir, { recursive: true });
  await writeFile(path.join(evidenceDir, "provision.json"), JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
  const ledgerFailures = out.ledgers.filter((l) => !l.ok);
  if (ledgerFailures.length) process.exitCode = 2;
}

main().catch((error) => { console.error(error); process.exit(1); });
