# REQ-0283 S5 功能合同收口记录

| 字段 | 内容 |
|---|---|
| 稳定 ID | `REQ-0283` |
| 标题 | Token 签发成功页下载 MCP 配置文件 |
| 目标版本 | `v0.44.0`（同列车非核心·访问交付轻量 UX；不入核心分母） |
| 日期 | 2026-12-18 |
| 闭口层级 | 功能合同（S5｜功能合同已收口；≠ 可上线；≠ 发布取证） |
| 最终判定 | **PASS WITH FINDINGS** |
| 候选提交 | 代码提交 `3adb0ae933e08949d0d38055e93defe86e82eba8`（分支 `feat/req0283-token-mcp-config-download`）；已随 PR #142 以 merge commit `20e3c1506a3ea5cc2b12ebea4b6448d87f6cb627` 合入 `main`；运行代码与 `main` 逐文件一致 |
| 候选镜像 | `project-lucy:req0283-lean`（`sha256:376e43c55577ecf27cca45bd870f38e0bcaf404f9ae9699b85758abd6524fa9d`，linux/arm64；`gitDirty=false`） |
| Spec / Plan | [Spec](../specs/lucy-20261214-token-mcp-config-download-spec.md)（v1.3）· [Plan](../plans/lucy-20261214-token-mcp-config-download-plan.md)（v1.3） |
| UAT 证据 | [UAT-SUITE-REQ0283-TOKEN-CONFIG-DOWNLOAD](../qa/uat/suites/req0283-token-config-download/suite.md) · [2026-12-18 跑次](../qa/uat/suites/req0283-token-config-download/runs/2026-12-18-mavis-req0283-token-config-download.md) · [浏览器冒烟与验收记录](2026-12-18-req0283-token-config-download-smoke.md) |

## 1. 验收逐项核对（SC-01–SC-06）

| SC | 覆盖范围 | 证据来源 | 结果 |
|---|---|---|---|
| SC-01 | 成功页在片段可用时渲染 `data-testid="snippet-download-button"`，文案「下载配置文件」；与「复制当前配置」同为 secondary，页脚唯一 primary | 组件单测 30/30（`token-config-download.test.ts`＋`new-token.test.tsx`，[输出](evidence/2026-12-18-req0283-token-config-download/sc01-sc04-vitest.txt)）；浏览器 E4／E5／E10／E11 | **PASS** |
| SC-02 | 文件名 `{productSlug}-token-{agentId}-{yyyyMMdd-HHmmss}.txt`（branding 产品名、恒 `.txt`）；正文与当前 Tab 预览一致；切 Tab 正文变、同次签发文件名不变 | helper＋组件单测；真实浏览器 `Lucy-WebUI-token-demo_agent-20261217-080000.txt`、Hermes 247 字符／Codex 208 字符（fallback 246／207）与 `snippet-active` 逐字符一致，切 Tab 文件名不变（[跑次](../qa/uat/suites/req0283-token-config-download/runs/2026-12-18-mavis-req0283-token-config-download.md) §3） | **PASS** |
| SC-03 | Endpoint 不可用分支不渲染下载按钮（与片段区一并缺席） | 组件单测 `REQ-0283: hides download button when MCP endpoint is unavailable`；真实栈 `LUCY_PUBLIC_MCP_URL=not-a-url` 阶段 E3／E9（[phase-unavailable.json](evidence/2026-12-18-req0283-token-config-download/phase-unavailable.json)） | **PASS** |
| SC-04 | 「复制当前配置」主路径回归仍绿 | `new-token.test.tsx` 全量 30/30；浏览器 `E4E5E6.copyPath`／`E10E11E12.copyPath`（剪贴板正文＝当前预览，Toast「客户端配置已复制」） | **PASS** |
| SC-05 | Docker lean 真实前台浏览器在 `/admin/agents/:id/tokens/new` 与 `/admin/tokens/new` 生成后可见下载按钮并完成下载手势（分列计时，E1–E12） | 测试台轻量 strict 套件跑次：Chrome `159.0.8154.107` 前台 1440×900，configured／unavailable／fallback 三阶段，E1–E12 全 PASS，12 张截图；分列计时（浏览器 98 ms 对 API 6 ms；下载手势 33 ms／13 ms 未发请求）；下载失败分支由单测覆盖 | **PASS（Finding F-01／F-02／F-03）** |
| SC-06 | `lint:spec-docs` 与术语／design-system 相关门禁对改动面无新增违规 | 候选初跑见 [sc06-gates.txt](evidence/2026-12-18-req0283-token-config-download/sc06-gates.txt)；合入后复跑见本文 §4，全部 exit 0、0 新增违规 | **PASS** |

## 2. 单测与 Docker 证据

- 本机非沙箱单测（post-merge `main` `20e3c150`）：`npx vitest run --maxWorkers=1 src/__tests__/token-config-download.test.ts src/__tests__/new-token.test.tsx` → **Test Files 2 passed (2) · Tests 30 passed (30) · exit 0**；`npm --prefix webui run typecheck` exit 0。
- Docker：干净候选镜像 `project-lucy:req0283-lean`（`sha256:376e43c5…`、`linux/arm64`、`gitSha=3adb0ae933e08949d0d38055e93defe86e82eba8`、`gitDirty=false`），`lean` 档，隔离 project `lucy-req0283-lean`；WebUI `55183`／MCP Proxy `57883`；真实前台 Chrome 1440×900；E1–E12 覆盖；跑后 `docker compose ... down` 保留 named volume `lucy-req0283-lean_lucy-demo-data`，`docker ps -a` 无残留；未改共享 demo compose 项目。
- 下载观测：文件名 `Lucy-WebUI-token-demo_agent-20261217-080000.txt`；成功 Toast「配置文件已下载，请通过安全渠道发给对方」；下载正文与复制正文同源（含 `Bearer <plaintext token>`），扩展名恒 `.txt`，前端 Blob 下载未发请求。
- 合入等价：`git diff --stat 3adb0ae9 20e3c150 -- webui/src webui/server webui/scripts webui/package.json` 为空；改动面仅 `webui/src/lib/tokenConfigDownload.ts`（新增）、`webui/src/pages/admin/NewToken.tsx`、两份单测、`webui/scripts/download-surfaces.manifest.json`；未改 Token 后端签发 API、MCP Proxy、`navigation.ts`、`VERSION`。

## 3. 保留 Finding

- **F-01 文件名时间段来源为 `created` 日期粒度**：当前 Token 签发 API 的 `created` 为日期粒度（`new Date().toISOString().slice(0, 10)`），`Date.parse` 视为 UTC 零点，UTC+8 本地墙钟为当日 `08:00:00`，故文件名时间段呈现 `YYYYMMDD-080000`。符合 Spec §3.2 公式，同次签发文件名稳定；后续 Token API 改为精确时间戳时文件名无需改代码即精确到秒。本条不改 Token API。
- **F-02 `runtimeAck=false` 为受控模拟**：健康 lean 栈不能自然产生该状态，E6／E12 由 Playwright 改写 `POST /api/admin/agents/*/tokens` 响应中的 `runtimeAck` 布尔值（其余响应与数据均为真实后端），仅验证「告警可见且不阻断下载／复制」。
- **F-03 E9 失败 Toast 截图复用**：`/admin/tokens/new` 的真实 409 签发失败 Toast 复用 E3 截图 `configured-E3-sign-failure-toast.png`（同一组件行为）；E9 Endpoint 不可用另留 `unavailable-E9-endpoint-unavailable.png`。
- **F-04 套件为收口登记且证据候选为合入前提交**：套件于 2026-12-18 登记，复用候选 `3adb0ae9` 的真实前台浏览器证据；合入 `main` 的 merge commit 仅解决文档冲突，运行代码零差异，未重新构建镜像复跑。本收口只主张功能合同，不主张发布候选镜像取证或可上线。

## 4. 收口门禁复核（2026-12-18）

| 门禁 | 结果 |
|---|---|
| `npm run lint:spec-docs` | exit 0（926 files scanned，1034 baseline exemptions；仅 116 项既有 arch-align 提示，无新增违规） |
| `npm run lint:status-vocab` | exit 0 |
| `npm run lint:status-funnel` | exit 0（Spec 阶段 `S5` 与状态行、Plan 状态行镜像一致） |
| `npm run lint:inventory-stage` | exit 0（常青需求池 `REQ-0283` 阶段 `S5｜` 与 Spec 一致） |
| `npm run lint:e2e-ledger` | exit 0（勾连行 177；违规 0） |
| `npm run lint:uat-verdict` | exit 0（套件行 148；strict 违规 0；legacy 告警 37，无新增） |
| `npm run lint:evidence-redaction` | exit 0（新增证据仅 JSON／TXT／PNG，无凭据） |
| `npm run pm:gaps:check` | exit 0（version=v0.43.0 blockers=5 hygieneErrors=0 liveGaps=2R/4Y） |
| `npm --prefix webui run lint:terminology` | exit 0（1453 files scanned） |
| `npm --prefix webui run lint:ia-boundary` | exit 0 |
| `npm --prefix webui run lint:url-driven-input` | exit 0（191 files scanned） |
| `npm --prefix webui run lint:copy-surfaces` | exit 0（16 files，18 call sites registered） |
| `npm --prefix webui run lint:button-feedback` | exit 0（21 download trigger(s)，PASSED） |
| `npm --prefix webui run lint:design-system` | exit 0（DS-R1=0 DS-R2=0 DS-R3=0 DS-R4=0 DS-R5=0） |
| `npm --prefix webui run typecheck` | exit 0 |
| `vitest`（`token-config-download.test.ts`＋`new-token.test.tsx`） | 2 files／30 tests passed，exit 0 |
| Docker 清理 | `docker compose -p lucy-req0283-lean ... down` 完成；`docker ps -a` 无 `req0283` 残留；named volume 保留 |

## 5. 状态镜像（同批更新）

[Spec](../specs/lucy-20261214-token-mcp-config-download-spec.md)（v1.3／`S5`）· [Plan](../plans/lucy-20261214-token-mcp-config-download-plan.md)（v1.3／`S5`）· [需求正文](../backlog/entries/REQ-0283-token-mcp-config-download.md) · [常青需求池](../backlog/README.md) · [Spec 索引](../README.md) · [Plan 索引](../plans/README.md) · [e2e-ledger](../governance/e2e-ledger.md) · [v0.44.0 范围单](../releases/v0.44.0-scope.md) · [UAT INDEX](../qa/uat/INDEX.md) · [suite-faces.json](../qa/uat/suite-faces.json) · [冒烟记录](2026-12-18-req0283-token-config-download-smoke.md)（§7 旧 S4.1 登记已标作废）。
