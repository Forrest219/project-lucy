# REQ-0122 问询预算分析师工作流／慢数仓体验修订 —— 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-29（Asia/Shanghai） |
| Spec | [`docs/specs/lucy-20261126-question-budget-analyst-workflow-revision-spec.md`](../specs/lucy-20261126-question-budget-analyst-workflow-revision-spec.md) |
| Plan | [`docs/plans/lucy-20261127-question-budget-analyst-workflow-revision-plan.md`](../plans/lucy-20261127-question-budget-analyst-workflow-revision-plan.md) |
| 台账号 | **REQ-0122**（P0；不入核心分母） |
| 层级 | **功能合同** |
| 结论 | **SC-01–SC-12＋SC-02b＋SC-07b 关闭**。测试台 `UAT-SUITE-BUDGET-ANALYST-UX` **PASS WITH FINDINGS**（15／15 必做臂 PASS；F1／F2／F3 已修复并实机回归闭合）。委托人 2026-11-29 明示推进 A 档盖章。本条收口**不表示可上线** |
| 授权链 | 终稿确权＋开发授权（2026-11-27）→ 实现落地 → [UAT 2026-11-28](../qa/uat/suites/budget-analyst-ux/runs/2026-11-28-kscc-budget-analyst-ux.md) → 本收口 |
| 收口候选 | demo `gitSha=5c5ce3ee`（UAT 跑次镜像）；F1 修复后另次重建回归 |

## 一、SC 关闭表

| SC | 结果 | 证据落点 |
|---|---|---|
| SC-01 | 通过 | UAT-BA-01：第 61 次 `question_budget_exhausted` |
| SC-02／02b | 通过 | UAT-BA-02／02b：轻工具独立上限＋跨窗档尽硬停 |
| SC-03／04 | 通过 | UAT-BA-03／04；F1 退账修复后「不扣 calls」子点闭合 |
| SC-05／06 | 通过 | UAT-BA-05／06：45s／60s 慢源与 900s 忙时 |
| SC-07／07b | 通过 | UAT-BA-07／07b：失败封顶 30s＋续查梯级 |
| SC-08／09 | 通过 | UAT-BA-08／09：5s 取消冻结；connection 32 档 |
| SC-10／11 | 通过 | UAT-BA-10／11：active 3 档；环境变量精确回退 |
| SC-12 | 通过 | UAT-BA-12A／12B：真实 Claude Code 静默逃生 |

## 二、测试台

| 项 | 状态 |
|---|---|
| `UAT-SUITE-BUDGET-ANALYST-UX` | **PASS WITH FINDINGS**（发现均已关闭） |
| 勾连 IMC-03 | NOT RUN（归 REQ-0119；不挡本条） |

## 三、状态与镜像

- Spec／Plan／需求池／`e2e-ledger`：**S4→S5**。
- INDEX 套件判定不变；本收口仅闭合功能合同。

## 四、边界

- **≠ 可上线**；**≠ 发布取证**。
- REQ-0119 容量／背压与 IMC-03 混合臂另账。
