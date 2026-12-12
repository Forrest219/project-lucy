# REQ-0261 全链路可配置品牌外观与默认占位解耦（Branding v2）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文，不是功能 Spec |
| 稳定 ID | `REQ-0261` |
| 类型 | 需求 |
| 优先级 | P0（人类显性可见面：`v0.43.0` 全链路品牌可配置闭环；不入 0.40 五道闸历史分母） |
| 阶段 | S1 |
| 目标版本 | v0.43.0 |
| 关联制品 | [Spec](../../specs/lucy-20261212-configurable-system-branding-v2-spec.md) · [Plan](../../plans/lucy-20261212-configurable-system-branding-v2-plan.md) · 前序基础 `webui/docs/126-customer-branding-logo-config-spec.md` |
| 授权边界 | 2026-12-12 委托人批准去代号分层建议并指定长期演进的品牌配置闭环挂 `v0.43.0`，授权起草 Spec 套件；本次仅完成文档起草，终稿未确权，未获运行代码开发授权，未执行 UAT |

## 来源与背景

系统虽已具备 `/admin/branding`（`webui/config/branding.yaml`）配置客户 Logo、产品名称与副标题，但目前仅侧栏与登录框消费了该配置，且仅有 `"Lucy WebUI"` 复合标题而缺少纯产品名字段，导致浏览器 `<title>`／Favicon、SMTP 通知邮件主题与正文、接入向导／新建 Token／MCP 调试台提示、外发 Agent 辅助提示词（`authoringHowTo.ts`）、客户端配置生成器 `serverName`（`setupAssistant.ts`）以及 `/help` 抬头仍硬编码 `"Lucy"`，形成「半截白标」。

## 期望方向

在保持 `branding.yaml` v1 零迁移向后兼容与「默认值不落盘（未配置时暂用 `Lucy` 占位）」的前提下，补齐纯产品名 `productName`（默认 `"Lucy"`）与 ASCII 标识 `brandSlug`（默认 `"lucy"`），一次性收口上述 6 处漏网用户展示面，使白标交付完整闭环，且未来正式商业定名时只需修改单一默认常量即可全局切换。品牌配置与系统功能／MCP 协议工具名严格正交隔离。

## 非目标与边界

不增删改任何一级分组、二级菜单或页内分页 Tab（复用既有 `/admin/branding`）；不改变任何 MCP 工具名、Resource URI、内置 Role ID、API 机器字段名或 `LUCY_*` 环境变量；不支持 SVG Logo（维持位图 XSS 安全红线）。

## 关联

- [常青需求池](../README.md)
- [v0.43.0 发版范围单](../../releases/v0.43.0-scope.md)
- [REQ-0260 代号泄漏快速止血与未公开接口抢救](REQ-0260-codename-leak-quick-stop-bleeding.md)
- [REQ-0262 非 MCP 系统功能契约与内置标识去项目名化迁移](REQ-0262-system-functional-contracts-decodenaming.md)
