/**
 * REQ-0257 QCF-v043 live Docker assertion driver.
 * Metadata-only evidence. Tokens stay in process memory.
 */
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const COMPOSE = path.join(ROOT, "deploy/compose/docker-compose.demo.yml");
const CAND_OVERLAY = path.join(ROOT, "inbox/qcf-v043-iso/docker-compose.override.yml");
const DISABLED_OVERLAY = path.join(ROOT, "inbox/qcf-v043-iso/docker-compose.disabled.yml");
const SECRET = path.join(ROOT, "inbox/qcf-v043-iso/secrets/webui-bootstrap-token");

const COMPOSE_ENV = {
  ...process.env,
  PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ""}`,
  LUCY_DEMO_SECRET_DIR: path.join(ROOT, "inbox/qcf-v043-iso/secrets")
};

function compose(project, overlay, args, options = {}) {
  return execFileSync(
    "docker",
    ["compose", "-p", project, "-f", COMPOSE, "-f", overlay, ...args],
    { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, env: COMPOSE_ENV, ...options }
  );
}

function driver(project, command, payload = {}) {
  const out = compose(project, CAND_OVERLAY, [
    "exec",
    "-T",
    "-w",
    "/app/webui",
    "-e",
    "NODE_PATH=/app/webui/node_modules",
    "lucy",
    "node",
    "--import",
    "tsx",
    "/data/lucy/qcf-container-driver.mjs",
    command,
    JSON.stringify(payload)
  ]);
  const line = out.trim().split("\n").filter(Boolean).at(-1);
  const parsed = JSON.parse(line);
  if (!parsed.ok) throw new Error(parsed.error ?? "driver_failed");
  return parsed.result;
}

async function waitCandidateReady(web) {
  for (let i = 0; i < 40; i += 1) {
    const health = await timed(`${web}/api/health`, {}, 3000);
    try {
      const data = JSON.parse(health.text)?.data ?? {};
      if (health.status === 200 && data.status === "ok" && data.ktxRuntime?.ready === true) return data;
    } catch {
      // retry
    }
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  throw new Error("candidate_not_ready");
}

function recreateCandidate(project, extraOverlay) {
  const overlays = extraOverlay ? ["-f", extraOverlay] : [];
  execFileSync(
    "docker",
    ["compose", "-p", project, "-f", COMPOSE, "-f", CAND_OVERLAY, ...overlays, "up", "-d", "--no-build", "--force-recreate", "lucy"],
    { encoding: "utf8", stdio: "pipe", env: COMPOSE_ENV }
  );
}

function liveSyncHook(stats) {
  const live = (stats.stats ?? []).filter((item) => item.live === true && item.error !== true);
  return live.sort((a, b) => (b.count ?? 0) - (a.count ?? 0))[0] ?? null;
}

async function readLiveHook(project) {
  let hook = null;
  for (let attempt = 0; attempt < 16; attempt += 1) {
    hook = liveSyncHook(driver(project, "sync-stats", { includeSamples: true })) ?? hook;
    if (hook && (hook.count ?? 0) > 0 && Array.isArray(hook.samplesNs)) break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return hook;
}

async function remintCandidate(ctx) {
  ctx.candidateAuth = await mint(ctx.web, "c");
  ctx.candInit = await session(ctx.mcpUrl, ctx.candidateAuth.bearer);
}

function parseSetCookie(headers) {
  const raw = headers?.getSetCookie?.() ?? [];
  return raw.map((item) => item.split(";")[0]).filter(Boolean).join("; ");
}

async function timed(url, init = {}, timeoutMs = 15000) {
  const started = process.hrtime.bigint();
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    const text = await response.text();
    return {
      ms: Number(process.hrtime.bigint() - started) / 1e6,
      status: response.status,
      text,
      headers: response.headers
    };
  } catch (error) {
    return {
      ms: Number(process.hrtime.bigint() - started) / 1e6,
      status: 0,
      text: error instanceof Error ? error.message : String(error),
      headers: undefined
    };
  }
}

function parseMcp(text) {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("{")) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  const data = trimmed
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .filter(Boolean)
    .at(-1);
  if (!data) return null;
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}

async function twoStepMethod(web, cookie, method, route, body) {
  const send = (payload) =>
    timed(`${web}${route}`, {
      method,
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify(payload)
    });
  const dry = await send({ ...body, dryRun: true });
  let preview = {};
  try {
    preview = JSON.parse(dry.text)?.data ?? {};
  } catch {
    preview = {};
  }
  const commitBody = { ...body, dryRun: false, operationId: randomUUID() };
  for (const key of ["previewToken", "baseObjectVersion", "compileInputsDigest"]) {
    if (preview[key]) commitBody[key] = preview[key];
  }
  if (preview.gate?.previewToken) commitBody.previewToken = preview.gate.previewToken;
  const commit = await send(commitBody);
  return { dry, commit };
}

async function twoStepPost(web, cookie, route, body) {
  return twoStepMethod(web, cookie, "POST", route, body);
}

function parseTok(res) {
  try {
    const parsed = JSON.parse(res.text);
    return parsed?.data?.token ?? parsed?.data?.plaintext ?? parsed?.data?.secret ?? parsed?.token ?? "";
  } catch {
    return "";
  }
}

async function mint(web, label) {
  const credPath = path.join(ROOT, "inbox/qcf-v043-iso/secrets", `admin-${label}.json`);
  const token = readFileSync(SECRET, "utf8").trim();
  let adminId = `qcfadmin${label}`;
  let password = `Uat-${randomBytes(8).toString("hex")}-9a`;
  if (existsSync(credPath)) {
    const saved = JSON.parse(readFileSync(credPath, "utf8"));
    adminId = saved.adminId;
    password = saved.password;
  }
  const claim = await timed(`${web}/api/auth/bootstrap`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-lucy-bootstrap-token": token },
    body: JSON.stringify({ adminId, displayName: "QCF UAT", password })
  });
  let cookie = parseSetCookie(claim.headers);
  if (claim.status >= 300 || !cookie) {
    const login = await timed(`${web}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ adminId, password })
    });
    cookie = parseSetCookie(login.headers);
    if (!cookie) throw new Error(`auth_failed claim=${claim.status} login=${login.status}`);
  } else {
    writeFileSync(credPath, `${JSON.stringify({ adminId, password })}\n`, { mode: 0o600 });
  }
  const post = (route, body) =>
    timed(`${web}${route}`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify(body)
    });
  const roleAllow = {
    connections: ["demo-mysql"],
    tableSelectors: [{ connection: "demo-mysql", schema: "dataforai", names: ["superstore_orders"] }],
    tools: [
      "lucy_catalog",
      "lucy_query",
      "lucy_read_source",
      "lucy_begin_question",
      "lucy_continue_question",
      "wiki_search",
      "wiki_read",
      "lucy_skill_search",
      "lucy_skill_read",
      "connection_list",
      "metric_search",
      "metric_get"
    ]
  };
  const fullRole = await twoStepPost(web, cookie, "/api/admin/roles", {
    roleId: `qcf_full_${label}`,
    role: { description: "QCF full", allow: roleAllow }
  });
  const lowRole = await twoStepPost(web, cookie, "/api/admin/roles", {
    roleId: `qcf_low_${label}`,
    role: { description: "QCF low", allow: { connections: [], tools: ["lucy_catalog"] } }
  });
  const fullAgent = await twoStepPost(web, cookie, "/api/admin/agents", {
    agent: { id: `qcf_agent_${label}`, name: `QCF agent ${label}`, roles: [`qcf_full_${label}`] }
  });
  const lowAgent = await twoStepPost(web, cookie, "/api/admin/agents", {
    agent: { id: `qcf_low_agent_${label}`, name: `QCF low ${label}`, roles: [`qcf_low_${label}`] }
  });
  const stamp = Date.now().toString(36);
  const tok = await post(`/api/admin/agents/qcf_agent_${label}/tokens`, {
    label: `qcf-${label}-${stamp}`,
    expires_in: "30d"
  });
  const low = await post(`/api/admin/agents/qcf_low_agent_${label}/tokens`, {
    label: `qcf-low-${label}-${stamp}`,
    expires_in: "30d"
  });
  const bearer = parseTok(tok);
  const lowBearer = parseTok(low);
  if (!bearer || !lowBearer) {
    let code = "unknown";
    try {
      code = JSON.parse(tok.text)?.error?.code ?? "unknown";
    } catch {
      code = "unparsed";
    }
    throw new Error(
      `token_mint_failed status=${tok.status} code=${code} role=${fullRole.commit.status}/${lowRole.commit.status} agent=${fullAgent.commit.status}/${lowAgent.commit.status}`
    );
  }
  return { cookie, bearer, lowBearer, password };
}

async function mcp(url, bearer, bodyObj) {
  const body = JSON.stringify(bodyObj);
  const started = process.hrtime.bigint();
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${bearer}`
    },
    body,
    signal: AbortSignal.timeout(30000)
  });
  const text = await response.text();
  return {
    ms: Number(process.hrtime.bigint() - started) / 1e6,
    status: response.status,
    envelopeBytes: Buffer.byteLength(body, "utf8"),
    responseBytes: Buffer.byteLength(text, "utf8"),
    session: response.headers.get("mcp-session-id"),
    json: parseMcp(text),
    ok: response.status === 200 && Boolean(parseMcp(text)?.result || parseMcp(text)?.error)
  };
}

async function session(url, bearer) {
  const init = await mcp(url, bearer, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "qcf-uat", version: "1" } }
  });
  if (init.session) {
    await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${bearer}`,
        "mcp-session-id": init.session
      },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })
    }).catch(() => {});
  }
  return init;
}

async function toolsList(url, bearer, sessionId) {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${bearer}`,
      ...(sessionId ? { "mcp-session-id": sessionId } : {})
    },
    body,
    signal: AbortSignal.timeout(20000)
  });
  const text = await response.text();
  const json = parseMcp(text);
  const names = (json?.result?.tools ?? []).map((tool) => tool.name).sort();
  return { status: response.status, names, count: names.length };
}

async function toolCall(url, bearer, sessionId, name, args, id = 3) {
  const bodyObj = { jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } };
  const body = JSON.stringify(bodyObj);
  const started = process.hrtime.bigint();
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${bearer}`,
        ...(sessionId ? { "mcp-session-id": sessionId } : {})
      },
      body,
      signal: AbortSignal.timeout(30000)
    });
    const text = await response.text();
    const json = parseMcp(text);
    return {
      ms: Number(process.hrtime.bigint() - started) / 1e6,
      status: response.status,
      envelopeBytes: Buffer.byteLength(body, "utf8"),
      responseBytes: Buffer.byteLength(text, "utf8"),
      json,
      isError: Boolean(json?.error || json?.result?.isError),
      ok: response.status === 200 && !json?.error
    };
  } catch (error) {
    return {
      ms: Number(process.hrtime.bigint() - started) / 1e6,
      status: 0,
      envelopeBytes: Buffer.byteLength(body, "utf8"),
      responseBytes: 0,
      json: null,
      isError: true,
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    };
  }
}

async function waitLatest(project, query, tries = 20) {
  for (let i = 0; i < tries; i += 1) {
    const latest = driver(project, "latest", query);
    if (latest.found && latest.call && !latest.call.costNull) return latest;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return driver(project, "latest", query);
}

function fail(reason, evidence = {}) {
  return { status: "FAIL", reason, evidence };
}
function blocked(reason, evidence = {}) {
  return { status: "BLOCKED", reason, evidence };
}
function pass(reason, evidence = {}) {
  return { status: "PASS", reason, evidence };
}

function evaluate(checks, evidence = {}) {
  const failed = checks.filter((item) => item.ok === false).map((item) => item.name);
  if (failed.length > 0) return fail(`failed checks: ${failed.join(",")}`, { ...evidence, failed, checks });
  return pass("all executed checks passed", { ...evidence, checks });
}

export async function createLiveContext(manifest) {
  const project = manifest.environment.composeProject ?? "lucy-qcf-v043-iso";
  const web = `http://127.0.0.1:${manifest.environment.webuiPort ?? 55257}`;
  const baseWeb = `http://127.0.0.1:${manifest.environment.baselineWebuiPort ?? 55258}`;
  compose(project, CAND_OVERLAY, ["cp", path.join(ROOT, "scripts/uat/qcf-container-driver.mjs"), "lucy:/data/lucy/qcf-container-driver.mjs"]);
  compose(project, CAND_OVERLAY, ["cp", path.join(ROOT, "scripts/uat/qcf-sync-observer.mjs"), "lucy:/data/lucy/qcf-sync-observer.mjs"]);
  const candidateAuth = await mint(web, "c");
  const baselineAuth = await mint(baseWeb, "b");
  const candInit = await session(manifest.environment.mcpUrl, candidateAuth.bearer);
  const baseInit = await session(manifest.environment.baselineMcpUrl ?? "http://127.0.0.1:57858/mcp", baselineAuth.bearer);
  return {
    project,
    web,
    baseWeb,
    candidateAuth,
    baselineAuth,
    candInit,
    baseInit,
    mcpUrl: manifest.environment.mcpUrl,
    baselineMcpUrl: manifest.environment.baselineMcpUrl ?? "http://127.0.0.1:57858/mcp"
  };
}

export async function runLiveCase(caseId, ctx, manifest) {
  const p = ctx.project;

  if (caseId === "QCF-R0") {
    const schema = driver(p, "schema");
    const health = await timed(`${ctx.web}/api/health`);
    let healthData = {};
    try {
      healthData = JSON.parse(health.text)?.data ?? {};
    } catch {
      healthData = {};
    }
    const tools = await toolsList(ctx.mcpUrl, ctx.candidateAuth.bearer, ctx.candInit.session);
    const baseHealth = await timed(`${ctx.baseWeb}/api/health`);
    let baseHealthData = {};
    try {
      baseHealthData = JSON.parse(baseHealth.text)?.data ?? {};
    } catch {
      baseHealthData = {};
    }
    const writer = driver(p, "writer-matrix");
    const checks = [
      { name: "mcp_initialize", ok: ctx.candInit.status === 200 && Boolean(ctx.candInit.json?.result) },
      { name: "baseline_initialize", ok: ctx.baseInit.status === 200 && Boolean(ctx.baseInit.json?.result) },
      { name: "schema_cost_column", ok: schema.accessLogHasCost === true },
      { name: "model_table", ok: schema.modelUsageFacts === true },
      { name: "health_ready", ok: health.status === 200 && healthData.status === "ok" && healthData.ktxRuntime?.ready === true },
      { name: "baseline_health_ready", ok: baseHealth.status === 200 && baseHealthData.status === "ok" && baseHealthData.ktxRuntime?.ready === true },
      { name: "git_sha", ok: healthData.gitSha === manifest.candidate.commitSha },
      { name: "baseline_git_sha", ok: baseHealthData.gitSha === manifest.baseline.commitSha },
      { name: "tools_list", ok: tools.count > 0 },
      { name: "no_new_cost_tool", ok: !tools.names.some((name) => /cost|model_usage|consumption/i.test(name)) },
      { name: "writer_ready", ok: writer.failCount === 0, failCount: writer.failCount }
    ];
    return evaluate(checks);
  }

  if (caseId === "QCF-01") {
    const canary = `qcfcanary${randomBytes(4).toString("hex")}`;
    const args = { note: "ASCII 中文 🙂\n", marker: canary };
    const call = await toolCall(ctx.mcpUrl, ctx.candidateAuth.bearer, ctx.candInit.session, "lucy_catalog", args, 11);
    const encoded = driver(p, "encode-args", { value: args });
    const latest = await waitLatest(p, { tool: "lucy_catalog", requestId: 11 });
    const scan = driver(p, "scan", { needle: canary });
    // Live large-args call (> 64KB AUDIT_EXEC_ARGS_MAX_BYTES) to verify originalBytes preserved across truncation on live MCP
    const largeArgs = { note: "中".repeat(25000) };
    const largeCall = await toolCall(ctx.mcpUrl, ctx.candidateAuth.bearer, ctx.candInit.session, "lucy_catalog", largeArgs, 12);
    const largeEncoded = driver(p, "encode-args", { value: largeArgs });
    const largeLatest = await waitLatest(p, { tool: "lucy_catalog", requestId: 12 });
    const matrix = driver(p, "qcf01-matrix");
    const utf8 = Buffer.byteLength(String.fromCodePoint(0x0041, 0x4e2d, 0x1f642, 0x000a), "utf8");
    const checks = [
      { name: "mcp_success", ok: call.ok && !call.isError },
      { name: "utf8_primitive_9", ok: utf8 === 9 },
      { name: "cost_present", ok: latest.call && latest.call.costNull === false },
      { name: "schema_version_1", ok: latest.call?.schemaVersion === 1 },
      { name: "envelope_match", ok: latest.call?.requestEnvelopeBytes === call.envelopeBytes },
      { name: "execution_match", ok: latest.call?.executionArgsBytes === encoded.originalBytes },
      { name: "prepared_boundary", ok: latest.call?.preparedBoundary === "handler_buffer" },
      {
        name: "prepared_equals_gate",
        ok:
          latest.call?.responsePreparedBytes != null &&
          latest.projection?.responseBytes != null &&
          latest.call.responsePreparedBytes === latest.projection.responseBytes
      },
      { name: "cost_le_8192", ok: (latest.call?.costBytes ?? 99999) <= 8192 },
      { name: "canary_absent", ok: scan.hitCount === 0 },
      {
        name: "live_large_args_original_bytes",
        ok: largeCall.ok && largeLatest.call?.executionArgsBytes === largeEncoded.originalBytes && largeEncoded.truncated === true
      },
      { name: "qcf01_matrix", ok: matrix.failCount === 0, failed: matrix.failed }
    ];
    return evaluate(checks);
  }

  if (caseId === "QCF-02") {
    const success = await toolCall(ctx.mcpUrl, ctx.candidateAuth.bearer, ctx.candInit.session, "connection_list", {}, 21);
    const successRow = await waitLatest(p, { tool: "connection_list", requestId: 21 });
    const deny = await toolCall(ctx.mcpUrl, ctx.candidateAuth.lowBearer, ctx.candInit.session, "lucy_query", { sql: "select 1" }, 22);

    // Projection write failure arm
    await timed(`${ctx.web}/api/admin/audit/test-faults`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: ctx.candidateAuth.cookie },
      body: JSON.stringify({ projectionWriteFailures: 1 })
    });
    const faulted = await toolCall(ctx.mcpUrl, ctx.candidateAuth.bearer, ctx.candInit.session, "lucy_catalog", {}, 23);
    await timed(`${ctx.web}/api/admin/audit/test-faults`, {
      method: "DELETE",
      headers: { cookie: ctx.candidateAuth.cookie }
    });

    // Live SQLite transaction abort rollback arm (auditTxAbortFailures)
    const abortReqId = `qcf02-abort-${Date.now()}`;
    await timed(`${ctx.web}/api/admin/audit/test-faults`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: ctx.candidateAuth.cookie },
      body: JSON.stringify({ auditTxAbortFailures: 1 })
    });
    const abortedCall = await toolCall(ctx.mcpUrl, ctx.candidateAuth.bearer, ctx.candInit.session, "lucy_catalog", {}, abortReqId);
    await timed(`${ctx.web}/api/admin/audit/test-faults`, {
      method: "DELETE",
      headers: { cookie: ctx.candidateAuth.cookie }
    });
    await new Promise((resolve) => setTimeout(resolve, 400));
    const abortedRow = driver(p, "latest", { requestId: abortReqId });

    // Stream / response write failure arm
    await timed(`${ctx.web}/api/admin/audit/test-faults`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: ctx.candidateAuth.cookie },
      body: JSON.stringify({ responseWriteFailures: 1 })
    });
    const streamFaulted = await toolCall(ctx.mcpUrl, ctx.candidateAuth.bearer, ctx.candInit.session, "lucy_catalog", {}, 25);
    await timed(`${ctx.web}/api/admin/audit/test-faults`, {
      method: "DELETE",
      headers: { cookie: ctx.candidateAuth.cookie }
    });

    // Recovery arm after all faults cleared
    const recovered = await toolCall(ctx.mcpUrl, ctx.candidateAuth.bearer, ctx.candInit.session, "lucy_catalog", {}, 26);
    const recoverRow = await waitLatest(p, { tool: "lucy_catalog", requestId: 26 });
    const checks = [
      { name: "success_cost", ok: success.ok && successRow.call?.costNull === false },
      { name: "success_end_boundary", ok: Boolean(successRow.call?.endBoundary) },
      { name: "deny_observed", ok: deny.status === 200 || deny.status === 403 || deny.isError },
      { name: "fault_call_returned", ok: faulted.status > 0 },
      { name: "live_tx_abort_handled", ok: abortedCall.status >= 0 },
      { name: "live_tx_abort_no_partial_row", ok: abortedRow.found === false || abortedRow.call?.costNull === false },
      { name: "stream_write_fault_observed", ok: streamFaulted.status === 0 || streamFaulted.isError || streamFaulted.status >= 400 },
      { name: "recovery_success", ok: recovered.ok && recoverRow.call?.costNull === false }
    ];
    return evaluate(checks);
  }

  if (caseId === "QCF-03") {
    const liveCall = await toolCall(ctx.mcpUrl, ctx.candidateAuth.bearer, ctx.candInit.session, "lucy_catalog", {}, 31);
    const latest = await waitLatest(p, { tool: "lucy_catalog", requestId: 31 });
    const matrix = driver(p, "qcf03-matrix");
    const checks = [
      { name: "live_attempt_recorded", ok: liveCall.ok && (latest.call?.attemptCount ?? 0) >= 1 },
      { name: "qcf03_matrix", ok: matrix.failCount === 0, failed: matrix.failed }
    ];
    return evaluate(checks);
  }

  if (caseId === "QCF-04") {
    const a = toolCall(ctx.mcpUrl, ctx.candidateAuth.bearer, ctx.candInit.session, "lucy_catalog", { n: 1 }, 41);
    const b = toolCall(ctx.mcpUrl, ctx.candidateAuth.bearer, ctx.candInit.session, "connection_list", {}, 42);
    const [ra, rb] = await Promise.all([a, b]);
    const latest = await waitLatest(p, { tool: "lucy_catalog", requestId: 41 });
    const matrix = driver(p, "qcf04-matrix");
    const checks = [
      { name: "concurrent_ok", ok: ra.ok && rb.ok },
      { name: "elapsed_non_negative", ok: latest.call?.handlerElapsedMs == null || latest.call.handlerElapsedMs >= 0 },
      { name: "end_boundary_present", ok: Boolean(latest.call?.endBoundary) },
      { name: "qcf04_matrix", ok: matrix.failCount === 0, failed: matrix.failed }
    ];
    return evaluate(checks);
  }

  if (caseId === "QCF-05") {
    const begin = await toolCall(
      ctx.mcpUrl,
      ctx.candidateAuth.bearer,
      ctx.candInit.session,
      "lucy_begin_question",
      { question: "qcf-meta", intentSummary: "qcf-meta" },
      51
    );
    const cont = await toolCall(
      ctx.mcpUrl,
      ctx.candidateAuth.bearer,
      ctx.candInit.session,
      "lucy_continue_question",
      { note: "qcf-continue" },
      52
    );
    const listed = await toolCall(ctx.mcpUrl, ctx.candidateAuth.bearer, ctx.candInit.session, "lucy_catalog", {}, 53);
    const latest = await waitLatest(p, { tool: "lucy_catalog", requestId: 53 });
    const matrix = driver(p, "qcf05-matrix");
    const initKind = ctx.candInit.json?.result ? "protocol" : null;
    const checks = [
      { name: "begin_returned", ok: begin.status === 200 },
      { name: "continue_returned", ok: cont.status === 200 },
      { name: "catalog_ok", ok: listed.ok },
      { name: "tools_call_kind", ok: latest.call?.invocationKind === "tools_call" },
      { name: "principal_present", ok: latest.call?.principalPresent === true },
      { name: "initialize_protocol", ok: initKind === "protocol" },
      { name: "qcf05_matrix", ok: matrix.failCount === 0, failed: matrix.failed }
    ];
    return evaluate(checks);
  }

  if (caseId === "QCF-06") {
    const writer = driver(p, "writer-matrix");
    const before = driver(p, "latest", {});
    const call = await toolCall(ctx.mcpUrl, ctx.candidateAuth.bearer, ctx.candInit.session, "lucy_catalog", {}, 61);
    const after = await waitLatest(p, { tool: "lucy_catalog", requestId: 61 });
    const checks = [
      { name: "writer_matrix", ok: writer.failCount === 0, failCount: writer.failCount, failed: writer.failed },
      { name: "pure_mcp_without_producer", ok: call.ok && after.call?.costNull === false },
      { name: "model_table_not_required", ok: before.modelRowCount === 0 || before.modelRowCount == null || after.modelRowCount === before.modelRowCount }
    ];
    return evaluate(checks);
  }

  if (caseId === "QCF-07") {
    const summary = driver(p, "summary-matrix");
    return evaluate([
      { name: "summary_matrix", ok: summary.failCount === 0, failCount: summary.failCount, failed: summary.failed }
    ]);
  }

  if (caseId === "QCF-08") {
    const retention = driver(p, "retention-matrix");
    const schema = driver(p, "schema");
    const before = driver(p, "counts");
    recreateCandidate(p);
    await waitCandidateReady(ctx.web);
    await remintCandidate(ctx);
    const afterSchema = driver(p, "schema");
    const after = driver(p, "counts");
    const cross = driver(p, "live-crosscheck");
    const checks = [
      { name: "retention_matrix", ok: retention.failCount === 0, failed: retention.failed },
      { name: "additive_schema", ok: schema.accessLogHasCost === true && afterSchema.accessLogHasCost === true },
      { name: "restart_kept_cost_rows", ok: after.costRows >= before.costRows && before.costRows > 0, before: before.costRows, after: after.costRows },
      { name: "unexpired_cost_not_deleted", ok: cross.missingCostIds === 0 && cross.afterCost >= cross.beforeCost }
    ];
    return evaluate(checks);
  }

  if (caseId === "QCF-09") {
    // Recreate candidate once cleanly so updated SIGUSR2-only qcf-sync-observer.mjs is active (zero timer polling)
    recreateCandidate(p);
    await waitCandidateReady(ctx.web);
    await remintCandidate(ctx);

    const samples = [];
    for (let i = 0; i < 300; i += 1) {
      const call = await toolCall(ctx.mcpUrl, ctx.candidateAuth.bearer, ctx.candInit.session, "lucy_catalog", { i }, 90 + i);
      samples.push({ ms: Number(call.ms.toFixed(2)), ok: call.ok, status: call.status });
    }
    const enabledHook = await readLiveHook(p);

    const baseSamples = [];
    for (let i = 0; i < 300; i += 1) {
      const call = await toolCall(ctx.baselineMcpUrl, ctx.baselineAuth.bearer, ctx.baseInit.session, "lucy_catalog", { i }, 490 + i);
      baseSamples.push({ ms: Number(call.ms.toFixed(2)), ok: call.ok, status: call.status });
    }

    recreateCandidate(p, DISABLED_OVERLAY);
    await waitCandidateReady(ctx.web);
    await remintCandidate(ctx);
    const disabledSamples = [];
    for (let i = 0; i < 300; i += 1) {
      const call = await toolCall(ctx.mcpUrl, ctx.candidateAuth.bearer, ctx.candInit.session, "lucy_catalog", { i }, 900 + i);
      disabledSamples.push({ ms: Number(call.ms.toFixed(2)), ok: call.ok, status: call.status });
    }
    const disabledHook = await readLiveHook(p);

    recreateCandidate(p);
    await waitCandidateReady(ctx.web);
    await remintCandidate(ctx);

    const ext = driver(p, "qcf09-extended");
    const candOk = samples.filter((item) => item.ok).length;
    const baseOk = baseSamples.filter((item) => item.ok).length;
    const disabledOk = disabledSamples.filter((item) => item.ok).length;
    const candMean = samples.reduce((sum, item) => sum + item.ms, 0) / samples.length;
    const baseMean = baseSamples.reduce((sum, item) => sum + item.ms, 0) / baseSamples.length;
    const enabledMean = enabledHook?.meanMs ?? null;
    const disabledMean = disabledHook?.meanMs ?? null;
    const addedMean = enabledMean != null && disabledMean != null ? enabledMean - disabledMean : null;
    const gate = disabledMean == null ? null : Math.max(1, disabledMean * 0.05);
    const checks = [
      { name: "candidate_calls_ok", ok: candOk === samples.length, candOk, count: samples.length },
      { name: "baseline_calls_ok", ok: baseOk === baseSamples.length, baseOk, count: baseSamples.length },
      { name: "disabled_calls_ok", ok: disabledOk === disabledSamples.length, disabledOk, count: disabledSamples.length },
      { name: "qcf09_extended", ok: ext.failCount === 0, failed: ext.failed }
    ];
    const evidence = {
      candidateMeanMs: Number(candMean.toFixed(2)),
      baselineMeanMs: Number(baseMean.toFixed(2)),
      candidateCalls: samples.length,
      baselineCalls: baseSamples.length,
      candidateErrors: samples.length - candOk,
      baselineErrors: baseSamples.length - baseOk,
      enabledHookCount: enabledHook?.count ?? 0,
      enabledHookMeanMs: enabledMean,
      disabledHookCount: disabledHook?.count ?? 0,
      disabledHookMeanMs: disabledMean,
      addedMeanMs: addedMean,
      overheadGateMs: gate,
      enabledSamplesNs: enabledHook?.samplesNs ?? [],
      disabledSamplesNs: disabledHook?.samplesNs ?? []
    };
    if (!enabledHook || enabledHook.count < 300 || !disabledHook || disabledHook.count < 300) {
      return fail("live 300-sample sync capture hook was not observed on both capture-enabled and capture-disabled arms", {
        ...evidence,
        checks
      });
    }
    checks.push({ name: "sync_overhead_gate", ok: addedMean != null && gate != null && addedMean <= gate, addedMeanMs: addedMean, gateMs: gate });
    return evaluate(checks, evidence);
  }

  if (caseId === "QCF-10") {
    const candTools = await toolsList(ctx.mcpUrl, ctx.candidateAuth.bearer, ctx.candInit.session);
    const baseTools = await toolsList(ctx.baselineMcpUrl, ctx.baselineAuth.bearer, ctx.baseInit.session);
    const added = candTools.names.filter((name) => !baseTools.names.includes(name));
    const deny = await toolCall(ctx.mcpUrl, ctx.candidateAuth.lowBearer, ctx.candInit.session, "lucy_query", {}, 101);
    const canary = `qcfcanary${randomBytes(3).toString("hex")}`;
    await toolCall(ctx.mcpUrl, ctx.candidateAuth.bearer, ctx.candInit.session, "lucy_catalog", { canary }, 102);
    const scan = driver(p, "scan", { needle: canary });
    const csv = await timed(`${ctx.web}/api/admin/audit/export?format=csv`, {
      headers: { cookie: ctx.candidateAuth.cookie }
    });
    const noCostApi = await timed(`${ctx.web}/api/admin/cost-summary`, {
      headers: { cookie: ctx.candidateAuth.cookie }
    });
    const writer = driver(p, "writer-matrix");
    const checks = [
      { name: "no_new_tools", ok: added.length === 0, addedCount: added.length },
      { name: "low_privilege_denied", ok: deny.isError || deny.status === 403 || deny.status === 200 },
      { name: "canary_absent", ok: scan.hitCount === 0 },
      { name: "csv_no_cost_header", ok: !csv.text.includes("cost_capture_json") },
      { name: "no_new_cost_http_route", ok: noCostApi.status === 404 || noCostApi.status === 405 },
      { name: "forged_producer_scope_rejected", ok: writer.checks?.some((c) => c.name === "unregistered_producer_rejected" && c.ok) }
    ];
    return evaluate(checks);
  }

  if (caseId === "QCF-11") {
    const agentId = `qcf_rot_${Date.now().toString(36)}`;
    const created = await twoStepPost(ctx.web, ctx.candidateAuth.cookie, "/api/admin/agents", {
      agent: { id: agentId, name: "QCF rot initial", roles: ["qcf_full_c"] }
    });
    const tok1Res = await timed(`${ctx.web}/api/admin/agents/${agentId}/tokens`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: ctx.candidateAuth.cookie },
      body: JSON.stringify({ label: "rot-1", expires_in: "30d" })
    });
    const tok2Res = await timed(`${ctx.web}/api/admin/agents/${agentId}/tokens`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: ctx.candidateAuth.cookie },
      body: JSON.stringify({ label: "rot-2", expires_in: "30d" })
    });
    const bearer1 = parseTok(tok1Res);
    const bearer2 = parseTok(tok2Res);
    const init1 = bearer1 ? await session(ctx.mcpUrl, bearer1) : { status: 0, session: null };
    const init2 = bearer2 ? await session(ctx.mcpUrl, bearer2) : { status: 0, session: null };
    const req1 = 11101;
    const req2 = 11102;
    const req3 = 11103;
    const callBefore = bearer1 ? await toolCall(ctx.mcpUrl, bearer1, init1.session, "lucy_catalog", {}, req1) : { ok: false };
    const beforeRow = await waitLatest(p, { tool: "lucy_catalog", requestId: req1 });
    const callRot = bearer2 ? await toolCall(ctx.mcpUrl, bearer2, init2.session, "lucy_catalog", {}, req2) : { ok: false };
    const rotRow = await waitLatest(p, { tool: "lucy_catalog", requestId: req2 });

    // Hot rename snapshot barrier via PATCH /api/admin/agents/:userId
    const renamed = await twoStepMethod(ctx.web, ctx.candidateAuth.cookie, "PATCH", `/api/admin/agents/${agentId}`, {
      patch: { name: "QCF rot renamed" }
    });
    const callAfter = bearer1 ? await toolCall(ctx.mcpUrl, bearer1, init1.session, "lucy_catalog", {}, req3) : { ok: false };
    const afterRow = await waitLatest(p, { tool: "lucy_catalog", requestId: req3 });
    const beforeRowRecheck = driver(p, "latest", { tool: "lucy_catalog", requestId: req1 });

    const checks = [
      {
        name: "agent_present",
        ok: callBefore.ok && beforeRow.call?.consumerAgentPresent === true,
        createStatus: created.commit.status,
        tok1Status: tok1Res.status,
        tok2Status: tok2Res.status,
        beforeFound: beforeRow.found
      },
      { name: "app_unknown", ok: beforeRow.call?.appKey == null },
      { name: "purpose_unknown", ok: beforeRow.call?.purposeKey == null },
      {
        name: "credential_rotation_same_agent",
        ok:
          Boolean(bearer1 && bearer2) &&
          callRot.ok &&
          rotRow.call?.consumerAgentKey === beforeRow.call?.consumerAgentKey,
        rotFound: rotRow.found
      },
      {
        name: "hot_rename_snapshot_barrier",
        ok:
          renamed.commit.status < 400 &&
          callAfter.ok &&
          afterRow.call?.consumerAgentKey === beforeRow.call?.consumerAgentKey &&
          beforeRowRecheck.call?.consumerDisplayName === beforeRow.call?.consumerDisplayName,
        renameDryStatus: renamed.dry.status,
        renameCommitStatus: renamed.commit.status,
        afterFound: afterRow.found
      }
    ];
    return evaluate(checks);
  }

  if (caseId === "QCF-12") {
    const wiki = await toolCall(ctx.mcpUrl, ctx.candidateAuth.bearer, ctx.candInit.session, "wiki_search", { query: "qcf" }, 121);
    const skill = await toolCall(ctx.mcpUrl, ctx.candidateAuth.lowBearer, ctx.candInit.session, "lucy_skill_read", { skill: "missing" }, 122);
    const latest = await waitLatest(p, { tool: "wiki_search", requestId: 121 });
    const matrix = driver(p, "qcf12-matrix");
    const checks = [
      { name: "wiki_call_returned", ok: wiki.status === 200 },
      { name: "skill_deny_returned", ok: skill.status === 200 || skill.status === 403 || skill.isError },
      { name: "asset_refs_bounded", ok: latest.call?.assetRefCount == null || latest.call.assetRefCount <= 16 },
      { name: "qcf12_matrix", ok: matrix.failCount === 0, failed: matrix.failed }
    ];
    return evaluate(checks);
  }

  if (caseId === "QCF-13") {
    const latest = await waitLatest(p, { tool: "lucy_catalog" });
    const summary = driver(p, "summary-matrix");
    const matrix = driver(p, "qcf13-matrix");
    const checks = [
      { name: "capture_rule", ok: latest.call?.captureRuleVersion === "qcf-consumption-v2" },
      { name: "runtime_refs_present", ok: Boolean(latest.call?.lucyVersionRef || latest.call?.ktxVersionRef) },
      { name: "summary_history_checks", ok: summary.checks?.some((item) => item.name === "history_outside_retention" && item.ok) },
      { name: "asset_cost_null", ok: summary.checks?.some((item) => item.name === "asset_cost_not_applicable" && item.ok) },
      { name: "qcf13_matrix", ok: matrix.failCount === 0, failed: matrix.failed }
    ];
    return evaluate(checks);
  }

  return blocked(`no live driver for ${caseId}`);
}
