# v0.45.1 四项升级阻断合同终审

2026-12-30。基于主干 `86af9177b` 独立复核四套增量合同，范围见[版本增补](../backlog/README.md#p0-0451)。REQ-0318 保留在 v0.46.0。

| 需求 | 规格 | 实施 | 验收 | 本次测试 |
|---|---|---|---|---|
| REQ-0282 | [Spec](../specs/lucy-20261217-lucy-read-source-qualified-name-alias-resolution-spec.md#upgrade-0451) | [Plan](../plans/lucy-20261217-lucy-read-source-qualified-name-alias-resolution-plan.md#upgrade-0451) | [UAT](../qa/uat/suites/req0282-read-source-alias-resolution/suite.md) | NOT RUN |
| REQ-0284 | [Spec](../specs/lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md#upgrade-0451) | [Plan](../plans/lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-plan.md#upgrade-0451) | [UAT](../qa/uat/suites/orderby-alias-error-envelope/suite.md) | NOT RUN |
| REQ-0286 | [Spec](../specs/lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md#upgrade-0451) | [Plan](../plans/lucy-20261218-upgrade-restart-detail-readiness-self-check-plan.md#upgrade-0451) | [UAT](../qa/uat/suites/upgrade-restart-detail-readiness/suite.md) | NOT RUN |
| REQ-0310 | [Spec](../specs/lucy-20261224-req0310-runtime-stability-spec.md#upgrade-0451) | [Plan](../plans/lucy-20261224-req0310-runtime-stability-plan.md#upgrade-0451) | [UAT](../qa/uat/suites/req0310-runtime-stability/suite.md) | NOT RUN |

## 初审暂缓与复核

1. 0284 原夹具靠改变业务行来触发预检，执行前无法推断。已改成同代显式获准聚合别名与真实二级键作为正控，同数据撤证明和另造冲突数据分别拒绝。不得自动选择聚合。
2. 0310 原流程未说明删除和结算回执。核实 semantic-execution-defs.ts 的删除约定，changed 包含来源且 acceptedBySource[key] 为空数组，新增最后度量删除、同代读回空集、受管与非受管空变化，以及一次结算取值。
3. 0286 补受限投影位置、同代最近可信终态、恢复和迟报处理。连接探针失败与配置漂移须分开核验，业务未派发不能推定未连接。多源逐项恢复仍须取证。
4. 0282 核对工具声明与分派，涵盖仅读源、仅新鲜度、双授权和无授权。旧版套件及实体旧名合法路径保留。

独立二审已核对规格、计划、验收及回链，S2 通过。当前开发与验收状态以各合同及测试台为准。共享授权、执行和运行时变更关联专项 MIP，保留局部正反例。基线另审，发布另行授权。
