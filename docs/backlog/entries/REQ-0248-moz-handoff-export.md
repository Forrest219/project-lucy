# REQ-0248 Moz 集成 I1：问数现场源表上下文移交（Handoff Export）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。不是功能 Spec，不构成开发授权 |
| 稳定 ID | `REQ-0248` |
| 类型 | 需求 |
| 优先级 | P1（Lucy × Moz 可开关数据加工与调度增值模块 · 能力测试波次 I1） |
| 阶段 | S3（以配对 Spec 头部「阶段」格为唯一事实源） |
| 目标版本 | `v0.50.0`（能力测试；独立可开关增值模块，不挤占 `v0.44.0` / `v0.45.0` 主线） |
| 关联制品 | [Spec](../../specs/lucy-20261211-moz-handoff-export-spec.md) · [Plan](../../plans/lucy-20261211-moz-handoff-export-plan.md) · [S2 终审报告](../../reviews/2026-12-22-req0248-0250-moz-spec006-s2-final-review.md) · [v0.50.0 范围单](../../releases/v0.50.0-scope.md) · 对侧 `project-moz/docs/specs/spec-004-lucy-handoff-and-card-intake.md` |
| 授权边界 | 入池与起草 Spec 不等于终稿确权，不等于开发授权。未获开发授权前禁止改运行代码 |

## 来源与背景

Lucy × Moz 积木式能力封装集成波次 I1（`v0.50.0` 能力测试）。对外呈现为统一系统，内部保持独立可开关模块封装（`modules.data_modeling.enabled`，默认 `false`），供售卖侧按增值服务独立开启或关闭。用户在 Lucy 问数现场发现现有单表或多表无法满足需求、需二次加工与定时调度时，需要把已通过 ACL 校验的源表坐标、语义层裁剪视图、关联 Wiki 摘要及行级策略键，导出为标准 `lucy-to-moz.handoff.v1.json` 供外部数据加工与调度引擎（首发适配 Moz）立项消费。对侧规格见 `project-moz` `SPEC-004`。

## 期望方向

基于 `REQ-0252`（`ToolRegistry`）与 `REQ-0200`（授权门禁顺序）在模块开启态下动态注册只读 MCP 工具 `data_handoff_prepare`（旧别名仅作过渡），复用既有角色工具级 ACL 与 `P0-A / REQ-030-012` 字段暴露裁剪，输出严格通过 `lucy-to-moz.handoff.v1` Schema 校验、零凭据、零原始明细行的上下文交接包，并写入 `audit.sqlite` 审计；模块关闭态下实现零工具暴露、零路由注册、零性能与配置回归。

## 边界

- 不在 Lucy 内同步触发 dbt／Airflow 跑批；不导出原始明细数据行；不将 Moz 代码硬耦合进 Lucy 核心包。
- 不修改 `ktx.yaml` 或 `access.yaml`；不改动既有问数工具合同。
- 不改变用户可见 WebUI 表面。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 目标版本范围单：[docs/releases/v0.50.0-scope.md](../../releases/v0.50.0-scope.md)
- 对侧：`project-moz` `SPEC-004`（Lucy 上下文接棒、验收卡扩展与受控多源接入）

[LUS-001 联合计划](../../roadmap/lucy-20261228-lus001-joint-iteration.md) · P0-2、P0-6 · REQ-0351 · T1、T2、T7。仅关联用户价值与复验，原合同、阶段和授权保持不变。
