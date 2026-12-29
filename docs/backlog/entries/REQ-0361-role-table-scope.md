# REQ-0361 授权角色的三种表范围与全局只读自动授权

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文 |
| 稳定 ID | `REQ-0361` |
| 类型 | 需求 |
| 优先级 | 待评估，不入既有核心分母 |
| 阶段 | S3（镜像[功能 Spec](../../specs/lucy-20261229-role-table-scope-spec.md)） |
| 目标版本 | — |
| 授权边界 | 2026-12-29 依委托人要求完成[ksxc 独立终审](../../reviews/2026-12-29-req0361-role-table-scope-s2-review.md)，终稿已确权。未排期、已授权开发，未授权线上发权。 |

## 来源与背景

- **任务**　CEO、CFO 只需通过各自的外部 Agent 查询全局业务数据。所有者希望一次发权，后续接入业务连接或启用表时无需逐人补授权，同时不开放语义管理、添加连接、账户治理或平台用量。
- **证据**　2026-12-29 现场以同一所有者、同一目录对照普通角色和内置角色。普通角色逐个勾选可跟随，通配预览被拒，内置角色通配预览可用。既有同名角色使用固定表清单，已有 9 个 Agent 引用。复用或重置它会改变授权对象或影响他人。[脱敏观察和对照](../../design/design-2026-12-29-role-table-scope.md#evidence)区分了当前能力、抽样失败和待验目标。
- **决定**　继续设计独立的全局只读范围。现有普通角色若能通过受支持的配置自动覆盖未来连接且不改变原授权，则重评新增表达的必要性。当前 WebUI 和服务端对照均未满足该条件。

## 任务与依据

依据[产品愿景](../../governance/vision.md) §1、§5、§6、[产品架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md)、[权限总纲](../../design/design-2026-12-12-permission-authorization-architecture-spec.md) §3–§9、[设计系统](../../../webui/docs/design-system/README.md)。治理方在既有角色页配置，消费方保留纯 MCP 路径。沿用 [REQ-0170](REQ-0170-enterprise-admin-ops-consumer-roles.md) 所有者发权边界。

## 期望方向（非实现承诺）

1. 在「可访问的表」内明确选择「指定数据表」「跟随指定连接的启用表」「全启用表（含未来业务连接）」。
2. 第三种模式仅由所有者显式创建和授予。新增业务连接的可查询启用表、已有连接新启用的可查询表自动进入，停用或撤销后自动移除。按工具、来源、行范围与对象权限继续裁决。
3. [核心验收](../../qa/uat/suites/role-table-scope/cases.md)用原 Token 覆盖三种模式的增授和撤销，另以同目录升级和同事件重放检查存量权限。

## 非目标与边界

不创建站点角色，不自动改存量角色、批量发权或替用户启用表。不启动车内排期或改变[按连接混用范围的 REQ-0152](REQ-0152-role-per-connection-scope-mix.md)。现场缺失语义来源、客户端参数错误仅作为验收风险记录。

## 关联

[常青需求池](../README.md#活跃需求与概念表) · [设计方案](../../design/design-2026-12-29-role-table-scope.md) · [Spec](../../specs/lucy-20261229-role-table-scope-spec.md) · [开发 Plan](../../plans/lucy-20261229-role-table-scope-plan.md) · [验收套件](../../qa/uat/suites/role-table-scope/suite.md)
