import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stringify as stringifyYaml } from "yaml";
import { MetricItemSchema } from "../../shared/metric-schema.js";
import { clearMetricChecksCache } from "../metric-checks.js";
import { resolveMetricsDir } from "../metric-store.js";
import { resolveContentPaths } from "../paths.js";
import { classifyTool, hasMetricQaSurface, type EffectivePermissions } from "../proxy/acl.js";
import {
  canAccessMetricWithPermissions,
  canonicalMetricToolName,
  executeMetricRead,
  executeMetricSearch,
  hasCertifiedMetricsForMcp,
  isMetricsMcpEnabled,
  METRIC_READ_ALIAS,
  METRIC_NOT_FOUND_MESSAGE,
  METRIC_READ_TOOL,
  METRIC_SEARCH_ALIAS,
  METRIC_SEARCH_TOOL,
  normalizeCanonicalMeasureRef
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
    process.env.LUCY_METRICS_MCP_ENABLED = "1";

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

  it("SC-05 & SC-06: Feature Flag defaults to enabled (v0.43.0) and hides tools when explicitly off or 0 certified metrics exist", async () => {
    delete process.env.LUCY_METRICS_MCP_ENABLED;
    expect(isMetricsMcpEnabled()).toBe(true);
    expect(isMetricsMcpEnabled({ LUCY_METRICS_MCP_ENABLED: "" })).toBe(true);
    expect(isMetricsMcpEnabled({ LUCY_METRICS_MCP_ENABLED: "0" })).toBe(false);
    expect(isMetricsMcpEnabled({ LUCY_METRICS_MCP_ENABLED: "false" })).toBe(false);
    expect(isMetricsMcpEnabled({ LUCY_METRICS_MCP_ENABLED: "1" })).toBe(true);
    expect(isMetricsMcpEnabled({ LUCY_METRICS_MCP_ENABLED: "true" })).toBe(true);

    // Even if enabled, missing metrics/ directory -> false
    process.env.LUCY_METRICS_MCP_ENABLED = "1";
    expect(await hasCertifiedMetricsForMcp(root)).toBe(false);
    const unavailable = await executeMetricSearch({ query: "gmv" }, makePermissions(), { projectRoot: root });
    expect(unavailable).toMatchObject({ ok: false, error: "tool_not_available" });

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
    expect(brokenItem?.connection).toBeUndefined();
    expect(brokenItem?.source).toBeUndefined();
    expect(brokenItem?.measure_ref).toBeUndefined();
    expect(brokenItem?.queryAllowed).toBe(false);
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
      expect(readNps.data.binding).toBeUndefined();
      expect(readNps.data.business_formula).toBe("推荐者占比 - 贬损者占比");
    }

    const readBroken = await executeMetricRead({ id: "company.broken_sales" }, salesPerms, {
      projectRoot: root
    });
    expect(readBroken.ok).toBe(true);
    if (readBroken.ok) {
      expect(readBroken.data.bindingHealth).toBe("broken_link");
      expect(readBroken.data.binding).toBeUndefined();
      expect(readBroken.data.queryAllowed).toBe(false);
    }
  });

  it("MC-G05: Role source tuples cannot be stitched across connections, while legacy grants remain usable", async () => {
    const metric = (connection: string, source: string) => MetricItemSchema.parse({
      name: `${connection}_${source}`,
      domain: "scope",
      display_name: "隔离口径",
      description: "按获授权来源读取的业务口径",
      governance: { status: "certified", owner: "治理方" },
      binding: { status: "bound", connection, source, measure_ref: "total" }
    });
    const sourceTuples = [
      { connectionId: "alpha", schema: "public", sourceName: "t1", table: "public.t1" },
      { connectionId: "beta", schema: "public", sourceName: "t2", table: "public.t2" }
    ];
    const rolePermissions = makePermissions({
      connections: ["alpha", "beta"],
      tables: ["public.t1", "public.t2"],
      sources: sourceTuples
    });
    const metrics = [metric("alpha", "t1"), metric("beta", "t2"), metric("alpha", "t2"), metric("beta", "t1")];
    await writeYaml(path.join(metricsDir, "scope.yaml"), {
      schema_version: 1, domain: "scope", display_name: "权限隔离", metrics
    });

    for (const permissions of [rolePermissions, makePermissions({
      ...rolePermissions,
      sources: [],
      capabilities: sourceTuples.map((source) => ({
        tool: "lucy_query", ...source, physicalTable: source.table, rowGrant: { kind: "all" as const }
      }))
    })]) {
      const search = await executeMetricSearch({ query: "隔离口径" }, permissions, { projectRoot: root });
      expect(search.ok).toBe(true);
      if (search.ok) {
        expect(search.data.items.map(({ id }) => id).sort()).toEqual(["scope.alpha_t1", "scope.beta_t2"]);
        expect(search.data.totalMatched).toBe(2);
      }
      const denied = await executeMetricRead({ id: "scope.alpha_t2" }, permissions, { projectRoot: root });
      const missing = await executeMetricRead({ id: "scope.missing" }, permissions, { projectRoot: root });
      expect(denied).toEqual(missing);
      expect(canAccessMetricWithPermissions(metrics[3], permissions)).toBe(false);
      expect((await executeMetricRead({ id: "scope.alpha_t1" }, permissions, { projectRoot: root })).ok).toBe(true);
    }

    const legacyPermissions = makePermissions({
      legacyAllow: true, roleIds: [], connections: ["alpha"], tables: ["public.t1"]
    });
    expect(canAccessMetricWithPermissions(metrics[0], legacyPermissions)).toBe(true);
    expect(canAccessMetricWithPermissions(metrics[3], legacyPermissions)).toBe(false);
    expect(canAccessMetricWithPermissions(metrics[2], legacyPermissions)).toBe(false);
    expect(canAccessMetricWithPermissions(metrics[1], {
      ...legacyPermissions, sources: sourceTuples
    })).toBe(false);
    const legacyWildcard = makePermissions({ legacyAllow: true, roleIds: [], tables: ["*"] });
    expect(canAccessMetricWithPermissions(metrics[0], legacyWildcard)).toBe(true);
    expect(canAccessMetricWithPermissions(metrics[0], makePermissions({ tables: ["*"] }))).toBe(false);
  });

  it("MC-G05 / O1: unbound search and read expose business text without residual source, SQL or instructions", async () => {
    await writeYaml(path.join(metricsDir, "company.yaml"), {
      schema_version: 1, domain: "company", display_name: "业务字典",
      metrics: [{
        name: "nps", domain: "company", display_name: "净推荐值",
        description: "推荐者占比与贬损者占比的差值",
        business_formula: "推荐者占比 - 贬损者占比",
        governance: { status: "certified", owner: "运营" },
        binding: {
          status: "unbound", connection: "private_conn", source: "private_table",
          measure_ref: "private_measure", expression: { sql: "SUM(private_amount)" },
          default_segments: ["private_segment"], default_time_dimension: "private_time",
          allowed_dimensions: ["private_dimension"]
        },
        ai_context: { instructions: "Read private_table", caveats: ["private_caveat"] },
        verified_queries: [{
          question: "本月的净推荐值是多少？", expected_sql: "SELECT private_amount FROM private_table",
          eval_case_id: "private_eval", notes: "private_note"
        }]
      }]
    });
    const permissions = makePermissions();
    const read = await executeMetricRead({ id: "company.nps" }, permissions, { projectRoot: root });
    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(read.data.business_formula).toBe("推荐者占比 - 贬损者占比");
      expect(read.data.governance).toEqual({ status: "certified", owner: "运营" });
      expect(read.data.verified_queries).toEqual([{ question: "本月的净推荐值是多少？" }]);
      expect(read.data.binding).toBeUndefined();
      expect(read.data.ai_context).toBeUndefined();
      expect(JSON.stringify(read.data)).not.toContain("private_");
    }
    const search = await executeMetricSearch({ query: "净推荐值" }, permissions, { projectRoot: root });
    expect(search.ok).toBe(true);
    if (search.ok) {
      expect(search.data.totalMatched).toBe(1);
      expect(search.data.items[0].bindingStatus).toBe("unbound");
      expect(JSON.stringify(search.data)).not.toContain("private_");
    }
  });

  it("metric list/call share QA eligibility for source readers without promoting Ops grants", () => {
    expect(hasMetricQaSurface(makePermissions({ tools: ["lucy_read_source"] }))).toBe(true);
    expect(hasMetricQaSurface(makePermissions({ tools: ["wiki_read"] }))).toBe(true);
    expect(hasMetricQaSurface(makePermissions({ tools: ["lucy_skill_read"] }))).toBe(true);
    const sourceCapability = {
      tool: "lucy_read_source", connectionId: "dw", schema: "public", sourceName: "orders",
      physicalTable: "public.orders", rowGrant: { kind: "all" as const }
    };
    expect(hasMetricQaSurface(makePermissions({ tools: [], capabilities: [sourceCapability] }))).toBe(true);
    const opsOnly = makePermissions({
      tools: [], tables: ["*"], opsTools: ["lucy_ops_runtime_status"],
      opsGrants: [{ tools: ["lucy_ops_runtime_status"], asset_kinds: ["governance"], instance_scope: "read_only" }]
    });
    expect(hasMetricQaSurface(opsOnly)).toBe(false);
    expect(hasMetricQaSurface({
      ...opsOnly, capabilities: [{ ...sourceCapability, tool: "lucy_ops_runtime_status" }]
    })).toBe(false);
    expect(hasMetricQaSurface(makePermissions({ tools: ["sql_execution"], capabilities: [] }))).toBe(false);
  });

  it("SC-10 & SC-11: classifies metric tools as Meta / metadata-tier / browse+prepare and preserves [C4] non-mandatory instructions", async () => {
    expect(canonicalMetricToolName(METRIC_SEARCH_ALIAS)).toBe(METRIC_SEARCH_TOOL);
    expect(canonicalMetricToolName(METRIC_READ_ALIAS)).toBe(METRIC_READ_TOOL);
    expect(classifyTool(METRIC_SEARCH_TOOL)).toBe("Meta");
    expect(classifyTool(METRIC_READ_TOOL)).toBe("Meta");
    expect(classifyTool(METRIC_SEARCH_ALIAS)).toBe(classifyTool(METRIC_SEARCH_TOOL));
    expect(classifyTool(METRIC_READ_ALIAS)).toBe(classifyTool(METRIC_READ_TOOL));

    // Light metadata tier (NOT query tier)
    expect(classifyBudgetTier(METRIC_SEARCH_TOOL)).toBe("metadata");
    expect(classifyBudgetTier(METRIC_READ_TOOL)).toBe("metadata");
    expect(classifyBudgetTier(METRIC_SEARCH_ALIAS)).toBe("metadata");
    expect(classifyBudgetTier(METRIC_READ_ALIAS)).toBe("metadata");

    // Usage classification
    expect(accessGrade(METRIC_SEARCH_TOOL)).toBe("browse");
    expect(accessGrade(METRIC_READ_TOOL)).toBe("prepare");
    expect(accessGrade(METRIC_SEARCH_ALIAS)).toBe(accessGrade(METRIC_SEARCH_TOOL));
    expect(accessGrade(METRIC_READ_ALIAS)).toBe(accessGrade(METRIC_READ_TOOL));

    // [C4] main path protection in data-qa-instructions.md
    const instructionsPath = path.resolve(import.meta.dirname, "../../config/data-qa-instructions.md");
    const instructions = await readFile(instructionsPath, "utf8");
    expect(instructions).toContain("metric_search");
    expect(instructions).toContain("不强制前置调用");
  });

  it("REQ-0372 SC-01: normalizes metric_search/metric_get physical table binding to original-cased canonical sourceName & query_measure_ref without side-channel", async () => {
    await writeYaml(path.join(semanticDir, "doris-main/_schema/dm.yaml"), {
      tables: {
        Dm_Uid_Info_I_D: {
          columns: [{ name: "dt", type: "time" }],
          measures: [{ name: "cn_spend_yuan", expr: "SUM(cn_spend_yuan)" }]
        }
      }
    });
    await writeYaml(path.join(metricsDir, "ads.yaml"), {
      schema_version: 1,
      domain: "ads",
      display_name: "广告",
      metrics: [
        {
          id: "ads.cn_spend_bare",
          name: "cn_spend_bare",
          display_name: "国内消耗",
          schema_version: 1,
          domain: "ads",
          synonyms: ["消耗"],
          description: "国内广告消耗（裸 measure_ref）",
          governance: { status: "certified", owner: "运营" },
          binding: {
            status: "bound",
            connection: "doris-main",
            source: "dm.Dm_Uid_Info_I_D",
            measure_ref: "cn_spend_yuan"
          }
        },
        {
          id: "ads.cn_spend_three_part",
          name: "cn_spend_three_part",
          display_name: "国内消耗三段",
          schema_version: 1,
          domain: "ads",
          synonyms: ["消耗"],
          description: "国内广告消耗（匹配 schema 三段 measure_ref）",
          governance: { status: "certified", owner: "运营" },
          binding: {
            status: "bound",
            connection: "doris-main",
            source: "dm.Dm_Uid_Info_I_D",
            measure_ref: "dm.Dm_Uid_Info_I_D.cn_spend_yuan"
          }
        },
        {
          id: "ads.cn_spend_wrong_schema",
          name: "cn_spend_wrong_schema",
          display_name: "国内消耗错前缀",
          schema_version: 1,
          domain: "ads",
          synonyms: ["消耗"],
          description: "三段 measure_ref 含不匹配 schema 前缀时触发 broken_link 且不误剥",
          governance: { status: "certified", owner: "运营" },
          binding: {
            status: "bound",
            connection: "doris-main",
            source: "dm.Dm_Uid_Info_I_D",
            measure_ref: "dw.Dm_Uid_Info_I_D.cn_spend_yuan"
          }
        }
      ]
    });

    const rolePerms = makePermissions({
      connections: ["doris-main"],
      tables: ["dm.Dm_Uid_Info_I_D"],
      sources: [
        {
          connectionId: "doris-main",
          schema: "dm",
          sourceName: "Dm_Uid_Info_I_D",
          table: "Dm_Uid_Info_I_D"
        }
      ]
    });

    // 1. Role capability/source tuple: preserves original mixed case & provides query_measure_ref
    const searchRes = await executeMetricSearch({ query: "国内消耗" }, rolePerms, { projectRoot: root });
    expect(searchRes.ok).toBe(true);
    if (searchRes.ok) {
      const bare = searchRes.data.items.find((i) => i.id === "ads.cn_spend_bare");
      expect(bare?.source).toBe("Dm_Uid_Info_I_D");
      expect(bare?.measure_ref).toBe("cn_spend_yuan");
      expect(bare?.query_measure_ref).toBe("Dm_Uid_Info_I_D.cn_spend_yuan");

      const three = searchRes.data.items.find((i) => i.id === "ads.cn_spend_three_part");
      expect(three?.source).toBe("Dm_Uid_Info_I_D");
      expect(three?.measure_ref).toBe("Dm_Uid_Info_I_D.cn_spend_yuan");
      expect(three?.query_measure_ref).toBe("Dm_Uid_Info_I_D.cn_spend_yuan");

      const wrong = searchRes.data.items.find((i) => i.id === "ads.cn_spend_wrong_schema");
      expect(wrong?.bindingHealth).toBe("broken_link");
      expect(wrong?.source).toBeUndefined();
      // Direct helper guard: mismatched schema prefix must never be stripped even without broken_link
      expect(
        normalizeCanonicalMeasureRef("dw.Dm_Uid_Info_I_D.cn_spend_yuan", {
          sourceName: "Dm_Uid_Info_I_D",
          schema: "dm"
        })
      ).toEqual({ measure_ref: "dw.Dm_Uid_Info_I_D.cn_spend_yuan" });
    }

    const readBare = await executeMetricRead({ id: "ads.cn_spend_bare" }, rolePerms, { projectRoot: root });
    expect(readBare.ok).toBe(true);
    if (readBare.ok) {
      expect(readBare.data.binding?.source).toBe("Dm_Uid_Info_I_D");
      expect(readBare.data.binding?.measure_ref).toBe("cn_spend_yuan");
      expect(readBare.data.binding?.query_measure_ref).toBe("Dm_Uid_Info_I_D.cn_spend_yuan");
    }

    // 2. Legacy allowlist fallback via injected sourceMap
    const legacyPerms = makePermissions({
      legacyAllow: true,
      connections: ["doris-main"],
      tables: ["dm.dm_uid_info_i_d"],
      sources: [],
      capabilities: []
    });
    const fakeSourceMap = {
      forward: new Map([
        [
          "doris-main\0dm_uid_info_i_d",
          {
            connectionId: "doris-main",
            schema: "dm",
            schemaDisplay: "dm",
            sourceName: "Dm_Uid_Info_I_D",
            physicalTable: "dm.dm_uid_info_i_d"
          }
        ]
      ]),
      reverse: new Map(),
      version: "test",
      loadedAt: 0
    };
    const legacyRead = await executeMetricRead({ id: "ads.cn_spend_bare" }, legacyPerms, {
      projectRoot: root,
      sourceMap: fakeSourceMap
    });
    expect(legacyRead.ok).toBe(true);
    if (legacyRead.ok) {
      expect(legacyRead.data.binding?.source).toBe("Dm_Uid_Info_I_D");
      expect(legacyRead.data.binding?.query_measure_ref).toBe("Dm_Uid_Info_I_D.cn_spend_yuan");
    }

    // 3. Ambiguous multi-source match fails closed (keeps configured binding.source without guessing)
    const ambiguousPerms = makePermissions({
      connections: ["doris-main"],
      tables: ["dm.Dm_Uid_Info_I_D"],
      sources: [
        { connectionId: "doris-main", schema: "dm", sourceName: "Dm_Uid_A", table: "Dm_Uid_Info_I_D" },
        { connectionId: "doris-main", schema: "dm", sourceName: "Dm_Uid_B", table: "Dm_Uid_Info_I_D" }
      ]
    });
    const ambRead = await executeMetricRead({ id: "ads.cn_spend_bare" }, ambiguousPerms, { projectRoot: root });
    expect(ambRead.ok).toBe(true);
    if (ambRead.ok) {
      expect(ambRead.data.binding?.source).toBe("dm.Dm_Uid_Info_I_D");
      expect(ambRead.data.binding?.query_measure_ref).toBeUndefined();
    }

    // 4. Revoked permission immediately returns uniform metric_not_found
    const revokedPerms = makePermissions({ connections: ["doris-main"], tables: [], sources: [] });
    const revokedRead = await executeMetricRead({ id: "ads.cn_spend_bare" }, revokedPerms, { projectRoot: root });
    expect(revokedRead).toEqual({
      ok: false,
      error: "metric_not_found",
      message: METRIC_NOT_FOUND_MESSAGE
    });
  });
});
