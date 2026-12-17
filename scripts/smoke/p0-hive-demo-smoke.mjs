#!/usr/bin/env node
// Self-contained Hive demo smoke: compose up -> raw HS2 fixture check -> provision through the admin
// API -> authenticated MCP assertions. Needs Docker; everything else is generated or read from the
// private secret directory. See examples/hive-demo/README.md.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmod, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes, randomUUID } from "node:crypto";
import { ensureWebuiBootstrapToken } from "./ensure-webui-bootstrap-token.mjs";
import {
  DATABASE, FLIP_SOURCE, ORDERS_SOURCE, provisionHiveDemo, readOrCreateSecret
} from "../../examples/hive-demo/provision.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const project = process.env.LUCY_HIVE_DEMO_COMPOSE_PROJECT ?? "lucy-hive-demo";
const composeFile = path.join(root, "deploy/compose/docker-compose.hive-demo.yml");
const webPort = process.env.LUCY_HIVE_DEMO_WEBUI_PORT ?? "55198";
const mcpPort = process.env.LUCY_HIVE_DEMO_MCP_PORT ?? "57897";
const connectionId = process.env.LUCY_HIVE_DEMO_CONNECTION_ID ?? "hive-demo";
const secretDir = process.env.LUCY_HIVE_DEMO_SECRET_DIR ?? path.join(root, "inbox/hive-demo-secrets");
const skipCompose = process.env.LUCY_HIVE_DEMO_SKIP_COMPOSE === "1";
const upTimeoutMs = Number(process.env.LUCY_HIVE_DEMO_UP_TIMEOUT_S ?? 1500) * 1000;
const endpoint = new URL(`http://127.0.0.1:${mcpPort}/mcp`);

const composeEnv = {
  ...process.env,
  LUCY_HIVE_DEMO_SECRET_DIR: secretDir,
  LUCY_HIVE_DEMO_WEBUI_PORT: webPort,
  LUCY_HIVE_DEMO_MCP_PORT: mcpPort
};

function compose(args, options = {}) {
  const full = ["compose", "-f", composeFile, "-p", project, ...args];
  console.log(`[hive-smoke] $ docker ${full.join(" ")}`);
  const result = spawnSync("docker", full, { cwd: root, env: options.env ?? composeEnv, encoding: "utf8", stdio: options.capture ? "pipe" : "inherit", timeout: options.timeoutMs });
  assert.equal(result.status, 0, `docker compose ${args[0]} failed (exit ${result.status})${result.stderr ? `: ${result.stderr.slice(0, 400)}` : ""}`);
  return result.stdout ?? "";
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForLucyHealthy() {
  const container = `${project}-lucy-1`;
  const deadline = Date.now() + upTimeoutMs;
  while (Date.now() < deadline) {
    const status = spawnSync("docker", ["inspect", "-f", "{{.State.Health.Status}}", container], { encoding: "utf8" }).stdout.trim();
    if (status === "healthy") return;
    await sleep(5000);
  }
  throw new Error(`${container} was not healthy within ${upTimeoutMs / 1000}s; read the HS2 and Lucy container logs before retrying`);
}

const FLIP_DDL = {
  restore: [
    `DROP TABLE IF EXISTS ${DATABASE}.flip_probe`,
    `CREATE TABLE ${DATABASE}.flip_probe (event_id BIGINT, amount DECIMAL(18,2)) PARTITIONED BY (dt STRING) STORED AS ORC TBLPROPERTIES ('transactional'='false')`,
    `INSERT OVERWRITE TABLE ${DATABASE}.flip_probe PARTITION (dt='2026-12-01') VALUES (1, 10.00)`
  ],
  // DESCRIBE FORMATTED prints this key like a section header, so the profile becomes undecidable.
  demote: [
    `DROP TABLE IF EXISTS ${DATABASE}.flip_probe`,
    `CREATE TABLE ${DATABASE}.flip_probe (event_id BIGINT, amount DECIMAL(18,2)) PARTITIONED BY (\`#shard\` STRING) STORED AS ORC TBLPROPERTIES ('transactional'='false')`
  ]
};

function beeline(statements) {
  const script = `${statements.join(";\n")};`;
  compose(["exec", "-T", "hs2", "/opt/hive/bin/beeline", "-u", "jdbc:hive2://127.0.0.1:10000/default", "-n", "hive", "-e", script], { timeoutMs: 240_000 });
}

async function mcpClient(token, name) {
  let sessionId;
  async function rpc(method, params) {
    const requestId = method.startsWith("notifications/") ? undefined : randomUUID();
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${token}`,
        ...(sessionId ? { "mcp-session-id": sessionId } : {})
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        ...(requestId ? { id: requestId } : {}),
        method, params
      }),
      signal: AbortSignal.timeout(90_000)
    });
    const text = await response.text();
    assert.ok(response.ok, `${name} ${method}: HTTP ${response.status}`);
    const payload = text.startsWith("event:")
      ? text.split("\n").find((line) => line.startsWith("data: "))?.slice(6)
      : text;
    const message = payload ? JSON.parse(payload) : null;
    assert.ok(!message?.error, `${name} ${method}: RPC ${message?.error?.code}`);
    if (requestId) assert.equal(message?.id, requestId, `${name} ${method}: mismatched response ID`);
    return { message, response, requestId };
  }

  const init = await rpc("initialize", { protocolVersion: "2025-03-26", clientInfo: { name, version: "1" }, capabilities: {} });
  sessionId = init.response.headers.get("mcp-session-id");
  assert.ok(sessionId, `${name}: missing session`);
  await rpc("notifications/initialized", {});
  return async (tool, args) => {
    const { message, requestId } = await rpc("tools/call", { name: tool, arguments: args });
    const result = message?.result;
    const text = result?.content?.[0]?.text ?? "";
    const content = result?.structuredContent ?? (text.trimStart().startsWith("{") ? JSON.parse(text) : { message: text });
    return { content, data: result?.data, denied: result?.isError === true || content.ok === false, requestId, userId: name };
  };
}

const reasonOf = (content) => String(content.reason ?? content.error?.reason ?? content.message ?? JSON.stringify(content));

export function assertRefusal(result, { reason, acl = false, tool = "lucy_query" }) {
  assert.equal(result.denied, true, `${reason}: denial expected`);
  // REQ-0278 §4.3 — 公开 `data.reason` 只保留稳定一级类目；详细码只进审计
  // `decision_reason`（由 assertRefusalAudit 校验）。
  const publicReason = reason.split(":", 1)[0];
  const responseReason = result.data?.reason ?? result.content.reason ?? result.content.error?.reason ??
    result.content.message?.match(/^(?:Access denied|Invalid arguments): ([^\s]+)/)?.[1]?.replace(/\.$/, "")?.split(":", 1)[0];
  assert.equal(responseReason, publicReason, `${tool}: unexpected public refusal reason`);
  if (!acl || result.content.jdbcInvokeCount !== undefined) {
    assert.equal(result.content.jdbcInvokeCount, 0, `${reason}: HS2 must not run`);
  }
}

export function assertRefusalAudit(row, expected) {
  assert.equal(row.userId, expected.userId, `${row.requestId}: audit Agent`);
  assert.equal(row.tool, expected.tool, `${row.requestId}: audit tool`);
  assert.equal(row.outcome, expected.outcome, `${row.requestId}: audit outcome`);
  assert.equal(row.decisionReason, expected.reason, `${row.requestId}: audit reason`);
  assert.equal(row.executionStatus, "not_executed", `${row.requestId}: audit execution state`);
}

async function main() {
  const gitSha = process.env.LUCY_GIT_SHA ?? execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  const gitDirty = process.env.LUCY_GIT_DIRTY
    ?? (execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).trim() ? "1" : "0");
  await mkdir(secretDir, { recursive: true, mode: 0o700 });
  await chmod(secretDir, 0o700);
  await ensureWebuiBootstrapToken(secretDir);
  await readOrCreateSecret(path.join(secretDir, "hive-ldap-password"), () => `Ldap!${randomBytes(12).toString("hex")}`);
  if (!skipCompose) {
    compose(["--profile", "lucy", "up", "-d", ...(process.env.LUCY_HIVE_DEMO_SKIP_BUILD === "1" ? [] : ["--build"])], {
      env: { ...composeEnv, LUCY_GIT_SHA: gitSha, LUCY_GIT_DIRTY: gitDirty }
    });
  }
  await waitForLucyHealthy();
  console.log(`[hive-smoke] candidate gitSha=${gitSha} dirty=${gitDirty}`);

  beeline(FLIP_DDL.restore); // a crashed earlier run may have left flip_probe demoted
  const rawFixture = spawnSync(path.join(root, "webui/node_modules/.bin/tsx"), ["examples/hive-demo/verify-fixture.mts"], {
    cwd: root, stdio: "inherit", timeout: 240_000
  });
  assert.equal(rawFixture.status, 0, "HS2 fixture verification failed");

  const { api, tokens } = await provisionHiveDemo({ origin: `http://127.0.0.1:${webPort}`, secretDir, connectionId });
  assert.equal(new Set(Object.values(tokens)).size, 3, "expected three distinct agent tokens");
  try {
    await assertMcp(api, tokens);
  } finally {
    beeline(FLIP_DDL.restore);
    await api.call("POST", `/api/admin/hive/connections/${connectionId}/sync-metadata`, { database: DATABASE }, { allowFailure: true });
  }
  console.log("Hive fixture and authenticated MCP smoke passed");
}

async function assertMcp(api, tokens) {
  const full = await mcpClient(tokens.full, "hive-full");
  const east = await mcpClient(tokens.east, "hive-east");
  const none = await mcpClient(tokens.none, "hive-none");
  const scope = { connectionId };
  const orders = ORDERS_SOURCE;
  const catalog = await full("lucy_catalog", scope);
  assert.equal(catalog.denied, false);
  const partitioned = catalog.content.sources.find((source) => source.connectionId === connectionId && source.sourceName === orders);
  assert.equal(partitioned?.partitionStatus, "partitioned");
  assert.deepEqual(partitioned.partitionKeys.map(({ name }) => name), ["dt", "region"]);

  const connections = await full("connection_list", {});
  assert.ok(connections.content.connections.includes(connectionId));
  const measures = [`${orders}.row_count`, `${orders}.total_amount`];
  const filter = (field, op, value) => ({ field: `${orders}.${field}`, op, value });
  const dt = filter("dt", "eq", "2026-12-01");
  const eastOnly = filter("region", "eq", "East");
  const queryArgs = (filters) => ({ ...scope, measures, filters, limit: 10 });
  const explain = await full("lucy_explain_query", queryArgs([dt]));
  assert.equal(explain.denied, false);
  assert.equal(explain.content.jdbcInvokeCount, 0);

  async function expectRows(call, args, count, total) {
    const result = await call("lucy_query", args);
    assert.equal(result.denied, false, reasonOf(result.content));
    assert.equal(result.content.jdbcInvokeCount, 1);
    assert.equal(result.content.rows?.length, 1);
    assert.equal(String(result.content.rows[0].row_count), count);
    assert.equal(result.content.rows[0].total_amount, total);
  }
  const refusals = [];
  async function expectDenied(call, args, reason, { acl = false, tool = "lucy_query" } = {}) {
    const result = await call(tool, args);
    assertRefusal(result, { reason, acl, tool });
    refusals.push({ requestId: result.requestId, userId: result.userId, tool, reason, outcome: acl ? "denied" : "error" });
  }

  await expectRows(full, queryArgs([dt, eastOnly]), "2", "300.75");
  await expectRows(full, queryArgs([dt]), "4", "500.75");
  await expectRows(full, queryArgs([filter("dt", "gte", "2026-12-01"), filter("dt", "lte", "2026-12-02")]), "6", "700.75");
  await expectRows(east, queryArgs([dt]), "2", "300.75");

  // HIVE-05 ①–④: the gate answers before HS2 with a stable code.
  for (const [call, args, reason] of [
    [full, { ...scope, measures }, "hive_partition_predicate_required"],
    [full, queryArgs([]), "hive_partition_predicate_required"],
    [east, queryArgs([]), "hive_partition_predicate_required"],
    [full, queryArgs([eastOnly]), "hive_partition_predicate_skip_level"]
  ]) {
    await expectDenied(call, args, reason);
  }
  await expectDenied(none, queryArgs([dt]), "tool_forbidden", { acl: true });

  // HIVE-05 ⑤: the MCP Hive query shape rejects inline window measures before compilation.
  await expectDenied(full, {
    ...scope, limit: 10,
    measures: [{ expr: "sum(amount) over (partition by dt)", name: "windowed" }, `${orders}.row_count`]
  }, "invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped");

  // HIVE-05 ⑦: raw SQL is refused at MCP admission. Hive AST protections have separate unit coverage.
  for (const sql of [
    `DROP TABLE ${DATABASE}.people_dim`, `INSERT INTO ${DATABASE}.people_dim VALUES ('x', 'X')`,
    "SELECT 1; SELECT 2", "ADD JAR /tmp/evil.jar", "SET hive.exec.mode.local.auto=false", `USE ${DATABASE}`
  ]) {
    await expectDenied(full, { ...scope, sql }, "raw_query_forbidden", { acl: true });
  }
  await expectDenied(full, { ...scope, query: "SELECT 1" }, "raw_query_forbidden", {
    acl: true, tool: "lucy_explain_query"
  });

  // HIVE-05 ⑥ path 1: an undecidable table that was never enabled is refused by access control.
  await expectDenied(full, {
    ...scope, limit: 5, dimensions: [{ field: "lucy_hive_demo_fault_profile.event_id" }]
  }, `table_forbidden:${DATABASE}.fault_profile`, { acl: true });

  // HIVE-05 ⑥ path 2: an enabled table that degrades to unknown is refused by the gate.
  const flipArgs = (filters) => ({ ...scope, measures: [`${FLIP_SOURCE}.row_count`], filters, limit: 5 });
  const beforeFlip = await full("lucy_query", flipArgs([{ field: `${FLIP_SOURCE}.dt`, op: "eq", value: "2026-12-01" }]));
  assert.equal(beforeFlip.denied, false, reasonOf(beforeFlip.content));
  assert.equal(String(beforeFlip.content.rows?.[0]?.row_count), "1");
  beeline(FLIP_DDL.demote);
  const sync = await api.call("POST", `/api/admin/hive/connections/${connectionId}/sync-metadata`, { database: DATABASE });
  assert.equal(sync.data.tables.find(({ name }) => name === "flip_probe")?.partitionStatus, "unknown");
  const saved = (await api.call("GET", "/api/admin/hive/connections")).data.hive.find(({ id }) => id === connectionId);
  assert.ok(saved?.enabledTables.includes(`${DATABASE}.flip_probe`), "demotion removed flip_probe from enabled_tables");
  await expectDenied(full, flipArgs([{ field: `${FLIP_SOURCE}.event_id`, op: "eq", value: 1 }]),
    "hive_partition_status_unknown");

  // Audit writes can lag the response. Correlate only the unique requests from this run.
  const pending = new Map(refusals.map((refusal) => [refusal.requestId, refusal]));
  const deadline = Date.now() + 15_000;
  while (pending.size && Date.now() < deadline) {
    const { data } = await api.call("GET", "/api/admin/audit?limit=300");
    for (const row of data.entries) {
      const expected = pending.get(row.requestId);
      if (!expected) continue;
      assertRefusalAudit(row, expected);
      pending.delete(row.requestId);
    }
    if (pending.size) await sleep(500);
  }
  assert.equal(pending.size, 0, `Missing audit rows for ${[...pending.keys()].join(", ")}`);

  // The frozen truth is unchanged after all the denials.
  await expectRows(full, queryArgs([dt]), "4", "500.75");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
