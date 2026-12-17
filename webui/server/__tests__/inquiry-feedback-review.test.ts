import { describe, expect, it } from "vitest";

import {
  buildInquiryFeedback,
  buildUpstreamInquiryFeedback,
  type InquiryFeedbackContext
} from "../proxy/inquiry-feedback";

/** 反馈文案里「可以/请重试」这类自动重试指令的粗略探测（用于否定断言）。 */
const AUTO_RETRY = /可重试|可以重试|请重试|重试同一请求|立即重试/;

describe("inquiry-feedback review pass — 分类可信度", () => {
  it("上游原因不明时归为 unknown，而不是 availability", () => {
    const feedback = buildUpstreamInquiryFeedback({ reason: "some_upstream_boom" });
    expect(feedback.category).toBe("unknown");
  });

  it("上游声称授权/认证/输入/治理时一律降级为 unknown", () => {
    for (const category of ["authorization", "authentication", "input", "governance"]) {
      const feedback = buildUpstreamInquiryFeedback({ category });
      expect(feedback.category).toBe("unknown");
      expect(feedback.userMessage).not.toMatch(/权限|凭证|口径|目录/);
    }
  });

  it("上游显式粗粒度类别 availability/unsupported 予以保留", () => {
    expect(buildUpstreamInquiryFeedback({ category: "availability" }).category).toBe("availability");
    expect(buildUpstreamInquiryFeedback({ category: "unsupported" }).category).toBe("unsupported");
  });

  it("memory_pressure 属于容量问题，不是「不支持」", () => {
    expect(buildInquiryFeedback({ origin: "local", reason: "memory_pressure" }).category).toBe("capacity");
  });

  it("source_ambiguity_gate 默认按输入问题处理，显式可信类别时才按治理处理", () => {
    expect(buildInquiryFeedback({ origin: "local", reason: "source_ambiguity_gate" }).category).toBe("input");
    expect(
      buildInquiryFeedback({ origin: "local", reason: "source_ambiguity_gate", category: "governance" }).category
    ).toBe("governance");
  });
});

describe("inquiry-feedback review pass — 动作精确匹配", () => {
  it("未知动作不推荐任何自动重试（子串包含 retry 也不算）", () => {
    const feedback = buildInquiryFeedback({
      origin: "local",
      category: "unknown",
      nextStep: { action: "retry_same_request_please" }
    });
    expect(feedback.userAction).not.toMatch(AUTO_RETRY);
    expect(feedback.userAction).toContain("失败原因尚未确认");
  });

  it("未知动作下的 budget 也不推荐重试或缩小业务范围", () => {
    const feedback = buildInquiryFeedback({
      origin: "local",
      category: "budget",
      nextStep: { action: "not_a_real_action" }
    });
    expect(feedback.userAction).not.toMatch(/请[^。]*重试/);
    expect(feedback.userAction).not.toMatch(/缩小|减少时间跨度|减少维度/);
  });

  it("hard_budget_stop 停止重试并交付已完成部分与缺口说明", () => {
    const feedback = buildInquiryFeedback({
      origin: "local",
      category: "budget",
      nextStep: { action: "hard_budget_stop", hints: ["ops_clear_scope"] }
    });
    expect(feedback.userAction).toContain("缺口");
    expect(feedback.userAction).toContain("不会自动");
    expect(feedback.userAction).not.toMatch(/请[^。]*重试/);
    expect(feedback.userAction).not.toMatch(/缩小|减少时间跨度/);
    expect(feedback.userAction).not.toContain("ops_clear_scope");
  });

  it("预算续跑动作被保留：continue 与 begin 各自可识别", () => {
    const cont = buildInquiryFeedback({
      origin: "local",
      category: "budget",
      nextStep: { action: "lucy_continue_question", mode: "continue", then: "retry_data_tool" }
    });
    expect(cont.userAction).toContain("续跑指引");
    expect(cont.userAction).toContain("继续本次问询");

    const begin = buildInquiryFeedback({
      origin: "local",
      category: "budget",
      nextStep: { action: "lucy_begin_question", then: "retry_data_tool" }
    });
    expect(begin.userAction).toContain("续跑指引");
    expect(begin.userAction).toContain("重新发起一次问询");
  });

  it("已知本地动作保留各自语义", () => {
    const concurrency = buildInquiryFeedback({
      origin: "local",
      category: "capacity",
      recovery: { action: "reduce_concurrency_and_retry" },
      nextStep: { max_inflight: 4 }
    });
    expect(concurrency.userAction).toContain("并发");
    expect(concurrency.userAction).toContain("4");

    const diagnose = buildInquiryFeedback({
      origin: "local",
      category: "unknown",
      recovery: { action: "diagnose_source", owner: "operations" }
    });
    // diagnose_source 是既有的来源诊断路径：投影诊断动作本身，不发明「必须找某个人」的要求。
    expect(diagnose.userAction).toContain("来源诊断");
    expect(diagnose.userAction).not.toMatch(AUTO_RETRY);
    expect(diagnose.userAction).not.toContain("运维负责人");

    const governance = buildInquiryFeedback({
      origin: "local",
      category: "governance",
      recovery: { action: "contact_governance" }
    });
    expect(governance.userAction).toContain("治理负责人");
  });

  it("next_step 里的 contact_governance 同样指向治理负责人", () => {
    const viaNextStep = buildInquiryFeedback({
      origin: "local",
      category: "governance",
      nextStep: { action: "contact_governance" }
    });
    expect(viaNextStep.userAction).toContain("治理负责人");
  });
});

describe("inquiry-feedback review pass — retryable 与恢复动作的一致性", () => {
  it("retryable=true + handoff 是合法组合：先修复再重试，不退回保守文案", () => {
    const feedback = buildInquiryFeedback({
      origin: "local",
      category: "availability",
      retryable: true,
      recovery: { action: "handoff", owner: "operations" }
    });
    expect(feedback.userAction).not.toContain("需核对");
    expect(feedback.userAction).toContain("运维负责人");
    expect(feedback.userAction).toMatch(/重试/);
  });

  it("retryable=false + retry_same_request 是冲突：给出不含立即重试的保守文案", () => {
    const feedback = buildInquiryFeedback({
      origin: "local",
      category: "availability",
      retryable: false,
      recovery: { action: "retry_same_request" }
    });
    expect(feedback.userAction).not.toMatch(AUTO_RETRY);
    expect(feedback.userAction).toContain("负责人员");
  });

  it("retryable=false + 下一步立即重试同样是冲突", () => {
    const feedback = buildInquiryFeedback({
      origin: "local",
      category: "availability",
      retryable: false,
      nextStep: { action: "retry_same_request" }
    });
    expect(feedback.userAction).not.toMatch(AUTO_RETRY);
  });

  it("retryable=false 不会否定合法的 fix_input 修正建议", () => {
    const feedback = buildInquiryFeedback({
      origin: "local",
      category: "input",
      retryable: false,
      recovery: { action: "fix_input" }
    });
    expect(feedback.userAction).toContain("修正");
    expect(feedback.userAction).not.toContain("需核对");
  });

  it("recovery 与 next_step 指向不同动作时保持保守", () => {
    const feedback = buildInquiryFeedback({
      origin: "local",
      category: "input",
      recovery: { action: "fix_input" },
      nextStep: { action: "retry_same_request" }
    });
    expect(feedback.userAction).not.toMatch(AUTO_RETRY);
  });
});

describe("inquiry-feedback review pass — executionStatus=unknown", () => {
  it("在影响里披露执行结果未确认，同时保留权威恢复动作", () => {
    const feedback = buildInquiryFeedback({
      origin: "local",
      category: "availability",
      recovery: { action: "handoff", owner: "operations", executionStatus: "unknown" }
    });
    expect(feedback.impact).toContain("尚未确认");
    expect(feedback.impact).not.toMatch(/成功|失败|未执行|未开始/);
    expect(feedback.userAction).toContain("运维负责人");
  });

  it("unknown + retry_same_request 是允许的有界同请求重试，不强制人工确认", () => {
    const feedback = buildInquiryFeedback({
      origin: "local",
      category: "availability",
      recovery: { action: "retry_same_request", executionStatus: "unknown" }
    });
    expect(feedback.userAction).toContain("同一请求");
    expect(feedback.userAction).not.toContain("需核对");
    expect(feedback.impact).toContain("尚未确认");
  });

  it("unknown + fix_input 仍然给出修正建议", () => {
    const feedback = buildInquiryFeedback({
      origin: "local",
      category: "input",
      recovery: { action: "fix_input", executionStatus: "unknown" }
    });
    expect(feedback.userAction).toContain("修正");
  });
});

describe("inquiry-feedback review pass — 文案边界", () => {
  it("影响只描述本次问询/受影响部分，不声称整个业务问题没有数据", () => {
    for (const category of ["authentication", "authorization", "input", "governance", "availability"]) {
      const feedback = buildInquiryFeedback({ origin: "local", category });
      expect(feedback.impact).not.toMatch(/整个问题|全量|所有数据/);
      expect(feedback.impact).not.toMatch(/没有返回可用的数据结果/);
    }
  });

  it("授权类不泄露隐私理由，也不声称目标对象存在", () => {
    const feedback = buildInquiryFeedback({ origin: "local", category: "authorization" });
    expect(feedback.impact).not.toMatch(/泄露|授权对象|该对象/);
    expect(feedback.userMessage).not.toContain("对象");
  });

  it("认证类要求通过既有入口确认凭证配置，不承诺新的凭证流程", () => {
    const feedback = buildInquiryFeedback({ origin: "local", category: "authentication" });
    expect(feedback.userAction).toContain("既有");
    expect(feedback.userAction).toContain("凭证");
    expect(feedback.userAction).not.toMatch(/重新注册|创建账号|申请新凭证/);
  });

  it("治理类指向治理负责人确认配置，不建议反复重试", () => {
    const feedback = buildInquiryFeedback({ origin: "local", category: "governance" });
    expect(feedback.userAction).toContain("治理负责人");
    expect(feedback.userAction).not.toMatch(/稍后重试/);
  });

  it("未知类说明根因未确认并让运维查看既有追踪记录", () => {
    const feedback = buildInquiryFeedback({ origin: "local", reason: "totally_unmapped_reason" });
    expect(feedback.category).toBe("unknown");
    expect(feedback.userAction).toContain("失败原因尚未确认");
    expect(feedback.userAction).toContain("追踪");
    expect(feedback.userAction).not.toMatch(/请稍后重试/);
  });
});

describe("inquiry-feedback review pass — 动态字段清洗与不可变性", () => {
  it("重试等待时间被清洗并在允许重试时被采纳", () => {
    const feedback = buildInquiryFeedback({
      origin: "local",
      category: "availability",
      retryAfterMs: 3000,
      recovery: { action: "retry_same_request" }
    });
    expect(feedback.userAction).toContain("3 秒");
  });

  it("越界的重试等待时间被丢弃", () => {
    const feedback = buildInquiryFeedback({
      origin: "local",
      category: "availability",
      retryAfterMs: 999_999_999,
      recovery: { action: "retry_same_request" }
    });
    expect(feedback.userAction).not.toMatch(/999999999|999999 秒/);
  });

  it("越界的并发上限被丢弃", () => {
    const feedback = buildInquiryFeedback({
      origin: "local",
      category: "capacity",
      recovery: { action: "reduce_concurrency_and_retry" },
      nextStep: { max_inflight: 100000 }
    });
    expect(feedback.userAction).not.toContain("100000");
  });

  it("只有安全的追踪编号与 owner 枚举进入文案", () => {
    const safe = buildInquiryFeedback({
      origin: "local",
      category: "unknown",
      traceId: "trace-01.A:b",
      recovery: { action: "handoff", owner: "operations" }
    });
    expect(safe.traceId).toBe("trace-01.A:b");
    expect(safe.userAction).toContain("trace-01.A:b");

    const unsafe = buildInquiryFeedback({
      origin: "local",
      category: "unknown",
      traceId: "bad id; rm -rf /",
      recovery: { action: "handoff", owner: "root" }
    });
    expect(unsafe.traceId).toBeUndefined();
    expect(unsafe.userAction).not.toContain("rm -rf");
    expect(unsafe.userAction).not.toContain("root");
  });

  it("既有恢复输入不被修改（纯投影）", () => {
    const context: InquiryFeedbackContext = {
      origin: "local",
      category: "budget",
      retryable: true,
      recovery: { action: "handoff", owner: "operations", executionStatus: "unknown" },
      nextStep: { action: "hard_budget_stop", hints: ["ops_clear_scope"], max_inflight: 4 }
    };
    const snapshot = JSON.parse(JSON.stringify(context));
    buildInquiryFeedback(context);
    expect(context).toEqual(snapshot);
  });
});
