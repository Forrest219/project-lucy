# 错题：QDS ST-02／ST-03 暴露的明细伪造成交与预算断用

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-28 |
| 证据 | [干净复跑](../qa/uat/suites/query-detail-stress/runs/2026-11-28-cursor-qds-r3-retry-fail.md) |
| 决议 | [D-DETAIL／D-BUDGET-CONT](../reviews/2026-11-28-qds-detail-and-budget-continuity-decisions.md) |
| 登记 ≠ 开发授权 | 开发优化授权见同日决议；实现挂 REQ-0124／0125 |

## 现象

- ST-02：明细累计行远低于门限；实为 `technical_projection` 按 dimension 聚合。
- ST-03：长会话无逃生约 60 次后探针成功率崩；带逃生的 worker 仍高成交。

## 教训

1. 「能出数＋detailMode 披露」≠ 真明细；UAT 须验行语义，不能只验非空 measures 逃生。
2. 「Agent 应静默逃生」≠ 用户不断用；一等路径须保证触顶后同进程仍可继续。
3. 压力套件能发现合同缺口；污染跑次（容器重启）须与干净跑次分列。
