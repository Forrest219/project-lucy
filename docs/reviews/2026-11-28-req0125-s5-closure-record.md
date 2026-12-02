# REQ-0125 问询预算触顶不断用（自动续窗）—— 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-28（Asia/Shanghai） |
| Spec | [`docs/specs/lucy-20261128-question-budget-continuity-agent-context-spec.md`](../specs/lucy-20261128-question-budget-continuity-agent-context-spec.md)（收口后 **v0.2／S5**） |
| Plan | [`docs/plans/lucy-20261128-question-budget-continuity-auto-escape-plan.md`](../plans/lucy-20261128-question-budget-continuity-auto-escape-plan.md) |
| 台账号 | **REQ-0125**（补强 P1-74／REQ-0122；不入核心分母） |
| 层级 | **功能合同** |
| 结论 | **SC-BC-01–SC-BC-08 关闭**。测试台必做臂 PASS；敌对／回退／有界以单测＋既有 escape 合同旁证闭合。本条收口**不表示可上线**；**不开 REQ-0124**；**≠ QDS ST-03 整套 PASS** |
| 授权链 | 决议 D-BUDGET-CONT（2026-11-28）→ 案 A → 开发授权 → 实现落地 → [`UAT-SUITE-BUDGET-CONTINUITY` PASS](../qa/uat/suites/budget-continuity/runs/2026-11-28-cursor-claude-budget-continuity.md) → 本收口 |
| 收口候选 | 工作树含自动续窗＋审计／`_meta` 披露；demo `gitSha=00b2b04e` dirty；digest `sha256:4a19cc27…`（登记时） |

## 一、SC 关闭表

| SC | 结果 | 证据落点 |
|---|---|---|
| SC-BC-01 | 通过 | UAT-BC-01：同 session 70×`lucy_query` 无显式 continue，61+ 成交（[跑次](../qa/uat/suites/budget-continuity/runs/2026-11-28-cursor-claude-budget-continuity.md)；[smoke](../../inbox/2026-11-28-req0125-demo-auto-escape-smoke.json)）。单测同名 |
| SC-BC-02 | 通过 | UAT-BC-02：`_meta.lucy.budgetAutoEscape`＋`access_log.args_summary`（同上；验证中修 `preserveBudgetAuditArgs`） |
| SC-BC-03 | 通过 | 单测 `SC-BC-03／06`：`hard_budget_stop` 不触发 `consumeAgain`（[`inbox/req0125-s5-vitest.txt`](../../inbox/req0125-s5-vitest.txt)） |
| SC-BC-04 | 通过 | 旁证：`question-budget-escape.test.ts` 13 PASS（`LUCY_BUDGET_AUTO_ESCAPE=0` 保显式软信封）；BA-12 显式 continue 既有 PASS |
| SC-BC-05 | 通过 | 单测 SC-BC-05；demo 翻环境臂未开＝收口范围外 |
| SC-BC-06 | 通过 | 单测：续档上界 `no_credit` 后自动路径失败并停，`continuations` 仍为 5 |
| SC-BC-07 | 通过 | UAT-BC-07：Claude Code 单进程 79×query、continue／begin＝0、自动续窗审计 1 行（[VERDICT](../../inbox/req0125-claude-xcheck/VERDICT.md)） |
| SC-BC-08 | 通过 | Spec §5 画像表：问数方 ↑；运维方 ↓＋D4／D6 补偿 |

## 二、测试台

| 项 | 状态 |
|---|---|
| `UAT-SUITE-BUDGET-CONTINUITY` | **PASS**（必做 R0／BC-01／02／07） |
| 可选 BC-03／05-live／06 | NOT RUN（由单测闭合合同；demo 敌对臂不挡本条） |

## 三、状态与镜像

- Spec／Plan／需求池／`e2e-ledger`／INDEX 注记：**S4→S5**。
- 收口范围见 Spec「收口范围」行。

## 四、边界

- **≠ 可上线**；**≠ 发布取证**；**≠ QDS／`UAT-SUITE-QUERY-DETAIL-STRESS` ST-03 整套 PASS**（另账；本条闭合其预算断用根因合同）；**≠ `scale`／`target-3m` 表水位门禁**（档位 **lean**）。
- **REQ-0124** 真明细禁止 group-by：**本进程不开**。
- 显式 `lucy_continue_question` 仍保留；自动续窗默认开，可用 `LUCY_BUDGET_AUTO_ESCAPE=0` 回退。
- **`UAT-BC-07`**：宿主有 `claude` 二进制时必做；缺二进制＝该臂 `SKIPPED` 且跑次须明示，**不得**主张「Agent 臂已验」。脚本臂 R0／BC-01／02 仍为无条件必做。

## 五、2026-11-30 表述修订

仅钉死 BC-07 条件必做／缺二进制 SKIPPED 披露、以及 ≠ QDS ST-03／≠ scale／target-3m 边界；**阶段仍为 S5**。最新跑次披露见 [`docs/qa/uat/INDEX.md`](../qa/uat/INDEX.md) 行 `UAT-SUITE-BUDGET-CONTINUITY`（含 2026-11-29 复跑 BC-07 NOT RUN 披露）。不重开 SC、不增压力门。
