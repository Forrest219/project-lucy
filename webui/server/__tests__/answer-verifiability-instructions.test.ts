/**
 * P0-4／SC-08 — 动态 instructions 与 fallback 同步：须引用可核对块、不得隐藏。
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ANSWER_VERIFIABILITY_INSTRUCTION_LINES } from "../proxy/answer-verifiability.js";

describe("answer-verifiability instructions（SC-08）", () => {
  it("动态条款要求引用且禁止隐藏", () => {
    const joined = ANSWER_VERIFIABILITY_INSTRUCTION_LINES.join("\n");
    expect(joined).toContain("answer_verifiability");
    expect(joined).toMatch(/MUST surface|cite or restate/i);
    expect(joined).toMatch(/Do not hide|omit|strip/i);
    expect(joined).toContain("not_checked");
    expect(joined.toLowerCase()).not.toContain("hide answer_verifiability from the user");
  });

  it("fallback md 与动态条款语义对齐", async () => {
    const md = await readFile(path.join(process.cwd(), "config", "data-qa-instructions.md"), "utf8");
    const dynamic = ANSWER_VERIFIABILITY_INSTRUCTION_LINES.join("\n");
    expect(md).toContain("answer_verifiability");
    expect(md).toContain("不得隐藏、省略或剥离");
    expect(md).toContain("复述／引用");
    expect(dynamic).toContain("answer_verifiability");
    expect(md).toContain("not_checked");
    expect(dynamic).toContain("not_checked");
    for (const phrase of ["已确认是简称", "禁止逐列试探", "未列时段"]) {
      expect(md).toContain(phrase);
      expect(dynamic).toContain(phrase);
    }
  });
});

it("keeps coverage, candidate identity and empty-result guidance on both delivery paths", async () => {
  const md = await readFile(path.join(process.cwd(), "config", "data-qa-instructions.md"), "utf8");
  for (const phrase of ["同一可见行", "改写前的去值摘要", "COUNT(可空列)", "同一行可见编码", "短页不证明唯一", "不自动换列"]) {
    const line = ANSWER_VERIFIABILITY_INSTRUCTION_LINES.find(line => line.includes(phrase));
    expect(line).toBeDefined();
    expect(md).toContain(line);
  }
});

it("REQ-0358: gives the host the same coverage boundaries on dynamic and fallback paths", async () => {
  const md = await readFile(path.join(process.cwd(), "config", "data-qa-instructions.md"), "utf8");
  for (const phrase of [
    "同一可见行",
    "精确合取",
    "改写前的去值摘要",
    "COUNT(可空列)",
    "未取全",
    "未核对时段",
    "先对照原题与返回行的完整版本名",
    "明确原目标尚未证实",
    "不得先肯定原版",
    "完整版本名精确匹配时可确认目标版本",
    "日内时段未知不能推断全天无限制",
    "用户陈述",
    "行数未知",
    "不推断用户数字的来历",
    "日粒度记录不能排除日内例外",
    "其他条件也吻合就直接回答",
    "即使用户指定了过滤，过滤命中也不等于所问目标",
    "首句先明确原目标尚未证实",
    "随后可另列实际命中的完整名称和数值",
    "单行聚合不证明底层只有一条记录或一个取值"
  ]) {
    const rule = ANSWER_VERIFIABILITY_INSTRUCTION_LINES.find(line => line.includes(phrase));
    expect(rule, phrase).toBeDefined();
    expect(md).toContain(rule);
  }
});

it("REQ-0356 SC-02: 缺关系、多候选或权限无法确认时不点名替代字段，保留唯一替代正控", async () => {
  const md = await readFile(path.join(process.cwd(), "config", "data-qa-instructions.md"), "utf8");
  const rule = ANSWER_VERIFIABILITY_INSTRUCTION_LINES.find(line => line.includes("普通零行先核对"));
  expect(rule).toBeDefined();
  expect(rule).toContain("明确唯一指向可见可筛选的替代列时才建议换列");
  expect(rule).toContain("缺关系、多个候选或当前权限无法确认时，只提示核对已用字段与输入用途");
  expect(rule).toContain("不在建议中点名或列举其他字段");
  expect(rule).toContain("不自动改查");
  expect(md).toContain(rule);
});

it("REQ-0359 SC-05: 找值来源或字段有歧义时先最小澄清，两端规则同步", async () => {
  const md = await readFile(path.join(process.cwd(), "config", "data-qa-instructions.md"), "utf8");
  const rule = ANSWER_VERIFIABILITY_INSTRUCTION_LINES.find(line => line.includes("找值时先确认来源和字段"));
  expect(rule).toMatch(/可读目录和定义.*仍有歧义.*先澄清.*不发数据查询.*明确时.*直接按原条件查询/);
  expect(md).toContain(rule);
});
