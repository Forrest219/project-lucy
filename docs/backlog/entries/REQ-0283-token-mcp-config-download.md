# REQ-0283：Token 签发成功页下载 MCP 配置文件

| 字段 | 内容 |
|---|---|
| 稳定 ID | `REQ-0283` |
| 历史别名 | 旧 PR #75 曾误用稳定 ID `REQ-0252`；该号现属 MCP 工具注册表，本条自 2026-12-17 起使用 `REQ-0283` |
| 类型 | 需求 |
| 优先级 | `P1`（`v0.44.0` 同列车非核心·访问交付轻量 UX；不入核心分母） |
| 漏斗阶段 | `S5｜`（以 Spec 头部为唯一事实源；功能合同已收口，测试台跑次 `PASS WITH FINDINGS`） |
| 目标版本 | `v0.44.0` |
| 关联 Spec | [`lucy-20261214-token-mcp-config-download-spec.md`](../../specs/lucy-20261214-token-mcp-config-download-spec.md)（v1.3） |
| 关联 Plan | [`lucy-20261214-token-mcp-config-download-plan.md`](../../plans/lucy-20261214-token-mcp-config-download-plan.md)（v1.3） |
| UAT 套件 | [`UAT-SUITE-REQ0283-TOKEN-CONFIG-DOWNLOAD`](../../qa/uat/suites/req0283-token-config-download/suite.md) · **PASS WITH FINDINGS**（[2026-12-18 跑次](../../qa/uat/suites/req0283-token-config-download/runs/2026-12-18-mavis-req0283-token-config-download.md)） · [S5 收口记录](../../reviews/2026-12-18-req0283-s5-closure-record.md) |
| 前置依赖 | 既有 Token 签发成功页客户端片段（`NewToken`＋`buildClientSnippets`／`buildMcpConfig`／`buildCodexMcpToml`）；品牌外观 `productTitle`（`/api/branding`／`useBranding`）；不改 Token API |
| 授权边界 | 2026-12-14 委托人明示「批准定稿，启动开发」→ 终稿确权（S2）＋开发授权（S3）已获得；[S2](../../reviews/2026-12-14-req0283-s2-final-confirmation.md) · [S3](../../reviews/2026-12-14-req0283-s3-development-authorization.md)。2026-12-17 委托人批准改挂 `v0.44.0`。2026-12-18 分支 `feat/req0283-token-mcp-config-download`（代码提交 `3adb0ae9`）完成 WebUI 实现与 SC-01–SC-06 取证（[冒烟与验收记录](../../reviews/2026-12-18-req0283-token-config-download-smoke.md)），运行代码已随 PR #142（merge `20e3c150`）合入 `main`；登记轻量测试台套件 `UAT-SUITE-REQ0283-TOKEN-CONFIG-DOWNLOAD` 并落 2026-12-18 跑次 `PASS WITH FINDINGS`，功能合同收口 S5（[收口记录](../../reviews/2026-12-18-req0283-s5-closure-record.md)）；旧 PR #75 目标是已封存的 `lucy-v0.43`，不得整支回并。≠ 可上线；≠ 发布取证 |

## 背景与问题

管理员在 `/admin/agents/:userId/tokens/new`（或 `/admin/tokens/new`）签发 Token 后，成功页已提供按客户端（Hermes／Claude Code／Codex／通用）切换的 MCP 配置片段与「复制当前配置」。现场交付时，治理方经常需要把配置**作为文件**发给问数方（企业微信／邮件／网盘），仅靠剪贴板粘贴易丢格式、不便存档，也不便于对方直接落盘到 `mcp.json`／`.mcp.json`／`config.toml`。

## 本条定位与轻量边界

本条定位为 **Token 首次明文展示页的轻量交付 UX**：

- **纳入范围**：
  1. 在「Token 已生成」且 MCP Endpoint 可用、可渲染客户端片段时，于「复制当前配置」旁增加次按钮「下载配置文件」。
  2. 下载内容＝当前选中客户端 Tab 的配置正文（与预览区／复制内容字节一致，含一次性明文 Token）；扩展名统一 `.txt`。
  3. 文件名＝`{branding.productTitle 安全化}-token-{agentId}-{yyyyMMdd-HHmmss}.txt`；纯浏览器 `Blob` 下载，不新增后端 API。
- **明确不做**：
  - 不改 Token 签发 API、过期策略、runtimeAck 语义；
  - 不改 MCP Endpoint 解析与 `buildMcpConfig`／`buildCodexMcpToml` 片段合同（本条只消费既有片段）；
  - 不按客户端分发 `.json`／`.toml` 扩展名；
  - 不扩展 Onboarding／Connections 等其他复制面（可后续差集另立）；
  - 不提供「一次打包四客户端 ZIP」、加密附件、站内发信／IM 直达；
  - 不改导航 IA。

## 验收意向（摘要）

详见配对 Spec SC-01–SC-06：按钮可见与禁用边界、命名公式／统一 `.txt`、正文与当前 Tab 一致、复制主路径仍可用、组件单测＋浏览器冒烟、文档门禁。

## 变更

- 2026-12-14：依委托人现场建议入池并起草 Spec／Plan（目标列车 `v0.43.0`）；同日 Spec／Plan 升 v0.2-draft，采纳命名与统一 `.txt` 三项建议；同日委托人「批准定稿，启动开发」→ S2／S3，阶段 `S3`。
- 2026-12-17：委托人批准不再作为 `v0.43.0` 项，改挂 `v0.44.0`。稳定 ID 改为 `REQ-0283`，避免与现行列车中的 MCP 工具注册表 `REQ-0252` 冲突。阶段仍为 `S3`；代码未合入 `main`。
- 2026-12-18：从 `origin/main` `11f8dbdf` 开单任务短分支 `feat/req0283-token-mcp-config-download`，只移植旧 PR #75 的 WebUI 面（`54f07865`／`fa322b46` 行为），保留 v0.43.0 成功页逻辑；代码提交 `3adb0ae9`。SC-01–SC-04 单测 30/30 通过、typecheck／build 通过；SC-05 Docker lean 真实前台 Chrome 1440×900 冒烟 E1–E12 通过；SC-06 门禁 0 新增违规。Spec／Plan 升 v1.2，阶段推进 `S4.1`（已交付待 UAT；未挂独立 UAT 套件，UAT NOT RUN；≠ `S5`；≠ UAT PASS；≠ 可上线）。
- 2026-12-18（收口）：运行代码随 PR #142（merge `20e3c150`）合入 `main`；登记轻量测试台套件 `UAT-SUITE-REQ0283-TOKEN-CONFIG-DOWNLOAD`（webui strict），落 2026-12-18 跑次 `PASS WITH FINDINGS`（TCD-R0、TCD-01–07 全 PASS），写 [S5 收口记录](../../reviews/2026-12-18-req0283-s5-closure-record.md)；Spec／Plan 升 v1.3，阶段推进 `S5`（功能合同已收口；≠ 可上线；≠ 发布取证）。
