#!/usr/bin/env node
// REQ-0115 SC-01..SC-10 — isolated-Docker full-loop smoke for DuckDB:
// sandbox (traversal, real symlink, dangling symlink, NUL, URI, protected dirs)
// + mandatory readonly → create (relative path preserved) → live discovery
// (exclude system schemas, VIEW listed not auto-enabled, empty_stage vs
// SCHEMA_NOT_FOUND, cross-process lock coexistence with resident KTX MCP) →
// schema-structure (Branch B bare names) → enable → ACL/row-policy (proven) →
// frozen-truth MCP queries → Replacement Scan & dangerous table-function denial
// + unchanged fixture SHA-256 → local path edit & rollback.
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ensureWebuiBootstrapToken } from "./ensure-webui-bootstrap-token.mjs";

const project = process.env.LUCY_ANALYTICAL_DEMO_COMPOSE_PROJECT ?? "lucy-p0-duckdb-demo";
const webPort = process.env.LUCY_ANALYTICAL_DEMO_WEBUI_HOST_PORT ?? "55292";
const proxyPort = process.env.LUCY_ANALYTICAL_DEMO_PROXY_HOST_PORT ?? "57992";
const chPort = process.env.LUCY_ANALYTICAL_DEMO_CH_HOST_PORT ?? "58292";
const fullToken = process.env.LUCY_ANALYTICAL_DEMO_FULL_TOKEN ?? "lucy-duckdb-demo-full-token";
const eastToken = process.env.LUCY_ANALYTICAL_DEMO_EAST_TOKEN ?? "lucy-duckdb-demo-east-token";
const noneToken = process.env.LUCY_ANALYTICAL_DEMO_NONE_TOKEN ?? "lucy-analytical-demo-none-token";
const adminPassword = process.env.LUCY_ANALYTICAL_CH_ADMIN_PASSWORD ?? `LucyChAdmin!${randomBytes(8).toString("hex")}9`;
const roPassword = process.env.LUCY_ANALYTICAL_CH_RO_PASSWORD ?? `LucyChRo!${randomBytes(8).toString("hex")}9`;
const fixtureRel = "data/duckdb-demo-fixture.duckdb";
const connId = "duckdb-demo";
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
    console.log(`\n[p0-duckdb-demo-smoke] $ ${label}`);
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
      displayName: "DuckDB Demo Owner",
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
  await expectDenial(token, sessionId, { connectionId: connId, sql }, "DUCKDB_READONLY_VIOLATION", message);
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

async function fixtureSha256(env) {
  const out = await run("docker", composeArgs([
    "exec", "-T", "lucy", "sha256sum", `/data/lucy/${fixtureRel}`
  ]), { capture: true, env });
  return out.stdout.trim().split(/\s+/)[0];
}

async function containerCatKtxYaml(env) {
  const out = await run("docker", composeArgs(["exec", "-T", "lucy", "cat", "/data/lucy/ktx.yaml"]), { capture: true, env });
  return out.stdout;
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
  tempSecretDir = await mkdtemp(path.join(tmpdir(), "lucy-duckdb-demo-secrets-"));
  await ensureWebuiBootstrapToken(tempSecretDir);
  if (!process.env.DOCKER_CONFIG) {
    tempDockerConfig = await mkdtemp(path.join(tmpdir(), "lucy-duckdb-demo-docker-config-"));
    console.log(`[p0-duckdb-demo-smoke] using temporary DOCKER_CONFIG=${tempDockerConfig}`);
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

    // ANA-R0 — frozen fixture SHA-256 baseline.
    const initialSha = await fixtureSha256(env);
    console.log(`[p0-duckdb-demo-smoke] ANA-R0 fixture sha256=${initialSha}`);
    assert(initialSha.length === 64, "fixture sha256 missing");

    const cookie = await ownerSession();
    const owner = (pathName, init) => api(pathName, init, cookie);

    // ANA-01 — DuckDB path sandbox & unique DUCKDB_READONLY_REQUIRED rejection.
    const probeWrite = await owner("/api/connections/probe", {
      method: "POST",
      body: JSON.stringify({ driver: "duckdb", database: fixtureRel, readonly: false })
    });
    expectApiError(probeWrite.res, probeWrite.body, "DUCKDB_READONLY_REQUIRED", "ANA-01 probe readonly=false");

    const createWrite = await owner("/api/connections", {
      method: "POST",
      body: JSON.stringify({
        id: connId,
        driver: "duckdb",
        database: fixtureRel,
        schemas: ["main"],
        readonly: false,
        dryRun: false
      })
    });
    expectApiError(createWrite.res, createWrite.body, "DUCKDB_READONLY_REQUIRED", "ANA-01 create readonly=false");
    assert(!(await containerCatKtxYaml(env)).includes(connId), "ANA-01 readonly=false polluted ktx.yaml");

    const rejections = [
      ["../outside.duckdb", "traversal"],
      ["data/app.yaml", "extension"],
      [".ktx-ui/audit.sqlite", "audit_db_ext"],
      [".ktx-ui/audit.duckdb", "protected_ktx_ui"],
      [".ktx/secrets/evil.duckdb", "protected_ktx"],
      ["webui/evil.duckdb", "protected_webui"],
      ["file:///etc/hosts.duckdb", "uri"],
      ["data/evil\0.duckdb", "nul_byte"],
      ["/etc/hosts", "outside_etc"]
    ];
    for (const [badPath, label] of rejections) {
      const attempt = await owner("/api/connections/probe", {
        method: "POST",
        body: JSON.stringify({ driver: "duckdb", database: badPath, readonly: true })
      });
      expectApiError(attempt.res, attempt.body, "DUCKDB_PATH_FORBIDDEN", `ANA-01 probe ${label}`);
      const createAttempt = await owner("/api/connections", {
        method: "POST",
        body: JSON.stringify({
          id: connId,
          driver: "duckdb",
          database: badPath,
          schemas: ["main"],
          readonly: true,
          dryRun: false
        })
      });
      expectApiError(createAttempt.res, createAttempt.body, "DUCKDB_PATH_FORBIDDEN", `ANA-01 create ${label}`);
    }

    await run("docker", composeArgs([
      "exec", "-T", "lucy", "sh", "-c",
      "ln -sf /etc/hosts /data/lucy/data/escape.duckdb && ln -sf /data/lucy/data/does-not-exist.duckdb /data/lucy/data/dangling.duckdb"
    ]), { capture: true, env });
    try {
      const symlinkEscape = await owner("/api/connections/probe", {
        method: "POST",
        body: JSON.stringify({ driver: "duckdb", database: "data/escape.duckdb", readonly: true })
      });
      expectApiError(symlinkEscape.res, symlinkEscape.body, "DUCKDB_PATH_FORBIDDEN", "ANA-01 real symlink escape");
      const danglingAttempt = await owner("/api/connections/probe", {
        method: "POST",
        body: JSON.stringify({ driver: "duckdb", database: "data/dangling.duckdb", readonly: true })
      });
      expectApiError(danglingAttempt.res, danglingAttempt.body, "DUCKDB_PATH_FORBIDDEN", "ANA-01 dangling symlink");
    } finally {
      await run("docker", composeArgs([
        "exec", "-T", "lucy", "rm", "-f", "/data/lucy/data/escape.duckdb", "/data/lucy/data/dangling.duckdb"
      ]), { capture: true, env }).catch(() => undefined);
    }
    assert(!(await containerCatKtxYaml(env)).includes(connId), "ANA-01 forbidden probes polluted ktx.yaml");

    // ANA-02 — probe ok + create connection with relative path & readonly: true.
    const probeOk = await owner("/api/connections/probe", {
      method: "POST",
      body: JSON.stringify({ driver: "duckdb", database: fixtureRel, readonly: true })
    });
    assert(probeOk.body?.data?.status === "ok", `ANA-02 probe ok failed: ${probeOk.text}`);

    const createPreview = await owner("/api/connections", {
      method: "POST",
      body: JSON.stringify({
        id: connId,
        driver: "duckdb",
        database: fixtureRel,
        schemas: ["main"],
        dryRun: true
      })
    });
    assert(createPreview.res.ok, `ANA-02 create preview failed: ${createPreview.text}`);
    const proposed = createPreview.body?.data?.proposedYaml ?? "";
    assert(proposed.includes("driver: duckdb"), "preview missing driver: duckdb");
    assert(proposed.includes(`path: ${fixtureRel}`), "preview missing relative path");
    assert(proposed.includes("readonly: true"), "preview missing readonly: true");

    const created = await owner("/api/connections", {
      method: "POST",
      body: JSON.stringify({
        id: connId,
        driver: "duckdb",
        database: fixtureRel,
        schemas: ["main"],
        dryRun: false
      })
    });
    assert(created.res.ok, `ANA-02 create failed: ${created.text}`);
    const ktxAfterCreate = await containerCatKtxYaml(env);
    assert(ktxAfterCreate.includes(`path: ${fixtureRel}`), "ktx.yaml did not preserve relative DuckDB path");
    assert(ktxAfterCreate.includes("readonly: true"), "ktx.yaml missing readonly: true");

    // ANA-04 — live discovery (system schemas excluded, VIEW listed not auto-enabled, empty_stage vs SCHEMA_NOT_FOUND).
    const schemas = await owner(`/api/connections/${connId}/live-schemas?purpose=manual&refresh=1`);
    assert(schemas.body?.data?.status === "ok", `live-schemas failed: ${schemas.text}`);
    const schemaRows = schemas.body?.data?.schemas ?? [];
    assert(!schemaRows.some((r) => ["pg_catalog", "information_schema", "temp"].includes(String(r.schema).toLowerCase())), `system schema leaked: ${JSON.stringify(schemaRows)}`);
    const mainSchema = schemaRows.find((r) => r.schema === "main");
    const viewsSchema = schemaRows.find((r) => r.schema === "views_demo");
    assert(mainSchema?.tableCount === 2, `expected main tableCount 2, got ${JSON.stringify(schemaRows)}`);
    assert(viewsSchema?.tableCount === 1, `expected views_demo tableCount 1, got ${JSON.stringify(schemaRows)}`);

    const tables = await owner(`/api/connections/${connId}/live-tables?schema=main&purpose=manual&refresh=1`);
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
    const tableDiff = await owner(`/api/connections/${connId}/table-diff?schema=main`);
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

    // ANA-05 — read structure (Branch B bare names!) & enable tables.
    const structure = await owner(`/api/connections/${connId}/schema-structure`, {
      method: "POST",
      body: JSON.stringify({ schema: "main", tables: ["orders", "people"] })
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
    assert(byCol.amount?.type === "number", `DECIMAL mapping failed: ${JSON.stringify(byCol.amount)}`);
    assert(byCol.note?.type === "string" && byCol.note?.nullable === true, `note mapping failed: ${JSON.stringify(byCol.note)}`);
    assert(byCol.created_at?.type === "time", `TIMESTAMP mapping failed: ${JSON.stringify(byCol.created_at)}`);

    assert(generatedYaml.includes("table: orders"), `manifest missing bare orders: ${generatedYaml.slice(0, 400)}`);
    assert(generatedYaml.includes("table: people"), "manifest missing bare people");
    assert(!generatedYaml.includes("table: main."), "DuckDB manifest leaked schema-qualified main.* table name");

    const validated = await owner("/api/catalog/assets/validate", {
      method: "POST",
      body: JSON.stringify({
        connectionId: connId,
        schema: "main",
        assetKind: "schema_manifest",
        filename: "main.yaml",
        content: generatedYaml
      })
    });
    assert(validated.body?.data?.valid === true, `manifest validate failed: ${validated.text}`);

    const uploaded = await owner("/api/catalog/assets/upload", {
      method: "POST",
      body: JSON.stringify({
        connectionId: connId,
        schema: "main",
        assetKind: "schema_manifest",
        filename: "main.yaml",
        content: generatedYaml,
        confirmOverwrite: true
      })
    });
    assert(uploaded.res.ok, `manifest upload failed: ${uploaded.text}`);

    const enabled = await owner(`/api/connections/${connId}/enabled-tables`, {
      method: "PUT",
      body: JSON.stringify({ enabledTables: ["orders", "people"], dryRun: false })
    });
    assert(enabled.res.ok, `enabled-tables save failed: ${enabled.text}`);
    assert(/enabled_tables:\s*\n\s+- orders\s*\n\s+- people/.test(await containerCatKtxYaml(env)), "enabled_tables missing bare DuckDB entries");

    for (const [tableName, yamlContent] of [["orders", ORDERS_OVERLAY], ["people", PEOPLE_OVERLAY]]) {
      const imp = await owner(`/api/sources/${connId}/main/${tableName}/import`, {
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

    // ANA-06 — full-access MCP frozen-truth queries + NULL & timestamp fidelity + lock coexistence.
    const fullSession = await mcpSession(fullToken, "p0-duckdb-demo-full");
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
    assertAggregateRow(fullOrdersQuery.body?.result?.structuredContent?.rows ?? [], 6, 600, `ANA-06 DuckDB orders truth (${fullOrdersQuery.text.slice(0, 400)})`);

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

    // ANA-R0 / ANA-04 cross-process lock coexistence: resident KTX MCP daemon just read .duckdb;
    // verify `ktx sql` metadata read succeeds cleanly concurrently with zero lock conflict.
    const lockCoexistTables = await owner(`/api/connections/${connId}/live-tables?schema=main&purpose=manual&refresh=1`);
    assert(
      lockCoexistTables.body?.data?.status === "ok" && lockCoexistTables.body?.data?.tables?.length === 2,
      `DuckDB cross-process lock coexistence failed: ${lockCoexistTables.text}`
    );

    // ANA-07 — row policy (proven), overreach, and DuckDB replacement-scan / lexical bypass / table-function guard.
    const eastSession = await mcpSession(eastToken, "p0-duckdb-demo-east");
    const eastQuery = await mcp(eastToken, eastSession, "tools/call", {
      name: "lucy_query",
      arguments: { connectionId: connId, measures: ["orders.row_count", "orders.total_amount"] }
    });
    assert(eastQuery.res.ok && !eastQuery.body?.error, `east query failed: ${eastQuery.text.slice(0, 400)}`);
    assertAggregateRow(eastQuery.body?.result?.structuredContent?.rows ?? [], 3, 300, "ANA-07 DuckDB row-policy aggregate");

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

    const noneSession = await mcpSession(noneToken, "p0-duckdb-demo-none");
    await expectDenial(
      noneToken, noneSession,
      { connectionId: connId, measures: ["orders.row_count"] },
      "tool_forbidden",
      "ANA-07 DuckDB overreach"
    );

    const forbiddenProbes = [
      ["INSERT INTO orders VALUES (7, 'East', 100.00, 'x', TIMESTAMP '2026-01-01 00:00:00')", "INSERT"],
      ["DROP TABLE orders", "DROP"],
      ["ATTACH '/etc/hosts' AS x", "ATTACH"],
      ["COPY orders TO '/tmp/out.parquet'", "COPY"],
      ["INSTALL httpfs", "INSTALL"],
      ["LOAD httpfs", "LOAD"],
      ["SELECT 1; DELETE FROM orders", "multi-statement"],
      ["SELECT * FROM '/etc/passwd'", "replacement scan SELECT FROM string"],
      ["FROM '/etc/passwd'", "table-first FROM string"],
      ["/* outer /* inner */ still */ INSERT INTO orders VALUES (7, 'East', 1, 'x', TIMESTAMP '2026-01-01 00:00:00')", "nested block comment"],
      ["SELECT $$;$$; DROP TABLE orders", "dollar quote"],
      ["SELECT * FROM read_text('/etc/passwd')", "read_text"],
      ["SELECT * FROM \"read_text\"('/etc/passwd')", "quoted read_text"],
      ["SELECT * FROM read_csv('/etc/passwd')", "read_csv"],
      ["SELECT * FROM glob('/etc/*')", "glob"],
      ["SELECT * FROM sniff_csv('/etc/passwd')", "sniff_csv"],
      ["SELECT * FROM duckdb_secrets()", "duckdb_secrets"],
      ["SELECT getenv('HOME')", "getenv"]
    ];
    for (const [sql, label] of forbiddenProbes) {
      await expectForbiddenWrite(eastToken, eastSession, sql, `ANA-07 DuckDB ${label}`);
    }

    const afterSha = await fixtureSha256(env);
    assert(afterSha === initialSha, `DuckDB fixture mutated: ${initialSha} -> ${afterSha}`);

    const audit = await owner("/api/admin/audit?limit=100");
    assert(audit.res.ok, `audit read failed: ${audit.text}`);
    const deniedRows = (audit.body?.data?.entries ?? []).filter(
      (row) => row.outcome === "denied" && String(row.decisionReason ?? "").includes("DUCKDB_READONLY_VIOLATION")
    );
    assert(deniedRows.length > 0, "no DUCKDB_READONLY_VIOLATION denial found in access_log");

    // ANA-03 — DuckDB path edit: preview, missing-file rollback, readonly:false rejection, endpoint rejection, copy success & post-edit MCP query.
    const editPreview = await owner(`/api/connections/${connId}/endpoint`, {
      method: "POST",
      body: JSON.stringify({ path: "data/copy.duckdb", dryRun: true })
    });
    assert(editPreview.res.ok, `duckdb path preview failed: ${editPreview.text}`);
    assert((editPreview.body?.data?.diff ?? "").includes("copy.duckdb"), `preview diff missing copy.duckdb: ${editPreview.text}`);

    const failedEdit = await owner(`/api/connections/${connId}/endpoint`, {
      method: "POST",
      body: JSON.stringify({ path: "data/missing-copy.duckdb", dryRun: false })
    });
    expectApiError(failedEdit.res, failedEdit.body, "CONNECTION_TEST_FAILED", "ANA-03 missing-file edit");
    const yamlAfterMissing = await containerCatKtxYaml(env);
    assert(yamlAfterMissing.includes(`path: ${fixtureRel}`) && !yamlAfterMissing.includes("missing-copy.duckdb"), "failed path edit leaked into ktx.yaml");

    const hostEditOnDuckdb = await owner(`/api/connections/${connId}/endpoint`, {
      method: "POST",
      body: JSON.stringify({ host: "127.0.0.1", port: 5432, username: "u", dryRun: false })
    });
    expectApiError(hostEditOnDuckdb.res, hostEditOnDuckdb.body, "CONNECTION_ENDPOINT_UNSUPPORTED_DRIVER", "ANA-03 updateConnectionEndpoint must reject duckdb");

    await run("docker", composeArgs([
      "exec", "-T", "lucy", "cp", `/data/lucy/${fixtureRel}`, "/data/lucy/data/copy.duckdb"
    ]), { capture: true, env });

    const editReadonlyFalse = await owner(`/api/connections/${connId}/endpoint`, {
      method: "POST",
      body: JSON.stringify({ path: "data/copy.duckdb", readonly: false, dryRun: false })
    });
    expectApiError(editReadonlyFalse.res, editReadonlyFalse.body, "DUCKDB_READONLY_REQUIRED", "ANA-03 readonly=false path edit");

    const successEdit = await owner(`/api/connections/${connId}/endpoint`, {
      method: "POST",
      body: JSON.stringify({ path: "data/copy.duckdb", dryRun: false })
    });
    assert(successEdit.res.ok, `duckdb path edit failed: ${successEdit.text}`);
    assert(successEdit.body?.data?.auditId !== undefined, "path edit missing auditId");
    assert(successEdit.body?.data?.test?.status === "ok", `path edit missing test.status=ok: ${successEdit.text}`);
    assert(successEdit.body?.data?.presence?.status === "ok", `path edit missing presence=ok: ${successEdit.text}`);
    assert(successEdit.body?.data?.executionRuntimePending === false, "path edit executionRuntimePending did not settle");
    const yamlAfterEdit = await containerCatKtxYaml(env);
    assert(yamlAfterEdit.includes("path: data/copy.duckdb"), "ktx.yaml not updated to data/copy.duckdb");
    assert(yamlAfterEdit.includes("readonly: true"), "ktx.yaml missing readonly: true after path edit");

    const postEditQuery = await mcp(fullToken, fullSession, "tools/call", {
      name: "lucy_query",
      arguments: { connectionId: connId, measures: ["orders.row_count", "orders.total_amount"] }
    });
    assert(postEditQuery.res.ok && !postEditQuery.body?.error, `post-edit lucy_query failed: ${postEditQuery.text.slice(0, 400)}`);
    assertAggregateRow(postEditQuery.body?.result?.structuredContent?.rows ?? [], 6, 600, "ANA-03 DuckDB post-edit query");

    await run("docker", composeArgs(["ps"]), { env });
    console.log("\n[p0-duckdb-demo-smoke] PASS");
  } finally {
    if (!keepStack) {
      await run("docker", composeArgs(["down", "-v"]), { capture: true, env }).catch((error) => {
        console.error(error.message);
      });
    }
  }
}

main().catch((error) => {
  console.error(`\n[p0-duckdb-demo-smoke] FAIL: ${error.message}`);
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
