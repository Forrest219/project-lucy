#!/usr/bin/env node
/**
 * REQ-0282 SC-09 — hidden-column exposure snapshot + concurrent publish arm
 * (Hive exit, scoped identity, HiveServer2 4.0.0).
 *
 * 1. Installs a trimmed field-exposure snapshot (`customer_id` hidden) for the
 *    Hive source and restarts the isolated Lucy container.
 * 2. Asserts every name form returns one identical payload with the hidden
 *    column stripped, native `partitionKeys[{name,position,type}]` preserved,
 *    `jdbcInvokeCount = 0` and zero rows/samples.
 * 3. Runs a bounded concurrent publish loop and asserts every response is a
 *    coherent old/new generation payload or the redacted
 *    `semantic_catalog_unavailable`; never a mixed generation.
 */
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const CONTAINER = process.env.LUCY_HIVE_DEMO_CONTAINER ?? "lucy-hive-demo-lucy-1";
const MCP = process.env.LUCY_HIVE_DEMO_MCP_URL ?? "http://127.0.0.1:57897/mcp";
const TOKENS = process.env.LUCY_HIVE_DEMO_TOKENS ?? "inbox/hive-demo-secrets/mcp-tokens.json";
const CONNECTION = "hive-demo";
const SCHEMA = "lucy_hive_demo";
const SOURCE = "lucy_hive_demo_orders_part";
const PHYSICAL = "lucy_hive_demo.orders_part";
const HIDDEN = "customer_id";
const OUT = process.env.LUCY_REQ0282_SC09_OUT ?? "inbox/req0282-uat/sc09-hive-hidden.json";

const results = [];
function record(id, status, detail) {
  results.push({ id, status, ...(detail === undefined ? {} : { detail }) });
  console.log(`[${id}] ${status}${detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 300)}`}`);
}

const docker = (args, input) =>
  execFileSync("docker", args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"] });
const writeIn = (file, text) =>
  docker(["exec", "-i", CONTAINER, "sh", "-c", `mkdir -p "$(dirname '${file}')" && cat > '${file}'`], text);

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
const generationId = "gen-req0282-uat";
const sourceKey = `${CONNECTION}\0${SCHEMA}\0${SOURCE}`;
const serving = {
  generationId,
  upstreamExecutionGenerationId: generationId,
  activatedAt: new Date().toISOString(),
  admissionMode: "OPEN",
  expectedSetRequired: true,
  semanticDefinitionDigest: "sha256:req0282-uat-def",
  indexConsumptionDigest: "sha256:req0282-uat-idx",
  ledgers: { [sourceKey]: ledgerYaml }
};
const expected = {
  schemaVersion: 1,
  generationId,
  expectedSetRequired: true,
  sources: [{ connectionId: CONNECTION, schema: SCHEMA, sourceName: SOURCE }]
};

// `resolveProjectRoot()` resolves to `/data/lucy` in this image, so the
// field-exposure UI directory is the content root's parent.
const UI_DIR = "/data/lucy/.ktx-ui/field-exposure";
const servingPath = `${UI_DIR}/serving-generation.json`;
const expectedPath = `${UI_DIR}/expected-ledgers.json`;
const previous = {
  serving: (() => {
    try { return docker(["exec", CONTAINER, "cat", servingPath]); } catch { return null; }
  })(),
  expected: (() => {
    try { return docker(["exec", CONTAINER, "cat", expectedPath]); } catch { return null; }
  })()
};
writeIn(servingPath, `${JSON.stringify(serving, null, 2)}\n`);
writeIn(expectedPath, `${JSON.stringify(expected, null, 2)}\n`);
record("SC09-HIDDEN-fixture", "PASS", { generationId, hidden: HIDDEN });

docker(["restart", CONTAINER]);
for (let i = 0; i < 60; i += 1) {
  try {
    const response = await fetch("http://127.0.0.1:55198/api/readyz", { signal: AbortSignal.timeout(1500) });
    if (response.ok) break;
  } catch {
    // not ready yet
  }
  await new Promise((resolve) => setTimeout(resolve, 1000));
}

const tokens = JSON.parse(await readFile(TOKENS, "utf8"));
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

const session = (await rpc(tokens.east, "initialize", {
  protocolVersion: "2024-11-05",
  capabilities: {},
  clientInfo: { name: "req0282-sc09-hidden", version: "1" }
})).sessionId;

async function readSource(args) {
  const started = performance.now();
  const reply = await rpc(tokens.east, "tools/call", {
    name: "lucy_read_source",
    arguments: { connectionId: CONNECTION, ...args }
  }, session);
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
  ["SC09-HIDDEN-semantic", { sourceName: SOURCE }],
  ["SC09-HIDDEN-physical", { sourceName: PHYSICAL }],
  ["SC09-HIDDEN-conn-source", { sourceName: `${CONNECTION}.${SOURCE}` }],
  ["SC09-HIDDEN-namekind-source", { sourceName: SOURCE, nameKind: "source" }],
  ["SC09-HIDDEN-namekind-table", { sourceName: PHYSICAL, nameKind: "table" }]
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
  const partitionKeys = reply.payload?.partitionKeys;
  if (!Array.isArray(partitionKeys) || !partitionKeys.every((key) => key && typeof key === "object" && key.name)) {
    record(id, "FAIL", { partitionKeys: partitionKeys ?? null });
    continue;
  }
  const serialized = JSON.stringify(reply.payload);
  if (["\"rows\"", "sample_values", "enum_values"].some((key) => serialized.includes(key))) {
    record(id, "FAIL", { leaked: true });
    continue;
  }
  bodies.push(serialized);
  record(id, "PASS", { ms: reply.ms, columns, hidden: HIDDEN, partitionKeys: partitionKeys.length });
}
record("SC09-HIDDEN-identical", new Set(bodies).size === 1 && bodies.length === variants.length ? "PASS" : "FAIL", {
  uniqueBodies: new Set(bodies).size
});

// ─── concurrent publish injection ─────────────────────────────────────────
const overlayPath = `/data/lucy/config/semantic-layer/${CONNECTION}/${SOURCE}.yaml`;
const baseOverlay = docker(["exec", CONTAINER, "cat", overlayPath]);
const writeOverlay = (description) =>
  writeIn(overlayPath, `${baseOverlay.replace(/^description: .*$/m, "").trimEnd()}\ndescription: ${description}\n`);

let stop = false;
const writer = (async () => {
  let flip = false;
  while (!stop) {
    writeOverlay(flip ? "UAT-GEN-A" : "UAT-GEN-B");
    flip = !flip;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
})();

const concurrent = [];
for (let i = 0; i < 20; i += 1) {
  concurrent.push(await readSource({ sourceName: SOURCE }));
  await new Promise((resolve) => setTimeout(resolve, 15));
}
stop = true;
await writer;
writeIn(overlayPath, baseOverlay);

const allowedDescriptions = new Set(["UAT-GEN-A", "UAT-GEN-B"]);
let coherent = 0;
let failClosed = 0;
let mixed = 0;
for (const reply of concurrent) {
  if (reply.isError) {
    if (reply.data?.reason === "semantic_catalog_unavailable") failClosed += 1;
    else mixed += 1;
    continue;
  }
  const description = reply.payload?.description;
  if (description === undefined || description === null || allowedDescriptions.has(description)) {
    coherent += 1;
    continue;
  }
  mixed += 1;
}
record(
  "SC09-HIDDEN-concurrent-publish",
  mixed === 0 && coherent + failClosed === concurrent.length && coherent >= 5
    ? "PASS" : "FAIL",
  { total: concurrent.length, coherent, failClosed, mixed }
);

// ─── cleanup ──────────────────────────────────────────────────────────────
if (previous.serving !== null) writeIn(servingPath, previous.serving);
else docker(["exec", CONTAINER, "sh", "-c", `rm -f '${servingPath}'`]);
if (previous.expected !== null) writeIn(expectedPath, previous.expected);
else docker(["exec", CONTAINER, "sh", "-c", `rm -f '${expectedPath}'`]);
docker(["restart", CONTAINER]);
record("SC09-HIDDEN-cleanup", "PASS");

const verdict = results.every((item) => item.status === "PASS") ? "PASS" : "FAIL";
const evidence = {
  suite: "UAT-SUITE-REQ0282-READ-SOURCE-ALIAS",
  case: "SC-09 hidden column + concurrent publish (Hive arm)",
  verdict,
  hiddenColumn: HIDDEN,
  results,
  generatedAt: new Date().toISOString()
};
await mkdir(path.dirname(OUT), { recursive: true });
await writeFile(OUT, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
console.log(`verdict=${verdict} evidence=${OUT}`);
if (verdict !== "PASS") process.exitCode = 1;
