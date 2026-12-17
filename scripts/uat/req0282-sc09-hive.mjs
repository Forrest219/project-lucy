#!/usr/bin/env node
/**
 * REQ-0282 SC-09 (Hive arm) — joint scoped-identity regression with REQ-0278.
 *
 * Reuses the running `lucy-hive-demo` stack provisioned by
 * `npm run smoke:p0:hive-demo` (HiveServer2 4.0.0 + real Lucy + scoped
 * `hive_east` role, region = 'East', tokens in
 * `inbox/hive-demo-secrets/mcp-tokens.json`).
 *
 * Asserts `lucy_read_source` returns the SAME metadata-only projection for the
 * semantic name, physical table name, `connection.source` and both `nameKind`
 * pins on the Hive exit; negatives stay indistinguishable; zero rows/samples.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const MCP = process.env.LUCY_HIVE_DEMO_MCP_URL ?? "http://127.0.0.1:57897/mcp";
const TOKENS = process.env.LUCY_HIVE_DEMO_TOKENS
  ?? "inbox/hive-demo-secrets/mcp-tokens.json";
const CONNECTION = "hive-demo";
const SOURCE = "lucy_hive_demo_orders_part";
const PHYSICAL = "lucy_hive_demo.orders_part";
const OUT = process.env.LUCY_REQ0282_SC09_OUT ?? "inbox/req0282-uat/sc09-hive.json";

const results = [];
function record(id, status, detail) {
  results.push({ id, status, ...(detail === undefined ? {} : { detail }) });
  console.log(`[${id}] ${status}${detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 300)}`}`);
}

async function rpc(token, method, params, session) {
  const response = await fetch(MCP, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${token}`,
      ...(session ? { "mcp-session-id": session } : {})
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: Math.random().toString(16).slice(2), method, params })
  });
  const sessionId = response.headers.get("mcp-session-id") ?? session;
  const text = await response.text();
  const body = response.headers.get("content-type")?.includes("event-stream")
    ? JSON.parse(text.split("\n").filter((line) => line.startsWith("data:")).at(-1).slice(5))
    : JSON.parse(text);
  return { status: response.status, body, sessionId };
}

const tokens = JSON.parse(await readFile(TOKENS, "utf8"));
const east = await rpc(tokens.east, "initialize", {
  protocolVersion: "2024-11-05",
  capabilities: {},
  clientInfo: { name: "req0282-sc09-hive", version: "1" }
});
record("SC09-HIVE-initialize", east.status === 200 ? "PASS" : "FAIL", { status: east.status });

const call = async (args) => {
  const started = performance.now();
  const reply = await rpc(tokens.east, "tools/call", {
    name: "lucy_read_source",
    arguments: { connectionId: CONNECTION, ...args }
  }, east.sessionId);
  const ms = Math.round((performance.now() - started) * 100) / 100;
  const result = reply.body?.result;
  const text = result?.content?.find((item) => item.type === "text")?.text;
  let payload;
  try {
    payload = JSON.parse(text ?? "{}");
  } catch {
    payload = text;
  }
  return { status: reply.status, isError: result?.isError === true, payload, data: result?.data, ms };
};

const variants = [
  ["SC09-HIVE-semantic", { sourceName: SOURCE }],
  ["SC09-HIVE-physical", { sourceName: PHYSICAL }],
  ["SC09-HIVE-conn-source", { sourceName: `${CONNECTION}.${SOURCE}` }],
  ["SC09-HIVE-namekind-source", { sourceName: SOURCE, nameKind: "source" }],
  ["SC09-HIVE-namekind-table", { sourceName: PHYSICAL, nameKind: "table" }]
];
const bodies = [];
for (const [id, args] of variants) {
  const reply = await call(args);
  if (reply.isError || reply.status !== 200) {
    record(id, "FAIL", { status: reply.status, payload: reply.payload });
    continue;
  }
  const serialized = JSON.stringify(reply.payload);
  const forbidden = ["\"rows\"", "sample_values", "sampleValues", "enum_values", "distinct_values", "preview_rows"];
  const leaked = forbidden.filter((key) => serialized.includes(key));
  if (leaked.length > 0) {
    record(id, "FAIL", { leaked });
    continue;
  }
  if ((reply.payload?.jdbcInvokeCount ?? 0) !== 0) {
    record(id, "FAIL", { jdbcInvokeCount: reply.payload?.jdbcInvokeCount });
    continue;
  }
  bodies.push(serialized);
  record(id, "PASS", { ms: reply.ms, sourceName: reply.payload?.sourceName ?? null });
}
record("SC09-HIVE-identical", new Set(bodies).size === 1 && bodies.length === variants.length ? "PASS" : "FAIL", {
  uniqueBodies: new Set(bodies).size
});

const unknown = await call({ sourceName: "lucy_hive_demo.not_published" });
record(
  "SC09-HIVE-unknown",
  unknown.isError && unknown.data?.reason === "source_not_found" && unknown.data?.feedback?.category === "input"
    ? "PASS" : "FAIL",
  { reason: unknown.data?.reason ?? null, category: unknown.data?.feedback?.category ?? null }
);

const schemaMiss = await call({ sourceName: SOURCE, schema: "ops" });
record(
  "SC09-HIVE-schema-miss",
  schemaMiss.isError && schemaMiss.data?.reason === "source_not_found" ? "PASS" : "FAIL",
  { reason: schemaMiss.data?.reason ?? null }
);

const badKind = await call({ sourceName: SOURCE, nameKind: "physical" });
record(
  "SC09-HIVE-bad-namekind",
  badKind.isError && badKind.data?.reason === "invalid_arguments" ? "PASS" : "FAIL",
  { reason: badKind.data?.reason ?? null }
);

const unauthorized = await rpc(tokens.none, "initialize", {
  protocolVersion: "2024-11-05",
  capabilities: {},
  clientInfo: { name: "req0282-sc09-hive-none", version: "1" }
});
const noneReply = await rpc(tokens.none, "tools/call", {
  name: "lucy_read_source",
  arguments: { connectionId: CONNECTION, sourceName: SOURCE }
}, unauthorized.sessionId);
record(
  "SC09-HIVE-unauthorized-tool",
  noneReply.body?.result?.isError === true || Boolean(noneReply.body?.error) ? "PASS" : "FAIL",
  { reason: noneReply.body?.result?.data?.reason ?? noneReply.body?.error?.data?.reason ?? null }
);

const verdict = results.every((item) => item.status === "PASS") ? "PASS" : "FAIL";
const evidence = {
  suite: "UAT-SUITE-REQ0282-READ-SOURCE-ALIAS",
  case: "SC-09 Hive arm (joint with REQ-0278)",
  verdict,
  mcp: MCP,
  results,
  generatedAt: new Date().toISOString()
};
await mkdir(path.dirname(OUT), { recursive: true });
await writeFile(OUT, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
console.log(`verdict=${verdict} evidence=${OUT}`);
if (verdict !== "PASS") process.exitCode = 1;
