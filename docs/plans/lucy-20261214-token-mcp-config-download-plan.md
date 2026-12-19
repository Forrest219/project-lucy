# Token 签发页 MCP 配置文件下载 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 | 实施 Plan |
| 稳定 ID | REQ-0283（[需求正文](../backlog/entries/REQ-0283-token-mcp-config-download.md)） |
| 版本 / 日期 | v1.3 / 2026-12-18 |
| 阶段 | S5 |
| 状态 | S5｜功能合同已收口：2026-12-14 委托人明示「批准定稿，启动开发」（[S2](../reviews/2026-12-14-req0283-s2-final-confirmation.md) · [S3](../reviews/2026-12-14-req0283-s3-development-authorization.md)）；2026-12-18 运行代码（提交 `3adb0ae9`）随 PR #142（merge `20e3c150`）合入 `main`，轻量测试台套件 [UAT-SUITE-REQ0283-TOKEN-CONFIG-DOWNLOAD](../qa/uat/suites/req0283-token-config-download/suite.md) 跑次 [PASS WITH FINDINGS](../qa/uat/suites/req0283-token-config-download/runs/2026-12-18-mavis-req0283-token-config-download.md)（TCD-R0、TCD-01–07 全 PASS）；保留 Finding 见[收口记录](../reviews/2026-12-18-req0283-s5-closure-record.md)。2026-12-17 改挂 `v0.44.0`。≠ 可上线；≠ 发布取证 |
| 授权边界 | 2026-12-14 终稿已确权且开发授权已获得；仅限 Spec 闭口范围改 WebUI。2026-12-18 功能合同已收口（S5）；本条收口不表示可上线 |
| 验收 | 2026-12-18 按 `origin/main` `11f8dbdf` 基线移植后实测：SC-01–SC-04 `token-config-download.test.ts`＋`new-token.test.tsx` 30/30 通过（[单测输出](../reviews/evidence/2026-12-18-req0283-token-config-download/sc01-sc04-vitest.txt)）；SC-05 Docker lean 真实前台 Chrome 1440×900 冒烟完成 E1–E12（[冒烟记录](../reviews/2026-12-18-req0283-token-config-download-smoke.md)）；SC-06 门禁重跑 0 新增违规。运行代码已随 PR #142（merge `20e3c150`）合入 `main`；2026-12-18 测试台套件跑次 `PASS WITH FINDINGS` 收口 S5（[收口记录](../reviews/2026-12-18-req0283-s5-closure-record.md)） |
| 配对 Spec | [`lucy-20261214-token-mcp-config-download-spec.md`](../specs/lucy-20261214-token-mcp-config-download-spec.md) |
| 夹具档 | `lean`（组件单测为主；可选 Docker demo lean 浏览器冒烟） |

## 目标

在不改 Token API、不改 MCP 片段生成合同、不改导航 IA 的前提下，于 Token 签发成功页为当前客户端 Tab 增加「下载配置文件」次按钮，使治理方可把含明文 Token 的 MCP 配置作为 **统一 `.txt` 文件**外发给问数方；文件名与 branding 产品名、Agent id、生成时刻对齐；同时保持「复制当前配置」主路径不变。

## 开工前置

1. 配对 Spec 完成交互确认（O1／O3 已按委托人建议关闭；余 O2／O4）并获得委托人 S2 终稿确权。
2. 获得委托人明示 S3 开发授权。
3. 工作分支从最新 `origin/main` 开单任务短分支，PR 回 `main`；禁止回并已封存的 `lucy-v0.43`；改动面仅限 WebUI Token 签发成功页与单测。

## 实施步骤

### Step 1：纯函数与下载辅助

- 抽出 `slugifyForDownloadFilename`、`formatLocalStamp`、`buildTokenConfigDownloadFilename(productTitle, agentId, createdIso)`（对齐 Spec §3.2）。
- 实现 `downloadTextFile({ filename, content })`：Blob type 固定 `text/plain;charset=utf-8` → object URL → 临时 `<a download>` → `revokeObjectURL`；失败抛错供 UI Toast。
- 单测覆盖：branding 产品名安全化、Agent id、生成时刻到秒、恒为 `.txt`、正文透传不改写。

### Step 2：成功页 UI

- 在片段区工具条「复制当前配置」旁增加 secondary「下载配置文件」：
  - `data-testid="snippet-download-button"`
  - `aria-label`：「下载当前配置文件」
- 读取 `useBranding()` 的 `productTitle`（与壳层一致）；`agentId`＝`targetUserId`；时间戳＝`generatedToken.created`。
- `onClick`：取 `activeSnippetContent`＋`buildTokenConfigDownloadFilename(...)` → 下载 → 成功 Toast「配置文件已下载，请通过安全渠道发给对方」；失败 Toast 引导改用复制。
- Endpoint 不可用分支保持不渲染片段区（从而不出现下载按钮）。
- 不改页脚唯一 primary「我已保存，关闭」。

### Step 3：回归与门禁

- 扩展 `webui/src/__tests__/new-token.test.tsx`：SC-01–SC-04（含 branding mock）。
- Docker lean 真实前台浏览器冒烟（SC-05）记为证据（[冒烟记录](../reviews/2026-12-18-req0283-token-config-download-smoke.md)）；2026-12-18 S5 收口时登记轻量测试台套件 `UAT-SUITE-REQ0283-TOKEN-CONFIG-DOWNLOAD` 并落跑次。
- 跑 `npm run lint:spec-docs -- --file` 对本 Spec／Plan；相关 design-system／术语门禁对改动面零新增违规（SC-06）。

## 浏览器验证

- 路由：/admin/agents/:userId/tokens/new、/admin/tokens/new
- 视口：1440×900
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12
- 证据：docs/reviews/2026-12-18-req0283-token-config-download-smoke.md

## 浏览器验证环境与结果

- 环境：Docker `lean`，`docker compose -p lucy-req0283-lean`，镜像 `project-lucy:req0283-lean`（`gitSha=3adb0ae9`、`gitDirty=false`），宿主端口 `55183`／`57883`
- 浏览器：Google Chrome `159.0.8154.107` 真实前台（headful），视口 1440×900
- 结果：E1–E12 全部通过（详见证据 §3–§4：分列计时、下载文件名／正文／Toast 与截图／JSON）；跑后已 `docker compose ... down`

## 验收

1. SC-01–SC-04：`new-token.test.tsx`（及下载辅助单测）全绿。
2. SC-05：若执行，须真实前台浏览器＋分列计时；未跑则记 `SKIPPED`／`NOT RUN`，不得主张旅程 UAT PASS。
3. SC-06：文档与改动面 lint 命令 exit 0。
4. `git diff` 确认未改 Token 服务端签发、MCP Proxy、导航 `navigation.ts`。

## 完成定义

- Spec SC-01–SC-06 具备可复现证据（SC-05 可按授权跳过但须显式登记）。
- 常青池／范围单／本 Plan 状态与 Spec「阶段」同码推进。
- 2026-12-18 S5 功能合同已收口：测试台跑次 `PASS WITH FINDINGS`（[跑次](../qa/uat/suites/req0283-token-config-download/runs/2026-12-18-mavis-req0283-token-config-download.md) · [收口记录](../reviews/2026-12-18-req0283-s5-closure-record.md)）；本条收口不表示可上线；≠ 指标清单第一批核心完成。

## 风险

| 风险 | 缓解 |
|---|---|
| 浏览器拦截下载／企业策略禁用 Blob | 失败 Toast＋保留复制主路径 |
| 文件含明文 Token 经不安全渠道外泄 | Toast 强调安全渠道；页头一次性明文告警不变；不提供关闭后二次下载 |
| Claude Code 期望 `.mcp.json` 隐藏名 | O1 默认 `mcp.json`；说明文案已提示落盘位置；委托人可改裁 |
| 与指标列车抢带宽 | 本条为同列车非核心轻量 UX；S3 授权可后置于指标 Wave 验证空窗 |
