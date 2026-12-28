import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stringify as stringifyYaml } from "yaml";
import { CONTROL_PLANE_TOOLS } from "../ops/control-plane.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const FULL_TOKEN = "codename-full-token";
const RESTRICTED_TOKEN = "codename-restricted-token";
const OPS_TOKEN = "codename-ops-token";

function tokenHash(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

function lucyNames(names: string[]): string[] {
  return [...new Set(names.filter((name) => name.toLowerCase().startsWith("lucy_")))].sort();
}

const OPS_GRANT_YAML = CONTROL_PLANE_TOOLS.map((tool) => {
  const connections = tool.connectionScoped ? "          connections:\n            - conn_a\n" : "";
  return [
    "        - tools:",
    `            - ${tool.name}`,
    "          asset_kinds:",
    ...tool.managedAssetKinds.map((kind) => `            - ${kind}`),
    connections.trimEnd()
  ].filter(Boolean).join("\n");
}).join("\n");

const KNOWN_TOOLS = [
  "lucy_query", "lucy_read_source", "lucy_explain_query", "lucy_freshness", "lucy_catalog",
  "lucy_begin_question", "lucy_continue_question", "lucy_skill_search", "lucy_skill_read",
  "lucy_certified_route", "lucy_report_template", "lucy_fetch_detail",
  "metric_search", "metric_get", "lucy_metric_search", "lucy_metric_read",
  "wiki_search", "wiki_read", "connection_list", "kx_catalog",
  ...CONTROL_PLANE_TOOLS.map((tool) => tool.name)
];

function accessYaml(): string {
  return `roles:
  full_role:
    permission_model_version: 2
    allow:
      connections:
        - conn_a
      source_scope: catalog_bound
      tools:
        - lucy_catalog
        - lucy_read_source
        - lucy_query
        - lucy_explain_query
        - lucy_freshness
        - lucy_begin_question
        - lucy_continue_question
        - lucy_skill_search
        - lucy_skill_read
        - lucy_certified_route
        - lucy_report_template
        - wiki_search
        - wiki_read
        - connection_list
        - kx_catalog
        - metric_search
        - metric_get
      ops:
${OPS_GRANT_YAML}
  restricted_role:
    permission_model_version: 2
    allow:
      connections:
        - conn_a
      tableSelectors:
        - connection: conn_a
          schema: s1
          names:
            - orders
          row_access: all
      tools:
        - lucy_catalog
        - lucy_read_source
        - lucy_query
  ops_role:
    allow:
      ops:
${OPS_GRANT_YAML}
users:
  - id: full_agent
    enabled: true
    roles: [full_role]
    tokens:
      - hash: "${tokenHash(FULL_TOKEN)}"
        label: full
        created: 2026-12-16
  - id: restricted_agent
    enabled: true
    roles: [restricted_role]
    tokens:
      - hash: "${tokenHash(RESTRICTED_TOKEN)}"
        label: restricted
        created: 2026-12-16
  - id: ops_agent
    enabled: true
    roles: [ops_role]
    tokens:
      - hash: "${tokenHash(OPS_TOKEN)}"
        label: ops
        created: 2026-12-16
defaults:
  deny_tools: []
  known_tools:
${KNOWN_TOOLS.map((name) => `    - ${name}`).join("\n")}
  table_touching_tools:
    - lucy_query
    - lucy_read_source
    - lucy_explain_query
    - lucy_freshness
  sensitive_metadata_tools: []
  sensitive_table_prefixes: []
`;
}

let projectRoot = "";
let previousRoot: string | undefined;
let previousContent: string | undefined;
let previousMetrics: string | undefined;
let previousFrozen: string | undefined;
let server: Server | undefined;

async function startProxy(): Promise<number> {
  vi.resetModules();
  const acl = await import("../proxy/acl.js");
  acl.resetEffectivePolicyForTests();
  const { buildProxy } = await import("../proxy/mcp-proxy.js");
  const built = buildProxy();
  server = built.server;
  await new Promise<void>((resolve) => server!.listen(0, built.host, resolve));
  return (server.address() as AddressInfo).port;
}

async function listTools(port: number, token: string): Promise<Array<{ name: string; description?: string }>> {
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      "x-lucy-session-id": "codename-session"
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: "list", method: "tools/list", params: {} })
  });
  const body = await res.json() as { result?: { tools?: Array<{ name: string; description?: string }> }; error?: unknown };
  if (!body.result?.tools) throw new Error(`tools/list failed: ${res.status} ${JSON.stringify(body)}`);
  return body.result.tools;
}

function referencedToolNames(text: string): string[] {
  const prose = text
    .replace(/\bLUCY_[A-Z0-9_]+\b/g, " ")
    .replace(/_meta\.lucy\.[A-Za-z0-9_.]+/g, " ");
  return [...new Set(prose.match(/\b(?:lucy_[a-z0-9_]+|metric_search|metric_get|wiki_search|wiki_read|connection_list|kx_catalog)\b/gi) ?? [])]
    .map((name) => name.toLowerCase())
    .sort();
}

async function initializeInstructions(port: number, token: string): Promise<string> {
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      "x-lucy-session-id": "codename-session"
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: "init",
      method: "initialize",
      params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "codename-matrix", version: "1" } }
    })
  });
  const text = await res.text();
  const dataLine = text.split(/\r?\n/).find((line) => line.startsWith("data: "));
  const body = JSON.parse(dataLine ? dataLine.slice(6) : text) as { result?: { instructions?: string } };
  if (!body.result?.instructions) throw new Error(`initialize failed: ${res.status} ${text.slice(0, 400)}`);
  return body.result.instructions;
}

async function callTool(port: number, token: string, name: string, args: Record<string, unknown>): Promise<{
  error?: unknown;
  result?: { isError?: boolean; content?: Array<{ text?: string }> };
}> {
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      "x-lucy-session-id": "codename-session"
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: "call", method: "tools/call", params: { name, arguments: args } })
  });
  return res.json() as Promise<{
    error?: unknown;
    result?: { isError?: boolean; content?: Array<{ text?: string }> };
  }>;
}

function toolPayload(call: { result?: { content?: Array<{ text?: string }> } }): string {
  return call.result?.content?.map((part) => part.text ?? "").join("\n") ?? "";
}

beforeEach(async () => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContent = process.env.LUCY_CONTENT_ROOT;
  previousMetrics = process.env.LUCY_METRICS_MCP_ENABLED;
  previousFrozen = process.env.LUCY_FROZEN_DETAIL_CONFIG;
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "codename-matrix-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await mkdir(path.join(projectRoot, "semantic-layer", "conn_a", "_schema"), { recursive: true });
  await mkdir(path.join(projectRoot, "metrics"), { recursive: true });
  await writeFile(
    path.join(projectRoot, "semantic-layer", "conn_a", "_schema", "s1.yaml"),
    "tables:\n  orders:\n    table: s1.orders\n    columns:\n      - name: id\n        type: integer\n",
    "utf8"
  );
  await writeFile(path.join(projectRoot, "ktx.yaml"), `connections:
  conn_a:
    driver: duckdb
    schemas: [s1]
    enabled_tables: [s1.orders]
`, "utf8");
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), accessYaml(), "utf8");
  await writeFile(path.join(projectRoot, "metrics", "finance.yaml"), stringifyYaml({
    schema_version: 1,
    domain: "finance",
    display_name: "财务",
    metrics: [{
      id: "finance.net_revenue",
      name: "net_revenue",
      display_name: "净收入",
      schema_version: 1,
      domain: "finance",
      synonyms: [],
      description: "净收入",
      governance: { status: "certified", owner: "ops" },
      binding: { status: "unbound" }
    }]
  }), "utf8");
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = projectRoot;
  process.env.LUCY_FROZEN_DETAIL_CONFIG = path.join(projectRoot, "frozen-detail.json");
});

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve, reject) => server!.close((err) => err ? reject(err) : resolve()));
    server = undefined;
  }
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContent === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContent;
  if (previousMetrics === undefined) delete process.env.LUCY_METRICS_MCP_ENABLED;
  else process.env.LUCY_METRICS_MCP_ENABLED = previousMetrics;
  if (previousFrozen === undefined) delete process.env.LUCY_FROZEN_DETAIL_CONFIG;
  else process.env.LUCY_FROZEN_DETAIL_CONFIG = previousFrozen;
  await rm(projectRoot, { recursive: true, force: true });
});

describe("REQ-0260 SC-01 capability matrix", () => {
  it("restricted sessions stay within listedTools; full matrix union equals the freeze baseline", async () => {
    const baseline = JSON.parse(await readFile(path.join(REPO_ROOT, "webui/config/codename-freeze-baseline.json"), "utf8")) as {
      listedTools: string[];
      callOnlyAliases: string[];
    };
    const listed = new Set(baseline.listedTools.map((name) => name.toLowerCase()));
    const union = new Set<string>();
    const danglingReports: string[] = [];

    for (const metrics of ["0", "1"] as const) {
      process.env.LUCY_METRICS_MCP_ENABLED = metrics;
    const port = await startProxy();
    try {
        const sessions = [
          { token: FULL_TOKEN, restricted: false },
          { token: RESTRICTED_TOKEN, restricted: true },
          { token: OPS_TOKEN, restricted: true }
        ];
        for (const session of sessions) {
          const tools = await listTools(port, session.token);
          const names = tools.map((tool) => tool.name);
          const visible = new Set(names.map((name) => name.toLowerCase()));
          const instructions = await initializeInstructions(port, session.token);
          const bridge = instructions.split("\n").filter(line => line.startsWith("Legacy alias bridge:"));
          expect(bridge).toHaveLength(1);
          expect(bridge[0]).toMatch(/^Legacy alias bridge: old terms are references only\. Use only names in tools\/list\.(?: lucy_read_source → data_schema_get)?$/);
          if (bridge[0].includes("lucy_read_source")) expect(visible.has("data_schema_get")).toBe(true);
          const dangling = referencedToolNames(instructions.replace(bridge[0], "")).filter((name) => !visible.has(name));
          if (dangling.length > 0) danglingReports.push(`${session.token} metrics=${metrics}: ${dangling.join(",")}`);
          const lucy = lucyNames(names);
          for (const alias of baseline.callOnlyAliases) {
            expect(names).not.toContain(alias);
          }
          if (session.restricted) {
            for (const name of lucy) expect(listed.has(name)).toBe(true);
          }
          for (const name of lucy) union.add(name);
          for (const tool of tools) {
            const prose = String(tool.description ?? "")
              .replace(/\blucy_[a-z0-9_]+\b/gi, " ")
              .replace(/\bLUCY_[A-Z0-9_]+\b/g, " ")
              .replace(/_meta\.lucy\.[A-Za-z0-9_.]+/g, " ")
              .replace(/_lucy_[a-z0-9_]+/g, " ");
            expect(prose).not.toMatch(/\bLucy\b/);
            expect(prose).not.toMatch(/Project Lucy/i);
          }
          if (metrics === "1" && session.token === FULL_TOKEN) {
            expect(names).toContain("metric_search");
            expect(names).toContain("metric_get");
          }
          if (metrics === "0") {
            expect(names).not.toContain("metric_search");
            expect(names).not.toContain("metric_get");
          }
          if (metrics === "1" && session.token === FULL_TOKEN) {
            const searchArgs = { query: "净收入" };
            const readArgs = { id: "finance.net_revenue" };
            const canonicalSearch = await callTool(port, FULL_TOKEN, "metric_search", searchArgs);
            const aliasSearch = await callTool(port, FULL_TOKEN, "lucy_metric_search", searchArgs);
            const canonicalRead = await callTool(port, FULL_TOKEN, "metric_get", readArgs);
            const aliasRead = await callTool(port, FULL_TOKEN, "lucy_metric_read", readArgs);
            for (const call of [canonicalSearch, aliasSearch, canonicalRead, aliasRead]) {
              expect(call.error).toBeUndefined();
              expect(call.result?.isError).not.toBe(true);
              expect(toolPayload(call)).not.toMatch(/"items"\s*:\s*\[\s*\]/);
            }
            expect(toolPayload(aliasSearch)).toBe(toolPayload(canonicalSearch));
            expect(toolPayload(aliasRead)).toBe(toolPayload(canonicalRead));
          }
          if (metrics === "0" && session.token === FULL_TOKEN) {
            for (const [name, args] of [
              ["metric_search", { query: "净收入" }],
              ["metric_get", { id: "finance.net_revenue" }],
              ["lucy_metric_search", { query: "净收入" }],
              ["lucy_metric_read", { id: "finance.net_revenue" }]
            ] as const) {
              const denied = await callTool(port, FULL_TOKEN, name, args);
              const payload = toolPayload(denied);
              expect(denied.result?.isError === true || denied.error !== undefined).toBe(true);
              expect(payload).not.toMatch(/"items"\s*:\s*\[\s*\]/);
              expect(payload).toContain("不具备完成本次问询所需的访问权限");
            }
          }
        }
      } finally {
        await new Promise<void>((resolve, reject) => server!.close((err) => err ? reject(err) : resolve()));
        server = undefined;
      }
    }

    expect(danglingReports).toEqual([]);
    expect([...union].sort()).toEqual([...listed].sort());
  }, 20_000);
});
