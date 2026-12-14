# REQ-0250 Moz 集成 I3：物理新鲜度／血缘透传与孪生统一体验

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。不是功能 Spec，不构成开发授权 |
| 稳定 ID | `REQ-0250` |
| 类型 | 需求 |
| 优先级 | P1（Lucy × Moz 孪生闭环集成波次 I3） |
| 阶段 | S0（以配对 Spec 头部「阶段」格为唯一事实源） |
| 目标版本 | `v0.45.0`（拟，待开线授权；顺搭 `REQ-0214` UX/UI 与 AI 飞轮列车） |
| 关联制品 | [Spec](../../specs/lucy-20261211-moz-freshness-and-unified-journey-spec.md) · [Plan](../../plans/lucy-20261211-moz-freshness-and-unified-journey-plan.md) · 对侧 `project-moz/docs/specs/spec-006-async-lifecycle-and-publish-callback.md` |
| 授权边界 | 入池与起草 Spec 不等于终稿确权，不等于开发授权。未获开发授权前禁止改运行代码 |

## 来源与背景

Lucy × Moz 孪生闭环集成波次 I3。将 Moz 产出的物理新鲜度水位与血缘摘要透传进 Lucy `answer_verifiability`，在统一 Agent 运行时指令与工作台薄展示位中打通「查数 → 异步二次加工 → 查进度 → 回到 Lucy 问新表」的孪生一体体验，同时严守快慢路径隔离。对侧规格见 `project-moz` `SPEC-006`。

## 期望方向

针对来源标记为 Moz 的已发布视图，缓存式消费 Moz `SPEC-006` 的 `freshness` 快照（不阻塞单次 `lucy_query` 实时回源）；在可核对块填充 `data_as_of`、`freshness_state`（`fresh / stale_warn / stale_error / unknown`）与 `derived_from`；`stale_error` 时显式标注超 SLA；Moz 不可达时诚实降级为 `unknown` 且零影响在线问数与治理。

## 边界

- 不在 Lucy WebUI 内置 dbt IDE 或 Airflow DAG 编辑器；不改写 Moz 调度逻辑。
- 不新增写 Moz 数据库或直接触发 Airflow 的旁路按钮。
- 工作台薄状态视图随 `REQ-0214`（v0.45）旅程设计统一评审；WebUI 交互合同待该列车开线时按门禁补全。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 目标版本范围单：[docs/releases/v0.45.0-scope.md](../../releases/v0.45.0-scope.md)（拟）
- 对侧：`project-moz` `SPEC-006`（异步生命周期状态、Airflow 生产回执与新鲜度透传）
