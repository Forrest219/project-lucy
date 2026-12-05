# 问询预算触顶不断用：上下文归 Agent Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能设计基线／**v0.2** |
| 日期 | 2026-11-28 |
| 功能编号 / 优先级 | **REQ-0125**／**P0**（补强 P1-74／REQ-0122） |
| 阶段 | S5.func |
| 状态 | S5.func｜v0.2。**功能合同已收口**（2026-11-28，[收口记录](../reviews/2026-11-28-req0125-s5-closure-record.md)：SC-BC-01–08）。测试台 [`UAT-SUITE-BUDGET-CONTINUITY`](../qa/uat/suites/budget-continuity/suite.md)（档位 **lean**）。≠ 可上线；**≠ QDS／`UAT-SUITE-QUERY-DETAIL-STRESS` ST-03 整套 PASS**；**≠ `scale`／`target-3m` 表水位门禁**；REQ-0124 另开 |
| 收口范围 | SC-BC-01–08。UAT：**脚本臂 R0／BC-01／02＝无条件必做**；**`UAT-BC-07`（Claude Code 长会话）＝宿主有 `claude` 二进制时必做**；缺二进制＝该臂 `SKIPPED` 且跑次须明示，**不得**主张「Agent 臂已验」。SC-BC-03／05／06 以单测闭合；SC-BC-04 旁证 escape＋BA-12；不含 demo 翻 `LUCY_BUDGET_AUTO_ESCAPE=0` 敌对臂、QDS ST-03 整套复跑、REQ-0124 |
| 决议 | [2026-11-28-qds-detail-and-budget-continuity-decisions](../reviews/2026-11-28-qds-detail-and-budget-continuity-decisions.md) |
| 差评 | [2026-11-28-req0124-0125-spec-gap-evaluation](../reviews/2026-11-28-req0124-0125-spec-gap-evaluation.md) |
| 与既有 Spec | **补强** [P1-74](lucy-20261122-question-budget-mainpath-escape-spec.md)／[REQ-0122](lucy-20261126-question-budget-analyst-workflow-revision-spec.md)。**显式修订** P1-74 **D3(a)→本条 D1(a)**。不回滚 REQ-0122 默认档与静默指导 |
| 实施主体 | Lucy Proxy 问询预算闸＋审计／`_meta` 披露；默认不改 KTX |

## 闭口层级

- 层级：功能合同
- 本条承诺：同问询进程预算触顶后，合法计费工具调用在续档／重开上限内仍可**自动**继续成交；Lucy 不用次数预算代替 Agent 上下文生命周期；runaway 仍可在 `hard_budget_stop` 硬停。
- 本条出口：SC-BC-01–SC-BC-08。
- 不在本条出口：取消一切 runaway 保护；无限自动续窗；可上线；**QDS／`UAT-SUITE-QUERY-DETAIL-STRESS` ST-03 整套**；**`scale`／`target-3m` 表水位**；REQ-0124。本条不承担 QDS 压力套件门禁。
- 上线关系：本条收口不表示可上线；≠ 发布取证。

## 1. 问题

P1-74／REQ-0122 要求 Agent **显式** `lucy_continue_question` 逃生。合作 Agent（BA-12）可成交；**不调用 continue 的长会话客户端**（如 QDS 探针）在约 60 次后整段 `question_budget_exhausted` 断用。违反「连续问答主路径」与委托人决议：上下文归 Agent，触顶不得断用。

## 2. 已锁决策

| ID | 裁定 | 状态 |
|---|---|---|
| D-BUDGET-CONT | 触顶 ≠ 断用；逃生或其他手段；上下文超标／压缩由 Agent 决定 | 决议锁死 |
| **D1** | 实现选型 | **(a) 自动续窗**（委托人 2026-11-28 确认 A） |
| **D2** | 自动续窗触发点 | (a) **同一次**计费 `tools/call` 在预算闸判 `question_budget_exhausted` 且仍可续／可重开时，Proxy **内联**执行 continue 或 `mode=new_question` 后**重试本调用一次（可链式直至本轮硬停）**，再把最终结果返回客户端<br>(b) 仅对下一次新请求自动换窗 | **(a)** |
| **D3** | 与 P1-74 D3 关系 | (a) **修订**：允许 Proxy 自动续窗；仍保留显式 `lucy_continue_question`；禁止 idle 无调用清零<br>(b) 维持仅显式 | **(a)** |
| **D4** | 硬停 | (a) 续档与 `new_question` 上界用尽后仍 `hard_budget_stop`／`continuable=false` 且不再自动重试<br>(b) 永不硬停 | **(a)** |
| **D5** | 披露 | (a) 响应 `_meta.lucy.budgetAutoEscape`（或等价）记录 `applied`／`mode`／`rounds`；审计可区分自动 vs 显式<br>(b) 不披露 | **(a)** |
| **D6** | 回退 | (a) `LUCY_BUDGET_AUTO_ESCAPE=0` 回退 P1-74 显式-only<br>(b) 无回退 | **(a)** |

### 案 A 摘要

1. 预算闸即将返回 `question_budget_exhausted` 且 `continuable=true` → Proxy 内部 continue → 重试本 tool。  
2. `continuable=false` 且 `next_step` 要求 `mode=new_question` → 内部 `new_question` → 重试本 tool。  
3. `hard_budget_stop` 或续档耗尽 → 返回停机信封，**不再**自动重试。  
4. Agent 仍可显式 continue；上下文压缩策略仍归 Agent。

## 3. 验收（SC）

| ID | 场景 | 判定 |
|---|---|---|
| SC-BC-01 | 同 Token 连续 >60 次 `lucy_query`（不显式 continue）默认开启自动续窗 | 第 61+ 次仍可成交，直至续档上界 |
| SC-BC-02 | 自动续窗路径审计／`_meta` 可见 `budgetAutoEscape` | 机读可区分 |
| SC-BC-03 | 续档＋new_question 上界用尽 | 硬停；不再自动重试；非 ACL |
| SC-BC-04 | 显式 `lucy_continue_question` 回归 | 与 P1-74／REQ-0122 行为兼容 |
| SC-BC-05 | `LUCY_BUDGET_AUTO_ESCAPE=0` | 回退：第 61 次得 `question_budget_exhausted` |
| SC-BC-06 | runaway 有界 | 自动续窗不得突破既有续档／new_question 次数上界 |
| SC-BC-07 | 长会话无显式 continue（UAT-BC-07＝Claude Code；或等价探针） | steady 成功率 ≥0.95（或套件等价门）。**宿主有 `claude` 时 UAT-BC-07 必做**；缺二进制＝该臂 `SKIPPED`＋跑次披露，不得主张 Agent 臂已验。本 SC **≠** QDS ST-03 整套；**≠** `scale`／`target-3m` 表水位 |
| SC-BC-08 | 画像 | 问数方 ↑；运维方峰值 ↑ 须有续档上限补偿（本条 D4） |

## 4. 核心流程（伪代码）

```text
on billed_tools_call(args):
  decision = budget.admit(args)
  autoRounds = 0
  while decision.reason == question_budget_exhausted and auto_escape_enabled():
    if decision.continuable and decision.continueToken:
      budget.continue(decision.continueToken)  # mode=continue
      meta.budgetAutoEscape.append({mode:"continue", round: ++autoRounds})
      decision = budget.admit(args)
      continue
    if decision.next_step.mode == new_question and decision.continueToken:
      budget.continue(decision.continueToken, mode=new_question)
      meta.budgetAutoEscape.append({mode:"new_question", round: ++autoRounds})
      decision = budget.admit(args)
      continue
    break  # hard stop
  if decision.denied: return soft_envelope(decision)
  return execute_upstream(args) + attach(meta)
```

## 5. 受影响画像

| 画像 | 判定 | 补偿 |
|---|---|---|
| 问数方 | ↑ | — |
| 治理方 | ＝ | reason 仍非 ACL |
| 运维方 | ↓ | 续档上界＋D4 硬停＋D6 回退；SC-BC-06 |
| 管理层 | ＝ | ≠ 可上线 |

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.2 | 2026-11-28 | 确认案 A；锁 D1–D6；补 SC-BC-01–08；修订 P1-74 D3；实现落地＋UAT PASS → S4；同日 **S5 功能合同收口**（[收口记录](../reviews/2026-11-28-req0125-s5-closure-record.md)） |
| v0.1-draft | 2026-11-28 | 立项草案 |
