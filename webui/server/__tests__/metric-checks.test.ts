import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stringify as stringifyYaml } from "yaml";
import { checkMetricCatalogHealth, clearMetricChecksCache } from "../metric-checks.js";
import { resolveMetricsDir } from "../metric-store.js";
import { registerMetricRoutes } from "../metrics.js";
import { invalidateContentPathsCache, resolveContentPaths } from "../paths.js";

async function writeYaml(filePath: string, data: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, stringifyYaml(data), "utf8");
}

async function setupProjectFixture(): Promise<{ root: string; metricsDir: string; semanticDir: string }> {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-metric-checks-"));
  await writeFile(path.join(root, "ktx.yaml"), "connections: {}\n", "utf8");
  await mkdir(path.join(root, "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer"), { recursive: true });
  const [metricsDir, contentPaths] = await Promise.all([
    resolveMetricsDir(root),
    resolveContentPaths(root)
  ]);
  return { root, metricsDir, semanticDir: contentPaths.semanticLayer };
}

describe("metric-checks (Wave 2a: non-blocking static health checker)", () => {
  let root = "";
  let metricsDir = "";
  let semanticDir = "";
  let prevProjectRoot: string | undefined;

  beforeEach(async () => {
    clearMetricChecksCache();
    prevProjectRoot = process.env.KTX_PROJECT_ROOT;
    const fixture = await setupProjectFixture();
    root = fixture.root;
    metricsDir = fixture.metricsDir;
    semanticDir = fixture.semanticDir;
    process.env.KTX_PROJECT_ROOT = root;
    invalidateContentPathsCache();
  });

  afterEach(async () => {
    if (prevProjectRoot === undefined) {
      delete process.env.KTX_PROJECT_ROOT;
    } else {
      process.env.KTX_PROJECT_ROOT = prevProjectRoot;
    }
    invalidateContentPathsCache();
    clearMetricChecksCache();
    if (root) {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("SC-01: reports 0 issues when bound and unbound metrics are healthy", async () => {
    await writeYaml(path.join(semanticDir, "warehouse/_schema/public.yaml"), {
      tables: {
        sales_orders: {
          columns: [
            { name: "order_date", type: "time" },
            { name: "region", type: "string" },
            { name: "channel", type: "string" }
          ]
        }
      }
    });
    await writeYaml(path.join(semanticDir, "warehouse/sales_orders.yaml"), {
      measures: [{ name: "total_gmv", expr: "SUM(amount)" }],
      segments: [{ name: "paid_orders", description: "status = 'paid'" }]
    });

    await writeYaml(path.join(metricsDir, "ecommerce.yaml"), {
      schema_version: 1,
      domain: "ecommerce",
      display_name: "电商",
      metrics: [
        {
          id: "ecommerce.gmv",
          name: "gmv",
          display_name: "成交总额",
          schema_version: 1,
      domain: "ecommerce",
          synonyms: ["GMV", "交易额"],
          description: "已支付订单总金额",
          governance: { status: "certified", owner: "张敏" },
          binding: {
            status: "bound",
            connection: "warehouse",
            source: "public.sales_orders",
            measure_ref: "total_gmv",
            default_segments: ["paid_orders"],
            default_time_dimension: "order_date",
            allowed_dimensions: ["region", "channel"]
          }
        },
        {
          id: "ecommerce.repurchase_rate",
          name: "repurchase_rate",
          display_name: "复购率",
          schema_version: 1,
      domain: "ecommerce",
          synonyms: ["二次购买率"],
          description: "近90天复购用户占比",
          governance: { status: "draft", owner: "张敏" },
          binding: { status: "unbound" }
        }
      ]
    });

    const report = await checkMetricCatalogHealth(root);
    expect(report.issues).toEqual([]);
    expect(report.summary).toEqual({
      total: 2,
      certified: 1,
      bound: 1,
      healthy: 2,
      brokenLink: 0,
      synonymConflict: 0
    });
  });

  it("SC-02: detects all 4 broken-link warning codes without cascading noise", async () => {
    await writeYaml(path.join(semanticDir, "warehouse/_schema/public.yaml"), {
      tables: {
        sales_orders: {
          columns: [
            { name: "order_date", type: "time" },
            { name: "region", type: "string" }
          ]
        }
      }
    });
    await writeYaml(path.join(semanticDir, "warehouse/sales_orders.yaml"), {
      measures: [{ name: "total_gmv", expr: "SUM(amount)" }],
      segments: [{ name: "paid_orders" }]
    });

    await writeYaml(path.join(metricsDir, "ecommerce.yaml"), {
      schema_version: 1,
      domain: "ecommerce",
      display_name: "电商",
      metrics: [
        {
          id: "ecommerce.missing_src",
          name: "missing_src",
          display_name: "断链源指标",
          schema_version: 1,
      domain: "ecommerce",
          synonyms: [],
          description: "引用了不存在的表",
          governance: { status: "certified", owner: "张敏" },
          binding: {
            status: "bound",
            connection: "warehouse",
            source: "public.deleted_table",
            measure_ref: "total_gmv",
            default_segments: ["paid_orders"],
            default_time_dimension: "order_date"
          }
        },
        {
          id: "ecommerce.broken_refs",
          name: "broken_refs",
          display_name: "断链字段指标",
          schema_version: 1,
      domain: "ecommerce",
          synonyms: [],
          description: "表存在但度量/过滤段/维度缺失",
          governance: { status: "certified", owner: "张敏" },
          binding: {
            status: "bound",
            connection: "warehouse",
            source: "public.sales_orders",
            measure_ref: "nonexistent_measure",
            default_segments: ["nonexistent_segment"],
            default_time_dimension: "missing_time_col",
            allowed_dimensions: ["region", "missing_dim"]
          }
        }
      ]
    });

    const report = await checkMetricCatalogHealth(root);
    const missingSrcIssues = report.issues.filter((i) => i.metricId === "ecommerce.missing_src");
    expect(missingSrcIssues).toHaveLength(1);
    expect(missingSrcIssues[0]).toMatchObject({
      metricId: "ecommerce.missing_src",
      code: "METRIC_SOURCE_MISSING",
      severity: "warning",
      target: "warehouse/public.deleted_table"
    });

    const brokenRefCodes = report.issues
      .filter((i) => i.metricId === "ecommerce.broken_refs")
      .map((i) => ({ code: i.code, target: i.target }));
    expect(brokenRefCodes).toEqual(
      expect.arrayContaining([
        { code: "METRIC_MEASURE_REF_BROKEN", target: "nonexistent_measure" },
        { code: "METRIC_SEGMENT_BROKEN", target: "nonexistent_segment" },
        { code: "METRIC_DIMENSION_BROKEN", target: "missing_time_col" },
        { code: "METRIC_DIMENSION_BROKEN", target: "missing_dim" }
      ])
    );
    expect(brokenRefCodes).toHaveLength(4);
    expect(report.summary.brokenLink).toBe(2);
    expect(report.summary.healthy).toBe(0);
  });

  it("SC-03: detects synonym/display_name conflicts only across certified metrics (case/trim normalized)", async () => {
    await writeYaml(path.join(metricsDir, "sales.yaml"), {
      schema_version: 1,
      domain: "sales",
      display_name: "销售",
      metrics: [
        {
          id: "sales.gmv",
          name: "gmv",
          display_name: "成交总额",
          schema_version: 1,
      domain: "sales",
          synonyms: [" GMV ", "成交总额"], // self-repeat must NOT self-conflict
          description: "销售域成交总额",
          governance: { status: "certified", owner: "张三" },
          binding: { status: "unbound" }
        },
        {
          id: "sales.draft_gmv",
          name: "draft_gmv",
          display_name: "成交总额",
          schema_version: 1,
      domain: "sales",
          synonyms: ["gmv"],
          description: "草稿态不参与冲突检查",
          governance: { status: "draft", owner: "张三" },
          binding: { status: "unbound" }
        },
        {
          id: "sales.old_gmv",
          name: "old_gmv",
          display_name: "GMV",
          schema_version: 1,
      domain: "sales",
          synonyms: ["成交总额"],
          description: "弃用态不参与冲突检查",
          governance: { status: "deprecated", owner: "张三" },
          binding: { status: "unbound" }
        }
      ]
    });
    await writeYaml(path.join(metricsDir, "finance.yaml"), {
      schema_version: 1,
      domain: "finance",
      display_name: "财务",
      metrics: [
        {
          id: "finance.gross_sales",
          name: "gross_sales",
          display_name: "总交易额",
          schema_version: 1,
      domain: "finance",
          synonyms: ["gmv"],
          description: "财务域总交易额",
          governance: { status: "certified", owner: "李四" },
          binding: { status: "unbound" }
        }
      ]
    });

    const report = await checkMetricCatalogHealth(root);
    const conflictIssues = report.issues.filter((i) => i.code === "METRIC_SYNONYM_CONFLICT");
    expect(conflictIssues.map((i) => i.metricId).sort()).toEqual([
      "finance.gross_sales",
      "sales.gmv"
    ]);
    expect(report.summary.synonymConflict).toBe(2);
    // draft & deprecated metrics are healthy (excluded from conflict)
    expect(report.summary.healthy).toBe(2);
  });

  it("SC-04: exposes GET /api/metrics/health before /api/metrics/:id", async () => {
    await writeYaml(path.join(metricsDir, "ops.yaml"), {
      schema_version: 1,
      domain: "ops",
      display_name: "运营",
      metrics: [
        {
          id: "ops.dau",
          name: "dau",
          display_name: "日活",
          schema_version: 1,
      domain: "ops",
          synonyms: ["DAU"],
          description: "日活跃用户数",
          governance: { status: "certified", owner: "王五" },
          binding: { status: "unbound" }
        }
      ]
    });

    const app = Fastify();
    registerMetricRoutes(app);

    const res = await app.inject({ method: "GET", url: "/api/metrics/health" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.ok).toBe(true);
    expect(body.data.summary).toEqual({
      total: 1,
      certified: 1,
      bound: 0,
      healthy: 1,
      brokenLink: 0,
      synonymConflict: 0
    });
    expect(typeof body.data.checkedAt).toBe("string");
    await app.close();
  });

  it("Performance budget: 500 metrics + 2000 sources checks within p95 <= 150ms", async () => {
    // Generate 20 schema files x 100 tables = 2000 sources
    const schemaPromises: Promise<void>[] = [];
    for (let s = 0; s < 20; s += 1) {
      const tables: Record<string, unknown> = {};
      for (let t = 0; t < 100; t += 1) {
        tables[`tbl_${s}_${t}`] = {
          columns: [
            { name: "dt", type: "time" },
            { name: "region", type: "string" }
          ],
          measures: [{ name: "m_val", expr: "SUM(v)" }],
          segments: [{ name: "valid_only" }]
        };
      }
      schemaPromises.push(
        writeYaml(path.join(semanticDir, `dw/_schema/schema_${s}.yaml`), { tables })
      );
    }

    // Generate 5 domains x 100 metrics = 500 metrics
    const metricPromises: Promise<void>[] = [];
    for (let d = 0; d < 5; d += 1) {
      const metrics = [];
      for (let i = 0; i < 100; i += 1) {
        const sIdx = i % 20;
        const tIdx = (d * 10 + i) % 100;
        metrics.push({
          id: `dom_${d}.metric_${i}`,
          name: `metric_${i}`,
          display_name: `指标_${d}_${i}`,
          schema_version: 1,
          domain: `dom_${d}`,
          synonyms: [`别名_${d}_${i}`],
          description: `指标说明 ${d}-${i}`,
          governance: { status: "certified", owner: "owner" },
          binding: {
            status: "bound",
            connection: "dw",
            source: `schema_${sIdx}.tbl_${sIdx}_${tIdx}`,
            measure_ref: "m_val",
            default_segments: ["valid_only"],
            default_time_dimension: "dt",
            allowed_dimensions: ["region"]
          }
        });
      }
      metricPromises.push(
        writeYaml(path.join(metricsDir, `dom_${d}.yaml`), {
          schema_version: 1,
          domain: `dom_${d}`,
          display_name: `业务域 ${d}`,
          metrics
        })
      );
    }
    await Promise.all([...schemaPromises, ...metricPromises]);

    // Warm cache + measure 20 runs
    const first = await checkMetricCatalogHealth(root);
    expect(first.summary.total).toBe(500);
    expect(first.summary.healthy).toBe(500);
    expect(first.issues).toHaveLength(0);

    const durations: number[] = [];
    for (let run = 0; run < 20; run += 1) {
      const t0 = performance.now();
      await checkMetricCatalogHealth(root);
      durations.push(performance.now() - t0);
    }
    durations.sort((a, b) => a - b);
    const p95 = durations[Math.floor(durations.length * 0.95)]!;
    expect(p95).toBeLessThanOrEqual(150);
  });

  it("REQ-0253: excludes telemetry connections from the semantic index while keeping business sources healthy", async () => {
    await writeYaml(path.join(semanticDir, "warehouse/_schema/public.yaml"), {
      tables: { orders: { columns: [{ name: "order_date", type: "time" }, { name: "amount", type: "number" }] } }
    });
    await writeYaml(path.join(semanticDir, "warehouse/orders.yaml"), {
      measures: [{ name: "total_gmv", expr: "SUM(amount)" }]
    });
    // Internal telemetry connection on disk: must never become a business binding candidate.
    await writeYaml(path.join(semanticDir, "lucy-ops/_schema/public.yaml"), {
      tables: { ops_calls: { columns: [{ name: "ts", type: "time" }] } }
    });
    await writeYaml(path.join(semanticDir, "lucy-ops/ops_calls.yaml"), {
      measures: [{ name: "call_count", expr: "COUNT(*)" }]
    });

    await writeYaml(path.join(metricsDir, "ecommerce.yaml"), {
      schema_version: 1,
      domain: "ecommerce",
      display_name: "电商",
      metrics: [
        {
          id: "ecommerce.gmv",
          name: "gmv",
          display_name: "成交总额",
          schema_version: 1,
          domain: "ecommerce",
          synonyms: [],
          description: "业务连接合法绑定",
          governance: { status: "certified", owner: "张敏" },
          binding: {
            status: "bound",
            connection: "warehouse",
            source: "public.orders",
            measure_ref: "total_gmv",
            default_time_dimension: "order_date"
          }
        },
        {
          id: "ecommerce.ops_calls",
          name: "ops_calls",
          display_name: "遥测调用数",
          schema_version: 1,
          domain: "ecommerce",
          synonyms: [],
          description: "误绑内部遥测连接",
          governance: { status: "draft", owner: "张敏" },
          binding: {
            status: "bound",
            connection: "lucy-ops",
            source: "public.ops_calls",
            measure_ref: "call_count"
          }
        }
      ]
    });

    const report = await checkMetricCatalogHealth(root);
    expect(report.issues).toEqual([
      expect.objectContaining({
        metricId: "ecommerce.ops_calls",
        code: "METRIC_SOURCE_MISSING",
        target: "lucy-ops/public.ops_calls"
      })
    ]);
    expect(report.summary).toMatchObject({ total: 2, healthy: 1, brokenLink: 1 });
  });
});
