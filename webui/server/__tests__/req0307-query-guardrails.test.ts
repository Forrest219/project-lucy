/**
 * REQ-0307 — query guardrails input validation, input error classification
 * consistency (feedback / recovery / audit), and explicit_table_required
 * example/failure-dimension repair.
 */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyLucyCallGuard,
  collectAmbiguityFacts,
  visibleSourceGrantFromNames
} from "../proxy/query-guardrails.js";
import {
  buildInquiryFeedback,
  classifyLocalReasonCategory
} from "../proxy/inquiry-feedback.js";
import { classifyErrorCategory } from "../proxy/audit-classification.js";
import { recoveryForPlanningDenial } from "../proxy/detail-recovery.js";
import { mapReasonCode } from "../proxy/audit-trace-span.js";
import { invalidateContentPathsCache } from "../paths.js";
import { resetFieldExposureRuntimeForTests } from "../proxy/field-exposure";
import type { BuildProxyOptions } from "../proxy/mcp-proxy";

const testState = vi.hoisted(() => ({
  writeLogMock: vi.fn((_entry: { argsSummary?: unknown }) => Promise.resolve()),
  writeAccessLogSourcesMock: vi.fn((_entries: unknown[]) => Promise.resolve()),
  isTokenRevokedMock: vi.fn(() => false),
  recordMcpToolsCallMock: vi.fn(() => ({ callEventId: 1, policyEventId: 2 }))
}));

vi.mock("../proxy/audit.js", () => ({
  attributeInquiryCall: vi.fn(async () => ({ kind: "none" })),
  isTokenRevoked: testState.isTokenRevokedMock,
  writeLog: testState.writeLogMock,
  writeAccessLogSources: testState.writeAccessLogSourcesMock,
  writeAuthFailureLog: vi.fn(() => Promise.resolve()),
  markIngressLive: vi.fn(),
  markIngressSettled: vi.fn(),
  ensureAttributionJournalBaseline: vi.fn(() => Promise.resolve())
}));

vi.mock("../admin/audit.js", () => ({
  getAuditDb: vi.fn(() => Promise.resolve({ name: "<test>" }))
}));

vi.mock("../trace/evidence.js", async () => {
  const actual = await vi.importActual<typeof import("../trace/evidence.js")>("../trace/evidence.js");
  return {
    ...actual,
    recordMcpToolsCall: testState.recordMcpToolsCallMock
  };
});

const FULL_GRANT = visibleSourceGrantFromNames(new Set(["*"]));

const CATALOG = collectAmbiguityFacts([
  {
    relative: "demo-mysql/orders.yaml",
    parsed: {
      name: "orders",
      columns: [
        { name: "region" },
        { name: "order_date" },
        { name: "amount" }
      ],
      measures: [
        { name: "revenue", expr: "sum(amount)" },
        { name: "order_count", expr: "count(*)" }
      ],
      segments: [{ name: "valid_rows", expr: "region is not null" }]
    }
  },
  {
    relative: "demo-mysql/_schema/sales.yaml",
    parsed: {
      tables: {
        measure_only: {
          table: "sales.measure_only",
          measures: [{ name: "total", expr: "sum(total)" }]
        },
        columns_only: {
          table: "sales.columns_only",
          columns: [{ name: "id" }]
        },
        secret_orders: {
          table: "sales.secret_orders",
          columns: [{ name: "region" }, { name: "amount" }],
          measures: [{ name: "secret_revenue", expr: "sum(amount)" }]
        }
      }
    }
  },
  {
    relative: "conn-b/invoices.yaml",
    parsed: {
      name: "invoices",
      columns: [{ name: "region" }],
      measures: [{ name: "invoice_total", expr: "sum(amount)" }]
    }
  }
]);

function guardQuery(args: Record<string, unknown>, grant = FULL_GRANT) {
  return applyLucyCallGuard({
    toolName: "lucy_query",
    args,
    visibleGrant: grant,
    catalog: CATALOG
  });
}

describe("REQ-0307 SC-01/SC-03 local semantic-list guardrails", () => {
  it("rejects undeclared dimensions with invalid_dimension_field (bare and qualified)", () => {
    for (const field of [
      "missing_col",
      "orders.missing_col",
      "demo-mysql.orders.missing_col"
    ]) {
      const guard = guardQuery({
        connectionId: "demo-mysql",
        sourceName: "orders",
        measures: ["revenue"],
        dimensions: [{ field }]
      });
      expect(guard, `field=${field}`).toMatchObject({
        action: "stop",
        reason: "invalid_dimension_field",
        failureDimension: "用法与语义",
        data: {
          reason: "invalid_dimension_field",
          retryable: false,
          field,
          sourceName: "orders"
        }
      });
      if (guard.action === "stop") {
        expect(guard.repair).toContain("停止猜测");
        expect(guard.repair).toContain("本会话 tools/list");
      }
    }
  });

  it("rejects undeclared measures with invalid_measure_field (bare, qualified and object name)", () => {
    const cases: Array<Record<string, unknown>> = [
      { measures: ["unknown_metric"] },
      { measures: ["orders.unknown_metric"] },
      { measures: ["demo-mysql.orders.unknown_metric"] },
      { measures: [{ name: "unknown_metric" }] }
    ];
    for (const patch of cases) {
      const guard = guardQuery({
        connectionId: "demo-mysql",
        sourceName: "orders",
        ...patch
      });
      expect(guard, JSON.stringify(patch)).toMatchObject({
        action: "stop",
        reason: "invalid_measure_field",
        failureDimension: "用法与语义",
        data: {
          reason: "invalid_measure_field",
          retryable: false,
          sourceName: "orders"
        }
      });
      if (guard.action === "stop") {
        expect(guard.repair).toContain("停止猜测");
        expect(guard.repair).toContain("measures");
      }
    }
  });

  it("rejects token-level SELECT subqueries in measures expr and ad-hoc strings", () => {
    const subqueryMeasures: unknown[] = [
      { expr: "(SELECT COUNT(*) FROM t)" },
      { expr: "WITH x AS (SELECT 1) SELECT * FROM x" },
      { expr: "sum((select amount from t))" },
      "(select count(*) from t)"
    ];
    for (const measure of subqueryMeasures) {
      const guard = guardQuery({
        connectionId: "demo-mysql",
        sourceName: "orders",
        measures: [measure]
      });
      expect(guard, JSON.stringify(measure)).toMatchObject({
        action: "stop",
        reason: "measures_expr_subquery_forbidden",
        failureDimension: "用法与语义",
        data: {
          reason: "measures_expr_subquery_forbidden",
          retryable: false
        }
      });
    }
  });

  it("allows legal declared fields, SQL expressions, literals and comments", () => {
    const legalCases: Array<Record<string, unknown>> = [
      {
        dimensions: [{ field: "order_date" }],
        measures: ["revenue"]
      },
      {
        dimensions: [{ field: "orders.region" }, { field: "demo-mysql.orders.order_date" }],
        measures: ["orders.revenue", "order_count"]
      },
      {
        dimensions: [{ field: "DATE(order_date)" }],
        measures: [{ expr: "sum(round((amount), 2))" }]
      },
      {
        dimensions: [{ field: "orders.amount+1" }]
      },
      {
        measures: [{ expr: "sum(CASE WHEN (region = 'East') THEN amount ELSE 0 END)" }]
      },
      {
        measures: [{ expr: "sum(amount) /* SELECT should be ignored */" }]
      },
      {
        measures: [{ expr: "sum(amount) -- SELECT should be ignored" }]
      },
      {
        measures: [{ expr: "'SELECT' as label" }]
      },
      {
        measures: [{ expr: "sum(selection_value)" }]
      }
    ];
    for (const patch of legalCases) {
      const guard = guardQuery({
        connectionId: "demo-mysql",
        sourceName: "orders",
        ...patch
      });
      expect(guard, JSON.stringify(patch)).toMatchObject({ action: "allow" });
    }
  });

  it("skips validation when the source cannot be resolved, has no positive declaration, or is hidden", () => {
    expect(guardQuery({
      dimensions: [{ field: "missing_col" }],
      measures: ["unknown_metric"]
    }).action).toBe("allow");

    expect(guardQuery({
      connectionId: "demo-mysql",
      sourceName: "measure_only",
      dimensions: [{ field: "whatever" }]
    }).action).toBe("allow");

    expect(guardQuery({
      connectionId: "demo-mysql",
      sourceName: "columns_only",
      measures: ["whatever"]
    }).action).toBe("allow");

    const hiddenGrant = visibleSourceGrantFromNames(new Set(["measure_only"]));
    expect(guardQuery({
      connectionId: "demo-mysql",
      sourceName: "orders",
      measures: ["unknown_metric"],
      dimensions: [{ field: "missing_col" }]
    }, hiddenGrant).action).toBe("allow");
  });
});

describe("REQ-0307 SC-02 feedback / recovery / audit classification consistency", () => {
  const REASONS: Array<[string, RegExp]> = [
    ["granularity_type_mismatch", /粒度|granularity/],
    ["invalid_measure_field", /指标/],
    ["invalid_dimension_field", /维度|列/],
    ["measures_expr_subquery_forbidden", /子查询|SELECT/]
  ];

  it.each(REASONS)("maps %s consistently across feedback, recovery and audit", (reason, pattern) => {
    expect(classifyLocalReasonCategory(reason)).toBe("input");

    const recovery = recoveryForPlanningDenial({ denyReason: reason, traceId: "trace-2" });
    expect(recovery).toMatchObject({
      owner: "asker",
      action: "fix_input",
      phase: "not_started",
      executionStatus: "not_executed",
      traceId: "trace-2"
    });

    const feedback = buildInquiryFeedback({
      origin: "local",
      reason,
      retryable: false,
      recovery,
      traceId: "trace-2"
    });
    expect(feedback.category).toBe("input");
    expect(feedback.userMessage).toMatch(pattern);
    expect(feedback.userMessage).not.toContain("失败原因尚未确认");
    expect(feedback.userAction).not.toContain("重试同一请求");
    expect(feedback.userAction).not.toContain("暂不作重试安排");
    expect(feedback.traceId).toBe("trace-2");

    expect(classifyErrorCategory({ outcome: "error", decisionReason: reason })).toMatchObject({
      category: "validation_failed",
      failureDimension: "用法与语义"
    });
    expect(mapReasonCode({ decisionReason: reason, outcome: "error" })).toMatchObject({
      code: "validation_failed",
      errorCategory: "validation_failed"
    });
  });

  it("uses the listed canonical definition guide when canonical measures are missing", () => {
    const feedback = buildInquiryFeedback({
      origin: "local",
      reason: "invalid_arguments:lucy_query:measures_required",
      category: "input",
      canonicalQuerySchema: "listed",
      traceId: "trace-3"
    });
    expect(feedback.category).toBe("input");
    expect(feedback.userAction).toContain("data_schema_get");
    expect(feedback.userAction).toContain("source.segment");
  });
});

const WIDE_TOKEN = "req0307-wide-token";
const SINGLE_CONN_TOKEN = "req0307-conn-a-token";

function tokenHash(token: string): string {
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

const ACCESS_YAML = `users:
  - id: wide_agent
    name: Wide Agent
    enabled: true
    tokens:
      - hash: "${tokenHash(WIDE_TOKEN)}"
        label: req0307-wide-token
        created: 2026-12-01
    allow:
      tables: ["sales.orders", "sales.customers", "fin.invoices"]
      tools: ["*"]
  - id: conn_a_agent
    name: Conn A Agent
    enabled: true
    tokens:
      - hash: "${tokenHash(SINGLE_CONN_TOKEN)}"
        label: req0307-conn-a-token
        created: 2026-12-01
    allow:
      tables: ["sales.orders", "sales.customers"]
      tools: ["*"]
defaults:
  sensitive_table_prefixes:
    - sales.secret_
`;

const KTX_YAML = `connections:
  conn-a:
    driver: mysql
    enabled_tables:
      - sales.orders
      - sales.customers
  conn-b:
    driver: mysql
    enabled_tables:
      - fin.invoices
  conn-c:
    driver: mysql
    enabled_tables:
      - sales.secret_orders
`;

const SCHEMA_A = `tables:
  orders:
    table: sales.orders
    columns:
      - name: region
        type: string
      - name: amount
        type: number
    measures:
      - name: revenue
        expr: sum(amount)
      - name: order_count
        expr: count(*)
  customers:
    table: sales.customers
    columns:
      - name: region
        type: string
    measures:
      - name: customer_count
        expr: count(*)
      - name: revenue
        expr: sum(amount)
`;

const SCHEMA_B = `tables:
  invoices:
    table: fin.invoices
    columns:
      - name: region
    measures:
      - name: invoice_total
        expr: sum(amount)
`;

const SCHEMA_C = `tables:
  secret_orders:
    table: sales.secret_orders
    columns:
      - name: region
      - name: amount
    measures:
      - name: secret_revenue
        expr: sum(amount)
`;

let projectRoot: string;
let previousProjectRoot: string | undefined;
let previousContentRoot: string | undefined;

async function makeProject() {
  const root = await mkdtemp(path.join(os.tmpdir(), "req0307-query-guardrails-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "conn-a", "_schema"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "conn-b", "_schema"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "conn-c", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(root, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(path.join(root, "semantic-layer", "conn-a", "_schema", "sales.yaml"), SCHEMA_A, "utf8");
  await writeFile(path.join(root, "semantic-layer", "conn-b", "_schema", "fin.yaml"), SCHEMA_B, "utf8");
  await writeFile(path.join(root, "semantic-layer", "conn-c", "_schema", "secret.yaml"), SCHEMA_C, "utf8");
  return root;
}

beforeEach(async () => {
  testState.writeLogMock.mockClear();
  testState.writeAccessLogSourcesMock.mockClear();
  testState.isTokenRevokedMock.mockReset();
  testState.isTokenRevokedMock.mockReturnValue(false);
  testState.recordMcpToolsCallMock.mockClear();
  testState.recordMcpToolsCallMock.mockReturnValue({ callEventId: 1, policyEventId: 2 });
  projectRoot = await makeProject();
  previousProjectRoot = process.env.KTX_PROJECT_ROOT;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  process.env.LUCY_CONTENT_ROOT = ".";
  invalidateContentPathsCache();
});

afterEach(async () => {
  invalidateContentPathsCache();
  resetFieldExposureRuntimeForTests();
  if (previousProjectRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousProjectRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  await rm(projectRoot, { recursive: true, force: true });
});

type ProxyBody = {
  result?: {
    isError?: boolean;
    content?: Array<{ text?: string }>;
    data?: Record<string, unknown>;
  };
};

describe("REQ-0307 SC-04/SC-05/SC-06 MCP proxy envelope and repair payload", () => {
  async function withProxy(run: (port: number) => Promise<void>, options?: BuildProxyOptions) {
    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server, host } = buildProxy(options);
    await new Promise<void>((resolve) => server.listen(0, host, () => resolve()));
    const port = (server.address() as AddressInfo).port;
    try {
      await run(port);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
    }
  }

  async function callTool(port: number, id: string, name: string, args: unknown, token = WIDE_TOKEN) {
    return fetch(`http://127.0.0.1:${port}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name, arguments: args }
      })
    });
  }

  it("keeps canonical database repairs scoped when no tool listing is available", async () => {
    await withProxy(async (port) => {
      const cases = [
        ["explicit_table_required", { measures: ["revenue"] }],
        ["invalid_dimension_field", { sourceName: "orders", measures: ["orders.revenue"], dimensions: [{ field: "orders.missing_col" }] }],
        ["invalid_measure_field", { sourceName: "orders", measures: ["orders.not_a_measure"] }]
      ] as const;
      for (const [reason, query] of cases) {
        const args = { connectionId: "conn-a", ...query };
        const body = await (await callTool(port, "canonical-" + reason, "data_query_run", args)).json() as ProxyBody;
        expect(body.result?.isError).toBe(true);
        expect(body.result?.data).toMatchObject({
          reason, feedback: { category: "input", userAction: expect.stringContaining("tools/list") }
        });
        const text = body.result?.content?.[0]?.text;
        expect(text).toMatch(/source\.measure.*source\.field.*source\.segment.*同一条查询.*声明路径.*不要手工拼接/);
        expect(JSON.stringify(body)).not.toMatch(/lucy_query|lucy_read_source|lucy_catalog|data_schema_get|secret_orders/);
        if (reason === "explicit_table_required") {
          expect(body.result?.data?.examples).toHaveLength(2);
        } else {
          expect(body.result?.data).toMatchObject({
            repair: expect.stringContaining("source.measure"), retryable: false,
            recovery: { action: "fix_input", executionStatus: "not_executed" }
          });
          const legacy = await (await callTool(port, "compat-" + reason, "lucy_query", args)).json() as ProxyBody;
          expect(legacy.result?.data?.repair).toContain("tools/list");
        }
      }
      const denied = await (await callTool(port, "private", "data_query_run", {
        connectionId: "conn-b", measures: ["invoices.invoice_total"]
      }, SINGLE_CONN_TOKEN)).json() as ProxyBody;
      expect(denied.result?.data?.reason).toMatch(/forbidden/);
      expect(JSON.stringify(denied)).not.toMatch(/同一条查询|data_schema_get/);
    });
  });


  it("repairs bare query segments only after ACL and without disclosing possible sources", async () => {
    await withProxy(async (port) => {
      const args = {
        connectionId: "conn-a", measures: ["orders.revenue"],
        dimensions: [{ field: "orders.region" }, { field: "customers.region" }],
        segments: ["private_segment_probe"], filters: [{ field: "orders.amount", op: ">", value: 0 }]
      };
      const body = await (await callTool(port, "segment-fix", "data_query_run", args)).json() as ProxyBody;
      expect(body.result?.isError).toBe(true);
      expect(body.result?.data).toMatchObject({
        reason: "invalid_arguments", detail_reason: "unqualified_segment", retryable: false,
        feedback: { category: "input", userAction: expect.stringContaining("source.segment") },
        recovery: { owner: "asker", action: "fix_input", executionStatus: "not_executed" }
      });
      expect(body.result?.content?.[0]?.text).toContain("source.segment");
      expect(JSON.stringify(body)).not.toMatch(/private_segment_probe|secret_orders|lucy_query|lucy_read_source/);
      const denied = await (await callTool(port, "segment-deny", "data_query_run", {
        connectionId: "conn-b", measures: ["invoices.invoice_total"], segments: args.segments
      }, SINGLE_CONN_TOKEN)).json() as ProxyBody;
      expect(denied.result?.isError).toBe(true);
      expect(denied.result?.data?.reason).toMatch(/forbidden/);
      expect(JSON.stringify(denied)).not.toMatch(/private_segment_probe|unqualified_segment/);
    });
  });

  it("returns input feedback + fix_input recovery for all new guard codes (SC-01/SC-06)", async () => {
    await withProxy(async (port) => {
      const cases: Array<{ id: string; args: Record<string, unknown>; reason: string }> = [
        {
          id: "req0307-dim",
          args: {
            connectionId: "conn-a",
            sourceName: "orders",
            measures: ["orders.revenue"],
            dimensions: [{ field: "orders.missing_col" }]
          },
          reason: "invalid_dimension_field"
        },
        {
          id: "req0307-measure",
          args: {
            connectionId: "conn-a",
            sourceName: "orders",
            measures: ["orders.not_a_measure"]
          },
          reason: "invalid_measure_field"
        },
        {
          id: "req0307-subquery",
          args: {
            connectionId: "conn-a",
            sourceName: "orders",
            measures: [{ expr: "(SELECT COUNT(*) FROM t)" }]
          },
          reason: "measures_expr_subquery_forbidden"
        },
        {
          id: "req0307-granularity",
          args: {
            connectionId: "conn-a",
            sourceName: "orders",
            dimensions: [{ field: "orders.region", granularity: "year" }],
            measures: ["orders.revenue"]
          },
          reason: "granularity_type_mismatch"
        }
      ];
      for (const item of cases) {
        const res = await callTool(port, item.id, "lucy_query", item.args);
        expect(res.status, item.reason).toBe(200);
        const body = await res.json() as ProxyBody;
        expect(body.result?.isError, item.reason).toBe(true);
        const text = body.result?.content?.[0]?.text ?? "";
        expect(text, item.reason).toMatch(/[一-龥]/);
        expect(text).not.toContain("upstream_query_error");
        expect(text).not.toContain("重试同一请求");
        expect(body.result?.data, item.reason).toMatchObject({
          reason: item.reason,
          retryable: false,
          failureDimension: "用法与语义",
          feedback: { category: "input" },
          recovery: {
            owner: "asker",
            action: "fix_input",
            phase: "not_started",
            executionStatus: "not_executed"
          }
        });
      }
    });
  });

  it("filters explicit_table_required:<empty> examples by connectionId and makes them replayable (SC-04)", async () => {
    await withProxy(async (port) => {
      const res = await callTool(port, "req0307-empty-with-conn", "lucy_query", {
        connectionId: "conn-a",
        measures: ["revenue"]
      });
      expect(res.status).toBe(200);
      const body = await res.json() as ProxyBody;
      expect(body.result?.isError).toBe(true);
      const text = body.result?.content?.[0]?.text ?? "";
      expect(text).toMatch(/[一-龥]/);
      const data = body.result?.data ?? {};
      expect(data.reason).toBe("explicit_table_required");
      expect(data.failureDimension).toBe("用法与语义");
      expect(data.feedback).toMatchObject({ category: "input" });
      const examples = data.examples as Array<{ source: string; args: Record<string, unknown> }>;
      expect(Array.isArray(examples)).toBe(true);
      expect(examples.length).toBeGreaterThan(0);
      const sources = examples.map((example) => example.source).sort();
      expect(sources).toEqual(["customers", "orders"]);
      for (const example of examples) {
        expect(example.args.connectionId).toBe("conn-a");
        expect(example.args.sourceName).toBe(example.source);
        expect(JSON.stringify(example.args)).toContain(example.source);
      }
      const examplesJson = JSON.stringify(examples);
      expect(examplesJson).not.toContain("invoices");
      expect(examplesJson).not.toContain("conn-b");
    });
  });

  it("keeps explicit_table_required:<empty> examples replayable with snake_case connection_id alias", async () => {
    await withProxy(async (port) => {
      const res = await callTool(port, "req0307-empty-no-conn", "lucy_query", {
        connection_id: "conn-a",
        measures: ["revenue"]
      }, SINGLE_CONN_TOKEN);
      expect(res.status).toBe(200);
      const body = await res.json() as ProxyBody;
      expect(body.result?.data?.failureDimension).toBe("用法与语义");
      const examples = body.result?.data?.examples as Array<{ source: string; args: Record<string, unknown> }>;
      expect(examples.length).toBeGreaterThan(0);
      for (const example of examples) {
        expect(example.args.connectionId).toBe("conn-a");
        expect(example.args.sourceName).toBe(example.source);
      }
      expect(examples.map((example) => example.source).sort()).toEqual(["customers", "orders"]);
    });
  });

  it("keeps named explicit_table_required:<table> as 权限拒绝 (SC-05)", async () => {
    await withProxy(async (port) => {
      const res = await callTool(port, "req0307-secret", "lucy_query", {
        connectionId: "conn-c",
        sourceName: "secret_orders",
        measures: ["secret_revenue"]
      });
      expect(res.status).toBe(200);
      const body = await res.json() as ProxyBody;
      expect(body.result?.isError).toBe(true);
      expect(body.result?.data?.failureDimension).toBe("权限拒绝");
      expect(body.result?.data?.reason).toBe("explicit_table_required");
      expect(body.result?.data).not.toHaveProperty("examples");
    });
  });
});
