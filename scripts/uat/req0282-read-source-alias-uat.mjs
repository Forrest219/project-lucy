#!/usr/bin/env node
/**
 * REQ-0282 — isolated Docker lean UAT (pure MCP).
 *
 * Proves `lucy_read_source` resolves an authorized physical table name (and
 * `conn.source` / `nameKind` pin) to the same standard semantic source as the
 * semantic name, and that unknown / invalid requests fail closed with the
 * frozen public vocabulary.
 *
 * Usage:
 *   LUCY_UAT_WEBUI=http://127.0.0.1:55382 \
 *   LUCY_UAT_MCP=http://127.0.0.1:57992/mcp \
 *   LUCY_UAT_BOOTSTRAP_TOKEN_FILE=.../webui-bootstrap-token \
 *   node scripts/uat/req0282-read-source-alias-uat.mjs --out inbox/req0282-uat/evidence.json
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const WEB = process.env.LUCY_UAT_WEBUI ?? "http://127.0.0.1:55382";
const MCP = process.env.LUCY_UAT_MCP ?? "http://127.0.0.1:57992/mcp";
const BOOTSTRAP_FILE = process.env.LUCY_UAT_BOOTSTRAP_TOKEN_FILE
  ?? "/Users/zhangxingchen/Projects/project-lucy/deploy/compose/secrets/webui-bootstrap-token";

function argValue(flag, fallback) {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const OUT = argValue("--out", "inbox/req0282-uat/evidence.json");
const results = [];

function record(id, status, detail) {
  results.push({ id, status, detail, at: new Date().toISOString() });
  console.log(`[${id}] ${status} ${detail ? JSON.stringify(detail).slice(0, 400) : ""}`);
}

async function api(pathname, { method = "GET", body, cookie, headers = {} } = {}) {
  const started = Date.now();
  const response = await fetch(`${WEB}${pathname}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
      ...headers
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, json, text, ms: Date.now() - started, headers: response.headers };
}

function cookieOf(headers) {
  const raw = headers.get("set-cookie");
  return raw ? raw.split(";")[0] : "";
}

async function bootstrapOwner() {
  const credFile = path.join(path.dirname(OUT), "owner.json");
  try {
    const saved = JSON.parse(await readFile(credFile, "utf8"));
    if (saved?.adminId && saved?.password) {
      const login = await api("/api/auth/login", {
        method: "POST",
        body: { adminId: saved.adminId, password: saved.password }
      });
      if (login.status === 200) return { cookie: cookieOf(login.headers), adminId: saved.adminId, password: saved.password };
    }
  } catch {
    // no saved credentials — bootstrap below
  }
  const token = (await readFile(BOOTSTRAP_FILE, "utf8")).trim();
  const adminId = "req0282-owner";
  const password = `Rq0282-${Date.now()}-Aa!`;
  const boot = await api("/api/auth/bootstrap", {
    method: "POST",
    headers: { "x-lucy-bootstrap-token": token },
    body: { adminId, displayName: "REQ-0282 UAT Owner", password }
  });
  if (boot.status === 200) {
    await mkdir(path.dirname(credFile), { recursive: true });
    await writeFile(credFile, `${JSON.stringify({ adminId, password })}\n`, "utf8");
    return { cookie: cookieOf(boot.headers), adminId, password };
  }
  const login = await api("/api/auth/login", { method: "POST", body: { adminId, password } });
  if (login.status === 200) return { cookie: cookieOf(login.headers), adminId, password };
  throw new Error(`bootstrap/login failed: ${boot.status} ${boot.text.slice(0, 200)} / ${login.status}`);
}

async function mintToken(cookie) {
  const minted = await api("/api/admin/agents/demo_agent/tokens", {
    method: "POST",
    cookie,
    body: {
      label: `req0282-${Date.now()}`,
      expires_at: new Date(Date.now() + 2 * 3600_000).toISOString()
    }
  });
  const token = minted.json?.data?.token
    ?? minted.json?.data?.accessToken
    ?? minted.json?.data?.secret
    ?? minted.json?.data?.plaintext
    ?? null;
  if (!token) throw new Error(`token mint failed: ${minted.status} ${minted.text.slice(0, 300)}`);
  return token;
}

function decodeSse(text) {
  const lines = text.split("\n").filter((line) => line.startsWith("data:"));
  if (lines.length === 0) return JSON.parse(text);
  return JSON.parse(lines[lines.length - 1].slice(5).trim());
}

async function rpc(token, payload) {
  const started = Date.now();
  const response = await fetch(MCP, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream"
    },
    body: JSON.stringify(payload)
  });
  const text = await response.text();
  let json;
  try {
    json = decodeSse(text);
  } catch {
    json = null;
  }
  return { status: response.status, json, text, ms: Date.now() - started };
}

async function callReadSource(token, args, id) {
  const reply = await rpc(token, {
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name: "lucy_read_source", arguments: args }
  });
  const result = reply.json?.result;
  const isError = result?.isError === true;
  const text = result?.content?.[0]?.text ?? "";
  const data = result?.data ?? null;
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    payload = text;
  }
  return { status: reply.status, isError, payload, data, reason: data?.reason ?? payload?.reason, ms: reply.ms, raw: reply.text.slice(0, 1200) };
}

async function main() {
  const owner = await bootstrapOwner();
  record("R0-bootstrap", "PASS", { adminId: owner.adminId });

  const token = await mintToken(owner.cookie);
  record("R0-token", "PASS", { agent: "demo_agent", prefix: `${token.slice(0, 6)}…` });

  const init = await rpc(token, {
    jsonrpc: "2.0",
    id: 0,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "req0282-uat", version: "1.0.0" } }
  });
  record("R0-initialize", init.status === 200 ? "PASS" : "FAIL", { status: init.status });

  const list = await rpc(token, { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
  const tool = list.json?.result?.tools?.find((item) => item.name === "lucy_read_source");
  const schemaOk = tool?.inputSchema?.properties?.nameKind?.enum?.join(",") === "source,table";
  record("SC-08-schema", schemaOk ? "PASS" : "FAIL", { nameKind: tool?.inputSchema?.properties?.nameKind ?? null });

  const semantic = await callReadSource(token, { connectionId: "demo-mysql", sourceName: "superstore_orders" }, 10);
  record("SC-08-semantic", !semantic.isError && semantic.status === 200 ? "PASS" : "FAIL", semantic);

  const physical = await callReadSource(
    token,
    { connectionId: "demo-mysql", sourceName: "dataforai.superstore_orders" },
    11
  );
  record("SC-08-physical", !physical.isError && physical.status === 200 ? "PASS" : "FAIL", physical);

  const dotted = await callReadSource(
    token,
    { connectionId: "demo-mysql", sourceName: "demo-mysql.superstore_orders" },
    12
  );
  record("SC-08-conn-source", !dotted.isError && dotted.status === 200 ? "PASS" : "FAIL", dotted);

  const pinned = await callReadSource(
    token,
    { connectionId: "demo-mysql", sourceName: "superstore_orders", nameKind: "source" },
    13
  );
  record("SC-08-namekind-source", !pinned.isError && pinned.status === 200 ? "PASS" : "FAIL", pinned);

  const pinnedTable = await callReadSource(
    token,
    { connectionId: "demo-mysql", sourceName: "dataforai.superstore_orders", nameKind: "table" },
    14
  );
  record("SC-08-namekind-table", !pinnedTable.isError && pinnedTable.status === 200 ? "PASS" : "FAIL", pinnedTable);

  const sameStructure = [semantic, physical, dotted, pinned, pinnedTable].every((item) =>
    typeof item.payload === "object" && item.payload !== null
  ) && new Set([semantic, physical, dotted, pinned, pinnedTable].map((item) => JSON.stringify(item.payload))).size === 1;
  record("SC-08-identical", sameStructure ? "PASS" : "FAIL", { uniqueBodies: new Set([semantic, physical, dotted, pinned, pinnedTable].map((item) => JSON.stringify(item.payload))).size });

  const unknown = await callReadSource(token, { connectionId: "demo-mysql", sourceName: "dataforai.not_published" }, 15);
  const unknownReason = unknown.reason;
  record("SC-08-unknown", unknown.isError && unknownReason === "source_not_found" ? "PASS" : "FAIL", unknown);
  record(
    "SC-08-unknown-category",
    unknownReason === "source_not_found" && unknown.data?.feedback?.category === "input" ? "PASS" : "FAIL",
    { category: unknown.data?.feedback?.category ?? null }
  );

  const schemaMiss = await callReadSource(
    token,
    { connectionId: "demo-mysql", sourceName: "superstore_orders", schema: "ops" },
    16
  );
  const schemaMissReason = schemaMiss.reason;
  record("SC-08-schema-miss", schemaMiss.isError && schemaMissReason === "source_not_found" ? "PASS" : "FAIL", schemaMiss);

  const badKind = await callReadSource(
    token,
    { connectionId: "demo-mysql", sourceName: "superstore_orders", nameKind: "physical" },
    17
  );
  const badKindReason = badKind.reason;
  record("SC-08-bad-namekind", badKind.isError && badKindReason === "invalid_arguments" ? "PASS" : "FAIL", badKind);

  const conflict = await callReadSource(
    token,
    { connectionId: "demo-mysql", sourceName: "superstore_orders", table: "dataforai.superstore_people" },
    18
  );
  const conflictReason = conflict.reason;
  record("SC-08-conflict", conflict.isError && conflictReason === "invalid_arguments" ? "PASS" : "FAIL", conflict);

  const query = await rpc(token, {
    jsonrpc: "2.0",
    id: 20,
    method: "tools/call",
    params: {
      name: "lucy_query",
      arguments: {
        connectionId: "demo-mysql",
        sourceName: "superstore_orders",
        measures: ["total_sales"],
        limit: 5
      }
    }
  });
  record(
    "SC-07-lucy-query",
    query.status === 200 && query.json?.result?.isError !== true ? "PASS" : "FAIL",
    {
      status: query.status,
      ms: query.ms,
      isError: query.json?.result?.isError,
      reason: query.json?.result?.data?.reason,
      text: typeof query.json?.result?.content?.[0]?.text === "string"
        ? query.json.result.content[0].text.slice(0, 400)
        : undefined
    }
  );

  const verdict = results.every((item) => item.status === "PASS") ? "PASS" : "FAIL";
  const report = {
    suite: "UAT-SUITE-REQ0282-READ-SOURCE-ALIAS",
    candidateGitSha: process.env.LUCY_UAT_GIT_SHA ?? "2062db43",
    webui: WEB,
    mcp: MCP,
    verdict,
    results,
    generatedAt: new Date().toISOString()
  };
  await mkdir(path.dirname(OUT), { recursive: true });
  await writeFile(OUT, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`verdict=${verdict} results=${OUT}`);
  if (verdict !== "PASS") process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
