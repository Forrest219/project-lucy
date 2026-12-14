# REQ-0260 代号泄漏快速止血与未公开接口抢救

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文，不是功能 Spec |
| 稳定 ID | `REQ-0260` |
| 类型 | 修复与治理止血 |
| 优先级 | P0（人类 WebUI 与 Agent 显性可见面快速止血与抢救；不入 0.40 五道闸历史分母） |
| 阶段 | S1 |
| 目标版本 | v0.43.0 |
| 关联制品 | [Spec](../../specs/lucy-20261212-codename-stop-bleeding-spec.md) · [Plan](../../plans/lucy-20261212-codename-stop-bleeding-plan.md) · 联动 [REQ-0242](REQ-0242-metric-semantic-binding-and-mcp.md) · [REQ-0254](REQ-0254-lucy-connect-skill-onboarding.md) |
| 授权边界 | 2026-12-14 批准顺延 v0.43.0 并修订 Spec、Plan、[UAT 设计](../../qa/uat/suites/codename-stop-bleeding/suite.md)。终稿未确权，未获开发授权，未执行 UAT |

## 来源与背景

帮助中心与 MCP 指令仍含内部代号。0.42 已验证指标规范名，接入包公开分发前仍须完成 SC-21。

## 期望方向

1. 落地工程「冻名令」静态门禁，阻止继续新增 `lucy_*` 工具名、协议字段、`X-Lucy-*` 响应头及用户可见 `"Project Lucy"` 立项代号。
2. 零破坏清理 `/help` 中的 `"Project Lucy"` 立项前缀及 MCP `initialize` 指令正文中的 `"Lucy"` 系统自称（改为中性词「服务端／网关」，现行已上线工具名引用保持不变）。
3. 复验指标规范名及旧名调用兼容，解除接入包目录名限制并支持自定义服务名。

## 非目标与边界

本项不改动任何已发布存量 MCP 工具名（如 `lucy_query` / `lucy_catalog`）、存量 `access.yaml` 内置角色 ID、HTTP Header/Cookie 或宿主机 `LUCY_*` 环境变量；全链路白标扩展归 `v0.43.0`（[REQ-0261](REQ-0261-configurable-system-branding-v2.md)），存量协议全面去代号归 `v0.45.0`（[REQ-0252](REQ-0252-mcp-tool-registry-and-compatibility.md)／[REQ-0262](REQ-0262-system-functional-contracts-decodenaming.md)）。

## 关联

- [常青需求池](../README.md)
- [v0.43.0 发版范围单](../../releases/v0.43.0-scope.md)
- [REQ-0261 全链路可配置品牌外观补全](REQ-0261-configurable-system-branding-v2.md)
- [REQ-0262 非 MCP 系统功能契约与内置标识去项目名化迁移](REQ-0262-system-functional-contracts-decodenaming.md)
