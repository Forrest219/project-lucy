# REQ-0248 Moz 集成 I1：问数现场源表上下文移交（Handoff Export）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。不是功能 Spec，不构成开发授权 |
| 稳定 ID | `REQ-0248` |
| 类型 | 需求 |
| 优先级 | P1（Lucy × Moz 孪生闭环集成波次 I1） |
| 阶段 | S0（以配对 Spec 头部「阶段」格为唯一事实源） |
| 目标版本 | `v0.45.0`（拟，待开线授权；不挤占 `v0.41` 核心五道闸） |
| 关联制品 | [Spec](../../specs/lucy-20261211-moz-handoff-export-spec.md) · [Plan](../../plans/lucy-20261211-moz-handoff-export-plan.md) · 对侧 `project-moz/docs/specs/spec-004-lucy-handoff-and-card-intake.md` |
| 授权边界 | 入池与起草 Spec 不等于终稿确权，不等于开发授权。未获开发授权前禁止改运行代码 |

## 来源与背景

Lucy × Moz 孪生闭环集成波次 I1。用户在 Lucy 问数现场发现现有单表或多表无法满足需求、需二次加工与定时调度时，需要把已通过 ACL 校验的源表坐标、语义层裁剪视图、关联 Wiki 摘要及行级策略键，导出为标准 `lucy-to-moz.handoff.v1.json` 供 Moz 立项消费。对侧规格见 `project-moz` `SPEC-004`。

## 期望方向

新增只读 MCP 工具 `lucy_prepare_moz_handoff`，复用既有角色工具级 ACL 与 `P0-A / REQ-030-012` 字段暴露裁剪，输出严格通过 `lucy-to-moz.handoff.v1` Schema 校验、零凭据、零原始明细行的上下文交接包，并写入 `audit.sqlite` 审计。

## 边界

- 不在 Lucy 内同步触发 dbt／Airflow 跑批；不导出原始明细数据行。
- 不修改 `ktx.yaml` 或 `access.yaml`；不改动既有 `lucy_catalog` / `lucy_query` / `lucy_read_source` 合同。
- 不改变用户可见 WebUI 表面。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 目标版本范围单：[docs/releases/v0.45.0-scope.md](../../releases/v0.45.0-scope.md)（拟）
- 对侧：`project-moz` `SPEC-004`（Lucy 上下文接棒、验收卡扩展与受控多源接入）
