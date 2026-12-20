#!/usr/bin/env node
/**
 * REQ-0282 SC-09 — hidden-column exposure snapshot + concurrent publish arm
 * on the KTX exit (via official `/api/semantic-assets/validate` + `publish`).
 *
 * Flow:
 * 1. Authenticates against the isolated demo Lucy WebUI (saved owner creds or
 *    bootstrap token) and obtains an MCP bearer token (`LUCY_UAT_SCOPED_TOKEN`
 *    preferred for `row_access: scoped`; falls back to minting a token for
 *    `LUCY_UAT_AGENT_ID`).
 * 2. Negative control (B1 gate): verifies hiding a join-referenced column
 *    (`region` in `superstore_orders.yaml`) is rejected by the official
 *    `validate` / `publish` pipeline.
 * 3. Publishes a trimmed `fieldExposure` ledger hiding an unreferenced column
 *    (`customer_name` by default) through `POST /api/semantic-assets/validate`
 *    + `POST /api/semantic-assets/publish` and waits for `status=published` &
 *    `activationStatus=confirmed` (no raw `serving-generation.json` hacks or
 *    forced container restarts).
 * 4. Asserts all five `lucy_read_source` name forms return one byte-identical
 *    payload with the hidden column stripped and zero rows/samples/enums.
 * 5. Runs a bounded concurrent-publish arm (toggling a second unreferenced
 *    column `ship_mode` via `validate + publish`) and asserts every response
 *    is a coherent generation payload or fail-closed, never mixed.
 * 6. Restores full visibility by publishing `excluded_columns: []` through
 *    the same official `validate + publish` pipeline and confirms recovery.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import YAML from "yaml";

const WEB = process.env.LUCY_UAT_WEBUI ?? "http://127.0.0.1:55382";
const MCP = process.env.LUCY_UAT_MCP_URL ?? process.env.LUCY_UAT_MCP ?? "http://127.0.0.1:57992/mcp";
const TOKENS = process.env.LUCY_UAT_TOKENS ?? "inbox/req0282-uat/owner.json";
const BOOTSTRAP_FILE = process.env.LUCY_UAT_BOOTSTRAP_TOKEN_FILE
  ?? "deploy/compose/secrets/webui-bootstrap-token";
const AGENT_ID = process.env.LUCY_UAT_AGENT_ID ?? "demo_agent";
const CONNECTION = process.env.LUCY_UAT_CONNECTION ?? "demo-mysql";
const SCHEMA = process.env.LUCY_UAT_SCHEMA ?? "dataforai";
const SOURCE = process.env.LUCY_UAT_SOURCE ?? "superstore_orders";
const PHYSICAL = `${SCHEMA}.${SOURCE}`;
const HIDDEN = process.env.LUCY_UAT_HIDDEN_COLUMN ?? "customer_name";
const HIDDEN_SECOND = process.env.LUCY_UAT_HIDDEN_SECOND ?? "ship_mode";
const REFERENCED_COL = process.env.LUCY_UAT_REFERENCED_COLUMN ?? "region";
const OUT = process.env.LUCY_REQ0282_SC09_OUT ?? "inbox/req0282-uat/sc09-ktx-hidden.json";

const LEAK_MARKERS = [
  "\"rows\"",
  "\"preview_rows\"",
  "\"sample_rows\"",
  "sample_values",
  "enum_values",
  "distinct_values"
];

const results = [];
function record(id, status, detail) {
  results.push({ id, status, ...(detail === undefined ? {} : { detail }), at: new Date().toISOString() });
  console.log(`[${id}] ${status}${detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 320)}`}`);
}

async function api(pathname, { method = "GET", body, cookie, headers = {} } = {}) {
  const response = await fetch(`${WEB}${pathname}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, ok: response.ok, json, text, headers: response.headers };
}

function cookieOf(headers) {
  const raw = headers.get("set-cookie");
  return raw ? raw.split(";")[0] : "";
}

async function loginOwner() {
  try {
    const saved = JSON.parse(await readFile(TOKENS, "utf8"));
    if (saved?.adminId && saved?.password) {
      const login = await api("/api/auth/login", {
        method: "POST",
        body: { adminId: saved.adminId, password: saved.password }
      });
      if (login.ok) return cookieOf(login.headers);
    }
  } catch {
    // Fall back to bootstrap token below.
  }
  const bootstrapToken = (await readFile(BOOTSTRAP_FILE, "utf8")).trim();
  const adminId = "req0282-owner";
  const password = `Rq0282-${Date.now()}-Aa!`;
  const boot = await api("/api/auth/bootstrap", {
    method: "POST",
    headers: { "x-lucy-bootstrap-token": bootstrapToken },
    body: { adminId, displayName: "REQ-0282 UAT Owner", password }
  });
  if (boot.ok) {
    await mkdir(path.dirname(TOKENS), { recursive: true });
    await writeFile(TOKENS, `${JSON.stringify({ adminId, password })}\n`, "utf8");
    return cookieOf(boot.headers);
  }
  const login = await api("/api/auth/login", { method: "POST", body: { adminId, password } });
  if (login.ok) return cookieOf(login.headers);
  throw new Error(`owner login/bootstrap failed: boot=${boot.status} login=${login.status}`);
}

function buildLedgerYaml(excludedColumns) {
  const lines = [
    "version: 1",
    "source:",
    `  connectionId: ${CONNECTION}`,
    `  schema: ${SCHEMA}`,
    `  sourceName: ${SOURCE}`
  ];
  if (excludedColumns.length === 0) {
    lines.push("excluded_columns: []");
  } else {
    lines.push("excluded_columns:");
    for (const col of excludedColumns) {
      lines.push(`  - ${col}`);
    }
  }
  lines.push(`updated_at: ${new Date().toISOString()}`, "");
  return lines.join("\n");
}

async function waitForReleaseTerminal(cookie, releaseId, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    const res = await api(`/api/semantic-assets/releases/${encodeURIComponent(releaseId)}/status`, { cookie });
    const release = res.json?.data?.release ?? null;
    last = release;
    if (release) {
      const terminal = release.status === "published" || release.status === "failed" || release.status === "rolled_back";
      if (terminal && (release.status !== "published" || release.activationStatus !== "unconfirmed")) {
        return release;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  return last;
}

async function validateAndPublishLedger(cookie, excludedColumns, { expectRejection = false } = {}) {
  const filename = `${SOURCE}.yaml`;
  const content = buildLedgerYaml(excludedColumns);
  const validated = await api("/api/semantic-assets/validate", {
    method: "POST",
    cookie,
    body: {
      defaultConnectionId: CONNECTION,
      files: [{ filename, content }]
    }
  });
  const vData = validated.json?.data;
  if (!validated.ok || !vData?.valid || !vData?.validationId) {
    if (expectRejection) {
      return { rejected: true, phase: "validate", status: validated.status, errors: vData?.errors ?? validated.json?.error };
    }
    throw new Error(`validate failed (${validated.status}): ${validated.text.slice(0, 400)}`);
  }

  const published = await api("/api/semantic-assets/publish", {
    method: "POST",
    cookie,
    body: {
      validationId: vData.validationId,
      confirmOverwrite: true
    }
  });
  if (!published.ok) {
    if (expectRejection) {
      return {
        rejected: true,
        phase: "publish",
        status: published.status,
        code: published.json?.error?.code ?? null,
        errors: published.json?.data?.errors ?? null
      };
    }
    throw new Error(`publish failed (${published.status}): ${published.text.slice(0, 400)}`);
  }

  const releaseId = published.json?.data?.release?.id ?? published.json?.data?.releaseId ?? null;
  if (!releaseId) {
    throw new Error(`publish returned no releaseId: ${published.text.slice(0, 400)}`);
  }
  const terminal = await waitForReleaseTerminal(cookie, releaseId);
  if (!terminal || terminal.status !== "published" || terminal.activationStatus !== "confirmed") {
    throw new Error(`release ${releaseId} did not confirm: ${JSON.stringify(terminal).slice(0, 400)}`);
  }
  return {
    rejected: false,
    validationId: vData.validationId,
    releaseId,
    status: terminal.status,
    activationStatus: terminal.activationStatus
  };
}

async function resolveMcpToken(cookie) {
  if (process.env.LUCY_UAT_SCOPED_TOKEN?.trim()) {
    return { token: process.env.LUCY_UAT_SCOPED_TOKEN.trim(), source: "env:LUCY_UAT_SCOPED_TOKEN" };
  }
  const minted = await api(`/api/admin/agents/${encodeURIComponent(AGENT_ID)}/tokens`, {
    method: "POST",
    cookie,
    body: {
      label: `req0282-ktx-hidden-${Date.now()}`,
      expires_at: new Date(Date.now() + 3600_000).toISOString()
    }
  });
  const token = minted.json?.data?.token
    ?? minted.json?.data?.accessToken
    ?? minted.json?.data?.secret
    ?? minted.json?.data?.plaintext
    ?? null;
  if (!token) {
    throw new Error(`token mint failed for ${AGENT_ID}: ${minted.status} ${minted.text.slice(0, 300)}`);
  }
  return { token, source: `minted:${AGENT_ID}` };
}

function columnsOf(payload) {
  if (Array.isArray(payload?.columns)) {
    return payload.columns.map((column) => (typeof column === "string" ? column : column?.name));
  }
  if (typeof payload?.yaml === "string") {
    try {
      const doc = YAML.parse(payload.yaml);
      if (Array.isArray(doc?.columns)) {
        return doc.columns.map((column) => (typeof column === "string" ? column : column?.name));
      }
    } catch {
      return [];
    }
  }
  return [];
}

const cookie = await loginOwner();
const { token, source: tokenSource } = await resolveMcpToken(cookie);
record("SC09-KTX-HIDDEN-auth", "PASS", { tokenSource, hidden: HIDDEN, referencedNegative: REFERENCED_COL });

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
  clientInfo: { name: "req0282-ktx-hidden", version: "2" }
})).sessionId;
// Restored from c5f4135c: establish same-session caliber binding before reads.
const begin = await rpc("tools/call", {
  name: "lucy_begin_question",
  arguments: {
    intentSummary: "REQ-0282 SC-09 hidden-column arm",
    question: `${SOURCE} 表结构与字段`
  }
}, session);
record("SC09-KTX-HIDDEN-begin", begin.body?.result?.isError === true ? "FAIL" : "PASS", {
  reason: begin.body?.result?.data?.reason ?? null
});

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

// 1. Negative control: hiding a join-referenced column (`region`) must be rejected by B1.
const b1Negative = await validateAndPublishLedger(cookie, [REFERENCED_COL], { expectRejection: true });
record(
  "SC09-KTX-HIDDEN-b1-referenced-reject",
  b1Negative.rejected ? "PASS" : "FAIL",
  b1Negative
);

let publishedTrimmed = false;
try {
  // 2. Official validate + publish for unreferenced hidden column (`customer_name`).
  const pub = await validateAndPublishLedger(cookie, [HIDDEN]);
  publishedTrimmed = true;
  record("SC09-KTX-HIDDEN-publish", "PASS", pub);

  // 3. Assert all five `lucy_read_source` name forms return one identical payload.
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
      record(id, "FAIL", { status: reply.status, data: reply.data ?? null, payload: reply.payload });
      continue;
    }
    const columns = columnsOf(reply.payload);
    if (columns.length === 0 || columns.includes(HIDDEN)) {
      record(id, "FAIL", { hiddenColumnLeaked: HIDDEN, columns });
      continue;
    }
    const serialized = JSON.stringify(reply.payload);
    if (LEAK_MARKERS.some((marker) => serialized.includes(marker))) {
      record(id, "FAIL", { leaked: true });
      continue;
    }
    bodies.push(serialized);
    record(id, "PASS", { ms: reply.ms, columnCount: columns.length, hidden: HIDDEN });
  }
  record(
    "SC09-KTX-HIDDEN-identical",
    new Set(bodies).size === 1 && bodies.length === variants.length ? "PASS" : "FAIL",
    { uniqueBodies: new Set(bodies).size, passedVariants: bodies.length }
  );

  // 4. Concurrent publish injection via official validate + publish.
  let publishDone = false;
  let publishErr = null;
  const publisher = (async () => {
    try {
      await validateAndPublishLedger(cookie, [HIDDEN, HIDDEN_SECOND]);
      await validateAndPublishLedger(cookie, [HIDDEN]);
    } catch (err) {
      publishErr = err instanceof Error ? err.message : String(err);
    } finally {
      publishDone = true;
    }
  })();

  const concurrentReplies = [];
  for (let i = 0; i < 20; i += 1) {
    concurrentReplies.push(await readSource({ sourceName: SOURCE }));
    if (!publishDone) {
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
  }
  await publisher;
  // Also sample immediately after the publish settles to assert OPEN recovery.
  for (let i = 0; i < 3; i += 1) {
    concurrentReplies.push(await readSource({ sourceName: SOURCE }));
  }

  const ALLOWED_FAIL_CLOSED = new Set([
    "semantic_catalog_unavailable",
    "field_exposure_unavailable",
    "service_draining",
    "source_not_found"
  ]);
  let coherent = 0;
  let failClosed = 0;
  let mixed = 0;
  for (const reply of concurrentReplies) {
    if (reply.isError) {
      const reason = reply.data?.reason ?? "";
      if (ALLOWED_FAIL_CLOSED.has(reason)) failClosed += 1;
      else mixed += 1;
      continue;
    }
    const columns = columnsOf(reply.payload);
    const serialized = JSON.stringify(reply.payload);
    if (columns.length > 0 && !columns.includes(HIDDEN) && !LEAK_MARKERS.some((m) => serialized.includes(m))) {
      coherent += 1;
    } else {
      mixed += 1;
    }
  }
  record(
    "SC09-KTX-HIDDEN-concurrent-publish",
    publishErr === null && mixed === 0 && coherent + failClosed === concurrentReplies.length && coherent >= 3
      ? "PASS"
      : "FAIL",
    { total: concurrentReplies.length, coherent, failClosed, mixed, publishErr }
  );
} finally {
  if (publishedTrimmed) {
    // 5. Official cleanup: publish empty excluded_columns ledger to restore full visibility.
    try {
      const restored = await validateAndPublishLedger(cookie, []);
      const check = await readSource({ sourceName: SOURCE });
      const cols = columnsOf(check.payload);
      record(
        "SC09-KTX-HIDDEN-cleanup",
        !check.isError && cols.includes(HIDDEN) ? "PASS" : "FAIL",
        { releaseId: restored.releaseId, restoredColumnVisible: cols.includes(HIDDEN) }
      );
    } catch (err) {
      record("SC09-KTX-HIDDEN-cleanup", "FAIL", { error: err instanceof Error ? err.message : String(err) });
    }
  }
}

const verdict = results.every((item) => item.status === "PASS") ? "PASS" : "FAIL";
await mkdir(path.dirname(OUT), { recursive: true });
await writeFile(OUT, `${JSON.stringify({
  suite: "UAT-SUITE-REQ0282-READ-SOURCE-ALIAS",
  case: "SC-09 hidden column + concurrent publish (KTX arm, official validate+publish)",
  verdict,
  tokenSource,
  hiddenColumn: HIDDEN,
  secondHiddenColumn: HIDDEN_SECOND,
  results,
  generatedAt: new Date().toISOString()
}, null, 2)}\n`, "utf8");
console.log(`verdict=${verdict} evidence=${OUT}`);
if (verdict !== "PASS") process.exitCode = 1;
