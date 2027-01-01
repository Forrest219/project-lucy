/**
 * REQ-0375 SC-03 — 单位确定性漏报回归。
 *
 * 直接预览路径只提供候选 YAML（materials 无 columns/metrics），复核仍需依据：
 * - 列释义声明来源单位为“分”
 * - 度量描述声明输出为“元”或要求“除以 100 / 分转元”
 * 识别表达式漏掉换算的 UNIT_MISMATCH；/ 100、/ 100.0 与分/分量纲的比率保持合法。
 */
import { describe, expect, it } from "vitest";
import { executeAuthoring, type AuthorInput } from "../authoring-engine";

const ORDERS_TARGET = {
  kind: "semantic",
  connection_id: "shop",
  schema: "sales",
  table: "orders"
};

const DIRECT_PREVIEW_MATERIALS = {
  source: "direct_preview",
  connection_id: "shop",
  schema: "sales",
  table: "orders"
};

function ordersCandidate(salesExpr: string, refundDescription: string): string {
  return [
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
    `    expr: ${salesExpr}`,
    "    description: 销售额：实收分汇总除以 100；单位：元。",
    "  - name: refund_rate",
    "    expr: sum(orders.refund_cents) / nullif(sum(orders.paid_cents), 0)",
    `    description: ${refundDescription}`,
    "  - name: row_count",
    "    expr: count(1)",
    "    description: 行数：表记录数（count(1)），不是业务对象去重数。"
  ].join("\n") + "\n";
}

function review(candidate: string, target = ORDERS_TARGET, materials: Record<string, unknown> = DIRECT_PREVIEW_MATERIALS) {
  const input: AuthorInput = {
    intent: "review",
    target,
    materials,
    candidate,
    preview: true
  };
  return executeAuthoring(input);
}

const DIMENSIONLESS_REFUND =
  "退款率：退款分汇总除以实收分汇总，无量纲，分母为零返回空值。";

describe("SC-03 单位核对（候选自述 + 直接预览）", () => {
  it("候选列释义为整数分且度量声明元/除以 100，表达式漏换算 → UNIT_MISMATCH", () => {
    const candidate = ordersCandidate(
      "sum(orders.paid_cents)",
      DIMENSIONLESS_REFUND
    );
    const result = review(candidate);
    expect(result.status).toBe("needs_review");
    const unitFindings = result.findings.filter((finding) => finding.code === "UNIT_MISMATCH");
    expect(unitFindings).toHaveLength(1);
    expect(unitFindings[0]).toMatchObject({
      code: "UNIT_MISMATCH",
      severity: "blocking",
      item: "sales_amount",
      field: "measures.sales_amount.expr",
      rule_id: "semantic_review.unit_mismatch"
    });
    expect(result.candidate).toBe(candidate);
    expect(result.next_step.action).toBe("fix_candidate");
  });

  it("不能把错误的小数因子当作换算，也不从评分推断币种", () => {
    const wrong = ordersCandidate("sum(orders.paid_cents) / 100.5", DIMENSIONLESS_REFUND);
    expect(review(wrong).findings.map((f) => f.code)).toContain("UNIT_MISMATCH");
    const score = ordersCandidate("sum(orders.paid_cents)", DIMENSIONLESS_REFUND)
      .replaceAll("实收金额（整数分）", "用户评分")
      .replace("销售额：实收分汇总除以 100；单位：元。", "每个积分奖励对应金额，单位：元。");
    expect(review(score).findings.map((f) => f.code)).not.toContain("UNIT_MISMATCH");
  });

  it("同一表达式按 / 100 换算 → 单位一致，口径待核", () => {
    const candidate = ordersCandidate(
      "sum(orders.paid_cents) / 100",
      DIMENSIONLESS_REFUND
    );
    const result = review(candidate);
    expect(result.status).toBe("needs_review");
    expect(result.authoring.verification?.evidence).toBe("missing");
    expect([...new Set(result.findings.map(f => f.code))]).toEqual(["NO_RULES"]);
  });

  it("同一表达式按 / 100.0 换算 → 单位一致，口径待核", () => {
    const candidate = ordersCandidate(
      "sum(orders.paid_cents) / 100.0",
      DIMENSIONLESS_REFUND
    );
    const result = review(candidate);
    expect(result.status).toBe("needs_review");
    expect(result.authoring.verification?.evidence).toBe("missing");
    expect([...new Set(result.findings.map(f => f.code))]).toEqual(["NO_RULES"]);
  });

  it("退款率分除以分无量纲 → 不报单位错误", () => {
    const candidate = ordersCandidate(
      "sum(orders.paid_cents) / 100",
      DIMENSIONLESS_REFUND
    );
    const result = review(candidate);
    expect(result.status).toBe("needs_review");
    expect(result.authoring.verification?.evidence).toBe("missing");
    expect(result.findings.some((finding) => finding.code === "UNIT_MISMATCH")).toBe(false);
  });

  it("泛化：不同表与列名、仅描述声明单位元，仍能识别漏换算", () => {
    const target = {
      kind: "semantic",
      connection_id: "shop",
      schema: "analytics",
      table: "receipts"
    };
    const materials = {
      source: "direct_preview",
      connection_id: "shop",
      schema: "analytics",
      table: "receipts"
    };
    const receiptCandidate = (netExpr: string): string =>
      [
        "name: receipts",
        "table: analytics.receipts",
        "columns:",
        "  - name: receipt_id",
        "    type: number",
        "    descriptions: { db: 票据编号, ai: 票据编号 }",
        "  - name: gross_fen",
        "    type: number",
        "    descriptions: { db: 票面金额（整数分）, ai: 票面金额（整数分） }",
        "  - name: returned_fen",
        "    type: number",
        "    descriptions: { db: 退款金额（整数分）, ai: 退款金额（整数分） }",
        "grain: [receipt_id]",
        "measures:",
        "  - name: net_sales",
        `    expr: ${netExpr}`,
        "    description: 净销售额：扣除退款后的金额，单位：元。",
        "  - name: row_count",
        "    expr: count(1)",
        "    description: 行数：表记录数（count(1)），不是业务对象去重数。"
      ].join("\n") + "\n";

    const missing = review(
      receiptCandidate("sum(receipts.gross_fen) - sum(receipts.returned_fen)"),
      target,
      materials
    );
    expect(missing.status).toBe("needs_review");
    const mismatch = missing.findings.filter((finding) => finding.code === "UNIT_MISMATCH");
    expect(mismatch).toHaveLength(1);
    expect(mismatch[0]).toMatchObject({
      item: "net_sales",
      field: "measures.net_sales.expr",
      severity: "blocking"
    });

    const converted = review(
      receiptCandidate("(sum(receipts.gross_fen) - sum(receipts.returned_fen)) / 100.0"),
      target,
      materials
    );
    expect(converted.status).toBe("needs_review");
    expect(converted.authoring.verification?.evidence).toBe("missing");
    expect([...new Set(converted.findings.map(f => f.code))]).toEqual(["NO_RULES"]);
  });
});
