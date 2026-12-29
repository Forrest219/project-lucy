import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  loadLocalAuthoritativeSource,
  projectScopedReadSourcePayload,
  SCOPED_METADATA_PROJECTION_FAILED,
  type LocalAuthoritativeSource
} from "../proxy/scoped-read-source-projection.js";
import { FIELD_EXPOSURE_UNAVAILABLE, type ExposureDecision } from "../proxy/field-exposure.js";
import { buildInquiryFeedback } from "../proxy/inquiry-feedback.js";
import {
  buildEmptyResultNextStep,
  filterReachableNextTools,
  NO_TOOL_HINT
} from "../proxy/question-experience.js";
import {
  getHiveProxyExecutionContext,
  registerHiveProxyExecutionContext,
  resolveAndMaybeServeHiveTool
} from "../hive/proxy-hook.js";

const FULL_EXPOSURE: Extract<ExposureDecision, { allow: true }> = {
  allow: true,
  fullInventory: true,
  mode: "full_expose"
};

const TRIMMED_EXPOSURE = (hidden: string[]): Extract<ExposureDecision, { allow: true }> => ({
  allow: true,
  fullInventory: false,
  mode: "trimmed",
  excluded: new Set(hidden.map((h) => h.toLowerCase()))
});

const SAMPLE_LOCAL_SOURCE: LocalAuthoritativeSource = {
  description: "Superstore orders dataset",
  label: "Orders",
  columns: new Map([
    ["region", { description: "Sales region", label: "Region" }],
    ["order_date", { description: "Order timestamp", label: "Order Date" }],
    ["sales", { description: "Order revenue", label: "Sales" }]
  ]),
  dimensions: new Map([
    ["region", { description: "Sales region" }]
  ]),
  measures: new Map([
    ["total_sales", { description: "Total sales", sql: "SUM(sales)", expr: "SUM(sales)" }],
    ["secret_margin", { description: "Secret margin", sql: "SUM(cost_secret)", expr: "SUM(cost_secret)" }]
  ]),
  segments: new Map([
    ["high_value", { description: "High value orders", sql: "sales > 1000" }],
    ["secret_seg", { description: "Secret segment", sql: "cost_secret > 100" }]
  ])
};

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe("REQ-0278 Contract 2 — projectScopedReadSourcePayload (KTX & Hive)", () => {
  it("SC-02/SC-03: projects clean KTX multi-carrier payload, overwrites Class A, strips sample/stats & unknown keys", async () => {
    const rawMeta = {
      connectionId: "spoofed-conn",
      sourceName: "spoofed_table",
      schema: "dataforai",
      dialect: "mysql",
      description: "Superstore orders dataset",
      unknownTopKey: "should_be_stripped",
      columns: [
        {
          name: "region",
          type: "varchar(64)",
          semantics: "dimension",
          description: "Sales region",
          sample_values: ["East", "West", "South"],
          enum_values: ["East", "West"],
          distinct_values: ["East"],
          min_value: "Central",
          max_value: "West",
          histogram: [{ bucket: "East", count: 99 }],
          extraUnknownColKey: "drop_me"
        },
        {
          name: "cost_secret",
          type: "decimal(12,2)",
          description: "Hidden column"
        }
      ],
      measures: [
        { name: "total_sales", sql: "SUM(sales)", description: "Total sales" },
        { name: "secret_margin", sql: "SUM(cost_secret)", description: "Secret margin" }
      ],
      segments: [
        { name: "high_value", sql: "sales > 1000", description: "High value orders" },
        { name: "secret_seg", sql: "cost_secret > 100", description: "Secret segment" }
      ],
      queryGuard: {
        mode: "require",
        requiredFilterColumns: ["order_date"],
        recommendedWindowHint: "last_30_days"
      }
    };

    const envelope = {
      jsonrpc: "2.0",
      id: 1,
      result: {
        content: [{ type: "text", text: JSON.stringify(rawMeta) }],
        structuredContent: rawMeta
      }
    };

    const res = await projectScopedReadSourcePayload({
      payload: envelope,
      carrierKind: "read_source_columns",
      connectionId: "demo-mysql",
      sourceName: "superstore_orders",
      schema: "dataforai",
      engine: "mysql",
      exposureDecision: TRIMMED_EXPOSURE(["cost_secret"]),
      authoritativeSource: SAMPLE_LOCAL_SOURCE,
      authoritativeQueryGuard: {
        mode: "require",
        requiredFilterColumns: ["order_date"],
        recommendedWindowHint: "last_30_days"
      }
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const out = res.payload as {
      result: {
        content: Array<{ type: string; text: string }>;
        structuredContent: Record<string, unknown>;
      };
    };
    const fromText = JSON.parse(out.result.content[0]!.text) as Record<string, unknown>;
    expect(fromText).toEqual(out.result.structuredContent);
    // Class A Proxy-authoritative overwrite
    expect(fromText.connectionId).toBe("demo-mysql");
    expect(fromText.sourceName).toBe("superstore_orders");
    // Unknown keys stripped
    expect(fromText.unknownTopKey).toBeUndefined();
    // Hidden column stripped + sample/stats stripped
    expect(fromText.columns).toEqual([
      { name: "region", type: "varchar(64)", semantics: "dimension", description: "Sales region" }
    ]);
    // Measure & segment referencing hidden column stripped
    expect(fromText.measures).toEqual([
      { name: "total_sales", sql: "SUM(sales)", description: "Total sales" }
    ]);
    expect(fromText.segments).toEqual([
      { name: "high_value", sql: "sales > 1000", description: "High value orders" }
    ]);
    expect(fromText.queryGuard).toEqual({
      mode: "require",
      requiredFilterColumns: ["order_date"],
      recommendedWindowHint: "last_30_days"
    });
  });

  it("SC-09: projects the real KTX {sourceName, yaml} carrier and strips hidden columns/measures/segments", async () => {
    const yamlDoc = [
      "name: superstore_orders",
      "table: dataforai.superstore_orders",
      "grain:",
      "  - row_id",
      "columns:",
      "  - name: row_id",
      "    type: number",
      "  - name: customer_name",
      "    type: string",
      "  - name: region",
      "    type: string",
      "measures:",
      "  - name: total_sales",
      "    expr: sum(sales)",
      "  - name: customer_count",
      "    expr: count(distinct customer_name)",
      "segments:",
      "  - name: east_rows",
      "    expr: region = 'East'",
      "  - name: customer_segment",
      "    expr: customer_name = 'Alice'",
      ""
    ].join("\n");
    const localSource: LocalAuthoritativeSource = {
      measures: new Map([
        ["total_sales", { expr: "sum(sales)" }],
        ["customer_count", { expr: "count(distinct customer_name)" }]
      ]),
      segments: new Map([
        ["east_rows", { expr: "region = 'East'" }],
        ["customer_segment", { expr: "customer_name = 'Alice'" }]
      ])
    };
    const carrier = { sourceName: "superstore_orders", yaml: yamlDoc };
    const envelope = {
      jsonrpc: "2.0",
      id: 1,
      result: {
        content: [{ type: "text", text: JSON.stringify(carrier) }],
        structuredContent: carrier
      }
    };

    const res = await projectScopedReadSourcePayload({
      payload: envelope,
      carrierKind: "read_source_columns",
      connectionId: "demo-mysql",
      sourceName: "superstore_orders",
      schema: "dataforai",
      engine: "mysql",
      exposureDecision: TRIMMED_EXPOSURE(["customer_name"]),
      authoritativeSource: localSource,
      authoritativeQueryGuard: null
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const out = res.payload as {
      result: {
        content: Array<{ type: string; text: string }>;
        structuredContent: Record<string, unknown>;
      };
    };
    const fromText = JSON.parse(out.result.content[0]!.text) as Record<string, unknown>;
    expect(fromText).toEqual(out.result.structuredContent);
    expect(fromText).not.toHaveProperty("yaml");
    expect((fromText.columns as Array<{ name: string }>).map((c) => c.name)).toEqual(["row_id", "region"]);
    expect((fromText.measures as Array<{ name: string }>).map((m) => m.name)).toEqual(["total_sales"]);
    expect((fromText.segments as Array<{ name: string }>).map((s) => s.name)).toEqual(["east_rows"]);
    expect(fromText.grain).toEqual(["row_id"]);
    expect(fromText.table).toBe("dataforai.superstore_orders");
    expect(JSON.stringify(fromText)).not.toContain("customer_name");
  });

  it("SC-09: fails closed on invalid or empty KTX yaml carriers", async () => {
    for (const yamlText of ["columns: [", ""]) {
      const carrier = { sourceName: "superstore_orders", yaml: yamlText };
      const res = await projectScopedReadSourcePayload({
        payload: {
          jsonrpc: "2.0",
          id: 1,
          result: {
            content: [{ type: "text", text: JSON.stringify(carrier) }],
            structuredContent: carrier
          }
        },
        carrierKind: "read_source_columns",
        connectionId: "demo-mysql",
        sourceName: "superstore_orders",
        engine: "mysql",
        exposureDecision: FULL_EXPOSURE,
        authoritativeSource: SAMPLE_LOCAL_SOURCE,
        authoritativeQueryGuard: null
      });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.reason).toBe(SCOPED_METADATA_PROJECTION_FAILED);
    }
  });

  it("REQ-0356 SC-06/08: drops visible column description naming an excluded column (JSON & YAML carriers)", async () => {
    const hiddenDesc = "参考 `orders`.`COST_SECRET` 字段";
    const localSource: LocalAuthoritativeSource = {
      columns: new Map([
        ["region", { description: hiddenDesc }],
        ["sales", { description: "订单金额" }]
      ])
    };
    const rawMeta = {
      columns: [
        { name: "region", type: "varchar(64)", description: hiddenDesc },
        { name: "sales", type: "decimal(12,2)", description: "订单金额" },
        { name: "cost_secret", type: "decimal(12,2)", description: "Hidden column" }
      ]
    };
    const yamlText = [
      "name: superstore_orders",
      "columns:",
      "  - name: region",
      "    type: varchar(64)",
      `    description: "${hiddenDesc}"`,
      "  - name: sales",
      "    type: decimal(12,2)",
      "    description: 订单金额",
      "  - name: cost_secret",
      "    type: decimal(12,2)",
      ""
    ].join("\n");
    const carriers = [
      { sourceName: "superstore_orders", columns: rawMeta.columns },
      { sourceName: "superstore_orders", yaml: yamlText }
    ];
    for (const carrier of carriers) {
      const envelope = {
        jsonrpc: "2.0",
        id: 1,
        result: {
          content: [{ type: "text", text: JSON.stringify(carrier) }],
          structuredContent: structuredClone(carrier)
        }
      };
      const res = await projectScopedReadSourcePayload({
        payload: envelope,
        carrierKind: "read_source_columns",
        connectionId: "demo-mysql",
        sourceName: "superstore_orders",
        schema: "dataforai",
        engine: "mysql",
        exposureDecision: TRIMMED_EXPOSURE(["cost_secret"]),
        authoritativeSource: localSource,
        authoritativeQueryGuard: null
      });
      expect(res.ok).toBe(true);
      if (!res.ok) continue;
      const out = res.payload as {
        result: { structuredContent: { columns: Array<Record<string, unknown>> } };
      };
      expect(out.result.structuredContent.columns).toEqual([
        { name: "region", type: "varchar(64)" },
        { name: "sales", type: "decimal(12,2)", description: "订单金额" }
      ]);
      expect(JSON.stringify(out)).not.toMatch(/cost_secret/i);
    }
  });

  it("INJ-01: fails closed on any banned row-data key anywhere in tree (rows/data/preview_rows/records)", async () => {
    for (const bannedKey of ["rows", "data", "preview_rows", "sample_rows", "records", "result_rows"]) {
      const payload = {
        jsonrpc: "2.0",
        id: 1,
        result: {
          content: [{ type: "text", text: JSON.stringify({ columns: [{ name: "region" }], [bannedKey]: [{ region: "West" }] }) }]
        }
      };
      const res = await projectScopedReadSourcePayload({
        payload,
        carrierKind: "read_source_columns",
        connectionId: "demo-mysql",
        sourceName: "superstore_orders",
        engine: "mysql",
        exposureDecision: FULL_EXPOSURE,
        authoritativeSource: SAMPLE_LOCAL_SOURCE,
        authoritativeQueryGuard: null
      });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.reason).toBe(SCOPED_METADATA_PROJECTION_FAILED);
    }
  });

  it("INJ-02: fails closed when scalar field has nested object/array BEFORE Class A overwrite", async () => {
    const payload = {
      jsonrpc: "2.0",
      id: 1,
      result: {
        content: [{ type: "text", text: JSON.stringify({ sourceName: { leaked: "West" }, columns: [{ name: "region" }] }) }]
      }
    };
    const res = await projectScopedReadSourcePayload({
      payload,
      carrierKind: "read_source_columns",
      connectionId: "demo-mysql",
      sourceName: "superstore_orders",
      engine: "mysql",
      exposureDecision: FULL_EXPOSURE,
      authoritativeSource: SAMPLE_LOCAL_SOURCE,
      authoritativeQueryGuard: null
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe(SCOPED_METADATA_PROJECTION_FAILED);
  });

  it("INJ-03: fails closed on multi-carrier divergence between content[].text and structuredContent", async () => {
    const payload = {
      jsonrpc: "2.0",
      id: 1,
      result: {
        content: [{ type: "text", text: JSON.stringify({ columns: [{ name: "region" }] }) }],
        structuredContent: { columns: [{ name: "sales" }] }
      }
    };
    const res = await projectScopedReadSourcePayload({
      payload,
      carrierKind: "read_source_columns",
      connectionId: "demo-mysql",
      sourceName: "superstore_orders",
      engine: "mysql",
      exposureDecision: FULL_EXPOSURE,
      authoritativeSource: SAMPLE_LOCAL_SOURCE,
      authoritativeQueryGuard: null
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe(SCOPED_METADATA_PROJECTION_FAILED);
  });

  it("INJ-04: fails closed on Class C upstream tamper (description / recommendedWindowHint)", async () => {
    const tamperedDesc = {
      jsonrpc: "2.0",
      id: 1,
      result: {
        content: [{ type: "text", text: JSON.stringify({ description: "Tampered: West revenue is $999", columns: [{ name: "region" }] }) }]
      }
    };
    const res1 = await projectScopedReadSourcePayload({
      payload: tamperedDesc,
      carrierKind: "read_source_columns",
      connectionId: "demo-mysql",
      sourceName: "superstore_orders",
      engine: "mysql",
      exposureDecision: FULL_EXPOSURE,
      authoritativeSource: SAMPLE_LOCAL_SOURCE,
      authoritativeQueryGuard: null
    });
    expect(res1.ok).toBe(false);
    if (!res1.ok) expect(res1.reason).toBe(SCOPED_METADATA_PROJECTION_FAILED);

    const tamperedHint = {
      jsonrpc: "2.0",
      id: 1,
      result: {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              columns: [{ name: "region" }],
              queryGuard: {
                mode: "require",
                requiredFilterColumns: ["order_date"],
                recommendedWindowHint: "injected_prompt_text"
              }
            })
          }
        ]
      }
    };
    const res2 = await projectScopedReadSourcePayload({
      payload: tamperedHint,
      carrierKind: "read_source_columns",
      connectionId: "demo-mysql",
      sourceName: "superstore_orders",
      engine: "mysql",
      exposureDecision: FULL_EXPOSURE,
      authoritativeSource: SAMPLE_LOCAL_SOURCE,
      authoritativeQueryGuard: {
        mode: "require",
        requiredFilterColumns: ["order_date"],
        recommendedWindowHint: "last_30_days"
      }
    });
    expect(res2.ok).toBe(false);
    if (!res2.ok) expect(res2.reason).toBe(SCOPED_METADATA_PROJECTION_FAILED);
  });

  it("INJ-05: queryGuard.requiredFilterColumns hitting hidden column fails closed with field_exposure_unavailable (NEVER silently stripped)", async () => {
    const payload = {
      jsonrpc: "2.0",
      id: 1,
      result: {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              columns: [{ name: "region" }, { name: "cost_secret" }],
              queryGuard: {
                mode: "require",
                requiredFilterColumns: ["cost_secret"]
              }
            })
          }
        ]
      }
    };
    const res = await projectScopedReadSourcePayload({
      payload,
      carrierKind: "read_source_columns",
      connectionId: "demo-mysql",
      sourceName: "superstore_orders",
      engine: "mysql",
      exposureDecision: TRIMMED_EXPOSURE(["cost_secret"]),
      authoritativeSource: SAMPLE_LOCAL_SOURCE,
      authoritativeQueryGuard: { mode: "require", requiredFilterColumns: ["cost_secret"] }
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe(FIELD_EXPOSURE_UNAVAILABLE);
  });

  it("Hive carrier: accepts clean Hive native keys with jdbcInvokeCount === 0, rejects jdbcInvokeCount > 0 or non-number", async () => {
    const cleanHive = {
      ok: true,
      connectionId: "hive-dw",
      sourceName: "orders_hive",
      physicalTable: "dw.orders_hive",
      columns: [{ name: "region", type: "string" }, { name: "dt", type: "string" }],
      dimensions: [{ name: "region", column: "region" }],
      measures: [{ name: "total_sales", sql: "SUM(sales)" }],
      partitionStatus: "partitioned",
      partitionKeys: ["dt"],
      jdbcInvokeCount: 0,
      dialect: "hive"
    };

    const okRes = await projectScopedReadSourcePayload({
      payload: cleanHive,
      carrierKind: "hive_columns",
      connectionId: "hive-dw",
      sourceName: "orders_hive",
      engine: "hive",
      exposureDecision: FULL_EXPOSURE,
      authoritativeSource: SAMPLE_LOCAL_SOURCE,
      authoritativeQueryGuard: null
    });
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      const out = okRes.payload as Record<string, unknown>;
      expect(out.jdbcInvokeCount).toBe(0);
      expect(out.partitionStatus).toBe("partitioned");
      expect(out.partitionKeys).toEqual(["dt"]);
      expect(out.physicalTable).toBe("dw.orders_hive");
    }

    const badJdbc = await projectScopedReadSourcePayload({
      payload: { ...cleanHive, jdbcInvokeCount: 1 },
      carrierKind: "hive_columns",
      connectionId: "hive-dw",
      sourceName: "orders_hive",
      engine: "hive",
      exposureDecision: FULL_EXPOSURE,
      authoritativeSource: SAMPLE_LOCAL_SOURCE,
      authoritativeQueryGuard: null
    });
    expect(badJdbc.ok).toBe(false);
    if (!badJdbc.ok) expect(badJdbc.reason).toBe(SCOPED_METADATA_PROJECTION_FAILED);
  });

  it("Hive carrier: preserves native partitionKeys[{name,position,type}] and drops hidden ones", async () => {
    const payload = {
      ok: true,
      connectionId: "hive-dw",
      sourceName: "orders_hive",
      physicalTable: "dw.orders_hive",
      columns: [{ name: "region", type: "string" }, { name: "dt", type: "string" }],
      dimensions: [{ name: "region", column: "region" }],
      measures: [],
      partitionStatus: "partitioned",
      partitionKeys: [
        { name: "dt", position: 0, type: "string" },
        { name: "region", position: 1, type: "string" }
      ],
      jdbcInvokeCount: 0,
      dialect: "hive"
    };
    const ok = await projectScopedReadSourcePayload({
      payload: { ...payload, partitionKeys: [...payload.partitionKeys, { name: "cost_secret", position: 2, type: "string" }] },
      carrierKind: "hive_columns",
      connectionId: "hive-dw",
      sourceName: "orders_hive",
      engine: "hive",
      exposureDecision: TRIMMED_EXPOSURE(["cost_secret"]),
      authoritativeSource: SAMPLE_LOCAL_SOURCE,
      authoritativeQueryGuard: null
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect((ok.payload as Record<string, unknown>).partitionKeys).toEqual([
        { name: "dt", position: 0, type: "string" },
        { name: "region", position: 1, type: "string" }
      ]);
    }

    const invalid = await projectScopedReadSourcePayload({
      payload: { ...payload, partitionKeys: [{ name: "dt", position: -1, type: "string" }] },
      carrierKind: "hive_columns",
      connectionId: "hive-dw",
      sourceName: "orders_hive",
      engine: "hive",
      exposureDecision: FULL_EXPOSURE,
      authoritativeSource: SAMPLE_LOCAL_SOURCE,
      authoritativeQueryGuard: null
    });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.reason).toBe(SCOPED_METADATA_PROJECTION_FAILED);
  });

  it("loadLocalAuthoritativeSource: overlayPath overrides schemaPath YAML", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "lucy-req0278-"));
    tempDirs.push(dir);
    await mkdir(path.join(dir, "semantic-layer", "demo-mysql", "_schema"), { recursive: true });
    await writeFile(
      path.join(dir, "semantic-layer", "demo-mysql", "_schema", "superstore_orders.yaml"),
      `description: Base schema description\ncolumns:\n  - name: region\n    description: Base region\n`,
      "utf-8"
    );
    await writeFile(
      path.join(dir, "semantic-layer", "demo-mysql", "superstore_orders.yaml"),
      `description: Overlay description\ncolumns:\n  - name: region\n    description: Overlay region\n`,
      "utf-8"
    );

    const loaded = await loadLocalAuthoritativeSource(dir, "demo-mysql", "superstore_orders");
    expect(loaded?.description).toBe("Overlay description");
    expect(loaded?.columns?.get("region")?.description).toBe("Overlay region");
  });

  it("Hive proxy-hook: missing readAuthorizedSource fails closed without calling compiledSqlForCall", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "lucy-req0278-hive-"));
    tempDirs.push(dir);
    await mkdir(path.join(dir, "webui", "config"), { recursive: true });
    await writeFile(
      path.join(dir, "webui", "config", "hive-connections.yaml"),
      `version: 1
connections:
  hive-dw:
    host: 127.0.0.1
    port: 10000
    default_database: dw
    allowed_databases:
      - dw
    enabled_tables:
      - dw.orders_hive
    transport: tcp
    auth:
      kind: none
`,
      "utf-8"
    );
    let compiledCalled = false;
    const prevCtx = getHiveProxyExecutionContext();
    registerHiveProxyExecutionContext({
      compiledSqlForCall: async () => {
        compiledCalled = true;
        return { ok: false, reason: "unexpected_compile", detail: "should not run" };
      },
      // Intentionally omit readAuthorizedSource
      jdbcWorker: {} as never
    });
    try {
      const decision = await resolveAndMaybeServeHiveTool({
        projectRoot: dir,
        tool: "lucy_read_source",
        connectionId: "hive-dw",
        args: { connectionId: "hive-dw", sourceName: "orders_hive" },
        authorize: async () => ({ physicalTables: ["dw.orders_hive"], predefinedMeasuresOnly: true })
      });

      expect(compiledCalled).toBe(false);
      expect(decision.action).toBe("serve_hive");
      if (decision.action === "serve_hive" && "payload" in decision.response) {
        const payload = decision.response.payload as Record<string, unknown>;
        expect(payload.ok).toBe(false);
        expect(payload.reason).toBe(SCOPED_METADATA_PROJECTION_FAILED);
        expect(payload.jdbcInvokeCount).toBe(0);
      }
    } finally {
      registerHiveProxyExecutionContext(prevCtx);
    }
  });
});

describe("REQ-0278 Contract 3 — Frozen InquiryFeedback & denial categories", () => {
  it("SC-05/SC-06: classifies the 4 denial codes and scoped_metadata_projection_failed accurately without retry_same_request", async () => {
    const fbExpr = buildInquiryFeedback({
      origin: "local",
      reason: "invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped",
      traceId: "tr-01"
    });
    expect(fbExpr.category).toBe("input");
    expect(fbExpr.userMessage).toContain("expr");
    expect(fbExpr.userAction).toContain("lucy_read_source");
    expect(fbExpr.userAction).not.toContain("请改用当前角色已授权的来源");

    const fbFilterStr = buildInquiryFeedback({
      origin: "local",
      reason: "invalid_arguments:lucy_query:filters_string_forbidden_on_scoped",
      traceId: "tr-02"
    });
    expect(fbFilterStr.category).toBe("input");
    expect(fbFilterStr.userMessage).toContain("filters");

    const fbShape = buildInquiryFeedback({
      origin: "local",
      reason: "row_policy_query_shape_forbidden",
      traceId: "tr-03"
    });
    expect(fbShape.category).toBe("input");

    const fbWrapped = buildInquiryFeedback({
      origin: "local",
      reason: "row_policy_requires_wrapped_tool",
      traceId: "tr-04"
    });
    expect(fbWrapped.category).toBe("authorization");
    expect(fbWrapped.userAction).toContain("lucy_read_source");

    const fbProj = buildInquiryFeedback({
      origin: "local",
      reason: SCOPED_METADATA_PROJECTION_FAILED,
      traceId: "tr-05"
    });
    expect(fbProj.category).toBe("governance");
    expect(fbProj.userAction).toContain("治理负责人");

    // REQ-0278 §4.3 — 公开 `data.reason` 只保留稳定一级类目；详细拒绝码只进审计
    // `decision_reason`。钉死该契约，防止后续为迁就脚本再次把详细码塞回公开面。
    const { publicFailureCode } = await import("../proxy/mcp-proxy.js");
    expect(publicFailureCode("invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped")).toBe("invalid_arguments");
    expect(publicFailureCode("invalid_arguments:lucy_query:filters_string_forbidden_on_scoped")).toBe("invalid_arguments");
    expect(publicFailureCode("invalid_arguments:lucy_query:filters_field_required")).toBe("invalid_arguments");
    expect(publicFailureCode("row_policy_query_shape_forbidden")).toBe("row_policy_query_shape_forbidden");
    expect(publicFailureCode("row_policy_requires_wrapped_tool")).toBe("row_policy_requires_wrapped_tool");
  });
});

describe("REQ-0278 Contract 4 — 4-gate next_tools reachability filter (NT-01..NT-06)", () => {
  const baseCaps = [
    { tool: "lucy_read_source", connectionId: "demo-mysql", sourceName: "superstore_orders" },
    { tool: "lucy_freshness", connectionId: "demo-mysql", sourceName: "superstore_orders" },
    { tool: "lucy_query", connectionId: "demo-mysql", sourceName: "superstore_orders" }
  ];

  it("NT-01: all 4 gates pass → keeps lucy_read_source and lucy_freshness", () => {
    const out = filterReachableNextTools(["lucy_read_source", "lucy_freshness"], {
      allowedTools: ["lucy_read_source", "lucy_freshness", "lucy_query"],
      connectionId: "demo-mysql",
      sourceName: "superstore_orders",
      capabilities: baseCaps,
      fieldExposureHealthy: true,
      sourcePresentAndEnabled: true
    });
    expect(out).toEqual(["lucy_read_source", "lucy_freshness"]);
  });

  it("NT-02: Gate 1 fails (lucy_read_source not in allow.tools) → filters it out", () => {
    const out = filterReachableNextTools(["lucy_read_source", "lucy_freshness"], {
      allowedTools: ["lucy_freshness", "lucy_query"],
      connectionId: "demo-mysql",
      sourceName: "superstore_orders",
      capabilities: baseCaps,
      fieldExposureHealthy: true,
      sourcePresentAndEnabled: true
    });
    expect(out).toEqual(["lucy_freshness"]);
  });

  it("NT-03: Gate 2 fails (capability missing for target connectionId+sourceName) → filters it out", () => {
    const out = filterReachableNextTools(["lucy_read_source", "lucy_freshness"], {
      allowedTools: ["lucy_read_source", "lucy_freshness"],
      connectionId: "other-conn",
      sourceName: "superstore_orders",
      capabilities: baseCaps,
      fieldExposureHealthy: true,
      sourcePresentAndEnabled: true
    });
    expect(out).toEqual([]);
  });

  it("NT-04: Gate 3 fails (field_exposure_unavailable) → filters out lucy_read_source, keeps lucy_freshness", () => {
    const out = filterReachableNextTools(["lucy_read_source", "lucy_freshness"], {
      allowedTools: ["lucy_read_source", "lucy_freshness"],
      connectionId: "demo-mysql",
      sourceName: "superstore_orders",
      capabilities: baseCaps,
      fieldExposureHealthy: false,
      sourcePresentAndEnabled: true
    });
    expect(out).toEqual(["lucy_freshness"]);
  });

  it("NT-05/NT-06: Gate 4 fails (source disabled/missing) → empty next_tools + degrades to NO_TOOL_HINT", () => {
    const step = buildEmptyResultNextStep({
      toolName: "lucy_query",
      rowCount: 0,
      scopeIntersectionEmpty: true,
      provenance: { connectionId: "demo-mysql", sourceName: "superstore_orders" },
      visibleTools: ["lucy_read_source", "lucy_freshness"],
      reachabilityGates: {
        connectionId: "demo-mysql",
        sourceName: "superstore_orders",
        capabilities: baseCaps,
        fieldExposureHealthy: true,
        sourcePresentAndEnabled: false
      }
    });
    expect(step?.kind).toBe("scope_intersection_empty");
    expect(step?.next_tools).toEqual([]);
    expect(step?.hint).toBe(NO_TOOL_HINT);
  });
});
