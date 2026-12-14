# 架构冲突裁定台账（Architecture Decision Ledger）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 总纲冲突裁定台账（ADJ Ledger）。不是功能 Spec／Plan，不构成运行开发授权 |
| 维护规则 | 按 [产品架构框架 §5](../roadmap/lucy-20261212-product-architecture-framework.md) 与 AR-04 登记：每条裁定记录冲突两侧原文、批准情况、适用范围、裁定与承接 REQ；范围外保持原合同。新增裁定按 `ADJ-序号` 递增；只增不改，推翻以新条目注明 supersede |
| 引用方 | Spec／Plan 头部「架构对齐」字段可引用 `ADJ-xxx`；`lint:spec-docs`（规则 `arch-align`）校验引用条目存在 |
| 状态 | 2026-12-12 建账；首批登记 REQ-0260 套件与 MCP 能力体系总纲 v0.7 对齐过程中的三条裁定 |

| 稳定 ID | 日期 | 冲突 | 两侧原文与批准情况 | 裁定与适用范围 | 承接 |
|---|---|---|---|---|---|
| ADJ-001 | 2026-12-12 | `REQ-0260`（v0.42 止血）是否应一并完成 MCP `initialize` `serverInfo.name` 去代号 | MCP 能力体系总纲 v0.7 §2.2 将 `serverInfo` 列入 P0 可见面；其 ADR-04 明确「MCP 工具、Resource URI、`serverInfo` 与会话 profile 指引派生由 REQ-0252 承接」（ADR 待评审）；`REQ-0260` 原稿未涉及 `serverInfo` | `serverInfo.name`（`lucy-mcp-proxy` → `semantic-mcp-gateway`）归 `v0.45.0` `REQ-0252`；`REQ-0260` 在 0.42 将存量值原样冻结、禁止改动（Spec §2.1 第 5 条／§2.2） | `REQ-0252` |
| ADJ-002 | 2026-12-12 | `REQ-0260` 冻名门禁是否要求在 0.42 落地单一 ToolRegistry | `REQ-0260` v0.2 修订稿曾要求「先落地 tool-registry 使门禁与 `tools/list` 共用」；MCP 总纲 §6.3／§7 Phase 1 与 `REQ-0252` 注册表数据合同将注册表收口归 v0.45 且未授权实施 | 0.42 冻名门禁只读冻结基线 `webui/config/codename-freeze-baseline.json`，用测试 harness 单测与真实 `tools/list` 断言对齐；`REQ-0252` Phase 1 落地后门禁切换为注册表同源派生。0.42 不实现 ToolRegistry、不迁移 `startsWith("lucy_")` 分支 | `REQ-0252` Phase 1 |
| ADJ-003 | 2026-12-12 | `client-skills/lucy-connect` 包身份与 `~/.config/lucy-connect` 状态目录的去代号波次 | `REQ-0262` v0.2 修订稿曾将「包身份与状态目录」整体列入 Wave P0；MCP 总纲 §2.2 P2 将内部状态文件归纯内部存储面 | 包身份名（`release.json` `name` 与安装目录）归 Wave P0；`~/.config/lucy-connect` 状态目录归 Wave P2 | `REQ-0262` Wave P0／P2 |

## 修订记录

| 日期 | 说明 |
|---|---|
| 2026-12-12 | 建账并登记 ADJ-001–003（REQ-0260 套件与 MCP 总纲 v0.7 对齐审阅产出；委托人批准套件修订与门禁机制落盘） |
