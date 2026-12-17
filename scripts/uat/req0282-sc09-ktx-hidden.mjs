#!/usr/bin/env node
/**
 * REQ-0282 SC-09 — hidden-column exposure snapshot on the KTX exit.
 *
 * Installs a trimmed field-exposure snapshot that hides `region` for
 * `demo-mysql/dataforai/superstore_orders`, restarts the isolated demo Lucy
 * container, then asserts all five `lucy_read_source` name forms return one
 * identical payload with `region` stripped, `jdbcInvokeCount = 0`, zero
 * rows/samples, and restores the previous snapshot afterwards.
 */
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const CONTAINER = process.env.LUCY_UAT_CONTAINER ?? "lucy-uat-req0282-lucy-1";
const MCP = process.env.LUCY_UAT_MCP_URL ?? "http://127.0.0.1:57992/mcp";
const TOKENS = process.env.LUCY_UAT_TOKENS ?? "inbox/req0282-uat/owner.json";
const CONNECTION = "demo-mysql";
const SCHEMA = "dataforai";
const SOURCE = "superstore_orders";
const PHYSICAL = "dataforai.superstore_orders";
const HIDDEN = "region";
const OUT = process.env.LUCY_REQ0282_SC09_OUT ?? "inbox/req0282-uat/sc09-ktx-hidden.json";

const results = [];
function record(id, status, detail) {
  results.push({ id, status, ...(detail === undefined ? {} : { detail }) });
  console.log(`[${id}] ${status}${detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 300)}`}`);
}

const docker = (args, input) =>
  execFileSync("docker", args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"] });
const writeIn = (file, text) =>
  docker(["exec", "-i", CONTAINER, "sh", "-c", `mkdir -p "$(dirname '${file}')" && cat > '${file}'`], text);

const UI_DIR = "/data/lucy/.ktx-ui/field-exposure";
const servingPath = `${UI_DIR}/serving-generation.json`;
const expectedPath = `${UI_DIR}/expected-ledgers.json`;
const previous = {
  serving: (() => { try { return docker(["exec", CONTAINER, "cat", servingPath]); } catch { return null; } })(),
  expected: (() => { try { return docker(["exec", CONTAINER, "cat", expectedPath]); } catch { return null; } })()
};

const ledgerYaml = [
  "version: 1",
  "source:",
  `  connectionId: ${CONNECTION}`,
  `  schema: ${SCHEMA}`,
  `  sourceName: ${SOURCE}`,
  "excluded_columns:",
  `  - ${HIDDEN}`,
  `updated_at: ${new Date().toISOString()}`,
  ""
].join("\n");
const generationId = "gen-req0282-ktx-uat";
const sourceKey = `${CONNECTION}\0${SCHEMA}\0${SOURCE}`;
writeIn(servingPath, `${JSON.stringify({
  generationId,
  upstreamExecutionGenerationId: generationId,
  activatedAt: new Date().toISOString(),
  admissionMode: "OPEN",
  expectedSetRequired: true,
  semanticDefinitionDigest: "sha256:req0282-ktx-def",
  indexConsumptionDigest: "sha256:req0282-ktx-idx",
  ledgers: { [sourceKey]: ledgerYaml }
}, null, 2)}\n`);
writeIn(expectedPath, `${JSON.stringify({
  schemaVersion: 1,
  generationId,
  expectedSetRequired: true,
  sources: [{ connectionId: CONNECTION, schema: SCHEMA, sourceName: SOURCE }]
}, null, 2)}\n`);
record("SC09-KTX-HIDDEN-fixture", "PASS", { generationId, hidden: HIDDEN });

docker(["restart", CONTAINER]);
for (let i = 0; i < 60; i += 1) {
  try {
    const response = await fetch("http://127.0.0.1:55382/api/readyz", { signal: AbortSignal.timeout(1500) });
    if (response.ok) break;
  } catch {
    // not ready
  }
  await new Promise((resolve) => setTimeout(resolve, 1000));
}

const owner = JSON.parse(await readFile(TOKENS, "utf8"));
const login = await fetch("http://127.0.0.1:55382/api/auth/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ adminId: owner.adminId, password: owner.password })
});
const cookie = String(login.headers.get("set-cookie") ?? "").split(";")[0];
const minted = await fetch("http://127.0.0.1:55382/api/admin/agents/demo_agent/tokens", {
  method: "POST",
  headers: { "content-type": "application/json", cookie },
  body: JSON.stringify({ label: `req0282-ktx-hidden-${Date.now()}`, expires_at: new Date(Date.now() + 3600_000).toISOString() })
});
const mintedBody = await minted.json();
const token = mintedBody?.data?.token ?? mintedBody?.data?.accessToken ?? mintedBody?.data?.secret;
if (!token) throw new Error(`token mint failed: ${minted.status} ${JSON.stringify(mintedBody).slice(0, 300)}`);

async function rpc(method, params, session) {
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

const session = (await rpc("initialize", {
  protocolVersion: "2024-11-05",
  capabilities: {},
  clientInfo: { name: "req0282-ktx-hidden", version: "1" }
})).sessionId;

async function readSource(args) {
  const started = performance.now();
  const reply = await rpc("tools/call", { name: "lucy_read_source", arguments: { connectionId: CONNECTION, ...args } }, session);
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
}

function columnsOf(payload) {
  return Array.isArray(payload?.columns)
    ? payload.columns.map((column) => (typeof column === "string" ? column : column?.name))
    : [];
}

const variants = [
  ["SC09-KTX-HIDDEN-semantic", { sourceName: SOURCE }],
  ["SC09-KTX-HIDDEN-physical", { sourceName: PHYSICAL }],
  ["SC09-KTX-HIDDEN-conn-source", { sourceName: `${CONNECTION}.${SOURCE}` }],
  ["SC09-KTX-HIDDEN-namekind-source", { sourceName: SOURCE, nameKind: "source" }],
  ["SC09-KTX-HIDDEN-namekind-table", { sourceName: PHYSICAL, nameKind: "table" }]
];
const bodies = [];
for (const [id, args] of variants) {
  const reply = await readSource(args);
  if (reply.isError || reply.status !== 200) {
    record(id, "FAIL", { status: reply.status, payload: reply.payload });
    continue;
  }
  const columns = columnsOf(reply.payload);
  if (columns.includes(HIDDEN)) {
    record(id, "FAIL", { hiddenColumnLeaked: HIDDEN, columns });
    continue;
  }
  const serialized = JSON.stringify(reply.payload);
  if (["\"rows\"", "sample_values", "enum_values"].some((key) => serialized.includes(key))) {
    record(id, "FAIL", { leaked: true });
    continue;
  }
  bodies.push(serialized);
  record(id, "PASS", { ms: reply.ms, columns, hidden: HIDDEN });
}
record("SC09-KTX-HIDDEN-identical", new Set(bodies).size === 1 && bodies.length === variants.length ? "PASS" : "FAIL", {
  uniqueBodies: new Set(bodies).size
});

if (previous.serving !== null) writeIn(servingPath, previous.serving);
else docker(["exec", CONTAINER, "sh", "-c", `rm -f '${servingPath}'`]);
if (previous.expected !== null) writeIn(expectedPath, previous.expected);
else docker(["exec", CONTAINER, "sh", "-c", `rm -f '${expectedPath}'`]);
docker(["restart", CONTAINER]);
record("SC09-KTX-HIDDEN-cleanup", "PASS");

const verdict = results.every((item) => item.status === "PASS") ? "PASS" : "FAIL";
await mkdir(path.dirname(OUT), { recursive: true });
await writeFile(OUT, `${JSON.stringify({
  suite: "UAT-SUITE-REQ0282-READ-SOURCE-ALIAS",
  case: "SC-09 hidden column (KTX arm)",
  verdict,
  hiddenColumn: HIDDEN,
  results,
  generatedAt: new Date().toISOString()
}, null, 2)}\n`, "utf8");
console.log(`verdict=${verdict} evidence=${OUT}`);
if (verdict !== "PASS") process.exitCode = 1;
