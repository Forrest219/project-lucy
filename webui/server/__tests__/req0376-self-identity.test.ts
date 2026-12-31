import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// REQ-0376 — self_identity_get: SC-01 .. SC-12 coverage.

const TOKEN_A1 = "req0376-agent-a1-token";
const TOKEN_A2 = "req0376-agent-a2-token";
const TOKEN_B = "req0376-agent-b-token";
const TOKEN_C = "req0376-agent-c-token";
const TOKEN_CONN = "req0376-agent-conn-token";
const TOKEN_VIEW = "req0376-agent-view-token";
const TOKEN_INTEGRATION = "req0376-agent-integration-token";
const TOKEN_LEGACY = "req0376-agent-legacy-token";
const TOKEN_LEGACY_NO_SELF = "req0376-agent-legacy-no-self-token";
const TOKEN_LEGACY_WILDCARD = "req0376-agent-legacy-wildcard-token";
const TOKEN_DIRECT_ONLY = "req0376-agent-direct-only-token";
const TOKEN_DUP = "req0376-agent-dup-token";
const TOKEN_SAME_RECORD = "req0376-agent-same-record-token";
const TOKEN_EXPIRED = "req0376-agent-expired-token";
const INTERNAL_TOKEN = "req0376-internal-token";

function tokenHash(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

const KTX_YAML = `connections:
  sales_db:
    driver: mysql
    enabled_tables:
      - sales.collections
      - sales.views_only
      - sales.hidden_table
`;

const SCHEMA_YAML = `tables:
  collections:
    table: sales.collections
    columns:
      - name: region
  views_only:
    table: sales.views_only
    columns:
      - name: region
  hidden_table:
    table: sales.hidden_table
    columns:
      - name: region
`;

const INSTRUCTIONS_FIXTURE = `# 服务端数据问答基础指导（Fallback）

## 基础规则

- fallback fixture
`;

function accessYaml(): string {
  return `roles:
  r_sales:
    description: 销售分析
    permission_model_version: 2
    allow:
      connections: [sales_db]
      tableSelectors:
        - connection: sales_db
          schema: sales
          names: [collections]
          row_access: scoped
          row_policy:
            predicates:
              - field: region
                op: eq
                value: East
      tools: [lucy_catalog, lucy_query, lucy_read_source, self_identity_get]
  r_view:
    description: 仅可见角色
    permission_model_version: 2
    allow:
      connections: [sales_db]
      tableSelectors:
        - connection: sales_db
          schema: sales
          names: [views_only]
          row_access: all
      tools: [lucy_catalog, lucy_read_source, self_identity_get]
  r_self_only:
    description: 无目录权限
    permission_model_version: 2
    allow:
      tools: [self_identity_get]
  r_no_self:
    description: 不可自查
    permission_model_version: 2
    allow:
      connections: [sales_db]
      tableSelectors:
        - connection: sales_db
          schema: sales
          names: [collections]
          row_access: all
      tools: [lucy_catalog, lucy_query]
  r_conn_only:
    description: 仅连接列表
    permission_model_version: 2
    allow:
      connections: [sales_db]
      tools: [connection_list, self_identity_get]
users:
  - id: agent_a
    name: 分析员甲
    enabled: true
    roles: [r_view, r_sales]
    tokens:
      - hash: "${tokenHash(TOKEN_A1)}"
        label: 办公电脑
        created: "2026-12-01"
        expires_at: "2027-02-02T08:00:00Z"
      - hash: "${tokenHash(TOKEN_A2)}"
        label: 第二设备
        created: "2026-11-15T08:00:00+08:00"
        expires_at: null
  - id: agent_b
    name: 无自查助手
    enabled: true
    roles: [r_no_self]
    tokens:
      - hash: "${tokenHash(TOKEN_B)}"
        label: 办公电脑
        created: "2026-12-01T08:00:00Z"
        expires_at: "2027-02-02T08:00:00Z"
  - id: agent_c
    name: 无目录助手
    enabled: true
    roles: [r_self_only]
    tokens:
      - hash: "${tokenHash(TOKEN_C)}"
        label: 无目录设备
        created: "2026-12-02"
        expires_at: "2027-02-02T08:00:00Z"
  - id: agent_conn
    name: 仅连接助手
    enabled: true
    roles: [r_conn_only]
    tokens:
      - hash: "${tokenHash(TOKEN_CONN)}"
        label: 连接设备
        created: "2026-12-02"
        expires_at: "2027-02-02T08:00:00Z"
  - id: agent_view
    name: 仅可见助手
    enabled: true
    roles: [r_view]
    tokens:
      - hash: "${tokenHash(TOKEN_VIEW)}"
        label: 只读设备
        created: "2026-12-02"
        expires_at: "2027-02-02T08:00:00Z"
  - id: agent_integration
    name: 集成同步助手
    enabled: true
    workloadClass: integration
    roles: [r_sales]
    tokens:
      - hash: "${tokenHash(TOKEN_INTEGRATION)}"
        label: 集成设备
        created: "2026-12-02"
        expires_at: "2027-02-02T08:00:00Z"
  - id: agent_legacy
    name: 旧式直配助手
    enabled: true
    tokens:
      - hash: "${tokenHash(TOKEN_LEGACY)}"
        label: 旧式设备
        created: "2026-12-02"
        expires_at: "2027-02-02T08:00:00Z"
    allow:
      tables:
        - sales.collections
      tools:
        - lucy_catalog
        - lucy_query
        - self_identity_get
  - id: agent_legacy_no_self
    name: 旧式无自查助手
    enabled: true
    tokens:
      - hash: "${tokenHash(TOKEN_LEGACY_NO_SELF)}"
        label: 旧式无自查设备
        created: "2026-12-02"
        expires_at: "2027-02-02T08:00:00Z"
    allow:
      tables:
        - sales.collections
      tools:
        - lucy_catalog
        - lucy_query
  - id: agent_legacy_wildcard
    name: 旧式通配助手
    enabled: true
    tokens:
      - hash: "${tokenHash(TOKEN_LEGACY_WILDCARD)}"
        label: 旧式通配设备
        created: "2026-12-02"
        expires_at: "2027-02-02T08:00:00Z"
    allow:
      tables:
        - sales.collections
      tools: ["*"]
  - id: agent_direct_only
    name: 角色外直配助手
    enabled: true
    roles: [r_no_self]
    tokens:
      - hash: "${tokenHash(TOKEN_DIRECT_ONLY)}"
        label: 直配设备
        created: "2026-12-02"
        expires_at: "2027-02-02T08:00:00Z"
    allow:
      tables:
        - sales.collections
      tools:
        - self_identity_get
  - id: dup_one
    name: 重复凭据一
    enabled: true
    roles: [r_self_only]
    tokens:
      - hash: "${tokenHash(TOKEN_DUP)}"
        label: 重复设备一
        created: "2026-12-02"
  - id: dup_two
    name: 重复凭据二
    enabled: true
    roles: [r_self_only]
    tokens:
      - hash: "${tokenHash(TOKEN_DUP)}"
        label: 重复设备二
        created: "2026-12-02"
  - id: agent_same_record
    name: 同记录多表示
    enabled: true
    roles: [r_self_only]
    tokens:
      - hash: "${tokenHash(TOKEN_SAME_RECORD)}"
        value: "${TOKEN_SAME_RECORD}"
        label: 同记录设备
        created: "2026-12-02"
  - id: agent_expired
    name: 过期助手
    enabled: true
    roles: [r_self_only]
    tokens:
      - hash: "${tokenHash(TOKEN_EXPIRED)}"
        label: 过期设备
        created: "2026-12-02"
        expires_at: "2020-01-01"
  - id: agent_secret_label
    name: "Synthetic Agent Name"
    enabled: true
    roles: [r_self_only]
    tokens:
      - hash: "${tokenHash("req0376-secret-label-token")}"
        label: "${["Bearer", "synthetic-secret-value"].join(" ")}"
        created: "2026-12-02"
defaults:
  deny_tools: []
`;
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
  "LUCY_CONTEXT_ADOPTION_INSTRUCTIONS",
  "LUCY_QUERY_DEFAULT_LIMIT",
  "LUCY_QUERY_MAX_LIMIT",
  "LUCY_QUERY_INTEGRATION_MAX_LIMIT"
] as const;

async function makeProject(yaml = accessYaml()): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "req0376-self-identity-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "sales_db", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(root, "webui", "config", "access.yaml"), yaml, "utf8");
  await writeFile(path.join(root, "webui", "config", "data-qa-instructions.md"), INSTRUCTIONS_FIXTURE, "utf8");
  await writeFile(path.join(root, "semantic-layer", "sales_db", "_schema", "sales.yaml"), SCHEMA_YAML, "utf8");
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
  delete process.env.LUCY_QUERY_DEFAULT_LIMIT;
  delete process.env.LUCY_QUERY_MAX_LIMIT;
  delete process.env.LUCY_QUERY_INTEGRATION_MAX_LIMIT;
  const paths = await import("../paths");
  paths.invalidateContentPathsCache();
  await paths.loadContentPaths();
  const faults = await import("../proxy/audit-test-faults");
  faults.resetAuditTestFaultsForTests();
});

afterEach(async () => {
  const faults = await import("../proxy/audit-test-faults");
  faults.resetAuditTestFaultsForTests();
  for (const key of ENV_KEYS) {
    const value = savedEnv.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(projectRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

interface ProxyHarness {
  upstream: Server;
  server: Server;
  port: number;
  upstreamBodies: string[];
  close: () => Promise<void>;
}

async function startProxy(): Promise<ProxyHarness> {
  const upstreamBodies: string[] = [];
  const upstream = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const body = await readRequestBody(req);
    upstreamBodies.push(body);
    let id: string | number = 1;
    try {
      const parsed = JSON.parse(body) as { id?: string | number };
      id = parsed.id ?? 1;
    } catch { /* keep */ }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2024-11-05",
        serverInfo: { name: "ktx", version: "0.12.0" },
        capabilities: { tools: {} },
        instructions: "",
        tools: []
      }
    }));
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
  process.env.LUCY_PROXY_UPSTREAM_PORT = String((upstream.address() as AddressInfo).port);
  const { buildProxy } = await import("../proxy/mcp-proxy");
  const { server, host } = buildProxy();
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    upstream,
    server,
    port,
    upstreamBodies,
    close: async () => {
      server.closeAllConnections?.();
      upstream.closeAllConnections?.();
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await new Promise<void>((resolve, reject) => upstream.close((err) => err ? reject(err) : resolve()));
    }
  };
}

async function callTool(
  port: number,
  token: string,
  id: string,
  name: string,
  args: unknown,
  extraHeaders: Record<string, string> = {}
): Promise<Response> {
  const params: Record<string, unknown> = { name };
  if (args !== undefined) params.arguments = args;
  return fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      ...extraHeaders
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params })
  });
}

async function listTools(port: number, token: string, profile?: "canonical" | "legacy"): Promise<{ status: number; tools: Array<{ name: string; description?: string }> }> {
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      ...(profile ? { "x-mcp-tool-profile": profile } : {})
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: "list", method: "tools/list", params: {} })
  });
  if (res.status !== 200) return { status: res.status, tools: [] };
  const body = await res.json() as { result?: { tools?: Array<{ name: string; description?: string }> } };
  return { status: res.status, tools: body.result?.tools ?? [] };
}

interface ToolCallBody {
  result?: {
    isError?: boolean;
    content?: Array<{ type?: string; text?: string }>;
    structuredContent?: Record<string, unknown>;
    data?: Record<string, unknown>;
  };
  error?: { code?: number; message?: string; data?: Record<string, unknown> };
}

async function pollUntil(predicate: () => boolean | Promise<boolean>, timeoutMs = 2500): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error("pollUntil timed out");
}

async function waitForAuditRow(requestId: string, timeoutMs = 2500): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await readFile(auditDbPath, "utf8").catch(() => null)) {
      const db = new Database(auditDbPath, { readonly: true });
      try {
        const row = db.prepare("SELECT * FROM access_log WHERE request_id = ?").get(requestId) as Record<string, unknown> | undefined;
        if (row) return row;
      } finally {
        db.close();
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`audit row not found for request_id=${requestId}`);
}

async function waitForStopPoint(detail: string, timeoutMs = 3000): Promise<void> {
  await pollUntil(async () => {
    const faults = await import("../proxy/audit-test-faults");
    return faults.readAuditTestFaultState().events.some((event) =>
      event.kind === "stop_point" && event.detail === detail
    );
  }, timeoutMs);
}

async function rewriteAccessYaml(mutate: (yaml: string) => string): Promise<void> {
  const file = path.join(projectRoot, "webui", "config", "access.yaml");
  const current = await readFile(file, "utf8");
  await writeFile(file, mutate(current), "utf8");
  const identity = await import("../proxy/identity");
  identity.invalidateAccessConfigCache();
}

// ─── Pure module unit tests ─────────────────────────────────────────────────

describe("REQ-0376 self-identity pure projection", () => {
  it("accepts only omitted arguments or an empty plain object", async () => {
    const { isSelfIdentityEmptyArgs } = await import("../proxy/self-identity");
    expect(isSelfIdentityEmptyArgs(undefined)).toBe(true);
    expect(isSelfIdentityEmptyArgs({})).toBe(true);
    for (const bad of [null, [], "x", 1, true, { question: "" }, { followUp: false }, { follow_up: true }, { agent_id: "a" }]) {
      expect(isSelfIdentityEmptyArgs(bad)).toBe(false);
    }
  });

  it("instance_label uses only valid branding override, never the default", async () => {
    const { resolveSelfIdentityInstanceLabel } = await import("../proxy/self-identity");
    const config = { version: "1", productName: "Lucy", productTitle: "", tagline: "", brandSlug: "", logo: null };
    expect(resolveSelfIdentityInstanceLabel(null)).toBeNull();
    expect(resolveSelfIdentityInstanceLabel({ status: "missing", config })).toBeNull();
    expect(resolveSelfIdentityInstanceLabel({ status: "valid_empty", config })).toBeNull();
    expect(resolveSelfIdentityInstanceLabel({ status: "corrupted", config })).toBeNull();
    expect(resolveSelfIdentityInstanceLabel({ status: "unreadable", config })).toBeNull();
    expect(resolveSelfIdentityInstanceLabel({
      status: "valid_override",
      config: { ...config, productTitle: "销售分析演示环境" }
    })).toBe("销售分析演示环境");
    expect(resolveSelfIdentityInstanceLabel({
      status: "valid_override",
      config: { ...config, productName: "销售分析" }
    })).toBe("销售分析");
    expect(resolveSelfIdentityInstanceLabel({
      status: "valid_override",
      config: { ...config, productTitle: ["Bearer", "synthetic-secret-token"].join(" ") }
    })).toBeNull();
  });

  it("parses created date/time mutual exclusivity and UTC normalization", async () => {
    const { parseSelfIdentityCreated } = await import("../proxy/self-identity");
    expect(parseSelfIdentityCreated("2026-12-01")).toEqual({ created_at: null, created_date: "2026-12-01" });
    expect(parseSelfIdentityCreated("2026-13-01")).toEqual({ created_at: null, created_date: null });
    expect(parseSelfIdentityCreated("2026-12-01T08:00:00+08:00")).toEqual({
      created_at: "2026-12-01T00:00:00Z",
      created_date: null
    });
    expect(parseSelfIdentityCreated("2026-12-01T08:00:00")).toEqual({ created_at: null, created_date: null });
    expect(parseSelfIdentityCreated("")).toEqual({ created_at: null, created_date: null });
    expect(parseSelfIdentityCreated(null)).toEqual({ created_at: null, created_date: null });
  });

  it("parses expiry states with token-expiry alignment", async () => {
    const { parseSelfIdentityExpiry, buildSelfIdentityProjection } = await import("../proxy/self-identity");
    expect(parseSelfIdentityExpiry(false, null)).toEqual({ state: "unknown" });
    expect(parseSelfIdentityExpiry(true, null)).toEqual({ state: "no_expiry" });
    expect(parseSelfIdentityExpiry(true, "")).toEqual({ state: "no_expiry" });
    expect(parseSelfIdentityExpiry(true, "never")).toEqual({ state: "no_expiry" });
    expect(parseSelfIdentityExpiry(true, "2026-13-01")).toEqual({ state: "invalid" });
    expect(parseSelfIdentityExpiry(true, "not-a-date")).toEqual({ state: "invalid" });
    expect(parseSelfIdentityExpiry(true, "2027-01-02")).toEqual({
      state: "dated",
      deadlineMs: Date.parse("2027-01-02T23:59:59.999Z")
    });
    // ceil((deadline - as_of) / 1000)
    const asOfMs = Date.parse("2027-01-02T23:59:58.499Z");
    const built = buildSelfIdentityProjection({
      asOfMs,
      instanceLabel: "演示",
      identity: {
        userId: "agent_x",
        tokenLabel: "办公电脑",
        displayName: "分析员",
        credentialMeta: { createdRaw: "2026-12-01", expiresAtRaw: "2027-01-02", recordKey: "agent_x#0:0" }
      },
      roles: [{ id: "r_sales", description: "销售分析" }],
      actions: ["self_identity_get", "data_query_run", "data_catalog_list", "data_catalog_list"],
      scope: { scopeState: "complete", sources: [{ connection: "sales_db", source: "collections", query_access: "allowed", row_scope: "restricted" }] },
      supportRef: "trace_1",
      rowLimit: 1000
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.card.credential.expires_at).toBe("2027-01-02T23:59:59.999Z");
    expect(built.card.credential.remaining_seconds).toBe(2);
    expect(built.card.credential.created_date).toBe("2026-12-01");
    expect(built.card.credential.created_at).toBeNull();
    expect(built.card.credential.token_hint).toBeNull();
    expect(built.card.access.actions).toEqual(["data_catalog_list", "data_query_run", "self_identity_get"]);
    expect(built.card.limits).toEqual({ row_limit: 1000, timeout_ms: null });
    expect(Object.keys(built.card.support_summary).sort()).toEqual(["agent_id", "as_of", "instance_label", "support_ref"]);
    expect(built.card.next_steps).toContain("续期请联系签发方，无需发送密钥。");
    expect(built.card.next_steps.join(" ")).toContain("data_catalog_list");
    expect(JSON.stringify(built.card)).not.toContain("token_hint\":\"");
    expect(built.text).toContain("分析员");
  });

  it("rejects illegal expiry, expired credentials, and secret-like optional text degrades safely", async () => {
    const { buildSelfIdentityProjection } = await import("../proxy/self-identity");
    const base = {
      asOfMs: Date.parse("2026-12-31T08:00:00Z"),
      instanceLabel: null,
      identity: {
        userId: "agent_x",
        tokenLabel: ["Bearer", "synthetic-secret-value"].join(" "),
        displayName: "普通名称",
        credentialMeta: { createdRaw: "2026-12-01", expiresAtRaw: "2027-01-02T08:00:00Z", recordKey: "k" }
      },
      roles: [{ id: "r", description: "contains token=abc123" }],
      actions: [],
      scope: { scopeState: "not_granted" as const, sources: [] },
      supportRef: null,
      rowLimit: null
    };
    const built = buildSelfIdentityProjection(base);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.card.credential.label).toBeNull();
    expect(built.card.agent.display_name).toBe("普通名称");
    expect(built.card.roles[0].description).toBeNull();
    expect(built.card.instance_label).toBeNull();

    const displaySecret = buildSelfIdentityProjection({
      ...base,
      identity: { ...base.identity, displayName: ["Bearer", "synthetic-secret-token"].join(" ") }
    });
    expect(displaySecret.ok).toBe(true);
    if (displaySecret.ok) expect(displaySecret.card.agent.display_name).toBe("agent_x");

    const illegal = buildSelfIdentityProjection({
      ...base,
      identity: { ...base.identity, credentialMeta: { createdRaw: null, expiresAtRaw: "2027-02-31", recordKey: "k" } }
    });
    expect(illegal).toEqual({ ok: false, reason: "invalid_credential" });

    const expired = buildSelfIdentityProjection({
      ...base,
      identity: { ...base.identity, credentialMeta: { createdRaw: null, expiresAtRaw: "2026-12-31T07:59:59Z", recordKey: "k" } }
    });
    expect(expired).toEqual({ ok: false, reason: "expired" });

    const unknown = buildSelfIdentityProjection({
      ...base,
      identity: { ...base.identity, credentialMeta: null }
    });
    expect(unknown.ok).toBe(true);
    if (unknown.ok) {
      expect(unknown.card.credential.expiry_state).toBe("unknown");
      expect(unknown.card.credential.expires_at).toBeNull();
      expect(unknown.card.credential.remaining_seconds).toBeNull();
    }
  });
});

// ─── Compile-time ACL / scope summary / zero implicit grant ─────────────────

describe("REQ-0376 ACL authorization and bounded scope", () => {
  it("registers the single canonical self tool without any alias", async () => {
    const registry = await import("../mcp/tool-registry");
    const entry = registry.TOOL_REGISTRY.find((item) => item.canonicalName === "self_identity_get");
    expect(entry).toMatchObject({
      capabilityId: "cap.self.identity.get",
      title: "当前身份与权限自查",
      domain: "self",
      toolClass: "Meta",
      minLegacyGrant: ["self_identity_get"],
      legacyAliases: [],
      budgetTier: "metadata",
      operationNamespaceId: "op.self.identity.get",
      accessGrade: "browse",
      tableTouching: false
    });
    expect(entry?.description).toContain("仅当前连接，不能找回密钥");
    expect(registry.resolveToolOrAlias("data_identity_get")).toBeUndefined();
    expect(registry.ALLOWED_CANONICAL_PREFIXES).toContain("self_");
    expect(registry.validateToolRegistry(registry.TOOL_REGISTRY)).toEqual({ ok: true, errors: [] });

    const adminTools = await import("../admin/mcp-tools");
    const projected = adminTools.KNOWN_TOOLS.filter((item) => item.name === "self_identity_get");
    expect(projected).toHaveLength(1);
    expect(projected[0]).toMatchObject({
      canonicalName: "self_identity_get",
      capabilityId: "cap.self.identity.get",
      domain: "self",
      legacyAliases: []
    });
    const profile = await import("../mcp/tool-profile");
    const tool = { name: "self_identity_get", description: "x", inputSchema: { type: "object", properties: {}, additionalProperties: false } };
    expect(profile.projectToolsListForProfile([tool], "canonical").map((item) => item.name)).toEqual(["self_identity_get"]);
    expect(profile.projectToolsListForProfile([tool], "legacy").map((item) => item.name)).toEqual(["self_identity_get"]);
  });

  it("template presets / lucy_admin / old-volume ensure never auto-grant self_identity_get", async () => {
    const templates = await import("../admin/role-templates");
    expect(templates.LUCY_ADMIN_TOOLS).not.toContain("self_identity_get");
    for (const [id, template] of Object.entries(templates.ROLE_TEMPLATES)) {
      expect(template.allow?.tools ?? []).not.toContain("self_identity_get");
      expect(templates.expandTemplate(id)?.allow?.tools ?? []).not.toContain("self_identity_get");
    }
    const { ensureLucyAdminFormalRole } = await import("../admin/ensure-system-formal-roles");
    const file = path.join(projectRoot, "webui", "config", "access.yaml");
    await writeFile(file, `roles:
  lucy_admin:
    description: old
    permission_model_version: 2
    allow:
      connections: ["*"]
      source_scope: catalog_bound
      tools: [lucy_catalog, lucy_query]
users: []
defaults:
  deny_tools: []
`, "utf8");
    await ensureLucyAdminFormalRole({ projectRoot });
    const after = await readFile(file, "utf8");
    expect(after).toContain("lucy_catalog");
    expect(after).not.toContain("self_identity_get");
  });

  it("write validation rejects globally denied tools (defaults.deny_tools)", async () => {
    const roles = await import("../admin/roles");
    const denied = roles.validateRoleShape(
      { permission_model_version: 2, allow: { tools: ["self_identity_get"] } },
      { denyTools: ["self_identity_get"] }
    );
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.reason).toContain("globally denied tool");
    const file = path.join(projectRoot, "webui", "config", "access.yaml");
    await writeFile(file, `roles: {}
users: []
defaults:
  deny_tools: [self_identity_get]
`, "utf8");
    const identity = await import("../proxy/identity");
    identity.invalidateAccessConfigCache();
    const normalized = await roles.normalizeRoleForSave(
      "r_try",
      { permission_model_version: 2, allow: { tools: ["self_identity_get"] } }
    );
    expect(normalized.ok).toBe(false);
    if (!normalized.ok) {
      expect(normalized.code).toBe("INVALID_ROLE");
      expect(normalized.message).toContain("self_identity_get");
    }
  });

  it("explicit grant only: role path, legacy direct path, wildcard, degraded and recovery", async () => {
    const acl = await import("../proxy/acl");
    const identityModule = await import("../proxy/identity");
    await acl.commitEffectivePolicy();

    const agentA = "agent_a";
    const agentB = "agent_b";
    const legacy = "agent_legacy";
    const legacyWildcard = "agent_legacy_wildcard";
    const directOnly = "agent_direct_only";
    const legacyNoSelf = "agent_legacy_no_self";

    expect(await acl.allowedToolNames({ userId: agentA, tokenLabel: "t", tokenHashPrefix: "h" }))
      .toContain("self_identity_get");
    expect(await acl.allowedToolNames({ userId: agentB, tokenLabel: "t", tokenHashPrefix: "h" }))
      .not.toContain("self_identity_get");
    expect(await acl.allowedToolNames({ userId: directOnly, tokenLabel: "t", tokenHashPrefix: "h" }))
      .not.toContain("self_identity_get");
    expect(await acl.allowedToolNames({ userId: legacy, tokenLabel: "t", tokenHashPrefix: "h" }))
      .toContain("self_identity_get");
    expect(await acl.allowedToolNames({ userId: legacyNoSelf, tokenLabel: "t", tokenHashPrefix: "h" }))
      .not.toContain("self_identity_get");
    expect(await acl.allowedToolNames({ userId: legacyWildcard, tokenLabel: "t", tokenHashPrefix: "h" }))
      .not.toContain("self_identity_get");

    expect(await acl.checkToolChannelOnly({ userId: agentB, tokenLabel: "t", tokenHashPrefix: "h" }, "self_identity_get"))
      .toEqual({ allowed: false, reason: "tool_forbidden", denialStage: "tool_grant" });
    expect(await acl.check({ userId: agentB, tokenLabel: "t", tokenHashPrefix: "h" }, "self_identity_get", {}))
      .toEqual({ allowed: false, reason: "tool_forbidden", denialStage: "tool_grant" });
    expect(await acl.check({ userId: legacy, tokenLabel: "t", tokenHashPrefix: "h" }, "self_identity_get", {}))
      .toMatchObject({ allowed: true });

    // Access recovery hides discovery and denies direct call.
    const recovery = await import("../access-recovery");
    recovery.setInMemoryRecoveryRequiredSync({ reason: "test" });
    try {
      expect(await acl.allowedToolNames({ userId: agentA, tokenLabel: "t", tokenHashPrefix: "h" }))
        .not.toContain("self_identity_get");
      expect(await acl.checkToolChannelOnly({ userId: agentA, tokenLabel: "t", tokenHashPrefix: "h" }, "self_identity_get"))
        .toEqual({ allowed: false, reason: "policy_degraded_deny" });
      expect(await acl.check({ userId: agentA, tokenLabel: "t", tokenHashPrefix: "h" }, "self_identity_get", {}))
        .toEqual({ allowed: false, reason: "policy_degraded_deny" });
    } finally {
      recovery.clearInMemoryRecoveryRequiredSync();
    }

    // Global deny.
    const denyFile = path.join(projectRoot, "webui", "config", "access.yaml");
    const original = await readFile(denyFile, "utf8");
    await writeFile(denyFile, original.replace("deny_tools: []", "deny_tools: [self_identity_get]"), "utf8");
    identityModule.invalidateAccessConfigCache();
    await acl.commitEffectivePolicy();
    expect(await acl.allowedToolNames({ userId: agentA, tokenLabel: "t", tokenHashPrefix: "h" }))
      .not.toContain("self_identity_get");
    expect(await acl.checkToolChannelOnly({ userId: agentA, tokenLabel: "t", tokenHashPrefix: "h" }, "self_identity_get"))
      .toEqual({ allowed: false, reason: "tool_forbidden_global" });
    expect(await acl.check({ userId: agentA, tokenLabel: "t", tokenHashPrefix: "h" }, "self_identity_get", {}))
      .toEqual({ allowed: false, reason: "tool_forbidden_global" });

    // Global degrade: malformed access.yaml fails closed.
    await writeFile(denyFile, "users: [", "utf8");
    identityModule.invalidateAccessConfigCache();
    const degraded = await acl.commitEffectivePolicy();
    expect(degraded.degradedGlobal).toBe(true);
    expect(await acl.allowedToolNames({ userId: agentA, tokenLabel: "t", tokenHashPrefix: "h" }))
      .not.toContain("self_identity_get");
    expect(await acl.check({ userId: agentA, tokenLabel: "t", tokenHashPrefix: "h" }, "self_identity_get", {}))
      .toEqual({ allowed: false, reason: "policy_degraded_deny" });
  });

  it("bounded scope: not_granted, single channel, denied/restricted, ambiguity, 11-cap, cross-role no stitching", async () => {
    const acl = await import("../proxy/acl");
    await acl.commitEffectivePolicy();

    const resolvedA = await acl.effectivePermissions({ userId: "agent_a", tokenLabel: "t", tokenHashPrefix: "h" });
    expect(resolvedA.ok).toBe(true);
    if (resolvedA.ok) {
      expect(resolvedA.permissions.selfIdentityScope).toEqual({
        scopeState: "complete",
        sources: [
          { connection: "sales_db", source: "collections", query_access: "allowed", row_scope: "restricted" },
          { connection: "sales_db", source: "views_only", query_access: "denied", row_scope: "unknown" }
        ]
      });
      // hidden_table is not authorized and never appears.
      expect(JSON.stringify(resolvedA.permissions.selfIdentityScope)).not.toContain("hidden_table");
    }

    const resolvedView = await acl.effectivePermissions({ userId: "agent_view", tokenLabel: "t", tokenHashPrefix: "h" });
    expect(resolvedView.ok).toBe(true);
    if (resolvedView.ok) {
      expect(resolvedView.permissions.selfIdentityScope?.sources).toEqual([
        { connection: "sales_db", source: "views_only", query_access: "denied", row_scope: "unknown" }
      ]);
    }

    const resolvedConn = await acl.effectivePermissions({ userId: "agent_conn", tokenLabel: "t", tokenHashPrefix: "h" });
    expect(resolvedConn.ok).toBe(true);
    if (resolvedConn.ok) {
      expect(resolvedConn.permissions.selfIdentityScope).toEqual({ scopeState: "not_granted", sources: [] });
    }

    const resolvedC = await acl.effectivePermissions({ userId: "agent_c", tokenLabel: "t", tokenHashPrefix: "h" });
    expect(resolvedC.ok).toBe(true);
    if (resolvedC.ok) {
      expect(resolvedC.permissions.selfIdentityScope).toEqual({ scopeState: "not_granted", sources: [] });
    }

    const resolvedLegacy = await acl.effectivePermissions({ userId: "agent_legacy", tokenLabel: "t", tokenHashPrefix: "h" });
    expect(resolvedLegacy.ok).toBe(true);
    if (resolvedLegacy.ok) {
      expect(resolvedLegacy.permissions.selfIdentityScope).toEqual({
        scopeState: "complete",
        sources: [
          { connection: "sales_db", source: "collections", query_access: "allowed", row_scope: "unrestricted" }
        ]
      });
    }

    // Synthetic compile inputs: ambiguity, cap, cross-role isolation, channel mask.
    const base = {
      roleIds: ["r"], tools: ["lucy_catalog", "data_query_run"], tables: [], connections: [], sources: [],
      capabilities: [], metaTools: ["lucy_catalog"], opsTools: [], opsGrants: [],
      capabilityDigest: "", sourceMapVersion: "v1", rolesJson: null, resolvedJson: null, legacyAllow: false
    };
    const cap = (overrides: Partial<{
      tool: string; connectionId: string; schema: string; sourceName: string; physicalTable: string;
    }>) => ({
      tool: "data_query_run",
      connectionId: "conn1",
      schema: "s",
      sourceName: "src1",
      physicalTable: "t1",
      rowGrant: { kind: "all" as const },
      ...overrides
    });
    const ambiguous = acl.computeSelfIdentityScope({
      ...base,
      capabilities: [
        cap({ physicalTable: "t1a" }),
        cap({ physicalTable: "t1b", sourceName: "src1" })
      ],
      catalogAccess: {
        sources: {
          [JSON.stringify(["conn1", "s", "src1", "t1a"])]: 1,
          [JSON.stringify(["conn1", "s", "src1", "t1b"])]: 1
        },
        connections: []
      }
    });
    expect(ambiguous.scopeState).toBe("partial");
    expect(ambiguous.sources).toEqual([]);

    const eleven = acl.computeSelfIdentityScope({
      ...base,
      capabilities: Array.from({ length: 11 }, (_, index) =>
        cap({ sourceName: `src${String(index).padStart(2, "0")}`, physicalTable: `t${index}` })
      ),
      catalogAccess: {
        sources: Object.fromEntries(Array.from({ length: 11 }, (_, index) =>
          [JSON.stringify(["conn1", "s", `src${String(index).padStart(2, "0")}`, `t${index}`]), 1]
        )),
        connections: []
      }
    });
    expect(eleven.scopeState).toBe("partial");
    expect(eleven.sources).toHaveLength(10);

    // Cross-role: query tool exists on another source only; this source only has read capability.
    const noStitch = acl.computeSelfIdentityScope({
      ...base,
      tools: ["lucy_catalog", "data_query_run", "lucy_read_source"],
      capabilities: [
        cap({ tool: "lucy_read_source", sourceName: "src1", physicalTable: "t1" }),
        cap({ tool: "data_query_run", sourceName: "src2", physicalTable: "t2" })
      ],
      catalogAccess: {
        sources: {
          [JSON.stringify(["conn1", "s", "src1", "t1"])]: 1,
          [JSON.stringify(["conn1", "s", "src2", "t2"])]: 1
        },
        connections: []
      }
    });
    expect(noStitch.sources.find((entry) => entry.source === "src1")).toEqual({
      connection: "conn1", source: "src1", query_access: "denied", row_scope: "unknown"
    });
    expect(noStitch.sources.find((entry) => entry.source === "src2")).toEqual({
      connection: "conn1", source: "src2", query_access: "allowed", row_scope: "unrestricted"
    });

    // Single channel mask: kx-only grant sees only mask-bit-2 sources.
    const kxOnly = acl.computeSelfIdentityScope({
      ...base,
      metaTools: ["kx_catalog"],
      capabilities: [
        cap({ sourceName: "src_lucy", physicalTable: "t1" }),
        cap({ sourceName: "src_kx", physicalTable: "t2" })
      ],
      catalogAccess: {
        sources: {
          [JSON.stringify(["conn1", "s", "src_lucy", "t1"])]: 1,
          [JSON.stringify(["conn1", "s", "src_kx", "t2"])]: 2
        },
        connections: []
      }
    });
    expect(kxOnly.sources.map((entry) => entry.source)).toEqual(["src_kx"]);

    // Confirmed empty catalogue is complete + [].
    const empty = acl.computeSelfIdentityScope({
      ...base,
      capabilities: [],
      catalogAccess: { sources: {}, connections: [] }
    });
    expect(empty).toEqual({ scopeState: "complete", sources: [] });
  });
});

// ─── Identity: unique credential match and metadata ──────────────────────────

describe("REQ-0376 identity credential matching", () => {
  it("dedupes same-record representations and rejects cross-record collisions", async () => {
    const identity = await import("../proxy/identity");
    const config = {
      users: [
        {
          id: "u1",
          tokens: [
            { hash: tokenHash(TOKEN_SAME_RECORD), value: TOKEN_SAME_RECORD, label: "same", created: "2026-12-01", expires_at: null }
          ]
        },
        {
          id: "u2",
          tokens: [
            { hash: tokenHash(TOKEN_DUP), label: "dup1", created: "2026-12-01", expires_at: null }
          ]
        },
        {
          id: "u3",
          tokens: [
            { hash: tokenHash(TOKEN_DUP), label: "dup2", created: "2026-12-01", expires_at: null }
          ]
        }
      ]
    } as unknown as Parameters<typeof identity.createConfirmedTokenHashResolver>[0];

    const resolve = identity.createConfirmedTokenHashResolver(config, []);
    const same = resolve(tokenHash(TOKEN_SAME_RECORD));
    expect(same.ok).toBe(true);
    if (same.ok) {
      expect(same.identity.userId).toBe("u1");
      expect(same.identity.credentialMeta).toMatchObject({
        createdRaw: "2026-12-01",
        expiresAtRaw: null,
        recordKey: "u1#0:0"
      });
      expect(JSON.stringify(same.identity)).not.toContain(tokenHash(TOKEN_SAME_RECORD));
    }
    const dup = resolve(tokenHash(TOKEN_DUP));
    expect(dup).toMatchObject({ ok: false, reason: "token_ambiguous" });

    identity.primeAccessConfigCache(config, await identity.resolveAccessConfigPath());
    const detailedSame = await identity.identifyRequestDetailed(`Bearer ${TOKEN_SAME_RECORD}`);
    expect(detailedSame.ok).toBe(true);
    if (detailedSame.ok) expect(detailedSame.identity.credentialMeta?.recordKey).toBe("u1#0:0");
    const detailedDup = await identity.identifyRequestDetailed(`Bearer ${TOKEN_DUP}`);
    expect(detailedDup).toMatchObject({ ok: false, reason: "token_ambiguous" });
  });
});

// ─── Proxy end-to-end ────────────────────────────────────────────────────────

describe("REQ-0376 proxy end-to-end", () => {
  it("distinguishes explicit rechecks from static identity only for visible self-service tools", async () => {
    const proxy = await startProxy();
    try {
      for (const [token, profile, granted] of [
        [TOKEN_A1, "canonical", true], [TOKEN_A2, "legacy", true],
        [TOKEN_B, "canonical", false], [TOKEN_LEGACY_WILDCARD, "legacy", false]
      ] as const) {
        const response = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
          method: "POST",
          headers: {
            "content-type": "application/json", authorization: `Bearer ${token}`,
            "x-mcp-tool-profile": profile
          },
          body: JSON.stringify({
            jsonrpc: "2.0", id: "recheck", method: "initialize",
            params: { clientInfo: { name: "test-client", version: "1.0.0" } }
          })
        });
        expect(response.status).toBe(200);
        const body = await response.json() as { result: { instructions: string } };
        const text = body.result.instructions;
        expect(text).toContain("without calling a tool");
        if (granted) {
          expect(text).toContain("重新确认");
          expect(text).toContain("调用一次 self_identity_get");
        } else {
          expect(text).not.toContain("self_identity_get");
        }
      }
    } finally {
      await proxy.close();
    }
  });

  it("tools/list projects self_identity_get only when explicitly granted; canonical and legacy same name", async () => {
    const proxy = await startProxy();
    try {
      const canonical = await listTools(proxy.port, TOKEN_A1, "canonical");
      expect(canonical.status).toBe(200);
      const selfTools = canonical.tools.filter((tool) => tool.name === "self_identity_get");
      expect(selfTools).toHaveLength(1);
      expect(selfTools[0].description).toContain("仅当前连接，不能找回密钥");
      expect(canonical.tools.some((tool) => tool.name === "data_identity_get")).toBe(false);

      const legacy = await listTools(proxy.port, TOKEN_A1, "legacy");
      expect(legacy.tools.filter((tool) => tool.name === "self_identity_get")).toHaveLength(1);
      expect(legacy.tools.some((tool) => tool.name === "data_identity_get")).toBe(false);

      const deniedList = await listTools(proxy.port, TOKEN_B);
      expect(deniedList.tools.some((tool) => tool.name === "self_identity_get")).toBe(false);

      const legacyWildcardList = await listTools(proxy.port, TOKEN_LEGACY_WILDCARD);
      expect(legacyWildcardList.tools.some((tool) => tool.name === "self_identity_get")).toBe(false);
    } finally {
      await proxy.close();
    }
  });

  it("returns whitelisted card for omitted args and {}, matches REQ-0179 identity, limits and scope", async () => {
    const proxy = await startProxy();
    try {
      const res = await callTool(proxy.port, TOKEN_A1, "self-1", "self_identity_get", {});
      expect(res.status).toBe(200);
      const body = await res.json() as ToolCallBody;
      expect(body.result?.isError).toBeFalsy();
      const card = body.result?.structuredContent as Record<string, any>;
      expect(card).toBeTruthy();
      expect(card.agent).toEqual({ id: "agent_a", display_name: "分析员甲", created_at: null });
      expect(card.roles).toEqual([
        { id: "r_sales", description: "销售分析" },
        { id: "r_view", description: "仅可见角色" }
      ]);
      expect(card.credential.label).toBe("办公电脑");
      expect(card.credential.token_hint).toBeNull();
      expect(card.credential.created_at).toBeNull();
      expect(card.credential.created_date).toBe("2026-12-01");
      expect(card.credential.expiry_state).toBe("dated");
      expect(card.credential.expires_at).toBe("2027-02-02T08:00:00Z");
      expect(card.credential.remaining_seconds).toBeGreaterThan(0);
      expect(card.instance_label).toBeNull();
      expect(card.access.actions).toEqual([
        "data_catalog_list",
        "data_query_run",
        "data_schema_get",
        "data_session_begin",
        "data_session_continue",
        "self_identity_get"
      ]);
      expect(card.access.scope_state).toBe("complete");
      expect(card.access.sources).toEqual([
        { connection: "sales_db", source: "collections", query_access: "allowed", row_scope: "restricted" },
        { connection: "sales_db", source: "views_only", query_access: "denied", row_scope: "unknown" }
      ]);
      expect(card.limits).toEqual({ row_limit: 1000, timeout_ms: null });
      expect(card.support_ref).toMatch(/^trace_/);
      expect(card.support_summary).toEqual({
        instance_label: null,
        agent_id: "agent_a",
        as_of: card.as_of,
        support_ref: card.support_ref
      });
      expect(Object.keys(card.support_summary).sort()).toEqual(["agent_id", "as_of", "instance_label", "support_ref"]);
      expect(JSON.stringify(card)).not.toContain("hidden_table");
      expect(JSON.stringify(card)).not.toContain("Bearer");
      expect(body.result?.content?.[0]?.text).toContain("分析员甲");
      expect(body.result?.content?.[0]?.text).toContain("续期请联系签发方，无需发送密钥。");
      expect(proxy.upstreamBodies.some((text) => text.includes("self_identity_get"))).toBe(false);

      // omitted arguments
      const omitted = await callTool(proxy.port, TOKEN_A1, "self-2", "self_identity_get", undefined);
      expect(omitted.status).toBe(200);
      const omittedBody = await omitted.json() as ToolCallBody;
      expect(omittedBody.result?.structuredContent).toBeTruthy();

      // second credential of same Agent: separate facts, no expiry.
      const a2 = await callTool(proxy.port, TOKEN_A2, "self-3", "self_identity_get", {});
      const a2Card = (await a2.json() as ToolCallBody).result?.structuredContent as Record<string, any>;
      expect(a2Card.agent.id).toBe("agent_a");
      expect(a2Card.credential.label).toBe("第二设备");
      expect(a2Card.credential.created_at).toBe("2026-11-15T00:00:00Z");
      expect(a2Card.credential.created_date).toBeNull();
      expect(a2Card.credential.expiry_state).toBe("no_expiry");
      expect(a2Card.credential.expires_at).toBeNull();
      expect(a2Card.credential.remaining_seconds).toBeNull();

      // legacy profile keeps legacy action names.
      const legacyRes = await callTool(proxy.port, TOKEN_A1, "self-4", "self_identity_get", {}, { "x-mcp-tool-profile": "legacy" });
      const legacyCard = (await legacyRes.json() as ToolCallBody).result?.structuredContent as Record<string, any>;
      expect(legacyCard.access.actions).toEqual([
        "lucy_begin_question",
        "lucy_catalog",
        "lucy_continue_question",
        "lucy_query",
        "lucy_read_source",
        "self_identity_get"
      ]);

      // integration row limit.
      const integration = await callTool(proxy.port, TOKEN_INTEGRATION, "self-5", "self_identity_get", {});
      const integrationCard = (await integration.json() as ToolCallBody).result?.structuredContent as Record<string, any>;
      expect(integrationCard.limits).toEqual({ row_limit: 10000, timeout_ms: null });

      // no directory permission still allowed.
      const c = await callTool(proxy.port, TOKEN_C, "self-6", "self_identity_get", {});
      const cCard = (await c.json() as ToolCallBody).result?.structuredContent as Record<string, any>;
      expect(cCard.access).toEqual({ actions: ["self_identity_get"], scope_state: "not_granted", sources: [] });

      // same-record hash+value multiple representations is not ambiguous.
      const same = await callTool(proxy.port, TOKEN_SAME_RECORD, "self-7", "self_identity_get", {});
      expect((await same.json() as ToolCallBody).result?.isError).toBeFalsy();

      // REQ-0179 joint check: initialize identity section matches self card roles.
      const init = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN_A1}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "init",
          method: "initialize",
          params: { clientInfo: { name: "test-client", version: "1.0.0" } }
        })
      });
      expect(init.status).toBe(200);
      const initBody = await init.json() as { result?: { instructions?: string } };
      const instructions = initBody.result?.instructions ?? "";
      expect(instructions).toContain("## Current Identity");
      expect(instructions).toContain("- Agent: 分析员甲 (`agent_a`)");
      expect(instructions).toContain("- Roles: 销售分析 (r_sales), 仅可见角色 (r_view)");
    } finally {
      await proxy.close();
    }
  });

  it("rejects unauthorized callers, old candidate name, invalid arguments first-order and keeps zero raw retention", async () => {
    const proxy = await startProxy();
    try {
      // unauthorized (role without explicit grant)
      const denied = await callTool(proxy.port, TOKEN_B, "deny-1", "self_identity_get", {});
      const deniedBody = await denied.json() as ToolCallBody;
      expect(deniedBody.result?.isError).toBe(true);
      expect(deniedBody.result?.data).toMatchObject({ reason: "tool_forbidden" });
      expect(JSON.stringify(deniedBody)).not.toContain("structuredContent");

      // legacy wildcard does not grant self
      const wildcardDenied = await callTool(proxy.port, TOKEN_LEGACY_WILDCARD, "deny-2", "self_identity_get", {});
      expect((await wildcardDenied.json() as ToolCallBody).result?.isError).toBe(true);

      // duplicate credential record rejected at admission (401, no detail)
      const dup = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN_DUP}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: "dup", method: "tools/list", params: {} })
      });
      expect(dup.status).toBe(401);

      // expired token rejected at admission (401)
      const expired = await fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN_EXPIRED}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: "exp", method: "tools/list", params: {} })
      });
      expect(expired.status).toBe(401);

      // old candidate name never works
      const oldName = await callTool(proxy.port, TOKEN_A1, "old-1", "data_identity_get", {});
      const oldBody = await oldName.json() as ToolCallBody;
      expect(oldBody.result?.isError).toBe(true);
      expect(JSON.stringify(oldBody)).toContain("tool_unclassified");

      // unauthorized + invalid args → authorization denial first (no schema or args leak).
      const order = await callTool(proxy.port, TOKEN_B, "order-1", "self_identity_get", {
        question: "SYNTHETIC_ORDER_MARKER",
        agent_id: "other"
      });
      const orderBody = await order.json() as ToolCallBody;
      expect(orderBody.result?.data).toMatchObject({ reason: "tool_forbidden" });
      expect(JSON.stringify(orderBody)).not.toContain("SYNTHETIC_ORDER_MARKER");
      expect(JSON.stringify(orderBody)).not.toContain("invalid_arguments:self_identity_get");

      // invalid raw shapes for authorized caller.
      const marker = "SYNTHETIC_RAW_MARKER_9f3a";
      for (const bad of [
        null,
        [],
        "scalar",
        42,
        { question: marker },
        { follow_up: true },
        { followUp: false, token: marker },
        { agent_id: marker }
      ]) {
        const res = await callTool(proxy.port, TOKEN_A1, "bad-args", "self_identity_get", bad);
        const body = await res.json() as ToolCallBody;
        expect(body.result?.isError).toBe(true);
        expect(body.result?.data).toMatchObject({
          reason: "invalid_arguments",
          detail_reason: "invalid_arguments:self_identity_get:unexpected_arguments"
        });
        expect(JSON.stringify(body)).not.toContain(marker);
        expect(JSON.stringify(body)).not.toContain("structuredContent");
      }

      // Valid retry recovers.
      const recover = await callTool(proxy.port, TOKEN_A1, "recover-1", "self_identity_get", {});
      expect((await recover.json() as ToolCallBody).result?.structuredContent).toBeTruthy();

      // Zero raw retention in audit / inquiry rows / upstream.
      const row = await waitForAuditRow("bad-args");
      expect(JSON.stringify(row)).not.toContain(marker);
      expect(row.args_summary == null || !String(row.args_summary).includes(marker)).toBe(true);
      expect(proxy.upstreamBodies.some((text) => text.includes(marker))).toBe(false);
      const db = new Database(auditDbPath, { readonly: true });
      try {
        const turns = db.prepare("SELECT COUNT(*) as count FROM conversation_turns").get() as { count: number };
        expect(turns.count).toBe(0);
      } finally {
        db.close();
      }
    } finally {
      await proxy.close();
    }
  });

  it("branding override supplies instance_label; missing/corrupt stays null", async () => {
    const proxy = await startProxy();
    try {
      const before = await callTool(proxy.port, TOKEN_C, "brand-0", "self_identity_get", {});
      const beforeCard = (await before.json() as ToolCallBody).result?.structuredContent as Record<string, any>;
      expect(beforeCard.instance_label).toBeNull();

      const branding = await import("../branding");
      const file = path.join(projectRoot, "webui", "config", "branding.yaml");
      await writeFile(file, "productTitle: 销售分析演示环境\n", "utf8");
      branding.__resetBrandingRuntimeForTests();
      const branded = await callTool(proxy.port, TOKEN_C, "brand-1", "self_identity_get", {});
      const brandedCard = (await branded.json() as ToolCallBody).result?.structuredContent as Record<string, any>;
      expect(brandedCard.instance_label).toBe("销售分析演示环境");
      expect(brandedCard.support_summary.instance_label).toBe("销售分析演示环境");

      await writeFile(file, "productTitle: [broken\n", "utf8");
      branding.__resetBrandingRuntimeForTests();
      const corrupt = await callTool(proxy.port, TOKEN_C, "brand-2", "self_identity_get", {});
      const corruptCard = (await corrupt.json() as ToolCallBody).result?.structuredContent as Record<string, any>;
      expect(corruptCard.instance_label).toBeNull();
      expect(JSON.stringify(corruptCard)).not.toContain("Lucy WebUI");
    } finally {
      await proxy.close();
    }
  });

  it("degraded/recovery state rejects direct call and hides discovery", async () => {
    const proxy = await startProxy();
    const recovery = await import("../access-recovery");
    const acl = await import("../proxy/acl");
    const identityModule = await import("../proxy/identity");
    await acl.commitEffectivePolicy();
    const accessFile = path.join(projectRoot, "webui", "config", "access.yaml");
    const originalYaml = await readFile(accessFile, "utf8");
    try {
      recovery.setInMemoryRecoveryRequiredSync({ reason: "test" });
      const res = await callTool(proxy.port, TOKEN_A1, "rec-1", "self_identity_get", {});
      const body = await res.json() as ToolCallBody;
      expect(body.result?.isError).toBe(true);
      expect(body.result?.data).toMatchObject({ reason: "policy_degraded_deny" });
      const list = await listTools(proxy.port, TOKEN_A1);
      expect(list.tools.some((tool) => tool.name === "self_identity_get")).toBe(false);
      recovery.clearInMemoryRecoveryRequiredSync();
      const okRes = await callTool(proxy.port, TOKEN_A1, "rec-2", "self_identity_get", {});
      expect((await okRes.json() as ToolCallBody).result?.structuredContent).toBeTruthy();

      // global degrade: malformed access.yaml fails closed.
      await writeFile(accessFile, "users: [", "utf8");
      identityModule.invalidateAccessConfigCache();
      const degraded = await acl.commitEffectivePolicy();
      expect(degraded.degradedGlobal).toBe(true);
      const degradedRes = await callTool(proxy.port, TOKEN_A1, "rec-3", "self_identity_get", {});
      const degradedBody = await degradedRes.json() as ToolCallBody;
      expect(degradedBody.result?.isError).toBe(true);
      expect(degradedBody.result?.data).toMatchObject({ reason: "policy_degraded_deny" });
      const degradedList = await listTools(proxy.port, TOKEN_A1);
      expect(degradedList.tools.some((tool) => tool.name === "self_identity_get")).toBe(false);
    } finally {
      recovery.clearInMemoryRecoveryRequiredSync();
      await writeFile(accessFile, originalYaml, "utf8");
      identityModule.invalidateAccessConfigCache();
      await acl.commitEffectivePolicy();
      await proxy.close();
    }
  });

  it("audit prepare failure releases 503 and no card", async () => {
    const proxy = await startProxy();
    try {
      const faults = await import("../proxy/audit-test-faults");
      faults.configureAuditTestFaultsForTests({ responsePrepareFailures: 1 });
      const res = await callTool(proxy.port, TOKEN_A1, "prep-fail", "self_identity_get", {});
      expect(res.status).toBe(503);
      const text = await res.text();
      expect(text).not.toContain("分析员甲");
      expect(text).toContain("AUDIT_UNAVAILABLE");
    } finally {
      await proxy.close();
    }
  });

  it("beforeFlush drops card on clock expiry, renewal drift and revocation", async () => {
    const faults = await import("../proxy/audit-test-faults");
    const proxy = await startProxy();
    try {
      // 1) renewal drift: mutate expires_at while held after response_prepared.
      faults.configureAuditTestFaultsForTests({ stopAt: ["response_prepared_hold"], stopHoldMs: 5000 });
      const renewFetch = callTool(proxy.port, TOKEN_A1, "bf-renew", "self_identity_get", {});
      await waitForStopPoint("response_prepared_hold");
      await rewriteAccessYaml((yaml) => yaml.replace("expires_at: \"2027-02-02T08:00:00Z\"", "expires_at: \"2027-03-02T08:00:00Z\""));
      faults.releaseAuditTestStopPoint();
      const renewRes = await renewFetch;
      expect(renewRes.status).toBe(403);
      const renewText = await renewRes.text();
      expect(renewText).toContain("authorization_revoked");
      expect(renewText).not.toContain("structuredContent");

      // restore config with fresh cache and policy.
      await rewriteAccessYaml((yaml) => yaml.replace("expires_at: \"2027-03-02T08:00:00Z\"", "expires_at: \"2027-02-02T08:00:00Z\""));
      faults.resetAuditTestFaultsForTests();

      // 2) revocation: token removed while held.
      faults.configureAuditTestFaultsForTests({ stopAt: ["response_prepared_hold"], stopHoldMs: 5000 });
      const revokeFetch = callTool(proxy.port, TOKEN_A1, "bf-revoke", "self_identity_get", {});
      await waitForStopPoint("response_prepared_hold");
      await rewriteAccessYaml((yaml) => yaml.replace(tokenHash(TOKEN_A1), tokenHash("req0376-rotated-token")));
      faults.releaseAuditTestStopPoint();
      const revokeRes = await revokeFetch;
      expect(revokeRes.status).toBe(403);
      expect(await revokeRes.text()).toContain("authorization_revoked");

      // restore then 3) clock expiry in flight.
      await rewriteAccessYaml((yaml) => yaml.replace(tokenHash("req0376-rotated-token"), tokenHash(TOKEN_A1)));
      faults.resetAuditTestFaultsForTests();
      const acl = await import("../proxy/acl");
      await acl.commitEffectivePolicy();
      const shortExpiry = new Date(Date.now() + 700).toISOString();
      await rewriteAccessYaml((yaml) => yaml.replace("expires_at: \"2027-02-02T08:00:00Z\"", `expires_at: "${shortExpiry}"`));
      await acl.commitEffectivePolicy();
      faults.configureAuditTestFaultsForTests({ stopAt: ["response_prepared_hold"], stopHoldMs: 1100 });
      const expFetch = callTool(proxy.port, TOKEN_A1, "bf-expire", "self_identity_get", {});
      const expRes = await expFetch;
      expect(expRes.status).toBe(403);
      expect(await expRes.text()).toContain("authorization_revoked");
    } finally {
      await proxy.close();
    }
  });

  it("beforeFlush drops card on disconnect without continuing delivery", async () => {
    const faults = await import("../proxy/audit-test-faults");
    const proxy = await startProxy();
    try {
      faults.configureAuditTestFaultsForTests({ stopAt: ["response_prepared_hold"], stopHoldMs: 5000 });
      const controller = new AbortController();
      const pending = fetch(`http://127.0.0.1:${proxy.port}/mcp`, {
        method: "POST",
        signal: controller.signal,
        headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN_A1}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "bf-disconnect",
          method: "tools/call",
          params: { name: "self_identity_get", arguments: {} }
        })
      });
      await waitForStopPoint("response_prepared_hold");
      controller.abort();
      faults.releaseAuditTestStopPoint();
      await expect(pending).rejects.toThrow();
      faults.resetAuditTestFaultsForTests();
      const next = await callTool(proxy.port, TOKEN_A1, "after-disc", "self_identity_get", {});
      expect((await next.json() as ToolCallBody).result?.structuredContent).toBeTruthy();
    } finally {
      await proxy.close();
    }
  });
});

describe("REQ-0376 supplemental acceptance", () => {
  const self = "self_identity_get";

  it("DI-06 rejects an unrecordable admission before dispatch, then recovers", async () => {
    const proxy = await startProxy();
    const faults = await import("../proxy/audit-test-faults");
    const capacity = await import("../runtime/mcp-execution-capacity");
    try {
      const before = capacity.getMcpMetaExecutionCapacity().snapshot();
      faults.configureAuditTestFaultsForTests({ ledgerAdmitFailures: { post: 1 } });
      const failed = await callTool(proxy.port, TOKEN_A1, "no-ingress", self, {});
      expect(failed.status).toBe(503);
      expect(await failed.text()).not.toMatch(/structuredContent|分析员甲/);
      expect(capacity.getMcpMetaExecutionCapacity().snapshot()).toEqual(before);
      expect(proxy.upstreamBodies).toHaveLength(0);
      const retry = await callTool(proxy.port, TOKEN_A1, "admit-retry", self, {});
      expect(await retry.text()).toContain("structuredContent");
      await waitForAuditRow("admit-retry", 8000);
    } finally { await proxy.close(); }
  });

  it("DI-06 a short credential works before its exact cutoff only", async () => {
    const cutoff = Date.now() + 60_000;
    const short = TOKEN_A1 + "-short";
    await rewriteAccessYaml(yaml => yaml.replace(tokenHash(TOKEN_A1), tokenHash(short))
      .replace("2027-02-02T08:00:00Z", new Date(cutoff).toISOString()));
    const proxy = await startProxy();
    const clock = vi.spyOn(Date, "now");
    try {
      clock.mockReturnValue(cutoff - 1);
      const res = await callTool(proxy.port, short, "a3-valid", self, {});
      expect(await res.json()).toMatchObject({result: {structuredContent: {credential: {remaining_seconds: 1}}}});
      for (const delta of [0, 1]) {
        clock.mockReturnValue(cutoff + delta);
        const expired = await callTool(proxy.port, short, "a3-" + delta, self, {});
        expect(expired.status).toBe(401);
        expect(await expired.text()).not.toMatch(/structuredContent|分析员甲|token_expired/);
      }
      expect(await (await callTool(proxy.port, TOKEN_A2, "a3-other", self, {})).text()).toContain("第二设备");
      clock.mockRestore();
      await waitForAuditRow("a3-other", 8000);
    } finally { clock.mockRestore(); await proxy.close(); }
  });

  it.each(["captured", "before-build", "before-prepare"] as const)("DI-06 blocks drift and disconnect at %s", async phase => {
    const acl = await import("../proxy/acl");
    const original = acl.resolveSelfIdentityRuntimeScope;
    const hook = vi.spyOn(acl, "resolveSelfIdentityRuntimeScope");
    const proxy = await startProxy();
    const yaml = accessYaml();
    try {
      for (const cause of ["renew", "revoke", "expiry", "disconnect"]) {
        const abort = new AbortController();
        const clock = vi.spyOn(Date, "now");
        let reads = 0, fired = false;
        // The first three reads bracket capture, projection and preparation.
        // The existing response_prepared_hold cases cover the last release guard.
        const at = { captured: 1, "before-build": 2, "before-prepare": 3 }[phase];
        hook.mockImplementation(async identity => {
          const result = await original(identity);
          if (++reads === at) {
            fired = true;
            if (cause === "renew") await rewriteAccessYaml(s => s.replace("2027-02-02T08:00:00Z", "2027-03-02T08:00:00Z"));
            if (cause === "revoke") await rewriteAccessYaml(s => s.replace(tokenHash(TOKEN_A1), tokenHash("rotated")));
            if (cause === "expiry") clock.mockReturnValue(Date.parse("2027-02-02T08:00:00Z"));
            if (cause === "disconnect") {
              abort.abort();
              await new Promise(resolve => setTimeout(resolve, 20));
            }
          }
          return result;
        });
        try {
          const id = phase + "-" + cause;
          const response = fetch("http://127.0.0.1:" + proxy.port + "/mcp", {
            method: "POST", signal: abort.signal,
            headers: { "content-type": "application/json", authorization: "Bearer " + TOKEN_A1 },
            body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: self, arguments: {} } })
          });
          if (cause === "disconnect") await expect(response).rejects.toThrow();
          else {
            const res = await response;
            expect(res.status).toBe(403);
            expect(await res.text()).not.toMatch(/structuredContent|分析员甲/);
          }
          expect(fired).toBe(true);
        } finally {
          clock.mockRestore();
          hook.mockImplementation(original);
          await rewriteAccessYaml(() => yaml);
          await acl.commitEffectivePolicy();
        }
        expect(await (await callTool(proxy.port, TOKEN_A1, "retry-" + cause, self, {})).text()).toContain("structuredContent");
      }
      await waitForAuditRow("retry-disconnect", 8000);
    } finally { hook.mockRestore(); await proxy.close(); }
  });

  it("DI-11 measures question state, metadata and integration leases through release", async () => {
    const proxy = await startProxy();
    const cap = await import("../runtime/mcp-execution-capacity");
    const faults = await import("../proxy/audit-test-faults");
    const {questionBudget} = await import("../proxy/question-experience");
    const states = () => [...questionBudget["turns"].values()];
    const rounds = () => states().map(v => [v.round, v.calls, v.busyMs]);
    const metadata = () => states().reduce((n, v) => n + (v.metaCalls ?? 0), 0);
    try {
      for (const token of [TOKEN_A1, TOKEN_INTEGRATION]) {
        const integration = token === TOKEN_INTEGRATION;
        if (!integration) {
          const start = await callTool(proxy.port, token, "begin-test", "data_session_begin", {question:"核对销售",intentSummary:"按区域统计"});
          expect(start.status).toBe(200);
          expect(rounds().length).toBeGreaterThan(0);
        }
        const before = rounds(), initialMeta = metadata(), meta = cap.getMcpMetaExecutionCapacity(), pool = cap.getMcpExecutionCapacity();
        const m0 = meta.snapshot(), p0 = pool.snapshot();
        const assertBudget = () => {
          // A first use may materialize an empty scope for a new identity.
          expect(rounds().slice(0, before.length)).toEqual(before);
          for (const state of rounds().slice(before.length)) expect(state).toEqual([0, 0, 0]);
          expect(metadata()).toBe(initialMeta);
        };
        faults.configureAuditTestFaultsForTests({stopAt:["response_prepared_hold"], stopHoldMs:5000});
        const pending = callTool(proxy.port, token, "count-" + integration, self, {});
        await waitForStopPoint("response_prepared_hold");
        expect(meta.snapshot().globalActive).toBe(m0.globalActive + 1);
        expect(pool.snapshot().integrationActive).toBe(p0.integrationActive + Number(integration));
        assertBudget();
        faults.releaseAuditTestStopPoint();
        expect(await (await pending).text()).toContain("structuredContent");
        await pollUntil(() => meta.snapshot().globalActive === m0.globalActive);
        expect(meta.snapshot().released).toBe(m0.released + 1);
        expect(pool.snapshot().integrationActive).toBe(p0.integrationActive);
        assertBudget();
        faults.resetAuditTestFaultsForTests();
        await waitForAuditRow("count-" + integration, 8000);
        meta.configure({token: 1, global: 1});
        const busy = meta.tryAcquire({tokenKey: "other"});
        expect(busy.allowed).toBe(true);
        try {
          const rejected = await callTool(proxy.port, token, "busy-" + integration, self, {});
          expect(await rejected.text()).toContain("meta_concurrency_exceeded");
          expect(pool.snapshot().integrationActive).toBe(p0.integrationActive);
        } finally {
          if (busy.allowed) busy.lease.release();
          meta.configure(m0.limits);
        }
        if (integration) {
          const leases: Array<{release: () => void}> = [];
          try {
            for (let i = 0; i < p0.borrowMax; i++) {
              const slot = pool.tryAcquireIntegrationBorrow({ agentId: "busy", workloadClass: "integration" });
              if (!slot.allowed) throw new Error("Could not occupy integration capacity");
              leases.push(slot.lease);
            }
            const full = await callTool(proxy.port, token, "borrow-full", self, {});
            expect(await full.text()).toContain("query_concurrency_exceeded");
            expect(meta.snapshot().globalActive).toBe(0);
          } finally {
            for (const lease of leases) lease.release();
          }
        }
        assertBudget();
        const retry = await callTool(proxy.port, token, "recovered-" + integration, self, {});
        expect(await retry.text()).toContain("structuredContent");
        await waitForAuditRow("recovered-" + integration, 8000);
      }
    } finally { faults.releaseAuditTestStopPoint(); await proxy.close(); }
  });
});

describe("REQ-0376 supplemental acceptance of scope and joint handshake", () => {
  it("DI-07 bounds reads at projection time and separates missing, empty and cross-connection sources", async () => {
    const { buildSelfIdentityProjection } = await import("../proxy/self-identity");
    const project = (scope: Parameters<typeof buildSelfIdentityProjection>[0]["scope"]) => {
      const result = buildSelfIdentityProjection({
        scope, identity: { userId: "agent_a", displayName: "分析员", tokenLabel: "办公电脑" },
        roles: [], actions: ["self_identity_get"], rowLimit: 1000,
        asOfMs: Date.now(), instanceLabel: null, supportRef: null
      });
      if (!result.ok) throw new Error(result.reason);
      return result.card.access;
    };
    for (const scope of [undefined, null, {scopeState: "unavailable" as const, sources: []}]) {
      expect(project(scope)).toMatchObject({scope_state: "unavailable", sources: []});
    }
    expect(project({scopeState: "complete", sources: []})).toMatchObject({scope_state: "complete", sources: []});
    let reads = 0;
    const rows = Array.from({length: 100}, (_, i) => ({
      connection: "conn" + i, source: "same", query_access: "allowed" as const, row_scope: "unrestricted" as const
    }));
    const sources = new Proxy(rows, {
      get(target, key, receiver) {
        if (typeof key === "string" && /^\d+$/.test(key)) reads++;
        if (key === "sort" || key === Symbol.iterator) throw new Error("unbounded request");
        return Reflect.get(target, key, receiver);
      }
    });
    const card = project({scopeState:"partial", sources});
    expect(card.sources).toEqual(rows.slice(0, 10));
    expect(reads).toBe(10);
  });

  it("DI-07/12 keeps one identity in live full, capacity fallback and integration responses without upstream SQL", async () => {
    const proxy = await startProxy();
    const mcp = await import("../proxy/mcp-proxy");
    const acl = await import("../proxy/acl");
    const capture = async (id: string) => {
      const res = await fetch("http://127.0.0.1:" + proxy.port + "/mcp", {
        method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + TOKEN_A1 },
        body: JSON.stringify({jsonrpc:"2.0", id, method:"initialize",
          params:{protocolVersion:"2024-11-05", capabilities:{}, clientInfo:{name:"joint", version:"1"}}})
      });
      const text = (await res.json()).result.instructions as string;
      expect(text.startsWith("# MCP Gateway Data QA Runtime Instructions")).toBe(true);
      const section = /^## Current Identity\r?\n- Agent:.*\r?\n- Roles:.*$/m.exec(text)?.[0];
      expect(section).toContain("agent_a");
      const count = proxy.upstreamBodies.length;
      const card = (await (await callTool(proxy.port, TOKEN_A1, id+"-card", "self_identity_get", {})).json()).result.structuredContent;
      expect(card.roles.map((r: {id: string}) => r.id)).toEqual(["r_sales","r_view"]);
      expect(proxy.upstreamBodies.length).toBe(count);
      return {section, scope:text.includes("## Visible Scope"), limit:card.limits.row_limit};
    };
    try {
      const full = await capture("full");
      expect(full.scope).toBe(true);
      mcp.instructionsDecisionTestHooks.capacity = 0;
      const basic = await capture("basic");
      expect(basic.scope).toBe(false);
      expect(basic.section).toEqual(full.section);
      expect(mcp.instructionsWorkActiveCount()).toBe(0);
      mcp.instructionsDecisionTestHooks.capacity = undefined;
      await rewriteAccessYaml(y => y.replace("id: agent_a\n", "id: agent_a\n    workloadClass: integration\n"));
      await acl.commitEffectivePolicy();
      const integration = await capture("integration");
      expect(integration.limit).toBe(10000);
      expect(integration.section).toEqual(full.section);
      await waitForAuditRow("integration-card", 8000);
    } finally {
      mcp.instructionsDecisionTestHooks.capacity = undefined;
      await proxy.close();
    }
  });
});

describe("REQ-0376 supplemental acceptance of legacy and role isolation", () => {
  it("DI-10 keeps the R1 legacy surface exact with a published binding, budget off and no self grant", async () => {
    const oldBudget = process.env.LUCY_QUESTION_BUDGET;
    process.env.LUCY_QUESTION_BUDGET = "off";
    const file = path.join(projectRoot, "caliber-bindings");
    await mkdir(file, {recursive:true});
    await writeFile(path.join(file, "sales.yaml"), `bindingId: sales
title: 销售额
status: published
triggers: [区域销售额核算]
connectionId: sales_db
source: collections
caliber:
  measures: [collections.amount]
  dimensions: []
  segments: []
  filterFields: []
  requireMeasures: [collections.amount]
`);
    await rewriteAccessYaml(y => y.replace("  - id: agent_legacy_wildcard",
      "        - lucy_explain_query\n        - lucy_read_source\n        - lucy_begin_question\n        - lucy_freshness\n  - id: agent_legacy_wildcard"));
    const proxy = await startProxy();
    try {
      const registry = await import("../proxy/caliber-binding-registry");
      const candidate = await registry.loadCaliberBindingCandidate();
      if (!candidate.ok) throw new Error(candidate.reason);
      const commit = await registry.commitCaliberBindingRegistry(candidate, {releaseId:"di10",attemptId:"di10"});
      expect(commit.ok).toBe(true);
      expect(await registry.classifyCaliberParticipation()).toBe("active");
      const listed = await listTools(proxy.port, TOKEN_LEGACY_NO_SELF, "legacy");
      const manifestFile = path.resolve(__dirname, "../../../scripts/smoke/mcp-contract-profiles/manifests.mjs");
      const { R1_FROZEN_V1_MANIFEST: manifest } = await import(manifestFile);
      const shape = (tool: {name: string; inputSchema?: {required?: string[]}}) => ({
        name: tool.name, requiredArgs: [...(tool.inputSchema?.required ?? [])].sort()
      });
      const byName = (a: {name: string}, b: {name: string}) => a.name.localeCompare(b.name);
      expect(listed.tools.map(shape).sort(byName)).toEqual([...manifest.expectedTools].sort(byName));
      const denied = await callTool(proxy.port, TOKEN_LEGACY_NO_SELF, "r1-denied", "self_identity_get", {}, {"x-mcp-tool-profile":"legacy"});
      const content = await denied.text();
      expect(content).not.toContain("structuredContent");
      expect(content).toContain("tool_forbidden");
      await waitForAuditRow("r1-denied", 8000);
    } finally {
      if (oldBudget === undefined) delete process.env.LUCY_QUESTION_BUDGET;
      else process.env.LUCY_QUESTION_BUDGET = oldBudget;
      await proxy.close();
    }
  });

  it("DI-12 separates data, ops and expressly granted Explorer roles in the handshake and the card", async () => {
    await rewriteAccessYaml(y => y.replace("  r_sales:", `  r_ops:
    permission_model_version: 2
    allow:
      tools: [self_identity_get]
      ops:
        - tools: [lucy_ops_connection_tables]
          asset_kinds: [governance]
          connections: [sales_db]
  r_sales:`).replace("roles: [r_view, r_sales]", "roles: [r_ops, r_sales]")
      .replace("roles: [r_self_only]", "roles: [r_ops]"));
    const proxy = await startProxy();
    try {
      const fixtures: Array<[string,string,string[]]> = [
        ["mixed",TOKEN_A1,["r_ops","r_sales"]], ["ops",TOKEN_C,["r_ops"]],
        ["data",TOKEN_INTEGRATION,["r_sales"]], ["explorer",TOKEN_VIEW,["r_view"]]
      ];
      for (const [id, token, roles] of fixtures) {
        const res = await fetch("http://127.0.0.1:" + proxy.port + "/mcp", {
          method: "POST", headers: {"content-type":"application/json", authorization:"Bearer " + token},
          body: JSON.stringify({jsonrpc:"2.0", id, method:"initialize",
            params:{protocolVersion:"2024-11-05",capabilities:{},clientInfo:{name:"role",version:"1"}}})
        });
        const text = (await res.json()).result.instructions;
        const section = /^- Roles: (.*)$/m.exec(text)?.[1] ?? "";
        expect(section.match(/r_(ops|sales|view)/g)).toEqual(roles);
        expect(section).not.toMatch(/Explorer|Admin/);
        const card = (await (await callTool(proxy.port, token, "role-"+id, "self_identity_get", {})).json()).result.structuredContent;
        expect(card.roles.map((r: {id:string}) => r.id)).toEqual(roles);
        expect(card.access.actions.includes("data_query_run")).toBe(roles.includes("r_sales"));
        if (id === "explorer") expect(card.access.sources[0].query_access).toBe("denied");
      }
      await waitForAuditRow("role-explorer", 8000);
    } finally { await proxy.close(); }
  });
});

describe("REQ-0376 supplemental acceptance of scope recovery", () => {
  it("DI-07 handles an absent optional projection without an upstream and fails closed on lost authorization", async () => {
    const proxy = await startProxy();
    const acl = await import("../proxy/acl");
    const subject = {userId: "agent_a", tokenLabel: "办公电脑", tokenHashPrefix: tokenHash(TOKEN_A1).slice(0, 19)};
    const resolved = await acl.effectivePermissions(subject);
    if (!resolved.ok) throw new Error(resolved.reason);
    const permissions = resolved.permissions;
    const scope = permissions.selfIdentityScope;
    const read = async (id: string) => {
      const result = await callTool(proxy.port, TOKEN_A1, id, "self_identity_get", {});
      return (await result.json()).result.structuredContent;
    };
    try {
      // Do not let a successful business database call mask a dependency.
      proxy.upstream.removeAllListeners("request");
      let dispatched = 0;
      proxy.upstream.on("request", (_, res) => { dispatched++; res.writeHead(503); res.end(); });
      for (const state of ["cold", "unavailable"]) {
        permissions.selfIdentityScope = state === "cold" ? undefined : {scopeState: "unavailable", sources: []};
        expect((await read(state)).access).toMatchObject({scope_state: "unavailable", sources: []});
      }
      permissions.selfIdentityScope = scope;
      expect((await read("restored")).access.sources).toHaveLength(2);
      const failed = vi.spyOn(acl, "resolveSelfIdentityRuntimeScope").mockRejectedValueOnce(new Error("no policy"));
      try {
        const denied = await callTool(proxy.port, TOKEN_A1, "auth-failed", "self_identity_get", {});
        expect(denied.status).toBe(403);
        expect(await denied.text()).not.toContain("structuredContent");
      } finally { failed.mockRestore(); }
      expect((await read("auth-restored")).access.scope_state).toBe("complete");
      expect(dispatched).toBe(0);
      await waitForAuditRow("auth-restored", 8000);
    } finally {
      permissions.selfIdentityScope = scope;
      await proxy.close();
    }
  });
});
