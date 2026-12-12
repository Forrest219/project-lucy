# REQ-0260 代号泄漏快速止血与未公开接口抢救

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文，不是功能 Spec |
| 稳定 ID | `REQ-0260` |
| 类型 | 修复与治理止血 |
| 优先级 | P0（人类 WebUI 与 Agent 显性可见面快速止血与抢救；不入 0.40 五道闸历史分母） |
| 阶段 | S1 |
| 目标版本 | v0.42.0 |
| 关联制品 | [Spec](../../specs/lucy-20261212-codename-stop-bleeding-spec.md) · [Plan](../../plans/lucy-20261212-codename-stop-bleeding-plan.md) · 联动 [REQ-0242](REQ-0242-metric-semantic-binding-and-mcp.md) · [REQ-0254](REQ-0254-lucy-connect-skill-onboarding.md) |
| 授权边界 | 2026-12-12 委托人批准去代号建议并指定快速止血与抢救项挂 `v0.42.0`，授权起草与优化 Spec 套件；本次仅完成文档起草，终稿未确权，未获运行代码开发授权，未执行 UAT |

## 来源与背景

全仓探查发现内部立项代号 `Project Lucy` / `lucy_` 不仅出现在可配置品牌占位上，还扩散到了 `/help` 机器可读入口（裸露 `"Project Lucy"`）、MCP `initialize` 指令系统自称，以及 `v0.42.0` 两个尚未对现网全面敞开的新增接口（默认关闭的 `lucy_metric_search`／`lucy_metric_read` 与尚未开放公共下载的 `client-skills/lucy-connect` 硬编码目录名校验）。若不趁 `0.42` 出门前止血，新接口一旦对外固化将直接沦为 `0.45` 协议迁移包袱。

## 期望方向

1. 落地工程「冻名令」静态门禁，阻止继续新增 `lucy_*` 工具名、协议字段、`X-Lucy-*` 响应头及用户可见 `"Project Lucy"` 立项代号。
2. 零破坏清理 `/help` 中的 `"Project Lucy"` 立项前缀及 MCP `initialize` 指令正文中的 `"Lucy"` 系统自称（改为中性词「服务端／网关」，现行已上线工具名引用保持不变）。
3. 联动 `REQ-0242` 与 `REQ-0254` 在公开发布前完成抢救：指标只读发现规范主名定为 `metric_search` / `metric_get`（旧名仅保留调用兼容）；接入包解除 `basename === 'lucy-connect'` 目录死锁并支持可配置 MCP `serverName`。

## 非目标与边界

不在 `0.42` 改动任何已发布存量 MCP 工具名（如 `lucy_query` / `lucy_catalog`）、存量 `access.yaml` 内置角色 ID、HTTP Header/Cookie 或宿主机 `LUCY_*` 环境变量；全链路白标扩展归 `v0.43.0`（[REQ-0261](REQ-0261-configurable-system-branding-v2.md)），存量协议全面去代号归 `v0.45.0`（[REQ-0252](REQ-0252-mcp-tool-registry-and-compatibility.md)／[REQ-0262](REQ-0262-system-functional-contracts-decodenaming.md)）。

## 关联

- [常青需求池](../README.md)
- [v0.42.0 发版范围单](../../releases/v0.42.0-scope.md)
- [REQ-0261 全链路可配置品牌外观补全](REQ-0261-configurable-system-branding-v2.md)
- [REQ-0262 非 MCP 系统功能契约与内置标识去项目名化迁移](REQ-0262-system-functional-contracts-decodenaming.md)
