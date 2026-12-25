#!/usr/bin/env node
/**
 * REQ-0262 Wave P0 isolated Docker lean UAT driver.
 *
 * Covers: Eval Schema dual-read/single-write (SC-01); access.yaml v2→v3 built-in
 * ID migration + idempotency + conflict refusal + WAL sync (SC-05/06/07);
 * original-token pure-MCP positive/negative controls; audited v3→v2 rollback;
 * gateway error-envelope enum consistency (SC-08); branding orthogonality (SC-09).
 *
 * Usage:
 *   UAT_WEB=http://127.0.0.1:55176 \
 *   UAT_MCP_URL=http://127.0.0.1:57881/mcp \
 *   UAT_CONTAINER=lucy-req0262-p0-lucy-1 \
 *   UAT_PROJECT_ROOT=/data/lucy \
 *   UAT_BOOTSTRAP_TOKEN_FILE=deploy/compose/secrets/webui-bootstrap-token \
 *   UAT_BUSINESS_TOKEN=lucy-demo-agent-token \
 *   UAT_OPS_TOKEN=lucy-demo-ops-token \
 *   UAT_OUT=docs/qa/uat/suites/req0262-system-contracts-decodenaming/runs/2026-12-25-lean \
 *   node scripts/uat/req0262-wave-p0-uat.mjs [--skip-migration] [--no-restart]
 *
 * Never runs against a shared `lucy-demo*` container. Writes per-case JSON and
 * summary.json under UAT_OUT. Exit codes: 0 pass, 1 fail, 2 usage, 42 blocked.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const WEB = process.env.UAT_WEB ?? "http://127.0.0.1:55176";
const MCP_URL = process.env.UAT_MCP_URL ?? "http://127.0.0.1:57881/mcp";
const CONTAINER = process.env.UAT_CONTAINER ?? "lucy-req0262-p0-lucy-1";
const PROJECT_ROOT = process.env.UAT_PROJECT_ROOT ?? "/data/lucy";
const OUT = process.env.UAT_OUT ?? path.join(tmpdir(), "req0262-wave-p0-uat");
const BOOTSTRAP_TOKEN_FILE = process.env.UAT_BOOTSTRAP_TOKEN_FILE;
const BUSINESS_TOKEN = process.env.UAT_BUSINESS_TOKEN ?? "lucy-demo-agent-token";
const OPS_TOKEN = process.env.UAT_OPS_TOKEN ?? "lucy-demo-ops-token";
const SKIP_MIGRATION = process.argv.includes("--skip-migration") || process.env.UAT_SKIP_MIGRATION === "1";
const SKIP_ROLLBACK = process.argv.includes("--skip-rollback") || process.env.UAT_SKIP_ROLLBACK === "1";
const NO_RESTART = process.argv.includes("--no-restart") || process.env.UAT_NO_RESTART === "1";
const WAL_EXPECTED = process.env.UAT_WAL === "1";

if (/^lucy-demo/.test(CONTAINER) && process.env.UAT_ALLOW_SHARED_DEMO !== "1") {
  console.error("refusing to run against a shared lucy-demo* container; use an isolated compose project");
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let cookie = process.env.UAT_ADMIN_COOKIE ?? "";

function dockerExec(script, { input } = {}) {
  return execFileSync("docker", ["exec", "-i", CONTAINER, "sh", "-c", script], {
    input,
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024
  }).toString("utf8");
}

function dockerCli(args) {
  const r = spawnSync(
    "docker",
    ["exec", CONTAINER, "sh", "-c", `cd /app/webui && ./node_modules/.bin/tsx server/config/migrate-builtin-ids-cli.ts ${args}`],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }
  );
  let json = null;
  try { json = JSON.parse(String(r.stdout ?? "").trim().split("\n").pop() || "null"); } catch { /* not json */ }
  return { status: r.status ?? 1, json, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

function dockerRead(rel) {
  return dockerExec(`cat ${PROJECT_ROOT}/${rel}`);
}

function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

async function http(method, route, { body, headers = {}, auth = true, raw = false } = {}) {
  const started = performance.now();
  const res = await fetch(`${WEB}${route}`, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(auth && cookie ? { cookie } : {}),
      ...headers
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const buf = Buffer.from(await res.arrayBuffer());
  const ms = Math.round(performance.now() - started);
  let json = null;
  if (!raw) { try { json = JSON.parse(buf.toString("utf8")); } catch { /* not json */ } }
  return { status: res.status, ms, headers: res.headers, json, text: buf.toString("utf8") };
}

async function ensureLogin() {
  if (cookie) return true;
  if (!BOOTSTRAP_TOKEN_FILE) return false;
  let token = "";
  try { token = readFileSync(BOOTSTRAP_TOKEN_FILE, "utf8").trim(); } catch { return false; }
  const password = `Uat-${Date.now()}-Pw!x9`;
  let r = await fetch(`${WEB}/api/auth/bootstrap`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-lucy-bootstrap-token": token },
    body: JSON.stringify({ adminId: "uatowner0262", displayName: "UAT Owner", password })
  });
  if (r.status >= 300) {
    const stored = (() => { try { return readFileSync(path.join(OUT, ".owner-password"), "utf8").trim(); } catch { return ""; } })();
    r = await fetch(`${WEB}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ adminId: "uatowner0262", password: stored })
    });
  } else {
    writeFileSync(path.join(OUT, ".owner-password"), password, { mode: 0o600 });
  }
  cookie = (r.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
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

async function mcpClient(token) {
  const rpc = async (sessionId, method, params = {}) => {
    const headers = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${token}`
    };
    if (sessionId) headers["mcp-session-id"] = sessionId;
    const started = performance.now();
    const res = await fetch(MCP_URL, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: `${method}-${Date.now()}`, method, params })
    });
    const text = await res.text();
    return { status: res.status, ms: Math.round(performance.now() - started), sessionId: res.headers.get("mcp-session-id"), body: parseRpcBody(text), text };
  };
  const init = await rpc("", "initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "req0262-wave-p0-uat", version: "0.1.0" }
  });
  if (init.status >= 300 || init.body?.error || !init.sessionId) {
    throw new Error(`MCP initialize failed: HTTP ${init.status} ${JSON.stringify(init.body?.error ?? init.body).slice(0, 400)}`);
  }
  await rpc(init.sessionId, "notifications/initialized", {});
  const call = async (name, args = {}) => {
    const out = await rpc(init.sessionId, "tools/call", { name, arguments: args });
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
  const listTools = async () => {
    const out = await rpc(init.sessionId, "tools/list", {});
    const names = (out.body?.result?.tools ?? []).map((tool) => tool?.name).filter((name) => typeof name === "string");
    return { names, ms: out.ms };
  };
  return { initMs: init.ms, call, listTools };
}

async function waitHealthy(timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await http("GET", "/api/health", { auth: false });
      if (res.status === 200) return true;
    } catch { /* retry */ }
    await sleep(1000);
  }
  return false;
}

async function restartContainerIfAllowed() {
  if (NO_RESTART) return { restarted: false, reason: "disabled" };
  execFileSync("docker", ["restart", CONTAINER], { stdio: "pipe" });
  const healthy = await waitHealthy();
  return { restarted: true, healthy };
}

function check(results, name, pass, detail) {
  results.push({ name, pass: Boolean(pass), detail });
}

const NEUTRAL_SUITE = `eval_schema_version: 1
kind: eval_suite
suite_id: req0262_uat_v1
domain: req0262_uat
title: REQ-0262 UAT Suite
cases:
  - id: req0262-uat-001
    case_type: single_turn
    question: UAT Eval dual-read case
    expected_source: semantic_layer
`;
const LEGACY_SUITE = NEUTRAL_SUITE
  .replace("eval_schema_version: 1", "lucy_eval_schema_version: 1")
  .replace("kind: eval_suite", "kind: lucy_eval_suite");
const CONFLICT_SUITE = `eval_schema_version: 1
lucy_eval_schema_version: 2
kind: lucy_eval_suite
suite_id: req0262_uat_v1
domain: req0262_uat
title: REQ-0262 UAT Conflict
cases:
  - id: req0262-uat-001
    case_type: single_turn
    question: UAT Eval conflict
    expected_source: semantic_layer
`;

function resultJson({ neutral = false, legacy = false, conflict = false, suiteHash = "sha256:" + "a".repeat(64) }) {
  const base = {
    eval_result_version: 1,
    suite_id: "req0262_uat_v1",
    suite_hash: suiteHash,
    domain: "req0262_uat",
    runner: { kind: "noop" },
    started_at: "2026-12-25T00:00:00.000Z",
    finished_at: "2026-12-25T00:01:00.000Z",
    results: [{ case_id: "req0262-uat-001", status: "PASS" }]
  };
  if (legacy) {
    const { eval_result_version, ...rest } = base;
    return JSON.stringify({ lucy_eval_result_version: eval_result_version, ...rest });
  }
  if (conflict) {
    return JSON.stringify({ ...base, lucy_eval_result_version: 2 });
  }
  void neutral;
  return JSON.stringify(base);
}

const cases = {};
const state = {};

cases["DEC-R0"] = async (c) => {
  const health = await http("GET", "/api/health", { auth: false });
  check(c, "health 200", health.status === 200, { status: health.status, ms: health.ms });
  const access = dockerRead("webui/config/access.yaml");
  const ktx = dockerRead("ktx.yaml");
  const status = dockerCli(`status --root ${PROJECT_ROOT}`);
  state.initialVersion = status.json?.version;
  state.initialAccess = access;
  state.initialKtx = ktx;
  check(c, "container exec reachable", Boolean(access && ktx), { accessBytes: access.length, ktxBytes: ktx.length });
  check(c, "baseline builtin_id_schema_version=2 (v2 fixture precondition)", status.json?.version === 2, status.json);
  if (state.initialVersion !== 2 && !SKIP_MIGRATION) {
    throw Object.assign(new Error("environment precondition failed: v2 access.yaml required"), { blocked: true });
  }
};

cases["DEC-01"] = async (c) => {
  const loggedIn = await ensureLogin();
  let neutralRes = await http("POST", "/api/eval/suites/import", { body: { dryRun: true, filename: "req0262_uat.yaml", content: NEUTRAL_SUITE } });
  if (neutralRes.status === 401 && loggedIn) {
    neutralRes = await http("POST", "/api/eval/suites/import", { body: { dryRun: true, filename: "req0262_uat.yaml", content: NEUTRAL_SUITE } });
  }
  check(c, "neutral YAML dry-run 200", neutralRes.status === 200 && neutralRes.json?.data?.errors?.length === 0, { status: neutralRes.status, ms: neutralRes.ms });
  const legacyRes = await http("POST", "/api/eval/suites/import", { body: { dryRun: true, filename: "req0262_uat.yaml", content: LEGACY_SUITE } });
  check(c, "legacy YAML dry-run 200", legacyRes.status === 200 && legacyRes.json?.data?.errors?.length === 0, { status: legacyRes.status, ms: legacyRes.ms });
  const proposed = legacyRes.json?.data?.proposedYaml ?? "";
  check(c, "proposedYaml single-writes neutral keys only", proposed.includes("eval_schema_version: 1") && proposed.includes("kind: eval_suite") && !proposed.includes("lucy_eval_schema_version") && !proposed.includes("lucy_eval_suite"), { excerpt: proposed.slice(0, 180) });
  const conflictRes = await http("POST", "/api/eval/suites/import", { body: { dryRun: true, filename: "req0262_uat.yaml", content: CONFLICT_SUITE } });
  check(c, "conflicting suite aliases → HTTP 400 CONFLICTING_SCHEMA_ALIAS", conflictRes.status === 400 && conflictRes.json?.error?.code === "CONFLICTING_SCHEMA_ALIAS", { status: conflictRes.status, error: conflictRes.json?.error ?? null });

  const written = await http("POST", "/api/eval/suites/import", { body: { dryRun: false, filename: "req0262_uat.yaml", content: NEUTRAL_SUITE } });
  const suiteHash = written.json?.data?.suiteHash;
  check(c, "neutral suite write succeeds for result fixtures", written.status === 201 && /^sha256:[a-f0-9]{64}$/.test(String(suiteHash)), { status: written.status, suiteHash });
  const legacyResultRes = await http("POST", "/api/eval/results/import", { body: { dryRun: true, content: resultJson({ legacy: true, suiteHash }) } });
  check(c, "legacy result JSON dual-read 200", legacyResultRes.status === 200, { status: legacyResultRes.status, ms: legacyResultRes.ms, error: legacyResultRes.json?.error ?? null });
  const neutralResultRes = await http("POST", "/api/eval/results/import", { body: { dryRun: true, content: resultJson({ neutral: true, suiteHash }) } });
  check(c, "neutral result JSON 200", neutralResultRes.status === 200, { status: neutralResultRes.status, ms: neutralResultRes.ms });
  const conflictResultRes = await http("POST", "/api/eval/results/import", { body: { dryRun: true, content: resultJson({ conflict: true, suiteHash }) } });
  check(c, "conflicting result aliases → HTTP 400 CONFLICTING_SCHEMA_ALIAS", conflictResultRes.status === 400 && conflictResultRes.json?.error?.code === "CONFLICTING_SCHEMA_ALIAS", { status: conflictResultRes.status, error: conflictResultRes.json?.error ?? null });

  const runnerCheck = dockerExec(`
set -e
d=$(mktemp -d)
cat > "$d/legacy.yaml" <<'YAML'
${LEGACY_SUITE}
YAML
node /app/scripts/eval/lucy-eval-runner.mjs --suite "$d/legacy.yaml" --output "$d/result.json"
node -e 'const fs=require("fs");const j=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));process.stdout.write(JSON.stringify({ok:j.eval_result_version===1&&!Object.prototype.hasOwnProperty.call(j,"lucy_eval_result_version")}))' "$d/result.json"
rm -rf "$d"
`);
  check(c, "CLI eval runner accepts legacy YAML and single-writes eval_result_version", runnerCheck.trim() === '{"ok":true}', { output: runnerCheck.trim() });
};

cases["DEC-02"] = async (c) => {
  const neutral = await http("POST", "/api/eval/suites/import", { body: { dryRun: true, filename: "req0262_uat.yaml", content: NEUTRAL_SUITE } });
  const legacy = await http("POST", "/api/eval/suites/import", { body: { dryRun: true, filename: "req0262_uat.yaml", content: LEGACY_SUITE } });
  const h1 = neutral.json?.data?.suiteHash;
  const h2 = legacy.json?.data?.suiteHash;
  check(c, "neutral vs legacy suite hash identical", Boolean(h1) && h1 === h2, { neutralHash: h1, legacyHash: h2 });
  const download = await http("GET", "/api/eval/suites/req0262_uat/download", { raw: true });
  check(c, "download exports neutral keys only", download.status === 200 && download.text.includes("eval_schema_version: 1") && download.text.includes("kind: eval_suite") && !download.text.includes("lucy_eval_schema_version") && !download.text.includes("lucy_eval_suite"), { status: download.status, headerHash: download.headers.get("x-lucy-suite-hash") });
  check(c, "download X-Lucy-Suite-Hash matches normalized hash", download.headers.get("x-lucy-suite-hash") === h1, { headerHash: download.headers.get("x-lucy-suite-hash"), hash: h1 });
};

cases["DEC-03"] = async (c) => {
  if (SKIP_MIGRATION) {
    check(c, "migration skipped by UAT_SKIP_MIGRATION", true, "skipped");
    return;
  }
  const beforeStatus = dockerCli(`status --root ${PROJECT_ROOT}`);
  check(c, "baseline is v2", beforeStatus.json?.version === 2, beforeStatus.json);
  const migrated = dockerCli(`migrate --root ${PROJECT_ROOT}`);
  state.migrated = migrated.json;
  check(c, "migrate returns migrated + permissionsVerified", migrated.status === 0 && migrated.json?.status === "migrated" && migrated.json?.permissionsVerified === true, migrated.json ?? migrated);
  const accessAfter = dockerRead("webui/config/access.yaml");
  const ktxAfter = dockerRead("ktx.yaml");
  check(c, "access.yaml root builtin_id_schema_version=3", /builtin_id_schema_version:\s*3/.test(accessAfter) && accessAfter.includes("system_catalog_explorer:") && accessAfter.includes("system_usage_analyst:") && (!state.initialAccess.includes("lucy_config:") || accessAfter.includes("template_config_operator:")) && (!state.initialAccess.includes("lucy_ops_observer:") || accessAfter.includes("template_ops_observer:")), { excerpt: accessAfter.slice(0, 300) });
  check(c, "role permission_model_version preserved", /permission_model_version:\s*2/.test(accessAfter), { preserved: /permission_model_version:\s*2/.test(accessAfter) });
  check(c, "ktx.yaml telemetry connection renamed to platform-telemetry", ktxAfter.includes("platform-telemetry:") && !/^\s+lucy-ops:/m.test(ktxAfter), { excerpt: ktxAfter.slice(0, 240) });
  const dirs = dockerExec(`for d in semantic-layer skills wiki; do for base in ${PROJECT_ROOT} ${PROJECT_ROOT}/config; do [ -d "$base/$d/platform-telemetry" ] && echo "$base/$d/platform-telemetry"; done; done`).trim().split(/\n/).filter(Boolean);
  check(c, "telemetry asset directories migrated", dirs.length > 0, { dirs });
  const backup = migrated.json?.backupPath ? dockerExec(`test -f ${migrated.json.backupPath} && echo yes`) : "";
  check(c, "timestamped v2 backup persisted", backup.trim() === "yes" && String(migrated.json?.backupPath).includes("access.yaml.v2."), { backupPath: migrated.json?.backupPath, latest: migrated.json?.backupLatestPath });
  if (WAL_EXPECTED) {
    const walCheck = migrated.json?.walSynced === true && Boolean(migrated.json?.walCheckpointPath) && dockerExec(`test -f ${migrated.json.walCheckpointPath} && echo yes`).trim() === "yes";
    check(c, "WAL authority synced + checkpoint metadata persisted", walCheck, { walSynced: migrated.json?.walSynced, checkpoint: migrated.json?.walCheckpointPath });
  }
  const again = dockerCli(`migrate --root ${PROJECT_ROOT}`);
  check(c, "second migrate is idempotent noop", again.status === 0 && again.json?.status === "noop", again.json ?? again);
  state.restartAfterMigrate = await restartContainerIfAllowed();
  check(c, "runtime healthy after migration (restart/health)", NO_RESTART ? true : state.restartAfterMigrate.healthy === true, state.restartAfterMigrate);
};

cases["DEC-04"] = async (c) => {
  const conflictScript = `
set -e
d=$(mktemp -d)
mkdir -p "$d/webui/config" "$d/.ktx-ui"
if [ -f "${PROJECT_ROOT}/.ktx-ui/audit.sqlite" ]; then
  cp "${PROJECT_ROOT}/.ktx-ui/audit.sqlite" "$d/.ktx-ui/audit.sqlite"
fi
cat > "$d/webui/config/access.yaml" <<'YAML'
roles:
  lucy_admin:
    allow:
      connections: ["*"]
      source_scope: catalog_bound
      tools: [lucy_catalog]
  system_catalog_explorer:
    allow:
      connections: ["*"]
      source_scope: catalog_bound
      tools: [lucy_query]
users:
  - id: admin
    role: lucy_admin
    tokens: []
defaults: {}
YAML
before=$(sha256sum "$d/webui/config/access.yaml" | cut -d' ' -f1)
printf '%s|%s\\n' "$d" "$before"
`;
  const fixtureLine = dockerExec(conflictScript).trim().split("\n").pop();
  const [dir, beforeDigest] = fixtureLine.split("|");
  let conflictResult;
  try {
    conflictResult = dockerCli(`migrate --root ${dir}`);
  } catch (error) {
    conflictResult = { status: 1, json: null, stderr: String(error) };
  }
  const afterDigest = dockerExec(`sha256sum ${dir}/webui/config/access.yaml | cut -d' ' -f1`).trim();
  check(c, "conflicting roles refused (non-zero + BUILTIN_ID_CONFLICT)", conflictResult.status !== 0 && conflictResult.json?.code === "BUILTIN_ID_CONFLICT", conflictResult.json ?? conflictResult.stderr?.slice(0, 400));
  check(c, "conflict output includes actionable diff", String(conflictResult.json?.message ?? "").includes("collision") && Boolean(conflictResult.json?.details?.diff), { conflicts: conflictResult.json?.conflicts ?? null });
  check(c, "original file bytes untouched on conflict", Boolean(beforeDigest) && afterDigest === beforeDigest, { beforeDigest, afterDigest });
  dockerExec(`rm -rf ${dir}`);
};

async function toolSet(client) {
  const listed = await client.listTools();
  const names = new Set(listed.names);
  const catalogTool = ["data_catalog_list", "lucy_catalog", "connection_list"].find((name) => names.has(name));
  const queryTool = ["data_query_run", "lucy_query"].find((name) => names.has(name));
  return { names: listed.names, catalogTool, queryTool, ms: listed.ms };
}

cases["DEC-05"] = async (c) => {
  const business = await mcpClient(BUSINESS_TOKEN);
  const businessTools = await toolSet(business);
  check(c, "business original token initializes MCP with catalog/query tools", Boolean(businessTools.catalogTool && businessTools.queryTool), businessTools);
  const catalog = await business.call(businessTools.catalogTool, {});
  const catalogText = catalog.text + JSON.stringify(catalog.structured ?? {});
  check(c, "business agent pure MCP catalog succeeds (demo-mysql)", !catalog.isError && catalogText.includes("demo-mysql"), { ms: catalog.ms, status: catalog.status });
  if (businessTools.queryTool) {
    const q = await business.call(businessTools.queryTool, {
      connectionId: "demo-mysql",
      measures: ["superstore_orders.total_sales"],
      dimensions: [{ field: "superstore_orders.region" }],
      segments: ["superstore_orders.active_rows"],
      limit: 5
    });
    check(c, "business agent pure MCP data query succeeds after migration", !q.isError && q.text.length > 0, { tool: businessTools.queryTool, ms: q.ms, excerpt: q.text.slice(0, 160) });
  } else {
    check(c, "business agent pure MCP data query succeeds after migration", false, "no query tool exposed");
  }

  const ops = await mcpClient(OPS_TOKEN);
  const opsTools = await toolSet(ops);
  if (!opsTools.queryTool || !opsTools.catalogTool) {
    check(c, "ops token exposes catalog/query tools", false, opsTools);
    return;
  }
  const opsCatalog = await ops.call(opsTools.catalogTool, {});
  const opsCatalogText = opsCatalog.text + JSON.stringify(opsCatalog.structured ?? {});
  const migratedTelemetry = opsCatalogText.includes("platform-telemetry");
  const legacyTelemetry = opsCatalogText.includes("lucy-ops");
  check(c, "ops agent original token sees telemetry connection", !opsCatalog.isError && (migratedTelemetry || legacyTelemetry), { ms: opsCatalog.ms, telemetry: migratedTelemetry ? "platform-telemetry" : legacyTelemetry ? "lucy-ops" : "missing" });
  const telemetryConnectionId = migratedTelemetry ? "platform-telemetry" : "lucy-ops";
  const telemetryQuery = await ops.call(opsTools.queryTool, {
    connectionId: telemetryConnectionId,
    measures: ["ops_calls.call_count"],
    dimensions: [],
    limit: 5
  });
  check(c, "ops agent pure MCP telemetry usage query succeeds", !telemetryQuery.isError && telemetryQuery.text.length > 0, { connectionId: telemetryConnectionId, ms: telemetryQuery.ms, excerpt: telemetryQuery.text.slice(0, 160) });

  const denied = await business.call(businessTools.queryTool, {
    connectionId: telemetryConnectionId,
    measures: ["ops_calls.call_count"],
    dimensions: [],
    limit: 5
  });
  const deniedText = denied.text + JSON.stringify(denied.error ?? "").slice(0, 200);
  check(c, "business agent access to telemetry connection denied (negative control)", denied.isError || /forbidden|denied|未授权|unknown_or_forbidden/i.test(deniedText), { ms: denied.ms, excerpt: deniedText.slice(0, 200) });
};

cases["DEC-06"] = async (c) => {
  await ensureLogin();
  const del = await http("DELETE", "/api/admin/roles/system_catalog_explorer", { body: { dryRun: true } });
  check(c, "system_catalog_explorer delete protection (403 PROTECTED_ROLE)", del.status === 403 && del.json?.error?.code === "PROTECTED_ROLE", { status: del.status, error: del.json?.error ?? null });
  const rolesList = await http("GET", "/api/admin/roles");
  const ids = (rolesList.json?.data?.roles ?? []).map((role) => role.id);
  check(c, "role list exposes system_catalog_explorer", rolesList.status === 200 && ids.includes("system_catalog_explorer"), { ids: ids.slice(0, 20) });
  const badCopy = await http("POST", "/api/admin/roles/template_config_operator/copy", {
    body: {
      dryRun: true,
      newRoleId: "uat_cfg_copy_invalid",
      role: {
        description: "invalid copy",
        permission_model_version: 2,
        allow: { ops: [{ tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"], connections: ["demo-mysql"] }] }
      }
    }
  });
  check(c, "template_config_operator copy contract rejects incomplete allow.ops", badCopy.status === 400 && badCopy.json?.error?.code === "CONFIG_ROLE_OPS_CONTRACT_INVALID", { status: badCopy.status, error: badCopy.json?.error ?? null });
  const goodCopy = await http("POST", "/api/admin/roles/template_config_operator/copy", {
    body: {
      dryRun: true,
      newRoleId: "uat_cfg_copy_valid",
      role: {
        description: "valid copy",
        permission_model_version: 2,
        allow: {
          ops: [
            { tools: ["lucy_ops_connection_tables"], asset_kinds: ["governance"], connections: ["demo-mysql"] },
            { tools: ["lucy_ops_source_import"], asset_kinds: ["semantic"], connections: ["demo-mysql"] }
          ]
        }
      }
    }
  });
  check(c, "template_config_operator copy contract accepts fixed grant set", goodCopy.status === 200, { status: goodCopy.status, error: goodCopy.json?.error ?? null });
};

cases["DEC-07"] = async (c) => {
  if (SKIP_MIGRATION || SKIP_ROLLBACK) {
    check(c, "rollback skipped by flag", true, "skipped");
    return;
  }
  const rolled = dockerCli(`rollback --root ${PROJECT_ROOT}`);
  check(c, "rollback returns rolled_back + permissionsVerified", rolled.status === 0 && rolled.json?.status === "rolled_back" && rolled.json?.permissionsVerified === true, rolled.json ?? rolled);
  const access = dockerRead("webui/config/access.yaml");
  const ktx = dockerRead("ktx.yaml");
  check(c, "access.yaml restored to v2 IDs", access.includes("lucy_admin:") && access.includes("lucy_ops_reader:") && access.includes("builtin_id_schema_version: 2") && !access.includes("platform-telemetry"), { excerpt: access.slice(0, 240) });
  check(c, "ktx.yaml restored to lucy-ops", /^\s+lucy-ops:/m.test(ktx) && !ktx.includes("platform-telemetry:"), { excerpt: ktx.slice(0, 200) });
  if (WAL_EXPECTED) {
    check(c, "rollback synced WAL authority", rolled.json?.walSynced === true, { walSynced: rolled.json?.walSynced });
  }
  const again = dockerCli(`rollback --root ${PROJECT_ROOT}`);
  check(c, "second rollback is idempotent noop", again.status === 0 && again.json?.status === "noop", again.json ?? again);
  const restarted = await restartContainerIfAllowed();
  // MCP proxy listener can lag a few seconds behind /api/health after container restart.
  let business;
  let lastErr;
  for (let attempt = 0; attempt < 15; attempt++) {
    try {
      business = await mcpClient(BUSINESS_TOKEN);
      break;
    } catch (err) {
      lastErr = err;
      await sleep(1000);
    }
  }
  if (!business) throw lastErr ?? new Error("MCP unreachable after rollback restart");
  const businessTools = await toolSet(business);
  const q = await business.call(businessTools.catalogTool, {});
  check(c, "original business token still succeeds after rollback", !q.isError && (q.text + JSON.stringify(q.structured ?? {})).includes("demo-mysql"), { restarted, ms: q.ms });
};

cases["DEC-08"] = async (c) => {
  const grep = dockerExec(`grep -c "MCP_GATEWAY_ERROR_ENVELOPE\\|gateway_inactivity_timeout\\|gateway_hard_deadline" /app/webui/server/proxy/timeout-diagnostics.ts /app/webui/server/proxy/mcp-proxy.ts`);
  check(c, "gateway envelope enum pinned in proxy runtime", grep.includes("timeout-diagnostics.ts") && grep.includes("mcp-proxy.ts"), { matches: grep.trim().split("\n") });
  check(c, "canonical originLayer/kind present", dockerExec(`grep -q '"mcp_gateway"' /app/webui/server/proxy/mcp-proxy.ts && grep -q '"gateway_inactivity_timeout"' /app/webui/server/proxy/timeout-diagnostics.ts && echo ok`).trim() === "ok", {});
};

cases["DEC-09"] = async (c) => {
  await ensureLogin();
  const beforeBranding = await http("GET", "/api/branding");
  const beforeNeutral = await http("POST", "/api/eval/suites/import", { body: { dryRun: true, filename: "req0262_brand.yaml", content: NEUTRAL_SUITE } });
  const beforeHash = beforeNeutral.json?.data?.suiteHash;
  const update = await http("PUT", "/api/branding", { body: { productName: "Acme UAT", brandSlug: "acme-uat" } });
  check(c, "branding update succeeds", update.status === 200 && update.json?.data?.brandSlug === "acme-uat", { status: update.status, data: update.json?.data ?? update.json?.error });
  const afterNeutral = await http("POST", "/api/eval/suites/import", { body: { dryRun: true, filename: "req0262_brand.yaml", content: NEUTRAL_SUITE } });
  const afterLegacy = await http("POST", "/api/eval/suites/import", { body: { dryRun: true, filename: "req0262_brand.yaml", content: LEGACY_SUITE } });
  check(c, "Eval protocol keys/hash unchanged after branding", afterNeutral.status === 200 && afterLegacy.status === 200 && afterNeutral.json?.data?.suiteHash === beforeHash && afterLegacy.json?.data?.suiteHash === beforeHash, { beforeHash, afterHash: afterNeutral.json?.data?.suiteHash });
  const rolesList = await http("GET", "/api/admin/roles");
  const ids = (rolesList.json?.data?.roles ?? []).map((role) => role.id);
  check(c, "built-in role ids unchanged after branding", ids.some((id) => id === "system_catalog_explorer" || id === "lucy_admin"), { sample: ids.slice(0, 12) });
  // Restore original branding text values.
  if (beforeBranding.status === 200 && beforeBranding.json?.data) {
    await http("PUT", "/api/branding", { body: {
      productName: beforeBranding.json.data.productNameOverride ?? "",
      productTitle: beforeBranding.json.data.productTitleOverride ?? "",
      tagline: beforeBranding.json.data.taglineOverride ?? "",
      brandSlug: beforeBranding.json.data.brandSlugOverride ?? ""
    } });
  }
};

// ─── runner ──────────────────────────────────────────────────────────────────

const selected = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const toRun = selected.length > 0 ? selected : Object.keys(cases);
const summary = { suite: "UAT-SUITE-REQ0262-DECODENAMING", wave: "P0", generatedAt: new Date().toISOString(), target: { web: WEB, mcpUrl: MCP_URL, container: CONTAINER, projectRoot: PROJECT_ROOT }, cases: {} };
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
  console.log(`[req0262-uat] ${caseId}: ${pass ? "PASS" : "FAIL"} (${results.filter((item) => item.pass).length}/${results.length})`);
  for (const item of results.filter((entry) => !entry.pass)) console.log(`  - ${item.name}: ${JSON.stringify(item.detail).slice(0, 300)}`);
}

summary.verdict = blocked > 0 ? "BLOCKED" : failed > 0 ? "FAIL" : "PASS";
writeFileSync(path.join(OUT, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf8");
console.log(`[req0262-uat] verdict=${summary.verdict} out=${OUT}`);
process.exitCode = blocked > 0 ? 42 : failed > 0 ? 1 : 0;
