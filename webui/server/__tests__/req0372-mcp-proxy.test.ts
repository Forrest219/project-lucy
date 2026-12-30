/**
 * REQ-0372 — In-process MCP proxy integration tests (real buildProxy + mock upstream + real SQLite audit DB).
 *
 * Covers:
 * - SC-02: Compound string filter & measure `schema.source.col` lexical normalization + LUCY-004 literal/comment preservation
 * - SC-03: Aggregate & detail illegal 3-segment/4-segment rejection + AUTH-03 indistinguishable unauthorized vs non-existent hint
 * - SC-04: User string filter field guardrails (single string, segment misuse, uppercase SQL, spaced fn call)
 * - SC-06: `tools/list` schema `filters[].op` enum (incl. `between` + aliases), pre-ACL `between` expansion, invalid bounds & AUTH-03 parity
 * - SC-07 / SC-08: Pre-mutation raw upstream error audit sampling (real bytes+sha256, not 333-byte Chinese fallback),
 *                  `sql_missing_reason="upstream_no_sql"`, two-stage upstream scrub-then-refine + safe error code envelope,
 *                  timeout/unknown exclusion & zero plaintext leak
 * - SC-09: `lucy_explain_query` `filter_diagnostics` + unprotected filter-field guard parity
 */
import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const USER_TOKEN = "req0372-proxy-user-token";
const INTERNAL_TOKEN = "req0372-internal-token";

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function tokenHash(token: string): string {
  return "sha256:" + sha256Hex(token);
}

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

const ACCESS_YAML = `roles: {}
users:
  - id: req0372_user
    name: REQ-0372 User
    enabled: true
    tokens:
      - hash: "${tokenHash(USER_TOKEN)}"
        label: req0372-token
        created: 2026-12-30
    allow:
      connections:
        - doris-main
      tables:
        - dm.dm_uid_info_i_d
      tools:
        - lucy_catalog
        - lucy_read_source
        - lucy_query
        - lucy_explain_query
        - lucy_freshness
defaults:
  deny_tools: []
`;

const SCHEMA_YAML = `tables:
  dm_uid_info_i_d:
    table: dm.dm_uid_info_i_d
    columns:
      - name: dt
        type: string
      - name: uid
        type: string
      - name: platform
        type: string
      - name: note
        type: string
    measures:
      - name: cn_spend_yuan
        expr: sum(cn_spend_yuan)
    segments:
      - name: active_users
        expr: uid is not null
  secret_table:
    table: dm.secret_table
    columns:
      - name: dt
        type: string
      - name: secret_amt
        type: number
    measures:
      - name: secret_spend
        expr: sum(secret_amt)
`;

let projectRoot: string;
let auditDbPath: string;
let prevEnv: Record<string, string | undefined>;

async function makeFixtureProject(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-req0372-proxy-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "doris-main", "_schema"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "doris-other", "_schema"), { recursive: true });
  await writeFile(
    path.join(root, "ktx.yaml"),
    "connections:\n  doris-main:\n    type: doris\n  doris-other:\n    type: doris\n",
    "utf8"
  );
  await writeFile(path.join(root, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(path.join(root, "semantic-layer", "doris-main", "_schema", "dm.yaml"), SCHEMA_YAML, "utf8");
  await writeFile(
    path.join(root, "semantic-layer", "doris-other", "_schema", "priv.yaml"),
    "tables:\n  priv_hidden:\n    table: priv.priv_hidden\n    columns:\n      - name: dt\n        type: string\n",
    "utf8"
  );
  return root;
}

async function waitForAuditRow(requestId: string, timeoutMs = 1500): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const db = new Database(auditDbPath, { readonly: true });
      try {
        const row = db
          .prepare("SELECT * FROM access_log WHERE request_id = ?")
          .get(requestId) as Record<string, unknown> | undefined;
        if (row) return row;
      } finally {
        db.close();
      }
    } catch {
      // wait for db creation
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`audit row not found for request_id=${requestId}`);
}

async function postMcp(
  port: number,
  body: Record<string, unknown>
): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${USER_TOKEN}`
    },
    body: JSON.stringify(body)
  });
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, json };
}

beforeEach(async () => {
  vi.resetModules();
  vi.doMock("../proxy/caliber-binding-registry.js", async () => {
    const actual = await vi.importActual<typeof import("../proxy/caliber-binding-registry.js")>(
      "../proxy/caliber-binding-registry.js"
    );
    return {
      ...actual,
      classifyCaliberParticipation: async () => "inactive" as const
    };
  });
  projectRoot = await makeFixtureProject();
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  prevEnv = {
    KTX_PROJECT_ROOT: process.env.KTX_PROJECT_ROOT,
    LUCY_CONTENT_ROOT: process.env.LUCY_CONTENT_ROOT,
    LUCY_AUDIT_DB: process.env.LUCY_AUDIT_DB,
    KTX_INTERNAL_TOKEN: process.env.KTX_INTERNAL_TOKEN,
    LUCY_BUNDLED_KTX_VERSION: process.env.LUCY_BUNDLED_KTX_VERSION,
    LUCY_PROXY_UPSTREAM_HOST: process.env.LUCY_PROXY_UPSTREAM_HOST,
    LUCY_PROXY_UPSTREAM_PORT: process.env.LUCY_PROXY_UPSTREAM_PORT
  };
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = auditDbPath;
  process.env.KTX_INTERNAL_TOKEN = INTERNAL_TOKEN;
  process.env.LUCY_BUNDLED_KTX_VERSION = "0.16.0";
});

afterEach(async () => {
  for (const [key, val] of Object.entries(prevEnv)) {
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
  }
  await rm(projectRoot, { recursive: true, force: true });
});

async function withMockUpstreamAndProxy(
  upstreamHandler: (rpc: Record<string, unknown>) => { status?: number; body: Record<string, unknown> },
  fn: (ctx: { proxyPort: number; upstreamCalls: Array<Record<string, unknown>> }) => Promise<void>
): Promise<void> {
  const upstreamCalls: Array<Record<string, unknown>> = [];
  const upstream = createServer(async (req, res) => {
    const raw = await readRequestBody(req);
    const rpc = JSON.parse(raw) as Record<string, unknown>;
    if (rpc.method === "initialize") {
      res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "up-sess-1" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: rpc.id,
          result: { protocolVersion: "2025-03-26", capabilities: {}, serverInfo: { name: "ktx", version: "0.16.0" } }
        })
      );
      return;
    }
    if (rpc.method === "notifications/initialized") {
      res.writeHead(202);
      res.end();
      return;
    }
    if (rpc.method === "tools/list") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { tools: [] } }));
      return;
    }
    upstreamCalls.push(rpc);
    const reply = upstreamHandler(rpc);
    res.writeHead(reply.status ?? 200, { "content-type": "application/json" });
    res.end(JSON.stringify(reply.body));
  });

  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const upstreamPort = (upstream.address() as AddressInfo).port;
  process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
  process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

  const { buildProxy } = await import("../proxy/mcp-proxy");
  const { server } = buildProxy();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const proxyPort = (server.address() as AddressInfo).port;

  try {
    await fn({ proxyPort, upstreamCalls });
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    await new Promise<void>((resolve, reject) => upstream.close((err) => (err ? reject(err) : resolve())));
  }
}

describe("REQ-0372 MCP proxy end-to-end contracts", () => {
  it("SC-02: lexically normalizes compound string filters & measures while preserving literals/comments", async () => {
    await withMockUpstreamAndProxy(
      (rpc) => ({
        body: {
          jsonrpc: "2.0",
          id: rpc.id,
          result: {
            isError: false,
            content: [{ type: "text", text: JSON.stringify({ rows: [[123.45, 468966]] }) }],
            structuredContent: { sql: "SELECT 1", rows: [[123.45, 468966]] }
          }
        }
      }),
      async ({ proxyPort, upstreamCalls }) => {
        const res = await postMcp(proxyPort, {
          jsonrpc: "2.0",
          id: "sc02-compound",
          method: "tools/call",
          params: {
            name: "lucy_query",
            arguments: {
              connectionId: "doris-main",
              sourceName: "dm_uid_info_i_d",
              measures: [
                "dm.dm_uid_info_i_d.cn_spend_yuan",
                { expr: "count(dm.dm_uid_info_i_d.uid)", name: "u_cnt" }
              ],
              filters: [
                "  (dm.dm_uid_info_i_d.dt BETWEEN '2026-12-23' AND '2026-12-29' AND dm.dm_uid_info_i_d.platform = 'other_schema.other_table.x' AND dm.dm_uid_info_i_d.note = 'abc\\\\' /* bad.src.col */)"
              ],
              limit: 20
            }
          }
        });
        expect(res.status).toBe(200);
        const result = res.json.result as { isError?: boolean };
        expect(result.isError).not.toBe(true);
        expect(upstreamCalls).toHaveLength(1);

        const forwardedArgs = (upstreamCalls[0]!.params as { arguments: Record<string, unknown> }).arguments;
        expect(forwardedArgs.measures).toEqual([
          "dm_uid_info_i_d.cn_spend_yuan",
          { expr: "count(dm_uid_info_i_d.uid)", name: "u_cnt" }
        ]);
        expect(forwardedArgs.filters).toEqual([
          "  (dm_uid_info_i_d.dt BETWEEN '2026-12-23' AND '2026-12-29' AND dm_uid_info_i_d.platform = 'other_schema.other_table.x' AND dm_uid_info_i_d.note = 'abc\\\\' /* bad.src.col */)"
        ]);
      }
    );
  });

  it("SC-03: rejects illegal 3-segment & 4-segment refs locally on aggregate queries with AUTH-03 parity", async () => {
    await withMockUpstreamAndProxy(
      (rpc) => ({ body: { jsonrpc: "2.0", id: rpc.id, result: { isError: false, content: [] } } }),
      async ({ proxyPort, upstreamCalls }) => {
        const callWithFilter = (id: string, filter: string) =>
          postMcp(proxyPort, {
            jsonrpc: "2.0",
            id,
            method: "tools/call",
            params: {
              name: "lucy_query",
              arguments: {
                connectionId: "doris-main",
                sourceName: "dm_uid_info_i_d",
                measures: ["dm_uid_info_i_d.cn_spend_yuan"],
                filters: [filter],
                limit: 10
              }
            }
          });

        const wrongSchema = await callWithFilter("sc03-wrong-schema", "wrong_schema.dm_uid_info_i_d.dt = '2026-12-23'");
        const fourSeg = await callWithFilter("sc03-four-seg", "cat.dm.dm_uid_info_i_d.dt = '2026-12-23'");
        const sameConnUnauth = await callWithFilter("sc03-same-conn-unauth", "dm.secret_table.dt = '2026-12-23'");
        const crossConnUnauth = await callWithFilter("sc03-unauth", "priv.priv_hidden.dt = '2026-12-23'");
        const nonExistentSrc = await callWithFilter("sc03-missing", "priv.no_such_table.dt = '2026-12-23'");

        expect(upstreamCalls).toHaveLength(0);

        // Same-connection unauthorized table is stopped immediately by ACL
        expect((sameConnUnauth.json.result as { isError?: boolean }).isError).toBe(true);
        expect((sameConnUnauth.json.result as { data?: { reason?: string } }).data?.reason).toBe("table_forbidden");

        for (const [id, resp] of [
          ["sc03-wrong-schema", wrongSchema],
          ["sc03-four-seg", fourSeg],
          ["sc03-unauth", crossConnUnauth],
          ["sc03-missing", nonExistentSrc]
        ] as const) {
          const result = resp.json.result as {
            isError?: boolean;
            data?: { reason?: string; detail_reason?: string; retryable?: boolean };
          };
          expect(result.isError, id).toBe(true);
          expect(result.data?.reason, id).toBe("invalid_arguments");
          expect(result.data?.detail_reason, id).toBe("field_reference_format_unsupported");
          expect(result.data?.retryable, id).toBe(false);
          const audit = await waitForAuditRow(id);
          expect(audit.decision_reason, id).toBe("invalid_arguments:lucy_query:field_reference_format_unsupported");
        }

        // AUTH-03 zero-probe: unauthorized vs non-existent source hint must be completely indistinguishable
        const unauthResult = crossConnUnauth.json.result as { content?: Array<{ text?: string }> };
        const missingResult = nonExistentSrc.json.result as { content?: Array<{ text?: string }> };
        const unauthText = (unauthResult.content?.[0]?.text ?? "").replace(/trace_[0-9a-f-]+/g, "<trace>");
        const missingText = (missingResult.content?.[0]?.text ?? "").replace(/trace_[0-9a-f-]+/g, "<trace>");
        expect(unauthText).toBe(missingText);
        expect(unauthText).not.toContain("priv_hidden");
      }
    );
  });

  it("SC-04 & SC-09: enforces string filter guardrails on run & explain and emits filter_diagnostics", async () => {
    await withMockUpstreamAndProxy(
      (rpc) => ({
        body: {
          jsonrpc: "2.0",
          id: rpc.id,
          result: { isError: false, content: [{ type: "text", text: JSON.stringify({ rows: [[1]] }) }] }
        }
      }),
      async ({ proxyPort, upstreamCalls }) => {
        // SC-04: top-level single string invalid col rejected locally
        const badSingle = await postMcp(proxyPort, {
          jsonrpc: "2.0",
          id: "sc04-single-bad",
          method: "tools/call",
          params: {
            name: "lucy_query",
            arguments: {
              connectionId: "doris-main",
              sourceName: "dm_uid_info_i_d",
              measures: ["dm_uid_info_i_d.cn_spend_yuan"],
              filters: "dm_uid_info_i_d.not_a_col = 'x'",
              limit: 10
            }
          }
        });
        expect((badSingle.json.result as { isError?: boolean }).isError).toBe(true);
        expect((badSingle.json.result as { data?: { reason?: string } }).data?.reason).toBe("invalid_filter_field");

        // SC-09: explain rejects identical invalid column in string filter
        const explainBad = await postMcp(proxyPort, {
          jsonrpc: "2.0",
          id: "sc09-explain-bad",
          method: "tools/call",
          params: {
            name: "lucy_explain_query",
            arguments: {
              connectionId: "doris-main",
              sourceName: "dm_uid_info_i_d",
              measures: ["dm_uid_info_i_d.cn_spend_yuan"],
              filters: "dm_uid_info_i_d.not_a_col = 'x'",
              limit: 10
            }
          }
        });
        expect((explainBad.json.result as { isError?: boolean }).isError).toBe(true);
        expect((explainBad.json.result as { data?: { reason?: string } }).data?.reason).toBe("invalid_filter_field");

        // SC-09: explain with valid compound string filter emits filter_diagnostics
        const explainStr = await postMcp(proxyPort, {
          jsonrpc: "2.0",
          id: "sc09-explain-str",
          method: "tools/call",
          params: {
            name: "lucy_explain_query",
            arguments: {
              connectionId: "doris-main",
              sourceName: "dm_uid_info_i_d",
              measures: ["dm_uid_info_i_d.cn_spend_yuan"],
              filters: ["dm.dm_uid_info_i_d.dt BETWEEN '2026-12-23' AND '2026-12-29' AND dm.dm_uid_info_i_d.platform = 'ios'"],
              limit: 10
            }
          }
        });
        expect((explainStr.json.result as { isError?: boolean }).isError).not.toBe(true);
        const explainStrBody = JSON.parse(
          ((explainStr.json.result as { content?: Array<{ text?: string }> }).content?.[0]?.text ?? "{}")
        ) as { allowed?: boolean; filter_diagnostics?: Record<string, unknown> };
        expect(explainStrBody.allowed).toBe(true);
        expect(explainStrBody.filter_diagnostics).toMatchObject({
          hasStringFilters: true,
          normalizedSchemaPrefixCount: 2,
          expandedBetweenCount: 0,
          warnings: [expect.objectContaining({ code: "string_filter_passthrough_risk" })]
        });

        // SC-09: explain with structured between emits expandedBetweenCount: 1, warnings: []
        const explainBetween = await postMcp(proxyPort, {
          jsonrpc: "2.0",
          id: "sc09-explain-between",
          method: "tools/call",
          params: {
            name: "lucy_explain_query",
            arguments: {
              connectionId: "doris-main",
              sourceName: "dm_uid_info_i_d",
              measures: ["dm_uid_info_i_d.cn_spend_yuan"],
              filters: [{ field: "dm_uid_info_i_d.dt", op: "between", value: ["2026-12-23", "2026-12-29"] }],
              limit: 10
            }
          }
        });
        const explainBetweenBody = JSON.parse(
          ((explainBetween.json.result as { content?: Array<{ text?: string }> }).content?.[0]?.text ?? "{}")
        ) as { allowed?: boolean; filter_diagnostics?: Record<string, unknown> };
        expect(explainBetweenBody.allowed).toBe(true);
        expect(explainBetweenBody.filter_diagnostics).toEqual({
          hasStringFilters: false,
          normalizedSchemaPrefixCount: 0,
          expandedBetweenCount: 1,
          warnings: []
        });

        expect(upstreamCalls).toHaveLength(0);
      }
    );
  });

  it("SC-06: exposes between + aliases in tools/list schema, expands valid between, and rejects invalid bounds pre-ACL", async () => {
    await withMockUpstreamAndProxy(
      (rpc) => ({
        body: {
          jsonrpc: "2.0",
          id: rpc.id,
          result: { isError: false, content: [{ type: "text", text: JSON.stringify({ rows: [[42]] }) }] }
        }
      }),
      async ({ proxyPort, upstreamCalls }) => {
        // Verify tools/list schema enum includes between & preserves aliases
        const listRes = await postMcp(proxyPort, {
          jsonrpc: "2.0",
          id: "sc06-list",
          method: "tools/list",
          params: {}
        });
        const tools = (listRes.json.result as { tools?: Array<{ name: string; inputSchema?: Record<string, unknown> }> }).tools ?? [];
        const queryTool = tools.find((t) => t.name === "lucy_query" || t.name === "data_query_run");
        expect(queryTool).toBeDefined();
        const filtersProp = (
          queryTool?.inputSchema?.properties as {
            filters?: {
              anyOf?: Array<{
                anyOf?: Array<{ properties?: { op?: { enum?: string[] } } }>;
                items?: { anyOf?: Array<{ properties?: { op?: { enum?: string[] } } }> };
              }>;
            };
          }
        )?.filters;
        const filterItemAnyOf = filtersProp?.anyOf?.[0]?.anyOf ?? filtersProp?.anyOf?.[1]?.items?.anyOf;
        const opEnum = filterItemAnyOf?.find((variant) => variant.properties?.op?.enum)?.properties?.op?.enum;
        expect(opEnum).toEqual(expect.arrayContaining(["between", "=", ">=", "<=", "eq", "gte", "lte", "in", "contains"]));

        // Valid between expands to gte + lte before upstream
        const okRes = await postMcp(proxyPort, {
          jsonrpc: "2.0",
          id: "sc06-between-ok",
          method: "tools/call",
          params: {
            name: "lucy_query",
            arguments: {
              connectionId: "doris-main",
              sourceName: "dm_uid_info_i_d",
              measures: ["dm_uid_info_i_d.cn_spend_yuan"],
              filters: [{ field: "dm_uid_info_i_d.dt", op: "between", value: ["2026-12-23", "2026-12-29"] }],
              limit: 10
            }
          }
        });
        expect((okRes.json.result as { isError?: boolean }).isError).not.toBe(true);
        expect(upstreamCalls).toHaveLength(1);
        const forwardedFilters = (upstreamCalls[0]!.params as { arguments: { filters?: unknown } }).arguments.filters;
        expect(forwardedFilters).toEqual([
          "dm_uid_info_i_d.dt >= '2026-12-23'",
          "dm_uid_info_i_d.dt <= '2026-12-29'"
        ]);

        // Bad between bounds rejected pre-ACL with identical response for visible vs non-existent column
        const badVisible = await postMcp(proxyPort, {
          jsonrpc: "2.0",
          id: "sc06-bad-visible",
          method: "tools/call",
          params: {
            name: "lucy_query",
            arguments: {
              connectionId: "doris-main",
              sourceName: "dm_uid_info_i_d",
              measures: ["dm_uid_info_i_d.cn_spend_yuan"],
              filters: [{ field: "dm_uid_info_i_d.dt", op: "between", value: ["2026-12-23"] }],
              limit: 10
            }
          }
        });
        const badHidden = await postMcp(proxyPort, {
          jsonrpc: "2.0",
          id: "sc06-bad-hidden",
          method: "tools/call",
          params: {
            name: "lucy_query",
            arguments: {
              connectionId: "doris-main",
              sourceName: "dm_uid_info_i_d",
              measures: ["dm_uid_info_i_d.cn_spend_yuan"],
              filters: [{ field: "dm.secret_table.secret_amt", op: "between", value: ["2026-12-23"] }],
              limit: 10
            }
          }
        });
        expect(upstreamCalls).toHaveLength(1);
        const visText = ((badVisible.json.result as { content?: Array<{ text?: string }> }).content?.[0]?.text ?? "")
          .replace(/trace_[0-9a-f-]+/g, "<trace>");
        const hidText = ((badHidden.json.result as { content?: Array<{ text?: string }> }).content?.[0]?.text ?? "")
          .replace(/trace_[0-9a-f-]+/g, "<trace>");
        expect(visText).toBe(hidText);
        expect((badVisible.json.result as { data?: { feedback?: { userMessage?: string } } }).data?.feedback?.userMessage).toContain(
          "between"
        );
        const badAudit = await waitForAuditRow("sc06-bad-visible");
        expect(badAudit.decision_reason).toBe("invalid_arguments:lucy_query:filters_between_bounds_invalid");
      }
    );
  });

  it("SC-07 & SC-08: audits real pre-mutation upstream error bytes+sha256, classifies allowlisted filter compile errors safely, and excludes timeouts", async () => {
    const compileErrorText = "Column 'bad_col_sentinel_99' does not exist in source 'secret_tbl_sentinel_88'";
    const timeoutErrorText = "Query timed out after 30000ms on backend doris-be-node-7";
    const unknownErrorText = "Unexpected execution engine panic #4412 on node-alpha";

    await withMockUpstreamAndProxy(
      (rpc) => {
        const id = String(rpc.id);
        const text = id === "sc07-compile"
          ? compileErrorText
          : id === "sc08-timeout"
            ? timeoutErrorText
            : unknownErrorText;
        return {
          body: {
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              isError: true,
              content: [{ type: "text", text }]
            }
          }
        };
      },
      async ({ proxyPort }) => {
        const runWithStringFilter = (id: string) =>
          postMcp(proxyPort, {
            jsonrpc: "2.0",
            id,
            method: "tools/call",
            params: {
              name: "lucy_query",
              arguments: {
                connectionId: "doris-main",
                sourceName: "dm_uid_info_i_d",
                measures: ["dm_uid_info_i_d.cn_spend_yuan"],
                filters: ["dm_uid_info_i_d.dt >= '2026-12-23'"],
                limit: 10
              }
            }
          });

        // 1) Allowlisted KTX filter compile error
        const compileRes = await runWithStringFilter("sc07-compile");
        const compileResult = compileRes.json.result as {
          isError?: boolean;
          content?: Array<{ text?: string }>;
          data?: Record<string, unknown>;
        };
        expect(compileResult.isError).toBe(true);
        expect(compileResult.data?.reason).toBe("upstream_filter_compile_error");
        expect(compileResult.data?.failureCategory).toBe("input");
        expect(compileResult.data?.retryable).toBe(false);
        expect(typeof compileResult.data?.traceId).toBe("string");
        expect((compileResult.data?.feedback as { category?: string })?.category).toBe("input");
        // Zero upstream plaintext leak anywhere in response
        const serializedCompile = JSON.stringify(compileRes.json);
        expect(serializedCompile).not.toContain("bad_col_sentinel_99");
        expect(serializedCompile).not.toContain("secret_tbl_sentinel_88");

        const expectedAuditDigest = (text: string): string => {
          const serializedContent = JSON.stringify([{ type: "text", text }]);
          return `[external_text bytes=${Buffer.byteLength(serializedContent, "utf8")} sha256=${sha256Hex(serializedContent)}]`;
        };

        const compileAudit = await waitForAuditRow("sc07-compile");
        expect(compileAudit.outcome).toBe("error");
        expect(compileAudit.decision_reason).toBe("upstream_filter_compile_error");
        expect(compileAudit.sql_missing_reason).toBe("upstream_no_sql");
        expect(compileAudit.error_detail_replaced).toBe(1);
        expect(compileAudit.error_detail).toBe(expectedAuditDigest(compileErrorText));
        expect(String(compileAudit.error_detail)).not.toContain("bad_col_sentinel_99");

        // 2) Timeout error must NOT be misclassified as upstream_filter_compile_error
        const timeoutRes = await runWithStringFilter("sc08-timeout");
        const timeoutResult = timeoutRes.json.result as {
          isError?: boolean;
          data?: Record<string, unknown>;
        };
        expect(timeoutResult.isError).toBe(true);
        expect(timeoutResult.data?.reason).toBe("upstream_query_error");
        expect(timeoutResult.data?.failureCategory).toBe("unknown");
        expect(typeof timeoutResult.data?.traceId).toBe("string");
        expect(JSON.stringify(timeoutRes.json)).not.toContain("doris-be-node-7");

        const timeoutAudit = await waitForAuditRow("sc08-timeout");
        expect(timeoutAudit.decision_reason).not.toBe("upstream_filter_compile_error");
        expect(timeoutAudit.sql_missing_reason).toBe("upstream_no_sql");
        expect(timeoutAudit.error_detail).toBe(expectedAuditDigest(timeoutErrorText));

        // 3) Truly unknown error keeps safe envelope + real upstream audit digest
        const unknownRes = await runWithStringFilter("sc08-unknown");
        const unknownResult = unknownRes.json.result as {
          isError?: boolean;
          data?: Record<string, unknown>;
        };
        expect(unknownResult.isError).toBe(true);
        expect(unknownResult.data?.reason).toBe("upstream_query_error");
        expect(unknownResult.data?.failureCategory).toBe("unknown");
        expect(typeof unknownResult.data?.traceId).toBe("string");
        expect(JSON.stringify(unknownRes.json)).not.toContain("node-alpha");

        const unknownAudit = await waitForAuditRow("sc08-unknown");
        expect(unknownAudit.sql_missing_reason).toBe("upstream_no_sql");
        expect(unknownAudit.error_detail).toBe(expectedAuditDigest(unknownErrorText));
      }
    );
  });
});
