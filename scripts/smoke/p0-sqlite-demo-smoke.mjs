#!/usr/bin/env node
// REQ-0191 SC-10 — isolated-Docker full-loop smoke for the generic SQLite
// connection: create (sandbox + readonly) → live discovery → read structure
// (bare table names) → enable → ACL/row policy → frozen-truth MCP queries →
// overreach and write-bypass denial, all against the frozen fixture
// `data/sqlite-demo-fixture.sqlite` (never self-inserted during the run).
// Opt-in REQ-0310 uses a separate freshly generated database and project.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ensureWebuiBootstrapToken } from "./ensure-webui-bootstrap-token.mjs";

const q8Requested = process.env.LUCY_SQLITE_DEMO_Q8_ROUNDS !== undefined;
const rounds = Number(process.env.LUCY_SQLITE_DEMO_Q8_ROUNDS);
const project = q8Requested ? "lucy-rs0310-q8-" + randomUUID() : process.env.LUCY_SQLITE_DEMO_COMPOSE_PROJECT ?? "lucy-p0-sqlite-demo";
const webPort = process.env.LUCY_SQLITE_DEMO_WEBUI_HOST_PORT ?? "55181";
const proxyPort = process.env.LUCY_SQLITE_DEMO_PROXY_HOST_PORT ?? "57883";
const continuitySeconds = process.env.LUCY_SQLITE_DEMO_CONTINUITY_SECONDS;
const isolated = q8Requested || !!continuitySeconds;
const fullToken = process.env.LUCY_SQLITE_DEMO_FULL_TOKEN ?? "lucy-sqlite-demo-full-token";
const eastToken = process.env.LUCY_SQLITE_DEMO_EAST_TOKEN ?? "lucy-sqlite-demo-east-token";
const noneToken = process.env.LUCY_SQLITE_DEMO_NONE_TOKEN ?? "lucy-sqlite-demo-none-token";
const fixtureRel = q8Requested ? "data/req0310.sqlite" : "data/sqlite-demo-fixture.sqlite";
const connId = "sqlite-demo";
const composeFile = "deploy/compose/docker-compose.sqlite-demo.yml";
const targetPlatform = process.env.TARGETPLATFORM ?? "linux/arm64";
const targetArch = process.env.TARGETARCH ?? "arm64";
// `LUCY_SQLITE_DEMO_SKIP_BUILD=1` reuses the already-built SQLite demo
// image (for networks where the builder cannot reach the pinned base-image
// registry; build it first with the repository's documented buildx path).
const upArgs = process.env.LUCY_SQLITE_DEMO_SKIP_BUILD === "1" ? ["up", "-d", "--no-build"] : ["up", "-d", "--build"];
let tempDockerConfig;
let tempSecretDir;

function run(command, commandArgs, options = {}) {
  return new Promise((resolve, reject) => {
    const label = [command, ...commandArgs].join(" ");
    console.log(`\n[p0-sqlite-demo-smoke] $ ${label}`);
    const child = spawn(command, commandArgs, {
      cwd: options.cwd ?? process.cwd(),
      env: { ...process.env, ...(options.env ?? {}) },
      stdio: options.capture ? [options.input ? "pipe" : "ignore", "pipe", "pipe"] : "inherit"
    });
    if (options.input) {
      child.stdin.on("error", reject);
      child.stdin.end(options.input);
    }
    let stdout = "";
    let stderr = "";
    if (child.stdout) child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
    if (child.stderr) child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }
      const error = new Error(`${label} failed with exit code ${code}`);
      error.stdout = stdout;
      error.stderr = stderr;
      reject(error);
    });
  });
}

function composeArgs(args) {
  const limits = q8Requested ? ["-f", "deploy/compose/docker-compose.req0310-q8.yml"] : [];
  return ["compose", "-f", composeFile, ...limits, "-p", project, ...args];
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function api(pathName, init = {}, cookie) {
  const headers = { "content-type": "application/json", ...(init.headers ?? {}) };
  if (cookie) headers.cookie = cookie;
  const res = await fetch(`http://127.0.0.1:${webPort}${pathName}`, { ...init, headers });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = null; }
  return { res, body, text };
}

async function expectApiError(res, body, code, message) {
  assert(res.status === 400, `${message}: expected HTTP 400, got ${res.status}`);
  assert(body?.error?.code === code, `${message}: expected ${code}, got ${JSON.stringify(body?.error)}`);
}

async function ownerSession() {
  const bootstrapToken = (await readFile(path.join(tempSecretDir, "webui-bootstrap-token"), "utf8")).trim();
  const bootstrap = await api("/api/auth/bootstrap", {
    method: "POST",
    headers: { "x-lucy-bootstrap-token": bootstrapToken },
    body: JSON.stringify({
      adminId: "owner",
      displayName: "SQLite Demo Owner",
      password: "sqlite-demo-owner-password-1"
    })
  });
  const setCookie = bootstrap.res.headers.get("set-cookie");
  if (bootstrap.res.status === 409 || bootstrap.res.status === 403) {
    const login = await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ adminId: "owner", password: "sqlite-demo-owner-password-1" })
    });
    assert(login.res.ok, `owner login failed: HTTP ${login.res.status} ${login.text}`);
    return login.res.headers.get("set-cookie");
  }
  assert(bootstrap.res.ok, `owner bootstrap failed: HTTP ${bootstrap.res.status} ${bootstrap.text}`);
  return setCookie;
}

function parseRpcBody(text) {
  if (!text.startsWith("event:")) return JSON.parse(text);
  const data = text.split("\n").find((line) => line.startsWith("data: "))?.slice(6);
  return data ? JSON.parse(data) : null;
}

async function mcp(token, sessionId, method, params) {
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    authorization: `Bearer ${token}`
  };
  if (sessionId) headers["mcp-session-id"] = sessionId;
  const notification = method === "notifications/initialized";
  const res = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
    ...(isolated ? { signal: AbortSignal.timeout(15000) } : {}),
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", ...(notification ? {} : { id: method }), method, params })
  });
  const text = await res.text();
  // Streamable HTTP accepts a notification without a JSON-RPC result.
  if (notification && res.status === 202 && (!text.trim() || text.trim() === "Accepted")) {
    return { res, body: null, text };
  }
  return { res, body: parseRpcBody(text), text };
}

async function mcpSession(token, clientName) {
  const init = await mcp(token, "", "initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: clientName, version: "0.1.0" }
  });
  assert(init.res.ok && !init.body?.error, `initialize failed: ${init.text}`);
  const sessionId = init.res.headers.get("mcp-session-id");
  assert(sessionId, "initialize did not return mcp-session-id");
  const notice = await mcp(token, sessionId, "notifications/initialized", {});
  assert(notice.res.ok && !notice.body?.error, "MCP initialized notification failed");
  return sessionId;
}

function toolText(body) {
  return (body?.result?.content ?? []).map((item) => item?.text ?? "").join("\n");
}

async function expectDenial(token, sessionId, args, reason, message) {
  const call = await mcp(token, sessionId, "tools/call", { name: "lucy_query", arguments: args });
  const result = call.body?.result;
  assert(call.res.status === 200 && result?.isError === true, `${message}: expected a tool denial`);
  // Feedback localizes the user message. The stable code is in data.
  assert(result.data?.reason === reason, `${message}: expected ${reason}, got ${result.data?.reason}`);
  assert(result.data?.feedback?.version === 1 && toolText(call.body).length > 0, `${message}: missing feedback`);
  assert(!result.structuredContent?.rows?.length && !result.data?.rows?.length, `${message}: denial returned rows`);
}

function assertAggregateRow(rows, expectedCount, expectedAmount, label) {
  assert(Array.isArray(rows) && rows.length === 1, `${label}: expected 1 aggregate row, got ${JSON.stringify(rows)}`);
  const row = rows[0];
  const values = Array.isArray(row) ? row.map(Number) : Object.values(row ?? {}).map(Number);
  assert(
    values.includes(expectedCount) && values.includes(expectedAmount),
    `${label}: expected count=${expectedCount} and amount=${expectedAmount}, got ${JSON.stringify(row)}`
  );
}

async function queryDetail(token, sessionId, fields, label) {
  const call = await mcp(token, sessionId, "tools/call", {
    name: "lucy_query",
    arguments: { connectionId: connId, dimensions: fields.map((field) => ({ field })), limit: 100 }
  });
  const result = call.body?.result;
  assert(call.res.ok && !call.body?.error && result && result.isError !== true, `${label}: ${call.text.slice(0, 400)}`);
  assert(result._meta?.lucy?.detailMode?.mode === "grain_row_projection", `${label}: expected row-grain projection`);
  const { headers, rows } = result.structuredContent ?? {};
  assert(Array.isArray(headers) && Array.isArray(rows), `${label}: missing structured columns or rows`);
  return rows.map((row) => Object.fromEntries(headers.map((column, index) => [column, row[index]])));
}

function assertOrderDetails(rows, expectedRegions, label) {
  const regions = rows.map((row) => row.region).sort();
  assert(
    JSON.stringify(regions) === JSON.stringify(expectedRegions) && rows.every((row) => Number(row.amount) === 100),
    `${label}: unexpected rows ${JSON.stringify(rows)}`
  );
}

async function expectForbiddenWrite(eastSession, eastToken, sql, message) {
  await expectDenial(eastToken, eastSession, { connectionId: connId, sql }, "SQLITE_READONLY_VIOLATION", message);
}

async function fixtureSha256() {
  const out = await run("docker", composeArgs([
    "exec", "-T", "lucy", "sha256sum", `/data/lucy/${fixtureRel}`
  ]), { capture: true });
  return out.stdout.trim().split(/\s+/)[0];
}

async function containerCatKtxYaml() {
  const out = await run("docker", composeArgs(["exec", "-T", "lucy", "cat", "/data/lucy/ktx.yaml"]), { capture: true });
  return out.stdout;
}

async function servingGeneration() {
  const out = await run("docker", composeArgs([
    "exec", "-T", "lucy", "sh", "-c",
    'file=/data/lucy/.ktx-ui/field-exposure/serving-generation.json; if [ -f "$file" ]; then cat "$file"; fi'
  ]), { capture: true });
  return out.stdout.trim() ? JSON.parse(out.stdout) : null;
}

async function writeOverlay(fileName, yaml) {
  await run("docker", composeArgs([
    "exec", "-T", "-e", "OV_FILE", "-e", "OV_YAML", "lucy", "sh", "-c",
    `dir="$LUCY_CONTENT_ROOT/semantic-layer/${connId}"; mkdir -p "$dir" && printf '%s' "$OV_YAML" > "$dir/$OV_FILE"`
  ]), { env: { OV_FILE: fileName, OV_YAML: yaml }, capture: true });
}

const ORDERS_OVERLAY = `name: orders
grain:
  - order_id
measures:
  - name: total_amount
    expr: sum(amount)
    description: 冻结样本订单总金额。
  - name: row_count
    expr: count(distinct order_id)
    description: 冻结样本订单行数。
`;

const PEOPLE_OVERLAY = `name: people
grain:
  - region
measures:
  - name: people_count
    expr: count(distinct region)
    description: 冻结样本人员行数。
`;

async function main() {
  if (q8Requested && (!Number.isInteger(rounds) || rounds < 1 || rounds > 8 || continuitySeconds ||
      process.env.LUCY_SQLITE_DEMO_SKIP_BUILD !== "1" || !process.env.LUCY_SQLITE_DEMO_IMAGE ||
      ![webPort, proxyPort].every(p => /^\d{1,5}$/.test(p) && Number(p) > 0 && Number(p) <= 65535))) {
    throw new Error("Q8 requires 1–8 rounds, explicit image, skip build, numeric ports and no other smoke mode");
  }
  const q8 = q8Requested ? await import("../uat/req0310-q8.mjs") : null;
  tempSecretDir = await mkdtemp(path.join(tmpdir(), "lucy-sqlite-demo-secrets-"));
  await ensureWebuiBootstrapToken(tempSecretDir);
  if (!process.env.DOCKER_CONFIG) {
    tempDockerConfig = await mkdtemp(path.join(tmpdir(), "lucy-sqlite-demo-docker-config-"));
    console.log(`[p0-sqlite-demo-smoke] using temporary DOCKER_CONFIG=${tempDockerConfig}`);
  }
  const env = {
    LUCY_SQLITE_DEMO_WEBUI_HOST_PORT: isolated ? "127.0.0.1:" + webPort : webPort,
    LUCY_SQLITE_DEMO_PROXY_HOST_PORT: isolated ? "127.0.0.1:" + proxyPort : proxyPort,
    LUCY_SQLITE_DEMO_SECRET_DIR: tempSecretDir,
    TARGETPLATFORM: targetPlatform,
    TARGETARCH: targetArch
  };
  const setup = async phase => {
    const input = await readFile(new URL("../uat/req0310-q8-fixture.mjs", import.meta.url));
    await run("docker", composeArgs(["exec", "-T", "lucy", "node", "--input-type=module", "-", phase]),
      { capture: true, input, env });
  };
  if (!q8) await run("docker", composeArgs(upArgs), { env });
  try {
    if (q8) await run("docker", composeArgs(upArgs), { env });
    const health = await (async () => {
      const started = Date.now();
      for (;;) {
        try {
          const res = await fetch(`http://127.0.0.1:${webPort}/api/health`);
          if (res.ok) return await res.json();
        } catch { /* retry */ }
        if (Date.now() - started > 180_000) throw new Error("demo /api/health timeout");
        await new Promise((resolve) => setTimeout(resolve, 1_000));
      }
    })();
    assert(health?.ok === true, "demo /api/health envelope was not ok");
    assert(health?.data?.bundledKtxVersion === "0.16.0", `unexpected bundledKtxVersion ${health?.data?.bundledKtxVersion}`);

    // Q8 uses a separate database, with exclusive creation on a fresh volume.
    if (q8) {
      const limits = await run("docker", composeArgs(["exec", "-T", "lucy", "cat",
        "/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/cpu.max"]), { env, capture: true });
      const [memory, quota, period] = limits.stdout.trim().split(/\s+/).map(Number);
      assert(memory === 4 * 1024 ** 3 && quota / period === 2, "Q8 requires 2 CPUs and 4 GiB");
      console.log("[req0310] cgroup", { memory, quota, period });
      await setup("seed");
    }
    const initialSha = await fixtureSha256();
    console.log(`[p0-sqlite-demo-smoke] SQLITE-R0 fixture sha256=${initialSha}`);
    assert(initialSha.length === 64, "fixture sha256 missing");

    const cookie = await ownerSession();
    const owner = (pathName, init) => api(pathName, init, cookie);

    // SQLITE-02 — probe + readonly contract.
    const probe = await owner("/api/connections/probe", {
      method: "POST",
      body: JSON.stringify({ driver: "sqlite", database: fixtureRel, readonly: true })
    });
    assert(probe.body?.data?.status === "ok", `probe failed: ${probe.text}`);
    const probeWrite = await owner("/api/connections/probe", {
      method: "POST",
      body: JSON.stringify({ driver: "sqlite", database: fixtureRel, readonly: false })
    });
    await expectApiError(probeWrite.res, probeWrite.body, "SQLITE_READONLY_REQUIRED", "SQLITE-02 readonly=false probe");
    const createPreview = await owner("/api/connections", {
      method: "POST",
      body: JSON.stringify({
        id: connId, driver: "sqlite", database: fixtureRel, schemas: ["main"], dryRun: true
      })
    });
    assert(createPreview.res.ok, `create preview failed: ${createPreview.text}`);
    const proposed = createPreview.body?.data?.proposedYaml ?? "";
    assert(proposed.includes("path: " + fixtureRel), "preview missing relative path");
    assert(proposed.includes("readonly: true"), "preview missing readonly: true");
    assert(proposed.includes("schemas:"), "preview missing schemas");
    const created = await owner("/api/connections", {
      method: "POST",
      body: JSON.stringify({
        id: connId, driver: "sqlite", database: fixtureRel, schemas: ["main"], dryRun: false
      })
    });
    assert(created.res.ok, `create failed: ${created.text}`);

    // SQLITE-01 — path sandbox rejections.
    const rejections = [
      ["../outside.sqlite", "traversal"],
      ["data/app.yaml", "extension"],
      [".ktx-ui/audit.sqlite", "protected"],
      ["file:///etc/hosts", "uri"]
    ];
    for (const [badPath, label] of rejections) {
      const attempt = await owner("/api/connections/probe", {
        method: "POST",
        body: JSON.stringify({ driver: "sqlite", database: badPath, readonly: true })
      });
      await expectApiError(attempt.res, attempt.body, "SQLITE_PATH_FORBIDDEN", `SQLITE-01 ${label}`);
    }
    await run("docker", composeArgs([
      "exec", "-T", "lucy", "sh", "-c", "ln -sf /etc/hosts /data/lucy/data/escape.sqlite"
    ]), { capture: true });
    try {
      const symlinkAttempt = await owner("/api/connections/probe", {
        method: "POST",
        body: JSON.stringify({ driver: "sqlite", database: "data/escape.sqlite", readonly: true })
      });
      await expectApiError(symlinkAttempt.res, symlinkAttempt.body, "SQLITE_PATH_FORBIDDEN", "SQLITE-01 symlink escape");
    } finally {
      await run("docker", composeArgs(["exec", "-T", "lucy", "rm", "-f", "/data/lucy/data/escape.sqlite"]), { capture: true }).catch(() => undefined);
    }

    // SQLITE-04 — live discovery.
    const schemas = await owner(`/api/connections/${connId}/live-schemas?purpose=manual&refresh=1`);
    assert(schemas.body?.data?.status === "ok", `live-schemas failed: ${schemas.text}`);
    const mainSchema = (schemas.body?.data?.schemas ?? []).find((row) => row.schema === "main");
    assert(mainSchema?.tableCount === (q8 ? 3440 : 2), "unexpected live schema count");
    const tables = await owner(`/api/connections/${connId}/live-tables?schema=main&purpose=manual&refresh=1`);
    const tableNames = (tables.body?.data?.tables ?? []).map((row) => row.table).sort();
    assert(q8 ? tableNames.includes("orders") && tableNames.includes("people") :
      JSON.stringify(tableNames) === JSON.stringify(["orders", "people"]), "unexpected live tables");
    const badSchema = await owner(`/api/connections/${connId}/live-tables?schema=other&purpose=manual&refresh=1`);
    assert(badSchema.body?.data?.reason === "SCHEMA_NOT_FOUND", `expected SCHEMA_NOT_FOUND, got ${badSchema.text}`);

    // SQLITE-05 — read structure (bare names) and save Manifest.
    const structure = await owner(`/api/connections/${connId}/schema-structure`, {
      method: "POST",
      body: JSON.stringify({ schema: "main", tables: q8 ? ["orders", "people", q8.extraTables[0]] : ["orders", "people"] })
    });
    assert(structure.res.ok, `schema-structure failed: ${structure.text}`);
    const schemaYaml = structure.body?.data?.yaml ?? "";
    const generatedYaml = q8 ? q8.scaleManifest(schemaYaml) : schemaYaml;
    assert(generatedYaml.includes("table: orders"), `manifest missing bare orders: ${generatedYaml.slice(0, 300)}`);
    assert(generatedYaml.includes("table: people"), "manifest missing bare people");
    assert(!generatedYaml.includes("table: main."), "manifest leaked schema-qualified table name");
    const validated = await owner("/api/catalog/assets/validate", {
      method: "POST",
      body: JSON.stringify({
        connectionId: connId, schema: "main", assetKind: "schema_manifest",
        filename: "main.yaml", content: generatedYaml
      })
    });
    assert(validated.body?.data?.valid === true, `manifest validation failed: ${validated.text}`);
    const uploaded = await owner("/api/catalog/assets/upload", {
      method: "POST",
      body: JSON.stringify({
        connectionId: connId, schema: "main", assetKind: "schema_manifest",
        filename: "main.yaml", content: generatedYaml, confirmOverwrite: true
      })
    });
    assert(uploaded.res.ok, `manifest upload failed: ${uploaded.text}`);
    const enabled = await owner(`/api/connections/${connId}/enabled-tables`, {
      method: "PUT",
      body: JSON.stringify({ enabledTables: ["orders", "people", ...(q8?.extraTables ?? [])], dryRun: false })
    });
    assert(enabled.res.ok, `enabled-tables save failed: ${enabled.text}`);
    const yamlText = await containerCatKtxYaml();
    assert(/enabled_tables:\s*\n\s+- orders\s*\n\s+- people/.test(yamlText), `bare enabled_tables missing:\n${yamlText}`);

    async function readState() {
      const output = await run("docker", composeArgs(["exec", "-T", "lucy", "sh", "-ec",
        'cat /sys/fs/cgroup/memory.current 2>/dev/null || echo unknown; cat /sys/fs/cgroup/memory.peak 2>/dev/null || echo unknown; ' +
        'cd /data/lucy/.ktx-ui; awk \'$1=="oom_kill" { print $2 }\' /sys/fs/cgroup/memory.events; ' +
        'if test -f causal-diagnostics.jsonl; then grep -c unclean_exit_detected causal-diagnostics.jsonl || test "$?" = 1; else echo 0; fi; cat runtime-heartbeat.json'
      ]), { env, capture: true });
      const [current, peak, oom, unclean, ...lines] = output.stdout.split("\n");
      const { pid, batch, generation, startedAt, updatedAt, cleanExit, processRunId, rssMb, heapUsedMb } = JSON.parse(lines.join("\n"));
      if (!/^\d+$/.test(oom) || !/^\d+$/.test(unclean)) throw new Error("missing exit counters");
      return { oom: Number(oom), unclean: Number(unclean),
        heartbeat: { pid, batch, generation, startedAt, updatedAt, cleanExit, processRunId, rssMb, heapUsedMb,
          containerBytes: Number(current), containerPeakBytes: Number(peak) } };
    }

    async function publish() {
      // Publish governed overlays from the authoritative content root.
      const previousGeneration = await servingGeneration();
      await writeOverlay("orders.yaml", ORDERS_OVERLAY);
      await writeOverlay("people.yaml", PEOPLE_OVERLAY);
      if (q8) await setup("overlays");
      const reindex = await owner("/api/semantic-assets/reindex", {
        method: "POST",
        body: JSON.stringify({ force: true })
      });
      assert(reindex.res.ok && reindex.body?.data?.reindex?.ok === true, `semantic-assets reindex failed: ${reindex.text.slice(0, 300)}`);
      if (isolated) {
        const id = reindex.body.data.id;
        assert(typeof id === "string" && id, "reindex did not return a release id");
        const status = await owner("/api/semantic-assets/releases/" + encodeURIComponent(id) + "/status");
        const release = status.body?.data?.release;
        assert(status.res.ok && release?.id === id && release.semanticExecutionStatus === "confirmed"
          && !release.terminalAuditPending, "execution not confirmed for the reindexed release: " +
            (release?.semanticExecutionStatus ?? "unknown"));
        console.log("[req0310] reindex confirmed", id);
      }
      const generation = await servingGeneration();
      assert(
        generation?.generationId && generation.generationId !== previousGeneration?.generationId
          && generation.upstreamExecutionGenerationId === generation.generationId && generation.admissionMode === "OPEN",
        `SQLITE-06 expected a new OPEN serving generation, got ${JSON.stringify(generation)}`
      );
      console.log(`[p0-sqlite-demo-smoke] SQLITE-06 generation=${generation.generationId} admission=OPEN`);
    }

    if (q8) {
      const url = "http://127.0.0.1:" + proxyPort + "/mcp";
      const sessionHeaders = id => ({ authorization: "Bearer " + fullToken, "mcp-session-id": id });
      await q8.monitorQ8({ api, diagnostics: owner, readState, runId: project, rounds }, async observe => {
        await publish();
        const reader = await mcpSession(fullToken, "req0310-source");
        const list = await mcp(fullToken, reader, "tools/list", {});
        const schemas = list.body?.result?.tools?.filter(t => t.name === "data_schema_get");
        const required = schemas?.[0]?.inputSchema?.required;
        assert(list.res.ok && schemas?.length === 1 && Array.isArray(required) &&
          required.length === 2 && required.includes("connectionId") && required.includes("sourceName"),
          "single-source declaration does not match the execution handler");
        for (const name of ["data_schema_get", "lucy_read_source"]) {
          const started = performance.now();
          const read = await mcp(fullToken, reader, "tools/call", {
            name, arguments: { connectionId: connId, sourceName: "orders" }
          });
          assert(read.res.ok && read.body?.result && !read.body.error && !read.body.result.isError &&
            toolText(read.body).includes("orders"), name + " failed to return the requested source");
          console.log("[req0310] source verified", name, Math.round(performance.now() - started));
        }
        const close = await fetch(url, { method: "DELETE", headers: sessionHeaders(reader), signal: AbortSignal.timeout(3000) });
        await close.text();
        assert(close.ok, "failed to close read session");
        await q8.runQ8({
          rounds, owner, observe,
          openSession: name => mcpSession(fullToken, "req0310-" + name),
          openStream: (id, signal) => fetch(url, { signal, headers: { ...sessionHeaders(id), accept: "text/event-stream" } }),
          query: (id, args) => mcp(fullToken, id, "tools/call", { name: "lucy_query", arguments: args }),
          async closeSession(id) {
            const res = await fetch(url, { method: "DELETE", headers: sessionHeaders(id), signal: AbortSignal.timeout(3000) });
            await res.text();
            assert(res.ok, "failed to close query session");
          }
        });
        assert(await fixtureSha256() === initialSha, "SQLite input changed");
      });
      return;
    }
    await publish();

    // SQLITE-06 — full agent frozen-truth MCP loop.
    const fullSession = await mcpSession(fullToken, "p0-sqlite-demo-full");
    const catalog = await mcp(fullToken, fullSession, "tools/call", { name: "lucy_catalog", arguments: { connectionId: connId } });
    assert(catalog.res.ok && !catalog.body?.error, `lucy_catalog failed: ${catalog.text.slice(0, 300)}`);
    assert(toolText(catalog.body).includes("orders"), "lucy_catalog missing orders");
    const readSource = await mcp(fullToken, fullSession, "tools/call", {
      name: "lucy_read_source",
      arguments: { connectionId: connId, sourceName: "orders" }
    });
    assert(readSource.res.ok && !readSource.body?.error, `lucy_read_source failed: ${readSource.text.slice(0, 300)}`);
    const fullQuery = await mcp(fullToken, fullSession, "tools/call", {
      name: "lucy_query",
      arguments: { connectionId: connId, measures: ["orders.row_count", "orders.total_amount"] }
    });
    assert(fullQuery.res.ok && !fullQuery.body?.error, `lucy_query failed: ${fullQuery.text.slice(0, 400)}`);
    const fullRows = fullQuery.body?.result?.structuredContent?.rows ?? [];
    assertAggregateRow(fullRows, 6, 600, "SQLITE-06 frozen truth");

    if (continuitySeconds) {
      const { directSmoke } = await import("../uat/req0310-direct-smoke.mjs");
      // Independent 30-query jobs, fixed before the run. Never retry a
      // rejected query or share the fixture setup's question budget.
      let monitorSession;
      await directSmoke({
        seconds: Number(continuitySeconds),
        async probe(route) {
          const { res, body } = await api("/api/" + route, { signal: AbortSignal.timeout(3000) });
          return { status: res.status, ok: body?.ok === true };
        },
        async admin() {
          const { res, body } = await owner("/api/auth/me", { signal: AbortSignal.timeout(3000) });
          return { status: res.status, ok: body?.ok === true };
        },
        async mcp(tick) {
          if (tick % 30 === 0) {
            monitorSession = undefined;
            monitorSession = await mcpSession(fullToken, "req0310-monitor-" + tick);
          }
          if (!monitorSession) return { status: 0, ok: false, error: "session_missing" };
          const { res, body } = await mcp(fullToken, monitorSession, "tools/call", {
            name: "lucy_query", arguments: { connectionId: connId, measures: ["orders.row_count", "orders.total_amount"] }
          });
          const response = { status: res.status, ok: false };
          if (!res.ok || body?.error || body?.result?.isError) {
            response.error = body?.result?.data?.reason === "question_budget_exhausted"
              ? "question_budget_exhausted" : "query_failed";
          } else {
            try {
              assertAggregateRow(body?.result?.structuredContent?.rows ?? [], 6, 600, "REQ-0310");
              response.ok = true;
            } catch { response.error = "wrong_result"; }
          }
          if ((tick + 1) % 30 === 0 || tick + 1 === Number(continuitySeconds)) {
            const closed = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
              method: "DELETE", signal: AbortSignal.timeout(3000),
              headers: { authorization: `Bearer ${fullToken}`, "mcp-session-id": monitorSession }
            });
            await closed.text();
            if (!closed.ok) return { ...response, ok: false, error: response.error ?? "session_close_failed" };
          }
          return response;
        },
        readState,
        log: row => console.log("[req0310]", JSON.stringify(row))
      });
    }

    const orderFields = ["orders.region", "orders.amount"];
    const orders = await queryDetail(fullToken, fullSession, orderFields, "SQLITE-06 orders");
    assertOrderDetails(orders, ["East", "East", "East", "North", "West", "West"], "SQLITE-06 orders");
    const people = await queryDetail(fullToken, fullSession, ["people.region", "people.manager"], "SQLITE-06 people");
    assert(
      JSON.stringify(people.map((row) => row.region).sort()) === JSON.stringify(["East", "North", "West"])
        && people.every((row) => row.manager === `Manager-${row.region}`),
      `SQLITE-06 people: unexpected rows ${JSON.stringify(people)}`
    );
    console.log(`[p0-sqlite-demo-smoke] SQLITE-06 pure detail orders=${orders.length} people=${people.length}`);

    // SQLITE-07 — row policy, overreach, and write-bypass denial.
    const eastSession = await mcpSession(eastToken, "p0-sqlite-demo-east");
    const eastQuery = await mcp(eastToken, eastSession, "tools/call", {
      name: "lucy_query",
      arguments: { connectionId: connId, measures: ["orders.row_count", "orders.total_amount"] }
    });
    assert(eastQuery.res.ok && !eastQuery.body?.error, `east query failed: ${eastQuery.text.slice(0, 400)}`);
    const eastRows = eastQuery.body?.result?.structuredContent?.rows ?? [];
    assertAggregateRow(eastRows, 3, 300, "SQLITE-07 row-policy aggregate");
    const eastOrders = await queryDetail(eastToken, eastSession, orderFields, "SQLITE-07 East orders");
    assertOrderDetails(eastOrders, ["East", "East", "East"], "SQLITE-07 East orders");
    console.log(`[p0-sqlite-demo-smoke] SQLITE-07 pure detail East orders=${eastOrders.length}`);

    const noneSession = await mcpSession(noneToken, "p0-sqlite-demo-none");
    await expectDenial(
      noneToken, noneSession,
      { connectionId: connId, measures: ["orders.row_count"] },
      "tool_forbidden",
      "SQLITE-07 overreach"
    );

    await expectForbiddenWrite(eastSession, eastToken, "INSERT INTO orders VALUES (7, 999, 'East', 100, '2026-12-05')", "SQLITE-07 INSERT");
    await expectForbiddenWrite(eastSession, eastToken, "DROP TABLE orders", "SQLITE-07 DROP");
    await expectForbiddenWrite(eastSession, eastToken, "ATTACH DATABASE 'x.sqlite' AS x", "SQLITE-07 ATTACH");
    await expectForbiddenWrite(eastSession, eastToken, "PRAGMA journal_mode=WAL", "SQLITE-07 PRAGMA write");
    await expectForbiddenWrite(eastSession, eastToken, "WITH t AS (SELECT 1) INSERT INTO orders VALUES (7, 999, 'East', 100, '2026-12-05')", "SQLITE-07 CTE write");
    await expectForbiddenWrite(eastSession, eastToken, "SELECT 1; DELETE FROM orders", "SQLITE-07 multi-statement");
    await expectForbiddenWrite(eastSession, eastToken, "SELECT load_extension('evil')", "SQLITE-07 load_extension");
    await expectForbiddenWrite(eastSession, eastToken, 'SELECT "load_extension"(\'evil\')', "SQLITE-07 quoted load_extension");
    const afterSha = await fixtureSha256();
    assert(afterSha === initialSha, `fixture mutated: ${initialSha} -> ${afterSha}`);

    // Denials must be audited.
    const audit = await owner("/api/admin/audit?limit=50");
    assert(audit.res.ok, `audit read failed: ${audit.text}`);
    const deniedRows = (audit.body?.data?.entries ?? []).filter(
      (row) => row.outcome === "denied" && String(row.decisionReason ?? "").includes("SQLITE_READONLY_VIOLATION")
    );
    assert(deniedRows.length > 0, "no SQLITE_READONLY_VIOLATION denial found in access_log");

    // SQLITE-03 — path edit: dryRun preview, failed probe rollback, success, lucy-ops guard.
    const editPreview = await owner(`/api/connections/${connId}/endpoint`, {
      method: "POST",
      body: JSON.stringify({ path: "data/copy.sqlite", dryRun: true })
    });
    assert(editPreview.res.ok, `sqlite path preview failed: ${editPreview.text}`);
    assert(editPreview.body?.data?.diff?.includes("copy.sqlite"), "preview diff missing target path");
    const failedEdit = await owner(`/api/connections/${connId}/endpoint`, {
      method: "POST",
      body: JSON.stringify({ path: "data/missing-copy.sqlite", dryRun: false })
    });
    await expectApiError(failedEdit.res, failedEdit.body, "CONNECTION_TEST_FAILED", "SQLITE-03 missing-file edit");
    const beforeFailedYaml = await containerCatKtxYaml();
    await run("docker", composeArgs([
      "exec", "-T", "lucy", "cp", `/data/lucy/${fixtureRel}`, "/data/lucy/data/copy.sqlite"
    ]), { capture: true });
    const editReadonlyFalse = await owner(`/api/connections/${connId}/endpoint`, {
      method: "POST",
      body: JSON.stringify({ path: "data/copy.sqlite", readonly: false, dryRun: false })
    });
    await expectApiError(editReadonlyFalse.res, editReadonlyFalse.body, "SQLITE_READONLY_REQUIRED", "SQLITE-03 readonly=false edit");
    const successEdit = await owner(`/api/connections/${connId}/endpoint`, {
      method: "POST",
      body: JSON.stringify({ path: "data/copy.sqlite", dryRun: false })
    });
    assert(successEdit.res.ok, `sqlite path edit failed: ${successEdit.text}`);
    assert(successEdit.body?.data?.auditId !== undefined, "path edit missing auditId");
    assert(successEdit.body?.data?.test?.status === "ok", `path edit missing test.status=ok: ${successEdit.text}`);
    assert(successEdit.body?.data?.presence?.status === "ok", `path edit expected presence=ok: ${successEdit.text}`);
    assert(successEdit.body?.data?.executionRuntimePending === false, "path edit executionRuntimePending did not settle");
    const afterEditYaml = await containerCatKtxYaml();
    assert(afterEditYaml.includes("path: data/copy.sqlite"), "ktx.yaml not updated to copy path");
    assert(!afterEditYaml.includes("data/missing-copy.sqlite"), "failed edit leaked into ktx.yaml");
    void beforeFailedYaml;
    const opsEdit = await owner("/api/connections/lucy-ops/endpoint", {
      method: "POST",
      body: JSON.stringify({ path: "data/copy.sqlite", dryRun: false })
    });
    await expectApiError(opsEdit.res, opsEdit.body, "CONNECTION_ENDPOINT_FORBIDDEN", "SQLITE-03 lucy-ops edit");
    const opsDelete = await owner("/api/connections/lucy-ops/remove", {
      method: "POST",
      body: JSON.stringify({ dryRun: false })
    });
    assert(opsDelete.body?.error?.code === "OPS_EVIDENCE_CONNECTION_PROTECTED", `lucy-ops delete expected protection, got ${opsDelete.text}`);

    await run("docker", composeArgs(["ps"]));
    console.log("\n[p0-sqlite-demo-smoke] PASS");
  } finally {
    await run("docker", composeArgs(isolated ? ["down"] : ["down", "-v"]), { capture: true, env }).catch((error) => {
      if (isolated) throw error;
      console.error(error.message);
    });
  }
}

main().catch((error) => {
  console.error(`\n[p0-sqlite-demo-smoke] FAIL: ${error.message}`);
  if (!q8Requested && error.stderr) console.error(error.stderr);
  process.exit(1);
}).finally(async () => {
  if (tempDockerConfig) {
    await rm(tempDockerConfig, { recursive: true, force: true }).catch(() => undefined);
  }
  if (tempSecretDir) {
    await rm(tempSecretDir, { recursive: true, force: true }).catch(() => undefined);
  }
});
