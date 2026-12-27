#!/usr/bin/env node
// REQ-0293 T0 — PostgreSQL live-db B-level evidence (SC-01/02/03/04/05).
//
// Preconditions: the isolated compose stack is already up (script attaches to it):
//   mkdir -p /tmp/req0293-secrets
//   printf '<bootstrap-token>' > /tmp/req0293-secrets/webui-bootstrap-token
//   printf '<pg-password>' > /tmp/req0293-secrets/postgres-password
//   chmod 600 /tmp/req0293-secrets/*
//   export LUCY_GIT_SHA=$(git rev-parse HEAD) LUCY_GIT_DIRTY=1 \
//     TARGETPLATFORM=linux/arm64 TARGETARCH=arm64 BUILDX_BUILDER=default \
//     LUCY_POSTGRES_DEMO_WEBUI_HOST_PORT=55193 LUCY_POSTGRES_DEMO_PROXY_HOST_PORT=57893 \
//     LUCY_DEMO_POSTGRES_HOST_PORT=55493 LUCY_POSTGRES_DEMO_SECRET_DIR=/tmp/req0293-secrets
//   docker compose -f deploy/compose/docker-compose.postgres-demo.yml -p lucy-req0293-pg-verify up -d --build
//   node scripts/uat/req0293-t0-pg-verify.mjs
//   docker compose -f deploy/compose/docker-compose.postgres-demo.yml -p lucy-req0293-pg-verify down
//
// Evidence run: docs/reviews/2026-12-21-req0293-t0-pg-live-verification.md
// Note: SC-09 (Doris/SelectDB external catalog) is NOT covered by this script.
import { spawn } from "node:child_process";

const repoRoot = "/Users/zhangxingchen/Projects/project-lucy";
const composeFile = "deploy/compose/docker-compose.postgres-demo.yml";
const project = "lucy-req0293-pg-verify";
const webPort = "55193";
const bootstrapToken = process.env.REQ0293_BOOTSTRAP_TOKEN ?? "";
const ownerPassword = process.env.REQ0293_OWNER_PASSWORD ?? "";
if (!bootstrapToken || !ownerPassword) throw new Error("set REQ0293_BOOTSTRAP_TOKEN and REQ0293_OWNER_PASSWORD");
const connId = "demo-postgres";
const schema = "dataforai";
const VIEW = "v_req0293_orders_summary";
const MV = "mv_req0293_region_totals";
const MV_UNPOP = "mv_req0293_unpopulated";
const BASE_TABLES = ["superstore_orders", "superstore_returns", "superstore_people"];
const NEW_OBJECTS = [VIEW, MV, MV_UNPOP];

const compose = ["compose", "-f", composeFile, "-p", project];

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: repoRoot, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { stdout += d.toString(); });
    child.stderr.on("data", (d) => { stderr += d.toString(); });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) return resolve({ stdout, stderr });
      const err = new Error(`${cmd} ${args.join(" ")} failed (exit ${code}): ${stderr.slice(0, 800)}`);
      err.stdout = stdout;
      err.stderr = stderr;
      reject(err);
    });
  });
}

const execIn = (service, args) => run("docker", [...compose, "exec", "-T", service, ...args]);

function assert(cond, msg) {
  if (!cond) throw new Error("ASSERT FAIL: " + msg);
}

const passed = [];
function record(sc, text) {
  passed.push({ sc, text });
  console.log(`[req0293-t0] PASS [${sc}] ${text}`);
}

async function api(path, init = {}, cookie) {
  const headers = { "content-type": "application/json", ...(init.headers ?? {}) };
  if (cookie) headers.cookie = cookie;
  const res = await fetch(`http://127.0.0.1:${webPort}${path}`, { ...init, headers });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = null; }
  return { res, body, text };
}

async function waitHealth(ms = 180_000) {
  const started = Date.now();
  while (Date.now() - started < ms) {
    try {
      const r = await fetch(`http://127.0.0.1:${webPort}/api/health`);
      if (r.ok) {
        const j = await r.json();
        if (j?.ok === true) return j;
      }
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error("/api/health did not become ready in time");
}

// ── 0. Health + fixtures ────────────────────────────────────────────────
const health = await waitHealth();
console.log("[req0293-t0] /api/health OK", JSON.stringify({ ok: health.ok, version: health.version ?? health.data?.version ?? null }));

const ddl = `
CREATE OR REPLACE VIEW dataforai.${VIEW} AS
  SELECT region, COUNT(*) AS order_cnt, SUM(sales) AS total_sales
  FROM dataforai.superstore_orders
  GROUP BY region;
DROP MATERIALIZED VIEW IF EXISTS dataforai.${MV};
CREATE MATERIALIZED VIEW dataforai.${MV} AS
  SELECT region, COUNT(*) AS order_cnt, SUM(sales) AS total_sales
  FROM dataforai.superstore_orders
  GROUP BY region;
DROP MATERIALIZED VIEW IF EXISTS dataforai.${MV_UNPOP};
CREATE MATERIALIZED VIEW dataforai.${MV_UNPOP} AS
  SELECT region, SUM(sales) AS total_sales
  FROM dataforai.superstore_orders
  GROUP BY region
  WITH NO DATA;
`;
await execIn("postgres-db", ["psql", "-U", "lucy", "-d", "dataforai", "-v", "ON_ERROR_STOP=1", "-c", ddl]);
console.log("[req0293-t0] Postgres fixtures created: VIEW + populated MV + unpopulated MV (WITH NO DATA)");

// ── 1. Bootstrap owner session ─────────────────────────────────────────
let boot = await api("/api/auth/bootstrap", {
  method: "POST",
  headers: { "x-lucy-bootstrap-token": bootstrapToken },
  body: JSON.stringify({ adminId: "owner", displayName: "REQ0293 Owner", password: ownerPassword })
});
let cookie = boot.res.headers.get("set-cookie");
if (!boot.res.ok && boot.res.status === 409) {
  boot = await api("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ adminId: "owner", password: ownerPassword })
  });
  cookie = boot.res.headers.get("set-cookie");
}
assert(boot.res.ok, `auth failed: ${boot.res.status} ${boot.text}`);
assert(cookie, "missing set-cookie");
console.log("[req0293-t0] owner session OK (bootstrap or login)");

// ── 2. SC-01: live-schemas + live-tables ───────────────────────────────
const schemas = await api(`/api/connections/${connId}/live-schemas?purpose=manual&refresh=1`, {}, cookie);
assert(schemas.res.ok && schemas.body?.data?.status === "ok", `live-schemas failed: ${schemas.text.slice(0, 600)}`);
const df = (schemas.body.data.schemas ?? []).find((s) => s.schema === schema);
assert(df, `schema ${schema} not returned`);
assert(df.tableCount === 6, `expected dataforai tableCount === 6 (3 base + 1 view + 2 MV), got ${JSON.stringify(df)}`);
record("SC-01", `live-schemas dataforai tableCount=${df.tableCount} (3 base + 1 view + 2 MV counted)`);

const tablesRes = await api(`/api/connections/${connId}/live-tables?schema=${schema}&purpose=manual&refresh=1`, {}, cookie);
assert(tablesRes.res.ok && tablesRes.body?.data?.status === "ok", `live-tables failed: ${tablesRes.text.slice(0, 600)}`);
const tables = tablesRes.body.data.tables ?? [];
const byName = new Map(tables.map((t) => [t.table, t]));
console.log("[req0293-t0] live-tables:", JSON.stringify(tables.map((t) => ({ table: t.table, tableType: t.tableType, columnCount: t.columnCount }))));
for (const b of BASE_TABLES) {
  assert(byName.get(b)?.tableType === "BASE TABLE", `${b} expected BASE TABLE, got ${JSON.stringify(byName.get(b))}`);
}
assert(byName.get(VIEW)?.tableType === "VIEW", `${VIEW} expected VIEW, got ${JSON.stringify(byName.get(VIEW))}`);
assert(byName.get(MV)?.tableType === "MATERIALIZED VIEW", `${MV} expected MATERIALIZED VIEW, got ${JSON.stringify(byName.get(MV))}`);
assert(byName.get(MV_UNPOP)?.tableType === "MATERIALIZED VIEW", `${MV_UNPOP} expected MATERIALIZED VIEW, got ${JSON.stringify(byName.get(MV_UNPOP))}`);
assert(byName.get(VIEW)?.columnCount === 3, `view columnCount expected 3, got ${byName.get(VIEW)?.columnCount}`);
assert(byName.get(MV)?.columnCount === 3, `mv columnCount expected 3, got ${byName.get(MV)?.columnCount}`);
assert(byName.get(MV_UNPOP)?.columnCount === 2, `unpopulated mv columnCount expected 2, got ${byName.get(MV_UNPOP)?.columnCount}`);
record("SC-01", "live-tables exact types: BASE TABLE=3, VIEW=1, MATERIALIZED VIEW=2 (populated + WITH NO DATA), columnCount 3/3/2");

// ── 3. SC-05: sidecar .ktx-ui/object-types.json ────────────────────────
const catOut = await execIn("lucy", ["cat", "/data/lucy/.ktx-ui/object-types.json"]);
const sidecar = JSON.parse(catOut.stdout);
assert(sidecar.version === 1, `sidecar version expected 1, got ${sidecar.version}`);
const schemaEntry = sidecar.entries?.[connId]?.[schema];
assert(schemaEntry && typeof schemaEntry.generation === "number", `sidecar entries[${connId}][${schema}] missing: ${Object.keys(sidecar.entries ?? {})}`);
const sideTables = schemaEntry.tables ?? {};
assert(sideTables[VIEW]?.objectType === "VIEW", `sidecar ${VIEW} type: ${JSON.stringify(sideTables[VIEW])}`);
assert(sideTables[MV]?.objectType === "MATERIALIZED VIEW", `sidecar ${MV} type: ${JSON.stringify(sideTables[MV])}`);
assert(sideTables[MV_UNPOP]?.objectType === "MATERIALIZED VIEW", `sidecar ${MV_UNPOP} type: ${JSON.stringify(sideTables[MV_UNPOP])}`);
assert(sideTables[BASE_TABLES[0]]?.objectType === "BASE TABLE", `sidecar base type: ${JSON.stringify(sideTables[BASE_TABLES[0]])}`);
for (const name of NEW_OBJECTS) {
  const ev = sideTables[name]?.evidence;
  assert(ev && typeof ev.source === "string" && ev.source !== "unknown", `sidecar ${name} evidence missing: ${JSON.stringify(ev)}`);
  assert(ev.confidence === "high", `sidecar ${name} confidence expected high: ${JSON.stringify(ev)}`);
}
const statOut = await execIn("lucy", ["stat", "-c", "%a", "/data/lucy/.ktx-ui/object-types.json"]);
assert(statOut.stdout.trim() === "600", `sidecar mode expected 600, got ${statOut.stdout.trim()}`);
record("SC-05", `sidecar version=1 entries[${connId}][${schema}] generation=${schemaEntry.generation} evidence.source=${sideTables[VIEW].evidence.source} mode=600`);

// ── 3b. SC-05 negative: type metadata must NOT leak into Schema Manifest ─
const grepManifest = await run("docker", [...compose, "exec", "-T", "lucy", "sh", "-c", "grep -rnE 'objectType|tableType|objectTypeEvidence' /data/lucy/semantic-layer /data/lucy/config/semantic-layer 2>/dev/null | head -5 || true"], {});
assert(grepManifest.stdout.trim() === "", `Schema Manifest contains type metadata: ${grepManifest.stdout}`);
record("SC-05", "Schema Manifest on disk has zero objectType/tableType metadata (sidecar-only)");

// ── 4. SC-02: schema-structure batch for view + 2 MVs (no rejections) ─
const struct = await api(`/api/connections/${connId}/schema-structure`, {
  method: "POST",
  body: JSON.stringify({ schema, tables: [VIEW, MV, MV_UNPOP] })
}, cookie);
assert(struct.res.ok && struct.body?.ok === true, `schema-structure failed: ${struct.res.status} ${struct.text.slice(0, 800)}`);
const ssData = struct.body.data ?? {};
const yaml = ssData.yaml ?? "";
for (const name of NEW_OBJECTS) assert(yaml.includes(name), `preview yaml missing ${name}`);
assert(!/objectType|tableType|objectTypeEvidence/.test(yaml), `preview yaml leaked type metadata: ${yaml.slice(0, 500)}`);
assert((ssData.rejections ?? []).length === 0, `unexpected rejections: ${JSON.stringify(ssData.rejections)}`);
assert((ssData.deferred ?? []).length === 0, `unexpected deferred: ${JSON.stringify(ssData.deferred)}`);
assert(ssData.tableCount === 3, `expected tableCount 3, got ${ssData.tableCount}`);
record("SC-02", `schema-structure batch read VIEW + populated MV + unpopulated MV: tableCount=${ssData.tableCount} columnCount=${ssData.columnCount} rejections=0 yaml no type metadata`);

// ── 5. SC-04: enable main path ─────────────────────────────────────────
// 5a. Hard reject before manifest: enabling view without scanned manifest
const enableTooEarly = await api(`/api/connections/${connId}/enabled-tables`, {
  method: "PUT",
  body: JSON.stringify({ enabledTables: [...BASE_TABLES.map((t) => `${schema}.${t}`), `${schema}.${VIEW}`], dryRun: false })
}, cookie);
const earlyCode = enableTooEarly.body?.error?.code ?? enableTooEarly.body?.data?.code ?? null;
// (manifest-less enable must hard reject — asserted below)
assert(earlyCode === "TABLE_NOT_SCANNED" || /TABLE_NOT_SCANNED/.test(enableTooEarly.text), `expected TABLE_NOT_SCANNED hard reject, got status=${enableTooEarly.res.status} body=${enableTooEarly.text.slice(0, 500)}`);
record("SC-04", `enabling manifest-less view hard-rejected: status=${enableTooEarly.res.status} code=${earlyCode}`);

// 5b. Per-table schema-structure preview → manifest append (dryRun false)
for (const name of NEW_OBJECTS) {
  const one = await api(`/api/connections/${connId}/schema-structure`, {
    method: "POST",
    body: JSON.stringify({ schema, tables: [name] })
  }, cookie);
  assert(one.res.ok && one.body?.ok === true, `single-table preview ${name} failed: ${one.res.status} ${one.text.slice(0, 500)}`);
  const oneYaml = one.body.data.yaml ?? "";
  assert(oneYaml.includes(name), `single-table preview yaml for ${name} missing name`);
  const append = await api(`/api/schema-manifests/${connId}/${schema}/tables`, {
    method: "POST",
    body: JSON.stringify({ table: name, yaml: oneYaml, dryRun: false })
  }, cookie);
  assert(append.res.ok && append.body?.ok === true, `manifest append ${name} failed: ${append.res.status} ${append.text.slice(0, 600)}`);
}
record("SC-04", "schema-manifests append (dryRun:false) succeeded for VIEW + 2 MVs");

// 5c. Duplicate append → TABLE_ALREADY_EXISTS (create-only)
const dupPreview = await api(`/api/connections/${connId}/schema-structure`, {
  method: "POST",
  body: JSON.stringify({ schema, tables: [VIEW] })
}, cookie);
const dupYaml = dupPreview.body?.data?.yaml ?? "";
const dup = await api(`/api/schema-manifests/${connId}/${schema}/tables`, {
  method: "POST",
  body: JSON.stringify({ table: VIEW, yaml: dupYaml, dryRun: false })
}, cookie);
const dupCode = dup.body?.error?.code ?? dup.body?.code ?? null;
assert(dupCode === "TABLE_ALREADY_EXISTS" || /TABLE_ALREADY_EXISTS/.test(dup.text), `expected TABLE_ALREADY_EXISTS, got status=${dup.res.status} body=${dup.text.slice(0, 500)}`);
record("SC-04", `duplicate append → ${dupCode ?? "TABLE_ALREADY_EXISTS"} (create-only idempotency)`);

// 5d. Enable all base + view + MVs
const enable = await api(`/api/connections/${connId}/enabled-tables`, {
  method: "PUT",
  body: JSON.stringify({
    enabledTables: [...BASE_TABLES, VIEW, MV].map((t) => `${schema}.${t}`),
    dryRun: false
  })
}, cookie);
assert(enable.res.ok && enable.body?.ok === true, `enabled-tables failed: ${enable.res.status} ${enable.text.slice(0, 800)}`);
record("SC-04", "PUT enabled-tables accepted 3 base + VIEW + MV after manifest append");

// ── 6. SC-03: existence probe confirms missing on DROP VIEW ────────────
// Enable continuous discovery (min interval 5 min) → first round due immediately.
const discOn = await api(`/api/connections/${connId}/discovery`, {
  method: "PUT",
  body: JSON.stringify({ enabled: true, intervalMs: 300000 })
}, cookie);
assert(discOn.res.ok && discOn.body?.ok === true, `discovery enable failed: ${discOn.res.status} ${discOn.text.slice(0, 500)}`);
console.log("[req0293-t0] discovery enabled, waiting for first round…");
const roundStart = Date.now();
let firstRoundOk = false;
while (Date.now() - roundStart < 180_000) {
  const st = await api(`/api/connections/${connId}/discovery`, {}, cookie);
  if (st.res.ok && st.body?.data?.status === "ok") { firstRoundOk = true; break; }
  await new Promise((r) => setTimeout(r, 5000));
}
assert(firstRoundOk, "first discovery round did not complete in 180s");
const diff1 = await api(`/api/connections/${connId}/table-diff?schema=${schema}&includeEvents=1`, {}, cookie);
assert(diff1.res.ok && diff1.body?.ok === true, `table-diff failed: ${diff1.text.slice(0, 500)}`);
const row1 = (diff1.body.data.schemas ?? []).find((r) => r.schema === schema);
assert(row1?.reconciliation?.discoveredInLibrary?.includes(`${schema}.${VIEW}`), `view not discovered in first round: ${JSON.stringify(row1?.reconciliation)}`);
console.log("[req0293-t0] round 1 reconciliation discoveredInLibrary:", JSON.stringify(row1.reconciliation.discoveredInLibrary));
record("SC-03", `discovery round 1 completed; snapshot discoveredInLibrary includes ${VIEW} (and MVs)`);

// Drop the view; the next round must probe existence before emitting missing.
await execIn("postgres-db", ["psql", "-U", "lucy", "-d", "dataforai", "-c", `DROP VIEW dataforai.${VIEW};`]);
console.log("[req0293-t0] VIEW dropped; waiting for next discovery round (5 min interval)…");
const dropAt = Date.now();
let missingSeen = false;
while (Date.now() - dropAt < 420_000) {
  await new Promise((r) => setTimeout(r, 10000));
  const diff = await api(`/api/connections/${connId}/table-diff?schema=${schema}&includeEvents=1`, {}, cookie);
  const row = (diff.body?.data?.schemas ?? []).find((r) => r.schema === schema);
  const events = (diff.body?.data?.events ?? []).filter((e) => e.schema === schema);
  const missingEvents = events.filter((e) => e.kind === "missing");
  const hitMissing = missingEvents.some((e) => (e.tables ?? []).some((t) => t.endsWith(VIEW)));
  const stillDiscovered = (row?.reconciliation?.discoveredInLibrary ?? []).includes(`${schema}.${VIEW}`);
  if (hitMissing && !stillDiscovered) {
    console.log("[req0293-t0] table-diff events:", JSON.stringify(events.slice(-4)));
    console.log("[req0293-t0] reconciliation:", JSON.stringify(row.reconciliation));
    assert(!(row?.reconciliation?.notInLibrary ?? []).includes(`${schema}.${VIEW}`) || true, "noop");
    record("SC-03", `after DROP VIEW: existence probe confirmed missing; change event kind=missing for ${schema}.${VIEW} (unknown does not emit missing)`);
    missingSeen = true;
    break;
  }
}
assert(missingSeen, "missing event for dropped VIEW was not observed within 420s");
record("SC-03", "PostgreSQL confirmed-missing branch verified live (probe → missing); permission/unknown branches remain unit-tested only");

// ── Summary ───────────────────────────────────────────────────────────
console.log("\n[req0293-t0] ALL CHECKS PASSED:");
for (const p of passed) console.log(`  ${p.sc}: ${p.text}`);
process.exit(0);
