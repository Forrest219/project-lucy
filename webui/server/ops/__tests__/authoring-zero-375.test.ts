/**
 * REQ-0375 — 零分母保护回归。
 *
 * 材料明确宣称零分母返回空值时：
 * - 生成阶段仅为简单 sum(a)/sum(b)（含英文/带前缀列）补 nullif，并用保护后的公式去重；
 * - 复杂公式不改写；
 * - 直接预览不改写候选，宣称零分母空值却仅裸除的候选报现有 UNCONFIRMED，不得 ready。
 */
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { executeAuthoring, type AuthorInput } from "../authoring-engine";

const TARGET = {
  kind: "semantic",
  connection_id: "billing",
  schema: "ledger",
  table: "payments"
};

function measures(result: ReturnType<typeof executeAuthoring>): Record<string, any>[] {
  return (parseYaml(result.candidate!) as Record<string, any>).measures as Record<string, any>[];
}

describe("零分母保护：生成阶段", () => {
  it("明确零分母返回空值的简单 sum/sum 补 nullif，并与同义 definition 去重", () => {
    const result = executeAuthoring({
      intent: "create",
      target: TARGET,
      materials: {
        grain: "一行一单",
        columns: [
          { name: "payment_id", type: "integer", description: "支付单编号" },
          { name: "discount_cents", type: "integer", description: "折扣金额（整数分）" },
          { name: "charged_cents", type: "integer", description: "应付金额（整数分）" }
        ],
        measures: [
          {
            name: "discount_rate",
            expression: "sum(discount_cents) / sum(charged_cents)",
            description: "折扣率，折扣分汇总除以应付分汇总，分母为零返回空值",
            unit: "比率",
            denominator: "sum(charged_cents)"
          }
        ],
        definition: "折扣率 = 折扣分汇总 / 应付分汇总，应付分汇总为零时返回空值。",
        source: "财务口径"
      }
    });

    expect(result.status).toBe("ready");
    expect(result.findings).toEqual([]);
    const list = measures(result);
    const ratios = list.filter((item) => /(rate|率)/iu.test(String(item.name)));
    expect(ratios).toHaveLength(1);
    expect(ratios[0].name).toBe("discount_rate");
    expect(ratios[0].expr).toBe(
      "sum(discount_cents) / nullif(sum(charged_cents), 0)"
    );
    expect(list.some((item) => item.name === "折扣率")).toBe(false);
  });

  it("英文列名与带前缀列的 SUM/SUM 同样补 nullif", () => {
    const result = executeAuthoring({
      intent: "create",
      target: {
        kind: "semantic",
        connection_id: "billing",
        schema: "ledger",
        table: "fees"
      },
      materials: {
        grain: "one row per fee",
        columns: [
          { name: "fee_id", type: "integer", description: "Unique fee row identifier" },
          { name: "charge_cents", type: "integer", description: "Charge amount in cents" },
          { name: "invoice_cents", type: "integer", description: "Invoiced amount in cents" }
        ],
        measures: [
          {
            name: "fee_ratio",
            expression: "SUM(f.charge_cents) / SUM(f.invoice_cents)",
            description: "Fee ratio; zero denominator returns null.",
            unit: "ratio"
          }
        ],
        source: "finance glossary"
      }
    });

    // The qualifier f has no approved mapping to fees. Keep the guard, but do not assert provenance.
    expect(result.status).toBe("needs_review");
    expect(result.authoring.verification?.business_logic).toBe("unverified");
    const ratio = measures(result).find((item) => item.name === "fee_ratio");
    expect(ratio?.expr).toBe(
      "sum(f.charge_cents) / nullif(sum(f.invoice_cents), 0)"
    );
  });

  it("复杂公式不改写，但宣称零分母空值却无保护仍报 UNCONFIRMED", () => {
    const complex = "(sum(discount_cents) - sum(charged_cents)) / sum(charged_cents)";
    const result = executeAuthoring({
      intent: "create",
      target: TARGET,
      materials: {
        grain: "一行一单",
        columns: [
          { name: "payment_id", type: "integer", description: "支付单编号" },
          { name: "discount_cents", type: "integer", description: "折扣金额（整数分）" },
          { name: "charged_cents", type: "integer", description: "应付金额（整数分）" }
        ],
        measures: [
          {
            name: "net_ratio",
            expression: complex,
            description: "净额比率，分母为零返回空值",
            unit: "比率",
            denominator: "sum(charged_cents)"
          }
        ],
        source: "财务口径"
      }
    });

    const metric = measures(result).find((item) => item.name === "net_ratio");
    expect(metric?.expr).toBe(complex);
    expect(result.findings.some((finding) => finding.code === "UNCONFIRMED")).toBe(true);
    expect(result.status).not.toBe("ready");
  });
});

describe("零分母保护：直接预览", () => {
  const materials = {
    source: "direct_preview",
    connection_id: "billing",
    schema: "ledger",
    table: "shipments"
  };

  function candidate(rawExpr: string, description: string): string {
    return [
      "name: shipments",
      "table: ledger.shipments",
      "columns:",
      "  - name: shipment_id",
      "    type: number",
      "    descriptions: { db: 运单编号, ai: 运单编号 }",
      "  - name: picked",
      "    type: number",
      "    descriptions: { db: 拣货件数, ai: 拣货件数 }",
      "  - name: requested",
      "    type: number",
      "    descriptions: { db: 申请件数, ai: 申请件数 }",
      "grain: [shipment_id]",
      "measures:",
      "  - name: pick_ratio",
      `    expr: ${rawExpr}`,
      `    description: ${description}`,
      "  - name: row_count",
      "    expr: count(1)",
      "    description: 行数：表记录数（count(1)），不是业务对象去重数。"
    ].join("\n") + "\n";
  }

  const CLAIM = "拣货率：拣货件数汇总除以申请件数汇总，分母为零返回空值。";

  it("宣称零分母空值但仅裸除的候选报 UNCONFIRMED 且原字节不改写", () => {
    const text = candidate("sum(shipments.picked) / sum(shipments.requested)", CLAIM);
    const input: AuthorInput = {
      intent: "review",
      target: TARGET,
      materials,
      candidate: text,
      preview: true
    };
    const result = executeAuthoring(input);

    expect(result.candidate).toBe(text);
    expect(result.findings.some((f) => f.code === "CANDIDATE_REWRITE_FORBIDDEN")).toBe(false);
    const unconfirmed = result.findings.filter((f) => f.code === "UNCONFIRMED");
    expect(unconfirmed).toHaveLength(1);
    expect(unconfirmed[0]).toMatchObject({
      code: "UNCONFIRMED",
      severity: "warning",
      item: "pick_ratio",
      field: "measures.pick_ratio.expr",
      rule_id: "semantic_review.zero_denominator_note"
    });
    expect(result.status).not.toBe("ready");
    expect(result.status).toBe("needs_review");
  });

  it("已有 nullif 保护时仅缺独立依据", () => {
    const text = candidate(
      "sum(shipments.picked) / nullif(sum(shipments.requested), 0)",
      CLAIM
    );
    const result = executeAuthoring({
      intent: "review",
      target: TARGET,
      materials,
      candidate: text,
      preview: true
    });

    expect(result.candidate).toBe(text);
    expect(result.findings.map(f => f.code)).toEqual(["NO_RULES"]);
    expect(result.status).toBe("needs_review");
  });
});
