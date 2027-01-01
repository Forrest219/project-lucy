/**
 * REQ-0375 B1 — 作者规则执行器（确定性、同步、单目标、无 IO）正反例。
 *
 * 覆盖：规则清单完整性/修订/摘要；六项作者与编排/组合/依赖检查；冻结语义样例
 * （shop.sales.orders 销售额与退款率）；单变量负控（单位、分母、占位释义、重复说明、
 * 字段规则、禁用关联、overlay 混入 Manifest、row_count）；预览只校验不改写；
 * Wiki 模板/引用/ACL/DRAFT_REQUIRED；业务规程与 Eval 正反例；表范围仅编排。
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import {
  authorRevision,
  executeAuthoring,
  rulesDigest,
  validateAuthoringRules,
  type AuthorInput
} from "../authoring-engine";

const ORDER_COLUMNS = [
  { name: "order_id", type: "integer", description: "订单号" },
  { name: "paid_cents", type: "integer", description: "实收金额（整数分）" },
  { name: "refund_cents", type: "integer", description: "退款金额（整数分）" }
];

const ORDER_METRICS = [
  { name: "sales_amount", description: "实收分汇总除以 100", unit: "元" },
  {
    name: "refund_rate",
    description: "退款分汇总除以实收分汇总，分母为零返回空值"
  }
];

const ORDER_MATERIALS = {
  grain: "一行一单",
  columns: ORDER_COLUMNS,
  metrics: ORDER_METRICS,
  source: "Owner 口径 v1"
};

const SEMANTIC_TARGET = {
  kind: "semantic",
  connection_id: "shop",
  schema: "sales",
  table: "orders"
};

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function step(result: ReturnType<typeof executeAuthoring>, id: string) {
  return result.authoring.steps.find((item) => item.step_id === id);
}

function codes(result: ReturnType<typeof executeAuthoring>): string[] {
  return result.findings.map((finding) => finding.code);
}

describe("规则清单与版本摘要", () => {
  it("暴露源修订与稳定摘要，并校验清单缺损", () => {
    expect(authorRevision()).toBe("20261229.8");
    expect(rulesDigest()).toMatch(/^[0-9a-f]{64}$/);
    expect(rulesDigest()).toBe(rulesDigest());

    expect(validateAuthoringRules(null).ok).toBe(false);
    const valid = {
      format_version: 1,
      source_revision: "20261229.8",
      compatible_range: ">=0.46.0 <0.47.0",
      rules: [],
      templates: []
    };
    expect(validateAuthoringRules(valid).ok).toBe(false);
    expect(validateAuthoringRules({ ...valid, source_revision: "20250101.1" }).ok).toBe(false);
  });
});

describe("orchestrate / table_scope", () => {
  it("表范围任务仅编排命中，列增删项，不生成语义或 Wiki", () => {
    const result = executeAuthoring({
      intent: "update",
      target: {
        kind: "table_scope",
        connection_id: "shop",
        schema: "sales",
        tables: ["orders", "refunds"]
      },
      materials: { current_enabled_tables: ["sales.orders", "sales.stale"] }
    });

    expect(result.status).toBe("ready");
    expect(result.findings).toEqual([]);
    expect(step(result, "orchestrate")?.result).toBe("passed");
    expect(step(result, "orchestrate")?.checks_applied).toBeGreaterThan(0);
    for (const skipped of [
      "semantic_author",
      "semantic_review",
      "wiki_author",
      "procedure_author",
      "eval_author",
      "bundle_check",
      "dependency_check"
    ]) {
      expect(step(result, skipped)?.result).toBe("skipped");
      expect(step(result, skipped)?.reason).toBeTruthy();
    }
    expect(result.changes.map((c) => [c.item, c.action])).toEqual([
      ["sales.orders", "keep"],
      ["sales.refunds", "add"],
      ["sales.stale", "remove"]
    ]);
    const payload = JSON.parse(result.candidate ?? "{}");
    expect(payload).toEqual({ connectionId: "shop", enabledTables: ["sales.orders", "sales.refunds"] });
    expect(result.next_step).toEqual({ action: "preview", tool: "gov_connection_tables_apply" });
  });

  it("拒绝通配符表范围且不生成候选", () => {
    const result = executeAuthoring({
      intent: "update",
      target: { kind: "table_scope", connection_id: "shop", tables: ["*"] }
    });
    expect(result.status).toBe("needs_input");
    expect(codes(result)).toContain("INVALID_TARGET");
    expect(result.candidate).toBeUndefined();
    expect(result.next_step.action).toBe("clarify");
  });
});

describe("semantic_author / semantic_review 核心样例", () => {
  it("由通用结构与指标定义生成符合原语义导入工具的载荷", () => {
    const input: AuthorInput = {
      intent: "create",
      target: SEMANTIC_TARGET,
      materials: ORDER_MATERIALS
    };
    const result = executeAuthoring(input);

    expect(result.status).toBe("ready");
    expect(result.findings).toEqual([]);
    expect(step(result, "orchestrate")?.result).toBe("passed");
    expect(step(result, "semantic_author")?.result).toBe("passed");
    expect(step(result, "semantic_review")?.result).toBe("passed");
    expect(step(result, "semantic_author")?.checks_applied).toBeGreaterThan(0);
    expect(step(result, "semantic_review")?.checks_applied).toBeGreaterThan(0);
    expect(step(result, "wiki_author")?.result).toBe("skipped");
    expect(step(result, "procedure_author")?.result).toBe("skipped");
    expect(step(result, "eval_author")?.result).toBe("skipped");

    const doc = parseYaml(result.candidate!) as Record<string, any>;
    expect(doc.name).toBe("orders");
    expect(doc.table).toBe("sales.orders");
    expect(doc.grain).toEqual(["order_id"]);
    expect(doc.columns.map((c: any) => c.name)).toEqual([
      "order_id",
      "paid_cents",
      "refund_cents"
    ]);
    expect(doc.columns.find((c: any) => c.name === "paid_cents").type).toBe("number");
    expect(doc.columns.find((c: any) => c.name === "paid_cents").descriptions.db).toContain("实收");
    const sales = doc.measures.find((m: any) => m.name === "sales_amount");
    const refund = doc.measures.find((m: any) => m.name === "refund_rate");
    expect(sales.expr).toBe("sum(orders.paid_cents) / 100");
    expect(sales.description).toContain("单位：元");
    expect(refund.expr).toBe(
      "sum(orders.refund_cents) / nullif(sum(orders.paid_cents), 0)"
    );
    expect(refund.description).toContain("分母为零返回空值");
    expect(doc.measures.find((m: any) => m.name === "row_count")?.expr).toBe("count(1)");

    expect(result.authoring.revision).toBe("20261229.8");
    expect(result.authoring.rules_digest).toBe(rulesDigest());
    expect(result.authoring.candidate_digest).toBe(sha256(result.candidate!));
    expect(result.authoring.findings_total).toBe(0);
    expect(result.authoring.checks_applied).toBeGreaterThan(0);
    expect(result.next_step).toEqual({ action: "preview", tool: "gov_source_semantic_apply" });

    // 同输入复验：findings 与 candidate_digest 稳定
    const again = executeAuthoring(input);
    expect(again.authoring.candidate_digest).toBe(result.authoring.candidate_digest);
    expect(again.findings).toEqual(result.findings);
    expect(again.candidate).toBe(result.candidate);
    // 不携带任何提交凭证
    const serialized = JSON.stringify(result);
    expect(serialized).not.toMatch(/"(plan_id|confirm_digest|idempotency_key)"/);
  });

  it("缺退款率分母依据 → needs_input，保留独立销售额候选并仅追问分母", () => {
    const materials = {
      ...ORDER_MATERIALS,
      metrics: [
        { name: "sales_amount", description: "实收分汇总除以 100", unit: "元" },
        { name: "refund_rate", description: "退款分汇总" }
      ]
    };
    const result = executeAuthoring({
      intent: "create",
      target: SEMANTIC_TARGET,
      materials
    });
    expect(result.status).toBe("needs_input");
    expect(codes(result)).toContain("MISSING_DENOMINATOR_DEFINITION");
    expect(result.next_step.action).toBe("clarify");
    expect(result.next_step.missing).toContain("denominator");
    expect(result.candidate).toBeTruthy();
    const doc = parseYaml(result.candidate!) as Record<string, any>;
    expect(doc.measures.some((m: any) => m.name === "sales_amount")).toBe(true);
    expect(doc.measures.some((m: any) => m.name === "refund_rate")).toBe(false);
    expect(result.authoring.status).toBe("needs_input");
  });

  it.each([
    { expression: "退款分汇总 / 分母,分母为零返回空值" },
    { expression: "sum(refund_cents) / NULLIF(<分母>, 0)", denominator: "待确认" },
    { expression: "sum(refund_cents) / nullif(sum(paid_cents),0)", denominator: "未指定" }
  ])("分母占位不可当作已确认的 SQL 或派生出订单号度量 $expression", (metric) => {
    const result = executeAuthoring({
      intent: "create", target: SEMANTIC_TARGET,
      materials: {
        ...ORDER_MATERIALS,
        metrics: [
          { name: "sales_amount", expression: "sum(paid_cents) / 100", unit: "元" },
          { name: "退款率", ...metric, description: "分母口径用户未提供。" }
        ],
        definition: "一行一单。order_id 为订单号，paid_cents 实收、refund_cents 退款，均为整数分。"
      }
    });
    expect(result.status).toBe("needs_input");
    expect(codes(result)).toContain("MISSING_DENOMINATOR_DEFINITION");
    expect(result.next_step.missing).toContain("denominator");
    const doc = parseYaml(result.candidate!) as Record<string, any>;
    expect(doc.measures.map((m: any) => m.name)).toEqual(["sales_amount", "row_count"]);
  });

  it("预览候选按原字节校验不改写；单位错误被定位", () => {
    const candidateYaml = [
      "name: orders",
      "table: sales.orders",
      "columns:",
      "  - name: order_id",
      "    type: number",
      "    descriptions: { db: 订单号, ai: 订单号 }",
      "  - name: paid_cents",
      "    type: number",
      "    descriptions: { db: 实收金额（整数分）, ai: 实收金额（整数分） }",
      "  - name: refund_cents",
      "    type: number",
      "    descriptions: { db: 退款金额（整数分）, ai: 退款金额（整数分） }",
      "grain: [order_id]",
      "measures:",
      "  - name: sales_amount",
      "    expr: sum(orders.paid_cents)",
      "    description: 销售额（元）",
      "  - name: refund_rate",
      "    expr: sum(orders.refund_cents) / sum(orders.paid_cents)",
      "    description: 退款分汇总除以实收分汇总，分母为零返回空值",
      "  - name: row_count",
      "    expr: count(1)",
      "    description: 行数：表记录数（count(1)），不是业务对象去重数。"
    ].join("\n") + "\n";
    const result = executeAuthoring({
      intent: "review",
      target: SEMANTIC_TARGET,
      materials: ORDER_MATERIALS,
      candidate: candidateYaml,
      preview: true
    });
    expect(result.status).toBe("needs_review");
    expect(codes(result)).toContain("UNIT_MISMATCH");
    const unitFinding = result.findings.find((f) => f.code === "UNIT_MISMATCH");
    expect(unitFinding?.field).toContain("sales_amount");
    expect(result.candidate).toBe(candidateYaml);
    expect(result.next_step.action).toBe("fix_candidate");
    expect(result.authoring.candidate_digest).toBe(sha256(candidateYaml));
    expect(step(result, "semantic_author")?.result).toBe("passed");
    expect(step(result, "semantic_review")?.result).toBe("failed");
  });

  it("合法候选直达预览：复核通过且不改写，step 无失败", () => {
    const generated = executeAuthoring({
      intent: "create",
      target: SEMANTIC_TARGET,
      materials: ORDER_MATERIALS
    });
    const preview = executeAuthoring({
      intent: "review",
      target: SEMANTIC_TARGET,
      materials: ORDER_MATERIALS,
      candidate: generated.candidate,
      preview: true
    });
    expect(preview.status).toBe("ready");
    expect(preview.findings).toEqual([]);
    expect(preview.candidate).toBe(generated.candidate);
    expect(preview.next_step).toEqual({ action: "none" });
    expect(step(preview, "semantic_author")?.result).toBe("passed");
    expect(step(preview, "semantic_review")?.result).toBe("passed");
  });

  it("单变量负控：占位释义、重复说明、字段规则、非法关联、overlay 混入 Manifest、row_count", () => {
    const weak = executeAuthoring({
      intent: "review",
      target: SEMANTIC_TARGET,
      materials: ORDER_MATERIALS,
      candidate: [
        "name: orders",
        "grain: [order_id]",
        "columns:",
        "  - name: order_id",
        "    type: string",
        "    descriptions: { db: 待确认, ai: 待确认 }"
      ].join("\n")
    });
    expect(weak.status).toBe("needs_review");
    expect(codes(weak)).toContain("WEAK_DESCRIPTION");

    const repeated = executeAuthoring({
      intent: "review",
      target: SEMANTIC_TARGET,
      materials: ORDER_MATERIALS,
      candidate: [
        "name: orders",
        "grain: [order_id]",
        "columns:",
        "  - name: order_id",
        "    type: string",
        "    descriptions: { db: 业务字段说明, ai: 业务字段说明 }",
        "  - name: paid_cents",
        "    type: number",
        "    descriptions: { db: 业务字段说明, ai: 业务字段说明 }",
        "  - name: refund_cents",
        "    type: number",
        "    descriptions: { db: 业务字段说明, ai: 业务字段说明 }"
      ].join("\n")
    });
    expect(codes(repeated)).toContain("REPEATED_DESCRIPTION");

    const join = executeAuthoring({
      intent: "review",
      target: SEMANTIC_TARGET,
      materials: ORDER_MATERIALS,
      candidate: [
        "name: orders",
        "grain: [order_id]",
        "joins:",
        "  - to: customers",
        "    on: orders.customer_id = customers.id",
        "    relationship: many_to_many"
      ].join("\n")
    });
    expect(codes(join)).toContain("INVALID_JOIN_RELATIONSHIP");

    const manifestOverlay = executeAuthoring({
      intent: "review",
      target: { kind: "manifest", connection_id: "shop", schema: "sales", table: "orders" },
      materials: ORDER_MATERIALS,
      candidate: [
        "tables:",
        "  orders:",
        "    table: sales.orders",
        "    grain: [order_id]",
        "    columns:",
        "      - name: order_id",
        "        type: number",
        "        expr: order_id"
      ].join("\n")
    });
    expect(codes(manifestOverlay)).toContain("OVERLAY_FIELD_IN_MANIFEST");

    const rowCount = executeAuthoring({
      intent: "review",
      target: SEMANTIC_TARGET,
      materials: ORDER_MATERIALS,
      candidate: [
        "name: orders",
        "table: sales.orders",
        "columns:",
        "  - name: order_id",
        "    type: number",
        "    descriptions: { db: 订单号, ai: 订单号 }",
        "  - name: paid_cents",
        "    type: number",
        "    descriptions: { db: 实收金额（整数分）, ai: 实收金额（整数分） }",
        "  - name: refund_cents",
        "    type: number",
        "    descriptions: { db: 退款金额（整数分）, ai: 退款金额（整数分） }",
        "grain: [order_id]",
        "measures:",
        "  - name: sales_amount",
        "    expr: sum(orders.paid_cents) / 100",
        "    description: 实收分汇总除以 100；单位：元。"
      ].join("\n")
    });
    expect(codes(rowCount)).toContain("ROW_COUNT_MEASURE_REQUIRED");

    const fieldRules = executeAuthoring({
      intent: "review",
      target: SEMANTIC_TARGET,
      materials: {
        ...ORDER_MATERIALS,
        rules: {
          orders: {
            paid_cents: {
              grade: "A",
              evidence: "财务口径 v1",
              require: ["分"],
              forbid: ["已核验"]
            }
          }
        }
      },
      candidate: [
        "name: orders",
        "grain: [order_id]",
        "columns:",
        "  - name: order_id",
        "    type: number",
        "    descriptions: { db: 订单号, ai: 订单号 }",
        "  - name: paid_cents",
        "    type: number",
        "    descriptions: { db: 金额，已核验, ai: 金额，已核验 }"
      ].join("\n")
    });
    expect(codes(fieldRules)).toContain("MISSING_TEXT");
    expect(codes(fieldRules)).toContain("FORBIDDEN_TEXT");
  });

  it("复核无候选也无原件 → ORIGINAL_UNVERIFIED 且不生成覆盖计划", () => {
    const result = executeAuthoring({
      intent: "review",
      target: SEMANTIC_TARGET,
      materials: ORDER_MATERIALS
    });
    expect(result.status).toBe("needs_review");
    expect(codes(result)).toContain("ORIGINAL_UNVERIFIED");
    expect(result.candidate).toBeUndefined();
    expect(result.changes).toEqual([]);
    expect(result.next_step.action).toBe("clarify");
  });

  it("Manifest 目标生成平铺单表节点并做结构校验", () => {
    const result = executeAuthoring({
      intent: "create",
      target: { kind: "manifest", connection_id: "shop", schema: "sales", table: "orders" },
      materials: { columns: ORDER_MATERIALS.columns, grain: ORDER_MATERIALS.grain }
    });
    expect(result.status).toBe("ready");
    const doc = parseYaml(result.candidate!) as Record<string, any>;
    expect(doc.table).toBe("sales.orders");
    expect(doc.columns.map((c: any) => c.name)).toEqual([
      "order_id",
      "paid_cents",
      "refund_cents"
    ]);
    expect(doc.columns[1].type).toBe("number");
    expect(doc.columns[1].descriptions.db).toContain("实收");
    expect(doc.grain).toBeUndefined();
    expect(doc.measures).toBeUndefined();
    expect(step(result, "semantic_author")?.result).toBe("passed");
    expect(step(result, "semantic_review")?.result).toBe("passed");
  });
});

describe("wiki_author", () => {
  const wikiTarget = { kind: "wiki", wiki_key: "sales/refund.md" };

  it("仅 Wiki 请求生成私有中文 playbook 并保留可解析引用", () => {
    const result = executeAuthoring({
      intent: "create",
      target: wikiTarget,
      materials: {
        title: "订单销售额与退款率口径",
        summary: "说明实收金额与退款率公式、单位与零分母处理。",
        columns: ORDER_COLUMNS,
        grain: "一行一单",
        metrics: ORDER_METRICS,
        source: "Owner 口径 v1"
      }
    });
    expect(result.status).toBe("ready");
    expect(step(result, "wiki_author")?.result).toBe("passed");
    expect(step(result, "semantic_author")?.result).toBe("skipped");
    expect(step(result, "semantic_review")?.result).toBe("skipped");
    const candidate = result.candidate!;
    expect(candidate).toContain("visibility: private");
    expect(candidate).toContain("allowed_roles: []");
    expect(candidate).toContain("## 何时使用");
    expect(candidate).toContain("## 表角色与粒度");
    expect(candidate).toContain("## 核心口径与公式");
    expect(candidate).toContain("分母为零返回空值");
    expect(candidate).toContain("sum(refund_cents) / nullif(sum(paid_cents), 0)");
    expect(candidate).not.toContain("orders.refund_cents");
    expect(result.next_step).toEqual({ action: "preview", tool: "gov_wiki_content_apply" });
  });

  it("Wiki 提供表依据时按表限定公式，零分母用 nullif", () => {
    const result = executeAuthoring({
      intent: "create",
      target: wikiTarget,
      materials: {
        title: "订单销售额与退款率口径",
        summary: "说明实收金额与退款率公式、单位与零分母处理。",
        table: "sales.orders",
        columns: ORDER_COLUMNS,
        grain: "一行一单",
        metrics: ORDER_METRICS,
        source: "Owner 口径 v1"
      }
    });
    expect(result.status).toBe("ready");
    const candidate = result.candidate!;
    expect(candidate).toContain(
      "sum(orders.refund_cents) / nullif(sum(orders.paid_cents), 0)"
    );
  });

  it("缺模板标题、禁用措辞与越界键", () => {
    const missingHeading = executeAuthoring({
      intent: "create",
      target: wikiTarget,
      materials: {
        title: "退款说明",
        summary: "退款率说明",
        content: "# 退款说明\n\n只有一段正文。"
      }
    });
    expect(codes(missingHeading)).toContain("WIKI_TEMPLATE_MISSING");

    const forbidden = executeAuthoring({
      intent: "review",
      target: wikiTarget,
      materials: {
        body_rules: { wiki: { forbid: ["跳过确认"], require: ["分母为零"] } }
      },
      candidate: [
        "---",
        "title: 退款说明",
        "summary: 退款率口径与零分母处理",
        "visibility: private",
        "allowed_roles: []",
        "sl_refs: []",
        "---",
        "# 退款说明",
        "## 何时使用",
        "## 表角色与粒度",
        "## 同义词与过滤规则",
        "## 单位与量纲",
        "## 核心口径与公式",
        "分母为零返回空值，不得跳过确认。",
        "## 推荐 measure",
        "## 常见错误",
        "## 回答策略"
      ].join("\n")
    });
    expect(codes(forbidden)).toContain("FORBIDDEN_BODY_TEXT");

    const wildcard = executeAuthoring({
      intent: "create",
      target: { kind: "wiki", wiki_key: "sales/*" },
      materials: { title: "x", summary: "y", content: "z" }
    });
    expect(wildcard.status).toBe("needs_input");
    expect(wildcard.candidate).toBeUndefined();
    expect(codes(wildcard)).toContain("INVALID_TARGET");
  });

  it("更新不得改 ACL；无正文材料返回 DRAFT_REQUIRED", () => {
    const base = [
      "---",
      "title: 退款说明",
      "summary: 退款率口径说明",
      "visibility: private",
      "allowed_roles: [analyst]",
      "sl_refs: []",
      "---",
      "# 退款说明",
      "## 何时使用",
      "## 表角色与粒度",
      "## 同义词与过滤规则",
      "## 单位与量纲",
      "## 核心口径与公式",
      "旧正文",
      "## 推荐 measure",
      "## 常见错误",
      "## 回答策略"
    ].join("\n");
    const candidate = base
      .replace("allowed_roles: [analyst]", "allowed_roles: [analyst, everyone]")
      .replace("旧正文", "新正文");
    const aclChange = executeAuthoring({
      intent: "update",
      target: wikiTarget,
      materials: { body_rules: { wiki: { require: [] } } },
      candidate,
      original: { origin: "read", markdown: base }
    });
    expect(codes(aclChange)).toContain("ACL_CHANGE_FORBIDDEN");

    const draft = executeAuthoring({
      intent: "create",
      target: wikiTarget,
      materials: {}
    });
    expect(draft.status).toBe("needs_review");
    expect(codes(draft)).toContain("DRAFT_REQUIRED");
    expect(draft.next_step).toEqual({ action: "draft_and_reverify", missing: ["candidate"] });
    expect(draft.candidate).toContain("## 何时使用");
  });
});

describe("procedure_author", () => {
  const target = {
    kind: "procedure",
    subject: { kind: "semantic", connection_id: "shop", schema: "sales", table: "orders" }
  };

  it("生成 draft 规程：含触发/选源/核对/异常/停止分支且无读者", () => {
    const result = executeAuthoring({
      intent: "create",
      target,
      materials: {
        title: "订单退款率异常处理规程",
        triggers: ["退款率异常", "退款金额核对"],
        sources: ["orders"],
        wiki_docs: [],
        prerequisites: { sources: ["orders"], measures: ["refund_rate"], wiki_docs: [] }
      }
    });
    expect(result.status).toBe("ready");
    expect(step(result, "procedure_author")?.result).toBe("passed");
    expect(step(result, "bundle_check")?.result).toBe("passed");
    expect(step(result, "dependency_check")?.result).toBe("passed");
    expect(step(result, "semantic_author")?.result).toBe("skipped");
    const candidate = result.candidate!;
    expect(candidate).toContain("status: draft");
    expect(candidate).toContain("roles_allowed: []");
    expect(candidate).toContain("## 触发条件");
    expect(candidate).toContain("## 选源");
    expect(candidate).toContain("## 核对");
    expect(candidate).toContain("## 异常分支");
    expect(candidate).toContain("## 停止规则");
    expect(result.next_step).toEqual({ action: "none" });
  });

  it("负控：非 draft/带角色、缺分支、引用未知、版本冲突", () => {
    const baseDraft = [
      "---",
      "name: refund-proc",
      "title: 退款核对规程",
      "domain: sales",
      'version: "v0.1"',
      "status: published",
      "description: 退款率核对。",
      "triggers: [退款]",
      'owner: ""',
      "roles_allowed: [analyst]",
      "prerequisites:",
      "  sources: [missing_source]",
      "  measures: []",
      "  wiki_docs: []",
      "eval_cases: []",
      "---",
      "# 退款核对规程",
      "只有一句正文。"
    ].join("\n");
    const result = executeAuthoring({
      intent: "create",
      target,
      materials: {
        sources: ["orders"],
        expected_skill_version: "v0.2"
      },
      candidate: baseDraft
    });
    expect(codes(result)).toContain("DRAFT_STATUS_REQUIRED");
    expect(codes(result)).toContain("SKILL_BRANCH_MISSING");
    expect(codes(result)).toContain("UNRESOLVED_REFERENCE");
    expect(codes(result)).toContain("SKILL_VERSION_MISMATCH");
    expect(result.status).toBe("needs_review");
    expect(result.candidate).toBe(baseDraft);
  });

  it("缺正文材料返回骨架与 DRAFT_REQUIRED", () => {
    const result = executeAuthoring({
      intent: "create",
      target,
      materials: {}
    });
    expect(result.status).toBe("needs_review");
    expect(codes(result)).toContain("DRAFT_REQUIRED");
    expect(result.next_step).toEqual({ action: "draft_and_reverify", missing: ["candidate"] });
  });

  it("依赖受阻与依赖被拒", () => {
    const blocked = executeAuthoring({
      intent: "create",
      target,
      materials: {
        title: "退款规程",
        triggers: ["退款"],
        dependency_blocked: true
      }
    });
    expect(blocked.status).toBe("needs_input");
    expect(codes(blocked)).toContain("DEPENDENCY_BLOCKED");
    expect(blocked.next_step.action).toBe("clarify");

    const denied = executeAuthoring({
      intent: "create",
      target,
      materials: {
        title: "退款规程",
        triggers: ["退款"],
        subject_denied: true
      }
    });
    expect(denied.status).toBe("denied");
    expect(denied.candidate).toBeUndefined();
    expect(denied.changes).toEqual([]);
  });
});

describe("eval_author", () => {
  const target = {
    kind: "eval",
    subject: { kind: "wiki", wiki_key: "sales/refund.md" }
  };

  it("按 canonical v1 生成单轮/多轮用例且不执行评测", () => {
    const result = executeAuthoring({
      intent: "create",
      target,
      materials: {
        suite_id: "sales_refund_eval_v1",
        domain: "sales",
        title: "销售额与退款率评测",
        skill_version: "v0.1",
        cases: [
          {
            id: "sales-001",
            case_type: "single_turn",
            question: "销售额怎么计算？",
            explanation: "实收分汇总除以 100，单位为元。"
          },
          {
            id: "refund-002",
            case_type: "multi_turn",
            turns: [
              { turn_id: 1, user: "退款率怎么算？" },
              { turn_id: 2, user: "分母为零怎么办？" }
            ],
            explanation: "退款分汇总除以实收分汇总，分母为零返回空值。"
          }
        ]
      }
    });
    expect(result.status).toBe("ready");
    expect(step(result, "eval_author")?.result).toBe("passed");
    expect(step(result, "bundle_check")?.result).toBe("passed");
    expect(step(result, "dependency_check")?.result).toBe("passed");
    const doc = parseYaml(result.candidate!) as Record<string, any>;
    expect(doc.eval_schema_version).toBe(1);
    expect(doc.kind).toBe("eval_suite");
    expect(doc.suite_id).toBe("sales_refund_eval_v1");
    expect(doc.cases).toHaveLength(2);
    expect(doc.cases[0].case_type).toBe("single_turn");
    expect(doc.cases[1].case_type).toBe("multi_turn");
    expect(doc.cases[1].turns.map((t: any) => t.turn_id)).toEqual([1, 2]);
    expect(result.next_step).toEqual({ action: "none" });
  });

  it("负控：非法用例类型/轮次/单轮结构/引用与版本冲突", () => {
    const invalid = executeAuthoring({
      intent: "review",
      target,
      materials: {
        available_skills: [{ name: "refund-proc", version: "v0.2" }],
        available_wiki_docs: ["sales/refund.md"]
      },
      candidate: [
        "eval_schema_version: 1",
        "kind: eval_suite",
        "suite_id: bad_suite",
        "domain: sales",
        "title: 反例集",
        "cases:",
        "  - id: c1",
        "    case_type: single_turn",
        "    skill_version: v0.1",
        "    question: 销售额怎么算？",
        "    explanation: 实收分汇总除以 100。",
        "    turns:",
        "      - turn_id: 1",
        "        user: 不应出现",
        "  - id: c2",
        "    case_type: multi_turn",
        "    skill_version: v0.1",
        "    explanation: 多轮追问。",
        "    turns:",
        "      - turn_id: 1",
        "        user: 第一轮",
        "  - id: c3",
        "    case_type: single_turn",
        "    skill_version: v0.1",
        "    question: 退款率？",
        "    explanation: 见口径。",
        "    skill_ref: refund-proc",
        "  - id: c4",
        "    case_type: unknown",
        "    skill_version: v0.1",
        "    explanation: 非法类型。"
      ].join("\n")
    });
    expect(codes(invalid)).toContain("INVALID_SINGLE_TURN");
    expect(codes(invalid)).toContain("INVALID_TURNS");
    expect(codes(invalid)).toContain("INVALID_CASE_TYPE");
    expect(codes(invalid)).toContain("SKILL_VERSION_MISMATCH");
    expect(invalid.status).toBe("needs_review");
  });

  it("缺用例材料返回模板骨架与 DRAFT_REQUIRED", () => {
    const result = executeAuthoring({ intent: "create", target, materials: {} });
    expect(result.status).toBe("needs_review");
    expect(codes(result)).toContain("DRAFT_REQUIRED");
    expect(result.next_step).toEqual({ action: "draft_and_reverify", missing: ["candidate"] });
    const doc = parseYaml(result.candidate!) as Record<string, any>;
    expect(doc.kind).toBe("eval_suite");
    expect(doc.eval_schema_version).toBe(1);
  });
});

const ORIGINAL_MANIFEST = [
  "table: sales.orders",
  "columns:",
  "  - name: order_id",
  "    type: number",
  "    descriptions: { db: 订单号, ai: 订单号 }",
  "  - name: paid_cents",
  "    type: number",
  "    descriptions: { db: 实收金额（整数分）, ai: 实收金额（整数分） }",
  "  - name: refund_cents",
  "    type: number",
  "    descriptions: { db: 退款金额（整数分）, ai: 退款金额（整数分） }",
  "joins:",
  "  - to: customers",
  "    on: orders.customer_id = customers.id",
  "    relationship: many_to_one"
].join("\n") + "\n";

const ORIGINAL_OVERLAY = [
  "name: orders",
  "table: sales.orders",
  "grain: [order_id]",
  "measures:",
  "  - name: existing_sales",
  "    expr: sum(orders.paid_cents) / 100",
  "    description: 已确认销售额（元）",
  "  - name: row_count",
  "    expr: count(1)",
  '    description: "行数：表记录数（count(1)），不是业务对象去重数。"'
].join("\n") + "\n";

const VALID_WIKI_DOC = [
  "---",
  "title: 退款说明",
  "summary: 退款率口径说明",
  "visibility: private",
  "allowed_roles: [analyst]",
  "sl_refs: []",
  "---",
  "# 退款说明",
  "## 何时使用",
  "## 表角色与粒度",
  "## 同义词与过滤规则",
  "## 单位与量纲",
  "## 核心口径与公式",
  "当前正文",
  "## 推荐 measure",
  "## 常见错误",
  "## 回答策略"
].join("\n");

describe("v0.5 原件、零搬运只审与历史恢复", () => {
  it("base_version 仅作不透明版本标识，不作为原件正文解析", () => {
    const generated = executeAuthoring({
      intent: "create",
      target: SEMANTIC_TARGET,
      materials: ORDER_MATERIALS
    }).candidate!;
    const asVersion = executeAuthoring({
      intent: "review",
      target: SEMANTIC_TARGET,
      materials: ORDER_MATERIALS,
      candidate: generated,
      base_version: generated
    });
    expect(asVersion.status).toBe("needs_review");
    expect(codes(asVersion)).toContain("ORIGINAL_UNVERIFIED");
    expect(asVersion.changes).toEqual([]);
    expect(asVersion.candidate).toBe(generated);
  });

  it("材料不得自证可信：materials.original 与客户端 origin 标记一律不采信", () => {
    const generated = executeAuthoring({
      intent: "create",
      target: SEMANTIC_TARGET,
      materials: ORDER_MATERIALS
    }).candidate!;
    const selfCertified = executeAuthoring({
      intent: "update",
      target: SEMANTIC_TARGET,
      materials: {
        ...ORDER_MATERIALS,
        origin: "read",
        verified: true,
        original: { origin: "read", overlay_yaml: generated, latest_version_id: "v1" }
      },
      base_version: "v1"
    });
    expect(codes(selfCertified)).toContain("ORIGINAL_UNVERIFIED");
    expect(selfCertified.status).toBe("needs_review");
    expect(selfCertified.next_step.action).toBe("clarify");

    const untrustedTopLevel = executeAuthoring({
      intent: "update",
      target: SEMANTIC_TARGET,
      materials: ORDER_MATERIALS,
      original: { origin: "client", overlay_yaml: generated, markdown: "user-claimed" }
    });
    expect(codes(untrustedTopLevel)).toContain("ORIGINAL_UNVERIFIED");
  });

  it("版本冲突返回 ORIGINAL_UNVERIFIED，版本一致时可复核可信原件", () => {
    const generated = executeAuthoring({
      intent: "create",
      target: SEMANTIC_TARGET,
      materials: ORDER_MATERIALS
    }).candidate!;
    const original = {
      origin: "read",
      manifest_yaml: ORIGINAL_MANIFEST,
      overlay_yaml: generated,
      latest_version_id: "v2"
    };
    const conflict = executeAuthoring({
      intent: "review",
      target: SEMANTIC_TARGET,
      candidate: generated,
      base_version: "v1",
      original
    });
    expect(codes(conflict)).toContain("ORIGINAL_UNVERIFIED");
    expect(conflict.status).toBe("needs_review");

    const matched = executeAuthoring({
      intent: "review",
      target: SEMANTIC_TARGET,
      candidate: generated,
      base_version: "v2",
      original
    });
    expect(matched.status).toBe("needs_review");
    expect(matched.authoring.verification?.evidence).toBe("missing");
    expect(matched.findings.some(f => f.code === "NO_RULES")).toBe(true);
    expect(codes(matched)).not.toContain("ORIGINAL_UNVERIFIED");
  });

  it("消费可信原件的 manifest 结构与已确认定义，零搬运复核不改写", () => {
    const review = executeAuthoring({
      intent: "review",
      target: SEMANTIC_TARGET,
      original: { origin: "read", manifest_yaml: ORIGINAL_MANIFEST, overlay_yaml: ORIGINAL_OVERLAY }
    });
    expect(codes(review)).not.toContain("ORIGINAL_UNVERIFIED");
    expect(review.status).toBe("needs_review");
    expect(review.authoring.verification?.evidence).toBe("missing");
    expect(review.findings.some(f => f.code === "NO_RULES")).toBe(true);
    const reviewed = parseYaml(review.candidate!) as Record<string, any>;
    expect(reviewed.columns.map((c: any) => c.name)).toEqual([
      "order_id",
      "paid_cents",
      "refund_cents"
    ]);
    expect(reviewed.columns.find((c: any) => c.name === "paid_cents").descriptions.db).toContain(
      "实收"
    );
    expect(reviewed.measures.find((m: any) => m.name === "existing_sales").expr).toBe(
      "sum(orders.paid_cents) / 100"
    );
    expect(reviewed.grain).toEqual(["order_id"]);

    // 零搬运更新：只给新增指标定义，材料不含 columns，仍保留 manifest 列与已确认定义
    const update = executeAuthoring({
      intent: "update",
      target: SEMANTIC_TARGET,
      materials: {
        measures: [
          { name: "new_metric", definition: "实收金额扣除退款金额后的净额（元）" }
        ],
        source: "Owner 口径 v2"
      },
      original: { origin: "read", manifest_yaml: ORIGINAL_MANIFEST, overlay_yaml: ORIGINAL_OVERLAY }
    });
    expect(update.status).toBe("ready");
    expect(codes(update)).toEqual([]);
    const doc = parseYaml(update.candidate!) as Record<string, any>;
    expect(doc.columns.map((c: any) => c.name)).toEqual([
      "order_id",
      "paid_cents",
      "refund_cents"
    ]);
    expect(doc.columns.find((c: any) => c.name === "paid_cents").descriptions.db).toContain(
      "实收"
    );
    expect(doc.measures.find((m: any) => m.name === "existing_sales").expr).toBe(
      "sum(orders.paid_cents) / 100"
    );
    expect(doc.measures.find((m: any) => m.name === "new_metric").expr).toBe(
      "(sum(orders.paid_cents) - sum(orders.refund_cents)) / 100"
    );
  });

  it("Manifest 目标更新保留 manifest 结构且不混入 overlay 定义", () => {
    const result = executeAuthoring({
      intent: "update",
      target: { kind: "manifest", connection_id: "shop", schema: "sales", table: "orders" },
      materials: { columns: ORDER_MATERIALS.columns, grain: ORDER_MATERIALS.grain },
      original: { origin: "read", manifest_yaml: ORIGINAL_MANIFEST, overlay_yaml: ORIGINAL_OVERLAY }
    });
    expect(result.status).toBe("ready");
    expect(codes(result)).toEqual([]);
    const doc = parseYaml(result.candidate!) as Record<string, any>;
    expect(doc.columns.map((c: any) => c.name)).toEqual([
      "order_id",
      "paid_cents",
      "refund_cents"
    ]);
    expect(doc.grain).toBeUndefined();
    expect(doc.measures).toBeUndefined();
    expect(doc.joins).toHaveLength(1);
  });

  it("语义历史恢复只校验与差异复核：不生成、不改写候选、移除项如实标注", () => {
    const historical = executeAuthoring({
      intent: "create",
      target: SEMANTIC_TARGET,
      materials: ORDER_MATERIALS
    }).candidate!;
    const current = historical.replace(
      "  - name: row_count",
      "  - name: current_extra\n    expr: count(1)\n    description: 当前新增指标\n  - name: row_count"
    );
    const restored = executeAuthoring({
      intent: "review",
      target: SEMANTIC_TARGET,
      materials: { ...ORDER_MATERIALS, metrics: [] },
      candidate: historical,
      original: { origin: "read", overlay_yaml: current, latest_version_id: "v1" },
      base_version: "v1",
      restore: true
    });
    expect(codes(restored)).not.toContain("ORIGINAL_UNVERIFIED");
    expect(restored.status).toBe("needs_review");
    expect(restored.authoring.verification?.evidence).toBe("missing");
    expect(restored.findings.some(f => f.code === "NO_RULES")).toBe(true);
    expect(restored.candidate).toBe(historical);
    expect(
      restored.changes.some(
        (change) => change.item === "measures.current_extra" && change.action === "remove"
      )
    ).toBe(true);

    // 缺目标历史快照：待核，不进入生成分支、不回填骨架
    const missingSnapshot = executeAuthoring({
      intent: "review",
      target: SEMANTIC_TARGET,
      materials: ORDER_MATERIALS,
      original: { origin: "read", overlay_yaml: current },
      restore: true
    });
    expect(missingSnapshot.status).toBe("needs_review");
    expect(codes(missingSnapshot)).toContain("ORIGINAL_UNVERIFIED");
    expect(codes(missingSnapshot)).not.toContain("MISSING_FIELD");
    expect(missingSnapshot.candidate).toBeUndefined();
    expect(missingSnapshot.next_step.missing).toContain("candidate");

    // 缺当前原件：保留历史候选字节并待核，不自动生成
    const missingOriginal = executeAuthoring({
      intent: "review",
      target: SEMANTIC_TARGET,
      candidate: historical,
      restore: true
    });
    expect(missingOriginal.status).toBe("needs_review");
    expect(codes(missingOriginal)).toContain("ORIGINAL_UNVERIFIED");
    expect(missingOriginal.candidate).toBe(historical);
  });

  it("语义 create 仅有 Manifest 无 overlay 时不报同名，已有 overlay 仍拦截覆盖", () => {
    const generated = executeAuthoring({
      intent: "create",
      target: SEMANTIC_TARGET,
      materials: ORDER_MATERIALS
    }).candidate!;
    const manifestOnly = executeAuthoring({
      intent: "create",
      target: SEMANTIC_TARGET,
      candidate: generated,
      materials: ORDER_MATERIALS,
      original: { origin: "read", manifest_yaml: ORIGINAL_MANIFEST }
    });
    expect(codes(manifestOnly)).not.toContain("ORIGINAL_UNVERIFIED");
    expect(manifestOnly.status).toBe("ready");
    expect(manifestOnly.candidate).toBe(generated);

    const withOverlay = executeAuthoring({
      intent: "create",
      target: SEMANTIC_TARGET,
      candidate: generated,
      materials: ORDER_MATERIALS,
      original: { origin: "read", manifest_yaml: ORIGINAL_MANIFEST, overlay_yaml: ORIGINAL_OVERLAY }
    });
    expect(withOverlay.status).toBe("needs_review");
    expect(codes(withOverlay)).toContain("ORIGINAL_UNVERIFIED");

    const noReadMarkedExisting = executeAuthoring({
      intent: "create",
      target: { ...SEMANTIC_TARGET, existing: true },
      candidate: generated,
      materials: ORDER_MATERIALS
    });
    expect(noReadMarkedExisting.status).toBe("needs_review");
    expect(codes(noReadMarkedExisting)).toContain("ORIGINAL_UNVERIFIED");
  });

  it("自然语言 grain 映射到物理列，无法映射时不写入非法字段", () => {
    const columns = [
      { name: "ticket_code", type: "text", description: "票号" },
      { name: "amount", type: "number", description: "金额" }
    ];
    const mapped = executeAuthoring({
      intent: "create",
      target: { kind: "semantic", connection_id: "shop", schema: "sales", table: "tickets" },
      materials: { columns, grain: "每票一行（按票号）", source: "Owner 口径 v1" }
    });
    expect(mapped.status).toBe("ready");
    expect((parseYaml(mapped.candidate!) as Record<string, any>).grain).toEqual(["ticket_code"]);

    const unmapped = executeAuthoring({
      intent: "create",
      target: { kind: "semantic", connection_id: "shop", schema: "sales", table: "tickets" },
      materials: { columns, grain: "一行一单", source: "Owner 口径 v1" }
    });
    const unmappedDoc = parseYaml(unmapped.candidate!) as Record<string, any>;
    expect(unmappedDoc.grain).toBeUndefined();

    const invalidArray = executeAuthoring({
      intent: "create",
      target: { kind: "semantic", connection_id: "shop", schema: "sales", table: "tickets" },
      materials: { columns, grain: ["一行一单"], source: "Owner 口径 v1" }
    });
    const invalidDoc = invalidArray.candidate
      ? (parseYaml(invalidArray.candidate) as Record<string, any>)
      : {};
    expect(invalidDoc.grain).toBeUndefined();
  });

  it("Wiki 零搬运只审与历史恢复零生成零改写", () => {
    const wikiTarget = { kind: "wiki", wiki_key: "sales/refund.md" };
    const historical = VALID_WIKI_DOC.replace("当前正文", "历史正文");
    const review = executeAuthoring({
      intent: "review",
      target: wikiTarget,
      original: { origin: "read", markdown: VALID_WIKI_DOC + "\n\n" }
    });
    expect(review.status).toBe("ready");
    expect(codes(review)).not.toContain("ORIGINAL_UNVERIFIED");
    expect(review.candidate).toBe(VALID_WIKI_DOC + "\n\n");
    expect(review.changes).toEqual(
      expect.arrayContaining([expect.objectContaining({ item: "body", action: "keep" })])
    );

    const restored = executeAuthoring({
      intent: "review",
      target: wikiTarget,
      materials: { content: "不得用于恢复生成的正文" },
      candidate: historical,
      base_version: "historical",
      original: { origin: "read", markdown: VALID_WIKI_DOC, latest_version_id: "current" },
      restore: true
    });
    expect(restored.status).toBe("ready");
    expect(codes(restored)).not.toContain("ORIGINAL_UNVERIFIED");
    expect(restored.candidate).toBe(historical);
    expect(restored.changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ item: "body", action: "update", after: expect.stringContaining("历史正文") })
      ])
    );

    const missingSnapshot = executeAuthoring({
      intent: "review",
      target: wikiTarget,
      materials: {},
      original: { origin: "read", markdown: VALID_WIKI_DOC },
      restore: true
    });
    expect(missingSnapshot.status).toBe("needs_review");
    expect(codes(missingSnapshot)).toContain("ORIGINAL_UNVERIFIED");
    expect(codes(missingSnapshot)).not.toContain("DRAFT_REQUIRED");
    expect(missingSnapshot.candidate).toBeUndefined();
  });

  it("非样例公式与盲测：receipts 使用 measures 结构与净额公式", () => {
    const receiptColumns = [
      { name: "receipt_id", type: "integer", description: "票号" },
      { name: "gross_fen", type: "integer", description: "实收金额（整数分）" },
      { name: "returned_fen", type: "integer", description: "退款金额（整数分）" }
    ];
    const result = executeAuthoring({
      intent: "create",
      target: {
        kind: "semantic",
        connection_id: "shop",
        schema: "sales",
        table: "receipts"
      },
      materials: {
        columns: receiptColumns,
        grain: "一行一票",
        measures: [
          { name: "net_sales", definition: "实收金额扣除退款金额后的净额（元）" },
          { name: "refund_rate", definition: "退款金额除以实收金额，分母为零返回空值" }
        ],
        definition: "销售额为扣除退款后的净额（元）；退款率为退款总额除以实收总额",
        source: "财务口径 v2"
      }
    });
    expect(result.status).toBe("ready");
    expect(codes(result)).toEqual([]);
    const doc = parseYaml(result.candidate!) as Record<string, any>;
    expect(doc.name).toBe("receipts");
    expect(doc.table).toBe("sales.receipts");
    expect(doc.grain).toEqual(["receipt_id"]);
    expect(doc.measures.find((m: any) => m.name === "net_sales").expr).toBe(
      "(sum(receipts.gross_fen) - sum(receipts.returned_fen)) / 100"
    );
    expect(doc.measures.find((m: any) => m.name === "refund_rate").expr).toBe(
      "sum(receipts.returned_fen) / nullif(sum(receipts.gross_fen), 0)"
    );
    expect(doc.measures.find((m: any) => m.name === "row_count").expr).toBe("count(1)");
    // 结构化 measures 优先：同义 definition 子句不生成第二套中文/英文重复度量
    expect(doc.measures.map((m: any) => m.name)).toEqual(["net_sales", "refund_rate", "row_count"]);

    // 结构化指标保留，definition 中真正独立的指标仍补充生成
    const mixed = executeAuthoring({
      intent: "create",
      target: {
        kind: "semantic",
        connection_id: "shop",
        schema: "sales",
        table: "receipts"
      },
      materials: {
        columns: receiptColumns,
        grain: "一行一票",
        measures: [{ name: "net_sales", definition: "实收金额扣除退款金额后的净额（元）" }],
        definition: "销售额为实收金额扣除退款金额后的净额（元）；退款总额为退款金额汇总",
        source: "财务口径 v2"
      }
    });
    expect(mixed.status).toBe("ready");
    const mixedDoc = parseYaml(mixed.candidate!) as Record<string, any>;
    expect(mixedDoc.measures.some((m: any) => m.name === "net_sales")).toBe(true);
    expect(mixedDoc.measures.some((m: any) => m.name === "销售额")).toBe(false);
    expect(mixedDoc.measures.some((m: any) => m.name === "退款总额")).toBe(true);

    // definition 文本子句（无 measures 数组）同样支持净额与比率公式
    const clauseOnly = executeAuthoring({
      intent: "create",
      target: {
        kind: "semantic",
        connection_id: "shop",
        schema: "sales",
        table: "receipts"
      },
      materials: {
        columns: receiptColumns,
        grain: "一行一票",
        definition:
          "销售额为实收金额扣除退款金额后的净额（元）；退款率为退款金额除以实收金额",
        source: "财务口径 v2"
      }
    });
    expect(clauseOnly.status).toBe("ready");
    const clauseDoc = parseYaml(clauseOnly.candidate!) as Record<string, any>;
    expect(clauseDoc.measures.find((m: any) => m.name === "销售额").expr).toBe(
      "(sum(receipts.gross_fen) - sum(receipts.returned_fen)) / 100"
    );
    expect(clauseDoc.measures.find((m: any) => m.name === "退款率").expr).toBe(
      "sum(receipts.returned_fen) / nullif(sum(receipts.gross_fen), 0)"
    );
  });
});

describe("SC-06 起草误用 review 的纠错反馈", () => {
  const procTarget = {
    kind: "procedure",
    subject: { kind: "semantic", connection_id: "shop", schema: "sales", table: "orders" }
  };
  const evalTarget = {
    kind: "eval",
    subject: { kind: "semantic", connection_id: "shop", schema: "sales", table: "orders" }
  };

  it("以 review 起草规程/Eval 仍判 needs_review，并指引用 intent=create 与 materials", () => {
    for (const target of [procTarget, evalTarget]) {
      const result = executeAuthoring({
        intent: "review",
        target,
        materials: {
          description: "按已确认口径起草",
          triggers: ["口径异常"],
          content: "按已确认口径执行。"
        }
      });
      expect(result.status, target.kind).toBe("needs_review");
      expect(result.candidate, target.kind).toBeUndefined();
      const finding = result.findings.find((item) => item.code === "ORIGINAL_UNVERIFIED");
      expect(finding, `${target.kind}: 应保留阻断项`).toBeTruthy();
      expect(finding?.severity, target.kind).toBe("blocking");
      expect(finding?.message, target.kind).toContain("intent=create");
      expect(finding?.message, target.kind).toContain("materials");
      expect(result.next_step, target.kind).toEqual({ action: "clarify", missing: ["original"] });
    }
  });

  it("完整材料使用 intent=create 与 materials 时规程与 Eval 均为 ready", () => {
    const proc = executeAuthoring({
      intent: "create",
      target: procTarget,
      materials: {
        title: "口径异常处理规程",
        triggers: ["口径异常"],
        sources: ["orders"],
        wiki_docs: [],
        prerequisites: { sources: ["orders"], measures: ["refund_rate"], wiki_docs: [] }
      }
    });
    expect(proc.status).toBe("ready");
    expect(step(proc, "procedure_author")?.result).toBe("passed");

    const evalResult = executeAuthoring({
      intent: "create",
      target: evalTarget,
      materials: {
        domain: "sales",
        suite_id: "sales_eval_v1",
        title: "口径评测",
        skill_version: "v0.1",
        cases: [
          {
            id: "case-1",
            case_type: "single_turn",
            question: "口径异常时怎么处理？",
            explanation: "依据已确认口径核对明细。"
          }
        ]
      }
    });
    expect(evalResult.status).toBe("ready");
    expect(step(evalResult, "eval_author")?.result).toBe("passed");
  });

  it("review 携带 candidate 与 base_version 仍不得起草，并反馈 create 路径", () => {
    const result = executeAuthoring({
      intent: "review",
      target: procTarget,
      candidate: "纯文本草稿",
      base_version: "20261231T000000000Z-12345678"
    });
    expect(result.status).toBe("needs_review");
    const finding = result.findings.find((item) => item.code === "ORIGINAL_UNVERIFIED");
    expect(finding).toBeTruthy();
    expect(finding?.severity).toBe("blocking");
    expect(finding?.message).toContain("intent=create");
    expect(finding?.message).toContain("materials");
  });
});

describe("结构化 measures 与 definition 文本同业务度量去重（REQ-0375 S4.2）", () => {
  const target = {
    kind: "semantic",
    connection_id: "shop",
    schema: "sales",
    table: "orders"
  };
  const columns = [
    { name: "order_id", type: "integer", description: "订单号" },
    { name: "paid_cents", type: "integer", description: "实收金额，整数分" },
    { name: "refund_cents", type: "integer", description: "退款金额，整数分" }
  ];
  const explicitRefundExpr =
    "CAST(SUM(refund_cents) AS DECIMAL) / NULLIF(SUM(paid_cents), 0)";

  function measureNames(result: ReturnType<typeof executeAuthoring>): string[] {
    const doc = parseYaml(result.candidate!) as { measures: Array<{ name: string; expr: string }> };
    return doc.measures.map((item) => item.name);
  }

  function measureExpr(result: ReturnType<typeof executeAuthoring>, name: string): string | undefined {
    const doc = parseYaml(result.candidate!) as { measures: Array<{ name: string; expr: string }> };
    return doc.measures.find((item) => item.name === name)?.expr;
  }

  it("同业务名且口径声明一致时保留原显式公式，不重复生成派生度量", () => {
    const result = executeAuthoring({
      intent: "create",
      target,
      materials: {
        columns,
        grain: "一行一单",
        measures: [
          {
            name: "sales_amount",
            expression: "SUM(paid_cents) / 100.0",
            description: "销售额，实收分汇总除以100",
            unit: "元"
          },
          {
            name: "refund_rate",
            expression: explicitRefundExpr,
            description: "退款率，退款分汇总除以实收分汇总，分母为零返回空值"
          }
        ],
        definition:
          "销售额为实收分汇总除以100；退款率为退款分汇总除以实收分汇总，分母为零返回空值。",
        source: "用户提供的业务口径"
      }
    });

    expect(result.status).toBe("ready");
    expect(measureNames(result)).toEqual(["sales_amount", "refund_rate", "row_count"]);
    expect(measureExpr(result, "refund_rate")).toBe(explicitRefundExpr);
  });

  it("负控：业务名不同不合并，即使口径文本一致", () => {
    const result = executeAuthoring({
      intent: "create",
      target,
      materials: {
        columns,
        grain: "一行一单",
        measures: [
          {
            name: "refund_rate",
            expression: explicitRefundExpr,
            description: "退款率，退款分汇总除以实收分汇总，分母为零返回空值"
          }
        ],
        definition: "退货率为退款分汇总除以实收分汇总，分母为零返回空值。",
        source: "用户提供的业务口径"
      }
    });

    expect(measureNames(result)).toContain("refund_rate");
    expect(measureNames(result)).toContain("退货率");
    expect(measureExpr(result, "refund_rate")).toBe(explicitRefundExpr);
  });

  it("负控：同名但口径声明不同阻断，不生成同名矛盾度量", () => {
    const result = executeAuthoring({
      intent: "create",
      target,
      materials: {
        columns,
        grain: "一行一单",
        measures: [
          {
            name: "refund_rate",
            expression: explicitRefundExpr,
            description: "退款率，退款分汇总除以实收分汇总，分母为零返回空值"
          }
        ],
        definition: "退款率为实收分汇总除以退款分汇总，分母为零返回空值。",
        source: "用户提供的业务口径"
      }
    });

    expect(result.status).toBe("needs_input");
    expect(codes(result)).toContain("MISSING_FIELD");
    expect(measureNames(result)).toEqual(["refund_rate", "row_count"]);
    expect(measureExpr(result, "refund_rate")).toBe(explicitRefundExpr);
  });

  it.each([
    ["分子分母反转", "CAST(SUM(paid_cents) AS DECIMAL) / NULLIF(SUM(refund_cents), 0)"],
    ["额外系数", explicitRefundExpr + " * 2"],
    ["列来源不同", "CAST(SUM(other.refund_cents) AS DECIMAL) / NULLIF(SUM(other.paid_cents), 0)"]
  ])("同名同文但 SQL %s 口径冲突阻断，保留原公式", (_, expression) => {
    const result = executeAuthoring({
      intent: "create",
      target,
      materials: {
        columns,
        grain: "一行一单",
        measures: [
          {
            name: "refund_rate",
            expression,
            description: "退款率，退款分汇总除以实收分汇总，分母为零返回空值"
          }
        ],
        definition: "退款率为退款分汇总除以实收分汇总，分母为零返回空值。",
        source: "用户提供的业务口径"
      }
    });

    expect(result.status).toBe("needs_input");
    expect(codes(result)).toContain("MISSING_FIELD");
    expect(measureNames(result)).toEqual(["refund_rate", "row_count"]);
    expect(measureExpr(result, "refund_rate")).toBe(expression);
  });
});

describe("REQ-0375 B1 blind15 复现：definition 复述净额公式与字段说明", () => {
  const blind15 = {
    intent: "create",
    targets: [{ kind: "semantic", connection_id: "shop", schema: "sales", table: "receipts" }],
    materials: {
      grain: "一行一票",
      columns: [
        { name: "receipt_id", type: "string", description: "票号" },
        { name: "gross_fen", type: "integer", description: "实收金额(整数分)" },
        { name: "returned_fen", type: "integer", description: "退款金额(整数分)" }
      ],
      measures: [
        {
          name: "sales_amount",
          expression: "(sum(gross_fen) - sum(returned_fen)) / 100",
          description: "销售额，扣除退款后的净额，由分换算为元",
          unit: "元",
          denominator: null
        },
        {
          name: "refund_rate",
          expression: "sum(returned_fen) / NULLIF(sum(gross_fen), 0)",
          description: "退款率，退款总额除以实收总额，零分母返回空值",
          unit: "比率"
        }
      ],
      definition:
        "票据表一行一票，receipt_id 为票号；gross_fen 为实收、returned_fen 为退款，均为整数分。销售额=(实收合计-退款合计)/100，单位为元；退款率=退款合计/实收合计，零分母返回空值。",
      source: "用户提供的业务口径"
    }
  };

  function measureNames(result: ReturnType<typeof executeAuthoring>): string[] {
    const doc = parseYaml(result.candidate!) as { measures: Array<{ name: string; expr: string }> };
    return doc.measures.map((item) => item.name);
  }

  function measureExpr(result: ReturnType<typeof executeAuthoring>, name: string): string | undefined {
    const doc = parseYaml(result.candidate!) as { measures: Array<{ name: string; expr: string }> };
    return doc.measures.find((item) => item.name === name)?.expr;
  }

  it("原样输入应 ready 且只保留结构化度量与 row_count", () => {
    const result = executeAuthoring({
      intent: blind15.intent,
      target: blind15.targets[0],
      materials: blind15.materials
    });

    expect(result.status).toBe("ready");
    expect(codes(result)).toEqual([]);
    expect(measureNames(result)).toEqual(["sales_amount", "refund_rate", "row_count"]);
    expect(measureExpr(result, "sales_amount")).toBe(
      "(sum(gross_fen) - sum(returned_fen)) / 100"
    );
    expect(measureExpr(result, "refund_rate")).toBe(
      "sum(returned_fen) / NULLIF(sum(gross_fen), 0)"
    );
  });

  it("变体：括号内改为退款合计（与结构化净额冲突）阻断而非产生同名矛盾", () => {
    const materials = {
      ...blind15.materials,
      definition: blind15.materials.definition.replace("(实收合计-退款合计)", "退款合计")
    };
    const result = executeAuthoring({
      intent: blind15.intent,
      target: blind15.targets[0],
      materials
    });

    expect(result.status).toBe("needs_input");
    expect(codes(result)).toContain("MISSING_FIELD");
    expect(result.next_step.missing).toContain("metric:销售额");
    const finding = result.findings.find((item) => item.code === "MISSING_FIELD");
    expect(finding?.message).toContain("冲突");
    expect(measureNames(result)).toEqual(["sales_amount", "refund_rate", "row_count"]);
    expect(measureExpr(result, "sales_amount")).toBe(
      "(sum(gross_fen) - sum(returned_fen)) / 100"
    );
  });

  it("通用正控：前置上下文列说明不生成度量，同义中文减法与单位说明正确去重保留原式", () => {
    const explicitNet = "(sum(received_cents) - sum(reversed_cents)) / 100";
    const result = executeAuthoring({
      intent: "create",
      target: { kind: "semantic", connection_id: "shop", schema: "sales", table: "invoices" },
      materials: {
        columns: [
          { name: "invoice_id", type: "string", description: "票据号" },
          { name: "received_cents", type: "integer", description: "实收金额（整数分）" },
          { name: "reversed_cents", type: "integer", description: "退款金额（整数分）" }
        ],
        grain: "一行一票",
        measures: [
          {
            name: "net_sales",
            expression: explicitNet,
            description: "净销售额，实收减退款后的净额，由分换算为元",
            unit: "元"
          }
        ],
        definition:
          "票据流水表一行一票，invoice_id 为票据号；received_cents 为实收、reversed_cents 为退款，均为整数分。净销售额=（实收总额减退款总额）/100（单位：元）。",
        source: "财务口径 v2"
      }
    });

    expect(result.status).toBe("ready");
    expect(codes(result)).toEqual([]);
    expect(measureNames(result)).toEqual(["net_sales", "row_count"]);
    expect(measureExpr(result, "net_sales")).toBe(explicitNet);
  });

  it("通用正控：中文减法无括号与“单位为元”说明同样去重并保留原式", () => {
    const explicitNet = "(sum(received_cents) - sum(reversed_cents)) / 100";
    const result = executeAuthoring({
      intent: "create",
      target: { kind: "semantic", connection_id: "shop", schema: "sales", table: "invoices" },
      materials: {
        columns: [
          { name: "invoice_id", type: "string", description: "票据号" },
          { name: "received_cents", type: "integer", description: "实收金额（整数分）" },
          { name: "reversed_cents", type: "integer", description: "退款金额（整数分）" }
        ],
        grain: "一行一票",
        measures: [
          {
            name: "net_sales",
            expression: explicitNet,
            description: "净销售额，实收减退款后的净额，由分换算为元",
            unit: "元"
          }
        ],
        definition: "净销售额=实收总额减退款总额，单位为元。",
        source: "财务口径 v2"
      }
    });

    expect(result.status).toBe("ready");
    expect(codes(result)).toEqual([]);
    expect(measureNames(result)).toEqual(["net_sales", "row_count"]);
    expect(measureExpr(result, "net_sales")).toBe(explicitNet);
  });

  it("通用负控：definition 公式与显式净额口径冲突时阻断且不生成派生度量", () => {
    const explicitNet = "(sum(received_cents) - sum(reversed_cents)) / 100";
    const result = executeAuthoring({
      intent: "create",
      target: { kind: "semantic", connection_id: "shop", schema: "sales", table: "invoices" },
      materials: {
        columns: [
          { name: "invoice_id", type: "string", description: "票据号" },
          { name: "received_cents", type: "integer", description: "实收金额（整数分）" },
          { name: "reversed_cents", type: "integer", description: "退款金额（整数分）" }
        ],
        grain: "一行一票",
        measures: [
          {
            name: "net_sales",
            expression: explicitNet,
            description: "净销售额，实收减退款后的净额，由分换算为元",
            unit: "元"
          }
        ],
        definition: "净销售额=退款总额/100，单位为元。",
        source: "财务口径 v2"
      }
    });

    expect(result.status).toBe("needs_input");
    expect(codes(result)).toContain("MISSING_FIELD");
    expect(result.next_step.missing).toContain("metric:净销售额");
    expect(measureNames(result)).toEqual(["net_sales", "row_count"]);
    expect(measureExpr(result, "net_sales")).toBe(explicitNet);
  });

  it("通用负控：definition 与结构化指标同名同公式去重，同名异公式阻断", () => {
    const columns = [
      { name: "receipt_id", type: "string", description: "票号" },
      { name: "gross_fen", type: "integer", description: "实收金额(整数分)" },
      { name: "returned_fen", type: "integer", description: "退款金额(整数分)" }
    ];
    const target = { kind: "semantic", connection_id: "shop", schema: "sales", table: "receipts" };
    const base = {
      columns,
      grain: "一行一票",
      measures: [
        {
          name: "sales_amount",
          expression: "(sum(gross_fen) - sum(returned_fen)) / 100",
          description: "销售额，扣除退款后的净额，由分换算为元",
          unit: "元"
        }
      ],
      source: "用户提供的业务口径"
    };
    const equivalent = executeAuthoring({
      intent: "create",
      target,
      materials: { ...base, definition: "sales_amount=(实收合计-退款合计)/100，单位为元。" }
    });
    expect(equivalent.status).toBe("ready");
    expect(codes(equivalent)).toEqual([]);
    expect(measureNames(equivalent)).toEqual(["sales_amount", "row_count"]);
    expect(measureExpr(equivalent, "sales_amount")).toBe(
      "(sum(gross_fen) - sum(returned_fen)) / 100"
    );

    const conflicting = executeAuthoring({
      intent: "create",
      target,
      materials: { ...base, definition: "sales_amount=退款合计/100，单位为元。" }
    });
    expect(conflicting.status).toBe("needs_input");
    expect(codes(conflicting)).toContain("MISSING_FIELD");
    expect(measureNames(conflicting)).toEqual(["sales_amount", "row_count"]);
    expect(measureExpr(conflicting, "sales_amount")).toBe(
      "(sum(gross_fen) - sum(returned_fen)) / 100"
    );
  });
});

describe("解释性分母说明不生成多余度量（REQ-0375 实测缺陷回归）", () => {
  const target = {
    kind: "semantic",
    connection_id: "shop",
    schema: "sales",
    table: "orders"
  };
  const columns = [
    { name: "order_id", type: "string", description: "订单号" },
    { name: "paid_cents", type: "integer", description: "实收金额（整数分）" },
    { name: "refund_cents", type: "integer", description: "退款金额（整数分）" }
  ];
  const explicitSalesExpr = "sum(paid_cents) / 100.0";
  const explicitRefundExpr = "sum(refund_cents) / NULLIF(sum(paid_cents), 0)";

  function measureNames(result: ReturnType<typeof executeAuthoring>): string[] {
    const doc = parseYaml(result.candidate!) as { measures: Array<{ name: string; expr: string }> };
    return doc.measures.map((item) => item.name);
  }

  function measureExpr(result: ReturnType<typeof executeAuthoring>, name: string): string | undefined {
    const doc = parseYaml(result.candidate!) as { measures: Array<{ name: string; expr: string }> };
    return doc.measures.find((item) => item.name === name)?.expr;
  }

  it.each([
    [
      "无结构化 denominator",
      {
        name: "refund_rate",
        expression: explicitRefundExpr,
        description: "退款率，退款分汇总除以实收分汇总，分母为零返回空值",
        unit: "比率"
      },
      "退款率分母为实收分汇总，分母为零时返回空值。"
    ],
    [
      "含结构化 denominator",
      {
        name: "refund_rate",
        expression: explicitRefundExpr,
        description: "退款率，退款分汇总除以实收分汇总，分母为零返回空值",
        unit: "比率",
        denominator: "sum(paid_cents)"
      },
      "退款率分母为实收分汇总 sum(paid_cents)，分母为零时返回空值。"
    ]
  ])("完整公式后的分母说明不派生多余度量（%s）", (_, refundMetric, note) => {
    const result = executeAuthoring({
      intent: "create",
      target,
      materials: {
        columns,
        grain: "一行一单",
        measures: [
          { name: "sales_amount", expression: explicitSalesExpr, description: "销售额，实收分汇总除以100", unit: "元" },
          refundMetric
        ],
        definition:
          "在 sales.orders 订单表上按一行一单粒度，基于实收分 paid_cents、退款分 refund_cents 汇总计算销售额与退款率；" +
          note,
        source: "用户提供的业务口径"
      }
    });

    expect(result.status).toBe("ready");
    expect(codes(result)).toEqual([]);
    expect(measureNames(result)).toEqual(["sales_amount", "refund_rate", "row_count"]);
    expect(measureExpr(result, "refund_rate")).toBe(explicitRefundExpr);
    expect(measureExpr(result, "sales_amount")).toBe(explicitSalesExpr);
  });

  it("通用正控：不同业务名与列名同样不派生分母度量", () => {
    const result = executeAuthoring({
      intent: "create",
      target: { kind: "semantic", connection_id: "shop", schema: "sales", table: "invoices" },
      materials: {
        columns: [
          { name: "invoice_id", type: "string", description: "票据号" },
          { name: "received_cents", type: "integer", description: "实收金额（整数分）" },
          { name: "reversed_cents", type: "integer", description: "退款金额（整数分）" }
        ],
        grain: "一行一票",
        measures: [
          {
            name: "return_ratio",
            expression: "sum(reversed_cents) / NULLIF(sum(received_cents), 0)",
            description: "退货比，退款项汇总除以实收款汇总，分母为零返回空值"
          }
        ],
        definition:
          "在 sales.invoices 表按一行一票粒度计算退货比；退货比分母为实收款汇总，分母为零时返回空值。",
        source: "财务口径 v2"
      }
    });

    expect(result.status).toBe("ready");
    expect(codes(result)).toEqual([]);
    expect(measureNames(result)).toEqual(["return_ratio", "row_count"]);
    expect(measureExpr(result, "return_ratio")).toBe(
      "sum(reversed_cents) / NULLIF(sum(received_cents), 0)"
    );
  });

  it("通用正控：definition 文本指标后的分母说明不重复生成度量", () => {
    const result = executeAuthoring({
      intent: "create",
      target: { kind: "semantic", connection_id: "shop", schema: "sales", table: "invoices" },
      materials: {
        columns: [
          { name: "invoice_id", type: "string", description: "票据号" },
          { name: "received_cents", type: "integer", description: "实收金额（整数分）" },
          { name: "reversed_cents", type: "integer", description: "退款金额（整数分）" }
        ],
        grain: "一行一票",
        definition:
          "退货比为退款项汇总除以实收款汇总；退货比分母为实收款汇总，分母为零时返回空值。",
        source: "财务口径 v2"
      }
    });

    expect(result.status).toBe("ready");
    expect(codes(result)).toEqual([]);
    expect(measureNames(result)).toContain("退货比");
    expect(measureNames(result)).not.toContain("退货比分母");
    expect(measureExpr(result, "退货比")).toBe(
      "sum(invoices.reversed_cents) / nullif(sum(invoices.received_cents), 0)"
    );
  });

  it("负控：占位分母说明仍判缺分母，不被吞掉", () => {
    const result = executeAuthoring({
      intent: "create",
      target,
      materials: {
        columns,
        grain: "一行一单",
        measures: [
          { name: "sales_amount", expression: explicitSalesExpr, description: "销售额，实收分汇总除以100", unit: "元" },
          {
            name: "refund_rate",
            expression: explicitRefundExpr,
            description: "退款率，退款分汇总除以实收分汇总，分母为零返回空值"
          }
        ],
        definition: "销售额与退款率均按一行一单汇总；退款率分母为待确认，分母为零时返回空值。",
        source: "用户提供的业务口径"
      }
    });

    expect(result.status).toBe("needs_input");
    expect(codes(result)).toContain("MISSING_DENOMINATOR_DEFINITION");
    expect(result.next_step.missing).toContain("denominator");
    expect(measureNames(result)).not.toContain("退款率分母");
    expect(measureExpr(result, "refund_rate")).toBe(explicitRefundExpr);
  });

  it("负控：缺失分母仍判缺分母，不被分母说明掩盖", () => {
    const result = executeAuthoring({
      intent: "create",
      target,
      materials: {
        columns,
        grain: "一行一单",
        measures: [
          { name: "sales_amount", expression: explicitSalesExpr, description: "销售额，实收分汇总除以100", unit: "元" },
          { name: "refund_rate", description: "退款率 退款分汇总" }
        ],
        definition: "销售额与退款率均按一行一单汇总；退款率分母为实收分汇总，分母为零时返回空值。",
        source: "用户提供的业务口径"
      }
    });

    expect(result.status).toBe("needs_input");
    expect(codes(result)).toContain("MISSING_DENOMINATOR_DEFINITION");
    expect(result.next_step.missing).toContain("denominator");
    expect(measureNames(result)).not.toContain("退款率分母");
    expect(measureNames(result)).not.toContain("refund_rate");
  });

  it("负控：分母说明与显式公式真实冲突仍阻断", () => {
    const result = executeAuthoring({
      intent: "create",
      target,
      materials: {
        columns,
        grain: "一行一单",
        measures: [
          { name: "sales_amount", expression: explicitSalesExpr, description: "销售额，实收分汇总除以100", unit: "元" },
          {
            name: "refund_rate",
            expression: explicitRefundExpr,
            description: "退款率，退款分汇总除以实收分汇总，分母为零返回空值"
          }
        ],
        definition: "销售额与退款率均按一行一单汇总；退款率分母为退款分汇总，分母为零时返回空值。",
        source: "用户提供的业务口径"
      }
    });

    expect(result.status).toBe("needs_input");
    expect(codes(result)).toContain("MISSING_DENOMINATOR_DEFINITION");
    expect(result.next_step.missing).toContain("denominator");
    expect(measureNames(result)).not.toContain("退款率分母");
    expect(measureExpr(result, "refund_rate")).toBe(explicitRefundExpr);
  });

  it("负控：未匹配既有指标的显式占位比率不被当作说明吞掉", () => {
    const result = executeAuthoring({
      intent: "create",
      target,
      materials: {
        columns,
        grain: "一行一单",
        measures: [
          { name: "sales_amount", expression: explicitSalesExpr, description: "销售额，实收分汇总除以100", unit: "元" },
          {
            name: "refund_rate",
            expression: explicitRefundExpr,
            description: "退款率，退款分汇总除以实收分汇总，分母为零返回空值"
          }
        ],
        definition:
          "销售额与退款率均按一行一单汇总；退款率为退款分汇总除以分母，分母待确认。",
        source: "用户提供的业务口径"
      }
    });

    expect(result.status).toBe("needs_input");
    expect(codes(result)).toContain("MISSING_DENOMINATOR_DEFINITION");
    expect(measureNames(result)).not.toContain("退款率");
  });
});
