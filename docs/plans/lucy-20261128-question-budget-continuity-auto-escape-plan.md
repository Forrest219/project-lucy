# REQ-0125 问询预算自动续窗 Plan

| 元数据 | 内容 |
|---|---|
| 配对 Spec | [lucy-20261128-question-budget-continuity-agent-context-spec.md](../specs/lucy-20261128-question-budget-continuity-agent-context-spec.md) v0.2 |
| 状态 | S5.func｜v1.1。**功能合同已收口**（[收口记录](../reviews/2026-11-28-req0125-s5-closure-record.md)）；测试台 PASS；QDS ST-03／REQ-0124 另账 |
| 授权边界 | 开发授权已获得（2026-11-28）；收口后仅允许缺陷修复／文档镜像，不开 REQ-0124 |
| 验收 | SC-BC-01–08 关闭；[`UAT-SUITE-BUDGET-CONTINUITY` PASS](../qa/uat/suites/budget-continuity/runs/2026-11-28-cursor-claude-budget-continuity.md)；单测 auto-escape＋escape 回归绿 |
| 范围 | Proxy 预算闸内联自动 continue／new_question；审计与 `_meta`；单测；UAT；回退开关 |

## 目标

让同 MCP 会话计费工具触顶后仍自动续窗成交，直到既有续档／`new_question` 上界；Agent 可不显式 `lucy_continue_question`。

## 开工前置

- 决议 D-BUDGET-CONT／案 A 已锁；demo lean 可 `demo:upgrade`；MCP-PERF Token 可用。

## 文件地图

| 文件 | 职责 |
|---|---|
| `webui/server/proxy/mcp-proxy.ts` | 预算停机分支：可续则内联逃生并重试本 call；审计键保留；`_meta.lucy.budgetAutoEscape` |
| `webui/server/proxy/question-experience.ts` | `applyBudgetAutoEscape`／`budgetAutoEscapeEnabled` |
| `webui/server/__tests__/question-budget-auto-escape.test.ts` | SC-BC-01／03／05／06 |
| `webui/server/__tests__/question-budget-escape.test.ts` | SC-BC-04／05 回退软信封（`LUCY_BUDGET_AUTO_ESCAPE=0`） |
| `webui/config/data-qa-instructions.md` | 服务端可自动续窗；Agent 仍可显式 continue |
| `docs/qa/uat/suites/budget-continuity/` | 测试台套件 |

## Tasks

### Task 1：自动续窗核心（TDD）— 已完成

1. 红／绿：连续 61 次无显式 continue → 第 61 次成交。  
2. `new_question`／`hard_budget_stop` 边界。  
3. `_meta`＋审计；`LUCY_BUDGET_AUTO_ESCAPE=0` 回退。

### Task 2：指导与回归 — 已完成

1. interactive 指引。  
2. budget／escape vitest。  
3. 同 Token 长查询脚本＋Claude Code 交叉验证。

### Task 3：UAT／收口 — 已完成

1. `UAT-SUITE-BUDGET-CONTINUITY` PASS。  
2. S5 收口记录；QDS ST-03／REQ-0124 另账；不主张可上线。

## 验收

- 单测：`question-budget-auto-escape`＋`question-budget-escape` 全绿（收口时 17 PASS）。  
- UAT 必做 R0／BC-01／02／07 PASS。  
- Spec 阶段 S5；INDEX／e2e-ledger／需求池镜像。

## 风险

- 自动续窗提高合法长会话 upstream 峰值 → D4 上界＋D6 回退补偿。  
- `claude -c` 新开 MCP session 会重置预算桶 → UAT 须单进程。  
- escape 软信封断言须在 `LUCY_BUDGET_AUTO_ESCAPE=0` 下跑，避免与案 A 默认冲突。

## 完成定义

**已满足并 S5 收口**（2026-11-28）。
