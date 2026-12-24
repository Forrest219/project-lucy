# 全链路可配置品牌外观与默认占位解耦（Branding v2）Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v1.0 |
| 日期 | 2026-12-16 |
| 稳定 ID | REQ-0261 |
| 架构对齐 | MCP §2.2 |
| 目标版本 | v0.43.0 |
| 本次优化计划版本 | v0.43.0 |
| 优先级 | P0（人类显性可见面全链路品牌可配置闭环） |
| 状态 | S5｜终稿已确权（2026-12-16 Codex CLI 终审 PASS）；开发授权已获得；UAT PASS WITH FINDINGS 已收口 |
| 授权边界 | 已获 S2 终稿确权与 S3 开发授权，允许按配对 Spec 改运行代码；不增删导航；UAT 须独立取证 |
| 测试套件 | [UAT-SUITE-CONFIGURABLE-SYSTEM-BRANDING-V2](../qa/uat/suites/configurable-system-branding-v2/suite.md) · PASS WITH FINDINGS |
| 验收 | [Spec](../specs/lucy-20261212-configurable-system-branding-v2-spec.md) SC-01–SC-10；[跑次](../qa/uat/suites/configurable-system-branding-v2/runs/2026-12-16-cursor-req0261-branding-v2.md) |

## 目标

在 `v0.43.0` 完成用户可配置品牌外观的全链路收口：在保持 `webui/config/branding.yaml` v1 零迁移兼容与「默认值不落盘（暂用 `Lucy` 占位）」的前提下，补齐纯产品简称 `productName` 与客户端配置标识 `brandSlug`，将浏览器 `<title>`／Favicon、SMTP 邮件主题与正文、接入／Token／调试台页面提示、外发 Agent 提示词（`authoringHowTo`）、客户端配置生成器 `serverName`（`setupAssistant`）及 `/help` 抬头全部接入单一品牌事实源，并严格保持与 MCP 协议工具名及权限配置的正交隔离。

## 开工前置

1. 配对 Spec（含 `/admin/branding` 交互合同与 Q1–Q6 评审）通过终稿确权（S2），并另获委托人运行开发授权（S3）。
2. 与 `v0.43.0` `REQ-0260`（`/help` 立项前缀止血与 6 态受控读取表）基线对齐，明确 WebUI 配置片段（`setupAssistant.ts`）与 `lucy-connect` 接入包为两个独立生成器，不在 `0.43` 引入任何导航 IA 变更（复用既有 `/admin/branding` 路由）。
3. 最低充分夹具档 `lean`（引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)），复用本机已有 Docker named volume，邮件验证挂载既有 `deploy/compose/docker-compose.smtp.yml` 本地捕获夹具。

## 后续实施步骤（开发授权后执行）

1. **服务端品牌模型与 API 扩展**：在 `webui/server/branding.ts` 扩展 `productName` 与 `brandSlug` 校验、v1 自动派生、写屏障缓存与配置审计，保持默认值不落盘及 SVG 拒绝红线，补齐 SC-01／02／07／08 单测。
2. **SMTP 通知邮件模板品牌化**：改造 `webui/server/notifications/template.ts` 与 `worker.ts`，将生效 `productName` 传入三类邮件主题与正文渲染，增加配置异常时 `"数据治理平台"` 安全回退，补齐 SC-03 集成测试。
3. **前端壳层 `<title>`／Favicon 与 `/admin/branding` 表单联动**：在 `useBranding.ts`、`App.tsx`、`Login.tsx` 接入 `document.title` 与同源位图 Favicon 同步及清空恢复；在 `BrandingSettings.tsx` 补齐 `productName` 与 `brandSlug` 输入及预览，遵守按钮规范与翻译防御（SC-04）。
4. **散落文案、外发提示词与客户端配置片段收口**：更新 `setupAssistant.ts`、`authoringHowTo.ts`、`Onboarding.tsx`、`Step6ConnectAgent.tsx`、`NewToken.tsx`、`McpPlayground.tsx` 与 `/help` 抬头消费生效品牌或协议中性词，补齐 SC-05／06／09／10 验证。

## 验收

按配对 Spec SC-01–SC-10 逐项取证：
- **Day-0（第一梯队，5–10 分钟）**：在 Docker `lean` + SMTP 夹具栈上，使用真实前台浏览器打开 `/admin/branding`（分列记录导航至表单就绪耗时与 `/api/branding` API 耗时），修改产品简称、配置标识与 PNG Logo，核对侧栏、浏览器标题／Favicon、生成的 MCP 配置片段键名及一封真实 SMTP 测试邮件全部同步变更为新品牌，且同一 Agent Token 纯 MCP 查数主路径 100% 正常成交。
- **完整回归**：覆盖清空回退默认占位、v1 存量配置文件兼容、非法 SVG／slug 400 拒绝、品牌文件异常回退及静态门禁全绿。

## 浏览器验证

- 路由：/admin/branding
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8
- 证据：docs/reviews/2026-12-16-req0261-branding-browser.md

## 2026-12-24 通用连接名回归（SC-01、SC-05）

基于 `f8d96ddf` 的本地工作区，使用前台 Chrome（1440×940，确认页面可见且持有焦点）、独立 Vite 与 Fastify 夹具。品牌设置实际读写临时配置，Token 签发使用模拟响应。每次重新进入签发页，逐个下载 Hermes、Claude Code、Codex、通用客户端配置。12 份文件均与页面片段一致，JSON 服务键和 TOML 节名符合预期。

| 场景 | 导航到标签输入框或连接名预览可见（ms） | GET /api/branding（ms，逐次） | 结果 |
|---|---:|---|---|
| 首次进入签发页 | 690 | 7 | `semantic-data-agent` |
| 品牌外观 | 894 | 9、9 | 保存前缀 `mj` |
| 再次进入签发页 | 126 | 6 | `mj-data-agent` |
| 品牌外观 | 889 | 5、12 | 清空前缀，未配置自定义产品名或标题 |
| 恢复后进入签发页 | 123 | 5 | `semantic-data-agent` |

本次为开发回归。未执行完整品牌 UAT、Docker 纯 MCP 对照或 SMTP 验收，沿用历史阶段记录。

## 完成定义

- 当前阶段（本轮）：落盘 `REQ-0261` Spec／Plan 并标注 `v0.43.0` 版本标签，通过单文件及全量文档形态、术语与 IA 边界门禁；不改运行代码、不产生假 UAT 结果。
- 功能收口阶段（后续授权实施后）：SC-01–SC-10 取得自动化单测、Docker 纯 MCP 正交对照、本地 SMTP 实测及真实前台浏览器（含 `E1–E8` 完整覆盖与页面／API 分列计时）落盘证据后推进至 `S5`。本条收口不表示可上线。

## 风险

| 风险 | 缓解与验收约束 |
|---|---|
| 纯中文产品名被直接拼进客户端 `.mcp.json` `serverName` 导致部分宿主配置解析报错 | `effectiveBrandSlug` 强制只输出 `/^[a-z](?:[a-z0-9-]{0,30}[a-z0-9])$/`，纯中文／数字开头／尾连字符等异常输入经统一规范化失败后安全回退 ASCII 默认值（SC-05），且不改写既有宿主登记 |
| 自定义 Favicon 引入 SVG 脚本执行或删除 Logo 后浏览器缓存旧图标不回退 | 继续硬禁 SVG（仅允许魔数校验通过的 PNG／JPEG／GIF），图标 URL 绑定 `updatedAt` 版本参数，删除时显式重置默认图标节点（SC-04） |
| 有人误把品牌名注入进 MCP 工具名或错误码，导致客户改名破坏 Agent 协议 | SC-09 强制在改名后执行纯 MCP `tools/list` 与查询快照等价断言，严守展示层与协议层正交红线 |
