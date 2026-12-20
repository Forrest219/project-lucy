# UAT-SUITE-REQ0283-TOKEN-CONFIG-DOWNLOAD 跑次报告（2026-12-18）

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-REQ0283-TOKEN-CONFIG-DOWNLOAD 跑次报告 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-18 |
| 撰写人 | MiniMax Code（mavis） |
| 委托人 | xingchen |
| 基于材料 | Spec v1.3 SC-01–SC-06；Plan v1.3；[suite.md](../suite.md)／[cases.md](../cases.md)；[2026-12-18 浏览器冒烟与验收记录](../../../../../reviews/2026-12-18-req0283-token-config-download-smoke.md)（同候选证据复用） |
| 适用范围 | REQ-0283 测试台正式跑次（轻量 strict 套件，2026-12-18 为 S5 收口登记）；不代替远端 CI、发布取证或上线授权 |
| 输出位置 | `docs/qa/uat/suites/req0283-token-config-download/runs/2026-12-18-mavis-req0283-token-config-download.md` |
| 结果 | **PASS WITH FINDINGS** |
| 候选 | 代码提交 `3adb0ae933e08949d0d38055e93defe86e82eba8`（分支 `feat/req0283-token-mcp-config-download`，基于 `origin/main` `11f8dbdf`）；已随 PR #142 以 merge commit `20e3c1506a3ea5cc2b12ebea4b6448d87f6cb627` 合入 `main`；运行代码与 `main` 逐文件一致（见 §6） |
| 候选镜像 | `project-lucy:req0283-lean`（`sha256:376e43c55577ecf27cca45bd870f38e0bcaf404f9ae9699b85758abd6524fa9d`，`linux/arm64`）；`/api/health` `gitSha=3adb0ae933e08949d0d38055e93defe86e82eba8`、`gitDirty=false` |
| 环境 | 独立 compose 项目 `lucy-req0283-lean`；`lean` 档（`deploy/compose/docker-compose.demo.yml` ＋ gitignored 覆盖 `inbox/compose-req0283-override.yml`，后者仅改本地镜像标签）；named volume `lucy-req0283-lean_lucy-demo-data` 保留；跑后 `docker compose ... down`（未 `down -v`） |
| 入口 | WebUI `http://127.0.0.1:55183`；MCP Proxy `http://127.0.0.1:57883/mcp` |
| 浏览器 | Google Chrome `159.0.8154.107` **真实前台**（`headless:false`），视口 `1440×900`；`acceptDownloads:true`；剪贴板经浏览器权限读写验证 |
| 身份 | 管理员（首次认领使用只读凭据文件路径 `deploy/compose/secrets/webui-bootstrap-token`，内容未入库、未打印）；夹具 Agent `demo_agent` |
| MIP | `exempt`：REQ-0283 仅为 Token 签发成功页的浏览器端 Blob 下载 UX，不改 MCP 查询执行算法、权限面或响应提交；不主张问询性能预算 |
| 远端 CI | PR #142 最终 SHA `d0c74aa5` 20/20 作业通过（含四项必检与 `ci-required`）；本跑次证据取自其运行代码前端候选 `3adb0ae9` |

## 1. 环境与隔离边界

- 隔离栈：`docker compose -p lucy-req0283-lean -f deploy/compose/docker-compose.demo.yml -f inbox/compose-req0283-override.yml up -d --no-build`；WebUI `55183`／MCP `57883`。三阶段通过 `compose up -d` 切换 `LUCY_PUBLIC_MCP_URL`：configured（`http://127.0.0.1:57883/mcp`）、unavailable（`not-a-url`）、fallback（空白值，服务端 trim 后走本地 fallback），共用同一镜像与隔离卷。
- 脚本：`inbox/req0283-smoke.mjs`（三阶段：`configured`／`unavailable`／`fallback`）与 `inbox/req0283-timing.mjs`（无注入延迟计时），位于 gitignored `inbox/`；未入库。
- 跑后清理：已执行 `docker compose -p lucy-req0283-lean ... down`；`docker ps -a` 无 `req0283` 残留容器；named volume 按治理默认保留。

## 2. 浏览器与 API 分列计时

真实前台 Chrome `159.0.8154.107`，视口 `1440×900`，无注入延迟（数据来自 [phase-timing.json](../../../../../reviews/evidence/2026-12-18-req0283-token-config-download/phase-timing.json)）。

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 98 ms | 6 ms |

原始观测与说明：

- 表内浏览器耗时＝`/admin/agents/demo_agent/tokens/new` 进入 → 表单标题可见（E1 前置）98 ms；表内 API 耗时取同一次导航窗口中较慢的 `/api/*` Resource Timing：`/api/branding` 6 ms（同窗 `/api/auth/status` 3 ms、`/api/project` 3 ms）。
- 同一隔离栈、同一前台会话的分里程碑计时（浏览器耗时／API 耗时）：

| 里程碑 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| `/admin/agents/:id/tokens/new` 进入 → 表单标题可见（E1 前置） | 前台 | 98 ms | `/api/auth/status` 3 ms · `/api/branding` 6 ms · `/api/project` 3 ms |
| 点击「生成 Token」→ 成功页下载按钮可见（E4） | 前台 | 91 ms | `POST /api/admin/agents/demo_agent/tokens` 33 ms |
| 点击「下载配置文件」→ 收到 `download` 事件（E4） | 前台 | 33 ms | 未发请求（浏览器本地 Blob／object URL） |
| 点击「下载配置文件」→ 成功 Toast 可见（E4） | 前台 | 73 ms | 未发请求 |
| 点击「复制当前配置」→ 复制 Toast 可见（E4） | 前台 | 84 ms | 未发请求 |
| `/admin/tokens/new` 进入 → 表单标题可见（E7 前置） | 前台 | 109 ms | `/api/auth/status` 3 ms · `/api/branding` 5 ms · `/api/project` 3 ms |
| 点击「生成 Token」→ 成功页下载按钮可见（E10） | 前台 | 93 ms | `POST /api/admin/agents/demo_agent/tokens` 29 ms |
| 点击「下载配置文件」→ 收到 `download` 事件（E10） | 前台 | 13 ms | 未发请求 |
| 点击「下载配置文件」→ 成功 Toast 可见（E10） | 前台 | 67 ms | 未发请求 |
| 点击「复制当前配置」→ 复制 Toast 可见（E10） | 前台 | 85 ms | 未发请求 |

- 补充（非性能基线）：E2／E8「生成中…」在点击后 41 ms／47 ms 观测到（随后等待测试注入的 900 ms 延迟，985 ms／966 ms 不计入性能）；Endpoint 不可用阶段 E3 67 ms（API 64 ms）、E9 58 ms（API 54 ms）；fallback 阶段 E6 64 ms（API 59 ms）、E12 60 ms（API 55 ms），下载手势 36 ms／28 ms。以上为当次本机实测，不是预算门禁。

## 3. 逐用例

| 用例 | 结果 | 证据要点 |
|---|---|---|
| `TCD-R0` | **PASS** | `/api/health` `gitSha=3adb0ae933e08949d0d38055e93defe86e82eba8`、`gitDirty=false`；镜像 `project-lucy:req0283-lean` `sha256:376e43c5…`（`linux/arm64`）；隔离项目 `lucy-req0283-lean`，端口 `55183`／`57883`；Chrome `159.0.8154.107` 前台 1440×900；跑后 `down` 保留卷、无残留容器 |
| `TCD-01` | **PASS** | 单测：`token-config-download.test.ts`＋`new-token.test.tsx` 30/30（[sc01-sc04-vitest.txt](../../../../../reviews/evidence/2026-12-18-req0283-token-config-download/sc01-sc04-vitest.txt)）；浏览器 `E4E5E6.btn`／`.copy`／`.primary`、`E10E11E12.btn`／`.copy`／`.primary`：下载按钮与复制按钮并列且同为 `pl-btn--secondary`，文案「下载配置文件」、`aria-label="下载当前配置文件"`；全页 `.pl-btn--primary` 仅 1 个「我已保存，关闭」 |
| `TCD-02` | **PASS** | 单测覆盖文件名安全化、生成时刻到秒、恒 `.txt`、正文透传；浏览器下载文件名 `Lucy-WebUI-token-demo_agent-20261217-080000.txt`（`productTitle=Lucy WebUI`、`agentId=demo_agent`，按本地墙钟 UTC+8 确定性生成）；Hermes 正文 247 字符、Codex 正文 208 字符（fallback 栈 246／207），两 Tab 下载正文分别与 `snippet-active` 预览逐字符相等，切 Tab 后正文变、文件名不变；[phase-configured.json](../../../../../reviews/evidence/2026-12-18-req0283-token-config-download/phase-configured.json) |
| `TCD-03` | **PASS** | 单测 `REQ-0283: hides download button when MCP endpoint is unavailable`；真实栈 `LUCY_PUBLIC_MCP_URL=not-a-url` 阶段 E3／E9：明文＋诊断（`must be a valid absolute URL.`）、无片段区、无下载按钮、唯一 primary；[phase-unavailable.json](../../../../../reviews/evidence/2026-12-18-req0283-token-config-download/phase-unavailable.json)、[unavailable-E3-endpoint-unavailable.png](../../../../../reviews/evidence/2026-12-18-req0283-token-config-download/unavailable-E3-endpoint-unavailable.png)、[unavailable-E9-endpoint-unavailable.png](../../../../../reviews/evidence/2026-12-18-req0283-token-config-download/unavailable-E9-endpoint-unavailable.png) |
| `TCD-04` | **PASS** | 既有 `new-token.test.tsx` 全部用例 30/30（含非安全上下文降级）；浏览器 `E4E5E6.copyPath`／`E10E11E12.copyPath`：剪贴板正文＝当前预览，Toast「客户端配置已复制」 |
| `TCD-05` | **PASS** | E1–E12 全状态（configured 46 checks／unavailable 8 checks／fallback 30 checks）；下载手势收到 `download` 事件；成功 Toast「配置文件已下载，请通过安全渠道发给对方」；12 张 1440×900 截图；分列计时见 §2。截图：[configured-E1-form.png](../../../../../reviews/evidence/2026-12-18-req0283-token-config-download/configured-E1-form.png)、[configured-E7-form.png](../../../../../reviews/evidence/2026-12-18-req0283-token-config-download/configured-E7-form.png)、[configured-E3-sign-failure-toast.png](../../../../../reviews/evidence/2026-12-18-req0283-token-config-download/configured-E3-sign-failure-toast.png)、[configured-E4E5E6-success.png](../../../../../reviews/evidence/2026-12-18-req0283-token-config-download/configured-E4E5E6-success.png)、[configured-E10E11E12-success.png](../../../../../reviews/evidence/2026-12-18-req0283-token-config-download/configured-E10E11E12-success.png)、[configured-E6-runtimeack-warning.png](../../../../../reviews/evidence/2026-12-18-req0283-token-config-download/configured-E6-runtimeack-warning.png)、[configured-E12-runtimeack-warning.png](../../../../../reviews/evidence/2026-12-18-req0283-token-config-download/configured-E12-runtimeack-warning.png)、[fallback-E6Fallback-success.png](../../../../../reviews/evidence/2026-12-18-req0283-token-config-download/fallback-E6Fallback-success.png)、[fallback-E12Fallback-success.png](../../../../../reviews/evidence/2026-12-18-req0283-token-config-download/fallback-E12Fallback-success.png)；阶段 JSON：[phase-configured.json](../../../../../reviews/evidence/2026-12-18-req0283-token-config-download/phase-configured.json)、[phase-unavailable.json](../../../../../reviews/evidence/2026-12-18-req0283-token-config-download/phase-unavailable.json)、[phase-fallback.json](../../../../../reviews/evidence/2026-12-18-req0283-token-config-download/phase-fallback.json)、[phase-timing.json](../../../../../reviews/evidence/2026-12-18-req0283-token-config-download/phase-timing.json) |
| `TCD-06` | **PASS** | 单测 `REQ-0283: failed download shows a guided error toast instead of failing silently`（`downloadTextFile` 返回失败时弹「配置文件下载失败，请改用「复制当前配置」」且不弹成功 Toast，复制按钮仍可用）与 helper 单测（`URL.createObjectURL` 抛错返回失败而非静默），均含于 [sc01-sc04-vitest.txt](../../../../../reviews/evidence/2026-12-18-req0283-token-config-download/sc01-sc04-vitest.txt) |
| `TCD-07` | **PASS** | SC-06 证据初跑（候选 `3adb0ae9`）：`lint:spec-docs`、`lint:e2e-ledger`、`pm:gaps:check` 与 WebUI `lint:terminology`／`lint:ia-boundary`／`lint:url-driven-input`／`lint:copy-surfaces`／`lint:button-feedback`／`lint:design-system`、`typecheck`、`build` 0 新增违规（[sc06-gates.txt](../../../../../reviews/evidence/2026-12-18-req0283-token-config-download/sc06-gates.txt)、[webui-typecheck.txt](../../../../../reviews/evidence/2026-12-18-req0283-token-config-download/webui-typecheck.txt)、[webui-build.txt](../../../../../reviews/evidence/2026-12-18-req0283-token-config-download/webui-build.txt)）；合入后成文与登记门禁见[收口记录](../../../../../reviews/2026-12-18-req0283-s5-closure-record.md) §4 |

## 4. Findings

1. **F-01 文件名时间段来源为 `created` 日期粒度**：当前 Token 签发 API 的 `created` 为日期粒度（`new Date().toISOString().slice(0, 10)`，如 `2026-12-17`）。`Date.parse` 将其视为 UTC 零点，因此 UTC+8 本地墙钟为当日 `08:00:00`，文件名时间段呈现 `YYYYMMDD-080000`。这符合 Spec §3.2「解析 `created` 为浏览器本地墙钟；不可解析时回退点击瞬间」的公式，文件名对同次签发稳定；若后续 Token API 改为精确时间戳，文件名无需改代码即自然精确到秒。本条不改 Token API。
2. **F-02 `runtimeAck=false` 为受控模拟**：健康 lean 栈不能自然产生 `runtimeAck=false`，E6／E12 的告警可见性由 Playwright 拦截并改写 `POST /api/admin/agents/*/tokens` 响应的 `runtimeAck` 布尔值（其余响应体与全部数据为真实后端），用于验证「告警可见且不阻断下载／复制」；未主张该分支为全真自然产生。
3. **F-03 E9 失败 Toast 截图复用**：真实 409 重复 label 的失败 Toast 由 agent 路由 E3 截图 `configured-E3-sign-failure-toast.png` 代表；`/admin/tokens/new` 的 E9 另留 Endpoint 不可用截图 `unavailable-E9-endpoint-unavailable.png`，签发失败 Toast 与 E3 共用同一组件行为。
4. **F-04 证据候选为合入前代码提交**：浏览器与单测证据取得于候选 `3adb0ae9`；合入 `main` 的 merge commit `20e3c150` 仅解决文档冲突，`webui/src`／`webui/server`／`webui/scripts`／`webui/package.json` 与 `3adb0ae9` 逐文件一致，未重新构建镜像复跑。本跑次只主张该候选与 `main` 等价，不代替后续发布候选镜像取证。
5. **F-05 套件为收口登记**：本套件于 2026-12-18 按 S5 收口计划登记，复用当日真实前台冒烟证据；不新增未覆盖范围，不主张 Onboarding／Connections 下载等「不在本条出口」的旅程。

## 5. 清理

- 会话结束对 `lucy-req0283-lean` 执行 `docker compose ... down`，未 `down -v`；named volume `lucy-req0283-lean_lucy-demo-data` 保留，不主张可直接用于其他验收。
- `docker ps -a` 无 `req0283` 残留容器；未改共享 demo compose 项目的镜像与卷。

## 6. 候选与合入等价核对

- `git diff --stat 3adb0ae9 20e3c150 -- webui/src webui/server webui/scripts webui/package.json` 为空（运行代码零差异）；`webui/` 下唯一差异为 `webui/docs/plans/review-REQ-0137-REQ-0285-v0.3-r2.md`（文档，与 REQ-0283 无关）。
- 未改 Token 后端签发 API、MCP Proxy、`navigation.ts`、`VERSION`；改动面为 `webui/src/lib/tokenConfigDownload.ts`（新增）、`webui/src/pages/admin/NewToken.tsx`、两份单测与 `webui/scripts/download-surfaces.manifest.json`。
- [收口记录](../../../../../reviews/2026-12-18-req0283-s5-closure-record.md) · [Spec](../../../../../specs/lucy-20261214-token-mcp-config-download-spec.md) · [Plan](../../../../../plans/lucy-20261214-token-mcp-config-download-plan.md) · [冒烟与验收记录](../../../../../reviews/2026-12-18-req0283-token-config-download-smoke.md)
