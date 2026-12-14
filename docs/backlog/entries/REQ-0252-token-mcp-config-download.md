# REQ-0252：Token 签发成功页下载 MCP 配置文件

| 字段 | 内容 |
|---|---|
| 稳定 ID | `REQ-0252` |
| 历史别名 | — |
| 类型 | 需求 |
| 优先级 | `P1`（`v0.43.0` 同列车非核心·访问交付轻量 UX；不入指标清单核心分母） |
| 漏斗阶段 | `S1｜`（以 Spec 头部为唯一事实源） |
| 目标版本 | `v0.43.0` |
| 关联 Spec | [`lucy-20261214-token-mcp-config-download-spec.md`](../../specs/lucy-20261214-token-mcp-config-download-spec.md) |
| 关联 Plan | [`lucy-20261214-token-mcp-config-download-plan.md`](../../plans/lucy-20261214-token-mcp-config-download-plan.md) |
| 前置依赖 | 既有 Token 签发成功页客户端片段（`NewToken`＋`buildClientSnippets`／`buildMcpConfig`／`buildCodexMcpToml`）；不改 Token API |
| 授权边界 | 2026-12-14 委托人提出「Token 生成界面增加下载配置文件按钮以便发给对方」并要求写入 `0.43` 设计；本条仅完成常青池挂号＋Spec／Plan 草案落盘；**未获终稿确权（S2）与开发授权（S3）**；未授权前禁止修改运行代码；≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |

## 背景与问题

管理员在 `/admin/agents/:userId/tokens/new`（或 `/admin/tokens/new`）签发 Token 后，成功页已提供按客户端（Hermes／Claude Code／Codex／通用）切换的 MCP 配置片段与「复制当前配置」。现场交付时，治理方经常需要把配置**作为文件**发给问数方（企业微信／邮件／网盘），仅靠剪贴板粘贴易丢格式、不便存档，也不便于对方直接落盘到 `mcp.json`／`.mcp.json`／`config.toml`。

## 本条定位与轻量边界

本条定位为 **Token 首次明文展示页的轻量交付 UX**：

- **纳入范围**：
  1. 在「Token 已生成」且 MCP Endpoint 可用、可渲染客户端片段时，于「复制当前配置」旁增加次按钮「下载配置文件」。
  2. 下载内容＝当前选中客户端 Tab 的配置正文（与预览区／复制内容字节一致，含一次性明文 Token）。
  3. 按客户端给出确定性文件名（见 Spec）；纯浏览器 `Blob` 下载，不新增后端 API。
- **明确不做**：
  - 不改 Token 签发 API、过期策略、runtimeAck 语义；
  - 不改 MCP Endpoint 解析与 `buildMcpConfig`／`buildCodexMcpToml` 片段合同（本条只消费既有片段）；
  - 不扩展 Onboarding／Connections 等其他复制面（可后续差集另立）；
  - 不提供「一次打包四客户端 ZIP」、加密附件、站内发信／IM 直达；
  - 不改导航 IA。

## 验收意向（摘要）

详见配对 Spec SC-01–SC-06：按钮可见与禁用边界、文件名、内容与当前 Tab 一致、复制主路径仍可用、组件单测＋浏览器冒烟、文档门禁。

## 变更

- 2026-12-14：依委托人现场建议入池并起草 Spec／Plan（目标列车 `v0.43.0`）；阶段 `S1`。
