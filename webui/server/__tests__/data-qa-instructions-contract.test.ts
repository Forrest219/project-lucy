import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { QUESTION_BUDGET_MAX_BUSY_MS, QUESTION_BUDGET_MAX_CALLS } from "../proxy/question-experience";

describe("data QA fallback instructions contract", () => {
  it("contains the enterprise answerability and delivery gates", async () => {
    const text = await readFile(path.join(process.cwd(), "config", "data-qa-instructions.md"), "utf8");

    expect(text).toContain("可回答性依赖表");
    expect(text).toContain("forecast、目标值或上期实际不得替代 budget");
    expect(text).toContain("标记为 `hybrid`");
    expect(text).toContain("只能称为“实现单价”");
    expect(text).toContain("同一指纹最多做一次");
    expect(text).toContain("停止猜测名称");
    // REQ-0122 D1／D7：重查询主桶 60／900s；轻元数据独立高额度。
    // Spec 162 修订（D8 / SC-40）：口径改为「已结算数据处理时长」，不含思考时间。
    expect(text).toContain("同一问询最多 60 次**重查询**工具调用");
    expect(text).toContain("或累计 900 秒重查询数据处理时长（不含思考时间）");
    // 防漂移：md 里的数字必须等于代理实际执行的预算常量（initialize role-aware 路径同样取这两个常量）。
    expect(text).toContain(`同一问询最多 ${QUESTION_BUDGET_MAX_CALLS} 次`);
    expect(text).toContain(`累计 ${QUESTION_BUDGET_MAX_BUSY_MS / 1000} 秒`);
    expect(text).toContain("question_budget_exhausted");
    expect(text).toContain("部分可回答时仍必须回复");
    expect(text).toContain("`ok` / `no_data` / `unavailable` / `partial`");
  });

  // Spec 162 修订 / D8 / SC-40 + REQ-0122 D7 —— 指导文本按 `continuable` 分支处置，
  // 静默逃生优先；不得宽于代理预算。
  it("routes the budget stop by continuable and keeps the guidance within the proxy budget", async () => {
    const text = await readFile(path.join(process.cwd(), "config", "data-qa-instructions.md"), "utf8");

    expect(text).toContain("若 `continuable` 为 true，或 `next_step` 指向 `mode=new_question`，优先**静默**完成 `lucy_continue_question`");
    expect(text).toContain("问询预算限制，不是权限拒绝");
    // P1-74／D7：continuable=false 时按 next_step（begin／new_question／hard_budget_stop）处置。
    expect(text).toContain("若 `continuable` 为 false（续查档数用尽），按返回的结构化 `next_step` 执行");
    expect(text).toContain("只有 `next_step` 为 `hard_budget_stop`，或陷入无效循环时，才停机交付已验证的部分结果并说明缺口");
    // 协议工具不占数据额度：声明与续查本身不计次数。
    expect(text).toContain("`lucy_begin_question` 与 `lucy_continue_question`）不占这个预算");
    // 指导不得宽于代理预算：不得出现比代理更宽松的上限表述。
    expect(text).not.toContain("墙钟 120 秒");
    // 续查档数已扩到 5（非「只能继续一次」）；begin active 默认可续查 3 次。
    expect(text).toContain("默认可继续至多 5 次");
    expect(text).toContain("`begin active` 默认可续查 3 次");
    expect(text).toContain("单作用域重查询并发默认上限为 8");
  });

  // Spec 162 修订 / SC-41 —— 术语标准的三条**既有**词条按新口径修订
  // （不新增术语）：「问询预算」「关联调用数」「可继续」。
  it("revises the three budget entries in the product terminology standard", async () => {
    const standard = await readFile(
      path.join(process.cwd(), "docs", "00-product-terminology-standard.md"),
      "utf8"
    );

    // 「问询预算」：次数上限 + 数据处理时长上限，不含思考等空闲时间。
    expect(standard).toContain("同一问询的数据工具次数上限与数据处理时长上限；不含 agent 思考等空闲时间");
    // 「关联调用数」：四桶恒等式含预算终止。
    expect(standard).toContain("成功 + 拒绝 + 错误 + 预算终止 = 本列");
    // 「可继续」：可达的继续通道（不是额度是否还在）。
    expect(standard).toContain("问询预算用尽后，该调用者是否仍有一条可达的继续通道");
  });

  // WO-202610-13 T8 + P0-3：复述范围仍在 instructions；表级选表由硬门闩执行。
  it("states the restatement scope, multi-source ask-first, and tool gate", async () => {
    const text = await readFile(path.join(process.cwd(), "config", "data-qa-instructions.md"), "utf8");

    expect(text).toContain("问询范围确认／多表命中先问");
    expect(text).toContain("先复述账户、月份和产品线");
    expect(text).toContain("用户确认后再发 `lucy_query`");
    expect(text).toContain("跳过复述");
    expect(text).toContain("source_ambiguity_gate");
    expect(text).toContain("放行并披露");
    expect(text).not.toContain("代理不实现确认门闩");
  });

  // P0-4／SC-08 — fallback md 须要求引用可核对块且不得要求隐藏。
  it("requires citing answer_verifiability and forbids hiding it", async () => {
    const text = await readFile(path.join(process.cwd(), "config", "data-qa-instructions.md"), "utf8");
    expect(text).toContain("answer_verifiability");
    expect(text).toContain("必须在用户可见答复中复述／引用");
    expect(text).toContain("不得隐藏、省略或剥离");
    expect(text).toContain("not_checked");
    expect(text.toLowerCase()).not.toContain("hide answer_verifiability");
    expect(text).not.toContain("不要向用户展示可核对");
  });

  // REQ-0221 SC-08 — rowCap／分批指引须在 md 事实源（回退路径直接下发 md）。
  it("documents rowCap batching and forbids claiming completeness when mayHaveMore", async () => {
    const text = await readFile(path.join(process.cwd(), "config", "data-qa-instructions.md"), "utf8");
    expect(text).toContain("rowCap");
    expect(text).toContain("mayHaveMore");
    expect(text).toContain("不得声称结果完整");
    expect(text).toContain("batchHint");
    expect(text).toContain("从首屏重新开始");
    expect(text).toContain("跨分区汇总、去重、全局排序与 Top-N");
    expect(text).toContain("不以聚合表达式冒充明细");
    expect(text).toContain("lucy_continue_question");
  });

  // REQ-0218 D17 — 按参与度分流：begin 或 question 参数；只在采集上等价。
  it("documents participation-aware question capture and next_step budget stops", async () => {
    const text = await readFile(path.join(process.cwd(), "config", "data-qa-instructions.md"), "utf8");

    expect(text).toContain("`active` 身份仍以 `lucy_begin_question` 开题");
    expect(text).toContain("其余身份在每个新问题的第一次数据工具调用上带 `question`");
    expect(text).toContain("只在「采集原话」上等价");
    expect(text).toContain("在同一次数据工具调用上传 `followUp=true`");
    expect(text).toContain("不得仅因 `lucy_begin_question` 可见就重开预算");
    expect(text).toContain("按返回的结构化 `next_step` 执行");
  });

  // REQ-0218 §Terminology Compliance — 术语标准同批登记新概念。
  it("registers the REQ-0218 inquiry terms in the product terminology standard", async () => {
    const standard = await readFile(
      path.join(process.cwd(), "docs", "00-product-terminology-standard.md"),
      "utf8"
    );

    expect(standard).toContain("| Follow-up Inquiry | 追问 |");
    expect(standard).toContain("| Unspecified Relation | 关系未声明 |");
    expect(standard).toContain("| Access Class | 接入类别 |");
    expect(standard).toContain("| Capture Path | 采集路径 |");
  });

  // REQ-0259 D3 —— 失败反馈消费规则：SOT 须写清 `feedback` 的字段含义与优先级，
  // 并且不得因此引入强制工具调用。
  it("states the failure feedback consumption rule", async () => {
    const text = await readFile(path.join(process.cwd(), "config", "data-qa-instructions.md"), "utf8");

    expect(text).toContain("带 `feedback`");
    expect(text).toContain("`category`");
    expect(text).toContain("`userMessage`／`impact`／`userAction`");
    expect(text).toContain("不要自行猜测失败原因");
    expect(text).toContain("以后两者为准");
    // 失败解释是载荷自带的，不得要求额外工具调用。
    expect(text).not.toContain("必须调用 `lucy_explain_query`");
  });
});
