#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";

const connectionId = process.env.LUCY_HIVE_DEMO_CONNECTION_ID ?? "hive-demo";
const endpoint = new URL(`http://127.0.0.1:${process.env.LUCY_HIVE_DEMO_MCP_PORT ?? 57897}/mcp`);
const tokenPath = process.env.LUCY_HIVE_DEMO_TOKENS_FILE;
assert.ok(tokenPath, "Set LUCY_HIVE_DEMO_TOKENS_FILE to the private JSON file for this fixture");
const tokens = JSON.parse(await readFile(tokenPath, "utf8"));
assert.ok(["full", "east", "none"].every((name) => typeof tokens[name] === "string" && tokens[name].length > 0));
assert.equal(new Set([tokens.full, tokens.east, tokens.none]).size, 3);

const rawFixture = spawnSync("webui/node_modules/.bin/tsx", ["examples/hive-demo/verify-fixture.mts"], {
  stdio: "inherit",
  timeout: 240_000
});
assert.equal(rawFixture.status, 0, "HS2 fixture verification failed");

let requestId = 0;
async function client(token, name) {
  let sessionId;
  async function rpc(method, params) {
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
        ...(method.startsWith("notifications/") ? {} : { id: ++requestId }),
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
    return { message, response };
  }

  const init = await rpc("initialize", { protocolVersion: "2025-03-26", clientInfo: { name, version: "1" }, capabilities: {} });
  sessionId = init.response.headers.get("mcp-session-id");
  assert.ok(sessionId, `${name}: missing session`);
  await rpc("notifications/initialized", {});
  return async (tool, args) => {
    const result = (await rpc("tools/call", { name: tool, arguments: args })).message?.result;
    const text = result?.content?.[0]?.text ?? "";
    const content = result?.structuredContent ?? (text.trimStart().startsWith("{") ? JSON.parse(text) : { message: text });
    return { content, denied: result?.isError === true || content.ok === false };
  };
}

const full = await client(tokens.full, "hive-full");
const east = await client(tokens.east, "hive-east");
const none = await client(tokens.none, "hive-none");
const scope = { connectionId };
const orders = "lucy_hive_demo_orders_part";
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
  assert.equal(result.denied, false, result.content.reason);
  assert.equal(result.content.jdbcInvokeCount, 1);
  assert.equal(result.content.rows?.length, 1);
  assert.equal(String(result.content.rows[0].row_count), count);
  assert.equal(result.content.rows[0].total_amount, total);
}

await expectRows(full, queryArgs([dt, eastOnly]), "2", "300.75");
await expectRows(full, queryArgs([dt]), "4", "500.75");
await expectRows(full, queryArgs([filter("dt", "gte", "2026-12-01"), filter("dt", "lte", "2026-12-02")]), "6", "700.75");
await expectRows(east, queryArgs([dt]), "2", "300.75");

for (const [call, args, reason] of [
  [full, queryArgs([]), "hive_partition_predicate_required"],
  [east, queryArgs([]), "hive_partition_predicate_required"],
  [full, queryArgs([eastOnly]), "hive_partition_predicate_skip_level"],
  [none, queryArgs([dt]), null]
]) {
  const result = await call("lucy_query", args);
  assert.equal(result.denied, true, "denial expected");
  if (reason) {
    assert.equal(result.content.reason, reason);
    assert.equal(result.content.jdbcInvokeCount, 0);
  }
}

console.log("Hive fixture and authenticated MCP smoke passed");
