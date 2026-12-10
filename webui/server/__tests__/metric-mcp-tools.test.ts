import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stringify as stringifyYaml } from "yaml";
import { clearMetricChecksCache } from "../metric-checks.js";
import { resolveMetricsDir } from "../metric-store.js";
import { resolveContentPaths } from "../paths.js";
import { classifyTool, type EffectivePermissions } from "../proxy/acl.js";
import {
  executeMetricRead,
  executeMetricSearch,
  hasCertifiedMetricsForMcp,
  isMetricsMcpEnabled,
  METRIC_NOT_FOUND_MESSAGE,
  METRIC_READ_TOOL,
  METRIC_SEARCH_TOOL
} from "../proxy/metric-tools.js";
import { classifyBudgetTier } from "../proxy/question-experience.js";
import { accessGrade } from "../proxy/usage-classification.js";

async function writeYaml(filePath: string, data: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, stringifyYaml(data), "utf8");
}

function makePermissions(overrides: Partial<EffectivePermissions> = {}): EffectivePermissions {
  return {
    roleIds: ["analyst"],
    tools: ["lucy_catalog", "lucy_read_source", "lucy_query"],
    tables: [],
    connections: [],
    sources: [],
    capabilities: [],
    metaTools: ["lucy_catalog"],
    opsTools: [],
    opsGrants: [],
    capabilityDigest: "digest",
    sourceMapVersion: "v1",
    snapshotHash: "snap",
    rolesJson: [],
    resolvedJson: {},
    legacyAllow: false,
    ...overrides
  };
}

describe("metric-mcp-tools (Wave 2b: MCP proxy sidecar discovery)", () => {
  let root = "";
  let metricsDir = "";
  let semanticDir = "";
  let prevProjectRoot: string | undefined;
  let prevFlag: string | undefined;

  beforeEach(async () => {
    clearMetricChecksCache();
    prevProjectRoot = process.env.LUCY_PROJECT_ROOT;
    prevFlag = process.env.LUCY_METRICS_MCP_ENABLED;
    delete process.env.LUCY_METRICS_MCP_ENABLED;

    root = await mkdtemp(path.join(os.tmpdir(), "lucy-metric-mcp-"));
    process.env.LUCY_PROJECT_ROOT = root;
    await mkdir(path.join(root, "config"), { recursive: true });
    await mkdir(path.join(root, "semantic-layer"), { recursive: true });
    metricsDir = await resolveMetricsDir(root);
    semanticDir = (await resolveContentPaths(root)).semanticLayer;
  });

  afterEach(async () => {
    if (prevProjectRoot === undefined) delete process.env.LUCY_PROJECT_ROOT;
    else process.env.LUCY_PROJECT_ROOT = prevProjectRoot;

    if (prevFlag === undefined) delete process.env.LUCY_METRICS_MCP_ENABLED;
    else process.env.LUCY_METRICS_MCP_ENABLED = prevFlag;

    clearMetricChecksCache();
    if (root) await rm(root, { recursive: true, force: true });
  });

  it("SC-05 & SC-06: Feature Flag defaults to disabled and hides tools when off or 0 certified metrics exist", async () => {
    expect(isMetricsMcpEnabled()).toBe(false);
    expect(isMetricsMcpEnabled({ LUCY_METRICS_MCP_ENABLED: "0" })).toBe(false);
    expect(isMetricsMcpEnabled({ LUCY_METRICS_MCP_ENABLED: "false" })).toBe(false);
    expect(isMetricsMcpEnabled({ LUCY_METRICS_MCP_ENABLED: "1" })).toBe(true);
    expect(isMetricsMcpEnabled({ LUCY_METRICS_MCP_ENABLED: "true" })).toBe(true);

    // Even if enabled, missing metrics/ directory -> false
    process.env.LUCY_METRICS_MCP_ENABLED = "1";
    expect(await hasCertifiedMetricsForMcp(root)).toBe(false);

    // Draft-only metrics -> still false
    await writeYaml(path.join(metricsDir, "ecommerce.yaml"), {
      schema_version: 1,
      domain: "ecommerce",
      display_name: "电商",
      metrics: [
        {
          id: "ecommerce.draft_only",
          name: "draft_only",
          display_name: "草稿指标",
          schema_version: 1,
      domain: "ecommerce",
          synonyms: [],
          description: "草稿说明",
          governance: { status: "draft", owner: "张敏" },
          binding: { status: "unbound" }
        }
      ]
    });
    expect(await hasCertifiedMetricsForMcp(root)).toBe(false);

    // Add a certified metric -> true when flag=1, false when flag=0
    await writeYaml(path.join(metricsDir, "finance.yaml"), {
      schema_version: 1,
      domain: "finance",
      display_name: "财务",
      metrics: [
        {
          id: "finance.net_revenue",
          name: "net_revenue",
          display_name: "净收入",
          schema_version: 1,
      domain: "finance",
          synonyms: ["净营收"],
          description: "扣除退款后的净收入",
          governance: { status: "certified", owner: "李四" },
          binding: { status: "unbound" }
        }
      ]
    });
    expect(await hasCertifiedMetricsForMcp(root)).toBe(true);

    process.env.LUCY_METRICS_MCP_ENABLED = "0";
    expect(await hasCertifiedMetricsForMcp(root)).toBe(false);
  });

  it("SC-07 & SC-08: certified-only search with deterministic scoring, bound-first tie-break, domain filter & limit clamp", async () => {
    await writeYaml(path.join(semanticDir, "dw/_schema/public.yaml"), {
      tables: {
        orders: {
          columns: [{ name: "dt", type: "time" }],
          measures: [{ name: "total_gmv", expr: "SUM(amount)" }]
        }
      }
    });
    await writeYaml(path.join(metricsDir, "ecommerce.yaml"), {
      schema_version: 1,
      domain: "ecommerce",
      display_name: "电商",
      metrics: [
        {
          id: "ecommerce.gmv_unbound",
          name: "gmv_unbound",
          display_name: "GMV",
          schema_version: 1,
      domain: "ecommerce",
          synonyms: ["成交额"],
          description: "未绑定口径",
          governance: { status: "certified", owner: "张敏" },
          binding: { status: "unbound" }
        },
        {
          id: "ecommerce.gmv_bound",
          name: "gmv_bound",
          display_name: "成交总额",
          schema_version: 1,
      domain: "ecommerce",
          synonyms: ["GMV"],
          description: "已绑定口径",
          governance: { status: "certified", owner: "张敏" },
          binding: {
            status: "bound",
            connection: "dw",
            source: "public.orders",
            measure_ref: "total_gmv"
          }
        },
        {
          id: "ecommerce.gmv",
          name: "gmv",
          display_name: "核心成交额",
          schema_version: 1,
      domain: "ecommerce",
          synonyms: ["交易额"],
          description: "精确 name 命中应得 100 分",
          governance: { status: "certified", owner: "张敏" },
          binding: { status: "unbound" }
        },
        {
          id: "ecommerce.order_value",
          name: "order_value",
          display_name: "订单价值",
          schema_version: 1,
      domain: "ecommerce",
          synonyms: [],
          description: "按 GMV 统计订单价值",
          governance: { status: "certified", owner: "张敏" },
          binding: { status: "unbound" }
        },
        {
          id: "ecommerce.gmv_draft",
          name: "gmv_draft",
          display_name: "GMV",
          schema_version: 1,
      domain: "ecommerce",
          synonyms: ["GMV"],
          description: "草稿永不暴露",
          governance: { status: "draft", owner: "张敏" },
          binding: { status: "unbound" }
        }
      ]
    });

    const perms = makePermissions({
      sources: [{ connectionId: "dw", schema: "public", sourceName: "public.orders", table: "orders" }]
    });

    const res = await executeMetricSearch({ query: "gmv" }, perms, { projectRoot: root });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    // 1. ecommerce.gmv (exact name = 100)
    // 2. ecommerce.gmv_bound (exact synonym = 80, bound tie-break wins over unbound)
    // 3. ecommerce.gmv_unbound (exact display_name = 80, unbound)
    // 4. ecommerce.gmv_desc (description substring = 30)
    // draft metric excluded!
    expect(res.data.items.map((i) => i.id)).toEqual([
      "ecommerce.gmv",
      "ecommerce.gmv_bound",
      "ecommerce.gmv_unbound",
      "ecommerce.order_value"
    ]);
    expect(res.data.totalMatched).toBe(4);

    // Limit clamping & invalid query
    const limited = await executeMetricSearch({ query: "gmv", limit: 2 }, perms, { projectRoot: root });
    expect(limited.ok && limited.data.items).toHaveLength(2);
    expect(limited.ok && limited.data.totalMatched).toBe(4);

    const emptyQuery = await executeMetricSearch({ query: "   " }, perms, { projectRoot: root });
    expect(emptyQuery.ok).toBe(false);
  });

  it("SC-09: enforces per-metric table ACL with zero side-channel, unbound text-only, and broken_link flag", async () => {
    await writeYaml(path.join(semanticDir, "dw/_schema/public.yaml"), {
      tables: {
        sales_orders: {
          columns: [{ name: "dt", type: "time" }],
          measures: [{ name: "total_gmv", expr: "SUM(amount)" }]
        },
        payroll: {
          columns: [{ name: "dt", type: "time" }],
          measures: [{ name: "total_salary", expr: "SUM(salary)" }]
        }
      }
    });

    await writeYaml(path.join(metricsDir, "company.yaml"), {
      schema_version: 1,
      domain: "company",
      display_name: "公司经营",
      metrics: [
        {
          id: "company.gmv",
          name: "gmv",
          display_name: "成交总额",
          schema_version: 1,
      domain: "company",
          synonyms: ["经营指标"],
          description: "公开销售成交额",
          governance: { status: "certified", owner: "张敏" },
          binding: {
            status: "bound",
            connection: "dw",
            source: "public.sales_orders",
            measure_ref: "total_gmv"
          }
        },
        {
          id: "company.payroll_cost",
          name: "payroll_cost",
          display_name: "人力薪酬成本",
          schema_version: 1,
      domain: "company",
          synonyms: ["经营指标"],
          description: "高敏薪酬表指标",
          governance: { status: "certified", owner: "HR" },
          binding: {
            status: "bound",
            connection: "dw",
            source: "public.payroll",
            measure_ref: "total_salary"
          }
        },
        {
          id: "company.nps",
          name: "nps",
          display_name: "净推荐值",
          schema_version: 1,
      domain: "company",
          synonyms: ["经营指标"],
          description: "纯口径说明，未绑定物理表",
          business_formula: "推荐者占比 - 贬损者占比",
          governance: { status: "certified", owner: "运营" },
          binding: { status: "unbound" }
        },
        {
          id: "company.broken_sales",
          name: "broken_sales",
          display_name: "断链销售指标",
          schema_version: 1,
      domain: "company",
          synonyms: ["经营指标"],
          description: "度量名已失效",
          governance: { status: "certified", owner: "张敏" },
          binding: {
            status: "bound",
            connection: "dw",
            source: "public.sales_orders",
            measure_ref: "removed_measure"
          }
        },
        {
          id: "company.draft_secret",
          name: "draft_secret",
          display_name: "草稿保密指标",
          schema_version: 1,
      domain: "company",
          synonyms: [],
          description: "未认证",
          governance: { status: "draft", owner: "HR" },
          binding: { status: "unbound" }
        }
      ]
    });

    // Sales analyst can only access dw / public.sales_orders (NOT public.payroll)
    const salesPerms = makePermissions({
      sources: [
        { connectionId: "dw", schema: "public", sourceName: "public.sales_orders", table: "sales_orders" }
      ]
    });

    // Search must exclude payroll_cost (unauthorized) and draft_secret (draft),
    // include gmv (authorized bound), broken_sales (authorized bound + broken_link), and nps (unbound text-only).
    const searchRes = await executeMetricSearch({ query: "经营指标" }, salesPerms, { projectRoot: root });
    expect(searchRes.ok).toBe(true);
    if (!searchRes.ok) return;
    expect(searchRes.data.items.map((i) => i.id)).toEqual([
      "company.broken_sales",
      "company.gmv",
      "company.nps"
    ]);
    const brokenItem = searchRes.data.items.find((i) => i.id === "company.broken_sales");
    expect(brokenItem?.bindingHealth).toBe("broken_link");
    const npsItem = searchRes.data.items.find((i) => i.id === "company.nps");
    expect(npsItem?.connection).toBeUndefined();
    expect(npsItem?.source).toBeUndefined();

    // Zero side-channel on lucy_metric_read: unauthorized, draft, and non-existent return identical error
    const readUnauthorized = await executeMetricRead({ id: "company.payroll_cost" }, salesPerms, {
      projectRoot: root
    });
    const readDraft = await executeMetricRead({ id: "company.draft_secret" }, salesPerms, {
      projectRoot: root
    });
    const readMissing = await executeMetricRead({ id: "company.does_not_exist" }, salesPerms, {
      projectRoot: root
    });

    const expectedUniformError = {
      ok: false,
      error: "metric_not_found",
      message: METRIC_NOT_FOUND_MESSAGE
    };
    expect(readUnauthorized).toEqual(expectedUniformError);
    expect(readDraft).toEqual(expectedUniformError);
    expect(readMissing).toEqual(expectedUniformError);

    // Authorized read succeeds and unbound returns zero physical table info
    const readNps = await executeMetricRead({ id: "company.nps" }, salesPerms, { projectRoot: root });
    expect(readNps.ok).toBe(true);
    if (readNps.ok) {
      expect(readNps.data.binding).toEqual({ status: "unbound" });
      expect(readNps.data.business_formula).toBe("推荐者占比 - 贬损者占比");
    }

    const readBroken = await executeMetricRead({ id: "company.broken_sales" }, salesPerms, {
      projectRoot: root
    });
    expect(readBroken.ok).toBe(true);
    if (readBroken.ok) {
      expect(readBroken.data.bindingHealth).toBe("broken_link");
    }
  });

  it("SC-10 & SC-11: classifies metric tools as Meta / metadata-tier / browse+prepare and preserves [C4] non-mandatory instructions", async () => {
    expect(classifyTool(METRIC_SEARCH_TOOL)).toBe("Meta");
    expect(classifyTool(METRIC_READ_TOOL)).toBe("Meta");

    // Light metadata tier (NOT query tier)
    expect(classifyBudgetTier(METRIC_SEARCH_TOOL)).toBe("metadata");
    expect(classifyBudgetTier(METRIC_READ_TOOL)).toBe("metadata");

    // Usage classification
    expect(accessGrade(METRIC_SEARCH_TOOL)).toBe("browse");
    expect(accessGrade(METRIC_READ_TOOL)).toBe("prepare");

    // [C4] main path protection in data-qa-instructions.md
    const instructionsPath = path.resolve(import.meta.dirname, "../../config/data-qa-instructions.md");
    const instructions = await readFile(instructionsPath, "utf8");
    expect(instructions).toContain("lucy_metric_search");
    expect(instructions).toContain("不强制前置调用");
  });
});
