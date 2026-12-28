# REQ-0249 Moz 集成 I2：Moz 成品暂存入驻与血缘权限预填

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。不是功能 Spec，不构成开发授权 |
| 稳定 ID | `REQ-0249` |
| 类型 | 需求 |
| 优先级 | P1（Lucy × Moz 可开关数据加工与调度增值模块 · 能力测试波次 I2） |
| 阶段 | S3（以配对 Spec 头部「阶段」格为唯一事实源） |
| 目标版本 | `v0.50.0`（能力测试；独立可开关增值模块，不挤占 `v0.44.0` / `v0.45.0` 主线） |
| 关联制品 | [Spec](../../specs/lucy-20261211-moz-publish-staging-and-acl-prefill-spec.md) · [Plan](../../plans/lucy-20261211-moz-publish-staging-and-acl-prefill-plan.md) · [S2 终审报告](../../reviews/2026-12-22-req0248-0250-moz-spec006-s2-final-review.md) · [v0.50.0 范围单](../../releases/v0.50.0-scope.md) · 对侧 `project-moz/docs/specs/spec-005-row-policy-preservation-and-lucy-export.md` |
| 授权边界 | 入池与起草 Spec 不等于终稿确权，不等于开发授权。未获开发授权前禁止改运行代码 |

## 来源与背景

2026-12-28 p012 隔离回放发现，PostgreSQL 新成品只有语义草稿和授权、缺少物理清单时，审批会返回成功但目标角色失去查询能力。原生版本批准时须按连接和视图精确读回物理列，校验后与草稿、授权一并结算。缺列、类型漂移或读失败时保留原权限和待审状态。

Lucy × Moz 积木式能力封装集成波次 I2（`v0.50.0` 能力测试）。在 `modules.data_modeling.enabled=true`（默认 `false`）时，外部数据加工与调度服务（首发适配 Moz）通过中性控制面工具 `gov_staging_submit` 幂等推送 `moz-to-lucy.publish.v1.json` 及语义／Wiki 草稿，Lucy 侧落入**待审暂存态（staged，默认 fail-closed 不可见）**，管理员在发布工作台条件插槽中查看上游血缘与自动预填的行策略建议，经人工确认后复用既有语义发布结算与执行层热重载上线。对侧规格见 `project-moz` `SPEC-005`。

## 期望方向

仅持有显式 `data_modeling_publisher` 控制面写权的服务 Token 可提交（对齐 `REQ-0200` 授权顺序）；强制 `idempotency_key` 幂等去重；结构校验（`views[].name` 严禁 `ods_` 前缀、`evidence_summary.check_result == PASS`）；staged 草稿绝不自动写入生效态 `enabled_tables` / `access.yaml`；发布工作台按开关挂载 `L25-14` 行策略预填与防误放行硬门闩；批准后复用 `REQ-0147/0148` 结算与热重载；动态关闭模块后已发布成品持续可查、未审批 staged 安全封存。

### 私有部署的成品版本（2026-12-27 增补）

对接 Moz US-030。客户环境不要求安装 Git、挂载代码仓或提供提交号。以成品版本提交暂存，兼容原有 Git 版本包。复用现有受控提交、幂等和审批链，详见 [I2 Spec §2.2](../../specs/lucy-20261211-moz-publish-staging-and-acl-prefill-spec.md#native-revision)。本次仅扩展后端发布合同，S3 阶段不变。

## 边界

- 不跳过人工审批自动对业务角色开放新表；不自动修改既有已发布源表的权限。
- 不替外部加工服务执行数据库 DDL；模块关闭时 WebUI 零残留插槽。
- 发布工作台仅在模块开启态按需挂载血缘权限预填插槽，不新增一级／二级导航。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 目标版本范围单：[docs/releases/v0.50.0-scope.md](../../releases/v0.50.0-scope.md)
- 对侧：`project-moz` `SPEC-005`（行权防洗白门禁与 Lucy 语义资产编译导出）

### 2026-12-28 结算试点增量

委托人确认继续实施。MySQL 暂存审批须对照实际连接、物理列和类型，自动同步批准的资产，并将校验、权限与热重载纳入原回滚边界。工作台显示候选角色，默认不授权，确认范围后才可批准，不修改既有角色的其他授权。覆盖同一视图再次审批、错误绑定和失效恢复。沿用现有发布工作台与 MCP。
