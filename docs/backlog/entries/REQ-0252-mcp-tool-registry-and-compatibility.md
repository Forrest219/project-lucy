# REQ-0252 单一工具注册表与持久操作兼容迁移

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文，不是功能 Spec |
| 稳定 ID | `REQ-0252` |
| 类型 | 需求 |
| 优先级 | P0（MCP 四类核心用户支撑批次；文档优化） |
| 阶段 | S5 |
| 目标版本 | v0.44.0（计划标签） |
| 关联制品 | [Spec](../../specs/lucy-20261212-mcp-tool-registry-and-compatibility-spec.md) v1.0 · [Plan](../../plans/lucy-20261212-mcp-tool-registry-and-compatibility-plan.md) · [S5 收口记录](../../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md) |
| 授权边界 | 2026-12-18 委托人批准定稿并依次推进 Wave 1–4 落地至 S5；2026-12-19 委托人确认 Wave 4 UAT 证据并批准 S5 收口（`9cac3e3a` / `29bcfc18` / `f823cd9d` / `3ea0ca24` / `ee7fb08f`）；≠ 可上线；≠ 发布取证 |

## 来源与背景

承接 [总纲 v0.10](../../design/design-2026-12-11-mcp-capability-architecture-spec.md) 的四核心用户场景、已拍板 ADR-01～04 及职责分工。功能边界与 Before／After 见配对 Spec；不重开已收口基线，完整承接 `v0.42` 指标规范名与 `v0.43` `REQ-0278`／`REQ-0282` 元数据主路径合同。

## 期望方向

以稳定 `capability_id` 单一工具注册表统一工具分类、最小主能力准入、预算、问询追踪归因、角色工具双轨配置与协议投影；标准 MCP 会话默认切换至零代号 `canonical` 工具面（保留 `X-MCP-Tool-Profile: legacy` 逃生与 `tools/call` 旧别名兼容），通过 `instructions` 历史规程旧名映射桥、全响应面（含错误与续查恢复回执）工具名同源派生及错误信封 `originLayer` 中性化，确保 P1 问数用户零改配无感升级。

## 非目标与边界

不改当前运行配置、Token、导航或测试结论；不开放裸 SQL、无范围授权、多副本高可用或自动回滚。计划标签不表示开发授权或上线通过。

## 关联

- [常青需求池](../README.md)
- [REQ-0251 职责分授](REQ-0251-ops-duty-separation-and-mcp-alignment.md)
