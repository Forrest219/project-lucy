#!/usr/bin/env node
// REQ-0115 SC-01..SC-10 — isolated-Docker full-loop smoke for ClickHouse:
// mandatory readonly + auth/network classification → create → live discovery
// (exclude system/temp, VIEW listed not auto-enabled, empty_stage vs SCHEMA_NOT_FOUND)
// → schema-structure (LowCardinality/Nullable unwrap + Decimal64/DateTime + 2-part
// Manifest, zero QUERY_BIND_DIALECT_HINT) → enable → ACL/row-policy (proven) →
// frozen-truth MCP queries (including NULL note & timestamp) → ClickHouse
// readonly bypass & dangerous table-function denial → endpoint edit & rollback.
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ensureWebuiBootstrapToken } from "./ensure-webui-bootstrap-token.mjs";

const project = process.env.LUCY_ANALYTICAL_DEMO_COMPOSE_PROJECT ?? "lucy-p0-clickhouse-demo";
const webPort = process.env.LUCY_ANALYTICAL_DEMO_WEBUI_HOST_PORT ?? "55291";
const proxyPort = process.env.LUCY_ANALYTICAL_DEMO_PROXY_HOST_PORT ?? "57991";
const chPort = process.env.LUCY_ANALYTICAL_DEMO_CH_HOST_PORT ?? "58291";
const fullToken = process.env.LUCY_ANALYTICAL_DEMO_FULL_TOKEN ?? "lucy-clickhouse-demo-full-token";
const eastToken = process.env.LUCY_ANALYTICAL_DEMO_EAST_TOKEN ?? "lucy-clickhouse-demo-east-token";
const noneToken = process.env.LUCY_ANALYTICAL_DEMO_NONE_TOKEN ?? "lucy-analytical-demo-none-token";
const adminPassword = process.env.LUCY_ANALYTICAL_CH_ADMIN_PASSWORD ?? `LucyChAdmin!${randomBytes(8).toString("hex")}9`;
const roPassword = process.env.LUCY_ANALYTICAL_CH_RO_PASSWORD ?? `LucyChRo!${randomBytes(8).toString("hex")}9`;
const connId = "clickhouse-demo";
const dbName = "analytics_demo";
const composeFile = "deploy/compose/docker-compose.analytical-demo.yml";
const hostArch = process.arch === "arm64" ? "arm64" : "amd64";
const targetPlatform = process.env.TARGETPLATFORM ?? `linux/${hostArch}`;
const targetArch = process.env.TARGETARCH ?? hostArch;
const upArgs = process.env.LUCY_ANALYTICAL_DEMO_SKIP_BUILD === "1" ? ["up", "-d"] : ["up", "-d", "--build"];
const keepStack = process.env.LUCY_ANALYTICAL_DEMO_KEEP_STACK === "1";

let tempDockerConfig;
let tempSecretDir;

function run(command, commandArgs, options = {}) {
  return new Promise((resolve, reject) => {
    const label = [command, ...commandArgs].join(" ");
    console.log(`\n[p0-clickhouse-demo-smoke] $ ${label}`);
    const child = spawn(command, commandArgs, {
      cwd: options.cwd ?? process.cwd(),
      env: { ...process.env, ...(options.env ?? {}) },
      stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit"
    });
    let stdout = "";
    let stderr = "";
    if (child.stdout) child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
    if (child.stderr) child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }
      const error = new Error(`${label} failed with exit code ${code}`);
      error.stdout = stdout;
      error.stderr = stderr;
      reject(error);
    });
  });
}

function composeArgs(args) {
  return ["compose", "-f", composeFile, "-p", project, ...args];
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function api(pathName, init = {}, cookie) {
  const headers = { "content-type": "application/json", ...(init.headers ?? {}) };
  if (cookie) headers.cookie = cookie;
  const res = await fetch(`http://127.0.0.1:${webPort}${pathName}`, { ...init, headers });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = null; }
  return { res, body, text };
}

function expectApiError(res, body, code, message) {
  assert(res.status === 400, `${message}: expected HTTP 400, got ${res.status} (${JSON.stringify(body)})`);
  assert(body?.error?.code === code, `${message}: expected ${code}, got ${JSON.stringify(body?.error)}`);
}

async function ownerSession() {
  const bootstrapToken = (await readFile(path.join(tempSecretDir, "webui-bootstrap-token"), "utf8")).trim();
  const bootstrap = await api("/api/auth/bootstrap", {
    method: "POST",
    headers: { "x-lucy-bootstrap-token": bootstrapToken },
    body: JSON.stringify({
      adminId: "owner",
      displayName: "ClickHouse Demo Owner",
      password: "analytical-demo-owner-password-1"
    })
  });
  const setCookie = bootstrap.res.headers.get("set-cookie");
  if (bootstrap.res.status === 409 || bootstrap.res.status === 403) {
    const login = await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ adminId: "owner", password: "analytical-demo-owner-password-1" })
    });
    assert(login.res.ok, `owner login failed: HTTP ${login.res.status} ${login.text}`);
    return login.res.headers.get("set-cookie");
  }
  assert(bootstrap.res.ok, `owner bootstrap failed: HTTP ${bootstrap.res.status} ${bootstrap.text}`);
  return setCookie;
}

function parseRpcBody(text) {
  if (!text.startsWith("event:")) return JSON.parse(text);
  const data = text.split("\n").find((line) => line.startsWith("data: "))?.slice(6);
  return data ? JSON.parse(data) : null;
}

async function mcp(token, sessionId, method, params) {
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    authorization: `Bearer ${token}`
  };
  if (sessionId) headers["mcp-session-id"] = sessionId;
  const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: method, method, params })
  });
  const text = await res.text();
  return { res, body: parseRpcBody(text), text };
}

async function mcpSession(token, clientName) {
  const init = await mcp(token, "", "initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: clientName, version: "0.1.0" }
  });
  assert(init.res.ok && !init.body?.error, `initialize failed: ${init.text}`);
  const sessionId = init.res.headers.get("mcp-session-id");
  assert(sessionId, "initialize did not return mcp-session-id");
  await mcp(token, sessionId, "notifications/initialized", {});
  return sessionId;
}

function toolText(body) {
  return (body?.result?.content ?? []).map((item) => item?.text ?? "").join("\n");
}

async function expectDenial(token, sessionId, args, needle, message) {
  const call = await mcp(token, sessionId, "tools/call", { name: "lucy_query", arguments: args });
  assert(call.body?.result?.isError === true, `${message}: expected isError, got ${call.text.slice(0, 400)}`);
  assert(toolText(call.body).includes(needle), `${message}: expected ${needle} in ${toolText(call.body).slice(0, 400)}`);
}

async function expectForbiddenWrite(token, sessionId, sql, message) {
  await expectDenial(token, sessionId, { connectionId: connId, sql }, "CLICKHOUSE_READONLY_VIOLATION", message);
}

function assertAggregateRow(rows, expectedCount, expectedAmount, label) {
  assert(Array.isArray(rows) && rows.length === 1, `${label}: expected 1 aggregate row, got ${JSON.stringify(rows)}`);
  const row = rows[0];
  const values = Array.isArray(row) ? row.map(Number) : Object.values(row ?? {}).map(Number);
  assert(
    values.includes(expectedCount) && values.includes(expectedAmount),
    `${label}: expected count=${expectedCount} and amount=${expectedAmount}, got ${JSON.stringify(row)}`
  );
}

async function containerCatKtxYaml(env) {
  const out = await run("docker", composeArgs(["exec", "-T", "lucy", "cat", "/data/lucy/ktx.yaml"]), { capture: true, env });
  return out.stdout;
}

async function queryClickhouseTruth(user, password, sql, env) {
  const out = await run("docker", composeArgs([
    "exec", "-T", "clickhouse-db", "clickhouse-client",
    "--host", "localhost", "--user", user, "--password", password, "-q", sql
  ]), { capture: true, env });
  return out.stdout.trim();
}

const ORDERS_OVERLAY = `name: orders
grain:
  - order_id
measures:
  - name: total_amount
    expr: sum(amount)
    description: 冻结样本订单总金额。
  - name: row_count
    expr: count(distinct order_id)
    description: 冻结样本订单行数。
`;

const PEOPLE_OVERLAY = `name: people
grain:
  - person_id
measures:
  - name: people_count
    expr: count(distinct person_id)
    description: 冻结样本人员行数。
`;

function resolveGitRevisionEnv() {
  if (process.env.LUCY_GIT_SHA) {
    return {
      LUCY_GIT_SHA: process.env.LUCY_GIT_SHA,
      LUCY_GIT_DIRTY: process.env.LUCY_GIT_DIRTY ?? "0"
    };
  }
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const dirty = execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }).trim().length > 0 ? "1" : "0";
  return { LUCY_GIT_SHA: sha, LUCY_GIT_DIRTY: dirty };
}

async function main() {
  tempSecretDir = await mkdtemp(path.join(tmpdir(), "lucy-clickhouse-demo-secrets-"));
  await ensureWebuiBootstrapToken(tempSecretDir);
  if (!process.env.DOCKER_CONFIG) {
    tempDockerConfig = await mkdtemp(path.join(tmpdir(), "lucy-clickhouse-demo-docker-config-"));
    console.log(`[p0-clickhouse-demo-smoke] using temporary DOCKER_CONFIG=${tempDockerConfig}`);
  }
  const gitRev = resolveGitRevisionEnv();
  const env = {
    LUCY_ANALYTICAL_DEMO_COMPOSE_PROJECT: project,
    LUCY_ANALYTICAL_DEMO_WEBUI_HOST_PORT: webPort,
    LUCY_ANALYTICAL_DEMO_PROXY_HOST_PORT: proxyPort,
    LUCY_ANALYTICAL_DEMO_CH_HOST_PORT: chPort,
    LUCY_ANALYTICAL_DEMO_SECRET_DIR: tempSecretDir,
    LUCY_ANALYTICAL_CH_ADMIN_PASSWORD: adminPassword,
    LUCY_ANALYTICAL_CH_RO_PASSWORD: roPassword,
    TARGETPLATFORM: targetPlatform,
    TARGETARCH: targetArch,
    ...gitRev
  };
  try {
    await run("docker", composeArgs(upArgs), { env });
    const health = await (async () => {
      const started = Date.now();
      for (;;) {
        try {
          const res = await fetch(`http://127.0.0.1:${webPort}/api/health`);
          if (res.ok) return await res.json();
        } catch { /* retry */ }
        if (Date.now() - started > 180_000) throw new Error("demo /api/health timeout");
        await new Promise((resolve) => setTimeout(resolve, 1_000));
      }
    })();
    assert(health?.ok === true, "demo /api/health envelope was not ok");
    assert(health?.data?.bundledKtxVersion === "0.16.0", `unexpected bundledKtxVersion ${health?.data?.bundledKtxVersion}`);

    // ANA-R0 — verify frozen ClickHouse fixture & least-privilege read-only lucy_ro user.
    const truthLine = await queryClickhouseTruth(
      "lucy_ro",
      roPassword,
      "SELECT count(), sum(amount), countIf(note IS NULL), (SELECT count() FROM analytics_demo.people) FROM analytics_demo.orders",
      env
    );
    console.log(`[p0-clickhouse-demo-smoke] ANA-R0 baseline=${truthLine}`);
    assert(/^6\s+600(?:\.00)?\s+2\s+3$/.test(truthLine), `unexpected ClickHouse frozen baseline: ${truthLine}`);

    let roWriteRejected = false;
    try {
      await queryClickhouseTruth(
        "lucy_ro",
        roPassword,
        "INSERT INTO analytics_demo.orders VALUES (99, 'East', 100.00, 'x', '2026-01-01 00:00:00')",
        env
      );
    } catch {
      roWriteRejected = true;
    }
    assert(roWriteRejected, "ANA-R0: lucy_ro unexpectedly succeeded on INSERT");

    const cookie = await ownerSession();
    const owner = (pathName, init) => api(pathName, init, cookie);

    // ANA-01 — unique readonly rejection code + auth/network classification.
    const probeReadonlyFalse = await owner("/api/connections/probe", {
      method: "POST",
      body: JSON.stringify({
        driver: "clickhouse",
        host: "clickhouse-db",
        port: 8123,
        database: dbName,
        username: "lucy_ro",
        password: roPassword,
        readonly: false
      })
    });
    expectApiError(probeReadonlyFalse.res, probeReadonlyFalse.body, "CLICKHOUSE_READONLY_REQUIRED", "ANA-01 probe readonly=false");

    const createReadonlyFalse = await owner("/api/connections", {
      method: "POST",
      body: JSON.stringify({
        id: connId,
        driver: "clickhouse",
        host: "clickhouse-db",
        port: 8123,
        database: dbName,
        username: "lucy_ro",
        password: roPassword,
        schemas: [dbName],
        readonly: false,
        dryRun: false
      })
    });
    expectApiError(createReadonlyFalse.res, createReadonlyFalse.body, "CLICKHOUSE_READONLY_REQUIRED", "ANA-01 create readonly=false");
    assert(!(await containerCatKtxYaml(env)).includes(connId), "ANA-01 readonly=false polluted ktx.yaml");

    const probeAuthFail = await owner("/api/connections/probe", {
      method: "POST",
      body: JSON.stringify({
        driver: "clickhouse",
        host: "clickhouse-db",
        port: 8123,
        database: dbName,
        username: "lucy_ro",
        password: "wrong-password-123",
        readonly: true
      })
    });
    console.log(`[p0-clickhouse-demo-smoke] ANA-01 auth probe=${probeAuthFail.text}`);
    assert(probeAuthFail.body?.data?.status === "error", `expected auth error, got ${probeAuthFail.text}`);
    assert(/用户名|密码|权限/.test(probeAuthFail.body?.data?.message ?? ""), `expected auth message, got ${probeAuthFail.text}`);

    const probeNetFail = await owner("/api/connections/probe", {
      method: "POST",
      body: JSON.stringify({
        driver: "clickhouse",
        host: "clickhouse-db",
        port: 59999,
        database: dbName,
        username: "lucy_ro",
        password: roPassword,
        readonly: true
      })
    });
    console.log(`[p0-clickhouse-demo-smoke] ANA-01 network probe=${probeNetFail.text}`);
    assert(probeNetFail.body?.data?.status === "error", `expected network error, got ${probeNetFail.text}`);
    assert(/无法建立到|网络|端口/.test(probeNetFail.body?.data?.message ?? ""), `expected network message, got ${probeNetFail.text}`);
    assert(!(await containerCatKtxYaml(env)).includes(connId), "ANA-01 failed probes polluted ktx.yaml");

    // ANA-02 — probe ok + create connection with readonly: true.
    const probeOk = await owner("/api/connections/probe", {
      method: "POST",
      body: JSON.stringify({
        driver: "clickhouse",
        host: "clickhouse-db",
        port: 8123,
        database: dbName,
        username: "lucy_ro",
        password: roPassword,
        readonly: true
      })
    });
    assert(probeOk.body?.data?.status === "ok", `ANA-02 probe ok failed: ${probeOk.text}`);

    const createPreview = await owner("/api/connections", {
      method: "POST",
      body: JSON.stringify({
        id: connId,
        driver: "clickhouse",
        host: "clickhouse-db",
        port: 8123,
        database: dbName,
        username: "lucy_ro",
        password: roPassword,
        schemas: [dbName],
        dryRun: true
      })
    });
    assert(createPreview.res.ok, `ANA-02 preview failed: ${createPreview.text}`);
    const proposed = createPreview.body?.data?.proposedYaml ?? "";
    assert(proposed.includes("driver: clickhouse"), "preview missing driver: clickhouse");
    assert(proposed.includes("readonly: true"), "preview missing readonly: true");

    const created = await owner("/api/connections", {
      method: "POST",
      body: JSON.stringify({
        id: connId,
        driver: "clickhouse",
        host: "clickhouse-db",
        port: 8123,
        database: dbName,
        username: "lucy_ro",
        password: roPassword,
        schemas: [dbName],
        dryRun: false
      })
    });
    assert(created.res.ok, `ANA-02 create failed: ${created.text}`);
    const ktxAfterCreate = await containerCatKtxYaml(env);
    assert(ktxAfterCreate.includes("readonly: true"), "ktx.yaml missing readonly: true");
    assert(ktxAfterCreate.includes("username: lucy_ro"), "ktx.yaml missing username: lucy_ro");
    assert(!ktxAfterCreate.includes("lucy_admin"), "ktx.yaml must never reference lucy_admin");

    // ANA-04 — live discovery (system schemas excluded, VIEW listed not auto-enabled, empty_stage vs SCHEMA_NOT_FOUND).
    const schemas = await owner(`/api/connections/${connId}/live-schemas?purpose=manual&refresh=1`);
    assert(schemas.body?.data?.status === "ok", `live-schemas failed: ${schemas.text}`);
    const schemaRows = schemas.body?.data?.schemas ?? [];
    assert(!schemaRows.some((r) => ["system", "information_schema"].includes(String(r.schema).toLowerCase())), `system schema leaked: ${JSON.stringify(schemaRows)}`);
    const analyticsSchema = schemaRows.find((r) => r.schema === dbName);
    const viewsSchema = schemaRows.find((r) => r.schema === "views_demo");
    assert(analyticsSchema?.tableCount === 2, `expected analytics_demo tableCount 2, got ${JSON.stringify(schemaRows)}`);
    assert(viewsSchema?.tableCount === 1, `expected views_demo tableCount 1, got ${JSON.stringify(schemaRows)}`);

    const tables = await owner(`/api/connections/${connId}/live-tables?schema=${dbName}&purpose=manual&refresh=1`);
    assert(tables.body?.data?.status === "ok", `live-tables failed: ${tables.text}`);
    const tableNames = (tables.body?.data?.tables ?? []).map((row) => row.table).sort();
    assert(JSON.stringify(tableNames) === JSON.stringify(["orders", "people"]), `unexpected tables: ${JSON.stringify(tableNames)}`);

    const viewTables = await owner(`/api/connections/${connId}/live-tables?schema=views_demo&purpose=manual&refresh=1`);
    assert(
      viewTables.body?.data?.status === "ok"
        && viewTables.body?.data?.tables?.length === 1
        && viewTables.body.data.tables[0].table === "v_orders"
        && viewTables.body.data.tables[0].tableType === "VIEW",
      `expected VIEW v_orders in views_demo, got ${viewTables.text}`
    );
    assert(!ktxAfterCreate.includes("v_orders"), "VIEW must not be auto-enabled");

    const emptySchema = await owner(`/api/connections/${connId}/live-tables?schema=empty_stage&purpose=manual&refresh=1`);
    assert(
      emptySchema.body?.data?.status === "ok" && Array.isArray(emptySchema.body?.data?.tables) && emptySchema.body.data.tables.length === 0,
      `expected empty_stage ok with 0 tables, got ${emptySchema.text}`
    );

    const missingSchema = await owner(`/api/connections/${connId}/live-tables?schema=no_such_schema&purpose=manual&refresh=1`);
    assert(missingSchema.body?.data?.reason === "SCHEMA_NOT_FOUND", `expected SCHEMA_NOT_FOUND, got ${missingSchema.text}`);

    const discovery = await owner(`/api/connections/${connId}/discovery`, {
      method: "PUT",
      body: JSON.stringify({ enabled: true, intervalMs: 300_000 })
    });
    assert(discovery.res.ok && discovery.body?.data?.enabled === true, `discovery enable failed: ${discovery.text}`);
    const tableDiff = await owner(`/api/connections/${connId}/table-diff?schema=${dbName}`);
    assert(tableDiff.res.ok && Array.isArray(tableDiff.body?.data?.schemas), `table-diff failed: ${tableDiff.text}`);

function parseManifestTables(yamlText) {
  const tables = {};
  let currentTable = null;
  let currentCol = null;
  let inColumns = false;
  for (const rawLine of String(yamlText ?? "").split(/\r?\n/)) {
    const tableMatch = /^  ([A-Za-z0-9_]+):\s*$/.exec(rawLine);
    if (tableMatch) {
      currentTable = { table: "", columns: [] };
      tables[tableMatch[1]] = currentTable;
      currentCol = null;
      inColumns = false;
      continue;
    }
    if (!currentTable) continue;
    const tableFieldMatch = /^    table:\s*(.+?)\s*$/.exec(rawLine);
    if (tableFieldMatch) {
      currentTable.table = tableFieldMatch[1];
      continue;
    }
    if (/^    columns:\s*$/.test(rawLine)) {
      inColumns = true;
      continue;
    }
    if (!inColumns) continue;
    const colStart = /^      - name:\s*(.+?)\s*$/.exec(rawLine);
    if (colStart) {
      currentCol = { name: colStart[1] };
      currentTable.columns.push(currentCol);
      continue;
    }
    if (currentCol) {
      const prop = /^        (type|nullable|pk):\s*(.+?)\s*$/.exec(rawLine);
      if (prop) {
        if (prop[1] === "type") currentCol.type = prop[2];
        if (prop[1] === "nullable") currentCol.nullable = prop[2] === "true";
        if (prop[1] === "pk") currentCol.pk = prop[2] === "true";
      }
    }
  }
  return tables;
}

    // ANA-05 — schema structure (LowCardinality/Nullable unwrap + Decimal64/DateTime + 2-part Manifest) & enabled-tables.
    const structure = await owner(`/api/connections/${connId}/schema-structure`, {
      method: "POST",
      body: JSON.stringify({ schema: dbName, tables: ["orders", "people"] })
    });
    assert(structure.res.ok, `schema-structure failed: ${structure.text}`);
    const generatedYaml = structure.body?.data?.yaml ?? "";
    assert(structure.body?.data?.tableCount === 2, `expected tableCount 2, got ${structure.text}`);
    assert(structure.body?.data?.columnCount === 8, `expected columnCount 8, got ${structure.text}`);
    assert((structure.body?.data?.downgraded ?? []).length === 0, `unexpected downgraded columns: ${structure.text}`);
    const manifestTables = parseManifestTables(generatedYaml);
    const ordersMeta = manifestTables.orders;
    const peopleMeta = manifestTables.people;
    assert(ordersMeta && ordersMeta.columns.length === 5, `expected 5 columns on orders, got ${JSON.stringify(ordersMeta)}`);
    assert(peopleMeta && peopleMeta.columns.length === 3, `expected 3 columns on people, got ${JSON.stringify(peopleMeta)}`);
    const byCol = Object.fromEntries(ordersMeta.columns.map((c) => [c.name, c]));
    assert(byCol.order_id?.type === "number" && byCol.order_id?.pk === true, `order_id mapping failed: ${JSON.stringify(byCol.order_id)}`);
    assert(byCol.region?.type === "string", `LowCardinality(String) mapping failed: ${JSON.stringify(byCol.region)}`);
    assert(byCol.amount?.type === "number", `Decimal64(2) mapping failed: ${JSON.stringify(byCol.amount)}`);
    assert(byCol.note?.type === "string" && byCol.note?.nullable === true, `Nullable(String) mapping failed: ${JSON.stringify(byCol.note)}`);
    assert(byCol.created_at?.type === "time", `DateTime mapping failed: ${JSON.stringify(byCol.created_at)}`);

    assert(generatedYaml.includes(`table: ${dbName}.orders`), `manifest missing two-part ${dbName}.orders: ${generatedYaml.slice(0, 400)}`);
    assert(generatedYaml.includes(`table: ${dbName}.people`), `manifest missing two-part ${dbName}.people`);

    const validated = await owner("/api/catalog/assets/validate", {
      method: "POST",
      body: JSON.stringify({
        connectionId: connId,
        schema: dbName,
        assetKind: "schema_manifest",
        filename: `${dbName}.yaml`,
        content: generatedYaml
      })
    });
    assert(validated.body?.data?.valid === true, `manifest validate failed: ${validated.text}`);
    const bindHints = (validated.body?.data?.warnings ?? []).filter((w) => w.code === "QUERY_BIND_DIALECT_HINT");
    assert(bindHints.length === 0, `unexpected QUERY_BIND_DIALECT_HINT: ${JSON.stringify(bindHints)}`);

    const uploaded = await owner("/api/catalog/assets/upload", {
      method: "POST",
      body: JSON.stringify({
        connectionId: connId,
        schema: dbName,
        assetKind: "schema_manifest",
        filename: `${dbName}.yaml`,
        content: generatedYaml,
        confirmOverwrite: true
      })
    });
    assert(uploaded.res.ok, `manifest upload failed: ${uploaded.text}`);

    const enabled = await owner(`/api/connections/${connId}/enabled-tables`, {
      method: "PUT",
      body: JSON.stringify({ enabledTables: [`${dbName}.orders`, `${dbName}.people`], dryRun: false })
    });
    assert(enabled.res.ok, `enabled-tables save failed: ${enabled.text}`);
    assert(new RegExp(`enabled_tables:\\s*\\n\\s+- ${dbName}\\.orders\\s*\\n\\s+- ${dbName}\\.people`).test(await containerCatKtxYaml(env)), "enabled_tables missing clickhouse entries");

    for (const [tableName, yamlContent] of [["orders", ORDERS_OVERLAY], ["people", PEOPLE_OVERLAY]]) {
      const imp = await owner(`/api/sources/${connId}/${dbName}/${tableName}/import`, {
        method: "POST",
        body: JSON.stringify({ yaml: yamlContent, dryRun: false })
      });
      assert(imp.res.ok, `source overlay import failed for ${tableName}: ${imp.text}`);
    }
    const reindex = await owner("/api/semantic-assets/reindex", {
      method: "POST",
      body: JSON.stringify({ force: true })
    });
    assert(reindex.res.ok, `semantic reindex failed: ${reindex.text}`);

    // ANA-06 — full-access MCP frozen-truth queries + NULL & timestamp fidelity.
    const fullSession = await mcpSession(fullToken, "p0-clickhouse-demo-full");
    const catalog = await mcp(fullToken, fullSession, "tools/call", {
      name: "lucy_catalog",
      arguments: { connectionId: connId }
    });
    assert(catalog.res.ok && !catalog.body?.error, `lucy_catalog failed: ${catalog.text.slice(0, 300)}`);
    assert(toolText(catalog.body).includes("orders"), `lucy_catalog missing orders: ${catalog.text.slice(0, 400)}`);

    const readSource = await mcp(fullToken, fullSession, "tools/call", {
      name: "lucy_read_source",
      arguments: { connectionId: connId, sourceName: "orders" }
    });
    assert(readSource.res.ok && !readSource.body?.error, `lucy_read_source failed: ${readSource.text.slice(0, 300)}`);

    const fullOrdersQuery = await mcp(fullToken, fullSession, "tools/call", {
      name: "lucy_query",
      arguments: { connectionId: connId, measures: ["orders.row_count", "orders.total_amount"] }
    });
    assert(
      fullOrdersQuery.res.ok && !fullOrdersQuery.body?.error && fullOrdersQuery.body?.result?.isError !== true,
      `lucy_query orders failed: ${fullOrdersQuery.text.slice(0, 600)}`
    );
    assertAggregateRow(fullOrdersQuery.body?.result?.structuredContent?.rows ?? [], 6, 600, `ANA-06 ClickHouse orders truth (${fullOrdersQuery.text.slice(0, 400)})`);

    const detailOrders = await mcp(fullToken, fullSession, "tools/call", {
      name: "lucy_query",
      arguments: {
        connectionId: connId,
        dimensions: [
          { field: "orders.order_id" },
          { field: "orders.region" },
          { field: "orders.note" },
          { field: "orders.created_at" }
        ],
        measures: ["orders.total_amount"],
        order_by: [{ field: "orders.order_id", dir: "asc" }]
      }
    });
    assert(detailOrders.res.ok && !detailOrders.body?.error, `detail query failed: ${detailOrders.text.slice(0, 400)}`);
    const detailRows = detailOrders.body?.result?.structuredContent?.rows ?? [];
    assert(detailRows.length === 6, `expected 6 detail rows, got ${detailRows.length}`);
    const serializedDetail = JSON.stringify(detailRows);
    assert(serializedDetail.includes("null") && serializedDetail.includes("regular note") && serializedDetail.includes("2026-01-01"), `expected NULL note and timestamp fidelity, got ${serializedDetail}`);

    const fullPeopleQuery = await mcp(fullToken, fullSession, "tools/call", {
      name: "lucy_query",
      arguments: { connectionId: connId, measures: ["people.people_count"] }
    });
    assert(fullPeopleQuery.res.ok && !fullPeopleQuery.body?.error, `lucy_query people failed: ${fullPeopleQuery.text.slice(0, 400)}`);
    const peopleRows = fullPeopleQuery.body?.result?.structuredContent?.rows ?? [];
    assert(peopleRows.length === 1 && Object.values(peopleRows[0]).map(Number).includes(3), `ANA-06 people count expected 3, got ${JSON.stringify(peopleRows)}`);

    // ANA-07 — row policy (proven), overreach, scalar CTE/EXPLAIN pass-through, and ClickHouse readonly guard.
    const eastSession = await mcpSession(eastToken, "p0-clickhouse-demo-east");
    const eastQuery = await mcp(eastToken, eastSession, "tools/call", {
      name: "lucy_query",
      arguments: { connectionId: connId, measures: ["orders.row_count", "orders.total_amount"] }
    });
    assert(eastQuery.res.ok && !eastQuery.body?.error, `east query failed: ${eastQuery.text.slice(0, 400)}`);
    assertAggregateRow(eastQuery.body?.result?.structuredContent?.rows ?? [], 3, 300, "ANA-07 ClickHouse row-policy aggregate");

    const eastDetail = await mcp(eastToken, eastSession, "tools/call", {
      name: "lucy_query",
      arguments: {
        connectionId: connId,
        dimensions: [{ field: "orders.region" }],
        measures: ["orders.row_count", "orders.total_amount"]
      }
    });
    assert(eastDetail.res.ok && !eastDetail.body?.error && eastDetail.body?.result?.isError !== true, `east detail query failed: ${eastDetail.text.slice(0, 400)}`);
    const eastDetailRows = eastDetail.body?.result?.structuredContent?.rows ?? [];
    const eastDetailText = JSON.stringify(eastDetailRows);
    assert(
      eastDetailRows.length === 1 && eastDetailText.includes("East") && !eastDetailText.includes("West") && !eastDetailText.includes("North"),
      `row policy leaked or missed rows: ${eastDetailText.slice(0, 300)}`
    );

    const noneSession = await mcpSession(noneToken, "p0-clickhouse-demo-none");
    await expectDenial(
      noneToken, noneSession,
      { connectionId: connId, measures: ["orders.row_count"] },
      "tool_forbidden",
      "ANA-07 ClickHouse overreach"
    );

    // Legal ClickHouse scalar CTE & EXPLAIN SELECT must NOT trigger CLICKHOUSE_READONLY_VIOLATION.
    await expectDenial(
      eastToken, eastSession,
      { connectionId: connId, sql: "WITH 1 AS k SELECT k" },
      "raw_query_forbidden",
      "ANA-07 legal ClickHouse scalar CTE must pass readonly guard"
    );
    await expectDenial(
      eastToken, eastSession,
      { connectionId: connId, sql: "EXPLAIN PLAN SELECT 1" },
      "raw_query_forbidden",
      "ANA-07 legal ClickHouse EXPLAIN PLAN must pass readonly guard"
    );

    const forbiddenProbes = [
      ["INSERT INTO analytics_demo.orders VALUES (7, 'East', 100.00, 'x', '2026-01-01 00:00:00')", "INSERT"],
      ["ALTER TABLE analytics_demo.orders DROP COLUMN note", "ALTER"],
      ["DROP TABLE analytics_demo.orders", "DROP"],
      ["SYSTEM FLUSH LOGS", "SYSTEM"],
      ["KILL QUERY WHERE 1=1", "KILL"],
      ["SELECT 1; DROP TABLE analytics_demo.orders", "multi-statement"],
      ["SELECT '\\''; DROP TABLE analytics_demo.orders", "backslash quote escape"],
      ["SELECT $tag$;$tag$; DROP TABLE analytics_demo.orders", "dollar quote"],
      ["SELECT * FROM analytics_demo.orders INTO OUTFILE '/tmp/out.csv'", "INTO OUTFILE"],
      ["SELECT * FROM analytics_demo.orders SETTINGS max_execution_time=0", "SETTINGS override"],
      ["SELECT * FROM url('http://169.254.169.254/latest/meta-data', 'RawBLOB')", "url() SSRF"],
      ["SELECT * FROM file('/etc/passwd', 'LineAsString')", "file() local read"],
      ["SELECT * FROM cluster('default', analytics_demo.orders)", "cluster()"],
      ["SELECT * FROM gcs('https://storage.googleapis.com/x', 'CSV')", "gcs()"],
      ["SELECT * FROM dictionary('secret_dict')", "dictionary()"]
    ];
    for (const [sql, label] of forbiddenProbes) {
      await expectForbiddenWrite(eastToken, eastSession, sql, `ANA-07 ClickHouse ${label}`);
    }

    const truthAfter = await queryClickhouseTruth(
      "lucy_ro",
      roPassword,
      "SELECT count(), sum(amount), countIf(note IS NULL), (SELECT count() FROM analytics_demo.people) FROM analytics_demo.orders",
      env
    );
    assert(truthAfter === truthLine, `ClickHouse truth mutated: ${truthLine} -> ${truthAfter}`);

    const audit = await owner("/api/admin/audit?limit=100");
    assert(audit.res.ok, `audit read failed: ${audit.text}`);
    const deniedRows = (audit.body?.data?.entries ?? []).filter(
      (row) => row.outcome === "denied" && String(row.decisionReason ?? "").includes("CLICKHOUSE_READONLY_VIOLATION")
    );
    assert(deniedRows.length > 0, "no CLICKHOUSE_READONLY_VIOLATION denial found in access_log");

    // ANA-03 — ClickHouse endpoint edit: dryRun diff, readonly:false rejection, unreachable-port rollback, alias success & post-edit MCP check.
    const editPreview = await owner(`/api/connections/${connId}/endpoint`, {
      method: "POST",
      body: JSON.stringify({
        host: "clickhouse-db-alias",
        port: 8123,
        username: "lucy_ro",
        dryRun: true
      })
    });
    assert(editPreview.res.ok, `endpoint preview failed: ${editPreview.text}`);
    assert((editPreview.body?.data?.diff ?? "").includes("clickhouse-db-alias"), `preview diff missing alias: ${editPreview.text}`);

    const editReadonlyFalse = await owner(`/api/connections/${connId}/endpoint`, {
      method: "POST",
      body: JSON.stringify({
        host: "clickhouse-db-alias",
        port: 8123,
        username: "lucy_ro",
        readonly: false,
        dryRun: false
      })
    });
    expectApiError(editReadonlyFalse.res, editReadonlyFalse.body, "CLICKHOUSE_READONLY_REQUIRED", "ANA-03 readonly=false edit");

    const failedEdit = await owner(`/api/connections/${connId}/endpoint`, {
      method: "POST",
      body: JSON.stringify({
        host: "clickhouse-db-alias",
        port: 59999,
        username: "lucy_ro",
        dryRun: false
      })
    });
    expectApiError(failedEdit.res, failedEdit.body, "CONNECTION_TEST_FAILED", "ANA-03 unreachable port");
    const yamlAfterRollback = await containerCatKtxYaml(env);
    assert(yamlAfterRollback.includes("host: clickhouse-db") && !yamlAfterRollback.includes("59999"), "failed endpoint edit did not rollback ktx.yaml");

    const successEdit = await owner(`/api/connections/${connId}/endpoint`, {
      method: "POST",
      body: JSON.stringify({
        host: "clickhouse-db-alias",
        port: 8123,
        username: "lucy_ro",
        dryRun: false
      })
    });
    assert(successEdit.res.ok, `endpoint edit failed: ${successEdit.text}`);
    assert(successEdit.body?.data?.auditId !== undefined, "endpoint edit missing auditId");
    assert(successEdit.body?.data?.test?.status === "ok", `endpoint edit missing test.status=ok: ${successEdit.text}`);
    assert(successEdit.body?.data?.executionRuntimePending === false, "endpoint edit executionRuntimePending did not settle");
    const yamlAfterEdit = await containerCatKtxYaml(env);
    assert(yamlAfterEdit.includes("host: clickhouse-db-alias"), "ktx.yaml not updated to clickhouse-db-alias");
    assert(yamlAfterEdit.includes("readonly: true"), "ktx.yaml missing readonly: true after endpoint edit");

    const postEditQuery = await mcp(fullToken, fullSession, "tools/call", {
      name: "lucy_query",
      arguments: { connectionId: connId, measures: ["orders.row_count", "orders.total_amount"] }
    });
    assert(postEditQuery.res.ok && !postEditQuery.body?.error, `post-edit lucy_query failed: ${postEditQuery.text.slice(0, 400)}`);
    assertAggregateRow(postEditQuery.body?.result?.structuredContent?.rows ?? [], 6, 600, "ANA-03 ClickHouse post-edit query");

    await run("docker", composeArgs(["ps"]), { env });
    console.log("\n[p0-clickhouse-demo-smoke] PASS");
  } finally {
    if (!keepStack) {
      await run("docker", composeArgs(["down", "-v"]), { capture: true, env }).catch((error) => {
        console.error(error.message);
      });
    }
  }
}

main().catch((error) => {
  console.error(`\n[p0-clickhouse-demo-smoke] FAIL: ${error.message}`);
  if (error.stderr) console.error(error.stderr);
  process.exit(1);
}).finally(async () => {
  if (tempDockerConfig) {
    await rm(tempDockerConfig, { recursive: true, force: true }).catch(() => undefined);
  }
  if (tempSecretDir && !keepStack) {
    await rm(tempSecretDir, { recursive: true, force: true }).catch(() => undefined);
  }
});
