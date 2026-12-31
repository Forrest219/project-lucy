import { describe, expect, it } from "vitest";
import { executeAuthoring } from "../authoring-engine";
import { verificationFields } from "../authoring-receipt";

const target = { kind: "semantic", connection_id: "book", schema: "ledger", table: "bills" };
const paid = "sum(bills.charged)";
const refund = "sum(bills.credited)";
const ratio = refund + " / nullif(" + paid + ", 0)";
const net = "(" + paid + " - " + refund + ") / 100";
const metrics = [
  { name: "net", expression: net, description: "实收分汇总扣除退款分汇总后除以100", unit: "元" },
  { name: "rate", expression: ratio, description: "退款分汇总除以实收分汇总，分母为零返回空值" }
];
const materials = {
  grain: "id",
  columns: ["id", "charged", "credited"].map((name, index) => ({
    name, type: "number", description: ["票号", "实收金额（分）", "退款金额（分）"][index]
  })),
  metrics
};
const good = executeAuthoring({ intent: "create", target, materials }).candidate!;
function review(candidate: string, basis: unknown = materials) {
  const result = executeAuthoring({ intent: "review", target, materials: basis, candidate });
  expect(result.candidate).toBe(candidate);
  return result;
}

describe("independent business definitions", () => {
  it("accepts an exact constant cast and same-source qualifiers", () => {
    const result = review(good.replace(net, "((sum(charged) - sum(credited))) / CAST(100 AS INTEGER)"));
    expect(result.status).toBe("ready");
    expect(result.authoring.verification).toEqual({
      structure: "passed", completeness: "passed", business_logic: "passed", evidence: "passed"
    });
    const { verification, steps } = result.authoring;
    expect(verificationFields(verification, steps, "unavailable")).toEqual({});
    expect(verificationFields(verification, [], "ready")).toEqual({});
    expect(verificationFields({ ...verification, extra: "private" }, steps, "ready")).toEqual({ verification });
  });
  it.each([
    [ratio, paid + " / nullif(" + refund + ", 0)", "METRIC_MISMATCH"],
    [net, paid + " / 100", "METRIC_MISMATCH"],
    [net, net.replace("sum", "avg"), "METRIC_MISMATCH"],
    [net, net.replace(" / 100", ""), "UNIT_MISMATCH"],
    ["退款分汇总除以实收分汇总", "实收分汇总除以退款分汇总", "METRIC_MISMATCH"],
    [net, net.replace("bills.", "elsewhere."), "UNCONFIRMED"],
    [net, "round(" + net + ", 2)", "UNCONFIRMED"]
  ])("checks %s changed to %s", (before, after, code) => {
    const changed = good.replace(before, after);
    expect(changed).not.toBe(good);
    const result = review(changed);
    expect(result.status).toBe("needs_review");
    expect(result.next_step.action).not.toBe("preview");
    expect(result.authoring.verification?.business_logic).toBe(code === "UNCONFIRMED" ? "unverified" : "failed");
    expect(result.findings).toContainEqual(expect.objectContaining({code, field: expect.stringContaining("measures.")}));
    expect(review(good).status).toBe("ready");
  });
  it("checks an explicitly requested row count without inventing a measure from unit metadata", () => {
    const basis = {
      ...materials, definition: "金额列均为整数分。",
      metrics: [...metrics, { name: "row_count", expression: "count(1)", description: "行数：表记录数" }]
    };
    expect(review(good, basis).findings).toEqual([]);
    expect(review(good, basis).status).toBe("ready");
    const missing = good.slice(0, good.indexOf("  - name: row_count"));
    expect(review(missing, basis).authoring.verification?.completeness).toBe("failed");
    expect(review(good, { ...basis, metrics: basis.metrics.slice(-1) }).status).not.toBe("ready");
  });
  it("checks requested names, including a fully removed or duplicated metric", () => {
    const missing = good.replace(/  - name: rate[\s\S]*?(?=  - name: row_count)/, "");
    const duplicate = good.replace("  - name: rate", "  - name: net");
    for (const candidate of [missing, duplicate]) {
      const result = review(candidate);
      expect(result.authoring.verification?.completeness).toBe("failed");
      expect(result.findings.map(f => f.code)).toContain("MISSING_FIELD");
    }
    expect(review(duplicate).findings.map(f => f.code)).toContain("METRIC_MISMATCH");
  });
  it("requires a separate rule, with no trust in source tags or earlier checks", () => {
    for (const basis of [{}, { source: "verified" }, { source: "direct_preview" }]) {
      const x = review(good, basis);
      expect(x.authoring.verification?.evidence).toBe("missing");
      expect(x.status).toBe("needs_review");
      expect(x.findings.map(f => f.code)).toContain("NO_RULES");
    }
    expect(review(good, {...materials, grade: "C"}).status).toBe("needs_review");
    const altered = [{...metrics[0], expression: paid + " / 100"}, metrics[1]];
    expect(review(good, {...materials, metrics: altered}).status).toBe("needs_review");
  });
  it("retains scope when a requested rule fails compilation or has no overlay destination", () => {
    const partial = review(good, { ...materials, metrics: [...metrics, { name: "pending_metric" }] });
    expect(partial.authoring.verification?.completeness).toBe("failed");
    const manifest = executeAuthoring({ intent: "create", target: {...target, kind: "manifest"}, materials });
    expect(manifest.authoring.verification?.completeness).toBe("failed");
    expect(manifest.findings.map(f => f.code)).toContain("MISSING_FIELD");
    expect(review(good, {...materials, grade: "C+"}).authoring.verification?.evidence).toBe("unconfirmed");
    const cast = review(good.replace(paid, "sum(CAST(bills.charged AS DECIMAL))"));
    expect(cast.authoring.verification?.business_logic).toBe("unverified");
  });
});
