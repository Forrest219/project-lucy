# P1-81 假活状态自愈与探针一致性 —— 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-29（Asia/Shanghai） |
| Spec | [`docs/specs/lucy-20261124-stuck-state-self-healing-spec.md`](../specs/lucy-20261124-stuck-state-self-healing-spec.md) |
| Plan | [`docs/plans/lucy-20261124-stuck-state-self-healing-plan.md`](../plans/lucy-20261124-stuck-state-self-healing-plan.md) |
| 台账号 | P1-81／**REQ-030-102**（目标版 v0.35.0；不入核心分母） |
| 层级 | **功能合同** |
| 结论 | **SC-01–SC-07 关闭**。测试台 `UAT-SUITE-SELF-HEAL` **PASS**（formal＋gap-close；HEAL-04 四臂齐）。委托人 2026-11-29 明示 B 档盖章。本条收口**不表示可上线** |
| 授权链 | 终稿确权＋开发授权（2026-11-24）→ 实现落地 → [formal](../qa/uat/suites/self-healing/runs/2026-11-24-cursor-p181-formal.md)＋[gap-close](../qa/uat/suites/self-healing/runs/2026-11-24-cursor-p181-gap-close.md) → 本收口 |

## 一、SC 关闭表

| SC | 结果 | 证据落点 |
|---|---|---|
| SC-01 | 通过 | UAT-HEAL-01：假活时 `readyz=503`／`selfHeal.phase=stuck` |
| SC-02 | 通过 | UAT-HEAL-02：同实例原位恢复（`restartDelta=0`） |
| SC-03 | 通过 | UAT-HEAL-03：探针联动重启后业务恢复 |
| SC-04 | 通过 | UAT-HEAL-04 四臂：短暂忙碌／TERM／冷启动／CAV STD 30m |
| SC-05／06 | 通过 | 自愈事件 JSONL＋恢复后纯 MCP 成交 |
| SC-07 | 通过 | 必做 R0／01–04 全真 PASS |

## 二、状态与镜像

- Spec／Plan／需求池／`e2e-ledger`：**S4→S5**（纠正「测试台 NOT RUN」过期登记）。

## 三、边界

- **≠ 可上线**。本机 Docker 单实例；不外推 K8s／多副本（K8s 假活另见 REQ-030-104）。
