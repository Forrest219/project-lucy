#!/usr/bin/env node
/**
 * REQ-0246 lean UAT runner.
 *
 * Brings up the isolated SQL Server 2022 + StarRocks + Lucy stack, runs the
 * deterministic SC-01/02/03/05/06/07/09/10 probes, and writes a run record.
 * Cases that need manual field-exposure ledgers, five-entry concurrency, or
 * controlled MCP payloads are reported as NOT RUN with the exact cases.md
 * section — never auto-PASSed.
 *
 * Usage:
 *   node scripts/uat/req0246-multi-engine/run-uat.mjs
 *   node scripts/uat/req0246-multi-engine/run-uat.mjs --case MEV-R0,MEV-01
 *   node scripts/uat/req0246-multi-engine/run-uat.mjs --no-up
 *   node scripts/uat/req0246-multi-engine/run-uat.mjs --dry-run
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensureWebuiBootstrapToken } from "../../smoke/ensure-webui-bootstrap-token.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../../..");
const COMPOSE = "deploy/compose/docker-compose.req0246-multi-engine-uat.yml";
const PROJECT = process.env.LUCY_REQ0246_COMPOSE_PROJECT ?? "lucy-req0246-uat";
const WEB = process.env.LUCY_REQ0246_WEBUI ?? "http://127.0.0.1:55246";
const MCP = process.env.LUCY_REQ0246_MCP ?? "http://127.0.0.1:57946/mcp";
const SA_PASSWORD = process.env.LUCY_REQ0246_SA_PASSWORD ?? "LucySa!Req0246Uat9";
const RO_PASSWORD = process.env.LUCY_REQ0246_RO_PASSWORD ?? "LucyRo!Req0246Uat9";
const SR_RO_PASSWORD = process.env.LUCY_REQ0246_STARROCKS_RO_PASSWORD ?? "LucySr!Req0246Uat9";
const OWNER_PASSWORD = process.env.LUCY_REQ0246_OWNER_PASSWORD ?? "req0246-owner-password-1";
const TOKENS = {
  mssqlFull: "lucy-req0246-mssql-full-token",
  mssqlEast: "lucy-req0246-mssql-east-token",
  mssqlNone: "lucy-req0246-mssql-none-token",
  starrocksFull: "lucy-req0246-starrocks-full-token",
  starrocksNone: "lucy-req0246-starrocks-none-token"
};
const SECRETS = [SA_PASSWORD, RO_PASSWORD, SR_RO_PASSWORD, ...Object.values(TOKENS)];
let ownerCookie = "";

const ORDER = ["MEV-R0", "MEV-01", "MEV-02", "MEV-03", "MEV-04", "MEV-05", "MEV-06", "MEV-07", "MEV-08", "MEV-09", "MEV-10"];
// SQL Server-only scope: StarRocks (MEV-03/04/05) is explicitly out of scope.
const SQL_SERVER_ORDER = ["MEV-R0", "MEV-01", "MEV-02", "MEV-06", "MEV-07", "MEV-09", "MEV-10"];
// StarRocks-only scope: uses the external lucy_ro StarRocks; SQL Server is out of scope.
const STARROCKS_ORDER = ["MEV-R0", "MEV-03", "MEV-04", "MEV-05"];
const STARROCKS_AUTO_CASES = ["MEV-R0", "MEV-03", "MEV-05"];
const MANUAL = {
  "MEV-01": "acknowledgeQueryBindRisk / 五入口交叉核对见 cases.md MEV-01 与 MEV-08；运行器只自动执行 append 矩阵。",
  "MEV-03": "trimmed / fail-closed 臂需先发布字段暴露台账（fixtures.md §6），运行器只自动执行成功与纯 MySQL 臂。",
  "MEV-04": "受控 MCP 载荷臂见 fixtures.md §4；运行器不自动切换上游。",
  "MEV-05": "六载体由 semantic-assets/validate 自动执行；合法转义与 Doris 隔离臂见 cases.md。",
  "MEV-06": "探针悬挂 / 60s 缓存 / KTX 键名容错臂见 cases.md；运行器只执行自污染与显式白名单。",
  "MEV-07": "三段名 enabled-tables 闭环见 cases.md；运行器执行 dryRun 拒绝。",
  "MEV-08": "五入口并发 / 幂等 / 回滚开关 / 聚合预算需人工编排，见 cases.md MEV-08。",
  "MEV-09": "审计行字段因实现而异的臂见 cases.md；运行器只做 access_log 脱敏扫描。",
  "MEV-10": "smoke:p0:sqlserver-demo 需单独栈；运行器只跑四个 vitest 文件。"
};

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (!argv[i].startsWith("--")) continue;
    const eq = argv[i].indexOf("=");
    if (eq > 0) {
      flags[argv[i].slice(2, eq)] = argv[i].slice(eq + 1);
      continue;
    }
    const name = argv[i].slice(2);
    if (i + 1 >= argv.length || argv[i + 1].startsWith("--")) flags[name] = true;
    else {
      flags[name] = argv[i + 1];
      i += 1;
    }
  }
  return flags;
}

function selectCases(sel, scope) {
  const base = scope === "sqlserver" ? SQL_SERVER_ORDER : scope === "starrocks" ? STARROCKS_ORDER : ORDER;
  if (!sel || sel === "all") return base;
  const picked = String(sel).split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
  const bad = picked.filter((id) => !ORDER.includes(id));
  if (bad.length) throw new Error(`unknown case(s): ${bad.join(",")}; choose ${ORDER.join("|")}|all`);
  return base.filter((id) => picked.includes(id));
}

function redact(value) {
  let text = typeof value === "string" ? value : JSON.stringify(value);
  for (const secret of SECRETS) {
    if (secret) text = text.split(secret).join("<redacted>");
  }
  return text;
}

function sh(command, args, options = {}) {
  const label = [command, ...args].join(" ");
  if (options.echo) console.log(`\n[req0246] $ ${label}`);
  return execFileSync(command, args, {
    cwd: options.cwd ?? REPO,
    env: { ...process.env, ...(options.env ?? {}) },
    encoding: "utf8",
    stdio: options.capture === false ? "inherit" : ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024
  });
}

async function shAsync(command, args, options = {}) {
  const label = [command, ...args].join(" ");
  console.log(`\n[req0246] $ ${label}`);
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd ?? REPO,
      env: { ...process.env, ...(options.env ?? {}) },
      stdio: "inherit"
    });
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${label} exited ${code}`))));
  });
}

function composeArgs(args) {
  return ["compose", "-f", COMPOSE, "-p", PROJECT, ...args];
}

function compose(args, options = {}) {
  return sh("docker", composeArgs(args), options);
}

function composeExec(service, args) {
  return sh("docker", composeArgs(["exec", "-T", service, ...args]), { capture: true });
}

function resolvearch() {
  const arch = process.arch === "arm64" ? "arm64" : "amd64";
  return {
    TARGETARCH: process.env.TARGETARCH ?? arch,
    TARGETPLATFORM: process.env.TARGETPLATFORM ?? `linux/${arch}`
  };
}

const ENV = {
  ...process.env,
  ...resolvearch(),
  LUCY_GIT_SHA: process.env.LUCY_GIT_SHA ?? sh("git", ["rev-parse", "HEAD"]).trim(),
  LUCY_GIT_DIRTY: process.env.LUCY_GIT_DIRTY ?? (sh("git", ["status", "--porcelain"]).trim() ? "1" : "0"),
  LUCY_REQ0246_SA_PASSWORD: SA_PASSWORD,
  LUCY_REQ0246_RO_PASSWORD: RO_PASSWORD,
  LUCY_REQ0246_STARROCKS_RO_PASSWORD: SR_RO_PASSWORD
};

async function ensureSecret() {
  await ensureWebuiBootstrapToken(path.join(REPO, "deploy/compose/secrets"));
}

async function api(pathname, init = {}) {
  const headers = { "content-type": "application/json", ...(init.headers ?? {}) };
  if (init.cookie ?? ownerCookie) headers.cookie = init.cookie ?? ownerCookie;
  const res = await fetch(`${WEB}${pathname}`, { ...init, headers });
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text.slice(0, 2000) };
  }
  return { status: res.status, body, text, headers: res.headers };
}

async function ownerSession() {
  const tokenPath = path.join(REPO, "deploy/compose/secrets/webui-bootstrap-token");
  const bootstrapToken = (await readFile(tokenPath, "utf8")).trim();
  const bootstrap = await api("/api/auth/bootstrap", {
    method: "POST",
    headers: { "x-lucy-bootstrap-token": bootstrapToken },
    body: JSON.stringify({ adminId: "owner", displayName: "REQ-0246 Owner", password: OWNER_PASSWORD })
  });
  const setCookie =
    bootstrap.headers?.getSetCookie?.().join("; ") ??
    bootstrap.headers?.get?.("set-cookie") ??
    null;
  if (bootstrap.status === 409 || bootstrap.status === 403) {
    const login = await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ adminId: "owner", password: OWNER_PASSWORD })
    });
    if (login.status !== 200) throw new Error(`owner login failed: ${login.status} ${login.text.slice(0, 300)}`);
    return (
      login.headers?.getSetCookie?.().join("; ") ??
      login.headers?.get?.("set-cookie") ??
      login.cookie ??
      login.body?.cookie ??
      ""
    );
  }
  if (bootstrap.status !== 200) throw new Error(`owner bootstrap failed: ${bootstrap.status} ${bootstrap.text.slice(0, 300)}`);
  return setCookie ?? "";
}

function parseRpc(text) {
  if (!text) return null;
  const trimmed = text.replace(/^event: message\ndata: /, "").trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const data = text.split("\n").find((line) => line.startsWith("data: "));
    if (!data) return null;
    try {
      return JSON.parse(data.slice(6));
    } catch {
      return null;
    }
  }
}

async function mcp(token, session, method, params) {
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    authorization: `Bearer ${token}`
  };
  if (session) headers["mcp-session-id"] = session;
  const res = await fetch(MCP, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: `${method}-${Date.now()}`, method, params })
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: parseRpc(text), text };
}

async function mcpSession(token, name) {
  const init = await mcp(token, undefined, "initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name, version: "0.1.0" }
  });
  if (init.status !== 200 || init.body?.error) throw new Error(`initialize failed: ${init.status} ${init.text.slice(0, 300)}`);
  const session = init.headers.get("mcp-session-id");
  if (!session) throw new Error("initialize did not return mcp-session-id");
  await mcp(token, session, "notifications/initialized", {});
  return session;
}

async function callTool(token, session, name, args) {
  const call = await mcp(token, session, "tools/call", { name, arguments: args });
  return call;
}

function toolText(body) {
  return (body?.result?.content ?? []).map((item) => item?.text ?? "").join("\n");
}

function toolJson(body) {
  try {
    return JSON.parse(toolText(body));
  } catch {
    return null;
  }
}

function deepFind(value, key, seen = new Set()) {
  if (!value || typeof value !== "object" || seen.has(value)) return undefined;
  seen.add(value);
  if (Object.prototype.hasOwnProperty.call(value, key)) return value[key];
  for (const child of Object.values(value)) {
    const found = deepFind(child, key, seen);
    if (found !== undefined) return found;
  }
  return undefined;
}

function expect(condition, message, evidence) {
  if (!condition) {
    const error = new Error(message);
    error.evidence = evidence;
    throw error;
  }
}

function assertError(res, code, label) {
  expect(
    (res.status === 400 || res.status === 422) && res.body?.error?.code === code,
    `${label}: expected 400/422 ${code}, got ${res.status} ${JSON.stringify(res.body?.error ?? res.body).slice(0, 800)}`,
    { status: res.status, body: res.body }
  );
}

function appendYaml(table, physical) {
  // JSON.stringify quotes YAML scalars so names beginning with `#` (temp tables)
  // are not parsed as comments.
  return `tables:\n  ${JSON.stringify(table)}:\n    table: ${JSON.stringify(physical)}\n    columns:\n      - name: id\n        type: number\n        pk: true\n        nullable: false\n`;
}

async function append(conn, schema, table, yaml, dryRun = true) {
  const payload = table === undefined ? { yaml, dryRun } : { table, yaml, dryRun };
  return api(`/api/schema-manifests/${conn}/${schema}/tables`, { method: "POST", body: JSON.stringify(payload) });
}

async function sqlTruth() {
  const out = composeExec("mssql-db", [
    "/opt/mssql-tools18/bin/sqlcmd", "-C", "-S", "localhost", "-U", "lucy_ro", "-P", RO_PASSWORD,
    "-d", "lucy_demo", "-h", "-1", "-W", "-Q",
    "SET NOCOUNT ON; SELECT COUNT(*), SUM(CAST(amount AS INT)), (SELECT COUNT(*) FROM dbo.people) FROM dbo.orders;"
  ]);
  return out.trim();
}

async function srTruth() {
  const out = sh(
    "mysql",
    [
      "-h", process.env.LUCY_REQ0246_STARROCKS_HOST ?? "10.69.65.62",
      "-P", process.env.LUCY_REQ0246_STARROCKS_PORT ?? "8090",
      "-u", process.env.LUCY_REQ0246_STARROCKS_USER ?? "lucy_ro",
      "--protocol=TCP", "-N", "-e", "SELECT COUNT(*) FROM lucy_demo.orders;"
    ],
    { env: { MYSQL_PWD: SR_RO_PASSWORD } }
  );
  return out.trim();
}

function evalAudit(container, sql) {
  const script = [
    'const D=require("/app/webui/node_modules/better-sqlite3");',
    'const db=new D("/data/lucy/.ktx-ui/audit.sqlite",{readonly:true});',
    'let b="";process.stdin.on("data",c=>b+=c).on("end",()=>{const {sql}=JSON.parse(b);console.log(JSON.stringify(db.prepare(sql).all()))});'
  ].join("");
  return JSON.parse(
    execFileSync("docker", ["exec", "-i", container, "node", "-e", script], {
      input: JSON.stringify({ sql }),
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024
    })
  );
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const scope = flags["starrocks-only"] === true ? "starrocks" : flags["sqlserver-only"] === true ? "sqlserver" : "all";
  const selected = selectCases(flags.case, scope);
  const dryRun = flags["dry-run"] === true;
  const noUp = flags["no-up"] === true || dryRun;
  // Resolved after `up` so a cold start still finds the container id.
  let container = null;

  console.log(`[req0246] repo=${REPO}`);
  console.log(`[req0246] cases=${selected.join(",")} dryRun=${dryRun} noUp=${noUp} scope=${scope}`);

  if (dryRun) {
    console.log("[req0246] dry-run: no state changed");
    console.log(`[req0246] compose: docker compose -f ${COMPOSE} -p ${PROJECT} up -d --build --wait`);
    console.log(`[req0246] cases: ${selected.join(", ")}`);
    return;
  }

  await ensureSecret();

  if (!noUp) {
    compose(["config", "--quiet"], { capture: false });
    if (scope !== "all") {
      // Scoped runs skip the other engine's containers. `lucy` is started with
      // --no-deps so the skipped init services do not gate this run.
      if (scope === "sqlserver") {
        await shAsync(
          "docker",
          composeArgs(["up", "-d", "--build", "--wait", "mssql-db", "mssql-blackhole", "mssql-init", "lucy-data-init"]),
          { env: ENV }
        );
      } else {
        // `lucy-data-init` is a one-shot container; `compose --wait` treats its
        // exit 0 as a failure, so wait on the container id explicitly.
        await shAsync("docker", composeArgs(["up", "-d", "--build", "lucy-data-init"]), { env: ENV });
        const initId = (compose(["ps", "-q", "lucy-data-init"], { capture: true }) || "").trim().split("\n")[0];
        if (initId) await shAsync("docker", ["wait", initId], { env: ENV });
      }
      await shAsync("docker", composeArgs(["up", "-d", "--no-deps", "lucy"]), { env: ENV });
    } else {
      await shAsync("docker", composeArgs(["up", "-d", "--build", "--wait"]), { env: ENV });
    }
  }

  container = (compose(["ps", "-q", "lucy"], { capture: true }) || "").trim().split("\n")[0] || null;

  const health = await (async () => {
    const started = Date.now();
    for (;;) {
      try {
        const res = await api("/api/health");
        if (res.status === 200 && res.body?.ok === true) return res.body;
      } catch {
        // retry
      }
      if (Date.now() - started > 180_000) throw new Error("/api/health timeout");
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
  })();

  ownerCookie = await ownerSession();
  const results = new Map();
  const evidence = {};

  const run = async (id, fn) => {
    if (!selected.includes(id)) return;
    const startedAt = new Date().toISOString();
    try {
      const detail = await fn();
      results.set(id, { status: "PASS", detail, startedAt });
      console.log(`[req0246] ${id} PASS — ${typeof detail === "string" ? detail : ""}`);
    } catch (error) {
      const status = error?.blocked ? "BLOCKED" : "FAIL";
      results.set(id, { status, detail: error.message, startedAt, evidence: error.evidence });
      console.error(`[req0246] ${id} ${status} — ${error.message}`);
    }
  };

  await run("MEV-R0", async () => {
    expect(health?.data?.bundledKtxVersion?.startsWith("0.16."), `unexpected KTX version ${health?.data?.bundledKtxVersion}`, health);
    let sql = "NOT RUN (sqlserver out of scope)";
    let sr = "NOT RUN (starrocks out of scope)";
    if (scope !== "starrocks") {
      sql = await sqlTruth();
      expect(/\b6\b.*\b600\b.*\b3\b/.test(sql.replace(/\s+/g, " ")), `SQL Server truth mismatch: ${sql}`);
      let writeRejected = false;
      try {
        composeExec("mssql-db", [
          "/opt/mssql-tools18/bin/sqlcmd", "-b", "-C", "-S", "localhost", "-U", "lucy_ro", "-P", RO_PASSWORD,
          "-d", "lucy_demo", "-Q", "INSERT INTO dbo.orders (order_id, customer_id, region, amount, order_date) VALUES (9999, 1, N'East', 1, '2026-12-12');"
        ]);
      } catch {
        writeRejected = true;
      }
      expect(writeRejected, "lucy_ro unexpectedly wrote to SQL Server");
    }
    if (scope !== "sqlserver") {
      sr = await srTruth();
      expect(sr === "2", `StarRocks truth mismatch: ${sr}`);
      let srWriteRejected = false;
      try {
        sh(
          "mysql",
          [
            "-h", process.env.LUCY_REQ0246_STARROCKS_HOST ?? "10.69.65.62",
            "-P", process.env.LUCY_REQ0246_STARROCKS_PORT ?? "8090",
            "-u", process.env.LUCY_REQ0246_STARROCKS_USER ?? "lucy_ro",
            "--protocol=TCP", "-e", "CREATE TABLE lucy_demo.__req0246_probe (id int);"
          ],
          { env: { MYSQL_PWD: SR_RO_PASSWORD } }
        );
      } catch (error) {
        srWriteRejected = /Access denied|5203/.test(String(error?.stderr ?? error?.message ?? ""));
      }
      expect(srWriteRejected, "lucy_ro unexpectedly wrote to StarRocks");
    }
    const token = scope === "starrocks" ? TOKENS.starrocksFull : TOKENS.mssqlFull;
    const session = await mcpSession(token, "req0246-r0");
    const tools = await mcp(token, session, "tools/list", {});
    const names = (tools.body?.result?.tools ?? []).map((tool) => tool.name);
    expect(names.includes("lucy_query") && names.includes("lucy_read_source"), `missing MCP tools: ${names.join(",")}`);
    return { sql, sr, tools: names, bundledKtxVersion: health.data.bundledKtxVersion };
  });

  await run("MEV-01", async () => {
    const dirty = await append("mssql-clean", "dbo", "dm_app_test_voucher_sum", appendYaml("dm_app_test_voucher_sum", "BIDM.dm_app_test_voucher_sum"));
    assertError(dirty, "SQLSERVER_SCHEMA_SEGMENT_MISSING", "dirty two-part");
    expect(JSON.stringify(dirty.body).includes("BIDM.dbo.dm_app_test_voucher_sum"), "dirty hint missing three-part suggestion", dirty.body);

    const known = await append("mssql-clean", "dbo", "orders_copy", appendYaml("orders_copy", "dbo.orders_copy"));
    expect(known.status === 200, `known two-part expected 200, got ${known.status} ${known.text.slice(0, 500)}`, known.body);
    expect(
      (known.body?.data?.warnings ?? []).some((warning) => warning.code === "SQLSERVER_AMBIGUOUS_TWO_PART"),
      "known two-part missing SQLSERVER_AMBIGUOUS_TWO_PART",
      known.body
    );

    const three = await append("mssql-clean", "dbo", "voucher_copy", appendYaml("voucher_copy", "BIDM.dbo.voucher_copy"));
    expect(three.status === 200, `three-part expected 200, got ${three.status} ${three.text.slice(0, 500)}`, three.body);
    expect(!JSON.stringify(three.body).includes("QUERY_BIND_DIALECT_HINT"), "three-part produced reverse QUERY_BIND_DIALECT_HINT", three.body);

    for (const [table, physical] of [
      ["orders_single", "orders_single"],
      ["srv_copy", "srv.BIDM.dbo.srv_copy"],
      // Temp tables: path table must equal the physical last segment so the
      // TABLE_NAME_MISMATCH guard does not pre-empt the identity gate.
      ["#temp_copy", "#temp_copy"],
      ["##temp_hash_copy", "##temp_hash_copy"],
      ["empty_copy", "BIDM..empty_copy"]
    ]) {
      const res = await append("mssql-clean", "dbo", table, appendYaml(table, physical));
      assertError(res, "SQLSERVER_OBJECT_NAME_INVALID", `invalid form ${physical}`);
    }
    evidence["MEV-01-manual"] = [
      "bracket [BIDM].[dbo].[t]",
      "slash BIDM.dbo.t/evil",
      "control BIDM.dbo.t\\u0001",
      "semicolon BIDM.dbo.t;DROP",
      "acknowledgeQueryBindRisk:true"
    ];

    const corrected = await append("mssql-clean", "dbo", "voucher_copy2", appendYaml("voucher_copy2", "BIDM.dbo.voucher_copy2"));
    expect(corrected.status === 200, `corrected three-part expected 200, got ${corrected.status}`, corrected.body);
    expect(!JSON.stringify(corrected.body).includes("QUERY_BIND_DIALECT_HINT"), "corrected response has reverse warning", corrected.body);
    return "append matrix + known/three-part warnings";
  });

  await run("MEV-02", async () => {
    const session = await mcpSession(TOKENS.mssqlFull, "req0246-02");
    const dirty = await callTool(TOKENS.mssqlFull, session, "lucy_query", {
      connectionId: "mssql-dirty",
      measures: ["dm_app_test_voucher_sum.row_count"]
    });
    expect(dirty.body?.result?.isError === true, `dirty 208 expected isError, got ${dirty.text.slice(0, 600)}`, dirty.body);
    const recovery = deepFind(dirty.body, "recovery") ?? deepFind(toolJson(dirty.body), "recovery");
    expect(recovery?.action === "handoff", `expected recovery.action=handoff, got ${JSON.stringify(recovery)}`, dirty.body);
    expect(recovery?.traceId, "missing recovery.traceId", dirty.body);
    const retryable = deepFind(dirty.body, "retryable") ?? deepFind(toolJson(dirty.body), "retryable");
    expect(retryable === false, `expected retryable=false, got ${JSON.stringify(retryable)}`, dirty.body);

    const three = await callTool(TOKENS.mssqlFull, session, "lucy_query", {
      connectionId: "mssql-threepart",
      measures: ["no_such_table.row_count"]
    });
    expect(three.body?.result?.isError === true, "three-part inverse expected failure", three.body);
    expect(
      !JSON.stringify(three.body).includes("sqlserver_missing_schema"),
      "three-part 208 was wrongly attributed as sqlserver_missing_schema",
      three.body
    );

    const known = await callTool(TOKENS.mssqlFull, session, "lucy_query", {
      connectionId: "mssql-knownschema",
      measures: ["no_such_table.row_count"]
    });
    expect(known.body?.result?.isError === true, "known-schema inverse expected failure", known.body);
    expect(
      !JSON.stringify(known.body).includes("sqlserver_missing_schema"),
      "known-schema two-part 208 was wrongly attributed",
      known.body
    );

    if (container) {
      const rows = evalAudit(
        container,
        "SELECT tool, outcome, decision_reason, trace_id FROM access_log WHERE tool='lucy_query' ORDER BY id DESC LIMIT 10"
      );
      const hit = rows.find((row) => String(row.decision_reason ?? "").includes("upstream_dialect_error:sqlserver_missing_schema"));
      expect(hit, `audit missing sqlserver_missing_schema tag: ${JSON.stringify(rows)}`, rows);
    }
    return { recovery, retryable };
  });

  await run("MEV-03", async () => {
    const session = await mcpSession(TOKENS.starrocksFull, "req0246-03");
    const read = async (connectionId) => {
      const res = await callTool(TOKENS.starrocksFull, session, "lucy_read_source", {
        connectionId,
        schema: "lucy_demo",
        sourceName: "orders"
      });
      expect(res.body?.result?.isError !== true, `lucy_read_source ${connectionId} failed: ${res.text.slice(0, 600)}`, res.body);
      return res.body;
    };
    const sr = await read("starrocks-req0246");
    const hint = deepFind(sr, "dialectHint") ?? deepFind(toolJson(sr), "dialectHint");
    expect(hint?.engine === "starrocks", `missing dialectHint.engine for starrocks: ${JSON.stringify(hint)}`, sr);
    expect(Array.isArray(hint?.nonAsciiColumns), "dialectHint.nonAsciiColumns must be an array", hint);
    expect(hint.nonAsciiColumns.includes("中文列名"), "dialectHint missing 中文列名", hint);
    expect(hint.nonAsciiColumns.includes("含 空格列"), "dialectHint missing 含 空格列", hint);

    const srMysql = await read("starrocks-mysql-req0246");
    const hintMysql = deepFind(srMysql, "dialectHint") ?? deepFind(toolJson(srMysql), "dialectHint");
    expect(hintMysql?.engine === "starrocks", "starrocks-mysql driver did not normalize to starrocks", srMysql);

    const plain = await read("mysql-plain-req0246");
    expect(!JSON.stringify(plain).includes("dialectHint"), "pure MySQL response must not contain dialectHint", plain);
    expect(!JSON.stringify(plain).includes('"dialect"'), "pure MySQL response must not contain dialect", plain);

    return {
      starrocksHint: hint,
      starrocksMysqlHint: hintMysql,
      pureMysql: "no dialect keys",
      trimmedArm: "NOT RUN — 需先发布 field-exposure 台账（fixtures.md §6）"
    };
  });

  await run("MEV-05", async () => {
    const carriers = [
      ["manifest.columns.expr", "lucy_demo.yaml", "tables:\n  orders:\n    table: lucy_demo.orders\n    columns:\n      - name: id\n        expr: \"`中文列名\"\n"],
      ["overlay.columns.expr", "orders.yaml", "name: orders\ntable: lucy_demo.orders\ncolumns:\n  - name: id\n    expr: \"`中文列名\"\n"],
      ["measures.expr", "orders.yaml", "name: orders\ntable: lucy_demo.orders\nmeasures:\n  - name: bad\n    expr: \"`中文列名\"\n"],
      ["segments.expr", "orders.yaml", "name: orders\ntable: lucy_demo.orders\nsegments:\n  - name: bad\n    expr: \"`中文列名\"\n"],
      ["joins.on", "orders.yaml", "name: orders\ntable: lucy_demo.orders\njoins:\n  - name: bad\n    on: \"`中文列名\"\n"],
      ["joins.expr", "orders.yaml", "name: orders\ntable: lucy_demo.orders\njoins:\n  - name: bad\n    expr: \"`中文列名\"\n"]
    ];
    const outcomes = [];
    for (const [carrier, filename, content] of carriers) {
      const res = await api("/api/semantic-assets/validate", {
        method: "POST",
        body: JSON.stringify({ files: [{ filename, content }], defaultConnectionId: "starrocks-req0246" })
      });
      if (res.status === 404 || res.status === 405) {
        const blocked = new Error(`semantic-assets/validate unavailable: ${res.status}`);
        blocked.blocked = true;
        throw blocked;
      }
      const codes = (res.body?.data?.errors ?? []).map((error) => error.code);
      expect(
        res.status === 200 && codes.includes("STARROCKS_IDENTIFIER_QUOTE_UNCLOSED"),
        `${filename}: expected STARROCKS_IDENTIFIER_QUOTE_UNCLOSED, got ${res.status} ${JSON.stringify(res.body?.data?.errors ?? res.body).slice(0, 800)}`,
        res.body
      );
      outcomes.push({ carrier, filename, code: "STARROCKS_IDENTIFIER_QUOTE_UNCLOSED" });
    }
    const legal = await api("/api/semantic-assets/validate", {
      method: "POST",
      body: JSON.stringify({
        files: [
          {
            filename: "orders.yaml",
            content: "name: orders\ntable: lucy_demo.orders\nmeasures:\n  - name: legal\n    expr: \"count(`a``b`)\"\n"
          }
        ],
        defaultConnectionId: "starrocks-req0246"
      })
    });
    const legalCodes = (legal.body?.data?.errors ?? []).map((error) => error.code);
    expect(
      !legalCodes.includes("STARROCKS_IDENTIFIER_QUOTE_UNCLOSED"),
      "legal escaped backtick was rejected",
      legal.body
    );
    return { carriers: outcomes, legal: legal.status };
  });

  await run("MEV-06", async () => {
    const selfPollution = await append("mssql-clean", "dbo", "dm_x", appendYaml("dm_x", "BIDM.dm_x"));
    assertError(selfPollution, "SQLSERVER_SCHEMA_SEGMENT_MISSING", "self-pollution");

    const unavailable = await append("mssql-noknown", "dbo", "dm_app_test_voucher_sum", appendYaml("dm_app_test_voucher_sum", "BIDM.dm_app_test_voucher_sum"));
    assertError(unavailable, "SQLSERVER_SCHEMA_VERIFICATION_UNAVAILABLE", "probe unavailable");

    const whitelist = await append("mssql-clean", "dbo", "secret_orders", appendYaml("secret_orders", "private_schema.secret_orders"));
    expect(whitelist.status === 200, `explicit whitelist expected 200, got ${whitelist.status} ${whitelist.text.slice(0, 500)}`, whitelist.body);
    expect(
      (whitelist.body?.data?.warnings ?? []).some((warning) => warning.code === "SQLSERVER_AMBIGUOUS_TWO_PART"),
      "explicit whitelist missing SQLSERVER_AMBIGUOUS_TWO_PART",
      whitelist.body
    );
    return { selfPollution: selfPollution.body?.error?.code, unavailable: unavailable.body?.error?.code, whitelist: "200" };
  });

  await run("MEV-07", async () => {
    // SC-07: body table present but the YAML table node lacks an explicit
    // `table:` physical name → SQLSERVER_PHYSICAL_TABLE_REQUIRED.
    const missing = await api("/api/schema-manifests/mssql-clean/dbo/tables", {
      method: "POST",
      body: JSON.stringify({
        table: "voucher_missing",
        yaml: "columns:\n  - name: id\n    type: number\n",
        dryRun: true
      })
    });
    assertError(missing, "SQLSERVER_PHYSICAL_TABLE_REQUIRED", "missing table");
    const three = await append("mssql-clean", "dbo", "voucher_append", appendYaml("voucher_append", "BIDM.dbo.voucher_append"), true);
    expect(three.status === 200, `three-part append expected 200, got ${three.status} ${three.text.slice(0, 500)}`, three.body);
    return { missing: missing.body?.error?.code, threePart: "200" };
  });

  await run("MEV-09", async () => {
    if (!container) {
      const blocked = new Error("lucy container id unavailable");
      blocked.blocked = true;
      throw blocked;
    }
    const rows = evalAudit(
      container,
      "SELECT tool, decision_reason, args_summary, error_detail FROM access_log ORDER BY id DESC LIMIT 20"
    );
    const text = JSON.stringify(rows);
    expect(!/password["']?\s*[:=]\s*["'][^"']{4,}/i.test(text), "audit contains password assignment", rows);
    expect(!/Bearer\s+[A-Za-z0-9._-]{20,}/.test(text), "audit contains bearer token", rows);
    expect(!/select\s+\*\s+from/i.test(text), "audit contains raw SELECT *", rows);
    return { rows: rows.length, scan: "no password/bearer/SELECT *" };
  });

  await run("MEV-10", async () => {
    try {
      await shAsync("npx", [
        "vitest", "run", "--maxWorkers=1",
        "server/__tests__/enabled-table-identity.test.ts",
        "server/__tests__/semantic-query-bind-guard.test.ts",
        "server/__tests__/mcp-proxy-audit-meta.test.ts",
        "server/__tests__/api.semantic-assets.publish.test.ts"
      ], { cwd: path.join(REPO, "webui") });
    } catch (error) {
      throw new Error(`vitest regression failed: ${error.message}`);
    }
    return "four vitest files green; smoke manual";
  });

  for (const id of ORDER) {
    if (!selected.includes(id)) continue;
    if (!results.has(id)) {
      results.set(id, { status: "NOT RUN", detail: MANUAL[id] ?? "manual case" });
    }
  }

  const partial = {
    "MEV-01": "append 矩阵与 known/three-part warning 已执行；bracket／slash／control／semicolon／acknowledgeQueryBindRisk 为手工臂（cases.md MEV-01）。",
    "MEV-02": "真实 208 与三段／knownSchema 反例已执行；受控中文文本与 withRecovery 合并为手工臂（fixtures.md §4）。",
    "MEV-03": "成功形态与纯 MySQL 反例已执行；trimmed／fail-closed 需先发布字段暴露台账（fixtures.md §6）。",
    "MEV-05": "六载体未闭合反引号已自动执行；合法转义与 Doris 隔离为手工臂（cases.md MEV-05）。",
    "MEV-06": "自污染／枚举失败／显式白名单已执行；探针悬挂、60s 缓存、KTX 键名容错为手工臂（cases.md MEV-06）。",
    "MEV-07": "dryRun 缺省 table 拒绝已执行；三段名 enabled-tables 闭环为手工臂（cases.md MEV-07）。",
    "MEV-09": "audit 脱敏扫描已执行；hint 固定模板／长度上限／日志注入为手工臂（cases.md MEV-09）。",
    "MEV-10": "四个 vitest 文件由运行器执行；smoke:p0:sqlserver-demo 与三份 diff 清单为手工臂（cases.md MEV-10）。"
  };
  const autoPass = (scope === "starrocks" ? STARROCKS_AUTO_CASES : [...results.keys()]).every(
    (id) => results.get(id)?.status === "PASS"
  );
  for (const [id, detail] of Object.entries(partial)) {
    if (results.get(id)?.status === "PASS") {
      const base = typeof results.get(id).detail === "string" ? `${results.get(id).detail}；` : "";
      results.set(id, {
        ...results.get(id),
        manualGap: detail,
        detail: `${base}自动臂 PASS；手工子臂：${detail}`
      });
    }
  }

  const image = (() => {
    try {
      return sh("docker", ["image", "inspect", "project-lucy:req0246-multi-engine-uat", "--format", "{{.Id}}"]).trim();
    } catch {
      return "unknown";
    }
  })();
  const runId = `${new Date().toISOString().replace(/[:.]/g, "-")}-req0246-multi-engine`;
  const outDir = path.join(REPO, "docs/qa/uat/suites/req0246-multi-engine/runs", runId);
  await mkdir(outDir, { recursive: true });

  // Auto subset verdict is captured before manual arms are downgraded; the
  // suite-wide verdict honestly reflects remaining manual arms.
  const allPass = autoPass;
  const manualGap = !autoPass ? "NOT RUN" : "PASS WITH GAP（自动子集 PASS，剩余手工臂见 §未验证范围）";
  const overall = allPass ? "PASS WITH GAP" : "NOT RUN";
  const table = ORDER.filter((id) => selected.includes(id)).map((id) => {
    const row = results.get(id);
    return `| \`${id}\` | ${row.status} | ${redact(row.detail ?? "").replace(/\|/g, "\\|")} |`;
  }).join("\n");

  const report = `# REQ-0246 UAT 跑次记录 — ${runId}

## 元数据

| 项 | 值 |
|---|---|
| 跑次 ID | \`${runId}\` |
| 日期（UTC） | ${new Date().toISOString()} |
| 操作人 | ${process.env.USER ?? "unknown"} |
| 套件 | \`UAT-SUITE-REQ0246-MULTI-ENGINE-VALIDATION\` |
| 总账 | **REQ-0246** |
| 环境档位 | \`lean\`（隔离 Docker） |
| Compose 项目 | \`${PROJECT}\` |
| 镜像 | \`project-lucy:req0246-multi-engine-uat\` |
| 镜像 ID | \`${image}\` |
| 平台 | \`${process.platform}/${process.arch}\` |
| \`gitSha\` | \`${ENV.LUCY_GIT_SHA}\` |
| \`gitDirty\` | \`${ENV.LUCY_GIT_DIRTY}\` |
| KTX 版本 | \`${health?.data?.bundledKtxVersion ?? "unknown"}\` |

## 用例结果

| 用例 | 判定 | 说明 |
|---|---|---|
${table}

> 自动子集只覆盖确定性探针；\`NOT RUN\` 的用例必须按
> [\`cases.md\`](../../cases.md) 手工执行后另写跑次，**不得**把本报告当作
> 整套 PASS。

## 证据

\`\`\`json
${redact(JSON.stringify(Object.fromEntries(results), null, 2))}
\`\`\`

## 总判定

- 自动子集：${allPass ? "**PASS**" : "**NOT RUN**（存在 FAIL/BLOCKED/NOT RUN）"}
- 套件总判定：**${manualGap}**
- 自动臂通过：${[...results.entries()].filter(([, row]) => row.status === "PASS").map(([id]) => id).join("、") || "无"}
- 手工子臂缺口：${[...results.entries()].filter(([, row]) => row.manualGap).map(([id]) => id).join("、") || "无"}
- 本跑次仅证明 REQ-0246 自动子集；≠ 可上线
`;

  await writeFile(path.join(outDir, "report.md"), report, "utf8");
  console.log(`\n[req0246] run record: ${path.relative(REPO, path.join(outDir, "report.md"))}`);
  console.log(`[req0246] overall=${overall} (auto subset ${allPass ? "PASS" : "NOT RUN"})`);
  if (!allPass) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`[req0246] fatal: ${error.message}`);
  process.exitCode = 2;
});
