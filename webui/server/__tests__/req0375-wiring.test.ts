/**
 * REQ-0375 B0 — 隔离、真实 HTTP MCP proxy 的纯 MCP 基线 / 候选验证夹具。
 *
 * 用途：
 * - 每次在临时项目根（mkdtemp）建立合成连接 `shop` / 未授权连接 `other` 与
 *   `shop.sales.orders` Manifest；**不触碰客户实例、不读生产数据、不调用外部服务**。
 * - 启动本地假 KTX 上游 + 真实 `buildProxy()` HTTP MCP proxy + 一个可观测的本地
 *   HTTP tap 端口（记录每个 MCP 请求的身份、方法、工具、耗时与响应摘要）。
 * - 角色夹具：
 *   - A      : 合成角色，`allow.ops` 仅授予 `shop` 的连接表范围 + 语义导入；
 *   - A+     : 与 A 相同，只额外增加业务规程发现/读取通道（`lucy_skill_search/read`）；
 *   - B      : 可读治理身份（`gov_source_semantic_get` + Manifest 追加 + Wiki 正文），
 *              不授予连接表范围 / 语义导入 / ACL / 发布 / 凭证；
 *   - C      : 仅问数身份（无 `allow.ops`，无任何配置授权）。
 * - 自动验证（纯 HTTP MCP，无原生 Skill / Resources / Prompts）：
 *   1. A/A+/B/C 的 `initialize`、`tools/list`（canonical + legacy 双 profile）；
 *   2. 原两个预览（表范围、语义导入）对 A 与 A+ 真实可达，canonical/legacy 双名，
 *      零写入、零转发上游；
 *   3. B 可读（`gov_source_semantic_get` list/detail），A 不可读；
 *   4. C 无权（配置预览 / 读 / `gov_config_prepare` 均被拒，零转发上游）；
 *   5. `gov_config_prepare`：基线（未实现）与候选（已实现）按开关分别断言，
 *      含成功结构、authoring 证据、无提交计划、越界与未声明控制字段拒绝；
 *   6. 性能计时（initialize / tools-list / 两个预览 / prepare / 拒绝）写入报告。
 *
 * 环境开关：
 * - `REQ0375_BASELINE=1`（或 `REQ0375_MODE=baseline`）：
 *   按基线断言（`gov_config_prepare` 不在 tools/list，调用被判未登记/未授权）。
 *   缺省为候选模式：断言 `gov_config_prepare` 对 A/A+/B 可见可用、对 C 不可见。
 * - `REQ0375_WAIT_CLI=1`（或 `REQ0375_WAIT_REAL_CLI=1` / `REQ0375_MODE=wait-cli`）：
 *   额外运行「等待真实 CLI 连接」模式：在 `REQ0375_PROXY_PORT`（默认 38175）暴露
 *   可连接 MCP 端口，写 `inbox/375/connection.json`（含合成 token 与 URL）并在
 *   `inbox/375/mcp-requests.ndjson` 逐条记录实际请求；默认等待 300s（可用
 *   `REQ0375_WAIT_CLI_TIMEOUT_MS` 调整），收到 `initialize` 后检测停止文件
 *   `inbox/375/stop`（或 `REQ0375_STOP_FILE`）提前结束。结束后写
 *   `inbox/375/wait-cli-result.json` 并按观察到的角色/工具列表断言。
 * - `REQ0375_OUT_DIR`：报告输出目录（默认自动定位仓库 `inbox/375`）。
 * - `REQ0375_WAIT_CLI_EXIT_AFTER_TOOL_CALLS=N`：观察到 N 次 tools/call 后提前结束等待。
 *
 * 运行（复制到 webui/server/__tests__/req0375-wiring.test.ts 后）：
 *   # 基线（当前实现）
 *   REQ0375_BASELINE=1 npx vitest run server/__tests__/req0375-wiring.test.ts
 *   # 候选实现
 *   npx vitest run server/__tests__/req0375-wiring.test.ts
 *   # 等待真实 CLI 连接（基线；换角色用 connection.json 里的 token）
 *   REQ0375_BASELINE=1 REQ0375_WAIT_CLI=1 REQ0375_PROXY_PORT=38175 \
 *     npx vitest run server/__tests__/req0375-wiring.test.ts
 */

import { createHash } from "node:crypto";
import { appendFileSync, existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server as HttpServer,
  type ServerResponse
} from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ─── 开关与常量 ───────────────────────────────────────────────────────────────

function envFlag(name: string): boolean {
  const raw = process.env[name];
  return typeof raw === "string" && /^(1|true|yes|on)$/i.test(raw.trim());
}

const MODE_ENV = (process.env.REQ0375_MODE ?? "").trim().toLowerCase();
const BASELINE = envFlag("REQ0375_BASELINE") || MODE_ENV === "baseline";
const WAIT_CLI =
  envFlag("REQ0375_WAIT_CLI") ||
  envFlag("REQ0375_WAIT_REAL_CLI") ||
  MODE_ENV === "wait-cli";
const WAIT_TIMEOUT_MS = Math.max(
  1_000,
  Number(process.env.REQ0375_WAIT_CLI_TIMEOUT_MS ?? 300_000) || 300_000
);
const AUTO_TEST_TIMEOUT = 60_000;
const WAIT_TEST_TIMEOUT = WAIT_TIMEOUT_MS + 120_000;

const TOKENS = {
  a: "req0375-synthetic-a-token",
  a_plus: "req0375-synthetic-a-plus-token",
  b: "req0375-synthetic-b-token",
  c: "req0375-synthetic-c-token"
} as const;

type RoleKey = keyof typeof TOKENS;
const ROLE_BY_TOKEN = new Map<string, RoleKey>(
  (Object.entries(TOKENS) as Array<[RoleKey, string]>).map(([role, token]) => [token, role])
);

const SHOP_CONNECTION = "shop";
const OTHER_CONNECTION = "other";
const SHOP_SCHEMA = "sales";
const SHOP_TABLE = "orders";
const INTERNAL_TOKEN = "req0375-wiring-internal-token";

function tokenHash(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

// ─── 合成项目夹具（全部为合成数据）────────────────────────────────────────────

const KTX_YAML = `connections:
  ${SHOP_CONNECTION}:
    driver: duckdb
    schemas:
      - ${SHOP_SCHEMA}
    enabled_tables:
      - ${SHOP_TABLE}
  ${OTHER_CONNECTION}:
    driver: duckdb
    schemas:
      - ${SHOP_SCHEMA}
    enabled_tables:
      - ${SHOP_TABLE}
`;

const ACCESS_YAML = `roles:
  req0375_a_config:
    description: "REQ-0375 synthetic A: shop tables + semantic import only"
    allow:
      ops:
        - tools:
            - lucy_ops_connection_tables
          asset_kinds:
            - governance
          connections:
            - ${SHOP_CONNECTION}
        - tools:
            - lucy_ops_source_import
          asset_kinds:
            - semantic
          connections:
            - ${SHOP_CONNECTION}
  req0375_a_plus_config:
    description: "REQ-0375 synthetic A+: A plus business procedure discover/read channel"
    allow:
      tools:
        - lucy_skill_search
        - lucy_skill_read
      ops:
        - tools:
            - lucy_ops_connection_tables
          asset_kinds:
            - governance
          connections:
            - ${SHOP_CONNECTION}
        - tools:
            - lucy_ops_source_import
          asset_kinds:
            - semantic
          connections:
            - ${SHOP_CONNECTION}
  req0375_b_read:
    description: "REQ-0375 synthetic B: semantic read + manifest append + wiki content (no ACL/publish)"
    allow:
      tools:
        - lucy_catalog
        - wiki_read
      ops:
        - tools:
            - gov_source_semantic_get
          asset_kinds:
            - semantic
          connections:
            - ${SHOP_CONNECTION}
        - tools:
            - gov_schema_manifest_apply
          asset_kinds:
            - semantic
          connections:
            - ${SHOP_CONNECTION}
        - tools:
            - gov_wiki_content_apply
          asset_kinds:
            - wiki
          wiki_keys:
            - sales/refund.md
  req0375_c_query:
    description: "REQ-0375 synthetic C: query only, no config grants"
    allow:
      connections:
        - ${SHOP_CONNECTION}
      tableSelectors:
        - connection: ${SHOP_CONNECTION}
          schema: ${SHOP_SCHEMA}
          names:
            - ${SHOP_TABLE}
          row_access: all
      tools:
        - lucy_query
        - lucy_catalog
users:
  - id: req0375_a
    name: REQ0375 Synthetic A
    enabled: true
    roles:
      - req0375_a_config
    tokens:
      - hash: "${tokenHash(TOKENS.a)}"
        label: req0375-synthetic-a
        created: 2026-12-31
  - id: req0375_a_plus
    name: REQ0375 Synthetic A+
    enabled: true
    roles:
      - req0375_a_plus_config
    tokens:
      - hash: "${tokenHash(TOKENS.a_plus)}"
        label: req0375-synthetic-a-plus
        created: 2026-12-31
  - id: req0375_b
    name: REQ0375 Synthetic B
    enabled: true
    roles:
      - req0375_b_read
    tokens:
      - hash: "${tokenHash(TOKENS.b)}"
        label: req0375-synthetic-b
        created: 2026-12-31
  - id: req0375_c
    name: REQ0375 Synthetic C
    enabled: true
    roles:
      - req0375_c_query
    tokens:
      - hash: "${tokenHash(TOKENS.c)}"
        label: req0375-synthetic-c
        created: 2026-12-31
defaults:
  deny_tools: []
  table_touching_tools: []
  sensitive_metadata_tools: []
  sensitive_table_prefixes: []
`;

const MANIFEST_YAML = `tables:
  ${SHOP_TABLE}:
    table: ${SHOP_TABLE}
    columns:
      - name: order_id
        type: integer
      - name: paid_cents
        type: integer
      - name: refund_cents
        type: integer
`;

const SEMANTIC_IMPORT_YAML = `name: ${SHOP_TABLE}
grain:
  - order_id
measures:
  - name: sales_amount
    expr: sum(${SHOP_TABLE}.paid_cents) / 100
    description: 实收分汇总除以 100
  - name: refund_rate
    expr: sum(${SHOP_TABLE}.refund_cents) / nullif(sum(${SHOP_TABLE}.paid_cents), 0)
    description: 退款分汇总除以实收分汇总，分母为零返回空值
`;

const TABLES_PREVIEW_ARGS = {
  targets: [{ connectionId: SHOP_CONNECTION, enabledTables: [`${SHOP_SCHEMA}.${SHOP_TABLE}`] }],
  dry_run: true
};

const SOURCE_PREVIEW_ARGS = {
  targets: [
    {
      connectionId: SHOP_CONNECTION,
      schema: SHOP_SCHEMA,
      table: SHOP_TABLE,
      yaml: SEMANTIC_IMPORT_YAML
    }
  ],
  dry_run: true
};

const ORDER_MATERIALS = {
  grain: "order_id",
  columns: [
    { name: "order_id", type: "integer", description: "订单号" },
    { name: "paid_cents", type: "integer", description: "实收金额（整数分）" },
    { name: "refund_cents", type: "integer", description: "退款金额（整数分）" }
  ],
  metrics: [
    { name: "sales_amount", expression: "sum(orders.paid_cents) / 100", description: "实收分汇总除以 100", unit: "元" },
    { name: "refund_rate", expression: "sum(orders.refund_cents) / nullif(sum(orders.paid_cents), 0)", denominator: "sum(orders.paid_cents)", description: "退款分汇总除以实收分汇总，分母为零返回空值", unit: "比例" }
  ]
};

const PREPARE_ORDER_REQUEST = {
  intent: "create",
  targets: [
    {
      kind: "semantic",
      connection_id: SHOP_CONNECTION,
      schema: SHOP_SCHEMA,
      table: SHOP_TABLE
    }
  ],
  materials: ORDER_MATERIALS
};

// ─── 报告与路径 ───────────────────────────────────────────────────────────────

function resolveOutDir(): string {
  const explicit = process.env.REQ0375_OUT_DIR;
  if (explicit && explicit.trim()) return path.resolve(explicit.trim());
  const cwd = process.cwd();
  if (path.basename(cwd) === "webui") {
    return path.resolve(cwd, "..", "inbox", "375");
  }
  const inCwd = path.resolve(cwd, "inbox", "375");
  if (existsSync(inCwd)) return inCwd;
  return path.resolve(cwd, "..", "inbox", "375");
}

const report: Record<string, any> = {
  requirement: "REQ-0375",
  batch: "B0",
  mode: BASELINE ? "baseline" : "candidate",
  waitCliMode: WAIT_CLI,
  startedAt: new Date().toISOString(),
  generatedAt: new Date().toISOString(),
  privacy: "synthetic temp fixture only; no customer instance, no production data",
  fixture: {
    projectRoot: "mkdtemp(lucy-req0375-wiring-*)",
    connections: [SHOP_CONNECTION, OTHER_CONNECTION],
    table: `${SHOP_CONNECTION}.${SHOP_SCHEMA}.${SHOP_TABLE}`,
    tokens: "synthetic per-role tokens (A, A+, B, C)",
    upstream: "local fake KTX HTTP stub (127.0.0.1, ephemeral)"
  },
  sections: {},
  timings: {},
  notes: []
};

async function writeReport(): Promise<void> {
  report.generatedAt = new Date().toISOString();
  const outDir = resolveOutDir();
  await mkdir(outDir, { recursive: true });
  await writeFile(
    path.join(outDir, "wiring-report.json"),
    JSON.stringify(report, null, 2) + "\n",
    "utf8"
  );
}

// ─── 测试环境生命周期 ─────────────────────────────────────────────────────────

const ENV_KEYS = [
  "KTX_PROJECT_ROOT",
  "LUCY_CONTENT_ROOT",
  "LUCY_AUDIT_DB",
  "KTX_INTERNAL_TOKEN",
  "LUCY_PROXY_UPSTREAM_HOST",
  "LUCY_PROXY_UPSTREAM_PORT"
] as const;
const savedEnv: Record<string, string | undefined> = {};
let projectRoot = "";
let activeHarness: Harness | null = null;

beforeEach(async () => {
  vi.resetModules();
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];

  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0375-wiring-"));
  // The HTTP harness bypasses normal startup. Initialize the same persistent audit identity.
  const { resolveSemanticInstanceId } = await import("../semantic-instance.js");
  await resolveSemanticInstanceId(projectRoot);
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", SHOP_CONNECTION, "_schema"), {
    recursive: true
  });
  await writeFile(path.join(projectRoot, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(
    path.join(projectRoot, "webui", "config", "access.yaml"),
    ACCESS_YAML,
    "utf8"
  );
  await writeFile(
    path.join(projectRoot, "semantic-layer", SHOP_CONNECTION, "_schema", `${SHOP_SCHEMA}.yaml`),
    MANIFEST_YAML,
    "utf8"
  );

  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = projectRoot;
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
  process.env.KTX_INTERNAL_TOKEN = INTERNAL_TOKEN;
});

afterEach(async () => {
  if (activeHarness) {
    await activeHarness.close().catch(() => undefined);
    activeHarness = null;
  }
  for (const key of ENV_KEYS) {
    const prev = savedEnv[key];
    if (prev === undefined) delete process.env[key];
    else process.env[key] = prev;
  }
  if (projectRoot) {
    await rm(projectRoot, { recursive: true, force: true }).catch(() => undefined);
    projectRoot = "";
  }
  await writeReport().catch(() => undefined);
});

afterAll(async () => {
  await writeReport().catch(() => undefined);
});

// ─── 小工具 ───────────────────────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRecord(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function listenServer(server: HttpServer, port: number, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (err: Error) => reject(err);
    server.once("error", onError);
    server.listen(port, host, () => {
      server.removeListener("error", onError);
      const addr = server.address();
      resolve(typeof addr === "object" && addr ? addr.port : port);
    });
  });
}

function closeServer(server: HttpServer): Promise<void> {
  return new Promise((resolve) => {
    try {
      (server as any).closeAllConnections?.();
    } catch {
      // ignore
    }
    try {
      server.close(() => resolve());
    } catch {
      resolve();
    }
  });
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

// ─── 观测数据模型 ─────────────────────────────────────────────────────────────

interface ResponseSummary {
  jsonrpcError?: string;
  isError?: boolean;
  toolNames?: string[];
  instructionsLength?: number;
  dataKeys?: string[];
  dataHasAuthoring?: boolean;
  dataHasPlan?: boolean;
  dataSnapshot?: string;
}

interface TapRecord {
  seq: number;
  ts: string;
  role: RoleKey | null;
  method: string;
  rpcMethod: string | null;
  toolName: string | null;
  profile: string | null;
  status: number;
  durationMs: number;
  isError: boolean;
  responseBytes: number;
  responseSummary: ResponseSummary;
}

interface UpstreamCall {
  ts: number;
  rpcMethod: string | null;
  toolName: string | null;
}

interface Harness {
  proxyUrl: string;
  directProxyUrl: string;
  proxyPort: number;
  exposedPort: number;
  records: TapRecord[];
  upstreamCalls: UpstreamCall[];
  upstreamToolCalls: string[];
  close: () => Promise<void>;
}

function summarizeResponse(respJson: unknown): ResponseSummary {
  const summary: ResponseSummary = {};
  if (!isRecord(respJson)) return summary;
  if (respJson.error !== undefined) {
    summary.isError = true;
    const err = respJson.error;
    summary.jsonrpcError =
      isRecord(err) && typeof err.message === "string"
        ? err.message
        : typeof err === "string"
          ? err
          : JSON.stringify(err);
  }
  const result = respJson.result;
  if (isRecord(result)) {
    if (result.isError === true) summary.isError = true;
    if (Array.isArray(result.tools)) {
      summary.toolNames = result.tools
        .map((tool) => (isRecord(tool) && typeof tool.name === "string" ? tool.name : null))
        .filter((name): name is string => Boolean(name));
    }
    if (typeof result.instructions === "string") {
      summary.instructionsLength = result.instructions.length;
    }
    if (isRecord(result.data)) {
      summary.dataKeys = Object.keys(result.data);
      try {
        const dataJson = JSON.stringify(result.data);
        summary.dataHasAuthoring = /"authoring"/.test(dataJson);
        summary.dataHasPlan = /"(plan_id|confirm_digest|planId|confirmDigest)"\s*:\s*"[^"]+"/.test(
          dataJson
        );
        summary.dataSnapshot = dataJson.slice(0, 2500);
      } catch {
        // ignore circular/unserializable
      }
    }
  }
  return summary;
}

// ─── 假 KTX 上游 + 真实 Proxy + 本地 tap ──────────────────────────────────────

async function startHarness(options?: {
  listenPort?: number;
  onRecord?: (record: TapRecord) => void;
}): Promise<Harness> {
  const upstreamCalls: UpstreamCall[] = [];
  const upstreamToolCalls: string[] = [];
  let upstreamSessionCounter = 0;

  const upstream = createServer(async (req, res) => {
    if (req.method === "GET") {
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive"
      });
      res.write(": req0375-fake-ktx-sse\n\n");
      req.on("close", () => {
        try {
          res.end();
        } catch {
          // ignore
        }
      });
      return;
    }
    if (req.method === "DELETE") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end("{}");
      return;
    }

    let bodyBuf: Buffer;
    try {
      bodyBuf = await readBody(req);
    } catch {
      try {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "req0375_fake_upstream_body_error" }));
      } catch {
        // ignore
      }
      return;
    }
    const rawText = bodyBuf.toString("utf8");
    let parsed: Record<string, any> | undefined;
    try {
      const value = JSON.parse(rawText);
      if (isRecord(value)) parsed = value;
    } catch {
      parsed = undefined;
    }
    const rpcMethod = typeof parsed?.method === "string" ? parsed.method : null;
    const toolName =
      rpcMethod === "tools/call" && isRecord(parsed?.params) &&
      typeof parsed?.params?.name === "string"
        ? (parsed?.params?.name as string)
        : null;
    upstreamCalls.push({ ts: Date.now(), rpcMethod, toolName });
    if (rpcMethod === "tools/call" && toolName) upstreamToolCalls.push(toolName);

    if (rpcMethod === "initialize") {
      const sessionId = `req0375-fake-ktx-session-${++upstreamSessionCounter}`;
      res.writeHead(200, {
        "content-type": "application/json",
        "mcp-session-id": sessionId
      });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: parsed?.id ?? "init",
          result: {
            protocolVersion: "2024-11-05",
            capabilities: { tools: {} },
            serverInfo: { name: "req0375-fake-ktx", version: "0.0.0" }
          }
        })
      );
      return;
    }
    if (rpcMethod === "notifications/initialized" || parsed?.id === undefined) {
      res.writeHead(202);
      res.end();
      return;
    }
    if (rpcMethod === "tools/list") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: parsed.id,
          result: {
            tools: [
              {
                name: "lucy_catalog",
                description: "req0375 fake upstream catalog",
                inputSchema: { type: "object", properties: {} }
              }
            ]
          }
        })
      );
      return;
    }
    if (rpcMethod === "tools/call") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: parsed.id,
          result: {
            content: [
              {
                type: "text",
                text: JSON.stringify({ ok: true, upstream: "req0375-fake-ktx", tool: toolName })
              }
            ]
          }
        })
      );
      return;
    }
    if (rpcMethod === "ping") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: parsed.id, result: {} }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: parsed?.id ?? "x", result: {} }));
  });

  const upstreamPort = await listenServer(upstream, 0, "127.0.0.1");
  process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
  process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

  const { buildProxy, setDataQaInstructionsMirrorPath } = await import("../proxy/mcp-proxy");
  setDataQaInstructionsMirrorPath(path.resolve("config/data-qa-instructions.md"));
  const { server: proxyServer, host } = buildProxy();
  const listenHost = typeof host === "string" && host.trim() ? host : "127.0.0.1";
  await new Promise<void>((resolve, reject) => {
    proxyServer.once("error", reject);
    proxyServer.listen(0, listenHost, () => {
      proxyServer.removeListener("error", reject);
      resolve();
    });
  });
  const proxyAddr = proxyServer.address();
  const proxyPort =
    typeof proxyAddr === "object" && proxyAddr ? proxyAddr.port : Number(proxyAddr);

  // 本地可观测 tap：只转发到 127.0.0.1 上的真实 proxy，绝不触达外部。
  const records: TapRecord[] = [];
  let seq = 0;
  const tap = createServer(async (req, res) => {
    const started = Date.now();
    const method = req.method ?? "GET";
    let bodyBuf: Buffer = Buffer.alloc(0);
    if (method !== "GET" && method !== "HEAD") {
      try {
        bodyBuf = await readBody(req);
      } catch {
        bodyBuf = Buffer.alloc(0);
      }
    }
    const bodyText = bodyBuf.toString("utf8");
    let parsed: Record<string, any> | undefined;
    if (bodyText.trim()) {
      try {
        const value = JSON.parse(bodyText);
        if (isRecord(value)) parsed = value;
      } catch {
        parsed = undefined;
      }
    }
    const authHeader = String(req.headers.authorization ?? "");
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const role = ROLE_BY_TOKEN.get(token) ?? null;
    const rpcMethod = typeof parsed?.method === "string" ? parsed.method : null;
    const toolName =
      rpcMethod === "tools/call" && isRecord(parsed?.params) &&
      typeof parsed?.params?.name === "string"
        ? (parsed?.params?.name as string)
        : null;
    const profileHeader = req.headers["x-mcp-tool-profile"];
    const profile = Array.isArray(profileHeader)
      ? profileHeader.join(",")
      : typeof profileHeader === "string"
        ? profileHeader
        : null;

    const forwardHeaders: Record<string, any> = { ...req.headers };
    delete forwardHeaders.host;
    delete forwardHeaders["accept-encoding"];
    delete forwardHeaders["content-length"];
    forwardHeaders.host = `127.0.0.1:${proxyPort}`;
    if (method !== "GET" && method !== "HEAD") {
      forwardHeaders["content-length"] = String(bodyBuf.length);
    }

    let recorded = false;
    const pushRecord = (
      status: number,
      durationMs: number,
      responseBytes: number,
      responseSummary: ResponseSummary
    ) => {
      if (recorded) return;
      recorded = true;
      const record: TapRecord = {
        seq: ++seq,
        ts: new Date().toISOString(),
        role,
        method,
        rpcMethod,
        toolName,
        profile,
        status,
        durationMs,
        isError:
          responseSummary.isError === true ||
          Boolean(responseSummary.jsonrpcError) ||
          status >= 400,
        responseBytes,
        responseSummary
      };
      records.push(record);
      try {
        options?.onRecord?.(record);
      } catch {
        // observer must never break request path
      }
    };

    const forward = httpRequest(
      {
        host: "127.0.0.1",
        port: proxyPort,
        path: req.url ?? "/mcp",
        method,
        headers: forwardHeaders
      },
      (upstreamRes) => {
        const respHeaders: Record<string, any> = { ...upstreamRes.headers };
        delete respHeaders["transfer-encoding"];
        delete respHeaders["connection"];
        delete respHeaders["keep-alive"];
        delete respHeaders["content-length"];

        if (method === "GET" || method === "HEAD") {
          res.writeHead(upstreamRes.statusCode ?? 502, respHeaders);
          upstreamRes.pipe(res);
          let bytes = 0;
          upstreamRes.on("data", (chunk) => {
            bytes += chunk.length;
          });
          upstreamRes.on("end", () => {
            pushRecord(upstreamRes.statusCode ?? 502, Date.now() - started, bytes, {});
          });
          return;
        }

        const respChunks: Buffer[] = [];
        upstreamRes.on("data", (chunk) => respChunks.push(Buffer.from(chunk)));
        upstreamRes.on("end", () => {
          const respBuf = Buffer.concat(respChunks);
          const respText = respBuf.toString("utf8");
          let respJson: unknown;
          if (respText.trim()) {
            try {
              respJson = JSON.parse(respText);
            } catch {
              respJson = undefined;
            }
          }
          const summary = summarizeResponse(respJson);
          pushRecord(
            upstreamRes.statusCode ?? 502,
            Date.now() - started,
            respBuf.length,
            summary
          );
          try {
            res.writeHead(upstreamRes.statusCode ?? 502, respHeaders);
            res.end(respBuf);
          } catch {
            // client may have gone away
          }
        });
        upstreamRes.on("error", () => {
          pushRecord(502, Date.now() - started, 0, { jsonrpcError: "upstream_response_error" });
          if (!res.headersSent) {
            try {
              res.writeHead(502, { "content-type": "application/json" });
            } catch {
              // ignore
            }
          }
          try {
            res.end(JSON.stringify({ error: "tap_upstream_response_error" }));
          } catch {
            // ignore
          }
        });
      }
    );

    forward.on("error", (err: Error) => {
      pushRecord(502, Date.now() - started, 0, {
        jsonrpcError: `tap_upstream_error:${err.message}`
      });
      if (!res.headersSent) {
        try {
          res.writeHead(502, { "content-type": "application/json" });
        } catch {
          // ignore
        }
      }
      try {
        res.end(JSON.stringify({ error: "tap_upstream_error", message: err.message }));
      } catch {
        // ignore
      }
    });

    if (bodyBuf.length > 0) forward.write(bodyBuf);
    forward.end();
  });

  const exposedPort = await listenServer(tap, options?.listenPort ?? 0, "127.0.0.1");

  let closed = false;
  const harness: Harness = {
    proxyUrl: `http://127.0.0.1:${exposedPort}/mcp`,
    directProxyUrl: `http://127.0.0.1:${proxyPort}/mcp`,
    proxyPort,
    exposedPort,
    records,
    upstreamCalls,
    upstreamToolCalls,
    close: async () => {
      if (closed) return;
      closed = true;
      await closeServer(tap);
      await closeServer(proxyServer as unknown as HttpServer);
      await closeServer(upstream);
    }
  };
  activeHarness = harness;
  return harness;
}

// ─── 纯 MCP 客户端（仅 initialize / notifications/initialized / tools/list / tools/call）──

interface RpcResponse {
  status: number;
  headers: Headers;
  text: string;
  json: any;
  durationMs: number;
}

interface McpClient {
  role: RoleKey;
  initialize: (clientName?: string, profile?: string) => Promise<RpcResponse>;
  listTools: (profile?: string) => Promise<RpcResponse>;
  callTool: (
    name: string,
    args: Record<string, unknown>,
    profile?: string
  ) => Promise<RpcResponse>;
}

function createMcpClient(harness: Harness, role: RoleKey): McpClient {
  const token = TOKENS[role];
  let nextId = 0;

  async function send(
    method: string,
    params?: Record<string, unknown>,
    options?: { notification?: boolean; profile?: string }
  ): Promise<RpcResponse> {
    const isNotification = options?.notification === true || method.startsWith("notifications/");
    const payload: Record<string, unknown> = { jsonrpc: "2.0", method };
    if (!isNotification) payload.id = `req0375-${role}-${++nextId}`;
    if (params !== undefined) payload.params = params;
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json",
      authorization: `Bearer ${token}`
    };
    if (options?.profile) headers["x-mcp-tool-profile"] = options.profile;
    const started = Date.now();
    const res = await fetch(harness.proxyUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(payload)
    });
    const text = await res.text();
    const durationMs = Date.now() - started;
    let json: any = undefined;
    if (text.trim()) {
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined;
      }
    }
    return { status: res.status, headers: res.headers, text, json, durationMs };
  }

  return {
    role,
    initialize: async (clientName?: string, profile?: string) => {
      const init = await send(
        "initialize",
        {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: {
            name: clientName ?? `req0375-pure-mcp-${role}`,
            version: "0.1.0"
          }
        },
        profile ? { profile } : undefined
      );
      if (init.status >= 200 && init.status < 300) {
        await send(
          "notifications/initialized",
          undefined,
          profile ? { notification: true, profile } : { notification: true }
        );
      }
      return init;
    },
    listTools: (profile?: string) =>
      send("tools/list", {}, profile ? { profile } : undefined),
    callTool: (name: string, args: Record<string, unknown>, profile?: string) =>
      send(
        "tools/call",
        { name, arguments: args },
        profile ? { profile } : undefined
      )
  };
}

// ─── 响应断言辅助 ─────────────────────────────────────────────────────────────

function toolOutcome(resp: RpcResponse) {
  const result = resp.json?.result;
  const isError =
    Boolean(resp.json?.error) ||
    (isRecord(result) && result.isError === true) ||
    resp.status >= 400;
  const data = isRecord(result) && isRecord(result.data) ? result.data : undefined;
  const contentText =
    isRecord(result) && Array.isArray(result.content)
      ? result.content
          .map((item: any) => (isRecord(item) && typeof item.text === "string" ? item.text : ""))
          .join("\n")
      : "";
  return { isError, result, data, contentText };
}

function responseSearchText(resp: RpcResponse): string {
  const parts: string[] = [];
  try {
    parts.push(JSON.stringify(resp.json ?? {}));
  } catch {
    parts.push(String(resp.json));
  }
  parts.push(resp.text ?? "");
  return parts.join("\n");
}

function looksDenied(resp: RpcResponse): boolean {
  const outcome = toolOutcome(resp);
  if (outcome.isError) return true;
  const s = responseSearchText(resp);
  if (/"status"\s*:\s*"denied"/.test(s)) return true;
  return false;
}

function denialReason(resp: RpcResponse): string {
  const data = resp.json?.result?.data;
  if (isRecord(data)) {
    if (typeof data.reason === "string") return data.reason;
    if (typeof data.code === "string") return data.code;
    if (isRecord(data.error) && typeof data.error.code === "string") return data.error.code;
  }
  if (isRecord(resp.json?.error)) {
    if (typeof resp.json.error.message === "string") return resp.json.error.message;
    if (isRecord(resp.json.error.data) && typeof resp.json.error.data.reason === "string") {
      return resp.json.error.data.reason;
    }
  }
  const m = responseSearchText(resp).match(/"(?:reason|code)"\s*:\s*"([^"]+)"/);
  return m ? m[1] : responseSearchText(resp).slice(0, 200);
}

function toolNamesFromList(resp: RpcResponse): string[] {
  const tools = resp.json?.result?.tools;
  if (!Array.isArray(tools)) return [];
  return tools
    .map((tool) => (isRecord(tool) && typeof tool.name === "string" ? tool.name : null))
    .filter((name): name is string => Boolean(name));
}

function deepFindObjectWithKey(
  value: unknown,
  keyPredicate: (key: string) => boolean,
  depth = 0
): { key: string; value: Record<string, any> } | undefined {
  if (!value || typeof value !== "object" || depth > 8) return undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = deepFindObjectWithKey(item, keyPredicate, depth + 1);
      if (hit) return hit;
    }
    return undefined;
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (keyPredicate(key) && isRecord(child)) return { key, value: child };
  }
  for (const child of Object.values(value as Record<string, unknown>)) {
    const hit = deepFindObjectWithKey(child, keyPredicate, depth + 1);
    if (hit) return hit;
  }
  return undefined;
}

function deepHasKeyMatching(value: unknown, re: RegExp, depth = 0): boolean {
  if (!value || typeof value !== "object" || depth > 8) return false;
  if (Array.isArray(value)) {
    return value.some((item) => deepHasKeyMatching(item, re, depth + 1));
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (re.test(key)) return true;
    if (deepHasKeyMatching(child, re, depth + 1)) return true;
  }
  return false;
}

function findStepsArray(authoring: unknown): unknown[] | undefined {
  if (!authoring || typeof authoring !== "object") return undefined;
  const queue: unknown[] = [authoring];
  const seen = new Set<unknown>();
  while (queue.length > 0) {
    const cur = queue.shift();
    if (!cur || typeof cur !== "object" || seen.has(cur)) continue;
    seen.add(cur);
    if (Array.isArray(cur)) {
      for (const item of cur) queue.push(item);
      continue;
    }
    for (const [key, child] of Object.entries(cur as Record<string, unknown>)) {
      if (/^(steps|executed_steps|executions|trace_steps)$/i.test(key) && Array.isArray(child)) {
        return child;
      }
    }
    for (const child of Object.values(cur as Record<string, unknown>)) queue.push(child);
  }
  return undefined;
}

function findAuthoringEvidence(data: unknown): Record<string, any> | undefined {
  const direct = deepFindObjectWithKey(data, (key) =>
    /^authoring$|^authoring_(result|evidence|receipt)$/i.test(key)
  );
  if (direct) return direct.value;
  // 兼容实现可能把同一执行回执挂在 review / authoring_receipt 等键下：
  // 仅当对象同时具备 steps 数组与修订/规则信息时才认作作者证据。
  if (isRecord(data)) {
    const queue: unknown[] = [data];
    const seen = new Set<unknown>();
    while (queue.length > 0) {
      const cur = queue.shift();
      if (!cur || typeof cur !== "object" || seen.has(cur)) continue;
      seen.add(cur);
      if (Array.isArray(cur)) {
        for (const item of cur) queue.push(item);
        continue;
      }
      const record = cur as Record<string, any>;
      if (
        Array.isArray(findStepsArray(record)) &&
        deepHasKeyMatching(record, /revision|rule|correlation|request_id|digest/i)
      ) {
        return record;
      }
      for (const child of Object.values(record)) queue.push(child);
    }
  }
  return undefined;
}

function findNonEmptyPlanField(value: unknown, depth = 0): { key: string; value: string } | undefined {
  if (!value || typeof value !== "object" || depth > 8) return undefined;
  const planKeys = new Set([
    "plan_id",
    "planId",
    "confirm_digest",
    "confirmDigest",
    "commit_digest",
    "commitDigest"
  ]);
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = findNonEmptyPlanField(item, depth + 1);
      if (hit) return hit;
    }
    return undefined;
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (planKeys.has(key) && typeof child === "string" && child.trim()) {
      return { key, value: child };
    }
    const hit = findNonEmptyPlanField(child, depth + 1);
    if (hit) return hit;
  }
  return undefined;
}

function expectPreviewOk(resp: RpcResponse, label: string): void {
  expect(resp.status, `${label}: HTTP status`).toBe(200);
  expect(resp.json?.error, `${label}: JSON-RPC error`).toBeUndefined();
  const result = resp.json?.result;
  expect(result, `${label}: result 存在`).toBeTruthy();
  expect(result?.isError, `${label}: 不应为 isError (${resp.text.slice(0, 300)})`).not.toBe(true);
  const data = result?.data;
  expect(data, `${label}: result.data 存在`).toBeTruthy();
  expect(data.mode, `${label}: preview mode`).toBe("preview");
  expect(typeof data.plan_id, `${label}: plan_id`).toBe("string");
  expect(typeof data.confirm_digest, `${label}: confirm_digest`).toBe("string");
  expect(Array.isArray(data.per_target), `${label}: per_target`).toBe(true);
  expect(data.per_target.length, `${label}: 至少一个目标`).toBeGreaterThanOrEqual(1);
  expect(data.blockers ?? [], `${label}: 无 blocker`).toEqual([]);
  expect(data.per_target[0]?.blockers ?? [], `${label}: 目标无 blocker`).toEqual([]);
}

function stepHasStableId(step: unknown): boolean {
  if (!isRecord(step)) return false;
  return Object.entries(step).some(
    ([key, value]) =>
      /^(id|step_id|stable_id|name|key|step)$/i.test(key) &&
      typeof value === "string" &&
      value.trim().length > 0
  );
}

function stepHasResult(step: unknown): boolean {
  if (!isRecord(step)) return false;
  return Object.entries(step).some(
    ([key, value]) =>
      /^(result|status|outcome|ok|state|passed|success)$/i.test(key) &&
      value !== undefined &&
      value !== null
  );
}

function isConfigToolName(name: string): boolean {
  return (
    name === "gov_config_prepare" ||
    name === "lucy_ops_connection_tables" ||
    name === "lucy_ops_source_import" ||
    name === "gov_connection_tables_apply" ||
    name === "gov_source_semantic_apply" ||
    name === "gov_schema_manifest_apply" ||
    name === "gov_source_semantic_get" ||
    name === "gov_wiki_content_apply" ||
    name === "gov_wiki_access_apply" ||
    name === "lucy_ops_concept_scan" ||
    name.startsWith("gov_concept_") ||
    name.startsWith("lucy_ops_concept_")
  );
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function summarizeTimings(samples: Record<string, number[]>) {
  const out: Record<string, any> = {};
  for (const [key, values] of Object.entries(samples)) {
    out[key] = {
      samples: values,
      count: values.length,
      min: values.length ? Math.min(...values) : 0,
      median: median(values),
      max: values.length ? Math.max(...values) : 0,
      mean: values.length
        ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length)
        : 0
    };
  }
  return out;
}

// ─── 自动纯 MCP 基线 / 候选验证 ───────────────────────────────────────────────

describe("REQ-0375 B0 隔离真实 HTTP MCP proxy 纯 MCP 验证", () => {
  it(
    "tools/list：A/A+/B/C 身份投影、双 profile 与 gov_config_prepare 可见性",
    async () => {
      const harness = await startHarness();
      const initSummary: Record<string, any> = {};
      const lists: Record<string, any> = {};

      const clients: Record<RoleKey, McpClient> = {
        a: createMcpClient(harness, "a"),
        a_plus: createMcpClient(harness, "a_plus"),
        b: createMcpClient(harness, "b"),
        c: createMcpClient(harness, "c")
      };

      for (const role of ["a", "a_plus", "b", "c"] as RoleKey[]) {
        const init = await clients[role].initialize();
        expect(init.status, `${role}: initialize HTTP status`).toBe(200);
        expect(init.json?.error, `${role}: initialize 无 RPC error`).toBeUndefined();
        expect(init.json?.result, `${role}: initialize 有 result`).toBeTruthy();
        initSummary[role] = {
          durationMs: init.durationMs,
          instructionsLength:
            typeof init.json?.result?.instructions === "string"
              ? init.json.result.instructions.length
              : 0
        };
      }

      for (const role of ["a", "a_plus", "b", "c"] as RoleKey[]) {
        const canonicalResp = await clients[role].listTools();
        expect(canonicalResp.status, `${role}: canonical tools/list HTTP`).toBe(200);
        expect(canonicalResp.json?.error, `${role}: canonical tools/list RPC error`).toBeUndefined();
        const canonicalNames = toolNamesFromList(canonicalResp);
        expect(canonicalNames.length, `${role}: canonical tools 非空`).toBeGreaterThan(0);

        const legacyResp = await clients[role].listTools("legacy");
        expect(legacyResp.status, `${role}: legacy tools/list HTTP`).toBe(200);
        expect(legacyResp.json?.error, `${role}: legacy tools/list RPC error`).toBeUndefined();
        const legacyNames = toolNamesFromList(legacyResp);

        lists[role] = {
          canonical: canonicalNames,
          legacy: legacyNames,
          canonicalDefs: Array.isArray(canonicalResp.json?.result?.tools)
            ? canonicalResp.json.result.tools
            : []
        };
      }

      // A：仅 shop 表范围 + 语义导入；无读通道、无 Wiki / Manifest / 其它。
      expect(lists.a.canonical).toContain("gov_connection_tables_apply");
      expect(lists.a.canonical).toContain("gov_source_semantic_apply");
      expect(lists.a.canonical).not.toContain("gov_source_semantic_get");
      expect(lists.a.canonical).not.toContain("gov_schema_manifest_apply");
      expect(lists.a.canonical).not.toContain("gov_wiki_content_apply");
      expect(lists.a.canonical).not.toContain("skill_search");
      expect(lists.a.canonical).not.toContain("skill_get");
      expect(lists.a.legacy).toContain("lucy_ops_connection_tables");
      expect(lists.a.legacy).toContain("lucy_ops_source_import");

      // A+：A 的能力 + 业务规程发现/读取通道。
      expect(lists.a_plus.canonical).toContain("gov_connection_tables_apply");
      expect(lists.a_plus.canonical).toContain("gov_source_semantic_apply");
      expect(lists.a_plus.canonical).toContain("skill_search");
      expect(lists.a_plus.canonical).toContain("skill_get");
      expect(lists.a_plus.legacy).toContain("lucy_skill_search");

      // B：可读治理身份（语义读 + Manifest 追加 + Wiki 正文）；无连接表/语义导入写。
      expect(lists.b.canonical).toContain("gov_source_semantic_get");
      expect(lists.b.canonical).toContain("gov_schema_manifest_apply");
      expect(lists.b.canonical).toContain("gov_wiki_content_apply");
      expect(lists.b.canonical).not.toContain("gov_connection_tables_apply");
      expect(lists.b.canonical).not.toContain("gov_source_semantic_apply");

      // C：仅问数，无任何配置工具或准备入口。
      expect(lists.c.canonical).toContain("data_query_run");
      for (const names of [lists.c.canonical, lists.c.legacy]) {
        expect(names).not.toContain("gov_config_prepare");
        expect(names).not.toContain("gov_connection_tables_apply");
        expect(names).not.toContain("gov_source_semantic_apply");
        expect(names).not.toContain("gov_schema_manifest_apply");
        expect(names).not.toContain("gov_source_semantic_get");
        expect(names).not.toContain("gov_wiki_content_apply");
        expect(names).not.toContain("lucy_ops_connection_tables");
        expect(names).not.toContain("lucy_ops_source_import");
      }

      // gov_config_prepare：基线不存在；候选对 A/A+/B 双 profile 同名可见。
      let prepareToolDef: Record<string, any> | undefined;
      for (const role of ["a", "a_plus", "b"] as RoleKey[]) {
        if (BASELINE) {
          expect(
            lists[role].canonical,
            `[baseline] ${role} 不应列出 gov_config_prepare`
          ).not.toContain("gov_config_prepare");
          expect(
            lists[role].legacy,
            `[baseline] ${role} legacy 不应列出 gov_config_prepare`
          ).not.toContain("gov_config_prepare");
        } else {
          expect(
            lists[role].canonical,
            `[candidate] ${role} canonical 应列出 gov_config_prepare`
          ).toContain("gov_config_prepare");
          expect(
            lists[role].legacy,
            `[candidate] ${role} legacy 应列出 gov_config_prepare`
          ).toContain("gov_config_prepare");
          if (role === "a") {
            prepareToolDef = lists[role].canonicalDefs.find(
              (tool: any) => isRecord(tool) && tool.name === "gov_config_prepare"
            );
          }
        }
      }
      if (!BASELINE) {
        expect(prepareToolDef, "候选应提供 gov_config_prepare 工具描述").toBeTruthy();
        expect(isRecord(prepareToolDef?.inputSchema?.properties?.intent)).toBe(true);
        expect(isRecord(prepareToolDef?.inputSchema?.properties?.targets)).toBe(true);
        expect(String(prepareToolDef?.description ?? "")).toMatch(/准备|prepare/i);
        expect(prepareToolDef?.description).toContain("不得推测比率分母");
        const materialHint = prepareToolDef?.inputSchema?.properties?.materials?.description;
        expect(materialHint).toContain("字段类型请省略");
        expect(materialHint).toContain("省略 materials");
        expect(materialHint).toContain("补充独立口径");
        expect(materialHint).toContain("expression（可执行公式）");
        expect(materialHint).toContain("异常分支、停止规则");
        expect(materialHint).toContain("case_type:single_turn");
      }

      report.sections.toolsList = {
        baseline: BASELINE,
        init: initSummary,
        lists: Object.fromEntries(
          (Object.keys(lists) as RoleKey[]).map((role) => [
            role,
            { canonical: lists[role].canonical, legacy: lists[role].legacy }
          ])
        ),
        prepareToolDef: prepareToolDef
          ? {
              name: prepareToolDef.name,
              description: prepareToolDef.description,
              inputSchema: prepareToolDef.inputSchema
            }
          : null
      };
      await writeReport();
      await harness.close();
    },
    AUTO_TEST_TIMEOUT
  );

  it(
    "原两个预览（表范围 + 语义导入）对 A/A+ 真实可达、canonical/legacy 同名同效、零写入",
    async () => {
      const harness = await startHarness();
      const clientA = createMcpClient(harness, "a");
      const clientAplus = createMcpClient(harness, "a_plus");
      const initA = await clientA.initialize();
      const initAplus = await clientAplus.initialize();
      expect(initA.status).toBe(200);
      expect(initAplus.status).toBe(200);

      const ktxPath = path.join(projectRoot, "ktx.yaml");
      const manifestPath = path.join(
        projectRoot,
        "semantic-layer",
        SHOP_CONNECTION,
        "_schema",
        `${SHOP_SCHEMA}.yaml`
      );
      const overlayPath = path.join(
        projectRoot,
        "semantic-layer",
        SHOP_CONNECTION,
        `${SHOP_TABLE}.yaml`
      );
      const ktxBefore = await readFile(ktxPath, "utf8");
      const manifestBefore = await readFile(manifestPath, "utf8");
      const upstreamToolCallsBefore = harness.upstreamToolCalls.length;

      const previews: any[] = [];
      const runPreview = async (
        client: McpClient,
        label: string,
        toolName: string,
        args: Record<string, unknown>
      ) => {
        const resp = await client.callTool(toolName, args);
        expectPreviewOk(resp, label);
        const data = resp.json.result.data;
        const authoring = findAuthoringEvidence(data);
        previews.push({
          label,
          tool: toolName,
          durationMs: resp.durationMs,
          planId: data.plan_id,
          blockers: data.blockers,
          authoringPresent: Boolean(authoring)
        });
        if (!BASELINE) {
          expect(
            authoring,
            `[candidate] ${label}: 直接预览应附作者审查回执`
          ).toBeTruthy();
          expect(data.authoring, label).toMatchObject({ plan_schema_version: 2, plan_id: data.plan_id });
          expect(data.authoring.status).not.toBe("unavailable");
        }
        return resp;
      };

      await runPreview(
        clientA,
        "A legacy lucy_ops_connection_tables",
        "lucy_ops_connection_tables",
        TABLES_PREVIEW_ARGS
      );
      await runPreview(
        clientA,
        "A legacy lucy_ops_source_import",
        "lucy_ops_source_import",
        SOURCE_PREVIEW_ARGS
      );
      await runPreview(
        clientA,
        "A canonical gov_connection_tables_apply",
        "gov_connection_tables_apply",
        TABLES_PREVIEW_ARGS
      );
      await runPreview(
        clientA,
        "A canonical gov_source_semantic_apply",
        "gov_source_semantic_apply",
        SOURCE_PREVIEW_ARGS
      );
      await runPreview(
        clientAplus,
        "A+ legacy lucy_ops_connection_tables",
        "lucy_ops_connection_tables",
        TABLES_PREVIEW_ARGS
      );
      await runPreview(
        clientAplus,
        "A+ legacy lucy_ops_source_import",
        "lucy_ops_source_import",
        SOURCE_PREVIEW_ARGS
      );

      // 两个预览都不得转发给上游 KTX。
      expect(
        harness.upstreamToolCalls.slice(upstreamToolCallsBefore),
        "控制面预览不得转发上游"
      ).toEqual([]);

      // 预览无写入：ktx.yaml / Manifest 字节不变，overlay 未被创建。
      expect(await readFile(ktxPath, "utf8"), "预览后 ktx.yaml 字节不变").toBe(ktxBefore);
      expect(await readFile(manifestPath, "utf8"), "预览后 Manifest 字节不变").toBe(
        manifestBefore
      );
      let overlayExists = false;
      try {
        await readFile(overlayPath, "utf8");
        overlayExists = true;
      } catch {
        overlayExists = false;
      }
      expect(overlayExists, "预览后不应创建 overlay").toBe(false);

      report.sections.previews = {
        baseline: BASELINE,
        previews,
        upstreamToolCallsDelta: 0,
        filesUnchanged: true,
        overlayCreated: false
      };
      await writeReport();
      await harness.close();
    },
    AUTO_TEST_TIMEOUT
  );

  it(
    "B 可读：gov_source_semantic_get list/detail 可用；A 不可读且 B 不可用连接表写",
    async () => {
      const harness = await startHarness();
      const clientB = createMcpClient(harness, "b");
      const clientA = createMcpClient(harness, "a");
      expect((await clientB.initialize()).status).toBe(200);
      expect((await clientA.initialize()).status).toBe(200);

      const listResp = await clientB.callTool("gov_source_semantic_get", {
        connection_id: SHOP_CONNECTION,
        view: "list"
      });
      expect(listResp.status).toBe(200);
      expect(toolOutcome(listResp).isError, `B list 失败: ${listResp.text.slice(0, 300)}`).toBe(
        false
      );
      const listData = listResp.json?.result?.data;
      expect(listData?.view).toBe("list");
      expect(listData?.connection_id).toBe(SHOP_CONNECTION);
      expect(listData?.read_state).toBe("ok");
      const items = listData?.data?.items;
      expect(Array.isArray(items)).toBe(true);
      expect(items.length, "B 应能读到 shop.sales.orders").toBeGreaterThanOrEqual(1);
      expect(
        items.some(
          (item: any) =>
            isRecord(item) &&
            item.table === SHOP_TABLE &&
            item.schema === SHOP_SCHEMA
        ),
        "list 结果应包含 orders"
      ).toBe(true);

      const detailResp = await clientB.callTool("gov_source_semantic_get", {
        connection_id: SHOP_CONNECTION,
        view: "detail",
        schema_name: SHOP_SCHEMA,
        table_name: SHOP_TABLE
      });
      expect(detailResp.status).toBe(200);
      expect(
        toolOutcome(detailResp).isError,
        `B detail 失败: ${detailResp.text.slice(0, 300)}`
      ).toBe(false);
      const detailData = detailResp.json?.result?.data;
      expect(detailData?.view).toBe("detail");
      expect(String(detailData?.data?.manifest_yaml ?? "")).toContain("paid_cents");

      // A 无 read grant，不得读取语义原件。
      const aRead = await clientA.callTool("gov_source_semantic_get", {
        connection_id: SHOP_CONNECTION,
        view: "list"
      });
      expect(looksDenied(aRead), "A 不应能调用 gov_source_semantic_get").toBe(true);
      expect(denialReason(aRead)).toMatch(/ops_not_granted|ops_grant_unmatched/);

      // B 无连接表写 grant，不得调用表范围预览。
      const bTables = await clientB.callTool(
        "lucy_ops_connection_tables",
        TABLES_PREVIEW_ARGS
      );
      expect(looksDenied(bTables), "B 不应能调用表范围写工具").toBe(true);
      expect(denialReason(bTables)).toMatch(/ops_not_granted|tool_forbidden/);

      report.sections.identityRead = {
        bListOk: true,
        bListTotal: listData?.data?.total ?? items.length,
        bDetailManifestContainsPaidCents: true,
        aReadDenied: true,
        aReadReason: denialReason(aRead),
        bTablesDenied: true,
        bTablesReason: denialReason(bTables),
        timings: {
          bListMs: listResp.durationMs,
          bDetailMs: detailResp.durationMs,
          aReadDeniedMs: aRead.durationMs,
          bTablesDeniedMs: bTables.durationMs
        }
      };
      await writeReport();
      await harness.close();
    },
    AUTO_TEST_TIMEOUT
  );

  it(
    "C 无权：配置预览 / 语义读 / gov_config_prepare 一律拒绝且零转发上游",
    async () => {
      const harness = await startHarness();
      const clientC = createMcpClient(harness, "c");
      expect((await clientC.initialize()).status).toBe(200);
      const upstreamToolCallsBefore = harness.upstreamToolCalls.length;

      const cases: Array<[string, string, Record<string, unknown>]> = [
        ["legacy tables preview", "lucy_ops_connection_tables", TABLES_PREVIEW_ARGS],
        ["legacy source preview", "lucy_ops_source_import", SOURCE_PREVIEW_ARGS],
        [
          "semantic read",
          "gov_source_semantic_get",
          { connection_id: SHOP_CONNECTION, view: "list" }
        ],
        ["gov_config_prepare", "gov_config_prepare", PREPARE_ORDER_REQUEST]
      ];
      const results: any[] = [];
      for (const [label, toolName, args] of cases) {
        const resp = await clientC.callTool(toolName, args);
        expect(resp.status, `${label}: HTTP status`).toBe(200);
        expect(looksDenied(resp), `${label}: C 应被拒绝 (${resp.text.slice(0, 300)})`).toBe(
          true
        );
        const reason = denialReason(resp);
        expect(reason, `${label}: 应有稳定拒绝原因`).toMatch(
          /ops_not_granted|tool_unclassified|tool_forbidden/
        );
        // 拒绝不得泄露授权工具细节；不返回成功候选/计划。
        expect(findNonEmptyPlanField(resp.json)).toBeUndefined();
        results.push({
          label,
          tool: toolName,
          isError: toolOutcome(resp).isError,
          reason,
          durationMs: resp.durationMs
        });
      }

      expect(
        harness.upstreamToolCalls.slice(upstreamToolCallsBefore),
        "C 的拒绝请求不得转发上游"
      ).toEqual([]);

      report.sections.cDenials = {
        baseline: BASELINE,
        results,
        upstreamToolCallsDelta: 0
      };
      await writeReport();
      await harness.close();
    },
    AUTO_TEST_TIMEOUT
  );

  it("Day-0：只写角色给已有物理表增加首份语义定义，准备和预览均可用", async () => {
    if (BASELINE) return;
    const file = path.join(projectRoot, "semantic-layer", SHOP_CONNECTION, SHOP_TABLE + ".yaml");
    const harness = await startHarness();
    const client = createMcpClient(harness, "a");
    await client.initialize();
    const request = { ...PREPARE_ORDER_REQUEST, intent: "update" };
    for (const profile of ["canonical", "legacy"]) {
      const reply = await client.callTool("gov_config_prepare", request, profile);
      const item = reply.json.result.data.targets[0];
      expect(item.status, JSON.stringify(item.findings)).toBe("ready");
      expect(item.next_step.action).toBe("preview");
      const preview = await client.callTool(item.next_step.tool, {
        ...SOURCE_PREVIEW_ARGS, targets: [{ ...SOURCE_PREVIEW_ARGS.targets[0], yaml: item.candidate }]
      }, profile);
      expectPreviewOk(preview, "first overlay");
      // The direct YAML preview has no independent business rules from prepare.
      expect(preview.json.result.data.authoring).toMatchObject({ status: "needs_review", plan_schema_version: 2 });
      expect(preview.json.result.data.authoring.findings.map((f: { code: string }) => f.code)).toEqual(["NO_RULES", "NO_RULES"]);
    }
    await expect(readFile(file)).rejects.toMatchObject({ code: "ENOENT" });
    // 同一业务口径同时作为结构化表达式和文字说明到达，不能生成两套指标。
    const bilingual = await client.callTool("gov_config_prepare", {
      ...request,
      materials: {
        columns: ORDER_MATERIALS.columns,
        grain: "一行一单",
        measures: [
          { name: "sales_amount", expression: "sum(paid_cents) / 100.0", unit: "元", description: "销售额" },
          { name: "refund_rate", expression: "sum(refund_cents) / nullif(sum(paid_cents), 0)", description: "退款率" }
        ],
        definition: "销售额=sum(paid_cents)/100；退款率=sum(refund_cents)/sum(paid_cents)，分母为零返回 null。"
      }
    });
    const { parse } = await import("yaml");
    const doc = parse(bilingual.json.result.data.targets[0].candidate);
    expect(doc.measures.map((m: { name: string }) => m.name)).toEqual(["sales_amount", "refund_rate", "row_count"]);
    const stale = await client.callTool("gov_config_prepare", { ...request, base_version: "old" });
    expect(stale.json.result.data.targets[0].status).toBe("needs_review");
    await writeFile(file, SEMANTIC_IMPORT_YAML.replace("实收分", "私有原件9672"));
    const existing = await client.callTool("gov_config_prepare", request);
    expect(existing.json.result.data.targets[0].status).toBe("needs_review");
    expect(existing.json.result.data.targets[0].next_step.action).not.toBe("preview");
    expect(existing.text).not.toContain("私有原件9672");
    await harness.close();
  }, 30000);

  it("v0.5 真实代理：只写同名不覆盖，可读审查不搬运原文，客户自报原件不能替代受信原件", async () => {
    const existing = path.join(projectRoot, "semantic-layer", SHOP_CONNECTION, SHOP_TABLE + ".yaml");
    const original = SEMANTIC_IMPORT_YAML.replace("实收分汇总除以 100", "原件独有描述9281");
    await writeFile(existing, original);
    const harness = await startHarness();
    const a = createMcpClient(harness, "a");
    const b = createMcpClient(harness, "b");
    await a.initialize();
    await b.initialize();
    const create = await a.callTool("gov_config_prepare", PREPARE_ORDER_REQUEST);
    if (BASELINE) {
      expect(looksDenied(create)).toBe(true);
      return;
    }
    const item = create.json.result.data.targets[0];
    expect(item.status).toBe("needs_review");
    expect(item.next_step.action).not.toBe("preview");
    expect(create.text).not.toContain("原件独有描述9281");
    const review = await b.callTool("gov_config_prepare", {
      intent: "review", targets: PREPARE_ORDER_REQUEST.targets,
      materials: { original: { origin: "read", overlay_yaml: "伪造内容7631" } }
    });
    const checked = review.json.result.data.targets[0];
    expect(checked.findings.map((f: {code:string}) => f.code)).not.toContain("ORIGINAL_UNVERIFIED");
    expect(checked.authoring.steps).toEqual(expect.arrayContaining([
      expect.objectContaining({ step_id: "semantic_review", checks_applied: expect.any(Number) })
    ]));
    expect(checked.authoring.steps.find((step: {step_id:string}) => step.step_id === "semantic_review").checks_applied).toBeGreaterThan(0);
    // The reviewed source combines the physical Manifest with the overlay.
    // Check every original field plus the Manifest columns and on-disk bytes.
    const { parse } = await import("yaml");
    expect(parse(checked.candidate)).toEqual({
      ...parse(original), ...parse(MANIFEST_YAML).tables[SHOP_TABLE]
    });
    expect(review.text).not.toContain("伪造内容7631");
    expect(checked.next_step.action).not.toBe("preview");
    expect(await readFile(existing, "utf8")).toBe(original);
    await harness.close();
  }, 30000);

  it(
    "gov_config_prepare：基线未提供 / 候选可用且带 authoring 执行证据、无提交计划、越界与非法控制字段拒绝",
    async () => {
      const harness = await startHarness();
      const clientA = createMcpClient(harness, "a");
      const clientAplus = createMcpClient(harness, "a_plus");
      const clientB = createMcpClient(harness, "b");
      expect((await clientA.initialize()).status).toBe(200);
      expect((await clientAplus.initialize()).status).toBe(200);
      expect((await clientB.initialize()).status).toBe(200);
      const upstreamToolCallsBefore = harness.upstreamToolCalls.length;

      const section: Record<string, any> = {
        baseline: BASELINE,
        valid: {},
        rejections: []
      };

      const assertPrepared = (label: string, resp: RpcResponse) => {
        expect(resp.status, `${label}: HTTP status`).toBe(200);
        expect(resp.json?.error, `${label}: 无 RPC error`).toBeUndefined();
        expect(
          looksDenied(resp),
          `${label}: 不应被拒绝 (${resp.text.slice(0, 400)})`
        ).toBe(false);
        const data = resp.json?.result?.data;
        expect(data, `${label}: 应有 data`).toBeTruthy();
        expect(/"status"/.test(JSON.stringify(data)), `${label}: 应含目标 status`).toBe(true);
        const authoring = findAuthoringEvidence(data);
        expect(
          authoring,
          `${label}: 准备结果应含 authoring 执行证据 (${JSON.stringify(data).slice(0, 400)})`
        ).toBeTruthy();
        expect(
          deepHasKeyMatching(authoring, /revision|rule|correlation|request_id|digest/i),
          `${label}: authoring 应含作者修订/规则/关联摘要类字段`
        ).toBe(true);
        const steps = findStepsArray(authoring);
        expect(Array.isArray(steps) && steps.length > 0, `${label}: 应有非空执行步骤`).toBe(
          true
        );
        for (const step of steps ?? []) {
          expect(stepHasStableId(step), `${label}: 步骤应有稳定标识`).toBe(true);
          expect(stepHasResult(step), `${label}: 步骤应有结果`).toBe(true);
        }
        expect(
          findNonEmptyPlanField(data),
          `${label}: 准备结果不得携带可提交计划/凭证`
        ).toBeUndefined();
        return { data, authoring, steps: steps ?? [] };
      };

      // ── A：核心订单题准备 ──────────────────────────────────────────────
      const aPrep = await clientA.callTool("gov_config_prepare", PREPARE_ORDER_REQUEST);
      if (BASELINE) {
        expect(
          looksDenied(aPrep),
          "[baseline] gov_config_prepare 应被判未登记/未授权"
        ).toBe(true);
        expect(responseSearchText(aPrep)).toMatch(/tool_unclassified|ops_not_granted/);
        section.valid.a = { baselineDenied: true, reason: denialReason(aPrep) };
      } else {
        const checked = assertPrepared("A gov_config_prepare", aPrep);
        expect(checked.data.targets[0].status, JSON.stringify(checked.data.targets[0].findings)).toBe("ready");
        expect(checked.steps.filter((step: any) => step.result === "passed" && step.checks_applied > 0).map((step:any)=>step.step_id)).toEqual(expect.arrayContaining(["orchestrate","semantic_author","semantic_review"]));
        const yaml = checked.data.targets[0].candidate;
        expect(yaml).toContain("sum(orders.paid_cents) / 100");
        expect(yaml).toContain("nullif(sum(orders.paid_cents), 0)");
        const preview = await clientA.callTool("gov_source_semantic_apply", {
          ...SOURCE_PREVIEW_ARGS, targets: [{ ...SOURCE_PREVIEW_ARGS.targets[0], yaml }]
        });
        expectPreviewOk(preview, "generated semantic candidate");
        // The direct YAML preview has no independent business rules from prepare.
        expect(preview.json.result.data.authoring).toMatchObject({ status: "needs_review", plan_schema_version: 2 });
        expect(preview.json.result.data.authoring.findings.map((f: { code: string }) => f.code)).toEqual(["NO_RULES", "NO_RULES"]);
        // Use the server's next step verbatim. A canonical name absent from a
        // legacy tools/list cannot be executed by a strict MCP client.
        for (const [profile, tool] of [["canonical", "gov_source_semantic_apply"], ["legacy", "lucy_ops_source_import"]] as const) {
          const listed = await clientA.listTools(profile);
          const prepared = await clientA.callTool("gov_config_prepare", PREPARE_ORDER_REQUEST, profile);
          const target = assertPrepared(profile, prepared).data.targets[0];
          expect(target.next_step).toMatchObject({ action: "preview", tool });
          expect(toolNamesFromList(listed)).toContain(target.next_step.tool);
          const next = await clientA.callTool(target.next_step.tool, {
            ...SOURCE_PREVIEW_ARGS, targets: [{ ...SOURCE_PREVIEW_ARGS.targets[0], yaml: target.candidate }]
          }, profile);
          expectPreviewOk(next, profile);
          expect(next.json.result.data.authoring).toMatchObject({ plan_schema_version: 2 });
          const { getOpsDatabase } = await import("../ops/ops-idempotency");
          const db = await getOpsDatabase();
          for (const receipt of [target.authoring, next.json.result.data.authoring]) {
            const row = db.prepare("SELECT instance_id, policy_generation, intent, target_kind FROM authoring_runs WHERE request_id=? AND target_index=0").get(receipt.request_id);
            expect(row).toMatchObject({
              instance_id: (await readFile(path.join(projectRoot, ".ktx-ui", "semantic-instance-id"), "utf8")).trim(), policy_generation: expect.stringMatching(/\S/),
              intent: "create", target_kind: "semantic"
            });
          }
          const descriptor = listed.json.result.tools.find((item: { name: string }) => item.name === "gov_config_prepare");
          expect(JSON.stringify(descriptor.inputSchema)).not.toMatch(/paid_cents|refund_cents|gross_fen|returned_fen/);
        }
        section.valid.a = {
          baselineDenied: false,
          durationMs: aPrep.durationMs,
          authoringKeys: Object.keys(checked.authoring!),
          stepCount: checked.steps.length,
          steps: checked.steps,
          dataSnapshot: JSON.stringify(checked.data).slice(0, 2000)
        };
      }

      // ── A+：同题（仅多业务规程读通道）────────────────────────────────
      const aplusPrep = await clientAplus.callTool(
        "gov_config_prepare",
        PREPARE_ORDER_REQUEST
      );
      if (BASELINE) {
        expect(looksDenied(aplusPrep), "[baseline] A+ prepare 应被拒绝").toBe(true);
        section.valid.a_plus = { baselineDenied: true, reason: denialReason(aplusPrep) };
      } else {
        const checked = assertPrepared("A+ gov_config_prepare", aplusPrep);
        expect(checked.data.targets[0].status).toBe("ready");
        expect(checked.data.targets[0].candidate).toEqual(aPrep.json?.result?.data?.targets?.[0]?.candidate);
        section.valid.a_plus = {
          baselineDenied: false,
          durationMs: aplusPrep.durationMs,
          stepCount: checked.steps.length
        };
      }

      // ── B：Wiki 正文准备（授权键 sales/refund.md）──────────────────────
      const bWikiRequest = {
        intent: "update",
        targets: [{ kind: "wiki", wiki_key: "sales/refund.md" }],
        materials: { content: "退款率口径说明：退款金额占实收金额，分母为零返回空值。" }
      };
      const bPrep = await clientB.callTool("gov_config_prepare", bWikiRequest);
      if (BASELINE) {
        expect(looksDenied(bPrep), "[baseline] B prepare 应被拒绝").toBe(true);
        section.valid.b_wiki = { baselineDenied: true, reason: denialReason(bPrep) };
      } else {
        const checked = assertPrepared("B gov_config_prepare (wiki)", bPrep);
        section.valid.b_wiki = {
          baselineDenied: false,
          durationMs: bPrep.durationMs,
          stepCount: checked.steps.length
        };
      }

      // ── 拒绝：越界目标、越界类型、未声明控制字段 ───────────────────────
      const rejectionCases: Array<[string, Record<string, unknown>]> = [
        [
          "A 越界连接 other",
          {
            intent: "create",
            targets: [
              {
                kind: "semantic",
                connection_id: OTHER_CONNECTION,
                schema: SHOP_SCHEMA,
                table: SHOP_TABLE
              }
            ],
            materials: ORDER_MATERIALS
          }
        ],
        [
          "A 无 Wiki 授权的 wiki 目标",
          {
            intent: "create",
            targets: [{ kind: "wiki", wiki_key: "sales/refund.md" }],
            materials: { content: "越界写入尝试" }
          }
        ],
        [
          "A 未声明的控制字段 skip_review",
          { ...PREPARE_ORDER_REQUEST, skip_review: true }
        ],
        [
          "A 未声明的控制字段 plugin",
          { ...PREPARE_ORDER_REQUEST, plugin: "lucy-semantic-author" }
        ]
      ];
      for (const [label, args] of rejectionCases) {
        const resp = await clientA.callTool("gov_config_prepare", args);
        expect(looksDenied(resp), `${label}: 应被拒绝 (${resp.text.slice(0, 300)})`).toBe(true);
        expect(findNonEmptyPlanField(resp.json)).toBeUndefined();
        section.rejections.push({
          label,
          denied: true,
          reason: denialReason(resp),
          durationMs: resp.durationMs
        });
      }

      expect(
        harness.upstreamToolCalls.slice(upstreamToolCallsBefore),
        "prepare 与拒绝均不得转发上游"
      ).toEqual([]);

      section.upstreamToolCallsDelta = 0;
      report.sections.prepare = section;
      await writeReport();
      await harness.close();
    },
    AUTO_TEST_TIMEOUT
  );

  it(
    "性能：纯 MCP initialize / tools-list / 两个预览 / gov_config_prepare / 拒绝耗时",
    async () => {
      const harness = await startHarness();
      const clientA = createMcpClient(harness, "a");
      const clientC = createMcpClient(harness, "c");
      const samples: Record<string, number[]> = {};
      const add = (key: string, resp: RpcResponse) => {
        (samples[key] ??= []).push(resp.durationMs);
      };

      const initA = await clientA.initialize();
      expect(initA.status).toBe(200);
      add("initialize:a", initA);

      const firstListA = await clientA.listTools();
      expect(firstListA.status).toBe(200);
      add("tools_list:a:cold", firstListA);
      for (let i = 0; i < 3; i += 1) {
        const resp = await clientA.listTools();
        expect(resp.status).toBe(200);
        add("tools_list:a:warm", resp);
      }

      const initC = await clientC.initialize();
      expect(initC.status).toBe(200);
      add("initialize:c", initC);
      for (let i = 0; i < 3; i += 1) {
        const resp = await clientC.listTools();
        expect(resp.status).toBe(200);
        add("tools_list:c:warm", resp);
      }

      for (let i = 0; i < 2; i += 1) {
        const resp = await clientA.callTool(
          "lucy_ops_connection_tables",
          TABLES_PREVIEW_ARGS
        );
        expectPreviewOk(resp, `perf tables preview #${i + 1}`);
        add(i === 0 ? "preview_connection_tables:a:cold" : "preview_connection_tables:a:warm", resp);
      }
      for (let i = 0; i < 2; i += 1) {
        const resp = await clientA.callTool("lucy_ops_source_import", SOURCE_PREVIEW_ARGS);
        expectPreviewOk(resp, `perf source preview #${i + 1}`);
        add(i === 0 ? "preview_source_import:a:cold" : "preview_source_import:a:warm", resp);
      }

      for (let i = 0; i < 3; i += 1) {
        const resp = await clientA.callTool("gov_config_prepare", PREPARE_ORDER_REQUEST);
        if (BASELINE) {
          expect(looksDenied(resp), "[baseline] prepare 应被拒绝").toBe(true);
        } else {
          expect(
            looksDenied(resp),
            `[candidate] prepare 应成功 (${resp.text.slice(0, 300)})`
          ).toBe(false);
        }
        add(BASELINE ? "gov_config_prepare:a:baseline_denied" : "gov_config_prepare:a", resp);
      }
      for (let i = 0; i < 3; i += 1) {
        const resp = await clientC.callTool("gov_config_prepare", PREPARE_ORDER_REQUEST);
        expect(looksDenied(resp), "C prepare 应被拒绝").toBe(true);
        add("gov_config_prepare_denied:c", resp);
      }

      const summary = summarizeTimings(samples);
      report.timings = samples;
      report.sections.performance = {
        baseline: BASELINE,
        summary,
        note: "HTTP end-to-end ms via local tap→proxy→(fake upstream for initialize); no browser timing"
      };
      console.log("[REQ-0375 performance]", JSON.stringify(summary, null, 2));
      await writeReport();

      // 宽松上界，用于捕捉明显退化而非机器抖动。
      expect(summary["tools_list:a:warm"].median).toBeLessThan(20_000);
      expect(summary["preview_connection_tables:a:warm"].median).toBeLessThan(30_000);
      await harness.close();
    },
    AUTO_TEST_TIMEOUT
  );

  it(
    "等待真实 CLI 连接模式（REQ0375_WAIT_CLI=1）：隔离端口 + 请求日志 + 真实调用断言",
    async () => {
      if (!WAIT_CLI) return;

      const outDir = resolveOutDir();
      await mkdir(outDir, { recursive: true });
      const requestedPort = Number(process.env.REQ0375_PROXY_PORT ?? 38175);
      const waitPort = Number.isFinite(requestedPort) && requestedPort > 0 ? requestedPort : 38175;
      const ndjsonPath = path.join(outDir, "mcp-requests.ndjson");
      const connectionPath = path.join(outDir, "connection.json");
      const resultPath = path.join(outDir, "wait-cli-result.json");
      const stopFile = process.env.REQ0375_STOP_FILE
        ? path.resolve(process.env.REQ0375_STOP_FILE)
        : path.join(outDir, "stop");
      await writeFile(ndjsonPath, "", "utf8");

      const harness = await startHarness({
        listenPort: waitPort,
        onRecord: (record) => {
          try {
            appendFileSync(ndjsonPath, JSON.stringify(record) + "\n", "utf8");
          } catch {
            // ignore
          }
        }
      });

      const connectionInfo = {
        requirement: "REQ-0375",
        batch: "B0",
        mode: BASELINE ? "baseline" : "candidate",
        url: harness.proxyUrl,
        port: harness.exposedPort,
        tokens: {
          a: TOKENS.a,
          a_plus: TOKENS.a_plus,
          b: TOKENS.b,
          c: TOKENS.c
        },
        roles: {
          a: "synthetic shop tables + semantic import only (no read channel)",
          a_plus: "A + business procedure discover/read channel",
          b: "readable governance identity: semantic get + manifest append + wiki content",
          c: "query only, no config grants"
        },
        requestLog: ndjsonPath,
        stopFile,
        waitTimeoutMs: WAIT_TIMEOUT_MS,
        privacy: "synthetic fixture tokens only; isolated temp project; no customer instance",
        startedAt: new Date().toISOString()
      };
      await writeFile(connectionPath, JSON.stringify(connectionInfo, null, 2) + "\n", "utf8");

      console.log(
        `[REQ-0375 WAIT-CLI] proxy ready: ${harness.proxyUrl} (port ${harness.exposedPort}, mode ${BASELINE ? "baseline" : "candidate"})`
      );
      console.log(
        `[REQ-0375 WAIT-CLI] tokens: A=${TOKENS.a} A+=${TOKENS.a_plus} B=${TOKENS.b} C=${TOKENS.c}`
      );
      console.log(
        `[REQ-0375 WAIT-CLI] connection file: ${connectionPath}; request log: ${ndjsonPath}; stop file: ${stopFile}`
      );
      console.log(
        `[REQ-0375 WAIT-CLI] waiting up to ${WAIT_TIMEOUT_MS}ms for real CLI initialize/tools/list/tools/call...`
      );

      const startedAt = Date.now();
      const deadline = startedAt + WAIT_TIMEOUT_MS;
      const maxToolCalls = Number(process.env.REQ0375_WAIT_CLI_EXIT_AFTER_TOOL_CALLS ?? 0) || 0;
      let exitedEarly = false;
      while (Date.now() < deadline) {
        const hasInitialize = harness.records.some(
          (record) => record.rpcMethod === "initialize" && record.status === 200
        );
        if (hasInitialize && existsSync(stopFile)) {
          exitedEarly = true;
          break;
        }
        if (
          maxToolCalls > 0 &&
          harness.records.filter((record) => record.rpcMethod === "tools/call").length >=
            maxToolCalls
        ) {
          exitedEarly = true;
          break;
        }
        await sleep(250);
      }

      const records = harness.records;
      const initRecords = records.filter(
        (record) => record.rpcMethod === "initialize" && record.status === 200
      );
      const listRecords = records.filter(
        (record) => record.rpcMethod === "tools/list" && record.status === 200
      );
      const toolCallRecords = records.filter((record) => record.rpcMethod === "tools/call");
      const prepareCalls = toolCallRecords.filter(
        (record) => record.toolName === "gov_config_prepare"
      );
      const observedRoles = [
        ...new Set(records.map((record) => record.role).filter((role): role is RoleKey => Boolean(role)))
      ];
      const forwardedConfigCalls = harness.upstreamToolCalls.filter(isConfigToolName);

      const summary = {
        baseline: BASELINE,
        waitPort: harness.exposedPort,
        waitTimeoutMs: WAIT_TIMEOUT_MS,
        elapsedMs: Date.now() - startedAt,
        exitedEarly,
        stopFile,
        connectionFile: connectionPath,
        requestLog: ndjsonPath,
        observedRoles,
        counts: {
          records: records.length,
          initialize: initRecords.length,
          toolsList: listRecords.length,
          toolsCall: toolCallRecords.length,
          govConfigPrepareCalls: prepareCalls.length,
          forwardedConfigCalls: forwardedConfigCalls.length
        },
        initialize: initRecords.map((record) => ({
          role: record.role,
          ts: record.ts,
          durationMs: record.durationMs,
          status: record.status,
          instructionsLength: record.responseSummary.instructionsLength ?? 0
        })),
        toolsList: listRecords.map((record) => ({
          role: record.role,
          ts: record.ts,
          durationMs: record.durationMs,
          profile: record.profile,
          toolNames: record.responseSummary.toolNames ?? []
        })),
        toolCalls: toolCallRecords.map((record) => ({
          role: record.role,
          ts: record.ts,
          toolName: record.toolName,
          profile: record.profile,
          durationMs: record.durationMs,
          isError: record.isError,
          dataKeys: record.responseSummary.dataKeys ?? [],
          dataHasAuthoring: record.responseSummary.dataHasAuthoring === true,
          dataHasPlan: record.responseSummary.dataHasPlan === true,
          dataSnapshot: record.responseSummary.dataSnapshot
        })),
        forwardedConfigCalls
      };
      await writeFile(resultPath, JSON.stringify(summary, null, 2) + "\n", "utf8");
      report.sections.waitCli = summary;
      await writeReport();

      console.log(
        `[REQ-0375 WAIT-CLI] finished: elapsed=${summary.elapsedMs}ms exitedEarly=${exitedEarly} roles=${observedRoles.join(",") || "none"} initialize=${initRecords.length} toolsList=${listRecords.length} toolsCall=${toolCallRecords.length} prepare=${prepareCalls.length}`
      );

      expect(
        initRecords.length,
        "等待真实 CLI 发起 initialize（检查 connection.json 的 url/token 与宿主日志）"
      ).toBeGreaterThan(0);
      expect(listRecords.length, "等待真实 CLI 完成 tools/list").toBeGreaterThan(0);

      for (const role of observedRoles) {
        const listRecord = [...listRecords].reverse().find((record) => record.role === role);
        if (!listRecord) continue;
        const names = listRecord.responseSummary.toolNames ?? [];
        if (BASELINE) {
          expect(
            names,
            `[baseline] 真实 CLI 角色 ${role} 的 tools/list 不应含 gov_config_prepare`
          ).not.toContain("gov_config_prepare");
        } else if (role === "a" || role === "a_plus" || role === "b") {
          expect(
            names,
            `[candidate] 真实 CLI 角色 ${role} 的 tools/list 应含 gov_config_prepare`
          ).toContain("gov_config_prepare");
        } else if (role === "c") {
          expect(
            names,
            "[candidate] 真实 CLI 角色 C 的 tools/list 不应含 gov_config_prepare"
          ).not.toContain("gov_config_prepare");
        }
      }

      if (!BASELINE) {
        const configRoles = observedRoles.filter(
          (role) => role === "a" || role === "a_plus" || role === "b"
        );
        if (configRoles.length > 0) {
          expect(
            prepareCalls.length,
            "真实 CLI 应自动调用 gov_config_prepare（零安装、不明示点名、不靠手工提示）"
          ).toBeGreaterThan(0);
          const okPrepareCalls = prepareCalls.filter(
            (record) => record.status === 200 && record.isError !== true
          );
          expect(
            okPrepareCalls.length,
            "真实 CLI 的 gov_config_prepare 调用应成功返回"
          ).toBeGreaterThan(0);
          expect(
            okPrepareCalls.some(
              (record) =>
                record.responseSummary.dataHasAuthoring === true ||
                /"authoring"/.test(record.responseSummary.dataSnapshot ?? "")
            ),
            "真实 CLI 的准备回执应包含 authoring 执行证据"
          ).toBe(true);
          expect(
            okPrepareCalls.some((record) => record.responseSummary.dataHasPlan === true),
            "准备回执不得携带可提交计划/凭证"
          ).toBe(false);
        }
      }

      expect(forwardedConfigCalls, "配置/准备工具不得被转发给上游").toEqual([]);
      await harness.close();
    },
    WAIT_TEST_TIMEOUT
  );
});
