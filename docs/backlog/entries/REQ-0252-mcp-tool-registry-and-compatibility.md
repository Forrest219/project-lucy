# REQ-0252 单一工具注册表与持久操作兼容迁移

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文，不是功能 Spec |
| 稳定 ID | `REQ-0252` |
| 类型 | 需求 |
| 优先级 | P0（MCP 四类核心用户支撑批次；文档优化） |
| 阶段 | S1 |
| 目标版本 | v0.45.0（计划标签） |
| 关联制品 | [Spec](../../specs/lucy-20261212-mcp-tool-registry-and-compatibility-spec.md) · [Plan](../../plans/lucy-20261212-mcp-tool-registry-and-compatibility-plan.md) |
| 授权边界 | 2026-12-12 委托人批准 P0／P1 套件优化并指定计划 v0.45.0；仅授权设计与文档，不做实现、不做 UAT。新功能终稿未确权，运行开发未授权 |

## 来源与背景

承接 [总纲](../../design/design-2026-12-11-mcp-capability-architecture-spec.md) 的四核心用户场景及已批准职责分工。功能边界与 Before／After 见配对 Spec；不重开已收口基线，不把已实现的0.42能力移回未开发状态。

## 期望方向

以稳定能力／动作身份统一工具注册、权限、预算与协议适配，旧授权、预演计划、幂等操作及客户端协议面在兼容窗内保持等价。

## 非目标与边界

不改当前运行配置、Token、导航或测试结论；不开放裸 SQL、无范围授权、多副本高可用或自动回滚。计划标签不表示开发授权或上线通过。

## 关联

- [常青需求池](../README.md)
- [REQ-0251 职责分授](REQ-0251-ops-duty-separation-and-mcp-alignment.md)
