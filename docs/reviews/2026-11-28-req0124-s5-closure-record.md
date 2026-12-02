# REQ-0124 真明细禁止 group-by 填充 —— 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-28（Asia/Shanghai） |
| Spec | [`docs/specs/lucy-20261128-true-detail-query-no-groupby-padding-spec.md`](../specs/lucy-20261128-true-detail-query-no-groupby-padding-spec.md)（收口后 **v0.4／S5**） |
| Plan | [`docs/plans/lucy-20261128-true-detail-no-groupby-padding-plan.md`](../plans/lucy-20261128-true-detail-no-groupby-padding-plan.md) |
| 台账号 | REQ-0124（P0；修订 P1-89 D9／OQ-4 明细终态） |
| 层级 | **功能合同** |
| 结论 | **SC-TD-01–SC-TD-08 关闭**。QDS 全压另账（ST-02 口径已改挂，整套 PASS 不挡本条）。本条收口**不表示可上线** |
| 授权链 | 决议 D-DETAIL＋开发授权（2026-11-28）→ PRE 选型 grain 行投影 → 实现／单测 → [QDE 真明细 PASS](../qa/uat/suites/query-detail-escape/runs/2026-11-28-cursor-qde-true-detail.md) → 收口 |

## SC 证据矩阵

| SC | 结果 | 证据落点 |
|---|---|---|
| SC-TD-01 | 通过 | QDE-01：dims-only＝20 行含 `row_id`，非 4 行区域聚合 |
| SC-TD-02 | 通过 | PRE 过滤臂＋实现同路径；QDE-01／冒烟同 grain 投影 |
| SC-TD-03 | 通过 | QDE-02：业务 measures 分析 4 行成交，同窗真明细不破坏 |
| SC-TD-04 | 通过 | QDE-03：默认 `grain_row_projection`，无默认 `technical_projection` |
| SC-TD-05 | 通过 | vitest「无 grain fail-closed」＋ Spec／实现 |
| SC-TD-06 | 通过 | QDE-05：兼容开关恢复旧投影并还原 |
| SC-TD-07 | 通过 | QDE／QDS baseline／cases／INDEX／P1-89 指针已改挂 |
| SC-TD-08 | 通过 | 问数方画像 ↑（真行语义）；无 ↓ 补偿缺口 |

## 明确不混写

- P1-89 **写诚实** S5 与历史 QDE lean「逃生曾成交」**不回滚**。
- 本条取代的是 D9／OQ-4 **明细主路径终态**，不是写诚实出口。
- ≠ QDS 整套 PASS；≠ 可上线。

## 状态与镜像

- Spec／Plan／常青池／entry：**S4→S5**。
- 测试台 INDEX：挂本跑次 **PASS**。
