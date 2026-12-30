# REQ-0266 授权配置缓存失效与宽角色写时延

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0266 |
| 阶段 | S4.1 |
| 优先级 | P1 |
| 目标版本 | v0.44.0 |
| 排期 | 2026-12-17 委托人批准自 [0.45 架构余量](../../releases/v0.45.0-scope.md) 改挂 [0.44 范围单](../../releases/v0.44.0-scope.md)。REQ-0143 归 0.46，按 2026-12-30 裁定，REQ-0171 Wave 4a 默认迁移另议，切源联验顺序保留。0.43 沿用已有优化，常规回归。 |
| 关联制品 | [Spec](../../specs/lucy-20261214-access-config-cache-and-wide-role-latency-spec.md) · [专项 Plan](../../plans/lucy-20261214-access-config-cache-and-wide-role-latency-plan.md) · [AWL 专项用例](../../qa/uat/suites/authorization-write-liveness/req-0266.md) · [历史推进计划](../../plans/lucy-20261213-s5-release-train-plan.md) |

2026-12-14 为既有授权性能专项分配独立编号。历史 AWL／HWS 提交中的临时 REQ-0260 指本项，去代号仍使用原号。沿用原授权和验证范围，不新增 0.42 功能承诺。

2026-12-14 授权修订 v0.6 文档。沿用 AWL 测试台，逐项绑定配置来源、宽角色耗时和停滞监管证据，按变更触发 HWS。仅修订方案，不重建或复跑，不改变 S2 与原授权边界。

2026-12-17 委托人批准将本条计划目标自 v0.45.0 改挂 v0.44.0。当时阶段为 S2。REQ-0143 归 0.46，按 2026-12-30 裁定，REQ-0171 Wave 4a 默认迁移另议，切源联验顺序保留。本次不改代码、不重建、不复跑。
