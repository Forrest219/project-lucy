#!/usr/bin/env node
/**
 * REQ-0262 Wave P1 isolated Docker lease UAT driver.
 *
 * Covers:
 * - P1-01 (SC-04): /api/version and /api/health dual-write productVersion === lucyVersion
 * - P1-02 (SC-02): inbound X-Gateway-* / x-lucy-* dual-read, conflicting values →
 *                  HTTP 400 AMBIGUOUS_PROTOCOL_HEADER without echoing values (Fastify + MCP entry)
 * - P1-03 (SC-02): outbound Eval + Audit export headers dual-written
 * - P1-04 (SC-03): console_admin_session issuance, legacy-only continuation, dual-cookie
 *                  fail-closed + double clear, logout double clear + replay 401
 * - P1-05 (SC-08): pure-MCP detail query returns no _detail_row_count / _lucy_detail_count
 * - P1-06 (SC-09): branding update keeps version keys, cookie names and protocol headers unchanged
 *
 * Usage:
 *   UAT_WEB=http://127.0.0.1:55176 \
 *   UAT_MCP_URL=http://127.0.0.1:57881/mcp \
 *   UAT_CONTAINER=lucy-req0262-p1-lucy-1 \
 *   UAT_BOOTSTRAP_TOKEN_FILE=deploy/compose/secrets/webui-bootstrap-token \
 *   UAT_BUSINESS_TOKEN=lucy-demo-agent-token \
 *   UAT_OUT=docs/qa/uat/suites/req0262-system-contracts-decodenaming/runs/2026-12-26-lean-p1 \
 *   node scripts/uat/req0262-wave-p1-uat.mjs
 *
 * Secrets (bootstrap token, admin password, agent token) are kept in memory only
 * and are NEVER written under UAT_OUT.
 *
 * Exit codes: 0 pass, 1 fail, 2 usage, 42 blocked.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";

const WEB = process.env.UAT_WEB ?? "http://127.0.0.1:55176";
const MCP_URL = process.env.UAT_MCP_URL ?? "http://127.0.0.1:57881/mcp";
const CONTAINER = process.env.UAT_CONTAINER ?? "lucy-req0262-p1-lucy-1";
const OUT = process.env.UAT_OUT ?? path.join(tmpdir(), "req0262-wave-p1-uat");
const BOOTSTRAP_TOKEN_FILE = process.env.UAT_BOOTSTRAP_TOKEN_FILE;
const BUSINESS_TOKEN = process.env.UAT_BUSINESS_TOKEN ?? "lucy-demo-agent-token";
const ADMIN_ID = process.env.UAT_ADMIN_ID ?? "uatowner0262";
const ENV_ADMIN_PASSWORD = process.env.UAT_ADMIN_PASSWORD;
const ENV_ADMIN_COOKIE = process.env.UAT_ADMIN_COOKIE ?? "";

if (/^lucy-demo/.test(CONTAINER) && process.env.UAT_ALLOW_SHARED_DEMO !== "1") {
  console.error("refusing to run against a shared lucy-demo* container; use an isolated compose project");
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });

let cookie = ENV_ADMIN_COOKIE;
let adminPassword = ENV_ADMIN_PASSWORD || `Uat-${Date.now()}-${randomBytes(9).toString("hex")}!x9A`;
let loginSetCookies = [];

function readBootstrapToken() {
  if (!BOOTSTRAP_TOKEN_FILE) return "";
  try {
    return readFileSync(BOOTSTRAP_TOKEN_FILE, "utf8").trim();
  } catch {
    return "";
  }
}

async function http(method, route, { body, headers = {}, auth = true, raw = false, cookieOverride } = {}) {
  const started = performance.now();
  const cookieHeader = cookieOverride !== undefined ? cookieOverride : auth ? cookie : "";
  const res = await fetch(`${WEB}${route}`, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(cookieHeader ? { cookie: cookieHeader } : {}),
      ...headers
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const buf = Buffer.from(await res.arrayBuffer());
  const ms = Math.round(performance.now() - started);
  let json = null;
  if (!raw) {
    try { json = JSON.parse(buf.toString("utf8")); } catch { /* not json */ }
  }
  return { status: res.status, ms, headers: res.headers, setCookies: res.headers.getSetCookie?.() ?? [], json, text: buf.toString("utf8") };
}

function cookiePairFromSetCookies(setCookies, name) {
  const entry = setCookies.find((value) => value.startsWith(`${name}=`));
  return entry ? entry.split(";")[0] : "";
}

function cookieNames(setCookies) {
  return setCookies.map((value) => value.split("=")[0]).sort();
}

function clearedCookieNames(setCookies) {
  return setCookies
    .filter((value) => /Max-Age=0\b/.test(value))
    .map((value) => value.split("=")[0])
    .sort();
}

async function ensureLogin() {
  if (cookie) return true;
  const bootstrapToken = readBootstrapToken();
  if (!bootstrapToken) return false;
  const res = await fetch(`${WEB}/api/auth/bootstrap`, {
    method: "POST",
    headers: { "content-type": "application/json", "X-Gateway-Bootstrap-Token": bootstrapToken },
    body: JSON.stringify({ adminId: ADMIN_ID, displayName: "UAT Owner", password: adminPassword })
  });
  if (res.status >= 200 && res.status < 300) {
    loginSetCookies = res.headers.getSetCookie?.() ?? [];
    cookie = loginSetCookies.map((entry) => entry.split(";")[0]).join("; ");
    return Boolean(cookie);
  }
  if (!ENV_ADMIN_PASSWORD) return false;
  const loggedIn = await fetch(`${WEB}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ adminId: ADMIN_ID, password: ENV_ADMIN_PASSWORD })
  });
  if (loggedIn.status !== 200) return false;
  loginSetCookies = loggedIn.headers.getSetCookie?.() ?? [];
  cookie = loginSetCookies.map((entry) => entry.split(";")[0]).join("; ");
  return Boolean(cookie);
}

function parseRpcBody(text) {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return null;
  if (!trimmed.startsWith("event:")) {
    try { return JSON.parse(trimmed); } catch { return null; }
  }
  const payloads = trimmed.split(/\r?\n/).filter((line) => line.startsWith("data:"))
    .map((line) => { try { return JSON.parse(line.slice(5).trim()); } catch { return null; } })
    .filter(Boolean);
  return payloads.findLast((payload) => payload && ("result" in payload || "error" in payload)) ?? null;
}

async function rpc(token, sessionId, method, params = {}, extraHeaders = {}) {
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    authorization: `Bearer ${token}`,
    ...(sessionId ? { "mcp-session-id": sessionId } : {}),
    ...extraHeaders
  };
  const started = performance.now();
  const res = await fetch(MCP_URL, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: `${method}-${Date.now()}`, method, params })
  });
  const text = await res.text();
  return {
    status: res.status,
    ms: Math.round(performance.now() - started),
    sessionId: res.headers.get("mcp-session-id") ?? "",
    body: parseRpcBody(text),
    text
  };
}

async function mcpClient(token) {
  const init = await rpc(token, "", "initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "req0262-wave-p1-uat", version: "0.1.0" }
  });
  if (init.status >= 300 || init.body?.error || !init.sessionId) {
    throw new Error(`MCP initialize failed: HTTP ${init.status} ${JSON.stringify(init.body?.error ?? init.body).slice(0, 300)}`);
  }
  await rpc(token, init.sessionId, "notifications/initialized", {});
  const listTools = async () => {
    const out = await rpc(token, init.sessionId, "tools/list", {});
    const names = (out.body?.result?.tools ?? []).map((tool) => tool?.name).filter((name) => typeof name === "string");
    return { names, status: out.status, ms: out.ms, sessionId: init.sessionId };
  };
  const call = async (name, args = {}, extraHeaders = {}) => {
    const out = await rpc(token, init.sessionId, "tools/call", { name, arguments: args }, extraHeaders);
    const result = out.body?.result;
    const text = Array.isArray(result?.content)
      ? result.content.map((item) => item?.text ?? "").join("\n")
      : "";
    let structured = result?.structuredContent ?? null;
    if (!structured && text.trim().startsWith("{")) {
      try { structured = JSON.parse(text); } catch { /* plain text */ }
    }
    return {
      status: out.status,
      ms: out.ms,
      isError: Boolean(out.body?.error) || result?.isError === true,
      error: out.body?.error ?? null,
      text,
      structured
    };
  };
  return { sessionId: init.sessionId, initMs: init.ms, listTools, call };
}

function check(results, name, pass, detail) {
  results.push({ name, pass: Boolean(pass), detail });
}

const cases = {};

cases["P1-01"] = async (c) => {
  const version = await http("GET", "/api/version", { auth: false });
  const health = await http("GET", "/api/health", { auth: false });
  const v = version.json?.data ?? {};
  const h = health.json?.data ?? {};
  check(c, "GET /api/version 200 with productVersion === lucyVersion", version.status === 200 && typeof v.productVersion === "string" && v.productVersion === v.lucyVersion, { status: version.status, ms: version.ms });
  check(c, "GET /api/version matches numeric X.Y.Z", /^\d+\.\d+\.\d+$/.test(String(v.productVersion ?? "")), { version: v.productVersion });
  check(c, "GET /api/health 200 with productVersion === lucyVersion", health.status === 200 && h.productVersion === v.productVersion && h.lucyVersion === h.productVersion, { status: health.status, ms: health.ms });
};

cases["P1-02"] = async (c) => {
  const bootstrapToken = readBootstrapToken();
  if (bootstrapToken) {
    const conflict = await http("POST", "/api/auth/bootstrap", {
      auth: false,
      headers: {
        "X-Gateway-Bootstrap-Token": bootstrapToken,
        "x-lucy-bootstrap-token": `${bootstrapToken}-conflict`
      },
      body: { adminId: "p1-conflict-owner", displayName: "Conflict", password: adminPassword }
    });
    check(
      c,
      "conflicting bootstrap headers → 400 AMBIGUOUS_PROTOCOL_HEADER",
      conflict.status === 400 && conflict.json?.error?.code === "AMBIGUOUS_PROTOCOL_HEADER"
        && conflict.json?.error?.detail?.canonicalHeader === "X-Gateway-Bootstrap-Token"
        && conflict.json?.error?.detail?.legacyHeader === "x-lucy-bootstrap-token",
      { status: conflict.status, error: conflict.json?.error ?? null }
    );
    check(
      c,
      "conflict response does not echo either token value",
      !conflict.text.includes(bootstrapToken) && !conflict.text.includes(`${bootstrapToken}-conflict`),
      { status: conflict.status, bodyBytes: conflict.text.length }
    );
  } else {
    check(c, "bootstrap token file provided", false, "UAT_BOOTSTRAP_TOKEN_FILE missing");
  }

  const client = await mcpClient(BUSINESS_TOKEN);
  const pairs = [
    { canonical: "X-Gateway-Turn-Id", legacy: "x-lucy-turn-id", probes: ["single-new", "single-old", "dual-equal"] },
    { canonical: "X-Gateway-Session-Id", legacy: "x-lucy-session-id", probes: ["single-new", "single-old", "dual-equal"] },
    { canonical: "X-Gateway-Platform", legacy: "x-lucy-platform", probes: ["single-new", "single-old", "dual-equal"] }
  ];
  for (const pair of pairs) {
    const value = `p1-${pair.canonical.toLowerCase()}`;
    for (const probe of pair.probes) {
      const headersWith = probe === "single-new"
        ? { [pair.canonical]: value }
        : probe === "single-old"
          ? { [pair.legacy]: value }
          : { [pair.canonical]: value, [pair.legacy]: value };
      const out = await rpc(BUSINESS_TOKEN, client.sessionId, "tools/list", {}, headersWith);
      check(
        c,
        `MCP ${pair.canonical} ${probe} succeeds`,
        out.status === 200 && Array.isArray(out.body?.result?.tools),
        { status: out.status, ms: out.ms }
      );
    }
    const conflictCanonical = `canonical-${pair.canonical}`;
    const conflictLegacy = `legacy-${pair.legacy}`;
    const conflict = await rpc(BUSINESS_TOKEN, client.sessionId, "tools/list", {}, {
      [pair.canonical]: conflictCanonical,
      [pair.legacy]: conflictLegacy
    });
    let parsedError = null;
    try { parsedError = JSON.parse(conflict.text); } catch { /* not json */ }
    check(
      c,
      `MCP ${pair.canonical} conflicting values → 400 AMBIGUOUS_PROTOCOL_HEADER`,
      conflict.status === 400 && parsedError?.error?.code === "AMBIGUOUS_PROTOCOL_HEADER"
        && parsedError?.error?.detail?.canonicalHeader === pair.canonical
        && parsedError?.error?.detail?.legacyHeader === pair.legacy,
      { status: conflict.status, code: parsedError?.error?.code ?? null }
    );
    check(
      c,
      `MCP ${pair.canonical} conflict omits both header values`,
      !conflict.text.includes(conflictCanonical) && !conflict.text.includes(conflictLegacy),
      { status: conflict.status }
    );
  }
};

cases["P1-03"] = async (c) => {
  const loggedIn = await ensureLogin();
  if (!loggedIn) {
    check(c, "admin session available for Eval/Audit export checks", false, "no admin session (provide UAT_ADMIN_PASSWORD or UAT_BOOTSTRAP_TOKEN_FILE)");
    return;
  }
  const suiteYaml = `eval_schema_version: 1
kind: eval_suite
suite_id: req0262_p1_v1
domain: req0262_p1
title: REQ-0262 P1 Suite
cases:
  - id: req0262-p1-001
    case_type: single_turn
    question: P1 headers
    expected_source: semantic_layer
`;
  const imported = await http("POST", "/api/eval/suites/import", {
    body: { dryRun: false, filename: "req0262_p1.yaml", content: suiteYaml }
  });
  check(c, "eval suite import for header probe succeeds", imported.status === 200 || imported.status === 201, { status: imported.status });

  const download = await http("GET", "/api/eval/suites/req0262_p1/download", { raw: true });
  const h = download.headers;
  check(
    c,
    "Eval download dual-writes X-Eval-* / X-Lucy-* headers",
    download.status === 200
      && /^sha256:[a-f0-9]{64}$/.test(String(h.get("x-eval-suite-hash") ?? ""))
      && h.get("x-eval-suite-id") === h.get("x-lucy-suite-id")
      && h.get("x-eval-suite-hash") === h.get("x-lucy-suite-hash")
      && h.get("x-eval-runner-command") === h.get("x-lucy-runner-command"),
    {
      status: download.status,
      suiteId: h.get("x-eval-suite-id"),
      hashMatched: h.get("x-eval-suite-hash") === h.get("x-lucy-suite-hash"),
      commandMatched: h.get("x-eval-runner-command") === h.get("x-lucy-runner-command")
    }
  );

  const audit = await http("GET", "/api/admin/audit/export?includeProtocol=1&limit=1");
  const ah = audit.headers;
  check(
    c,
    "Audit export dual-writes X-Audit-Export-Row-Count / X-Lucy-Export-Row-Count",
    (audit.status === 200)
      && ah.get("x-audit-export-row-count") !== null
      && ah.get("x-audit-export-row-count") === ah.get("x-lucy-export-row-count"),
    {
      status: audit.status,
      rowCountMatched: ah.get("x-audit-export-row-count") === ah.get("x-lucy-export-row-count"),
      hasCursor: ah.get("x-audit-export-next-cursor") !== null
    }
  );
};

cases["P1-04"] = async (c) => {
  const loggedIn = await ensureLogin();
  if (!loggedIn) {
    check(c, "admin session available for cookie continuity checks", false, "no admin session");
    return;
  }
  let activeCookie = cookie;
  let activeSetCookies = loginSetCookies;

  // Always perform a fresh local login when a password is available to assert issuance.
  const loginPassword = ENV_ADMIN_PASSWORD || (loginSetCookies.length > 0 ? adminPassword : "");
  if (!loginPassword && !activeSetCookies.length) {
    // Existing UAT_ADMIN_COOKIE only: no login endpoint call possible without a password.
  }
  if (loginPassword && !ENV_ADMIN_COOKIE) {
    const loginRes = await http("POST", "/api/auth/login", {
      auth: false,
      body: { adminId: ADMIN_ID, password: loginPassword }
    });
    if (loginRes.status === 200) {
      activeSetCookies = loginRes.setCookies;
      activeCookie = loginRes.setCookies.map((entry) => entry.split(";")[0]).join("; ");
    }
  }
  if (activeSetCookies.length > 0) {
    const names = cookieNames(activeSetCookies);
    check(
      c,
      "login issues console_admin_session only",
      names.includes("console_admin_session") && !names.includes("lucy_admin_session"),
      { setCookieNames: names }
    );
  } else {
    check(
      c,
      "active session cookie carries console_admin_session",
      String(activeCookie).includes("console_admin_session="),
      { cookieNames: String(activeCookie).split(";").map((part) => part.trim().split("=")[0]).filter(Boolean) }
    );
  }

  const consolePair = String(activeCookie).split(";").map((part) => part.trim()).find((part) => part.startsWith("console_admin_session=")) ?? "";
  const token = decodeURIComponent(consolePair.slice(consolePair.indexOf("=") + 1));
  const legacyOnly = `lucy_admin_session=${encodeURIComponent(token)}`;
  if (token) {
    const statusRes = await http("GET", "/api/auth/status", { cookieOverride: legacyOnly });
    check(
      c,
      "legacy-only lucy_admin_session continues /api/auth/status",
      statusRes.status === 200 && Boolean(statusRes.json?.data?.me),
      { status: statusRes.status, me: Boolean(statusRes.json?.data?.me) }
    );
    const protectedLegacy = await http("GET", "/api/admin/admins", { cookieOverride: legacyOnly });
    check(c, "legacy-only lucy_admin_session continues protected admin API", protectedLegacy.status === 200, { status: protectedLegacy.status });

    const dualConflictCookie = `console_admin_session=${encodeURIComponent(token)}; lucy_admin_session=forged-not-a-session`;
    const dualRes = await http("GET", "/api/admin/admins", { cookieOverride: dualConflictCookie });
    check(c, "dual cookies (valid new + invalid old) → 401", dualRes.status === 401 && dualRes.json?.error?.code === "AUTH_REQUIRED", { status: dualRes.status, code: dualRes.json?.error?.code ?? null });
    check(
      c,
      "dual cookie fail-closed clears both cookie names",
      JSON.stringify(clearedCookieNames(dualRes.setCookies)) === JSON.stringify(["console_admin_session", "lucy_admin_session"]),
      { clearedNames: clearedCookieNames(dualRes.setCookies) }
    );

    const logout = await http("POST", "/api/auth/logout", { cookieOverride: `console_admin_session=${encodeURIComponent(token)}` });
    check(c, "POST /api/auth/logout 200", logout.status === 200, { status: logout.status });
    check(
      c,
      "logout Set-Cookie clears both console_admin_session and lucy_admin_session",
      JSON.stringify(clearedCookieNames(logout.setCookies)) === JSON.stringify(["console_admin_session", "lucy_admin_session"]),
      { clearedNames: clearedCookieNames(logout.setCookies) }
    );
    const replay = await http("GET", "/api/admin/admins", { cookieOverride: legacyOnly });
    check(c, "replaying legacy lucy_admin_session after logout → 401", replay.status === 401, { status: replay.status });

    // The logged-out cookie is dead; re-login for later cases if possible.
    cookie = "";
    if (loginPassword) {
      await ensureLogin().catch(() => false);
      if (!cookie) {
        const relogin = await http("POST", "/api/auth/login", { auth: false, body: { adminId: ADMIN_ID, password: loginPassword } });
        if (relogin.status === 200) {
          loginSetCookies = relogin.setCookies;
          cookie = loginSetCookies.map((entry) => entry.split(";")[0]).join("; ");
        }
      }
    }
  } else {
    check(c, "console_admin_session token extractable", false, "no console_admin_session cookie");
  }
};

cases["P1-05"] = async (c) => {
  const client = await mcpClient(BUSINESS_TOKEN);
  const listed = await client.listTools();
  const queryTool = ["data_query_run", "lucy_query"].find((name) => listed.names.includes(name));
  check(c, "pure MCP exposes data_query_run / lucy_query", Boolean(queryTool), { tools: listed.names.slice(0, 12) });
  if (!queryTool) return;
  let detail = await client.call(queryTool, {
    connectionId: "demo-mysql",
    dimensions: [{ field: "superstore_orders.region" }],
    segments: ["superstore_orders.active_rows"],
    limit: 5
  });
  if (detail.text.includes("index_not_synced") && await ensureLogin()) {
    await http("POST", "/api/semantic-assets/reindex", { body: {} });
    detail = await client.call(queryTool, {
      connectionId: "demo-mysql",
      dimensions: [{ field: "superstore_orders.region" }],
      segments: ["superstore_orders.active_rows"],
      limit: 5
    });
  }
  const combined = `${detail.text}\n${JSON.stringify(detail.structured ?? {})}`;
  let parsedText = null;
  try { parsedText = JSON.parse(detail.text); } catch { /* plain text */ }
  const payload = detail.structured ?? parsedText ?? {};
  const headers = Array.isArray(payload.headers) ? payload.headers : [];
  const rows = Array.isArray(payload.rows) ? payload.rows : [];
  const sql = typeof payload.sql === "string" ? payload.sql : "";
  check(c, "no-measure detail query succeeds (pure MCP)", !detail.isError && headers.length > 0 && rows.length > 0, { tool: queryTool, status: detail.status, ms: detail.ms, headers, rowCount: rows.length });
  check(
    c,
    "final detail headers/rows never leak _detail_row_count or _lucy_detail_count",
    !headers.includes("_detail_row_count") && !headers.includes("_lucy_detail_count")
      && rows.every((row) => Array.isArray(row) && row.length === headers.length),
    { tool: queryTool, headers, leakedInHeaders: headers.includes("_detail_row_count") || headers.includes("_lucy_detail_count") }
  );
  check(
    c,
    "compiled SQL uses neutral _detail_row_count (no _lucy_detail_count)",
    !combined.includes("_lucy_detail_count") && (!sql || sql.includes("_detail_row_count")),
    { hasLegacyToken: combined.includes("_lucy_detail_count"), hasNeutralSqlAlias: sql.includes("_detail_row_count") }
  );
};

cases["P1-06"] = async (c) => {
  const loggedIn = await ensureLogin();
  if (!loggedIn) {
    check(c, "admin session available for branding orthogonality check", false, "no admin session");
    return;
  }
  const beforeBranding = await http("GET", "/api/branding", { auth: false });
  const beforeVersion = (await http("GET", "/api/version", { auth: false })).json?.data ?? {};
  const beforeAuth = String(cookie).split(";").map((part) => part.trim().split("=")[0]).filter(Boolean).sort();
  let update;
  try {
    update = await http("PUT", "/api/branding", { body: { productName: "Acme P1 UAT", brandSlug: "acme-p1-uat" } });
    check(c, "branding update succeeds", update.status === 200 && update.json?.data?.brandSlug === "acme-p1-uat", { status: update.status });

    const afterVersion = (await http("GET", "/api/version", { auth: false })).json?.data ?? {};
    check(
      c,
      "version field keys/values unchanged after branding update",
      afterVersion.productVersion === beforeVersion.productVersion
        && afterVersion.lucyVersion === beforeVersion.lucyVersion
        && afterVersion.productVersion === afterVersion.lucyVersion,
      { productVersion: afterVersion.productVersion, lucyVersion: afterVersion.lucyVersion }
    );

    const afterAuth = String(cookie).split(";").map((part) => part.trim().split("=")[0]).filter(Boolean).sort();
    check(c, "session cookie name unchanged after branding update", JSON.stringify(afterAuth) === JSON.stringify(beforeAuth) && afterAuth.includes("console_admin_session"), { cookieNames: afterAuth });

    const ok = await http("GET", "/api/admin/admins");
    check(c, "existing session still accepted after branding update", ok.status === 200, { status: ok.status });

    const probeA = `brand-a-${Date.now()}`;
    const probeB = `brand-b-${Date.now()}`;
    const conflict = await http("POST", "/api/auth/bootstrap", {
      auth: false,
      headers: { "X-Gateway-Bootstrap-Token": probeA, "x-lucy-bootstrap-token": probeB },
      body: { adminId: "brand-conflict", displayName: "X", password: adminPassword }
    });
    check(
      c,
      "protocol header conflict envelope unchanged after branding update",
      conflict.status === 400 && conflict.json?.error?.code === "AMBIGUOUS_PROTOCOL_HEADER",
      { status: conflict.status, code: conflict.json?.error?.code ?? null }
    );
  } finally {
    if (beforeBranding.status === 200 && beforeBranding.json?.data) {
      await http("PUT", "/api/branding", {
        body: {
          productName: beforeBranding.json.data.productNameOverride ?? "",
          productTitle: beforeBranding.json.data.productTitleOverride ?? "",
          tagline: beforeBranding.json.data.taglineOverride ?? "",
          brandSlug: beforeBranding.json.data.brandSlugOverride ?? ""
        }
      }).catch(() => undefined);
    }
  }
};

// ─── runner ──────────────────────────────────────────────────────────────────

const selected = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const toRun = selected.length > 0 ? selected : Object.keys(cases);
const summary = {
  suite: "UAT-SUITE-REQ0262-DECODENAMING",
  wave: "P1",
  generatedAt: new Date().toISOString(),
  target: { web: WEB, mcpUrl: MCP_URL, container: CONTAINER },
  cases: {}
};
let failed = 0;
let blocked = 0;

for (const caseId of toRun) {
  if (!cases[caseId]) {
    console.error(`unknown case: ${caseId}`);
    process.exit(2);
  }
  const results = [];
  try {
    await cases[caseId](results);
  } catch (error) {
    if (error && error.blocked) {
      blocked += 1;
      results.push({ name: "blocked", pass: false, detail: error.message });
    } else {
      failed += 1;
      results.push({ name: "exception", pass: false, detail: error instanceof Error ? error.message : String(error) });
    }
  }
  const pass = results.length > 0 && results.every((item) => item.pass);
  if (!pass && !results.some((item) => item.name === "blocked" || item.name === "exception")) failed += 1;
  summary.cases[caseId] = { pass, results };
  writeFileSync(path.join(OUT, `${caseId}.json`), `${JSON.stringify(summary.cases[caseId], null, 2)}\n`, "utf8");
  console.log(`[req0262-p1-uat] ${caseId}: ${pass ? "PASS" : "FAIL"} (${results.filter((item) => item.pass).length}/${results.length})`);
  for (const item of results.filter((entry) => !entry.pass)) console.log(`  - ${item.name}: ${JSON.stringify(item.detail).slice(0, 300)}`);
}

summary.verdict = blocked > 0 ? "BLOCKED" : failed > 0 ? "FAIL" : "PASS";
writeFileSync(path.join(OUT, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf8");
console.log(`[req0262-p1-uat] verdict=${summary.verdict} out=${OUT}`);
process.exitCode = blocked > 0 ? 42 : failed > 0 ? 1 : 0;
