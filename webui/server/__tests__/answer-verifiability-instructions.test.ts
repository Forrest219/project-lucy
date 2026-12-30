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
  });
});

it("REQ-0356 SC-02: 缺关系、多候选或权限无法确认时不点名替代字段，保留唯一替代正控", async () => {
  const md = await readFile(path.join(process.cwd(), "config", "data-qa-instructions.md"), "utf8");
  const rule = ANSWER_VERIFIABILITY_INSTRUCTION_LINES.find(line => line.includes("普通零行先核对"));
  expect(rule).toBeDefined();
  expect(rule).toContain("明确唯一指向可见可筛选的替代列时才建议换列");
  expect(rule).toContain("缺关系、多个候选或当前权限无法确认时，只提示核对已用字段与输入用途");
  expect(rule).toContain("不在建议中点名或列举其他字段");
  expect(rule).toContain("不自动改查");
  expect(rule).toContain("不自动换列");
  expect(rule).toContain("未列时段");
  expect(md).toContain(rule);
});
