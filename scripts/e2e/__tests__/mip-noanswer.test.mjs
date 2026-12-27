/**
 * Unit tests for explicit non-answer classification in the demo-business
 * final-answer checker. Covers the real failed-query refusal text and ensures
 * an earlier failure followed by a recovered answer is judged normally.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { checkAnswer, isExplicitNonAnswer } from "../lib/mip-demo-answer.mjs";
import { buildAgentTruth } from "../lib/mcp-inquiry-performance-agent-oracle.mjs";
import { loadDemoReference } from "../lib/mcp-inquiry-performance-demo-oracle.mjs";

const truth = buildAgentTruth(loadDemoReference());
const money = (v) => `$${Number(v).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
const DISPLAY = { east: "East", "central south": "Central South", northeast: "Northeast", southwest: "Southwest" };
const table = (headers, rows) =>
  [`| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
const REGION_ROWS = truth.regions.filter((r) => r.month === "2025-11");

const REAL_NON_ANSWER =
  "暂时无法给出各区域的销售额和区域负责人：本次数据查询未能成功执行。已确认 is_deleted = 0。但查询结果均未返回，因此没有可用的销售数据，不能编造数值。";

describe("explicit non-answer detection", () => {
  test("classifies the real failed-query non-answer, ignoring technical flag numbers", () => {
    assert.equal(isExplicitNonAnswer(REAL_NON_ANSWER), true);
    assert.deepEqual(checkAnswer(1, REAL_NON_ANSWER, "region", truth), { status: "wrong", reason: "explicit_non_answer" });
  });

  test("covers refusal, failed execution, missing data, and no-fabrication wording", () => {
    for (const text of [
      "暂时无法给出各区域的销售额。",
      "本次数据查询未能成功执行。",
      "查询结果均未返回。",
      "没有可用的销售数据。",
      "不能编造数值。"
    ]) {
      assert.equal(isExplicitNonAnswer(text), true, text);
    }
  });

  test("keeps other non-answer contracts", () => {
    assert.equal(isExplicitNonAnswer("抱歉，无法查询该月份的数据。"), true);
    assert.equal(isExplicitNonAnswer("没有找到相关数据"), true);
    assert.equal(isExplicitNonAnswer(money(truth.months["2025-11"].total_sales)), false);
  });
});

describe("recovered answers after an earlier failure", () => {
  test("a failure sentence followed by a real regional answer is not a non-answer", () => {
    const rows = REGION_ROWS.map((r) => [DISPLAY[r.region], money(r.total_sales)]);
    const answer = `上次数据查询未能成功执行，但重试后已恢复：\n${table(["区域", "销售额"], rows)}`;
    assert.equal(isExplicitNonAnswer(answer), false);
    assert.deepEqual(checkAnswer(1, answer, "region", truth), { status: "ok", reason: "answer_ok" });
  });

  test("a failure sentence followed by an answer value is judged normally, including wrong values", () => {
    const nov = truth.months["2025-11"].total_sales;
    const good = `之前暂时无法给出结果，现已恢复，2025 年 11 月销售额为 ${money(nov)}。`;
    assert.equal(isExplicitNonAnswer(good), false);
    assert.equal(checkAnswer(0, good, "mom", truth).status, "ok");
    const bad = `之前暂时无法给出结果，2025 年 11 月销售额为 ${money(nov + 1)}。`;
    assert.equal(isExplicitNonAnswer(bad), false);
    const res = checkAnswer(0, bad, "mom", truth);
    assert.equal(res.status, "wrong");
    assert.equal(res.reason, "answer_value_mismatch");
  });
});
