# REQ-0283 Token 签发成功页 MCP 配置文件下载：组件单测与 Docker lean 前台浏览器冒烟记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0283 Token 配置文件下载验收与浏览器冒烟记录 |
| 文档类型 | Review（SC-01–SC-06 证据笔记） |
| 稳定 ID | REQ-0283（[需求正文](../backlog/entries/REQ-0283-token-mcp-config-download.md)） |
| 版本 / 日期 | v1.0 / 2026-12-18 |
| 配对 Spec / Plan | [Spec](../specs/lucy-20261214-token-mcp-config-download-spec.md) · [Plan](../plans/lucy-20261214-token-mcp-config-download-plan.md) |
| 候选代码 | 分支 `feat/req0283-token-mcp-config-download`，基于 `origin/main` `11f8dbdf`；代码提交 `3adb0ae933e08949d0d38055e93defe86e82eba8`（移植旧提交 `54f07865`＋`fa322b46`，旧编号 `REQ-0252` 统一改为 `REQ-0283`） |
| 候选镜像 | `project-lucy:req0283-lean`（`sha256:376e43c55577ecf27cca45bd870f38e0bcaf404f9ae9699b85758abd6524fa9d`，`linux/arm64`）；`/api/health` `gitSha=3adb0ae933e08949d0d38055e93defe86e82eba8`、`gitDirty=false` |
| 结论 | SC-01–SC-04 组件／工具单测通过；SC-05 Docker lean 真实前台浏览器冒烟完成（E1–E12 全状态）；SC-06 相关门禁 0 新增违规。**冒烟当日开发台登记 `S4.1`（UAT 待测：当时未挂独立 UAT 套件，SC-05 为可选冒烟）；该状态已作废，2026-12-18 收口已登记套件并推进 `S5`（见[收口记录](2026-12-18-req0283-s5-closure-record.md)）** |
| 证据目录 | [`docs/reviews/evidence/2026-12-18-req0283-token-config-download/`](evidence/2026-12-18-req0283-token-config-download/) |

## 1. 环境与隔离边界

- **干净工作树**：`git worktree add -b feat/req0283-token-mcp-config-download ../project-lucy-req0283 origin/main`；主工作区（含其他并行会话未跟踪文件）未切分支、未改动。
- **历史移植**：未合入旧分支 `origin/cursor/token-mcp-config-download-aedd`；仅按需移植 `54f07865`（功能实现）与 `fa322b46`（测试类型修正）的 WebUI 面，保留 `main` `v0.43.0` 的 `useBranding`、Endpoint 诊断、`runtimeAck` 告警与既有复制流程；未触及 Token 后端签发 API、MCP Proxy、`navigation.ts`、`VERSION`。
- **隔离栈**：`docker compose -p lucy-req0283-lean -f deploy/compose/docker-compose.demo.yml -f inbox/compose-req0283-override.yml up -d --no-build`（override 仅改本地镜像标签 `project-lucy:req0283-lean`）；宿主端口 WebUI `55183`／MCP Proxy `57883`（`LUCY_PUBLIC_MCP_URL=http://127.0.0.1:57883/mcp`）；夹具档 `lean`（demo 模板：`demo_agent`、`demo_ops`、`demo_config`）；独立卷 `lucy-req0283-lean_lucy-demo-data`；首次管理员认领使用私有文件 `deploy/compose/secrets/webui-bootstrap-token`（只读入进程，不打印、不落盘）。
- **浏览器**：Google Chrome `159.0.8154.107` **真实前台**（`headless: false`，headed，非后台标签），视口 **1440×900**；`acceptDownloads: true`；剪贴板通过浏览器权限读写验证。
- **脚本**：`inbox/req0283-smoke.mjs`（三阶段：`configured`／`unavailable`／`fallback`）与 `inbox/req0283-timing.mjs`（无注入延迟计时），均位于 gitignored `inbox/`。
- **跑后清理**：已执行 `docker compose -p lucy-req0283-lean ... down`；`docker ps -a` 无 `req0283` 容器；named volume 按治理默认保留（未 `down -v`）。

## 2. SC-01–SC-06 逐项证据

| SC | 断言 | 实测命令／证据 | 结果 |
|---|---|---|---|
| SC-01 | 成功页渲染 `data-testid="snippet-download-button"`，文案「下载配置文件」；与「复制当前配置」同为 secondary；页脚唯一 primary | `npx vitest run --maxWorkers=1 src/__tests__/token-config-download.test.ts src/__tests__/new-token.test.tsx`（[输出](evidence/2026-12-18-req0283-token-config-download/sc01-sc04-vitest.txt)）；浏览器 `E4E5E6.btn`／`.copy`／`.primary`、`E10E11E12.btn`／`.copy`／`.primary` | PASS |
| SC-02 | 文件名 `{productSlug}-token-{agentId}-{yyyyMMdd-HHmmss}.txt`（branding 产品名、恒 `.txt`）；正文与当前 Tab 预览一致；切换 Tab 正文变、文件名不变 | 同上 vitest（helper + 组件用例）；浏览器 `E4E5E6.filename`／`.content`／`.tabBodyChanged`／`.tabFilenameSame`／`.tabContent`（两路由均覆盖）；[phase-configured.json](evidence/2026-12-18-req0283-token-config-download/phase-configured.json) | PASS |
| SC-03 | Endpoint 不可用分支不渲染下载按钮（与片段区一并缺席） | 组件单测 `REQ-0283: hides download button when MCP endpoint is unavailable`；真实栈 `LUCY_PUBLIC_MCP_URL=not-a-url` 阶段 `E3`／`E9`（[phase-unavailable.json](evidence/2026-12-18-req0283-token-config-download/phase-unavailable.json)） | PASS |
| SC-04 | 「复制当前配置」主路径回归仍绿 | 既有 `new-token.test.tsx` 全部用例（含 Spec 189 非安全上下文降级）30/30；浏览器 `E4E5E6.copyPath`／`E10E11E12.copyPath`（剪贴板正文＝当前预览，Toast「客户端配置已复制」） | PASS |
| SC-05 | 可选：Docker lean 真实浏览器在 `/admin/agents/:id/tokens/new` 生成后可见下载按钮并完成下载手势（分列计时） | 本文 §3–§4；[phase-configured.json](evidence/2026-12-18-req0283-token-config-download/phase-configured.json)、[phase-timing.json](evidence/2026-12-18-req0283-token-config-download/phase-timing.json)、[phase-fallback.json](evidence/2026-12-18-req0283-token-config-download/phase-fallback.json) 与 12 张 1440×900 截图 | PASS（冒烟笔记；非独立 UAT 套件） |
| SC-06 | `lint:spec-docs` 与术语／design-system 门禁对改动面无新增违规 | `npm run lint:spec-docs`、`npm run lint:e2e-ledger`、`npm run pm:gaps:check`、`npm --prefix webui run lint:terminology`／`lint:ia-boundary`／`lint:url-driven-input`／`lint:copy-surfaces`／`lint:button-feedback`／`lint:design-system`、`npm --prefix webui run typecheck`、`npm --prefix webui run build`、`git diff --check`（最终摘要：[sc06-gates.txt](evidence/2026-12-18-req0283-token-config-download/sc06-gates.txt)） | PASS（0 新增；`pm:gaps:check` 的 2 条既有 REQ-0268／REQ-0267 基线 hygiene FAIL 与本次改动无关，见 §7） |

合同路由：`/admin/agents/:userId/tokens/new、/admin/tokens/new`；视口：`1440×900`（逐条状态结果见 §3 表首列 `E#：通过`，供 `lint:spec-docs` 交互合同门禁解析）。

补充命令证据：
- WebUI 单测：`Test Files 2 passed (2)`，`Tests 30 passed (30)`（[sc01-sc04-vitest.txt](evidence/2026-12-18-req0283-token-config-download/sc01-sc04-vitest.txt)）。
- `npm --prefix webui run typecheck`：exit 0（[webui-typecheck.txt](evidence/2026-12-18-req0283-token-config-download/webui-typecheck.txt)）。
- `npm --prefix webui run build`：exit 0，`✓ built in 439ms`（[webui-build.txt](evidence/2026-12-18-req0283-token-config-download/webui-build.txt)）。
- `lint:button-feedback`：`button-feedback baseline: 21 download trigger(s)`，PASSED（`src/lib/tokenConfigDownload.ts` 已登记 `download-surfaces.manifest.json`，1 trigger／1 surface）。

## 3. E1–E12 浏览器状态实测

| 状态 | 覆盖点 | 实测判定 | 证据（截图／JSON） |
|---|---|---|---|
| E1：通过 | `/admin/agents/demo_agent/tokens/new` 首访 | 归属 Agent 上下文（`为 demo_agent 创建新 Token`）、标签、过期预设可见；无下载按钮 | `configured-E1-form.png` |
| E2：通过 | 生成中（真实 POST 注入 900ms 延迟） | 点击后 41ms 观测到「生成中…」且按钮禁用；生成中无明文／无下载按钮；响应 200 后才进成功页 | phase-configured.json `E2.*` |
| E3：通过 | 签发失败＋Endpoint 不可用 | 真实 409 重复 label → 错误 Toast（`Token label '...' already exists for this agent`），不进入成功页；`LUCY_PUBLIC_MCP_URL=not-a-url` 栈 → 明文＋诊断（`must be a valid absolute URL.`）、无片段区、无下载按钮、唯一 primary | `configured-E3-sign-failure-toast.png`、`unavailable-E3-endpoint-unavailable.png` |
| E4：通过 | 成功页片段工具条 | 下载按钮与复制按钮并列，同为 `pl-btn--secondary`；`aria-label="下载当前配置文件"`；下载正文＝当前 Hermes 预览；切 Codex 后正文变、文件名不变 | `configured-E4E5E6-success.png` |
| E5：通过 | 主动作 | 全页 `.pl-btn--primary` 仅 1 个，文本「我已保存，关闭」 | phase-configured.json `E4E5E6.primary` |
| E6：通过 | 决定信息 | 明文、一次性告警、客户端说明、预览可见；已配置栈无 fallback 告警；fallback 栈 `mcp-fallback-notice` 可见且不阻断下载；`runtimeAck=false`（响应改写模拟）时 `token-runtime-unconfirmed` 可见且下载可用 | `configured-E6-runtimeack-warning.png`、`fallback-E6Fallback-success.png` |
| E7：通过 | `/admin/tokens/new` 首访 | 显示「签发新 Token」；`选择所属 Agent` 存在；未选 Agent 时「生成 Token」禁用；无下载按钮 | `configured-E7-form.png` |
| E8：通过 | 生成中（注入 900ms 延迟） | 点击后 47ms 观测到「生成中…」且按钮禁用；未伪装成功 | phase-configured.json `E8.*` |
| E9：通过 | 签发失败＋Endpoint 不可用 | 真实 409 → 错误 Toast；invalid 栈 → 明文＋诊断、无下载按钮／片段区 | `configured-E3-sign-failure-toast.png`（复用组件行为）、`unavailable-E9-endpoint-unavailable.png` |
| E10：通过 | 成功页片段工具条 | 下载／复制并列且 secondary；下载正文＝当前预览；切 Codex 正文变、文件名不变 | `configured-E10E11E12-success.png` |
| E11：通过 | 主动作 | 唯一 primary 为「我已保存，关闭」 | phase-configured.json `E10E11E12.primary` |
| E12：通过 | 决定信息 | 明文／一次性告警／预览可见；fallback 与 `runtimeAck=false`（响应改写模拟）告警可见、下载可用 | `configured-E12-runtimeack-warning.png`、`fallback-E12Fallback-success.png` |

下载文件观测（configured 与 fallback 栈一致）：
- 文件名：`Lucy-WebUI-token-demo_agent-20261217-080000.txt`（`productTitle=Lucy WebUI`，`agentId=demo_agent`；由 `CreateTokenResponse.created` 按浏览器本地墙钟（UTC+8）确定性生成）。Hermes 正文 247 字符、Codex 正文 208 字符（fallback 栈 246／207，因 fallback URL 短 1 字符）；两 Tab 下载正文分别与 `snippet-active` 预览逐字符相等，且同次签发文件名不变。
- 成功 Toast 文案：`配置文件已下载，请通过安全渠道发给对方`（真实浏览器 `[data-sonner-toast]` 读取）。
- **实现观测（未改 Token API）**：当前 Token 签发 API 的 `created` 为日期粒度（`new Date().toISOString().slice(0, 10)`，如 `2026-12-17`）。`Date.parse` 将其视为 UTC 零点，因此 UTC+8 本地墙钟为当日 `08:00:00`，文件名时间段呈现 `YYYYMMDD-080000`。这符合 Spec §3.2「解析 `created` 为浏览器本地墙钟；不可解析时回退点击瞬间」的公式，文件名对同次签发稳定；若后续 Token API 改为精确时间戳，文件名无需改代码即自然精确到秒。

## 4. 分列计时（真实前台 Chrome 1440×900，无注入延迟）

来自 [phase-timing.json](evidence/2026-12-18-req0283-token-config-download/phase-timing.json)（同一前台会话、同一隔离栈，`gitSha=3adb0ae9`、`gitDirty=false`）：

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| `/admin/agents/:id/tokens/new` 进入 → 表单标题可见（E1 前置） | 前台 | 98 ms | `/api/auth/status` 3 ms · `/api/branding` 6 ms · `/api/project` 3 ms |
| 点击「生成 Token」→ 成功页下载按钮可见（E4） | 前台 | 91 ms | `POST /api/admin/agents/demo_agent/tokens` 33 ms |
| 点击「下载配置文件」→ Playwright 收到 download 事件 | 前台 | 33 ms | 未发请求（浏览器本地 Blob／object URL） |
| 点击「下载配置文件」→ 成功 Toast 可见 | 前台 | 73 ms | 未发请求 |
| 点击「复制当前配置」→ 复制 Toast 可见 | 前台 | 84 ms | 未发请求 |
| `/admin/tokens/new` 进入 → 表单标题可见（E7 前置） | 前台 | 109 ms | `/api/auth/status` 3 ms · `/api/branding` 5 ms · `/api/project` 3 ms |
| 点击「生成 Token」→ 成功页下载按钮可见（E10） | 前台 | 93 ms | `POST /api/admin/agents/demo_agent/tokens` 29 ms |
| 点击「下载配置文件」→ download 事件（E10） | 前台 | 13 ms | 未发请求 |
| 点击「下载配置文件」→ 成功 Toast 可见（E10） | 前台 | 67 ms | 未发请求 |
| 点击「复制当前配置」→ 复制 Toast 可见（E10） | 前台 | 85 ms | 未发请求 |

补充（非性能基线，用作状态覆盖）：E2／E8 的「生成中…」状态在点击后 **41 ms／47 ms** 观测到，随后等待测试注入的 900 ms 网络延迟才返回；该阶段计时（985 ms／966 ms）计入注入延迟，故不作为性能数字。Endpoint 不可用阶段生成→诊断：E3 67 ms（API 64 ms）、E9 58 ms（API 54 ms）。fallback 阶段生成→下载按钮：E6 64 ms（API 59 ms）、E12 60 ms（API 55 ms）；下载手势 36 ms／28 ms。完整数据见各 `phase-*.json`。

## 5. 失败与告警分支说明

- **失败 Toast**：组件单测 `REQ-0283: failed download shows a guided error toast instead of failing silently` 覆盖 `downloadTextFile` 返回 `{ok:false}` 时弹出「配置文件下载失败，请改用「复制当前配置」」且不弹成功 Toast，复制按钮仍可用；helper 单测覆盖 `URL.createObjectURL` 抛错时返回失败而非静默。
- **真实栈分支**：configured（`LUCY_PUBLIC_MCP_URL=http://127.0.0.1:57883/mcp`）、unavailable（`not-a-url`）、fallback（空白值 → 服务端 trim 后走本地 fallback）三套环境通过 `compose up -d` 切换，共用同一镜像与隔离卷。
- **模拟说明**：`runtimeAck=false` 无法在健康 lean 栈自然产生，使用 Playwright 拦截改写 `POST /api/admin/agents/*/tokens` 响应的 `runtimeAck` 字段（真实响应体、仅改该布尔值），用于验证 E6／E12「告警可见且不阻断下载／复制」；其余数据（bootstrap、登录、签发、409、下载、剪贴板）均为真实后端／真实浏览器。

## 6. 交付面与边界核对

- `git diff --stat` 仅含 WebUI 五文件：`webui/src/lib/tokenConfigDownload.ts`（新增）、`webui/src/pages/admin/NewToken.tsx`、`webui/src/__tests__/new-token.test.tsx`、`webui/src/__tests__/token-config-download.test.ts`（新增）、`webui/scripts/download-surfaces.manifest.json`；未改 Token 后端签发 API、MCP Proxy、`navigation.ts`、`VERSION`、Onboarding／Connections 抽屉。
- 代码注释、测试名、manifest 已统一使用 `REQ-0283`（无 `REQ-0252` 残留）。
- `download-surfaces.manifest.json` 新增 `src/lib/tokenConfigDownload.ts`（`triggers: 1`、`coverage: "not-run"`，明确原因与 REQ-0283 单测／冒烟事实）。

## 7. 未覆盖与既有基线

- **（2026-12-18 S5 收口后本段已作废，不得当作现值）** 冒烟当时 `docs/qa/uat/INDEX.md` 未登记独立 UAT 套件（Spec 明示首版以组件单测＋可选浏览器冒烟收口），开发台按治理登记 `S4.1`（UAT 待测／无独立套件）。2026-12-18 收口时已登记轻量 strict 套件 [UAT-SUITE-REQ0283-TOKEN-CONFIG-DOWNLOAD](../qa/uat/suites/req0283-token-config-download/suite.md) 并落[2026-12-18 跑次](../qa/uat/suites/req0283-token-config-download/runs/2026-12-18-mavis-req0283-token-config-download.md)，阶段推进 `S5`（功能合同已收口）；见[收口记录](2026-12-18-req0283-s5-closure-record.md)。
- `npm run pm:gaps:check` 在本次基线 `origin/main` `11f8dbdf` 上已有 2 条既有 `FAIL`（`REQ-0268`、`REQ-0267` 未纳入 `v0.43.0-scope.md`），与 REQ-0283 无关；本次未新增违规、未修改 0.43 范围单。
- `node inbox/req0283-smoke.mjs` 中使用的 `configured-E3-sign-failure-toast.png` 在 E3（agent 路由）场景生成，E9 复用同一 Toast 行为并另留 Endpoint 不可用截图。

## 8. 证据文件清单

- 单测／类型／构建：`sc01-sc04-vitest.txt`、`webui-typecheck.txt`、`webui-build.txt`
- SC-06 门禁：`sc06-gates.txt`（汇总）、`spec-docs.log`、`e2e-ledger.log`、`gaps-check.log`、`design-system.log`、`terminology.log`、`ia-boundary.log`、`url-driven-input.log`、`copy-surfaces.log`、`button-feedback.log`
- 阶段 JSON：`phase-configured.json`（46 checks）、`phase-unavailable.json`（8 checks）、`phase-fallback.json`（30 checks）、`phase-timing.json`（10 条计时）
- 截图（1440×900）：`configured-E1-form.png`、`configured-E7-form.png`、`configured-E3-sign-failure-toast.png`、`configured-E4E5E6-success.png`、`configured-E10E11E12-success.png`、`configured-E6-runtimeack-warning.png`、`configured-E12-runtimeack-warning.png`、`unavailable-E3-endpoint-unavailable.png`、`unavailable-E9-endpoint-unavailable.png`、`fallback-E6Fallback-success.png`、`fallback-E12Fallback-success.png`
