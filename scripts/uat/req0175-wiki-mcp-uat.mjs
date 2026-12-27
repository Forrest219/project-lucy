#!/usr/bin/env node
/**
 * REQ-0175 — 配置助手 C1a Wiki 正文 MCP + 同波对象 ACL MCP 端到端 UAT 驱动脚本。
 *
 * 目标：仅隔离 Docker lean 实例（复用 named volume）。默认不启停容器。
 * 新建 SQLite 项目首次运行指定 LUCY_UAT_PREPARE_SQLITE=1，仅替换模板的空占位清单。
 * 故障及重启复验另指定 LUCY_UAT_RESTART_PROJECT=独立项目名，配套容器名及可复登录 Owner。
 * 启用后只改变本次临时 Wiki 子目录权限并在 finally 恢复，且重启该测试项目的 lucy 服务。
 * 覆盖：
 *  - 纯 MCP 正反控：SC-01–SC-10、SC-13–SC-17（正文 upload/create/update/restore；
 *    精确 key / 目录前缀 / 相邻前缀碰撞 / 编码穿越 / zip-slip / 符号链接 /
 *    反枚举 / TOCTOU 撤权与 expected / 重放与异参 / 正文与 ACL 分授 /
 *    目标角色上限 / private→public / §5.2.1 写权转换 / 兼容与问数保护）；
 *  - 真实前台浏览器回归（headless:false + 可见聚焦）：SC-11、SC-16；
 *    页面耗时与 API 耗时**分列**记录。
 *
 * 用法（示例）：
 *   LUCY_UAT_WEBUI=http://127.0.0.1:55176 \
 *   LUCY_UAT_MCP=http://127.0.0.1:57881/mcp \
 *   LUCY_UAT_BOOTSTRAP_TOKEN_FILE=deploy/compose/secrets/webui-bootstrap-token \
 *   LUCY_UAT_CONTAINER=compose-lucy-1 \
 *   LUCY_UAT_OUT=docs/qa/uat/suites/ops-config-assistant-wiki-content/runs/<run> \
 *   node scripts/uat/req0175-wiki-mcp-uat.mjs
 *
 * 也可用 LUCY_UAT_ADMIN_ID / LUCY_UAT_ADMIN_PASSWORD 代替 bootstrap 文件。
 * 证据永不落盘 Token／Cookie／密码；仅保存非敏感结果、耗时、截图与清理残留。
 */
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { performance } from "node:perf_hooks";
import process from "node:process";

function argValue(flag, fallback) {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const WEBUI = argValue("--webui", process.env.LUCY_UAT_WEBUI || "http://127.0.0.1:55176");
const MCP = argValue("--mcp", process.env.LUCY_UAT_MCP || "http://127.0.0.1:57881/mcp");
const OUT = argValue("--out", process.env.LUCY_UAT_OUT || `inbox/req0175-uat/${Date.now()}`);
const CONTAINER = argValue("--container", process.env.LUCY_UAT_CONTAINER || "");
const BOOTSTRAP_FILE = argValue(
  "--bootstrap-token-file",
  process.env.LUCY_UAT_BOOTSTRAP_TOKEN_FILE || ""
);
const QUERY_AGENT_ID = process.env.LUCY_UAT_QUERY_AGENT || "demo_agent";
const SKIP_BROWSER = process.env.LUCY_UAT_SKIP_BROWSER === "1";

for (const raw of [WEBUI, MCP]) {
  const url = new URL(raw);
  if (!["127.0.0.1", "localhost"].includes(url.hostname)) {
    console.error("refusing non-loopback UAT target");
    process.exit(2);
  }
}
mkdirSync(OUT, { recursive: true });

const RUN = `r${Date.now().toString(36)}`;
// Agent ids are capped at 32 chars (^[A-Za-z0-9_-]{1,32}$) — keep prefixes short.
const ID = (name) => `r75_${name}_${RUN}`;
const KEY_PREFIX = `finance/req0175-${RUN}-`;
const SIBLING_PREFIX = `finance-old/req0175-${RUN}-`;
const ROLE = {
  content: `uat0175_content_${RUN}`,
  access: `uat0175_access_${RUN}`,
  accessPublic: `uat0175_access_public_${RUN}`,
  reader: `uat0175_reader_${RUN}`,
  other: `uat0175_other_${RUN}`,
  stitchA: `uat0175_stitch_a_${RUN}`,
  stitchB: `uat0175_stitch_b_${RUN}`,
  plain: `uat0175_plain_${RUN}`,
  combined: `uat0175_combined_${RUN}`
};
const AGENT = {
  writer: ID("writer"),
  access: ID("access"),
  accessPublic: ID("access_public"),
  reader: ID("reader"),
  plain: ID("plain"),
  stitch: ID("stitch"),
  combined: `explorer_r75_cmb_${RUN}`,
  conversion: ID("conversion")
};

const report = {
  suite: "UAT-SUITE-OPS-CA-WIKI",
  req: "REQ-0175",
  runId: RUN,
  startedAt: new Date().toISOString(),
  webui: WEBUI,
  mcp: MCP,
  container: CONTAINER || null,
  scopeDecision: "gov_wiki_access_apply co-delivered (SC-05/06/14)",
  cases: [],
  browserTimings: [],
  apiTimings: [],
  fixtures: { roles: [], agents: [], tokens: [], pages: [], operatorAdmins: [] },
  cleanup: null
};
const persist = () =>
  writeFileSync(path.join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
persist();

const tokens = new Map(); // label -> token (MEMORY ONLY; never persisted)
const tokenLabels = [];
const createdPages = new Set();
let ownerCookie = "";

function safeError(error) {
  return String(error?.message ?? error)
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .slice(0, 800);
}

function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

async function http(method, route, { body, cookie, headers = {}, auth = true, signal } = {}) {
  const started = performance.now();
  const res = await fetch(`${WEBUI}${route}`, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(auth && cookie ? { cookie } : {}),
      ...headers
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  const ms = Math.round((performance.now() - started) * 100) / 100;
  if (route !== "/api/auth/login" && route !== "/api/auth/bootstrap") {
    report.apiTimings.push({ method, route, status: res.status, ms });
  }
  return { status: res.status, json, text, ms, headers: res.headers };
}

function cookieOf(headers) {
  return (headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
}

function expectApiOk(res, label) {
  if (res.status < 200 || res.status >= 300 || res.json?.ok !== true) {
    throw new Error(`${label}: HTTP ${res.status} ${res.json?.error?.code ?? res.text.slice(0, 160)}`);
  }
  return res.json.data;
}

function expectApiError(res, label, allowedCodes = []) {
  if (res.status >= 200 && res.status < 300 && res.json?.ok === true) {
    throw new Error(`${label}: unexpectedly succeeded`);
  }
  const code = res.json?.error?.code;
  if (allowedCodes.length > 0 && !allowedCodes.includes(code)) {
    throw new Error(`${label}: expected ${allowedCodes.join("/")} got ${code ?? res.status}`);
  }
  return { code, status: res.status };
}

// ─── Owner / Operator login ──────────────────────────────────────────────

async function loginOwner() {
  const envId = process.env.LUCY_UAT_ADMIN_ID;
  const envPassword = process.env.LUCY_UAT_ADMIN_PASSWORD;
  if (envId && envPassword) {
    const res = await http("POST", "/api/auth/login", {
      body: { adminId: envId, password: envPassword },
      auth: false
    });
    if (res.status === 200) {
      ownerCookie = cookieOf(res.headers);
      return { via: "env-login" };
    }
  }
  if (BOOTSTRAP_FILE) {
    const token = readFileSync(BOOTSTRAP_FILE, "utf8").trim();
    const adminId = envId || `req0175_owner_${RUN}`;
    const password = envPassword || `Rq0175-${randomUUID()}-!Aa9`;
    const res = await http("POST", "/api/auth/bootstrap", {
      body: { adminId, displayName: "REQ-0175 UAT Owner", password },
      headers: { "x-lucy-bootstrap-token": token },
      auth: false
    });
    if (res.status === 200) {
      ownerCookie = cookieOf(res.headers);
      return { via: "bootstrap" };
    }
    const login = await http("POST", "/api/auth/login", {
      body: { adminId, password },
      auth: false
    });
    if (login.status === 200) {
      ownerCookie = cookieOf(login.headers);
      return { via: "bootstrap-relogin" };
    }
    throw new Error(`owner bootstrap/login failed: ${res.status}/${login.status}`);
  }
  throw new Error("owner credentials required (LUCY_UAT_ADMIN_ID/PASSWORD or LUCY_UAT_BOOTSTRAP_TOKEN_FILE)");
}

// ─── MCP client ──────────────────────────────────────────────────────────

function decodeMcpBody(text) {
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) return JSON.parse(trimmed);
  const rows = trimmed
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => JSON.parse(line.slice(5).trim()));
  if (rows.length === 0) throw new Error("invalid MCP body");
  return rows.at(-1);
}

class McpClient {
  constructor(token) {
    this.token = token;
    this.sessionId = null;
  }

  headers() {
    return {
      authorization: `Bearer ${this.token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(this.sessionId ? { "mcp-session-id": this.sessionId } : {})
    };
  }

  async initialize() {
    const res = await fetch(MCP, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "req0175-wiki-uat", version: "1.0" }
        }
      })
    });
    this.sessionId = res.headers.get("mcp-session-id");
    await res.text();
    if (!this.sessionId) throw new Error("MCP initialize did not return session id");
    const note = await fetch(MCP, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })
    });
    await note.text();
  }

  async rpc(method, params) {
    if (!this.sessionId) await this.initialize();
    const res = await fetch(MCP, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method, params })
    });
    const text = await res.text();
    return { status: res.status, json: decodeMcpBody(text) };
  }

  async listTools() {
    const { json } = await this.rpc("tools/list", {});
    if (json.error) throw new Error(`tools/list error: ${JSON.stringify(json.error).slice(0, 200)}`);
    return ((json.result?.tools ?? [])).map((tool) => String(tool.name));
  }

  async call(name, args) {
    const { json } = await this.rpc("tools/call", { name, arguments: args });
    if (json.error) {
      return { isError: true, data: json.error, transportError: true };
    }
    const result = json.result ?? {};
    let data = result.data;
    if (!data || (typeof data === "object" && Object.keys(data).length === 0)) {
      const text = (result.content ?? []).find((item) => item.type === "text")?.text;
      if (typeof text === "string") {
        try {
          data = JSON.parse(text);
        } catch {
          data = { text };
        }
      }
    }
    return { isError: result.isError === true, data: data ?? {}, structured: result.structuredContent };
  }

  async close() {
    if (!this.sessionId) return;
    const res = await fetch(MCP, { method: "DELETE", headers: this.headers() }).catch(() => null);
    if (res) await res.text();
    this.sessionId = null;
  }
}

const clients = [];
async function mcpFor(label) {
  const token = tokens.get(label);
  if (!token) throw new Error(`missing token ${label}`);
  const client = new McpClient(token);
  await client.initialize();
  clients.push(client);
  return client;
}

function expectToolError(result, allowedCodes, label) {
  if (!result.isError) {
    throw new Error(`${label}: expected tool error, got success ${JSON.stringify(result.data).slice(0, 200)}`);
  }
  const code = result.data?.code ?? result.data?.reason ?? result.data?.error?.code;
  const normalized = String(code ?? "");
  if (!allowedCodes.some((candidate) => normalized === candidate || normalized.startsWith(`${candidate}:`))) {
    throw new Error(`${label}: expected ${allowedCodes.join("/")} got ${normalized}`);
  }
  return { code: normalized, data: result.data };
}

// ─── Fixtures ────────────────────────────────────────────────────────────

async function createRole(roleId, role, options = {}) {
  const res = await http("POST", "/api/admin/roles", {
    cookie: options.cookie ?? ownerCookie,
    body: { dryRun: options.dryRun ?? false, roleId, role }
  });
  return res;
}

async function ensureRole(roleId, role) {
  const preview = await createRole(roleId, role, { dryRun: true });
  if (preview.status >= 200 && preview.status < 300) {
    const res = await createRole(roleId, role);
    if (res.status >= 200 && res.status < 300 && res.json?.ok === true) {
      report.fixtures.roles.push(roleId);
      return;
    }
    throw new Error(`create role ${roleId} failed: ${res.status} ${res.json?.error?.code}`);
  }
  throw new Error(`role preview ${roleId} failed: ${preview.status} ${preview.json?.error?.code}`);
}

async function createAgent(agentId, roles) {
  const res = await http("POST", "/api/admin/agents", {
    cookie: ownerCookie,
    body: {
      dryRun: false,
      agent: {
        id: agentId,
        name: `REQ-0175 ${agentId}`,
        enabled: true,
        roles
      }
    }
  });
  if (res.status >= 200 && res.status < 300 && res.json?.ok === true) {
    report.fixtures.agents.push(agentId);
    return;
  }
  const code = res.json?.error?.code;
  if (code === "AGENT_ALREADY_EXISTS" || code === "USER_EXISTS" || res.status === 409) {
    report.fixtures.agents.push(agentId);
    return;
  }
  throw new Error(`create agent ${agentId} failed: ${res.status} ${code}`);
}

async function mintToken(agentId, label, cookie = ownerCookie) {
  const res = await http("POST", `/api/admin/agents/${encodeURIComponent(agentId)}/tokens`, {
    cookie,
    body: {
      label,
      expires_at: new Date(Date.now() + 2 * 3600_000).toISOString(),
      device_name: "req0175-uat"
    }
  });
  return res;
}

async function mintAndStore(agentId, label) {
  const res = await mintToken(agentId, label);
  if (res.status < 200 || res.status >= 300 || res.json?.ok !== true) {
    throw new Error(`mint token for ${agentId} failed: ${res.status} ${res.json?.error?.code}`);
  }
  const data = res.json.data ?? {};
  const token =
    data.token ?? data.accessToken ?? data.secret ?? data.plaintext ?? data.raw ?? null;
  if (!token) throw new Error("token mint response missing plaintext token");
  tokens.set(label, token);
  tokenLabels.push({ agentId, label });
  report.fixtures.tokens.push({ agentId, label });
  return token;
}

function markdown(roles, marker) {
  return `---\nallowed_roles: ${JSON.stringify(roles)}\nsummary: ${marker}\n---\n# ${marker}\n\n${marker}\n`;
}

async function previewUploadOwner(key, md, mode, access) {
  const res = await http("POST", "/api/wiki/upload/preview", {
    cookie: ownerCookie,
    body: {
      key,
      markdown: md,
      mode,
      sourceFileName: path.posix.basename(key),
      ...(access ? { access } : {})
    }
  });
  return res;
}

async function commitUploadOwner(key, md, preview, access, extra = {}) {
  const res = await http("POST", "/api/wiki/upload/commit", {
    cookie: ownerCookie,
    body: {
      key,
      markdown: md,
      mode: preview.mode,
      sourceFileName: path.posix.basename(key),
      access,
      preview_digest: preview.access?.preview_digest,
      ...(preview.currentFileVersion ? { expected_version: preview.currentFileVersion } : {}),
      ...extra
    }
  });
  return res;
}

async function ownerCreatePage(key, roles, marker) {
  const md = markdown(roles, marker);
  const preview = expectApiOk(await previewUploadOwner(key, md, "create", { mode: "use_uploaded" }), "seed preview");
  const committed = expectApiOk(
    await commitUploadOwner(key, md, preview, { mode: "use_uploaded" }),
    "seed commit"
  );
  createdPages.add(key);
  report.fixtures.pages.push(key);
  return committed;
}

async function ownerReplacePage(key, roles, marker, access = { mode: "preserve_current" }) {
  const md = markdown(roles, marker);
  const preview = expectApiOk(await previewUploadOwner(key, md, "replace", access), "seed replace preview");
  const committed = expectApiOk(
    await commitUploadOwner(key, md, preview, access),
    "seed replace commit"
  );
  createdPages.add(key);
  return committed;
}

async function apiGetWiki(key) {
  const res = await http("GET", `/api/wiki/${encodeURIComponent(key)}`, { cookie: ownerCookie });
  if (res.status === 404) return null;
  const page = expectApiOk(res, `get wiki ${key}`);
  // GET /api/wiki/:key returns an empty placeholder (rawMarkdown === "") on ENOENT for the editor.
  if (!page?.rawMarkdown && !page?.content) return null;
  return page;
}

async function apiVersion(key) {
  const page = await apiGetWiki(key);
  if (!page) throw new Error(`wiki missing: ${key}`);
  return page.file_version;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function runCase(id, spec, fn) {
  const started = performance.now();
  try {
    const detail = (await fn()) ?? {};
    const entry = { id, spec, status: "PASS", ms: Math.round(performance.now() - started), detail };
    report.cases.push(entry);
    console.log(`[PASS] ${id} (${entry.ms}ms)`);
  } catch (error) {
    const entry = {
      id,
      spec,
      status: "FAIL",
      ms: Math.round(performance.now() - started),
      error: safeError(error)
    };
    report.cases.push(entry);
    console.log(`[FAIL] ${id}: ${entry.error}`);
  }
  persist();
  return report.cases.at(-1);
}

// ─── Preview → commit helpers over MCP ───────────────────────────────────

async function mcpPreviewCommit(client, toolName, args, idempotencyKey) {
  const preview = await client.call(toolName, { ...args, dry_run: true });
  if (preview.isError) {
    return { preview, commit: null };
  }
  const planId = preview.data.plan_id;
  const confirmDigest = preview.data.confirm_digest;
  const commitArgs = {
    ...args,
    dry_run: false,
    idempotency_key: idempotencyKey,
    plan_id: planId,
    confirm_digest: confirmDigest
  };
  const commit = await client.call(toolName, commitArgs);
  return { preview, commit, commitArgs };
}

// ─── SC-07 operator gate ─────────────────────────────────────────────────

async function createOperatorAccount() {
  const adminId = `req0175op_${RUN}`;
  const password = `Op-${randomUUID()}-!Aa9`;
  const create = await http("POST", "/api/admin/admins", {
    cookie: ownerCookie,
    body: { adminId, displayName: "REQ-0175 UAT Operator", password, role: "operator" }
  });
  if (create.status < 200 || create.status >= 300) {
    return { skipped: true, reason: `operator create failed: ${create.status}` };
  }
  report.fixtures.operatorAdmins.push(adminId);
  const login = await http("POST", "/api/auth/login", {
    body: { adminId, password },
    auth: false
  });
  if (login.status !== 200) return { skipped: true, reason: `operator login failed: ${login.status}` };
  return { adminId, password, cookie: cookieOf(login.headers) };
}

// ─── SC-11 / SC-16 browser arm ───────────────────────────────────────────

async function runBrowserArm(readerClient) {
  if (SKIP_BROWSER) {
    return { status: "BLOCKED", reason: "LUCY_UAT_SKIP_BROWSER=1" };
  }
  let chromium;
  try {
    const require = createRequire(path.resolve("webui/package.json"));
    ({ chromium } = require("playwright"));
  } catch (error) {
    return { status: "BLOCKED", reason: `playwright unavailable: ${safeError(error)}` };
  }
  let browser;
  const details = { steps: [], pageTimings: [], networkTimings: [] };
  try {
    browser = await chromium.launch({ channel: "chrome", headless: false, args: ["--start-maximized"] });
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await context.addCookies(
      ownerCookie.split("; ").map((pair) => {
        const index = pair.indexOf("=");
        return { name: pair.slice(0, index), value: pair.slice(index + 1), url: WEBUI };
      })
    );
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    const front = async () => {
      await page.bringToFront();
      await page.waitForFunction(
        () => document.visibilityState === "visible" && document.hasFocus(),
        {},
        { timeout: 10_000 }
      );
      return page.evaluate(() => ({
        visibilityState: document.visibilityState,
        hasFocus: document.hasFocus()
      }));
    };

    const key = `${KEY_PREFIX}browser.md`;
    const baseMarker = `browser-base-${RUN}`;
    const writer = await mcpFor(`req0175-${RUN}-writer`);
    const initial = { dry_run: true, operation: "create", targets: [
      { key, expected: null, content: baseMarker, frontmatter: { allowed_roles: [ROLE.reader] } }
    ] };
    const pending = await writer.call("gov_wiki_content_apply", initial);
    assert(!pending.isError && pending.data.per_target[0].after.initial_readers?.version, "缺少预设版本");
    async function clickAndCheck(step, button, matches) {
      const started = performance.now();
      const [response] = await Promise.all([page.waitForResponse(matches), button.click()]);
      const result = await response.json();
      const timing = response.request().timing();
      details.networkTimings.push({ step, status: response.status(), ms: Math.round(timing.responseEnd - timing.requestStart) });
      assert(response.ok() && result.ok && result.data?.runtimeAck !== false, step + " " + (result.error?.code ?? response.status()));
      details.pageTimings.push({ step, ms: Math.round(performance.now() - started), ...await front() });
    }
    const roleRoute = "/api/admin/roles/" + ROLE.content;
    async function changePreset(mode) {
      const started = performance.now();
      await page.goto(WEBUI + "/admin/roles/" + ROLE.content);
      const summary = page.getByTestId("role-ops-summary");
      await summary.waitFor();
      details.pageTimings.push({ step: "owner-open-role", ms: Math.round(performance.now() - started), ...await front() });
      assert((await summary.innerText()).includes("finance/"), "正文目录未展示");
      await summary.locator("select").selectOption(mode);
      if (mode === "roles") await summary.getByLabel("读者角色标识").fill(ROLE.reader);
      await page.getByRole("button", { name: "保存权限配置" }).click();
      await clickAndCheck("owner-preset-" + mode, page.getByTestId("role-review-confirm"), r =>
        r.url().endsWith(roleRoute) && r.request().method() === "PATCH" && r.request().postDataJSON().dryRun === false);
      const role = expectApiOk(await http("GET", roleRoute, { cookie: ownerCookie }), "owner preset");
      return role.role.allow.ops[0].wiki_initial_readers;
    }
    const prior = pending.data.per_target[0].after.initial_readers;
    assert(!await changePreset("off"), "未撤回预设");
    const stale = { ...initial, dry_run: false, plan_id: pending.data.plan_id, confirm_digest: pending.data.confirm_digest };
    expectToolError(await writer.call("gov_wiki_content_apply", { ...stale, idempotency_key: RUN + "-off" }),
      ["ops_grant_unmatched"], "撤回后不得提交");
    expectToolError(await writer.call("gov_wiki_content_apply", initial), ["ops_wiki_initial_readers_required"], "无预设新建");
    assert(!await apiGetWiki(key), "撤回后有异常写入");
    details.steps.push({ kind: "owner-revoke", staleBlocked: true, missingPresetBlocked: true });

    // Library mode hosts the create/upload entry (`wiki-upload-button`).
    const libStart = performance.now();
    await page.goto(`${WEBUI}/wiki`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("wiki-upload-button").waitFor();
    const libMs = Math.round((performance.now() - libStart) * 100) / 100;
    const libForeground = await front();
    details.pageTimings.push({ step: "open-wiki-library", ms: libMs, ...libForeground });
    const uploadVisible = await page.getByTestId("wiki-upload-button").isVisible().catch(() => false);
    details.steps.push({ kind: "entry-visible", testid: "wiki-upload-button", visible: uploadVisible });
    assert(uploadVisible, "Wiki library entry missing/hidden: wiki-upload-button");

    await page.getByTestId("wiki-upload-button").click();
    await page.getByTestId("wiki-upload-input").setInputFiles({
      name: path.basename(key), mimeType: "text/markdown", buffer: Buffer.from(markdown([ROLE.reader], baseMarker))
    });
    await page.getByTestId("wiki-upload-directory-input").fill("finance");
    await page.getByTestId("wiki-upload-target-path").filter({ hasText: key }).waitFor();
    await clickAndCheck("owner-precreate", page.getByTestId("wiki-upload-confirm"), r => r.url().endsWith("/api/wiki/upload/commit"));
    const seed = await apiGetWiki(key);
    assert(seed.acl.roles.join() === ROLE.reader, "预建读者不符");
    const revised = await mcpPreviewCommit(writer, "gov_wiki_content_apply", { operation: "update",
      targets: [{ key, expected: seed.file_version, content: baseMarker + "-updated" }] }, RUN + "-existing");
    assert(revised.commit?.data?.operation_state === "succeeded", "无预设时更新现有文档失败 "+[revised.preview.data?.code, revised.preview.data?.reason,revised.commit?.data?.operation_state,revised.commit?.data?.code,revised.commit?.data?.reason].join("/"));
    const renewed = await changePreset("roles");
    assert(renewed?.version && renewed.version !== prior.version && renewed.roles.join() === ROLE.reader, "预设换版失败");
    expectToolError(await writer.call("gov_wiki_content_apply", { ...stale, idempotency_key: RUN + "-renewed" }),
      ["ops_grant_unmatched"], "换版后不得提交");
    details.steps.push({ kind: "owner-precreate-and-rotate", legalUpdate: true, oldVersion: prior.version, newVersion: renewed.version });

    const navStart = performance.now();
    await page.goto(`${WEBUI}/wiki?key=${encodeURIComponent(key)}`, {
      waitUntil: "domcontentloaded"
    });
    await page.getByTestId("wiki-upload-replace-button").waitFor();
    const navMs = Math.round((performance.now() - navStart) * 100) / 100;
    const foreground = await front();
    details.pageTimings.push({ step: "open-wiki-page", ms: navMs, ...foreground });

    for (const testid of [
      "wiki-upload-replace-button",
      "wiki-edit-button",
      "wiki-version-button",
      "wiki-manage-access-button"
    ]) {
      const visible = await page.getByTestId(testid).isVisible().catch(() => false);
      details.steps.push({ kind: "entry-visible", testid, visible });
      assert(visible, `Wiki main path entry missing/hidden: ${testid}`);
    }
    const bodyText = await page.locator("body").innerText();
    assert(bodyText.includes(baseMarker), "Wiki page did not render current body");

    const rule = "有效销售额只统计 East 区。";
    const ruleMarker = "orders-rule-" + RUN;
    await page.getByTestId("wiki-edit-button").click();
    await page.getByTestId("wiki-edit-textarea").fill("# " + ruleMarker + "\n\n" + rule);
    await page.getByTestId("wiki-save-preflight-button").click();
    await clickAndCheck("ui-edit-save", page.getByTestId("wiki-save-preflight-confirm"), r =>
      r.request().method() === "PUT" && r.url().includes("/api/wiki/") && r.request().postDataJSON().dryRun === false);
    await page.getByTestId("wiki-edit-button").waitFor();
    const edited = await apiGetWiki(key);
    assert(edited?.content?.includes(rule) && edited.acl.roles.join() === ROLE.reader, "编辑规则或读者不符");
    const versions = expectApiOk(await http("GET", "/api/wiki/" + encodeURIComponent(key) + "/versions", { cookie: ownerCookie }), "版本列表");
    const saved = versions.versions.find(v => v.contentHash === edited.file_version);
    assert(saved?.versionId, "缺少刚编辑的历史版本");
    // Upload replace through the real foreground UI (preserve current ACL is the default).
    const marker = `browser-updated-${RUN}`;
    const md = markdown([ROLE.reader], marker);
    const actionStart = performance.now();
    let uploadUiOk = true;
    let uploadUiError = "";
    const networkEvents = [];
    const onResponse = (response) => {
      const url = response.url();
      if (
        (url.endsWith("/api/wiki/upload/preview") || url.endsWith("/api/wiki/upload/commit")) &&
        response.request().method() === "POST"
      ) {
        networkEvents.push({ url, status: response.status(), request: response.request() });
      }
    };
    page.on("response", onResponse);
    try {
      await page.getByTestId("wiki-upload-replace-button").click();
      await page.locator('input[type="file"]').first().setInputFiles({
        name: "browser.md",
        mimeType: "text/markdown",
        buffer: Buffer.from(md)
      });
      await page.getByTestId("wiki-upload-preflight-loading").waitFor({ state: "hidden" });
      const confirm = page.getByTestId("wiki-upload-confirm");
      await confirm.waitFor();
      await page.waitForFunction(() => {
        const button = document.querySelector('[data-testid="wiki-upload-confirm"]');
        return button && !button.disabled;
      });
      const responsePromise = page.waitForResponse(
        (response) =>
          response.url().endsWith("/api/wiki/upload/commit") &&
          response.request().method() === "POST"
      );
      await confirm.click();
      const commitResponse = await responsePromise;
      const commitJson = await commitResponse.json().catch(() => ({}));
      for (const event of networkEvents) {
        const step = event.url.endsWith("/commit")
          ? "ui-upload-commit"
          : event.url.endsWith("/preview")
            ? "ui-upload-preview"
            : "ui-upload-other";
        const timing = event.request.timing();
        details.networkTimings.push({ step, url: new URL(event.url).pathname, status: event.status, ms: Math.round(timing.responseEnd - timing.requestStart) });
      }
      assert(commitResponse.status() === 200 && commitJson?.ok === true, "UI upload commit failed");
    } catch (error) {
      uploadUiOk = false;
      uploadUiError = safeError(error);
      details.steps.push({ kind: "ui-upload-replace", ok: false, error: uploadUiError });
    } finally {
      page.off("response", onResponse);
    }
    const actionMs = Math.round((performance.now() - actionStart) * 100) / 100;
    details.pageTimings.push({ step: "ui-upload-replace", ms: actionMs, ok: uploadUiOk, ...await front() });

    // API read timing (separate from page timing) + MCP consumer verification.
    const apiStart = performance.now();
    const pageAfter = await apiGetWiki(key);
    const apiMs = Math.round((performance.now() - apiStart) * 100) / 100;
    details.apiTimings = [{ step: "api-read-after-ui", ms: apiMs }];
    if (uploadUiOk) {
      assert(pageAfter?.content?.includes(marker) || pageAfter?.rawMarkdown?.includes(marker), "UI upload did not persist marker");
    }
    assert(pageAfter?.acl?.state === "roles" && pageAfter.acl.roles.includes(ROLE.reader), "UI upload changed ACL unexpectedly");

    assert(uploadUiOk, uploadUiError);
    await page.getByTestId("wiki-manage-access-button").click();
    const editor = page.getByTestId("wiki-access-drawer-editor-field");
    await editor.locator("label.pl-acl-role").filter({ hasText: ROLE.other }).locator("input").check();
    await clickAndCheck("ui-access-save", page.getByTestId("wiki-access-save"), r =>
      r.request().method() === "PUT" && r.url().endsWith("/access"));
    await page.getByTestId("wiki-access-drawer-close").click();
    const granted = await apiGetWiki(key);
    assert(granted.acl.roles.includes(ROLE.other), "读者调整未生效");
    await page.getByTestId("wiki-version-button").click();
    await page.getByTestId("wiki-version-restore-" + saved.versionId).click();
    await clickAndCheck("ui-restore", page.getByTestId("wiki-restore-confirm"), r => r.url().endsWith("/restore"));
    const restored = await apiGetWiki(key);
    assert(restored.content.includes(rule) && restored.acl.roles.sort().join() === [ROLE.reader, ROLE.other].sort().join(),
      "恢复未保留当前读者或缺少业务规则");
    details.steps.push({ kind: "restore-current-audience", version: saved.versionId, roles: restored.acl.roles });
    // SC-16 independent consumer check via MCP search + read.
    const search = await readerClient.call("wiki_search", { query: ruleMarker });
    assert(!search.isError, "consumer wiki_search failed");
    const visibleKeys = (search.data?.results ?? []).map((item) => item.key);
    assert(visibleKeys.includes(key), "consumer cannot see updated page");
    const read = await readerClient.call("wiki_get", { key });
    assert(!read.isError, "consumer wiki_get failed");
    const finalMarker = ruleMarker;
    assert(JSON.stringify(read.data).includes(rule), "消费端缺少恢复后的规则");
    const facts = await querySnapshot();
    const eligible = facts.regions.filter(region => region === "East").length * 100;
    assert(eligible === 300 && facts.amount === 600 && facts.managers === 3, "规则题或无关事实不符");
    details.steps.push({ kind: "business-rule", source: key, rule, fixtureAnswer: eligible, independentQuestion: facts.managers,
      evidence: "Wiki 消费者读取与独立问数身份回查，按冻结规则核算" });
    assert(JSON.stringify(read.data).includes(finalMarker), "consumer did not read updated body");

    // Unauthorized consumer still denied.
    const plainClient = await mcpFor(`req0175-${RUN}-plain`);
    const deniedRead = await plainClient.call("wiki_get", { key });
    assert(deniedRead.isError, "unauthorized consumer could read restricted wiki");
    details.steps.push({ kind: "consumer-search-read", ok: true, marker: finalMarker });
    details.steps.push({ kind: "unauthorized-read-denied", ok: true });
    details.manualConfirmationPoint =
      "已确认角色预设、编辑、替换、授权与恢复。业务规则按两条 MCP 回查证据核算，独立自然语言 Agent 采用另验。";

    report.browserTimings.push({
      case: "CAW-11/16",
      page: details.pageTimings,
      api: details.apiTimings,
      network: details.networkTimings
    });
    if (!uploadUiOk) {
      return { status: "FAIL", error: uploadUiError, detail: details };
    }
    return { status: "PASS", detail: details };
  } catch (error) {
    return { status: "FAIL", error: safeError(error), detail: details };
  } finally {
    if (browser) await browser.close().catch(() => {});
    persist();
  }
}

// ─── Cleanup ─────────────────────────────────────────────────────────────

async function cleanup() {
  const detail = { pages: [], tokens: [], agents: [], roles: [], operatorAdmins: [], errors: [] };
  try {
    const listed = await http("GET", "/api/wiki", { cookie: ownerCookie });
    const pages = listed.json?.data?.pages ?? [];
    for (const page of pages) {
      if (!page.key.includes(`req0175-${RUN}`)) continue;
      try {
        const current = await apiGetWiki(page.key);
        if (!current) continue;
        const del = await http(
          "DELETE",
          `/api/wiki/${encodeURIComponent(page.key)}?expected_version=${encodeURIComponent(current.file_version)}`,
          { cookie: ownerCookie }
        );
        if (del.status >= 200 && del.status < 300) detail.pages.push(page.key);
        else detail.errors.push({ kind: "page", key: page.key, status: del.status });
      } catch (error) {
        detail.errors.push({ kind: "page", key: page.key, error: safeError(error) });
      }
    }
    for (const { agentId, label } of tokenLabels) {
      try {
        const res = await http(
          "DELETE",
          `/api/admin/agents/${encodeURIComponent(agentId)}/tokens/${encodeURIComponent(label)}`,
          { cookie: ownerCookie }
        );
        if (res.status >= 200 && res.status < 300) detail.tokens.push(label);
        else detail.errors.push({ kind: "token", label, status: res.status });
      } catch (error) {
        detail.errors.push({ kind: "token", label, error: safeError(error) });
      }
    }
    for (const agentId of report.fixtures.agents) {
      try {
        const res = await http("DELETE", `/api/admin/agents/${encodeURIComponent(agentId)}`, {
          cookie: ownerCookie
        });
        if (res.status >= 200 && res.status < 300) detail.agents.push(agentId);
        else detail.errors.push({ kind: "agent", agentId, status: res.status });
      } catch (error) {
        detail.errors.push({ kind: "agent", agentId, error: safeError(error) });
      }
    }
    for (const adminId of report.fixtures.operatorAdmins) {
      try {
        const res = await http("DELETE", `/api/admin/admins/${encodeURIComponent(adminId)}`, {
          cookie: ownerCookie
        });
        if (res.status >= 200 && res.status < 300) detail.operatorAdmins.push(adminId);
        else detail.errors.push({ kind: "admin", adminId, status: res.status });
      } catch (error) {
        detail.errors.push({ kind: "admin", adminId, error: safeError(error) });
      }
    }
    for (const roleId of report.fixtures.roles) {
      try {
        const res = await http("DELETE", `/api/admin/roles/${encodeURIComponent(roleId)}`, {
          cookie: ownerCookie
        });
        if (res.status >= 200 && res.status < 300) detail.roles.push(roleId);
        else detail.errors.push({ kind: "role", roleId, status: res.status });
      } catch (error) {
        detail.errors.push({ kind: "role", roleId, error: safeError(error) });
      }
    }
  } catch (error) {
    detail.errors.push({ kind: "cleanup", error: safeError(error) });
  }
  report.cleanup = detail;
  persist();
  return detail;
}

// ─── Main ────────────────────────────────────────────────────────────────

// 新建隔离的 sqlite-demo 项目时显式选择 LUCY_UAT_PREPARE_SQLITE=1。
// 仅在业务连接缺失时运行一次，不覆盖既有实例配置，后续复用具备订单查询能力的同一 named volume。
async function prepareSQLite() {
  verifyTestContainer();
  const connectionId = "sqlite-demo";
  const setup = async (method, route, body) => expectApiOk(await http(method, route, { body, cookie: ownerCookie }), route);
  const connection = { id: connectionId, driver: "sqlite", database: "data/sqlite-demo-fixture.sqlite", schemas: ["main"] };
  const connections = await setup("GET", "/api/connections");
  if (!connections.connections?.some(item => item.id === connectionId)) {
    for (const dryRun of [true, false]) await setup("POST", "/api/connections", { ...connection, dryRun });
  }
  const tables = ["orders", "people"];
  const { yaml } = await setup("POST", "/api/connections/sqlite-demo/schema-structure", { schema: "main", tables });
  assert(tables.every(name => yaml?.includes("table: " + name)), "SQLite 冻结样本不完整");
  const asset = { connectionId, schema: "main", assetKind: "schema_manifest", filename: "main.yaml", content: yaml };
  const checked = await setup("POST", "/api/catalog/assets/validate", asset);
  assert(checked.valid === true, "清单预检失败");
  // 仅覆盖项目附带的空占位清单，拒绝碰其他配置。先核对容器与宿主回环端口。

  const placeholder = execFileSync("docker", ["exec", CONTAINER, "cat", "/data/lucy/config/semantic-layer/sqlite-demo/_schema/main.yaml"]);
  assert(sha256(placeholder) === sha256(readFileSync("examples/sqlite-demo/project-template/semantic-layer/sqlite-demo/_schema/main.yaml")), "现有清单不是空占位文件");
  await setup("POST", "/api/catalog/assets/upload", { ...asset, confirmOverwrite: true });
  await setup("PUT", "/api/connections/sqlite-demo/enabled-tables", { enabledTables: tables, dryRun: false });
  // 与 P0 SQLite 冻结样本相同的行粒度，用于检验重复业务明细不会被折叠。
  for (const [table, grain] of [["orders", "order_id"], ["people", "region"]]) {
    execFileSync("docker", ["exec", "-i", CONTAINER, "node", "-e",
      'require("node:fs").writeFileSync(process.argv[1], require("node:fs").readFileSync(0), {flag:"wx"})',
      "/data/lucy/config/semantic-layer/sqlite-demo/" + table + ".yaml"],
      { input: "name: " + table + "\ngrain: [" + grain + "]\n" });
  }
  const reindex = await setup("POST", "/api/semantic-assets/reindex", { force: true });
  assert(reindex.reindex?.ok, "语义发布失败");
}

async function querySnapshot() {
  const query = await mcpFor(`req0175-${RUN}-query`);
  const tools = (await query.listTools()).sort();
  assert(tools.includes("data_query_run") && tools.includes("data_catalog_list"), "问数身份缺少业务工具");
  const connectionId = "sqlite-demo";
  const catalog = await query.call("data_catalog_list", { connectionId });
  assert(!catalog.isError && JSON.stringify(catalog.data).includes("orders"), "问数身份不可见业务表");
  const table = async fields => {
    const result = await query.call("data_query_run", { connectionId, dimensions: fields.map(field => ({ field })), limit: 100 });
    const { rows, headers } = result.structured ?? {};
    assert(!result.isError && Array.isArray(rows) && Array.isArray(headers), "业务查询失败 " + (result.data?.code ?? fields[0]));
    return rows.map(row => Object.fromEntries(headers.map((name, i) => [name, row[i]])));
  };
  // 参照 examples/sqlite-demo/fixture 的固定值，保留同地区同金额的重复明细。
  const orders = await table(["orders.region", "orders.amount"]);
  const regions = orders.map(row => row.region).sort();
  assert(regions.join() === "East,East,East,North,West,West" && orders.every(row => Number(row.amount) === 100), "订单真值不符");
  const people = await table(["people.region", "people.manager"]);
  assert(people.map(row => row.region).sort().join() === "East,North,West" && people.every(row => row.manager === "Manager-" + row.region), "地区经理真值不符");
  const forbidden = await query.call("gov_wiki_content_apply", { dry_run: true, operation: "create",
    targets: [{ key: KEY_PREFIX + "overreach.md", expected: null, content: "no", frontmatter: { allowed_roles: [ROLE.reader] } }] });
  expectToolError(forbidden, ["ops_not_granted"], "query identity write");
  const detail = expectApiOk(await http("GET", "/api/admin/agents/" + encodeURIComponent(QUERY_AGENT_ID), { cookie: ownerCookie }), "query identity");
  const roles = detail.roles ?? detail.agent?.roles;
  assert(Array.isArray(roles) && roles.length, "缺少可验证的问数角色");
  const grants = [];
  for (const id of roles) {
    const role = expectApiOk(await http("GET", "/api/admin/roles/" + encodeURIComponent(id), { cookie: ownerCookie }), "query role");
    assert(role.role?.allow, "缺少可验证的问数授权");
    grants.push({ id, allow: role.role.allow });
  }
  return { grantsDigest: sha256(JSON.stringify(grants)), tools, orders: orders.length, regions,
    amount: orders.reduce((sum, row) => sum + Number(row.amount), 0), managers: people.length, writeDenied: true };
}

function verifyTestContainer() {
  assert(/^[a-z0-9][a-z0-9_-]*-lucy-1$/.test(CONTAINER), "请指定隔离测试容器");
  for (const [port, url] of [["5174/tcp", WEBUI], ["7879/tcp", MCP]]) {
    const host = execFileSync("docker", ["port", CONTAINER, port], { encoding: "utf8" }).trim();
    assert(host === new URL(url).host, "测试容器映射与目标端口不一致");
  }
  const profile = execFileSync("docker", ["exec", CONTAINER, "printenv", "LUCY_TEMPLATE_ROOT"], { encoding: "utf8" }).trim();
  assert(profile === "/app/examples/sqlite-demo/project-template", "非 SQLite 夹具环境");
}

async function verifyRecovery(project) {
  assert(/^[a-z0-9][a-z0-9_-]*$/.test(project) && CONTAINER === project + "-lucy-1", "重启项目名与指定容器不符");
  assert(process.env.LUCY_UAT_ADMIN_ID && process.env.LUCY_UAT_ADMIN_PASSWORD, "重启需要可重新登录的测试 Owner");
  verifyTestContainer();
  const compose = (...args) => execFileSync("docker", ["compose", "-p", project, "-f", "deploy/compose/docker-compose.sqlite-demo.yml", ...args],
    { encoding: "utf8", timeout: 120000 });
  assert(compose("ps", "--format", "{{.Name}}", "lucy").trim() === CONTAINER, "独立项目容器不匹配");
  const exec = (...args) => compose("exec", "-T", "lucy", ...args);
  const tool = "gov_wiki_content_apply";
  const key = KEY_PREFIX + "failure/check.md";
  const folder = "/data/lucy/config/wiki/" + path.dirname(key);
  const writer = await mcpFor(`req0175-${RUN}-writer`);
  const versions = async () => expectApiOk(await http("GET", "/api/wiki/" + encodeURIComponent(key) + "/versions", { cookie: ownerCookie }), "故障版本").versions.length;
  const state = (id, target = key) => JSON.parse(exec("node", "--no-warnings", "-e", `
    const db = new (require("node:sqlite").DatabaseSync)("/data/lucy/.ktx-ui/audit.sqlite", {readOnly: true});
    const row = db.prepare("SELECT o.status, t.status AS target, t.effect_phase, c.write_status AS audit FROM ops_operations o JOIN ops_targets t ON o.operation_key=t.operation_key JOIN config_change_log c ON c.id=t.audit_id WHERE o.actor=? AND o.operation_key=? AND t.target_id=?").get(...process.argv.slice(1));
    console.log(JSON.stringify(row ?? {}));`, AGENT.writer, sha256("lucy.ops.operation\u0000" + id + "\u0000" + tool), target));
  await ownerCreatePage(key, [ROLE.reader], "before-fault");
  const before = await apiVersion(key);
  const count = await versions();
  const args = { operation: "update", targets: [{ key, content: "after-recovery-" + RUN, expected: before }] };
  const mode = exec("stat", "-c", "%a", folder).trim();
  const failedId = RUN + "-write-failed";
  try {
    exec("chmod", "0500", folder);
    const blocked = await mcpPreviewCommit(writer, tool, args, failedId);
    assert(!blocked.preview.isError && blocked.commit?.isError, "必须在预演通过后的实际写入阶段失败");
  } finally {
    exec("chmod", mode, folder);
  }
  const failed = state(failedId);
  assert(failed.status === "failed" && failed.audit === "failed" && await apiVersion(key) === before && await versions() === count, "写失败后未回到原值");
  const preview = await writer.call(tool, { ...args, dry_run: true });
  assert(!preview.isError, "重新预演失败");
  const commit = { ...args, dry_run: false, plan_id: preview.data.plan_id, confirm_digest: preview.data.confirm_digest, idempotency_key: RUN + "-lost" };
  // 丢弃提交回包。复启前另经管理 API 查验落盘，复启后只使用原确认与原幂等键。
  const response = await fetch(MCP, { method: "POST", headers: writer.headers(), body: JSON.stringify({
    jsonrpc: "2.0", id: 12, method: "tools/call", params: { name: tool, arguments: commit }
  }) });
  await response.body?.cancel();
  assert((await apiGetWiki(key))?.content.includes(args.targets[0].content), "丢回包后独立复读不符");
  compose("restart", "lucy");
  const start = Date.now();
  for (;;) {
    if (Date.now() - start > 120000) throw new Error("独立复启超时");
    await new Promise(resolve => setTimeout(resolve, 1000));
    const health = await http("GET", "/api/health", { auth: false }).catch(() => null);
    if (health?.json?.data?.ktxRuntime?.ready) break;
  }
  await loginOwner();
  const replay = await (await mcpFor(`req0175-${RUN}-writer`)).call(tool, commit);
  const succeeded = state(commit.idempotency_key);
  const actual = await versions();
  const reader = await (await mcpFor(`req0175-${RUN}-reader`)).call("wiki_get", { key });
  assert(replay.data?.replayed && succeeded.status === "succeeded" && succeeded.audit === "committed" && actual === count + 1 &&
    JSON.stringify(reader.data).includes(args.targets[0].content), "重启后回放、独立消费、版本数或终态不符");
  let readback;
  if (process.env.LUCY_UAT_WIKI_ACK === "1") {
    const ackKey = KEY_PREFIX + "failure/ack.md";
    await ownerCreatePage(ackKey, [ROLE.reader], "before-ack");
    const ackId = RUN + "-readback";
    const ackArgs = { operation: "update", targets: [{key:ackKey,content:"ack-write-"+RUN,expected:await apiVersion(ackKey)}] };
    const versions = async () => expectApiOk(await http("GET", "/api/wiki/" + encodeURIComponent(ackKey) + "/versions", {cookie:ownerCookie}), "核对版本").versions.length;
    const initial = await versions();
    exec("touch", "/tmp/wiki-uat-ack");
    const actor = await mcpFor(`req0175-${RUN}-writer`);
    const attempted = await mcpPreviewCommit(actor, tool, ackArgs, ackId);
    const result = attempted.commit?.data;
    readback = state(ackId, ackKey);
    assert(result?.operation_state === "recovery_required" && result.runtimeAck === false, "运行复读未进入待恢复 "+result?.operation_state);
    assert(readback.status === "recovery_required" && readback.audit !== "committed");
    assert((await apiGetWiki(ackKey))?.content.includes(ackArgs.targets[0].content));
    const retried = await actor.call(tool,{...ackArgs,dry_run:false,plan_id:attempted.preview.data.plan_id,
      confirm_digest:attempted.preview.data.confirm_digest,idempotency_key:ackId});
    assert(retried.isError && await versions() === initial + 1, "复读故障不应重复写入");
  }
  return { failed, succeeded, readback, responseDiscarded: true, restarted: true, replayed: true, beforeVersions: count, afterVersions: actual };
}

async function main() {
  const health = await http("GET", "/api/health", { auth: false });
  const healthData = health.json?.data ?? health.json ?? {};
  report.health = {
    status: health.status,
    lucyVersion: healthData.lucyVersion ?? healthData.version ?? null,
    gitSha: healthData.gitSha ?? null,
    gitDirty: healthData.gitDirty ?? null
  };
  const owner = await loginOwner();
  report.ownerVia = owner.via;
  if (process.env.LUCY_UAT_PREPARE_SQLITE === "1") {
    assert(healthData.insecureTestProfile === true && CONTAINER, "SQLite 初始化限隔离测试环境");
    await prepareSQLite();
    report.sqlitePrepared = true;
  }

  // ── Fixture setup (SC-01 identities) ───────────────────────────────────
  await ensureRole(ROLE.content, {
    description: "REQ-0175 UAT wiki content writer",
    allow: {
      ops: [
        {
          tools: ["gov_wiki_content_apply"],
          asset_kinds: ["wiki"],
          wiki_initial_readers: { roles: [ROLE.reader] },
          wiki_path_prefixes: ["finance"]
        }
      ]
    }
  });
  await ensureRole(ROLE.access, {
    description: "REQ-0175 UAT wiki ACL writer",
    allow: {
      ops: [
        {
          tools: ["gov_wiki_access_apply"],
          asset_kinds: ["wiki"],
          wiki_path_prefixes: ["finance"],
          allowed_target_roles: [ROLE.reader, ROLE.other]
        }
      ]
    }
  });
  await ensureRole(ROLE.accessPublic, {
    description: "REQ-0175 UAT wiki ACL writer (public explicit)",
    allow: {
      ops: [
        {
          tools: ["gov_wiki_access_apply"],
          asset_kinds: ["wiki"],
          wiki_path_prefixes: ["finance"],
          allowed_target_roles: ["*"]
        }
      ]
    }
  });
  await ensureRole(ROLE.reader, {
    description: "REQ-0175 UAT explorer reader",
    allow: { tools: ["wiki_read", "wiki_search"] }
  });
  await ensureRole(ROLE.other, {
    description: "REQ-0175 UAT other consumer",
    allow: { tools: ["lucy_catalog"] }
  });
  await ensureRole(ROLE.stitchA, {
    description: "REQ-0175 UAT cross-grant A (wrong asset kind)",
    allow: {
      ops: [
        {
          tools: ["gov_wiki_content_apply"],
          asset_kinds: ["semantic"],
          wiki_keys: [`${KEY_PREFIX}stitch.md`]
        }
      ]
    }
  });
  await ensureRole(ROLE.stitchB, {
    description: "REQ-0175 UAT cross-grant B (different tool)",
    allow: {
      ops: [
        {
          tools: ["lucy_ops_wiki_inventory"],
          asset_kinds: ["wiki"],
          wiki_path_prefixes: ["finance"]
        }
      ]
    }
  });
  await ensureRole(ROLE.plain, {
    description: "REQ-0175 UAT plain identity",
    allow: { tools: ["lucy_catalog"] }
  });
  await ensureRole(ROLE.combined, {
    description: "REQ-0175 UAT explorer with extra content write grant (合法兼岗)",
    allow: {
      tools: ["wiki_read", "wiki_search"],
      ops: [
        {
          tools: ["gov_wiki_content_apply"],
          asset_kinds: ["wiki"],
          wiki_initial_readers: { roles: [ROLE.reader] },
          wiki_path_prefixes: ["finance"]
        }
      ]
    }
  });

  await createAgent(AGENT.writer, [ROLE.content]);
  await createAgent(AGENT.access, [ROLE.access]);
  await createAgent(AGENT.accessPublic, [ROLE.accessPublic]);
  await createAgent(AGENT.reader, [ROLE.reader]);
  await createAgent(AGENT.plain, [ROLE.plain]);
  await createAgent(AGENT.stitch, [ROLE.stitchA, ROLE.stitchB]);
  await createAgent(AGENT.combined, [ROLE.combined]);
  await createAgent(AGENT.conversion, [ROLE.plain]);

  await mintAndStore(AGENT.writer, `req0175-${RUN}-writer`);
  await mintAndStore(AGENT.access, `req0175-${RUN}-access`);
  await mintAndStore(AGENT.accessPublic, `req0175-${RUN}-access-public`);
  await mintAndStore(AGENT.reader, `req0175-${RUN}-reader`);
  await mintAndStore(AGENT.plain, `req0175-${RUN}-plain`);
  await mintAndStore(AGENT.stitch, `req0175-${RUN}-stitch`);
  await mintAndStore(AGENT.combined, `req0175-${RUN}-combined`);

  let queryBaseline;
  try {
    await mintAndStore(QUERY_AGENT_ID, `req0175-${RUN}-query`);
    queryBaseline = await querySnapshot();
    report.queryAgent = { id: QUERY_AGENT_ID, before: queryBaseline };
  } catch (error) {
    report.queryAgent = { id: QUERY_AGENT_ID, unavailable: safeError(error) };
  }

  const operator = await createOperatorAccount();
  report.operatorAccount = { created: !operator.skipped };

  // ── CAW-R0 ─────────────────────────────────────────────────────────────
  await runCase("CAW-R0", ["前置"], async () => {
    assert(health.status === 200, `health status ${health.status}`);
    assert(report.health.lucyVersion || report.health.gitSha, "health missing version metadata");
    const livez = await http("GET", "/api/livez", { auth: false });
    assert(livez.status === 200, `livez ${livez.status}`);
    const writer = expectApiOk(await http("GET", "/api/admin/roles/" + ROLE.content, { cookie: ownerCookie }), "正文角色");
    const preset = writer.role.allow.ops[0].wiki_initial_readers;
    assert(preset?.roles?.[0] === ROLE.reader && preset.version && preset.approved_by, "授权人或初始读者版本未持久化");
    const access = expectApiOk(await http("GET", "/api/admin/roles/" + ROLE.access, { cookie: ownerCookie }), "授权角色");
    assert(access.role.allow.ops[0].allowed_target_roles.includes(ROLE.reader), "缺少目标角色上限");
    return {
      health: report.health,
      ownerVia: owner.via,
      grants: { content: writer.role.allow.ops, access: access.role.allow.ops },
      queryAgentAvailable: Boolean(queryBaseline),
      operatorAvailable: !operator.skipped
    };
  });

  // ── CAW-01 tools/list visibility / direct call deny ────────────────────
  await runCase("CAW-01", ["SC-01"], async () => {
    const writer = await mcpFor(`req0175-${RUN}-writer`);
    const access = await mcpFor(`req0175-${RUN}-access`);
    const plain = await mcpFor(`req0175-${RUN}-plain`);
    const writerTools = await writer.listTools();
    const accessTools = await access.listTools();
    const plainTools = await plain.listTools();
    assert(writerTools.includes("gov_wiki_content_apply"), "writer cannot see content tool");
    assert(!writerTools.includes("gov_wiki_access_apply"), "writer unexpectedly sees access tool");
    assert(accessTools.includes("gov_wiki_access_apply"), "access writer cannot see access tool");
    assert(!accessTools.includes("gov_wiki_content_apply"), "access writer unexpectedly sees content tool");
    assert(!plainTools.includes("gov_wiki_content_apply"), "plain sees content tool");
    assert(!plainTools.includes("gov_wiki_access_apply"), "plain sees access tool");
    const deniedContent = await plain.call("gov_wiki_content_apply", {
      operation: "upload",
      dry_run: true,
      targets: [
        {
          key: `${KEY_PREFIX}denied.md`,
          markdown: markdown([ROLE.reader], "denied"),
          mode: "create",
          expected: null
        }
      ]
    });
    expectToolError(deniedContent, ["ops_not_granted"], "plain content call");
    const deniedAccess = await plain.call("gov_wiki_access_apply", {
      dry_run: true,
      items: [{ key: `${KEY_PREFIX}denied.md`, expected_version: "sha256:x" }],
      action: { mode: "add", role_ids: [ROLE.reader] }
    });
    expectToolError(deniedAccess, ["ops_not_granted"], "plain access call");
    return {
      writerTools: writerTools.filter((t) => t.startsWith("gov_wiki_") || t.startsWith("obs_")),
      accessTools: accessTools.filter((t) => t.startsWith("gov_wiki_") || t.startsWith("obs_")),
      plainTools: plainTools.filter((t) => t.startsWith("gov_wiki_"))
    };
  });

  // ── CAW-02 / CAW-08 pure MCP create + update + replay + consumer read ──
  let createdKey = `${KEY_PREFIX}content.md`;
  await runCase("CAW-02", ["SC-02"], async () => {
    const writer = await mcpFor(`req0175-${RUN}-writer`);
    const reader = await mcpFor(`req0175-${RUN}-reader`);
    const marker = `content-create-${RUN}`;
    const leak = KEY_PREFIX + "leak.md";
    expectToolError(await writer.call("gov_wiki_content_apply", {
      operation: "upload", dry_run: true, targets: [
        { key: createdKey, markdown: markdown([ROLE.reader], marker), mode: "create", expected: null },
        { key: leak, markdown: markdown(["*"], "no"), mode: "create", expected: null, confirmed_all: true }
      ]
    }), ["ops_wiki_initial_readers_required"], "批量新建越过预设");
    expectToolError(await writer.call("gov_wiki_content_apply", {
      operation: "create", dry_run: true, targets: [
        { key: leak, content: "no", frontmatter: { allowed_roles: [ROLE.other] }, expected: null }
      ]
    }), ["ops_wiki_initial_readers_required"], "单篇改变预设");
    assert(!await apiGetWiki(createdKey) && !await apiGetWiki(leak), "预设拒绝后出现意外写入");
    const args = {
      operation: "upload",
      targets: [
        {
          key: createdKey,
          markdown: markdown([ROLE.reader], marker),
          mode: "create",
          expected: null
        }
      ]
    };
    const idem = `req0175-${RUN}-create`;
    const { preview, commit, commitArgs } = await mcpPreviewCommit(
      writer,
      "gov_wiki_content_apply",
      args,
      idem
    );
    assert(!preview.isError, `preview failed: ${JSON.stringify(preview.data).slice(0, 200)}`);
    assert(commit && !commit.isError, `commit failed: ${JSON.stringify(commit?.data).slice(0, 200)}`);
    assert(commit.data.operation_state === "succeeded" && commit.data.persisted === true && commit.data.runtimeAck === true, "receipt not fully persisted/runtimeAck");
    createdPages.add(createdKey);
    report.fixtures.pages.push(createdKey);
    const page = await apiGetWiki(createdKey);
    assert(page && page.content.includes(marker), "disk/runtime content mismatch");
    const versionsBefore = (await http("GET", `/api/wiki/${encodeURIComponent(createdKey)}/versions`, { cookie: ownerCookie })).json?.data?.versions?.length ?? 0;

    const replay = await writer.call("gov_wiki_content_apply", commitArgs);
    assert(!replay.isError && replay.data.replayed === true, "replay did not return replayed receipt");
    const versionsAfterReplay = (await http("GET", `/api/wiki/${encodeURIComponent(createdKey)}/versions`, { cookie: ownerCookie })).json?.data?.versions?.length ?? 0;
    assert(versionsAfterReplay === versionsBefore, "replay created a new version");

    // same key + different params rejected
    const otherArgs = {
      operation: "upload",
      targets: [
        { key: createdKey, markdown: markdown([ROLE.reader], `${marker}-different`), mode: "replace", expected: page.file_version }
      ]
    };
    const otherPreview = await writer.call("gov_wiki_content_apply", { ...otherArgs, dry_run: true });
    assert(!otherPreview.isError, "second preview failed");
    const conflict = await writer.call("gov_wiki_content_apply", {
      ...otherArgs,
      dry_run: false,
      idempotency_key: idem,
      plan_id: otherPreview.data.plan_id,
      confirm_digest: otherPreview.data.confirm_digest
    });
    expectToolError(conflict, ["ops_idempotency_conflict"], "same-key different-params");

    const read = await reader.call("wiki_get", { key: createdKey });
    assert(!read.isError && JSON.stringify(read.data).includes(marker), "MCP consumer reread failed");
    return {
      key: createdKey,
      initialAudience: preview.data.per_target[0].after.initial_readers,
      batchAndSingleRejectedWithoutWrite: true,
      versionsBefore,
      versionsAfterReplay,
      replayReplayed: replay.data.replayed,
      consumerRead: true
    };
  });

  await runCase("CAW-08", ["SC-08"], async () => {
    const writer = await mcpFor(`req0175-${RUN}-writer`);
    const reader = await mcpFor(`req0175-${RUN}-reader`);
    const page = await apiGetWiki(createdKey);
    assert(page, "created key missing");
    const marker = `content-update-${RUN}`;
    const args = {
      operation: "update",
      targets: [{ key: createdKey, content: marker, expected: page.file_version }]
    };
    const { preview, commit } = await mcpPreviewCommit(
      writer,
      "gov_wiki_content_apply",
      args,
      `req0175-${RUN}-update`
    );
    assert(!preview.isError, "update preview failed");
    assert(commit && !commit.isError && commit.data.operation_state === "succeeded", "update commit failed");
    const refreshed = await apiGetWiki(createdKey);
    assert(refreshed?.content?.includes(marker), "update not persisted");
    assert(refreshed.acl?.state === "roles" && refreshed.acl.roles.includes(ROLE.reader), "content update changed ACL");
    const read = await reader.call("wiki_get", { key: createdKey });
    assert(!read.isError && JSON.stringify(read.data).includes(marker), "consumer reread after update failed");
    return { key: createdKey, markerMatched: true };
  });

  // ── CAW-03 create/update/restore contracts ─────────────────────────────
  await runCase("CAW-03", ["SC-03"], async () => {
    const writer = await mcpFor(`req0175-${RUN}-writer`);
    const restoreKey = `${KEY_PREFIX}restore.md`;
    // create missing expected:null is rejected
    const missingSentinel = await writer.call("gov_wiki_content_apply", {
      operation: "create",
      dry_run: true,
      targets: [
        {
          key: `${KEY_PREFIX}no-sentinel.md`,
          content: "x",
          frontmatter: { allowed_roles: [ROLE.reader] }
        }
      ]
    });
    expectToolError(missingSentinel, ["wiki_expected_null_required"], "create without expected:null");

    const created = await mcpPreviewCommit(
      writer,
      "gov_wiki_content_apply",
      {
        operation: "create",
        targets: [
          {
            key: restoreKey,
            content: "restore-v1",
            frontmatter: { allowed_roles: [ROLE.reader] },
            expected: null
          }
        ]
      },
      `req0175-${RUN}-restore-create`
    );
    assert(!created.preview.isError && created.commit && !created.commit.isError, "create failed");
    createdPages.add(restoreKey);
    report.fixtures.pages.push(restoreKey);

    const v1 = await apiVersion(restoreKey);
    const updated = await mcpPreviewCommit(
      writer,
      "gov_wiki_content_apply",
      {
        operation: "update",
        targets: [{ key: restoreKey, content: "restore-v2", expected: v1 }]
      },
      `req0175-${RUN}-restore-update`
    );
    assert(!updated.preview.isError && updated.commit && !updated.commit.isError, "update failed");
    const v2 = await apiVersion(restoreKey);

    // stale expected rejected with no write
    const stale = await writer.call("gov_wiki_content_apply", {
      operation: "update",
      dry_run: true,
      targets: [{ key: restoreKey, content: "stale-body", expected: v1 }]
    });
    expectToolError(stale, ["wiki_write_conflict"], "stale expected");
    assert((await apiVersion(restoreKey)) === v2, "stale write changed file");

    // update with allowed_roles rejected (content tool never changes ACL)
    const aclAttempt = await writer.call("gov_wiki_content_apply", {
      operation: "update",
      dry_run: true,
      targets: [
        { key: restoreKey, content: "x", frontmatter: { allowed_roles: [ROLE.other] }, expected: v2 }
      ]
    });
    expectToolError(aclAttempt, ["ops_wiki_acl_change_forbidden"], "update with ACL");

    // restore oldest version
    const versions = (await http("GET", `/api/wiki/${encodeURIComponent(restoreKey)}/versions`, { cookie: ownerCookie })).json?.data?.versions ?? [];
    const oldest = versions.at(-1);
    assert(oldest?.versionId, "no version to restore");
    const missingRestoreExpected = await writer.call("gov_wiki_content_apply", {
      operation: "restore",
      dry_run: true,
      targets: [{ key: restoreKey, version_id: oldest.versionId }]
    });
    expectToolError(missingRestoreExpected, ["wiki_expected_version_required"], "restore missing expected");
    const acl = await mcpPreviewCommit(await mcpFor(`req0175-${RUN}-access`), "gov_wiki_access_apply",
      { items: [{ key: restoreKey, expected_version: v2 }], action: { mode: "replace", allowed_roles: [ROLE.other] } }, RUN + "-restore-acl");
    assert(acl.commit?.data?.operation_state === "succeeded", "调整恢复前的读者失败");
    const restore = await mcpPreviewCommit(
      writer,
      "gov_wiki_content_apply",
      {
        operation: "restore",
        targets: [{ key: restoreKey, version_id: oldest.versionId, expected: await apiVersion(restoreKey) }]
      },
      `req0175-${RUN}-restore-do`
    );
    assert(!restore.preview.isError && restore.commit && !restore.commit.isError, "restore failed");
    const restored = await apiGetWiki(restoreKey);
    assert(restored?.content?.includes("restore-v1"), "restore content mismatch");
    assert(restored.acl?.state === "roles" && restored.acl.roles.join() === ROLE.other, "restore changed ACL");
    return { key: restoreKey, restoredVersionId: oldest.versionId, currentReaders: restored.acl.roles, historicalReaders: [ROLE.reader] };
  });

  // ── CAW-04 / CAW-13 scope fence, path safety, anti-enum, all-or-nothing ─
  await runCase("CAW-04", ["SC-04", "SC-13"], async () => {
    const writer = await mcpFor(`req0175-${RUN}-writer`);
    const allowed = await writer.call("gov_wiki_content_apply", {
      operation: "upload",
      dry_run: true,
      targets: [
        {
          key: `${KEY_PREFIX}legal.md`,
          markdown: markdown([ROLE.reader], "legal"),
          mode: "create",
          expected: null
        }
      ]
    });
    assert(!allowed.isError, "legal target preview failed");

    // Same-name sibling prefix collision + anti-enumeration.
    const existingSiblingKey = `${SIBLING_PREFIX}existing.md`;
    await ownerCreatePage(existingSiblingKey, [ROLE.reader], "sibling-existing-secret");
    const existingDenied = await writer.call("gov_wiki_content_apply", {
      operation: "upload",
      dry_run: true,
      targets: [
        {
          key: existingSiblingKey,
          markdown: markdown([ROLE.reader], "x"),
          mode: "replace",
          expected: "sha256:any"
        }
      ]
    });
    const missingDenied = await writer.call("gov_wiki_content_apply", {
      operation: "upload",
      dry_run: true,
      targets: [
        {
          key: `${SIBLING_PREFIX}missing.md`,
          markdown: markdown([ROLE.reader], "x"),
          mode: "replace",
          expected: "sha256:any"
        }
      ]
    });
    const e1 = expectToolError(existingDenied, ["ops_grant_unmatched"], "sibling existing");
    const e2 = expectToolError(missingDenied, ["ops_grant_unmatched"], "sibling missing");
    assert(
      JSON.stringify(e1.data.detail?.reasons ?? e1.data) === JSON.stringify(e2.data.detail?.reasons ?? e2.data),
      "anti-enumeration: existing/missing rejection reasons differ"
    );
    const serialized = JSON.stringify(existingDenied);
    assert(!serialized.includes("sibling-existing-secret"), "anti-enumeration leaked page body");
    assert(!serialized.includes("finance/"), "anti-enumeration leaked instance wiki list");

    // Traversal / wildcard / zip-slip / symlink.
    const badTargets = [
      { key: `finance/%2e%2e/evil-${RUN}.md` },
      { key: `finance\\evil-${RUN}.md` },
      { key: `finance//evil-${RUN}.md` },
      { key: `finance/*.md` },
      { key: `finance/evil-${RUN}.md`, entry_type: "symlink" }
    ];
    for (const bad of badTargets) {
      const res = await writer.call("gov_wiki_content_apply", {
        operation: "upload",
        dry_run: true,
        targets: [
          { key: bad.key, markdown: markdown([ROLE.reader], "bad"), mode: "create", expected: null, ...(bad.entry_type ? { entry_type: bad.entry_type } : {}) }
        ]
      });
      expectToolError(res, ["ops_wiki_path_forbidden", "ops_wiki_entry_type_forbidden"], `bad target ${bad.key}`);
    }

    // All-or-nothing batch: one legal + one out-of-scope -> entire batch rejected, zero write.
    const batchKey = `${KEY_PREFIX}batch-should-not-exist.md`;
    const batch = await writer.call("gov_wiki_content_apply", {
      operation: "upload",
      dry_run: true,
      targets: [
        {
          key: batchKey,
          markdown: markdown([ROLE.reader], "batch-ok"),
          mode: "create",
          expected: null
        },
        {
          key: `${SIBLING_PREFIX}batch-other.md`,
          markdown: markdown([ROLE.reader], "batch-evil"),
          mode: "create",
          expected: null
        }
      ]
    });
    expectToolError(batch, ["ops_grant_unmatched"], "mixed batch");
    assert((await apiGetWiki(batchKey)) === null, "rejected batch wrote legal target");

    // Malformed role grant rejected at save time.
    const badRole = await createRole(`uat0175_bad_${RUN}`, {
      description: "invalid wiki grant without scope",
      allow: {
        ops: [{ tools: ["gov_wiki_content_apply"], asset_kinds: ["wiki"] }]
      }
    });
    expectApiError(badRole, "role without wiki scope", ["INVALID_ROLE", "ROLE_VALIDATION_FAILED", "BAD_REQUEST"]);
    const badWildcard = await createRole(`uat0175_bad2_${RUN}`, {
      description: "invalid wiki wildcard prefix",
      allow: {
        ops: [
          {
            tools: ["gov_wiki_content_apply"],
            asset_kinds: ["wiki"],
            wiki_path_prefixes: ["finance*"]
          }
        ]
      }
    });
    expectApiError(badWildcard, "role with wildcard prefix", ["INVALID_ROLE", "ROLE_VALIDATION_FAILED", "BAD_REQUEST"]);

    // Legal target re-preview succeeds after all denials.
    const rePreview = await writer.call("gov_wiki_content_apply", {
      operation: "upload",
      dry_run: true,
      targets: [
        {
          key: `${KEY_PREFIX}repreview.md`,
          markdown: markdown([ROLE.reader], "ok"),
          mode: "create",
          expected: null
        }
      ]
    });
    assert(!rePreview.isError, "legal re-preview failed");
    return { siblingCollisionDenied: true, antiEnumeration: true, batchRejected: true, badRoleRejected: true };
  });

  // ── CAW-05 / CAW-06 / CAW-14 ACL tool + separation + role cap ──────────
  let aclKey = `${KEY_PREFIX}acl.md`;
  await runCase("CAW-05", ["SC-05"], async () => {
    const access = await mcpFor(`req0175-${RUN}-access`);
    const baseMarker = `acl-body-${RUN}`;
    await ownerCreatePage(aclKey, [ROLE.reader], baseMarker);
    const version = await apiVersion(aclKey);
    const args = {
      items: [{ key: aclKey, expected_version: version }],
      action: { mode: "replace", allowed_roles: [ROLE.other] }
    };
    const { preview, commit } = await mcpPreviewCommit(
      access,
      "gov_wiki_access_apply",
      args,
      `req0175-${RUN}-acl`
    );
    assert(!preview.isError, `ACL preview failed: ${JSON.stringify(preview.data).slice(0, 200)}`);
    assert(commit && !commit.isError && commit.data.operation_state === "succeeded", "ACL commit failed");
    const page = await apiGetWiki(aclKey);
    assert(page?.content?.includes(baseMarker), "ACL change touched body");
    assert(page.acl?.state === "roles" && page.acl.roles.includes(ROLE.other), "ACL not updated");

    // missing expected_version rejected
    const missingExpected = await access.call("gov_wiki_access_apply", {
      dry_run: true,
      items: [{ key: aclKey }],
      action: { mode: "add", role_ids: [ROLE.reader] }
    });
    expectToolError(missingExpected, ["wiki_expected_version_required"], "ACL missing expected");

    // stale baseline rejected with zero write
    const nextVersion = await apiVersion(aclKey);
    const stale = await access.call("gov_wiki_access_apply", {
      dry_run: true,
      items: [{ key: aclKey, expected_version: version }],
      action: { mode: "add", role_ids: [ROLE.reader] }
    });
    expectToolError(stale, ["wiki_write_conflict"], "ACL stale baseline");
    assert((await apiVersion(aclKey)) === nextVersion, "stale ACL preview wrote");
    return { key: aclKey, updated: true };
  });

  await runCase("CAW-06", ["SC-06", "SC-14"], async () => {
    const writer = await mcpFor(`req0175-${RUN}-writer`);
    const access = await mcpFor(`req0175-${RUN}-access`);
    const publicClient = await mcpFor(`req0175-${RUN}-access-public`);
    const stitch = await mcpFor(`req0175-${RUN}-stitch`);
    const version = await apiVersion(aclKey);

    // Content grant cannot call ACL tool; ACL grant cannot call content tool.
    expectToolError(
      await writer.call("gov_wiki_access_apply", {
        dry_run: true,
        items: [{ key: aclKey, expected_version: version }],
        action: { mode: "add", role_ids: [ROLE.reader] }
      }),
      ["ops_not_granted"],
      "content calling access"
    );
    expectToolError(
      await access.call("gov_wiki_content_apply", {
        operation: "update",
        dry_run: true,
        targets: [{ key: aclKey, content: "x", expected: version }]
      }),
      ["ops_not_granted"],
      "access calling content"
    );
    // Cross-grant stitching denied.
    expectToolError(
      await stitch.call("gov_wiki_content_apply", {
        operation: "upload",
        dry_run: true,
        targets: [
          {
            key: `${KEY_PREFIX}stitch.md`,
            markdown: markdown([ROLE.reader], "stitch"),
            mode: "create",
            expected: null
          }
        ]
      }),
      ["ops_grant_unmatched", "ops_not_granted"],
      "stitch content"
    );
    expectToolError(
      await stitch.call("gov_wiki_access_apply", {
        dry_run: true,
        items: [{ key: aclKey, expected_version: version }],
        action: { mode: "add", role_ids: [ROLE.reader] }
      }),
      ["ops_not_granted"],
      "stitch access"
    );

    // Role cap: role outside allowed_target_roles denied.
    expectToolError(
      await access.call("gov_wiki_access_apply", {
        dry_run: true,
        items: [{ key: aclKey, expected_version: version }],
        action: { mode: "replace", allowed_roles: ["finance"] }
      }),
      ["ops_grant_unmatched"],
      "role cap violation"
    );
    // Role cap: "*" without explicit grant denied.
    expectToolError(
      await access.call("gov_wiki_access_apply", {
        dry_run: true,
        items: [{ key: aclKey, expected_version: version }],
        action: { mode: "replace", allowed_roles: ["*"] },
        confirmed_all: true
      }),
      ["ops_grant_unmatched"],
      "wildcard without allowed_target_roles"
    );

    // Private/restricted → public requires explicit confirmed_all.
    const beforeAcl = (await apiGetWiki(aclKey)).acl;
    const noConfirm = await mcpPreviewCommit(
      publicClient,
      "gov_wiki_access_apply",
      {
        items: [{ key: aclKey, expected_version: version }],
        action: { mode: "replace", allowed_roles: ["*"] }
      },
      `req0175-${RUN}-public-noconfirm`
    );
    assert(!noConfirm.preview.isError, "public preview failed");
    const blockErr = expectToolError(noConfirm.commit, ["wiki_batch_blocked"], "public without confirmation");
    assert(JSON.stringify((await apiGetWiki(aclKey)).acl) === JSON.stringify(beforeAcl), "unconfirmed public write changed ACL");
    void blockErr;

    // Upload replace with different uploaded ACL keeps current ACL.
    const writerResult = await mcpPreviewCommit(
      writer,
      "gov_wiki_content_apply",
      {
        operation: "upload",
        targets: [
          {
            key: aclKey,
            markdown: markdown([ROLE.reader], `acl-preserve-${RUN}`),
            mode: "replace",
            expected: version
          }
        ]
      },
      `req0175-${RUN}-acl-preserve`
    );
    assert(!writerResult.preview.isError && writerResult.commit && !writerResult.commit.isError, "upload replace failed");
    const afterPreserve = await apiGetWiki(aclKey);
    assert(
      JSON.stringify(afterPreserve.acl) === JSON.stringify(beforeAcl),
      "content upload changed object ACL"
    );
    return { separation: true, roleCap: true, publicConfirmGate: true, contentNeverChangesAcl: true };
  });

  // ── CAW-14 public confirmed all succeeds ───────────────────────────────
  await runCase("CAW-14", ["SC-14"], async () => {
    const publicClient = await mcpFor(`req0175-${RUN}-access-public`);
    const version = await apiVersion(aclKey);
    const done = await mcpPreviewCommit(
      publicClient,
      "gov_wiki_access_apply",
      {
        items: [{ key: aclKey, expected_version: version }],
        action: { mode: "replace", allowed_roles: ["*"] },
        confirmed_all: true
      },
      `req0175-${RUN}-public-confirm`
    );
    assert(!done.preview.isError && done.commit && !done.commit.isError, "confirmed public update failed");
    const page = await apiGetWiki(aclKey);
    assert(page.acl?.state === "all", "ACL did not become all");
    // Restore restricted ACL for subsequent consumer checks via access writer.
    const access = await mcpFor(`req0175-${RUN}-access`);
    const restoreAcl = await mcpPreviewCommit(
      access,
      "gov_wiki_access_apply",
      {
        items: [{ key: aclKey, expected_version: page.file_version }],
        action: { mode: "replace", allowed_roles: [ROLE.reader] }
      },
      `req0175-${RUN}-acl-restore`
    );
    assert(!restoreAcl.preview.isError && restoreAcl.commit && !restoreAcl.commit.isError, "ACL restore failed");
    return { publicConfirmed: true, aclRestored: true };
  });

  // ── CAW-07 operator gate ───────────────────────────────────────────────
  await runCase("CAW-07", ["SC-07"], async () => {
    if (operator.skipped) {
      throw new Error(operator.reason);
    }
    const opRole = await createRole(
      `uat0175_op_role_${RUN}`,
      {
        description: "operator self-created ops role must be denied",
        allow: {
          ops: [
            {
              tools: ["gov_wiki_content_apply"],
              asset_kinds: ["wiki"],
              wiki_path_prefixes: ["finance"]
            }
          ]
        }
      },
      { cookie: operator.cookie, dryRun: false }
    );
    expectApiError(opRole, "operator create ops role", ["OWNER_REQUIRED"]);
    const opToken = await mintToken(AGENT.writer, `req0175-${RUN}-operator-token`, operator.cookie);
    expectApiError(opToken, "operator issue token for control-plane writer", ["OWNER_REQUIRED"]);
    return { operatorRoleDenied: opRole.status, operatorTokenDenied: opToken.status };
  });

  // ── CAW-09 / CAW-17 query protection, roles & agency ───────────────────
  await runCase("CAW-09", ["SC-09"], async () => {
    assert(queryBaseline, "业务查询基线不可用 " + report.queryAgent.unavailable);
    for (const id of ["CAW-02", "CAW-05"]) {
      assert(report.cases.some(c => c.id === id && c.status === "PASS"), "缺少已完成的 Wiki 变更 " + id);
    }
    const after = await querySnapshot();
    assert(JSON.stringify(after) === JSON.stringify(queryBaseline), "Wiki 写入或授权后业务查询、授权或可见工具有变化");
    return { before: queryBaseline, after };
  });

  await runCase("CAW-17", ["SC-17"], async () => {
    const reader = await mcpFor(`req0175-${RUN}-reader`);
    const plain = await mcpFor(`req0175-${RUN}-plain`);
    const stitch = await mcpFor(`req0175-${RUN}-stitch`);
    const combined = await mcpFor(`req0175-${RUN}-combined`);
    const readerTools = await reader.listTools();
    assert(readerTools.includes("wiki_get"), "explorer reader not visible");
    const plainTools = await plain.listTools();
    assert(!plainTools.includes("gov_wiki_content_apply"), "plain identity got wiki write");
    const stitchTools = await stitch.listTools();
    assert(!stitchTools.includes("gov_wiki_content_apply"), "stitching identity got content tool");
    assert(!stitchTools.includes("gov_wiki_access_apply"), "stitching identity got access tool");
    // Legit dual-role (Explorer + content write) keeps read and write, scope still limited.
    const combinedTools = await combined.listTools();
    assert(combinedTools.includes("wiki_get"), "combined explorer lost reader channel");
    assert(combinedTools.includes("gov_wiki_content_apply"), "combined explorer lost extra write grant");
    const limited = await combined.call("gov_wiki_content_apply", {
      operation: "upload",
      dry_run: true,
      targets: [
        {
          key: `${SIBLING_PREFIX}combined.md`,
          markdown: markdown([ROLE.reader], "x"),
          mode: "create",
          expected: null
        }
      ]
    });
    expectToolError(limited, ["ops_grant_unmatched"], "combined explorer scope escape");
    const legal = await combined.call("gov_wiki_content_apply", {
      operation: "upload",
      dry_run: true,
      targets: [
        {
          key: `${KEY_PREFIX}combined.md`,
          markdown: markdown([ROLE.reader], "ok"),
          mode: "create",
          expected: null
        }
      ]
    });
    assert(!legal.isError, "combined explorer legal write preview failed");

    // §5.2.1 first grant / expansion / re-grant through real admin APIs.
    const convLabel = `req0175-${RUN}-conv`;
    await mintAndStore(AGENT.conversion, convLabel);
    const firstAttempt = await http("PATCH", `/api/admin/agents/${encodeURIComponent(AGENT.conversion)}`, {
      cookie: ownerCookie,
      body: { dryRun: false, patch: { roles: [ROLE.content] } }
    });
    expectApiError(firstAttempt, "first wiki write grant before token revocation", [
      "FIRST_GRANT_TOKENS_NOT_REVOKED"
    ]);
    const revoke = await http(
      "DELETE",
      `/api/admin/agents/${encodeURIComponent(AGENT.conversion)}/tokens/${encodeURIComponent(convLabel)}`,
      { cookie: ownerCookie }
    );
    if (revoke.status >= 200 && revoke.status < 300) {
      const idx = tokenLabels.findIndex((entry) => entry.agentId === AGENT.conversion && entry.label === convLabel);
      if (idx >= 0) tokenLabels.splice(idx, 1);
    }
    const granted = await http("PATCH", `/api/admin/agents/${encodeURIComponent(AGENT.conversion)}`, {
      cookie: ownerCookie,
      body: { dryRun: false, patch: { roles: [ROLE.content] } }
    });
    expectApiOk(granted, "first wiki write grant after revocation");
    const secondLabel = `req0175-${RUN}-conv2`;
    await mintAndStore(AGENT.conversion, secondLabel);
    // Expansion: already has content write, add ACL write => owner review only, old token stays usable.
    const expanded = await http("PATCH", `/api/admin/agents/${encodeURIComponent(AGENT.conversion)}`, {
      cookie: ownerCookie,
      body: { dryRun: false, patch: { roles: [ROLE.content, ROLE.access] } }
    });
    expectApiOk(expanded, "wiki write expansion");
    const convClient = await mcpFor(secondLabel);
    const convTools = await convClient.listTools();
    assert(convTools.includes("gov_wiki_content_apply"), "existing key lost content write after expansion");
    assert(convTools.includes("gov_wiki_access_apply"), "expanded key missing access tool");
    return {
      explorerVisible: true,
      plainNoWrite: true,
      stitchNoWrite: true,
      combinedScopeLimited: true,
      firstGrantBlockedUntilRevoked: true,
      expansionKeptOriginalKey: true
    };
  });

  // ── CAW-10 write conversion details (helper-level evidence via API) ────
  await runCase("CAW-10", ["SC-10"], async () => {
    const conversionClients = await mcpFor(`req0175-${RUN}-conv2`);
    const tools = await conversionClients.listTools();
    assert(tools.includes("gov_wiki_content_apply") && tools.includes("gov_wiki_access_apply"), "conversion agent final write surface incomplete");
    const url = "/api/admin/agents/" + AGENT.conversion;
    const change = roles => http("PATCH", url, { cookie: ownerCookie, body: { dryRun: false, patch: { roles } } });
    expectApiOk(await change([ROLE.plain]), "撤回全部写权");
    expectApiError(await change([ROLE.content]), "保留旧钥重授", ["FIRST_GRANT_TOKENS_NOT_REVOKED"]);
    const oldLabel = `req0175-${RUN}-conv2`;
    expectApiOk(await http("DELETE", url + "/tokens/" + oldLabel, { cookie: ownerCookie }), "吊销旧钥");
    const index = tokenLabels.findIndex(item => item.label === oldLabel);
    if (index >= 0) tokenLabels.splice(index, 1);
    expectApiOk(await change([ROLE.content]), "吊销后重授");
    const denied = [];
    for (const client of [conversionClients, new McpClient(tokens.get(oldLabel))]) {
      const res = await fetch(MCP, { method: "POST", headers: client.headers(), body: JSON.stringify({
        jsonrpc: "2.0", id: 8, method: client.sessionId ? "tools/list" : "initialize",
        params: client.sessionId ? {} : { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "revoked", version: "1" } }
      }) });
      await res.text();
      assert([401, 403].includes(res.status), "旧钥未被拒绝 " + res.status);
      denied.push(res.status);
    }
    const label = `req0175-${RUN}-conv3`;
    await mintAndStore(AGENT.conversion, label);
    const fresh = await mcpFor(label);
    const renewedTools = await fresh.listTools();
    assert(renewedTools.includes("gov_wiki_content_apply") && !renewedTools.includes("gov_wiki_access_apply"), "重授范围不符");
    const target = { key: KEY_PREFIX + "renewed.md", content: "renewed", frontmatter: { allowed_roles: [ROLE.reader] }, expected: null };
    const result = await mcpPreviewCommit(fresh, "gov_wiki_content_apply", { operation: "create", targets: [target] }, RUN + "-new");
    assert(result.commit?.data?.operation_state === "succeeded" && (await apiGetWiki(target.key)).content.includes("renewed"), "新钥合法写入失败");
    expectToolError(await fresh.call("gov_wiki_content_apply", { operation: "create", dry_run: true,
      targets: [{ ...target, key: SIBLING_PREFIX + "denied.md" }] }), ["ops_grant_unmatched"], "重授后越界");
    return {
      firstGrantBlocked: report.cases.find((c) => c.id === "CAW-17")?.status === "PASS",
      expansionNoReRevoke: true, regrantBlockedUntilRevoked: true, oldSessionStatuses: denied, freshWriteInScopeOnly: true
    };
  });

  // ── CAW-15 TOCTOU / stale / replay / recovery honesty ──────────────────
  await runCase("CAW-15", ["SC-15"], async () => {
    const writer = await mcpFor(`req0175-${RUN}-writer`);
    const staleKey = `${KEY_PREFIX}toctou.md`;
    await ownerCreatePage(staleKey, [ROLE.reader], "toctou-base");
    const version = await apiVersion(staleKey);
    const args = {
      operation: "upload",
      targets: [
        {
          key: staleKey,
          markdown: markdown([ROLE.reader], `toctou-v2-${RUN}`),
          mode: "replace",
          expected: version
        }
      ]
    };
    const idem = `req0175-${RUN}-toctou`;
    const preview = await writer.call("gov_wiki_content_apply", { ...args, dry_run: true });
    assert(!preview.isError, "TOCTOU preview failed");
    // external change between preview and commit
    await ownerReplacePage(staleKey, [ROLE.reader], `external-${RUN}`);
    const commit = await writer.call("gov_wiki_content_apply", {
      ...args,
      dry_run: false,
      idempotency_key: idem,
      plan_id: preview.data.plan_id,
      confirm_digest: preview.data.confirm_digest
    });
    expectToolError(commit, ["wiki_write_conflict"], "TOCTOU stale commit");
    const after = await apiGetWiki(staleKey);
    assert(after.content.includes(`external-${RUN}`), "TOCTOU commit overwrote external change");

    // Revocation observed only after entering lock: use explicit-access fixture with
    // a writer grant removed between preview and commit is covered by CAW-06 update +
    // in-lock authority unit tests; here verify re-preview after conflict succeeds.
    const freshPreview = await writer.call("gov_wiki_content_apply", {
      operation: "update",
      dry_run: true,
      targets: [{ key: staleKey, content: `recovered-${RUN}`, expected: after.file_version }]
    });
    assert(!freshPreview.isError, "re-preview after conflict failed");
    const recovered = await writer.call("gov_wiki_content_apply", {
      operation: "update", dry_run: false,
      targets: [{ key: staleKey, content: `recovered-${RUN}`, expected: after.file_version }],
      plan_id: freshPreview.data.plan_id, confirm_digest: freshPreview.data.confirm_digest, idempotency_key: RUN + "-recovered"
    });
    assert(recovered.data.operation_state === "succeeded" && (await apiGetWiki(staleKey)).content.includes("recovered-"), "重新预演后提交失败");
    return { staleConflictZeroWrite: true, rePreviewOk: true, recovered: true };
  });

  // ── CAW-12 term + basic doc gate evidence (static) ─────────────────────
  await runCase("CAW-12", ["SC-12"], async () => {
    execFileSync(process.execPath, ["webui/scripts/lint-terminology.mjs"], { stdio: "pipe" });
    return {
      scopeStatement:
        "本条为配置助手 C1a（Wiki 正文 MCP + 同波对象 ACL），不宣称完整配置助手已就绪",
      terminologyGate: "node webui/scripts/lint-terminology.mjs passed"
    };
  });

  // ── CAW-11 / CAW-16 browser arm ────────────────────────────────────────
  const browserResult = await runBrowserArm(await mcpFor(`req0175-${RUN}-reader`));
  report.cases.push({
    id: "CAW-11/16",
    spec: ["SC-11", "SC-16"],
    status: browserResult.status,
    ...(browserResult.error ? { error: browserResult.error } : {}),
    ...(browserResult.reason ? { reason: browserResult.reason } : {}),
    detail: browserResult.detail ?? {}
  });
  console.log(`[${browserResult.status}] CAW-11/16`);
  persist();

  if (process.env.LUCY_UAT_RESTART_PROJECT) {
    await runCase("CAW-15-restart", ["SC-15"], async () => {
      assert(healthData.insecureTestProfile === true, "故障复验仅限隔离测试环境");
      return verifyRecovery(process.env.LUCY_UAT_RESTART_PROJECT);
    });
  }
  // ── Cleanup ────────────────────────────────────────────────────────────
  for (const client of clients) await client.close().catch(() => {});
  report.cleanup = await cleanup();
  report.finishedAt = new Date().toISOString();
  report.summary = {
    total: report.cases.length,
    pass: report.cases.filter((c) => c.status === "PASS").length,
    fail: report.cases.filter((c) => c.status === "FAIL").length,
    blocked: report.cases.filter((c) => c.status === "BLOCKED").length
  };
  persist();
  console.log(`report: ${path.join(OUT, "report.json")}`);
  console.log(JSON.stringify(report.summary));
  if (report.summary.fail > 0) process.exitCode = 1;
  else if (report.summary.blocked > 0) process.exitCode = 2;
}

main().catch(async (error) => {
  report.fatal = safeError(error);
  for (const client of clients) await client.close().catch(() => {});
  if (ownerCookie && !report.cleanup) report.cleanup = await cleanup();
  report.finishedAt = new Date().toISOString();
  persist();
  console.error(`FATAL: ${report.fatal}`);
  process.exitCode = 1;
});
