# REQ-0249 Moz 集成 I2：Moz 成品暂存入驻与血缘权限预填

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。不是功能 Spec，不构成开发授权 |
| 稳定 ID | `REQ-0249` |
| 类型 | 需求 |
| 优先级 | P1（Lucy × Moz 孪生闭环集成波次 I2） |
| 阶段 | S0（以配对 Spec 头部「阶段」格为唯一事实源） |
| 目标版本 | `v0.45.0`（拟，待开线授权；不挤占 `v0.41` 核心五道闸） |
| 关联制品 | [Spec](../../specs/lucy-20261211-moz-publish-staging-and-acl-prefill-spec.md) · [Plan](../../plans/lucy-20261211-moz-publish-staging-and-acl-prefill-plan.md) · 对侧 `project-moz/docs/specs/spec-005-row-policy-preservation-and-lucy-export.md` |
| 授权边界 | 入池与起草 Spec 不等于终稿确权，不等于开发授权。未获开发授权前禁止改运行代码 |

## 来源与背景

Lucy × Moz 孪生闭环集成波次 I2。Moz 通过既有 `lucy_config` 控制面幂等推送 `moz-to-lucy.publish.v1.json` 及语义／Wiki 草稿，Lucy 侧需落入**待审暂存态（staged，默认 fail-closed 不可见）**，管理员在发布工作台查看上游血缘与自动预填的行策略建议，经人工确认后复用既有语义发布结算与执行层热重载上线。对侧规格见 `project-moz` `SPEC-005`。

## 期望方向

仅持有显式 `moz_publisher` 控制面写权的服务 Token 可提交；强制 `idempotency_key` 幂等去重；结构校验（`views[].name` 严禁 `ods_` 前缀、`evidence_summary.check_result == PASS`）；staged 草稿绝不自动写入生效态 `enabled_tables` / `access.yaml`；发布工作台预填 `L25-14` 行策略模板并设防误放行硬门闩；批准后复用 `REQ-0147/0148` 结算与热重载。

## 边界

- 不跳过人工审批自动对业务角色开放新表；不自动修改既有已发布源表的权限。
- 不替 Moz 执行数据库 DDL。
- 发布工作台仅增加 Moz 来源标识与血缘权限预填卡片，不新增一级／二级导航。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 目标版本范围单：[docs/releases/v0.45.0-scope.md](../../releases/v0.45.0-scope.md)（拟）
- 对侧：`project-moz` `SPEC-005`（行权防洗白门禁与 Lucy 语义资产编译导出）
