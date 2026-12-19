# REQ-0252 单一工具注册表与持久操作兼容迁移

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文，不是功能 Spec |
| 稳定 ID | `REQ-0252` |
| 类型 | 需求 |
| 优先级 | P0（MCP 四类核心用户支撑批次；文档优化） |
| 阶段 | S2 |
| 目标版本 | v0.44.0（计划标签） |
| 关联制品 | [Spec v1.0](../../specs/lucy-20261212-mcp-tool-registry-and-compatibility-spec.md) · [Plan v1.0](../../plans/lucy-20261212-mcp-tool-registry-and-compatibility-plan.md) · [UAT](../../qa/uat/suites/mcp-tool-registry-and-compatibility/suite.md) · [S2 确权](../../reviews/2026-12-19-tier2-mcp-s2-final-confirmation.md) |
| 授权边界 | 2026-12-12 委托人批准 P0／P1 套件优化并指定计划 v0.45.0；2026-12-17 委托人确认统一自 v0.45.0 调整至 v0.44.0 并批准 P1 问数无感升级裁决（ADJ-004／005），仍维持 S1 草案；仅授权设计与文档修订，不做实现、不做 UAT。新功能终稿未确权，运行开发未授权 |

## 来源与背景

承接 [总纲 v0.10](../../design/design-2026-12-11-mcp-capability-architecture-spec.md) 的四核心用户场景、已拍板 ADR-01～04 及职责分工。功能边界与 Before／After 见配对 Spec；不重开已收口基线，完整承接 `v0.42` 指标规范名与 `v0.43` `REQ-0278`／`REQ-0282` 元数据主路径合同。

## 期望方向

以稳定 `capability_id` 单一工具注册表统一工具分类、最小主能力准入、预算、问询追踪归因、角色工具双轨配置与协议投影；标准 MCP 会话默认切换至零代号 `canonical` 工具面（保留 `X-MCP-Tool-Profile: legacy` 逃生与 `tools/call` 旧别名兼容），通过 `instructions` 历史规程旧名映射桥、全响应面（含错误与续查恢复回执）工具名同源派生及错误信封 `originLayer` 中性化，确保 P1 问数用户零改配无感升级。

## 非目标与边界

不改当前运行配置、Token、导航或测试结论；不开放裸 SQL、无范围授权、多副本高可用或自动回滚。计划标签不表示开发授权或上线通过。

## 关联

- [常青需求池](../README.md)
- [REQ-0251 职责分授](REQ-0251-ops-duty-separation-and-mcp-alignment.md)
