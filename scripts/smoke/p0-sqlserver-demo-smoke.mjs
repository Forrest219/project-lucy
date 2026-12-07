#!/usr/bin/env node
// REQ-0196 SC-10 — isolated-Docker full-loop smoke for the generic SQL Server
// connection: mandatory readonly + TLS error classification + create → live
// discovery (`BASE TABLE` + `VIEW`, `SCHEMA_NOT_FOUND`) → read structure
// (native types + 2-part Manifest) → enable → ACL/row policy → frozen-truth MCP
// queries + T-SQL readonly bypass denial → endpoint edit & rollback, all
// against the idempotently seeded read-only `lucy_ro` fixture (never
// self-inserted during the run).
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ensureWebuiBootstrapToken } from "./ensure-webui-bootstrap-token.mjs";

const project = process.env.LUCY_SQLSERVER_DEMO_COMPOSE_PROJECT ?? "lucy-p0-sqlserver-demo";
const webPort = process.env.LUCY_SQLSERVER_DEMO_WEBUI_HOST_PORT ?? "55186";
const proxyPort = process.env.LUCY_SQLSERVER_DEMO_PROXY_HOST_PORT ?? "57886";
const dbPort = process.env.LUCY_SQLSERVER_DEMO_DB_HOST_PORT ?? "51433";
const fullToken = process.env.LUCY_SQLSERVER_DEMO_FULL_TOKEN ?? "lucy-sqlserver-demo-full-token";
const eastToken = process.env.LUCY_SQLSERVER_DEMO_EAST_TOKEN ?? "lucy-sqlserver-demo-east-token";
const noneToken = process.env.LUCY_SQLSERVER_DEMO_NONE_TOKEN ?? "lucy-sqlserver-demo-none-token";
const saPassword = process.env.LUCY_SQLSERVER_SA_PASSWORD ?? `LucySa!${randomBytes(8).toString("hex")}9`;
const roPassword = process.env.LUCY_SQLSERVER_RO_PASSWORD ?? `LucyRo!${randomBytes(8).toString("hex")}9`;
const connId = "sqlserver-demo";
const dbName = "lucy_demo";
const composeFile = "deploy/compose/docker-compose.sqlserver-demo.yml";
const hostArch = process.arch === "arm64" ? "arm64" : "amd64";
const targetPlatform = process.env.TARGETPLATFORM ?? `linux/${hostArch}`;
const targetArch = process.env.TARGETARCH ?? hostArch;
const upArgs = process.env.LUCY_SQLSERVER_DEMO_SKIP_BUILD === "1" ? ["up", "-d", "--wait"] : ["up", "-d", "--build", "--wait"];
const keepStack = process.env.LUCY_SQLSERVER_DEMO_KEEP_STACK === "1";

let tempDockerConfig;
let tempSecretDir;

function run(command, commandArgs, options = {}) {
  return new Promise((resolve, reject) => {
    const label = [command, ...commandArgs].join(" ");
    console.log(`\n[p0-sqlserver-demo-smoke] $ ${label}`);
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
      displayName: "SQL Server Demo Owner",
      password: "sqlserver-demo-owner-password-1"
    })
  });
  const setCookie = bootstrap.res.headers.get("set-cookie");
  if (bootstrap.res.status === 409 || bootstrap.res.status === 403) {
    const login = await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ adminId: "owner", password: "sqlserver-demo-owner-password-1" })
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
  await expectDenial(token, sessionId, { connectionId: connId, sql }, "SQLSERVER_READONLY_VIOLATION", message);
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

async function queryMssqlTruth(user, password, sql, env) {
  const out = await run("docker", composeArgs([
    "exec", "-T", "mssql-db", "/opt/mssql-tools18/bin/sqlcmd",
    "-b", "-C", "-S", "localhost", "-U", user, "-P", password, "-d", dbName, "-h", "-1", "-W", "-Q",
    `SET NOCOUNT ON; ${sql}`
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
  - region
measures:
  - name: people_count
    expr: count(distinct region)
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
  tempSecretDir = await mkdtemp(path.join(tmpdir(), "lucy-sqlserver-demo-secrets-"));
  await ensureWebuiBootstrapToken(tempSecretDir);
  if (!process.env.DOCKER_CONFIG) {
    tempDockerConfig = await mkdtemp(path.join(tmpdir(), "lucy-sqlserver-demo-docker-config-"));
    console.log(`[p0-sqlserver-demo-smoke] using temporary DOCKER_CONFIG=${tempDockerConfig}`);
  }
  const gitRev = resolveGitRevisionEnv();
  const env = {
    LUCY_SQLSERVER_DEMO_COMPOSE_PROJECT: project,
    LUCY_SQLSERVER_DEMO_WEBUI_HOST_PORT: webPort,
    LUCY_SQLSERVER_DEMO_PROXY_HOST_PORT: proxyPort,
    LUCY_SQLSERVER_DEMO_DB_HOST_PORT: dbPort,
    LUCY_SQLSERVER_DEMO_SECRET_DIR: tempSecretDir,
    LUCY_SQLSERVER_SA_PASSWORD: saPassword,
    LUCY_SQLSERVER_RO_PASSWORD: roPassword,
    TARGETPLATFORM: targetPlatform,
    TARGETARCH: targetArch,
    ...gitRev
  };
  try {
    // Bring up mssql-db first and wait until healthy before creating dependent
    // init/app containers so external container prunes cannot reap Created containers.
    const dbUpArgs = upArgs.includes("--build") ? ["up", "-d", "--build", "--wait", "mssql-db"] : ["up", "-d", "--wait", "mssql-db"];
    await run("docker", composeArgs(dbUpArgs), { env });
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

    // MSSQL-R0 — verify frozen SQL Server 2022 fixture & minimal read-only privileges for lucy_ro.
    const truthLine = await queryMssqlTruth(
      "lucy_ro",
      roPassword,
      "SELECT COUNT(*), SUM(CAST(amount AS INT)), (SELECT COUNT(*) FROM dbo.people) FROM dbo.orders",
      env
    );
    console.log(`[p0-sqlserver-demo-smoke] MSSQL-R0 baseline=${truthLine}`);
    assert(/\b6\b.*\b600\b.*\b3\b/.test(truthLine.replace(/\s+/g, " ")), `unexpected frozen truth baseline: ${truthLine}`);

    let roWriteRejected = false;
    try {
      await queryMssqlTruth(
        "lucy_ro",
        roPassword,
        "INSERT INTO dbo.orders VALUES (99, 999, N'East', 100.00, '2026-12-07')",
        env
      );
    } catch {
      roWriteRejected = true;
    }
    assert(roWriteRejected, "MSSQL-R0: lucy_ro unexpectedly succeeded on INSERT");

    const cookie = await ownerSession();
    const owner = (pathName, init) => api(pathName, init, cookie);

    // MSSQL-01 — mandatory readonly enforcement + auth/network/tls error classification.
    const probeReadonlyFalse = await owner("/api/connections/probe", {
      method: "POST",
      body: JSON.stringify({
        driver: "sqlserver",
        host: "mssql-db",
        port: 1433,
        database: dbName,
        username: "lucy_ro",
        password: roPassword,
        readonly: false,
        trustServerCertificate: true
      })
    });
    expectApiError(probeReadonlyFalse.res, probeReadonlyFalse.body, "SQLSERVER_READONLY_REQUIRED", "MSSQL-01 probe readonly=false");

    const createReadonlyFalse = await owner("/api/connections", {
      method: "POST",
      body: JSON.stringify({
        id: connId,
        driver: "sqlserver",
        host: "mssql-db",
        port: 1433,
        database: dbName,
        username: "lucy_ro",
        password: roPassword,
        schemas: ["dbo"],
        readonly: false,
        trustServerCertificate: true,
        dryRun: false
      })
    });
    expectApiError(createReadonlyFalse.res, createReadonlyFalse.body, "SQLSERVER_READONLY_REQUIRED", "MSSQL-01 create readonly=false");
    assert(!(await containerCatKtxYaml(env)).includes(connId), "MSSQL-01 readonly=false polluted ktx.yaml");

    const probeTlsFail = await owner("/api/connections/probe", {
      method: "POST",
      body: JSON.stringify({
        driver: "sqlserver",
        host: "mssql-db",
        port: 1433,
        database: dbName,
        username: "lucy_ro",
        password: roPassword,
        readonly: true,
        encrypt: true,
        trustServerCertificate: false
      })
    });
    console.log(`[p0-sqlserver-demo-smoke] MSSQL-01 tls probe=${probeTlsFail.text}`);
    assert(probeTlsFail.body?.data?.status === "error", `expected TLS error when trustServerCertificate=false, got ${probeTlsFail.text}`);
    assert(
      /trustServerCertificate|证书|TLS/i.test(probeTlsFail.body?.data?.message ?? ""),
      `expected TLS classification message, got ${probeTlsFail.text}`
    );

    const probeAuthFail = await owner("/api/connections/probe", {
      method: "POST",
      body: JSON.stringify({
        driver: "sqlserver",
        host: "mssql-db",
        port: 1433,
        database: dbName,
        username: "lucy_ro",
        password: "wrong-password-123",
        readonly: true,
        trustServerCertificate: true
      })
    });
    console.log(`[p0-sqlserver-demo-smoke] MSSQL-01 auth probe=${probeAuthFail.text}`);
    assert(probeAuthFail.body?.data?.status === "error", `expected auth error, got ${probeAuthFail.text}`);
    assert(
      /用户名|密码|权限/.test(probeAuthFail.body?.data?.message ?? ""),
      `expected auth classification message, got ${probeAuthFail.text}`
    );

    const probeNetFail = await owner("/api/connections/probe", {
      method: "POST",
      body: JSON.stringify({
        driver: "sqlserver",
        host: "mssql-db",
        port: 59999,
        database: dbName,
        username: "lucy_ro",
        password: roPassword,
        readonly: true,
        trustServerCertificate: true
      })
    });
    console.log(`[p0-sqlserver-demo-smoke] MSSQL-01 network probe=${probeNetFail.text}`);
    assert(probeNetFail.body?.data?.status === "error", `expected network error, got ${probeNetFail.text}`);
    assert(
      /无法建立到|网络|端口/.test(probeNetFail.body?.data?.message ?? ""),
      `expected network classification message, got ${probeNetFail.text}`
    );
    assert(!(await containerCatKtxYaml(env)).includes(connId), "MSSQL-01 failed probes polluted ktx.yaml");

    // MSSQL-02 — probe ok + create connection with trustServerCertificate: true & readonly: true.
    const probeOk = await owner("/api/connections/probe", {
      method: "POST",
      body: JSON.stringify({
        driver: "sqlserver",
        host: "mssql-db",
        port: 1433,
        database: dbName,
        username: "lucy_ro",
        password: roPassword,
        readonly: true,
        encrypt: true,
        trustServerCertificate: true
      })
    });
    assert(probeOk.body?.data?.status === "ok", `MSSQL-02 probe ok failed: ${probeOk.text}`);

    const createPreview = await owner("/api/connections", {
      method: "POST",
      body: JSON.stringify({
        id: connId,
        driver: "sqlserver",
        host: "mssql-db",
        port: 1433,
        database: dbName,
        username: "lucy_ro",
        password: roPassword,
        schemas: ["dbo"],
        encrypt: true,
        trustServerCertificate: true,
        dryRun: true
      })
    });
    assert(createPreview.res.ok, `MSSQL-02 create preview failed: ${createPreview.text}`);
    const proposed = createPreview.body?.data?.proposedYaml ?? "";
    assert(proposed.includes("driver: sqlserver"), "preview missing driver: sqlserver");
    assert(proposed.includes("readonly: true"), "preview missing readonly: true");
    assert(proposed.includes("trustServerCertificate: true"), "preview missing trustServerCertificate: true");

    const created = await owner("/api/connections", {
      method: "POST",
      body: JSON.stringify({
        id: connId,
        driver: "sqlserver",
        host: "mssql-db",
        port: 1433,
        database: dbName,
        username: "lucy_ro",
        password: roPassword,
        schemas: ["dbo"],
        encrypt: true,
        trustServerCertificate: true,
        dryRun: false
      })
    });
    assert(created.res.ok, `MSSQL-02 create failed: ${created.text}`);
    const ktxAfterCreate = await containerCatKtxYaml(env);
    assert(ktxAfterCreate.includes("readonly: true"), "ktx.yaml missing readonly: true");
    assert(ktxAfterCreate.includes("username: lucy_ro"), "ktx.yaml missing lucy_ro");
    assert(!ktxAfterCreate.includes("username: sa"), "ktx.yaml must never reference sa");

    // MSSQL-04 — live discovery (`BASE TABLE` + `VIEW`, empty schema vs SCHEMA_NOT_FOUND, discovery, table-diff).
    const schemas = await owner(`/api/connections/${connId}/live-schemas?purpose=manual&refresh=1`);
    assert(schemas.body?.data?.status === "ok", `live-schemas failed: ${schemas.text}`);
    const dboSchema = (schemas.body?.data?.schemas ?? []).find((row) => row.schema === "dbo");
    assert(dboSchema?.tableCount === 2, `expected dbo tableCount 2, got ${JSON.stringify(schemas.body?.data)}`);

    const tables = await owner(`/api/connections/${connId}/live-tables?schema=dbo&purpose=manual&refresh=1`);
    assert(tables.body?.data?.status === "ok", `live-tables failed: ${tables.text}`);
    const tableNames = (tables.body?.data?.tables ?? []).map((row) => row.table).sort();
    assert(JSON.stringify(tableNames) === JSON.stringify(["orders", "people"]), `unexpected dbo tables ${JSON.stringify(tableNames)}`);
    assert(tables.body.data.tables.length === dboSchema.tableCount, "live-schemas count must match live-tables row count");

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
    const tableDiff = await owner(`/api/connections/${connId}/table-diff?schema=dbo`);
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

    // MSSQL-05 — schema structure (native types + 2-part Manifest, zero QUERY_BIND_DIALECT_HINT) & enabled-tables.
    const structure = await owner(`/api/connections/${connId}/schema-structure`, {
      method: "POST",
      body: JSON.stringify({ schema: "dbo", tables: ["orders", "people"] })
    });
    assert(structure.res.ok, `schema-structure failed: ${structure.text}`);
    const generatedYaml = structure.body?.data?.yaml ?? "";
    assert(structure.body?.data?.tableCount === 2, `expected tableCount 2, got ${structure.text}`);
    assert(structure.body?.data?.columnCount === 7, `expected columnCount 7 without PK cartesian duplicates, got ${structure.text}`);
    assert((structure.body?.data?.downgraded ?? []).length === 0, `unexpected downgraded columns: ${structure.text}`);
    const manifestTables = parseManifestTables(generatedYaml);
    const ordersMeta = manifestTables.orders;
    const peopleMeta = manifestTables.people;
    assert(ordersMeta && ordersMeta.columns.length === 5, `expected 5 columns on dbo.orders without PK cartesian duplicates, got ${JSON.stringify(ordersMeta)}`);
    assert(peopleMeta && peopleMeta.columns.length === 2, `expected 2 columns on dbo.people, got ${JSON.stringify(peopleMeta)}`);
    const byCol = Object.fromEntries(ordersMeta.columns.map((c) => [c.name, c]));
    assert(byCol.order_id?.type === "number" && byCol.order_id?.pk === true, `order_id mapping failed: ${JSON.stringify(byCol.order_id)}`);
    assert(byCol.region?.type === "string" && byCol.region?.nullable === false, `NVARCHAR mapping failed: ${JSON.stringify(byCol.region)}`);
    assert(byCol.amount?.type === "number", `DECIMAL mapping failed: ${JSON.stringify(byCol.amount)}`);
    assert(byCol.order_date?.type === "time", `DATETIME2 mapping failed: ${JSON.stringify(byCol.order_date)}`);

    assert(generatedYaml.includes("table: dbo.orders"), `manifest missing two-part dbo.orders: ${generatedYaml.slice(0, 400)}`);
    assert(generatedYaml.includes("table: dbo.people"), "manifest missing two-part dbo.people");
    assert(!generatedYaml.includes(`table: ${dbName}.dbo.`), "manifest must not auto-generate three-part table names");

    const validated = await owner("/api/catalog/assets/validate", {
      method: "POST",
      body: JSON.stringify({
        connectionId: connId,
        schema: "dbo",
        assetKind: "schema_manifest",
        filename: "dbo.yaml",
        content: generatedYaml
      })
    });
    assert(validated.body?.data?.valid === true, `manifest validate failed: ${validated.text}`);
    const bindHints = (validated.body?.data?.warnings ?? []).filter((w) => w.code === "QUERY_BIND_DIALECT_HINT");
    assert(bindHints.length === 0, `unexpected QUERY_BIND_DIALECT_HINT warning: ${JSON.stringify(bindHints)}`);

    const uploaded = await owner("/api/catalog/assets/upload", {
      method: "POST",
      body: JSON.stringify({
        connectionId: connId,
        schema: "dbo",
        assetKind: "schema_manifest",
        filename: "dbo.yaml",
        content: generatedYaml,
        confirmOverwrite: true
      })
    });
    assert(uploaded.res.ok, `manifest upload failed: ${uploaded.text}`);

    const enabled = await owner(`/api/connections/${connId}/enabled-tables`, {
      method: "PUT",
      body: JSON.stringify({ enabledTables: ["dbo.orders", "dbo.people"], dryRun: false })
    });
    assert(enabled.res.ok, `enabled-tables save failed: ${enabled.text}`);
    assert(/enabled_tables:\s*\n\s+- dbo\.orders\s*\n\s+- dbo\.people/.test(await containerCatKtxYaml(env)), "enabled_tables missing two-part dbo entries");

    // Upload semantic overlays via official WebUI import API (authoritative content root + runtime mirror) and reindex.
    for (const [tableName, yamlContent] of [["orders", ORDERS_OVERLAY], ["people", PEOPLE_OVERLAY]]) {
      const imp = await owner(`/api/sources/${connId}/dbo/${tableName}/import`, {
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

    // MSSQL-06 — full-access MCP frozen-truth queries.
    const fullSession = await mcpSession(fullToken, "p0-sqlserver-demo-full");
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
    assertAggregateRow(fullOrdersQuery.body?.result?.structuredContent?.rows ?? [], 6, 600, `MSSQL-06 orders frozen truth (${fullOrdersQuery.text.slice(0, 400)})`);

    const fullPeopleQuery = await mcp(fullToken, fullSession, "tools/call", {
      name: "lucy_query",
      arguments: { connectionId: connId, measures: ["people.people_count"] }
    });
    assert(fullPeopleQuery.res.ok && !fullPeopleQuery.body?.error, `lucy_query people failed: ${fullPeopleQuery.text.slice(0, 400)}`);
    const peopleRows = fullPeopleQuery.body?.result?.structuredContent?.rows ?? [];
    assert(peopleRows.length === 1 && Object.values(peopleRows[0]).map(Number).includes(3), `MSSQL-06 people count expected 3, got ${JSON.stringify(peopleRows)}`);

    // MSSQL-07 — row policy, overreach, legal bracketed query pass-through, and T-SQL readonly bypass denial.
    const eastSession = await mcpSession(eastToken, "p0-sqlserver-demo-east");
    const eastQuery = await mcp(eastToken, eastSession, "tools/call", {
      name: "lucy_query",
      arguments: { connectionId: connId, measures: ["orders.row_count", "orders.total_amount"] }
    });
    assert(eastQuery.res.ok && !eastQuery.body?.error, `east query failed: ${eastQuery.text.slice(0, 400)}`);
    assertAggregateRow(eastQuery.body?.result?.structuredContent?.rows ?? [], 3, 300, "MSSQL-07 row-policy aggregate");

    const eastDetail = await mcp(eastToken, eastSession, "tools/call", {
      name: "lucy_query",
      arguments: {
        connectionId: connId,
        dimensions: [{ field: "orders.region" }],
        measures: ["orders.row_count", "orders.total_amount"]
      }
    });
    assert(
      eastDetail.res.ok && !eastDetail.body?.error && eastDetail.body?.result?.isError !== true,
      `east detail query failed: ${eastDetail.text.slice(0, 400)}`
    );
    const eastDetailRows = eastDetail.body?.result?.structuredContent?.rows ?? [];
    const eastDetailText = JSON.stringify(eastDetailRows);
    assert(
      eastDetailRows.length === 1 && eastDetailText.includes("East") && !eastDetailText.includes("West") && !eastDetailText.includes("North"),
      `row policy leaked or missed rows: ${eastDetailText.slice(0, 300)}`
    );

    const noneSession = await mcpSession(noneToken, "p0-sqlserver-demo-none");
    await expectDenial(
      noneToken, noneSession,
      { connectionId: connId, measures: ["orders.row_count"] },
      "tool_forbidden",
      "MSSQL-07 overreach"
    );

    // Legal bracketed reserved-word columns & UNION ALL must NOT trigger SQLSERVER_READONLY_VIOLATION.
    await expectDenial(
      eastToken, eastSession,
      { connectionId: connId, sql: "SELECT [enable], [save], [send], [begin] FROM dbo.orders" },
      "raw_query_forbidden",
      "MSSQL-07 legal bracketed identifiers must pass readonly guard"
    );
    await expectDenial(
      eastToken, eastSession,
      { connectionId: connId, sql: "SELECT 1 UNION ALL SELECT 2" },
      "raw_query_forbidden",
      "MSSQL-07 UNION ALL must pass readonly guard"
    );

    const forbiddenProbes = [
      ["INSERT INTO dbo.orders VALUES (7, 999, 'East', 100, '2026-12-07')", "INSERT"],
      ["UPDATE dbo.orders SET amount = 999", "UPDATE"],
      ["DROP TABLE dbo.orders", "DROP"],
      ["SELECT * INTO #tmp FROM dbo.orders", "SELECT INTO"],
      ["WITH c AS (SELECT 1 AS x) DELETE FROM dbo.orders", "CTE DELETE"],
      ["EXEC sp_who", "EXEC"],
      ["EXEC sp_executesql N'SELECT 1'", "SP_EXECUTESQL"],
      ["SELECT * FROM OPENROWSET('SQLNCLI', 'Server=x;', 'SELECT 1')", "OPENROWSET"],
      ["USE master", "USE"],
      ["DBCC CHECKDB", "DBCC"],
      ["DECLARE @x INT; SELECT @x", "DECLARE"],
      ["SELECT 1\nGO\nDROP TABLE dbo.orders", "GO batch"],
      ["SELECT [a]]; DROP TABLE dbo.orders; --] FROM dbo.orders", "bracket escape"],
      ["SELECT 1; DELETE FROM dbo.orders", "multi-statement semicolon"],
      ["SELECT 1 SELECT * FROM dbo.people", "semicolonless multi-SELECT"]
    ];
    for (const [sql, label] of forbiddenProbes) {
      await expectForbiddenWrite(eastToken, eastSession, sql, `MSSQL-07 ${label}`);
    }

    const truthAfter = await queryMssqlTruth(
      "lucy_ro",
      roPassword,
      "SELECT COUNT(*), SUM(CAST(amount AS INT)), (SELECT COUNT(*) FROM dbo.people) FROM dbo.orders",
      env
    );
    assert(truthAfter === truthLine, `frozen truth mutated: ${truthLine} -> ${truthAfter}`);

    const audit = await owner("/api/admin/audit?limit=100");
    assert(audit.res.ok, `audit read failed: ${audit.text}`);
    const deniedRows = (audit.body?.data?.entries ?? []).filter(
      (row) => row.outcome === "denied" && String(row.decisionReason ?? "").includes("SQLSERVER_READONLY_VIOLATION")
    );
    assert(deniedRows.length > 0, "no SQLSERVER_READONLY_VIOLATION denial found in access_log");

    // MSSQL-03 — endpoint edit: dryRun diff, readonly:false rejection, unreachable-port rollback, alias success & post-edit MCP check.
    const editPreview = await owner(`/api/connections/${connId}/endpoint`, {
      method: "POST",
      body: JSON.stringify({
        host: "mssql-db-alias",
        port: 1433,
        username: "lucy_ro",
        trustServerCertificate: true,
        dryRun: true
      })
    });
    assert(editPreview.res.ok, `endpoint preview failed: ${editPreview.text}`);
    assert((editPreview.body?.data?.diff ?? "").includes("mssql-db-alias"), `preview diff missing alias: ${editPreview.text}`);

    const editReadonlyFalse = await owner(`/api/connections/${connId}/endpoint`, {
      method: "POST",
      body: JSON.stringify({
        host: "mssql-db-alias",
        port: 1433,
        username: "lucy_ro",
        readonly: false,
        trustServerCertificate: true,
        dryRun: false
      })
    });
    expectApiError(editReadonlyFalse.res, editReadonlyFalse.body, "SQLSERVER_READONLY_REQUIRED", "MSSQL-03 readonly=false edit");

    const failedEdit = await owner(`/api/connections/${connId}/endpoint`, {
      method: "POST",
      body: JSON.stringify({
        host: "mssql-db-alias",
        port: 59999,
        username: "lucy_ro",
        trustServerCertificate: true,
        dryRun: false
      })
    });
    expectApiError(failedEdit.res, failedEdit.body, "CONNECTION_TEST_FAILED", "MSSQL-03 unreachable port");
    const yamlAfterRollback = await containerCatKtxYaml(env);
    assert(yamlAfterRollback.includes("host: mssql-db") && !yamlAfterRollback.includes("59999"), "failed endpoint edit did not rollback ktx.yaml");

    const successEdit = await owner(`/api/connections/${connId}/endpoint`, {
      method: "POST",
      body: JSON.stringify({
        host: "mssql-db-alias",
        port: 1433,
        username: "lucy_ro",
        trustServerCertificate: true,
        dryRun: false
      })
    });
    assert(successEdit.res.ok, `endpoint edit failed: ${successEdit.text}`);
    assert(successEdit.body?.data?.auditId !== undefined, "endpoint edit missing auditId");
    assert(successEdit.body?.data?.test?.status === "ok", `endpoint edit missing test.status=ok: ${successEdit.text}`);
    assert(successEdit.body?.data?.executionRuntimePending === false, "endpoint edit executionRuntimePending did not settle");
    const yamlAfterEdit = await containerCatKtxYaml(env);
    assert(yamlAfterEdit.includes("host: mssql-db-alias"), "ktx.yaml not updated to mssql-db-alias");
    assert(yamlAfterEdit.includes("readonly: true"), "ktx.yaml missing readonly: true after endpoint edit");

    const postEditQuery = await mcp(fullToken, fullSession, "tools/call", {
      name: "lucy_query",
      arguments: { connectionId: connId, measures: ["orders.row_count", "orders.total_amount"] }
    });
    assert(postEditQuery.res.ok && !postEditQuery.body?.error, `post-edit lucy_query failed: ${postEditQuery.text.slice(0, 400)}`);
    assertAggregateRow(postEditQuery.body?.result?.structuredContent?.rows ?? [], 6, 600, "MSSQL-03 post-edit query");

    await run("docker", composeArgs(["ps"]), { env });
    console.log("\n[p0-sqlserver-demo-smoke] PASS");
  } finally {
    if (!keepStack) {
      await run("docker", composeArgs(["down", "-v"]), { capture: true, env }).catch((error) => {
        console.error(error.message);
      });
    }
  }
}

main().catch((error) => {
  console.error(`\n[p0-sqlserver-demo-smoke] FAIL: ${error.message}`);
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
