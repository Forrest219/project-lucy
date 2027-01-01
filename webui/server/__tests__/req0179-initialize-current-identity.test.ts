import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// REQ-0179 — MCP initialize Current Identity injection (Spec v0.4, SC-01..SC-15).

const TOKEN_NAMED = "req0179-named-token";
const TOKEN_FALLBACK_NAME = "req0179-fallback-name-token";
const TOKEN_NO_ROLE = "req0179-no-role-token";
const TOKEN_INTEGRATION = "req0179-integration-token";
const TOKEN_SANITIZE = "req0179-sanitize-token";
const INTERNAL_TOKEN = "req0179-internal-token";

function tokenHash(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

const NAMED_NAME = "报表小助手";
const SANITIZE_RAW_NAME = "Bad\nName `x`";
const SANITIZE_RAW_DESC = "第一行\n第二行 `code`";

function accessYaml(): string {
  return `roles:
  lucy_admin:
    description: 平台管理员
    permission_model_version: 2
    allow:
      connections: [mysql-aliyun]
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names: [superstore_orders]
          row_access: all
      tools: [lucy_catalog, lucy_read_source, lucy_query]
  data_sales:
    description: 销售数据角色
    permission_model_version: 2
    allow:
      connections: [mysql-aliyun]
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names: [superstore_orders]
          row_access: all
      tools: [lucy_catalog, lucy_read_source, lucy_query]
  no_desc_role:
    permission_model_version: 2
    allow:
      connections: [mysql-aliyun]
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names: [superstore_orders]
          row_access: all
      tools: [lucy_catalog, lucy_read_source, lucy_query]
  sanitize_role:
    description: ${JSON.stringify(SANITIZE_RAW_DESC)}
    permission_model_version: 2
    allow:
      connections: [mysql-aliyun]
      tableSelectors:
        - connection: mysql-aliyun
          schema: dataforai
          names: [superstore_orders]
          row_access: all
      tools: [lucy_catalog, lucy_read_source, lucy_query]
users:
  - id: named_agent
    name: ${JSON.stringify(NAMED_NAME)}
    enabled: true
    roles: [lucy_admin, data_sales]
    tokens:
      - hash: "${tokenHash(TOKEN_NAMED)}"
        label: secret-token-label-named
        device_name: secret-laptop-named
  - id: fallback_name_agent
    name: "   "
    enabled: true
    roles: [no_desc_role]
    tokens:
      - hash: "${tokenHash(TOKEN_FALLBACK_NAME)}"
        label: secret-token-label-fallback
  - id: no_role_agent
    name: 无角色助手
    enabled: true
    tokens:
      - hash: "${tokenHash(TOKEN_NO_ROLE)}"
        label: secret-token-label-no-role
    allow:
      tables:
        - dataforai.superstore_orders
      tools:
        - lucy_catalog
        - lucy_read_source
        - lucy_query
  - id: integration_agent
    name: 集成同步助手
    enabled: true
    workloadClass: integration
    roles: [data_sales]
    tokens:
      - hash: "${tokenHash(TOKEN_INTEGRATION)}"
        label: secret-token-label-integration
  - id: sanitize_agent
    name: ${JSON.stringify(SANITIZE_RAW_NAME)}
    enabled: true
    roles: [sanitize_role]
    tokens:
      - hash: "${tokenHash(TOKEN_SANITIZE)}"
        label: secret-token-label-sanitize
defaults:
  deny_tools: []
`;
}

const KTX_YAML = `connections:
  mysql-aliyun:
    type: mysql
    enabled_tables:
      - dataforai.superstore_orders
`;

const SCHEMA_YAML = `tables:
  superstore_orders:
    table: dataforai.superstore_orders
`;

const INSTRUCTIONS_FIXTURE = `# 服务端数据问答基础指导（Fallback）

## 基础规则

- fallback fixture
`;

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

let projectRoot: string;
let auditDbPath: string;
const savedEnv = new Map<string, string | undefined>();

const ENV_KEYS = [
  "KTX_PROJECT_ROOT",
  "LUCY_CONTENT_ROOT",
  "LUCY_AUDIT_DB",
  "KTX_INTERNAL_TOKEN",
  "LUCY_PROXY_UPSTREAM_HOST",
  "LUCY_PROXY_UPSTREAM_PORT",
  "LUCY_ENABLE_INSTRUCTIONS_INJECTION",
  "LUCY_CONTEXT_ADOPTION_INSTRUCTIONS"
] as const;

async function makeProject(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "req0179-current-identity-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "mysql-aliyun", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(root, "webui", "config", "access.yaml"), accessYaml(), "utf8");
  await writeFile(path.join(root, "webui", "config", "data-qa-instructions.md"), INSTRUCTIONS_FIXTURE, "utf8");
  await writeFile(path.join(root, "semantic-layer", "mysql-aliyun", "_schema", "dataforai.yaml"), SCHEMA_YAML, "utf8");
  return root;
}

beforeEach(async () => {
  vi.resetModules();
  savedEnv.clear();
  for (const key of ENV_KEYS) savedEnv.set(key, process.env[key]);
  projectRoot = await makeProject();
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = auditDbPath;
  process.env.KTX_INTERNAL_TOKEN = INTERNAL_TOKEN;
  delete process.env.LUCY_ENABLE_INSTRUCTIONS_INJECTION;
  delete process.env.LUCY_CONTEXT_ADOPTION_INSTRUCTIONS;
});

afterEach(async () => {
  for (const key of ENV_KEYS) {
    const value = savedEnv.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(projectRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

async function startProxy(
  upstreamHandler: (req: IncomingMessage, res: import("node:http").ServerResponse) => Promise<void> | void
): Promise<{ upstream: Server; server: Server; proxyPort: number }> {
  const upstream = createServer(upstreamHandler);
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const upstreamPort = (upstream.address() as AddressInfo).port;
  process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
  process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);
  const { buildProxy } = await import("../proxy/mcp-proxy");
  const { server, host } = buildProxy();
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  const proxyPort = (server.address() as AddressInfo).port;
  return { upstream, server, proxyPort };
}

async function closeAll(upstream: Server, server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
}

function okUpstream(id: string) {
  return async (req: IncomingMessage, res: import("node:http").ServerResponse) => {
    await readRequestBody(req);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2024-11-05",
        serverInfo: { name: "ktx", version: "0.12.0" },
        capabilities: { tools: {} },
        instructions: ""
      }
    }));
  };
}

function initializeRequest(id: string): string {
  return JSON.stringify({
    jsonrpc: "2.0",
    id,
    method: "initialize",
    params: { clientInfo: { name: "test-client", version: "1.0.0" } }
  });
}

async function postInitialize(port: number, id: string, token: string): Promise<Response> {
  return fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: initializeRequest(id)
  });
}

async function instructionsOf(res: Response): Promise<string> {
  expect(res.status).toBe(200);
  return ((await res.json()) as { result: { instructions: string } }).result.instructions;
}

function identitySectionOf(text: string): string {
  const match = /^## Current Identity\r?\n(?:- Agent:.*\r?\n- Roles:.*)$/m.exec(text);
  if (!match) throw new Error("Current Identity section missing");
  return match[0];
}

async function pollUntil(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("pollUntil timed out");
}

async function waitForAuditRow(requestId: string, timeoutMs = 1500): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const db = new Database(auditDbPath, { readonly: true });
    try {
      const row = db.prepare("SELECT * FROM access_log WHERE request_id = ?").get(requestId) as Record<string, unknown> | undefined;
      if (row) return row;
    } finally {
      db.close();
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`audit row not found for request_id=${requestId}`);
}

// ─── Pure module unit tests ─────────────────────────────────────────────────

describe("REQ-0179 current-identity pure module", () => {
  it("sanitizeIdentityText folds newlines/control chars, trims, escapes backticks and markdown markers", async () => {
    const { sanitizeIdentityText } = await import("../proxy/current-identity");
    expect(sanitizeIdentityText("a\nb\r\nc\td\u0000e\u007Ff")).toBe("a b c d e f");
    expect(sanitizeIdentityText("  padded  ")).toBe("padded");
    expect(sanitizeIdentityText("name `x`")).toBe("name \\`x\\`");
    expect(sanitizeIdentityText("- list item")).toBe("\\- list item");
    expect(sanitizeIdentityText("# heading")).toBe("\\# heading");
    expect(sanitizeIdentityText(undefined)).toBe("");
    expect(sanitizeIdentityText(42)).toBe("");
    // Idempotent: projection + formatting both sanitize without double escaping.
    for (const sample of ["Bad\nName `x`", "- item", "a\\b", "plain"]) {
      const once = sanitizeIdentityText(sample);
      expect(sanitizeIdentityText(once)).toBe(once);
    }
  });

  it("projects named multi-role identity with descriptions, dedupe and code-point order", async () => {
    const { projectCurrentIdentityFromConfig } = await import("../proxy/current-identity");
    const config = {
      users: [{
        id: "named_agent",
        name: NAMED_NAME,
        roles: ["lucy_admin", "data_sales", "lucy_admin"],
        tokens: [{ hash: "SECRET", label: "label", device_name: "laptop" }]
      }],
      roles: {
        lucy_admin: { description: "平台管理员" },
        data_sales: { description: "销售数据角色" }
      }
    };
    const projection = projectCurrentIdentityFromConfig("named_agent", config);
    expect(projection).toEqual({
      displayName: NAMED_NAME,
      agentId: "named_agent",
      roles: [
        { id: "data_sales", description: "销售数据角色" },
        { id: "lucy_admin", description: "平台管理员" }
      ]
    });
    expect(Object.keys(projection).sort()).toEqual(["agentId", "displayName", "roles"]);
    expect(JSON.stringify(projection)).not.toContain("SECRET");
    expect(JSON.stringify(projection)).not.toContain("laptop");
  });

  it("supports role without description, single role and legacy `role` field", async () => {
    const { projectCurrentIdentityFromConfig } = await import("../proxy/current-identity");
    const config = {
      users: [
        { id: "a", name: "A", role: "zeta_role" },
        { id: "b", name: "B", roles: ["no_desc_role"] }
      ],
      roles: {
        zeta_role: { description: "Zeta 角色" },
        no_desc_role: {}
      }
    };
    expect(projectCurrentIdentityFromConfig("a", config)).toEqual({
      displayName: "A",
      agentId: "a",
      roles: [{ id: "zeta_role", description: "Zeta 角色" }]
    });
    expect(projectCurrentIdentityFromConfig("b", config)).toEqual({
      displayName: "B",
      agentId: "b",
      roles: [{ id: "no_desc_role", description: null }]
    });
  });

  it("sorts multiple roles by Unicode code point and dedupes", async () => {
    const { projectCurrentIdentityFromConfig } = await import("../proxy/current-identity");
    const config = {
      users: [{ id: "u", name: "U", roles: ["Zeta", "alpha", "Beta", "alpha"] }],
      roles: {}
    };
    const ids = projectCurrentIdentityFromConfig("u", config).roles.map((role) => role.id);
    // Code point order: uppercase letters (B, Z) precede lowercase (a, ...).
    expect(ids).toEqual(["Beta", "Zeta", "alpha"]);
  });

  it("blank or missing display name falls back to agentId; missing user falls back to userId", async () => {
    const { projectCurrentIdentityFromConfig, fallbackCurrentIdentity } = await import("../proxy/current-identity");
    expect(projectCurrentIdentityFromConfig("agent_x", {
      users: [{ id: "agent_x", name: "   " }],
      roles: {}
    })).toEqual({ displayName: "agent_x", agentId: "agent_x", roles: [] });
    expect(projectCurrentIdentityFromConfig("agent_x", {
      users: [{ id: "agent_x" }],
      roles: {}
    })).toEqual({ displayName: "agent_x", agentId: "agent_x", roles: [] });
    expect(projectCurrentIdentityFromConfig("ghost", { users: [], roles: {} })).toEqual({
      displayName: "ghost",
      agentId: "ghost",
      roles: []
    });
    expect(fallbackCurrentIdentity("ghost")).toEqual({ displayName: "ghost", agentId: "ghost", roles: [] });
  });

  it("fail-soft on conflicting role/roles declarations (no roles) and no role binding", async () => {
    const { projectCurrentIdentityFromConfig } = await import("../proxy/current-identity");
    expect(projectCurrentIdentityFromConfig("c", {
      users: [{ id: "c", name: "C", role: "r1", roles: ["r2"] }],
      roles: { r1: {}, r2: {} }
    }).roles).toEqual([]);
    expect(projectCurrentIdentityFromConfig("d", {
      users: [{ id: "d", name: "D" }],
      roles: {}
    }).roles).toEqual([]);
  });

  it("formats exact Spec §2.1 section with description format, single role, and (none)", async () => {
    const { formatCurrentIdentitySection } = await import("../proxy/current-identity");
    const text = formatCurrentIdentitySection({
      displayName: NAMED_NAME,
      agentId: "named_agent",
      roles: [
        { id: "data_sales", description: "销售数据角色" },
        { id: "lucy_admin", description: "平台管理员" }
      ]
    });
    const lines = text.split("\n");
    expect(lines[0]).toBe("## Current Identity");
    expect(lines[1]).toBe(`- Agent: ${NAMED_NAME} (\`named_agent\`)`);
    expect(lines[2]).toBe("- Roles: 销售数据角色 (data_sales), 平台管理员 (lucy_admin)");
    expect(lines[3]).toContain("directly from this section");
    expect(lines[3]).toContain("snapshot taken at MCP initialize");
    expect(lines[3]).toContain("without calling a tool");
    expect(lines[3]).toContain("decided live by the gateway");

    const withoutDesc = formatCurrentIdentitySection({
      displayName: "F",
      agentId: "fallback_name_agent",
      roles: [{ id: "no_desc_role", description: null }]
    });
    expect(withoutDesc).toContain("- Roles: no_desc_role");

    const none = formatCurrentIdentitySection({ displayName: "N", agentId: "no_role_agent", roles: [] });
    expect(none).toContain("- Roles: (none)");
    expect(none).not.toContain("description");
  });

  it("sanitizes displayName and role description inside the formatted section", async () => {
    const { formatCurrentIdentitySection } = await import("../proxy/current-identity");
    const text = formatCurrentIdentitySection({
      displayName: "Bad\nName `x`",
      agentId: "sanitize_agent",
      roles: [{ id: "sanitize_role", description: "第一行\n第二行 `code`" }]
    });
    expect(text).toContain("- Agent: Bad Name \\`x\\` (`sanitize_agent`)");
    expect(text).toContain("- Roles: 第一行 第二行 \\`code\\` (sanitize_role)");
    // Section remains structurally 4 lines (no injected newlines).
    expect(text.split("\n").length).toBe(4);
  });

  it("injects directly above ## Visible Scope without mutating the input", async () => {
    const { injectCurrentIdentitySection } = await import("../proxy/current-identity");
    const original = [
      "# MCP Gateway Data QA Runtime Instructions",
      "",
      "- rule",
      "",
      "## Visible Scope",
      "",
      "Connections: (none)"
    ].join("\n");
    const snapshot = original;
    const projection = { displayName: NAMED_NAME, agentId: "named_agent", roles: [{ id: "data_sales", description: "销售数据角色" }] };
    const injected = injectCurrentIdentitySection(original, projection);
    expect(original).toBe(snapshot);
    expect(injected).not.toBe(original);
    const identityIdx = injected.indexOf("## Current Identity");
    const scopeIdx = injected.indexOf("## Visible Scope");
    expect(identityIdx).toBeGreaterThan(-1);
    expect(scopeIdx).toBeGreaterThan(identityIdx);
    // Only blank lines separate the section from Visible Scope (no other content between).
    expect(injected.slice(identityIdx, scopeIdx).trimEnd().split("\n").length).toBe(4);
    expect(injected).toContain("- Agent: 报表小助手 (`named_agent`)");
    expect(injected.endsWith("## Visible Scope\n\nConnections: (none)")).toBe(true);
  });

  it("without ## Visible Scope injects after the top title and before the first ## section", async () => {
    const { injectCurrentIdentitySection } = await import("../proxy/current-identity");
    const original = [
      "# MCP Gateway Data QA Runtime Instructions",
      "",
      "## Business Context Adoption",
      "",
      "- [C1a] rule",
      "",
      "## Tool Discovery",
      "",
      "- discover"
    ].join("\n");
    const injected = injectCurrentIdentitySection(original, {
      displayName: "F", agentId: "f", roles: []
    });
    const titleIdx = injected.indexOf("# MCP Gateway Data QA Runtime Instructions");
    const identityIdx = injected.indexOf("## Current Identity");
    const adoptionIdx = injected.indexOf("## Business Context Adoption");
    expect(titleIdx).toBe(0);
    expect(identityIdx).toBeGreaterThan(titleIdx);
    expect(adoptionIdx).toBeGreaterThan(identityIdx);
    expect(injected).toContain("- Roles: (none)");
    expect(injected).toContain("- [C1a] rule");
  });

  it("with only a title injects after the title; with no heading prepends the section", async () => {
    const { injectCurrentIdentitySection } = await import("../proxy/current-identity");
    const projection = { displayName: "X", agentId: "x", roles: [] };
    const titleOnly = injectCurrentIdentitySection("# MCP Gateway Data QA Runtime Instructions\n\n- rule", projection);
    expect(titleOnly).toBe([
      "# MCP Gateway Data QA Runtime Instructions",
      "",
      "## Current Identity",
      "- Agent: X (`x`)",
      "- Roles: (none)",
      titleOnly.split("\n").find((line) => line.includes("directly from this section")),
      "",
      "- rule"
    ].join("\n"));
    const noHeading = injectCurrentIdentitySection("- rule only", projection);
    expect(noHeading.startsWith("## Current Identity")).toBe(true);
    expect(noHeading.endsWith("- rule only")).toBe(true);
  });

  it("role ids like lucy_admin / data_sales survive when injection runs after tool-name filtering", async () => {
    const mcp = await import("../proxy/mcp-proxy");
    const { injectCurrentIdentitySection } = await import("../proxy/current-identity");
    const raw = "Call `lucy_query` then check `lucy_admin` and `data_sales`.\n\n## Visible Scope\n- none";
    const filtered = mcp.filterInstructionToolReferences(raw, new Set(["lucy_query"]), "legacy");
    expect(filtered).toContain("a tool listed in tools/list");
    const injected = injectCurrentIdentitySection(filtered, {
      displayName: NAMED_NAME,
      agentId: "named_agent",
      roles: [
        { id: "data_sales", description: "销售数据角色" },
        { id: "lucy_admin", description: "平台管理员" }
      ]
    });
    expect(injected).toContain("- Roles: 销售数据角色 (data_sales), 平台管理员 (lucy_admin)");
    expect(injected).not.toContain("a tool listed in tools/list (lucy_admin)");
  });
});

// ─── Committed snapshot + initialize integration ─────────────────────────────

describe("REQ-0179 committed identity snapshot and initialize paths", () => {
  it("getCommittedCurrentIdentity returns null before commit and reads committed agentIndex + roles after", async () => {
    const acl = await import("../proxy/acl");
    acl.resetEffectivePolicyForTests();
    expect(acl.getCommittedCurrentIdentity("named_agent")).toBeNull();
    await acl.commitEffectivePolicy();
    expect(acl.getCommittedCurrentIdentity("named_agent")).toEqual({
      displayName: NAMED_NAME,
      agentId: "named_agent",
      roles: [
        { id: "data_sales", description: "销售数据角色" },
        { id: "lucy_admin", description: "平台管理员" }
      ]
    });
    expect(acl.getCommittedCurrentIdentity("does_not_exist")).toBeNull();
  });

  it("SC-01/02/07/08: interactive full instructions carry Current Identity before Visible Scope; main path still works", async () => {
    const { upstream, server, proxyPort } = await startProxy(okUpstream("req0179-full"));
    try {
      const text = await instructionsOf(await postInitialize(proxyPort, "req0179-full", TOKEN_NAMED));
      expect(text).toMatch(/^# MCP Gateway Data QA Runtime Instructions/m);
      expect(text).toContain("## Visible Scope");
      expect(identitySectionOf(text)).toBe([
        "## Current Identity",
        `- Agent: ${NAMED_NAME} (\`named_agent\`)`,
        "- Roles: 销售数据角色 (data_sales), 平台管理员 (lucy_admin)"
      ].join("\n"));
      expect(text.indexOf("## Current Identity")).toBeLessThan(text.indexOf("## Visible Scope"));
      // Role ids are not rewritten as unlisted tools.
      expect(text).toContain("销售数据角色 (data_sales)");
      expect(text).toContain("平台管理员 (lucy_admin)");
      // SC-07: no sensitive material / site roles.
      expect(text).not.toContain(TOKEN_NAMED);
      expect(text).not.toContain(tokenHash(TOKEN_NAMED));
      expect(text).not.toContain(tokenHash(TOKEN_NAMED).slice(0, 19));
      expect(text).not.toContain("secret-token-label-named");
      expect(text).not.toContain("secret-laptop-named");
      expect(identitySectionOf(text)).not.toContain("WebUI");
      expect(identitySectionOf(text)).not.toContain("站点");
      // SC-08: main data path (catalog) still succeeds after the handshake.
      const catalog = await fetch(`http://127.0.0.1:${proxyPort}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN_NAMED}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: "req0179-catalog", method: "tools/call", params: { name: "lucy_catalog", arguments: {} } })
      });
      expect(catalog.status).toBe(200);
      expect(await catalog.text()).toContain("superstore_orders");
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("SC-03: agent without role binding shows Roles: (none); blank name falls back to agentId; description-less role prints id only", async () => {
    const { upstream, server, proxyPort } = await startProxy(okUpstream("req0179-shapes"));
    try {
      const noRole = await instructionsOf(await postInitialize(proxyPort, "req0179-no-role", TOKEN_NO_ROLE));
      expect(identitySectionOf(noRole)).toBe([
        "## Current Identity",
        "- Agent: 无角色助手 (`no_role_agent`)",
        "- Roles: (none)"
      ].join("\n"));

      const blankName = await instructionsOf(await postInitialize(proxyPort, "req0179-blank-name", TOKEN_FALLBACK_NAME));
      expect(identitySectionOf(blankName)).toBe([
        "## Current Identity",
        "- Agent: fallback_name_agent (`fallback_name_agent`)",
        "- Roles: no_desc_role"
      ].join("\n"));

      const sanitized = await instructionsOf(await postInitialize(proxyPort, "req0179-sanitize", TOKEN_SANITIZE));
      expect(identitySectionOf(sanitized)).toBe([
        "## Current Identity",
        "- Agent: Bad Name \\`x\\` (`sanitize_agent`)",
        "- Roles: 第一行 第二行 \\`code\\` (sanitize_role)"
      ].join("\n"));
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("SC-04/09/11: basic fallback (capacity full) keeps the exact same identity section as the full path and does not touch dynamic work", async () => {
    const { upstream, server, proxyPort } = await startProxy(okUpstream("req0179-basic"));
    const mcp = await import("../proxy/mcp-proxy");
    try {
      const full = await instructionsOf(await postInitialize(proxyPort, "req0179-basic-full", TOKEN_NAMED));
      mcp.instructionsDecisionTestHooks.capacity = 0;
      let policyReads = 0;
      mcp.instructionsDecisionTestHooks.policyReads = async () => { policyReads += 1; };
      const basic = await instructionsOf(await postInitialize(proxyPort, "req0179-basic-cap", TOKEN_NAMED));
      expect(basic).toContain("## Tool Discovery");
      expect(basic).not.toContain("## Visible Scope");
      expect(identitySectionOf(basic)).toBe(identitySectionOf(full));
      // Identity assembly must not consume a dynamic-work slot or run policy reads on the fallback.
      expect(mcp.instructionsWorkActiveCount()).toBe(0);
      expect(policyReads).toBe(0);
      expect((await waitForAuditRow("req0179-basic-cap"))["error_detail"]).toBe("instructions_basic:capacity_full");
      // buildBasicInstructions remains the identity-free process-level prebuilt cache.
      const cached = mcp.buildBasicInstructions();
      expect(cached).toBe(mcp.buildBasicInstructions());
      expect(cached).not.toContain("## Current Identity");
      expect(mcp.instructionsWorkActiveCount()).toBe(0);
    } finally {
      mcp.instructionsDecisionTestHooks.capacity = undefined;
      mcp.instructionsDecisionTestHooks.policyReads = undefined;
      mcp.instructionsDecisionTestHooks.deadlineMs = undefined;
      mcp.instructionsDecisionTestHooks.beforeBuild = undefined;
      await closeAll(upstream, server);
    }
  });

  it("SC-04/09/11: basic fallback on deadline and build failure carries the same identity section", async () => {
    const { upstream, server, proxyPort } = await startProxy(okUpstream("req0179-basic-reasons"));
    const mcp = await import("../proxy/mcp-proxy");
    try {
      const full = await instructionsOf(await postInitialize(proxyPort, "req0179-reasons-full", TOKEN_NAMED));
      const expected = identitySectionOf(full);

      mcp.instructionsDecisionTestHooks.deadlineMs = 150;
      let release!: () => void;
      mcp.instructionsDecisionTestHooks.beforeBuild = () => new Promise<void>((resolve) => { release = resolve; });
      const deadlineText = await instructionsOf(await postInitialize(proxyPort, "req0179-basic-deadline", TOKEN_NAMED));
      expect(identitySectionOf(deadlineText)).toBe(expected);
      expect((await waitForAuditRow("req0179-basic-deadline"))["error_detail"]).toBe("instructions_basic:deadline");
      release();
      await pollUntil(() => mcp.instructionsWorkActiveCount() === 0);
      mcp.instructionsDecisionTestHooks.deadlineMs = undefined;

      mcp.instructionsDecisionTestHooks.beforeBuild = async () => { throw new Error("req0179-build-fail"); };
      const failedText = await instructionsOf(await postInitialize(proxyPort, "req0179-basic-failed", TOKEN_NAMED));
      expect(identitySectionOf(failedText)).toBe(expected);
      expect((await waitForAuditRow("req0179-basic-failed"))["error_detail"]).toBe("instructions_basic:build_failed");
    } finally {
      mcp.instructionsDecisionTestHooks.deadlineMs = undefined;
      mcp.instructionsDecisionTestHooks.beforeBuild = undefined;
      await closeAll(upstream, server);
    }
  });

  it("SC-05/11: integration static path carries the same identity section and unified top title", async () => {
    const { upstream, server, proxyPort } = await startProxy(okUpstream("req0179-integration"));
    try {
      const integrationText = await instructionsOf(await postInitialize(proxyPort, "req0179-integration", TOKEN_INTEGRATION));
      expect(integrationText.startsWith("# MCP Gateway Data QA Runtime Instructions\n")).toBe(true);
      expect(identitySectionOf(integrationText)).toBe([
        "## Current Identity",
        "- Agent: 集成同步助手 (`integration_agent`)",
        "- Roles: 销售数据角色 (data_sales)"
      ].join("\n"));
      expect(integrationText).toContain("## Tool Discovery");
      expect(integrationText).not.toContain("## Visible Scope");
      // Identity anchor sits after the title and before the first ## section.
      const titleIdx = integrationText.indexOf("# MCP Gateway Data QA Runtime Instructions");
      const identityIdx = integrationText.indexOf("## Current Identity");
      const discoveryIdx = integrationText.indexOf("## Tool Discovery");
      expect(titleIdx).toBe(0);
      expect(identityIdx).toBeGreaterThan(titleIdx);
      expect(discoveryIdx).toBeGreaterThan(identityIdx);
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("SC-11: interactive full, interactive basic and integration paths expose equal identity fields for the same agent", async () => {
    const { upstream, server, proxyPort } = await startProxy(okUpstream("req0179-equal"));
    // integration_agent only used for integration; compare the same feed via its own tokens.
    // For cross-path equality we compare the identity projection built from the same committed config.
    try {
      const acl = await import("../proxy/acl");
      const { injectCurrentIdentitySection } = await import("../proxy/current-identity");
      const mcp = await import("../proxy/mcp-proxy");
      const named = await instructionsOf(await postInitialize(proxyPort, "req0179-eq-full", TOKEN_NAMED));
      const projection = acl.getCommittedCurrentIdentity("named_agent");
      expect(projection).not.toBeNull();
      const basicFromId = injectCurrentIdentitySection(
        mcp.filterInstructionToolReferences(mcp.buildBasicInstructions(), new Set(["lucy_catalog", "lucy_read_source", "lucy_query"])),
        projection!
      );
      expect(identitySectionOf(basicFromId)).toBe(identitySectionOf(named));
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("SC-06: LUCY_ENABLE_INSTRUCTIONS_INJECTION=false emits no Current Identity section and no half section", async () => {
    process.env.LUCY_ENABLE_INSTRUCTIONS_INJECTION = "false";
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      await readRequestBody(req);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: "req0179-killswitch",
        result: {
          protocolVersion: "2024-11-05",
          serverInfo: { name: "ktx", version: "0.12.0" },
          capabilities: { tools: {} },
          instructions: "UPSTREAM_ONLY_INSTRUCTIONS"
        }
      }));
    });
    try {
      const res = await postInitialize(proxyPort, "req0179-killswitch", TOKEN_NAMED);
      const text = await instructionsOf(res);
      expect(text).toBe("UPSTREAM_ONLY_INSTRUCTIONS");
      expect(text).not.toContain("## Current Identity");
      expect(text).not.toContain("- Agent:");
      expect(text).not.toContain("- Roles:");
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("SC-12/13: role change is reflected on the next handshake; revocation during handshake withholds identity card", async () => {
    const { upstream, server, proxyPort } = await startProxy(okUpstream("req0179-lifecycle"));
    const acl = await import("../proxy/acl");
    const identity = await import("../proxy/identity");
    const mcp = await import("../proxy/mcp-proxy");
    const barrier = await import("../proxy/authorization-barrier");
    try {
      const before = await instructionsOf(await postInitialize(proxyPort, "req0179-life-before", TOKEN_NAMED));
      expect(identitySectionOf(before)).toContain("平台管理员 (lucy_admin)");

      // Role change: named_agent loses lucy_admin, keeps data_sales.
      await writeFile(
        path.join(projectRoot, "webui", "config", "access.yaml"),
        accessYaml().replace("    roles: [lucy_admin, data_sales]", "    roles: [data_sales]"),
        "utf8"
      );
      identity.invalidateAccessConfigCache();
      acl.resetEffectivePolicyForTests();
      const after = await instructionsOf(await postInitialize(proxyPort, "req0179-life-after", TOKEN_NAMED));
      expect(identitySectionOf(after)).toBe([
        "## Current Identity",
        `- Agent: ${NAMED_NAME} (\`named_agent\`)`,
        "- Roles: 销售数据角色 (data_sales)"
      ].join("\n"));
      const afterAudit = await waitForAuditRow("req0179-life-after");
      expect(afterAudit["outcome"]).toBe("ok");

      // Revocation during the dynamic build: no stale identity card is written.
      mcp.instructionsDecisionTestHooks.beforeBuild = async () => {
        await barrier.narrowAuthorization({ kind: "subjects", agentIds: ["named_agent"], tokenHashes: [] });
      };
      const revokedRes = await postInitialize(proxyPort, "req0179-life-revoked", TOKEN_NAMED);
      const revokedBody = await revokedRes.text();
      expect(revokedRes.status).toBe(403);
      expect(revokedBody).toContain("authorization_revoked");
      expect(revokedBody).not.toContain("## Current Identity");
      expect(revokedBody).not.toContain(NAMED_NAME);
      await pollUntil(() => mcp.instructionsWorkActiveCount() === 0);
      mcp.instructionsDecisionTestHooks.beforeBuild = undefined;

      // A fresh legitimate handshake after revocation still works and carries identity.
      const fresh = await instructionsOf(await postInitialize(proxyPort, "req0179-life-fresh", TOKEN_NAMED));
      expect(identitySectionOf(fresh)).toContain("- Roles: 销售数据角色 (data_sales)");
    } finally {
      mcp.instructionsDecisionTestHooks.beforeBuild = undefined;
      await closeAll(upstream, server);
    }
  });

  it("SC-13: integration static path withholds identity card when authorization is revoked mid-handshake", async () => {
    const barrier = await import("../proxy/authorization-barrier");
    let narrowed = false;
    const { upstream, server, proxyPort } = await startProxy(async (req, res) => {
      await readRequestBody(req);
      if (!narrowed) {
        narrowed = true;
        await barrier.narrowAuthorization({ kind: "subjects", agentIds: ["integration_agent"], tokenHashes: [] });
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        jsonrpc: "2.0",
        id: "req0179-integration-revoked",
        result: {
          protocolVersion: "2024-11-05",
          serverInfo: { name: "ktx", version: "0.12.0" },
          capabilities: { tools: {} },
          instructions: ""
        }
      }));
    });
    try {
      const res = await postInitialize(proxyPort, "req0179-integration-revoked", TOKEN_INTEGRATION);
      const body = await res.text();
      expect([200, 403]).toContain(res.status);
      expect(body).not.toContain("## Current Identity");
      expect(body).not.toContain("集成同步助手");
      expect(body).not.toContain("data_sales");
    } finally {
      await closeAll(upstream, server);
    }
  });

  it("SC-15: branding.yaml changes leave the top title and Current Identity anchor/fields unchanged across paths", async () => {
    const { upstream, server, proxyPort } = await startProxy(okUpstream("req0179-branding"));
    const mcp = await import("../proxy/mcp-proxy");
    try {
      const brandPath = path.join(projectRoot, "webui", "config", "branding.yaml");
      await writeFile(brandPath, "productTitle: 品牌甲\n", "utf8");
      const fullA = await instructionsOf(await postInitialize(proxyPort, "req0179-brand-full-a", TOKEN_NAMED));
      mcp.instructionsDecisionTestHooks.capacity = 0;
      const basicA = await instructionsOf(await postInitialize(proxyPort, "req0179-brand-basic-a", TOKEN_NAMED));
      mcp.instructionsDecisionTestHooks.capacity = undefined;
      const integrationA = await instructionsOf(await postInitialize(proxyPort, "req0179-brand-int-a", TOKEN_INTEGRATION));

      await writeFile(brandPath, "productTitle: 品牌乙 Different Brand\n", "utf8");
      const fullB = await instructionsOf(await postInitialize(proxyPort, "req0179-brand-full-b", TOKEN_NAMED));
      mcp.instructionsDecisionTestHooks.capacity = 0;
      const basicB = await instructionsOf(await postInitialize(proxyPort, "req0179-brand-basic-b", TOKEN_NAMED));
      mcp.instructionsDecisionTestHooks.capacity = undefined;
      const integrationB = await instructionsOf(await postInitialize(proxyPort, "req0179-brand-int-b", TOKEN_INTEGRATION));

      for (const text of [fullA, fullB, basicA, basicB, integrationA, integrationB]) {
        expect(text).toMatch(/^# MCP Gateway Data QA Runtime Instructions/m);
        expect(text).toContain("## Current Identity");
        expect(text).not.toContain("Project Lucy");
      }
      expect(identitySectionOf(fullB)).toBe(identitySectionOf(fullA));
      expect(identitySectionOf(basicB)).toBe(identitySectionOf(basicA));
      expect(identitySectionOf(integrationB)).toBe(identitySectionOf(integrationA));
      expect(identitySectionOf(fullA)).toBe(identitySectionOf(basicA));
      expect(fullA.indexOf("## Current Identity")).toBeLessThan(fullA.indexOf("## Visible Scope"));
    } finally {
      mcp.instructionsDecisionTestHooks.capacity = undefined;
      await closeAll(upstream, server);
    }
  });
});
