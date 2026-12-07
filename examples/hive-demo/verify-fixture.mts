import assert from "node:assert/strict";
import { handleHiveMcpTool } from "../../webui/server/hive/mcp-bridge.js";
import { type HivePartitionProfile, profileFromDescribeFormatted } from "../../webui/server/hive/partition-profile.js";
import { bindHs2Connection, createManagedHs2Worker } from "../../webui/server/hive/hs2-worker.js";

const database = "lucy_hive_demo";
const connection = {
  host: "127.0.0.1",
  port: Number(process.env.LUCY_HIVE_DEMO_HS2_PORT ?? 55197),
  transport: "tcp",
  authKind: "none",
  username: "hive",
  defaultDatabase: database
} as const;

const managed = createManagedHs2Worker();
const probe = await managed.probe(connection);
assert.ok(probe.ok, JSON.stringify(probe));
assert.match(probe.serverVersion, /^4\.0\.0\b/);

const metadata = await managed.listTablesAndColumnsViaThrift(connection, database);
assert.ok(metadata.ok, JSON.stringify(metadata));
assert.deepEqual(metadata.tables.map((table) => table.name).sort(), ["fault_profile", "flip_probe", "orders_part", "people_dim"]);

const worker = bindHs2Connection(managed, connection);
async function rows(sql: string) {
  const result = await worker.execute({ connectionId: "hive-demo", sql, maxRows: 10, deadlineMs: 90000 });
  assert.ok(result.ok, JSON.stringify(result));
  assert.equal(result.value.truncated, false);
  return result.value.rows.map(Object.values);
}

for (const [predicate, expected] of [
  ["dt = '2026-12-01' AND region = 'East'", ["2", "300.75"]],
  ["dt = '2026-12-01'", ["4", "500.75"]],
  ["dt >= '2026-12-01' AND dt <= '2026-12-02'", ["6", "700.75"]]
] as const) {
  assert.deepEqual(await rows(
    `SELECT COUNT(*) AS row_count, SUM(amount) AS total_amount FROM ${database}.orders_part WHERE ${predicate}`
  ), [expected]);
}
assert.deepEqual(await rows(`SELECT COUNT(*) AS row_count FROM ${database}.people_dim`), [["3"]]);
assert.deepEqual(await rows(
  `SELECT order_id, amount FROM ${database}.orders_part WHERE dt = '2026-12-01' AND region = 'East' AND order_id = 9007199254740993`
), [["9007199254740993", "100.50"]]);

const capped = await worker.execute({
  connectionId: "hive-demo",
  sql: `SELECT customer_id FROM ${database}.people_dim`,
  maxRows: 2,
  deadlineMs: 90000
});
assert.ok(capped.ok, JSON.stringify(capped));
assert.equal(capped.value.rows.length, 2);
assert.equal(capped.value.truncated, true);

const partitionProfiles = new Map<string, HivePartitionProfile>();
for (const [table, status, keys] of [
  ["orders_part", "partitioned", ["dt", "region"]],
  ["people_dim", "unpartitioned", []],
  ["fault_profile", "unknown", []],
  ["flip_probe", "partitioned", ["dt"]]
] as const) {
  const describe = await managed.describeFormatted(connection, database, table);
  assert.ok(describe.ok, JSON.stringify(describe));
  const profile = profileFromDescribeFormatted(describe.rows);
  partitionProfiles.set(`${database}.${table}`, profile);
  assert.equal(profile.status, status);
  assert.deepEqual(profile.keys.map(({ name }) => name), keys);
}
const faultTable = `${database}.fault_profile`;
const faultProfiles = new Map([[faultTable, partitionProfiles.get(faultTable)!]]);
partitionProfiles.delete(faultTable);
const bridgeInput = {
  connectionId: "hive-demo",
  profilesByPhysicalTable: partitionProfiles,
  jdbcWorker: worker,
  deadlineMs: 90000
};
const query = `SELECT SUM(amount) AS total_amount FROM ${database}.orders_part WHERE dt >= '2026-12-01' AND dt <= '2026-12-02'`;
const explain = await handleHiveMcpTool({ ...bridgeInput, tool: "lucy_explain_query", compiledSql: query });
assert.ok(explain.handled);
assert.equal(explain.payload.jdbcInvokeCount, 0);
assert.equal(explain.payload.ok, true);

const denied = await handleHiveMcpTool({
  ...bridgeInput, tool: "lucy_query", compiledSql: `SELECT amount FROM ${database}.orders_part LIMIT 1`
});
assert.ok(denied.handled);
assert.equal(denied.payload.reason, "hive_partition_predicate_required");
assert.equal(denied.payload.jdbcInvokeCount, 0);

const executed = await handleHiveMcpTool({ ...bridgeInput, tool: "lucy_query", compiledSql: query });
assert.ok(executed.handled && executed.result.ok, JSON.stringify(executed));
assert.equal(executed.result.value.jdbcInvokeCount, 1);
assert.deepEqual(executed.result.value.rows.map(Object.values), [["700.75"]]);

const unknownDenied = await handleHiveMcpTool({
  ...bridgeInput,
  profilesByPhysicalTable: faultProfiles,
  tool: "lucy_query",
  compiledSql: `SELECT COUNT(*) FROM ${faultTable} WHERE event_id = 1`
});
assert.ok(unknownDenied.handled);
assert.equal(unknownDenied.payload.reason, "hive_partition_status_unknown");
assert.equal(unknownDenied.payload.jdbcInvokeCount, 0);

const cancelStarted = Date.now();
const slow = worker.execute({
  connectionId: "hive-demo",
  sql: "SELECT reflect('java.lang.Thread', 'sleep', CAST(60000 AS BIGINT)) AS slept",
  maxRows: 1,
  deadlineMs: 90000,
  correlationId: "fixture-cancel"
});
await new Promise((resolve) => setTimeout(resolve, 4000));
worker.cancel?.("fixture-cancel");
const canceled = await slow;
const cancelMs = Date.now() - cancelStarted;
assert.ok(!canceled.ok, JSON.stringify(canceled));
assert.equal(canceled.failure.reason, "hive_jdbc_canceled", canceled.failure.detail);
assert.equal(canceled.failure.terminalState, "canceled", canceled.failure.detail);
assert.ok(cancelMs < 15000, `cancel took ${cancelMs}ms`);
console.log(`HS2 cancel: server confirmed CANCELED ${cancelMs}ms after start (requested at 4000ms)`);
console.log(`HS2 ${probe.serverVersion}: frozen rows, aggregates, partition metadata, unknown profile and numeric strings verified`);
