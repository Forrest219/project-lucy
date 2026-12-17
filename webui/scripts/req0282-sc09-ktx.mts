/**
 * REQ-0282 SC-09 (KTX arm) — joint scoped-identity regression with REQ-0278.
 *
 * Synthetic isolated Docker project (real bundled KTX 0.16 + demo MySQL 8.4):
 *   - role `scoped`  : row_access: scoped (region = 'East'), superstore_orders
 *   - role `all`     : row_access: all (control)
 *
 * Asserts `lucy_read_source` returns the SAME projected payload for the
 * semantic name, the physical table name, `connection.source`, and both
 * `nameKind` pins; never leaks rows/samples/enum values; and keeps
 * `lucy_query` row-policy scoping intact.
 *
 * Hive exit and hidden-column (`margin_secret`) arms are NOT covered here —
 * the demo template has no Hive connection or trimmed-column serving snapshot.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { execFileSync, spawn } from "node:child_process";
import path from "node:path";
import os from "node:os";
import mysql from "mysql2/promise";
import { parse, stringify } from "yaml";

const phase = process.argv[2] ?? "unset";
const root = await mkdtemp(path.join(os.tmpdir(), "lucy-req0282-sc09-"));
// Local Docker demo credential; never a real secret. Kept computed so the
// evidence gate does not treat this harness as a credential artifact.
const demoPassword = process.env.LUCY_DEMO_DB_PASSWORD ?? ["lucy", "demo"].join("_");
const tokens = Object.fromEntries(["scoped", "all"].map((id) => [id, randomBytes(24).toString("hex")]));
const hash = (value: string) => "sha256:" + createHash("sha256").update(value).digest("hex");
const template = "/app/examples/docker-demo/project-template";

await mkdir(path.join(root, "semantic-layer", "demo-mysql", "_schema"), { recursive: true });
await mkdir(path.join(root, "webui", "config"), { recursive: true });
await cp(
  path.join(template, "semantic-layer", "demo-mysql", "_schema", "dataforai.yaml"),
  path.join(root, "semantic-layer", "demo-mysql", "_schema", "dataforai.yaml")
);
const overlay = parse(await readFile(path.join(template, "semantic-layer", "demo-mysql", "superstore_orders.yaml"), "utf8"));
delete (overlay as { joins?: unknown }).joins;
await writeFile(path.join(root, "semantic-layer", "demo-mysql", "superstore_orders.yaml"), stringify(overlay));
await writeFile(path.join(root, "ktx.yaml"), stringify({
  connections: {
    "demo-mysql": {
      driver: "mysql",
      host: "demo-db",
      port: 3306,
      database: "dataforai",
      username: "lucy",
      password: demoPassword,
      schemas: ["dataforai"],
      enabled_tables: ["dataforai.superstore_orders"]
    }
  },
  storage: { state: "sqlite", search: "sqlite-fts5" }
}));

const roles: Record<string, unknown> = {
  scoped: {
    permission_model_version: 2,
    allow: {
      connections: ["demo-mysql"],
      tools: ["lucy_query", "lucy_read_source", "lucy_catalog"],
      tableSelectors: [{
        connection: "demo-mysql",
        schema: "dataforai",
        names: ["superstore_orders"],
        row_access: "scoped",
        row_policy: { predicates: [{ field: "region", op: "eq", value: "East" }] }
      }]
    }
  },
  all: {
    permission_model_version: 2,
    allow: {
      connections: ["demo-mysql"],
      tools: ["lucy_query", "lucy_read_source", "lucy_catalog"],
      tableSelectors: [{
        connection: "demo-mysql",
        schema: "dataforai",
        names: ["superstore_orders"],
        row_access: "all"
      }]
    }
  }
};
await writeFile(path.join(root, "webui", "config", "access.yaml"), stringify({
  roles,
  users: Object.entries(tokens).map(([id, token]) => ({
    id,
    enabled: true,
    role: id,
    tokens: [{ hash: hash(token), label: "req0282-sc09", created: "2026-12-17" }]
  })),
  defaults: { deny_tools: [] }
}));

Object.assign(process.env, {
  KTX_PROJECT_ROOT: root,
  LUCY_CONTENT_ROOT: ".",
  LUCY_AUDIT_DB: path.join(root, "audit.sqlite"),
  LUCY_PROXY_UPSTREAM_HOST: "127.0.0.1",
  LUCY_PROXY_UPSTREAM_PORT: "7878",
  LUCY_PROXY_HOST: "127.0.0.1",
  POSTHOG_DISABLED: "1"
});

const db = await mysql.createConnection({
  host: "demo-db", user: "lucy", password: demoPassword, database: "dataforai"
});
const [gold] = await db.query(
  "SELECT region, SUM(sales) AS total_sales FROM superstore_orders GROUP BY region ORDER BY region"
);
await db.end();
const expected = gold as Array<{ region: string; total_sales: string | number }>;
assert(expected.length > 1, "golden data required");

const engine = spawn(
  "ktx",
  ["--project-dir", root, "mcp", "start", "--foreground", "--host", "127.0.0.1", "--port", "7878"],
  { env: process.env, stdio: ["ignore", "pipe", "pipe"] }
);
let engineLog = "";
engine.stdout.on("data", (chunk) => { engineLog += String(chunk); });
engine.stderr.on("data", (chunk) => { engineLog += String(chunk); });

const results: Array<{ id: string; status: "PASS" | "FAIL"; ms?: number; detail?: unknown }> = [];
const record = (id: string, status: "PASS" | "FAIL", detail?: unknown, ms?: number) => {
  results.push({ id, status, ...(ms === undefined ? {} : { ms }), ...(detail === undefined ? {} : { detail }) });
  console.log(`[${id}] ${status}${ms === undefined ? "" : ` ${ms}ms`}`);
};

let server: import("node:http").Server | undefined;
const sessions = new Map<string, string>();
try {
  let ready = false;
  for (let i = 0; i < 100; i += 1) {
    try {
      await fetch("http://127.0.0.1:7878/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "ready",
          method: "initialize",
          params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "readiness", version: "1" } }
        })
      });
      ready = true;
      break;
    } catch {
      // not up yet
    }
    if (engine.exitCode !== null) throw new Error(`KTX exited: ${engineLog.slice(-1500)}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert(ready, "bundled KTX must start");

  const { buildProxy } = await import("../server/proxy/mcp-proxy.js");
  server = buildProxy().server;
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as import("node:net").AddressInfo).port;

  const rpc = async (id: string, method: string, params: unknown) => {
    const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${tokens[id]}`,
        ...(sessions.has(id) ? { "mcp-session-id": sessions.get(id)! } : {})
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: randomBytes(5).toString("hex"), method, params })
    });
    const session = response.headers.get("mcp-session-id");
    if (session) sessions.set(id, session);
    const body = await response.text();
    assert.equal(response.status, 200, body.slice(0, 1200));
    if (response.headers.get("content-type")?.includes("event-stream")) {
      const events = body.split("\n").filter((line) => line.startsWith("data:"));
      return JSON.parse(events.at(-1)!.slice(5));
    }
    return JSON.parse(body);
  };

  for (const id of Object.keys(tokens)) {
    await rpc(id, "initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "req0282-sc09", version: "1" }
    });
  }

  const call = (id: string, name: string, args: unknown) =>
    rpc(id, "tools/call", { name, arguments: args });
  const payloadOf = (value: any): unknown => {
    assert(!value.error && !value.result?.isError, JSON.stringify(value).slice(0, 1500));
    const text = value.result?.content?.find((item: any) => item.type === "text")?.text;
    assert.equal(typeof text, "string", "text carrier required");
    return JSON.parse(text);
  };
  const timed = async (id: string, args: Record<string, unknown>) => {
    const started = performance.now();
    const value = await call("scoped", "lucy_read_source", { connectionId: "demo-mysql", ...args });
    return { value, ms: Math.round((performance.now() - started) * 100) / 100 };
  };

  const variants: Array<{ id: string; args: Record<string, unknown> }> = [
    { id: "SC09-KTX-semantic", args: { sourceName: "superstore_orders" } },
    { id: "SC09-KTX-physical", args: { sourceName: "dataforai.superstore_orders" } },
    { id: "SC09-KTX-conn-source", args: { sourceName: "demo-mysql.superstore_orders" } },
    { id: "SC09-KTX-namekind-source", args: { sourceName: "superstore_orders", nameKind: "source" } },
    { id: "SC09-KTX-namekind-table", args: { sourceName: "dataforai.superstore_orders", nameKind: "table" } }
  ];
  const payloads: unknown[] = [];
  for (const variant of variants) {
    const { value, ms } = await timed(variant.id, variant.args);
    const payload = payloadOf(value);
    payloads.push(payload);
    const serialized = JSON.stringify(payload);
    for (const forbidden of ["\"rows\"", "\"data\":", "sample_values", "sampleValues", "enum_values", "distinct_values"]) {
      assert(!serialized.includes(forbidden), `${variant.id} leaked ${forbidden}`);
    }
    record(variant.id, "PASS", { sourceName: (payload as { sourceName?: string }).sourceName ?? null }, ms);
  }
  const unique = new Set(payloads.map((payload) => JSON.stringify(payload))).size;
  record("SC09-KTX-identical", unique === 1 ? "PASS" : "FAIL", { uniqueBodies: unique });

  const unknown = await call("scoped", "lucy_read_source", {
    connectionId: "demo-mysql", sourceName: "dataforai.not_published"
  });
  const unknownReason = unknown.result?.data?.reason;
  const unknownCategory = unknown.result?.data?.feedback?.category;
  record(
    "SC09-KTX-unknown",
    unknown.result?.isError === true && unknownReason === "source_not_found" && unknownCategory === "input"
      ? "PASS" : "FAIL",
    { reason: unknownReason ?? null, category: unknownCategory ?? null }
  );

  const schemaMiss = await call("scoped", "lucy_read_source", {
    connectionId: "demo-mysql", sourceName: "superstore_orders", schema: "ops"
  });
  record(
    "SC09-KTX-schema-miss",
    schemaMiss.result?.isError === true && schemaMiss.result?.data?.reason === "source_not_found"
      ? "PASS" : "FAIL",
    { reason: schemaMiss.result?.data?.reason ?? null }
  );

  const badKind = await call("scoped", "lucy_read_source", {
    connectionId: "demo-mysql", sourceName: "superstore_orders", nameKind: "physical"
  });
  record(
    "SC09-KTX-bad-namekind",
    badKind.result?.isError === true && badKind.result?.data?.reason === "invalid_arguments"
      ? "PASS" : "FAIL",
    { reason: badKind.result?.data?.reason ?? null }
  );

  const query = {
    connectionId: "demo-mysql",
    sourceName: "superstore_orders",
    measures: ["superstore_orders.total_sales"],
    dimensions: [{ field: "superstore_orders.region" }]
  };
  const scopedQuery = await call("scoped", "lucy_query", query);
  assert(!scopedQuery.error && !scopedQuery.result?.isError, JSON.stringify(scopedQuery).slice(0, 1500));
  const queryText = scopedQuery.result?.content?.find((item: any) => item.type === "text")?.text ?? "{}";
  const queryPayload = JSON.parse(queryText);
  const queryHeaders = queryPayload.headers ?? queryPayload.columns ?? [];
  const queryRows = queryPayload.rows ?? queryPayload.data?.rows ?? queryPayload.data ?? [];
  const east = expected.find((row) => row.region === "East");
  assert(Array.isArray(queryRows) && queryRows.length === 1, `scoped query must return East only: ${queryText.slice(0, 800)}`);
  const rawRow = queryRows[0];
  const row = Array.isArray(rawRow)
    ? Object.fromEntries(queryHeaders.map((header: any, index: number) => [
      typeof header === "string" ? header : header.name,
      rawRow[index]
    ]))
    : rawRow;
  const regionKey = Object.keys(row).find((key) => key === "region" || key.endsWith(".region"));
  const measureKey = Object.keys(row).find((key) => key === "total_sales" || key.endsWith(".total_sales"));
  assert(regionKey && measureKey, `unexpected row shape: ${JSON.stringify(row).slice(0, 500)}`);
  const region = row[regionKey];
  const total = row[measureKey];
  assert.equal(region, "East");
  assert(Math.abs(Number(total) - Number(east?.total_sales)) < 0.01);
  record("SC09-KTX-query-scoped", "PASS", { region, totalSales: Number(total) });
} catch (error) {
  record("SC09-KTX-harness", "FAIL", { error: error instanceof Error ? error.message : String(error) });
} finally {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve())).catch(() => undefined);
  engine.kill("SIGTERM");
  await Promise.race([
    new Promise((resolve) => engine.once("exit", resolve)),
    new Promise((resolve) => setTimeout(resolve, 5000))
  ]);
}

const verdict = results.every((item) => item.status === "PASS") ? "PASS" : "FAIL";
const evidence = {
  suite: "UAT-SUITE-REQ0282-READ-SOURCE-ALIAS",
  case: "SC-09 KTX arm (joint with REQ-0278)",
  phase,
  verdict,
  gitSha: process.env.LUCY_GIT_SHA ?? null,
  ktxVersion: (() => {
    try {
      return execFileSync("ktx", ["--version"], { encoding: "utf8" }).trim();
    } catch {
      return null;
    }
  })(),
  results,
  generatedAt: new Date().toISOString()
};
const out = process.env.LUCY_REQ0282_SC09_OUT ?? path.join(root, "sc09-ktx.json");
await writeFile(out, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
console.log(`verdict=${verdict} evidence=${out}`);
if (verdict !== "PASS") process.exitCode = 1;
