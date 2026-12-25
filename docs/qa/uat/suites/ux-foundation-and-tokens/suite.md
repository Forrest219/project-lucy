# UAT-SUITE-UX-FOUNDATION — REQ-0214 设计基座与 Token 精修

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-UX-FOUNDATION` |
| 总账／需求 | **REQ-0214**（伞形子项 1/4：Lucy 0.45 设计基座与 Token 精修） |
| 修复合同 | [Spec](../../../../specs/lucy-20261207-ux-foundation-and-tokens-spec.md) v0.2／[Plan](../../../../plans/lucy-20261207-ux-foundation-and-tokens-plan.md) v0.2（SC-01–SC-08，OQ-01–OQ-03 已闭合） |
| 目标 | 验证设计基座规则（token、对比度、最小字号、点击区、焦点/浮层、状态色 strong token）在共享层与 5 个基准页真实前台浏览器上成立，并分列记录 primaryReady 与 API 耗时 |
| 范围 | 5 个基准页：Token `/admin/tokens`、语义资产 `/catalog`、业务 Skill `/skills`、启用表范围 `/connections/enabled-tables`、Agent 列表 `/admin/agents`；共享基座 CSS/原语、静态 lint、单测；1440×900 与 1280×800 桌面视口 |
| 自动化 | `scripts/uat/ux-foundation-browser-uat.mjs`（真实前台浏览器审计＋截图＋JSON 证据）；`webui/src/__tests__/ux-foundation-tokens.test.tsx`；`webui/scripts/lint-design-system.mjs` |
| 最低夹具档 | `lean`（引用 [scale-baseline §0](../../scale-baseline.md#0-环境档位选型leanscale)），复用本机 Docker named volume；不要求万表造数 |
| 状态 | **PASS**（2026-12-25 隔离 Docker `lean` 真实前台 Chrome `159.0.8154.113` 10/10 页面×视口通过；6/6 可触发浮层焦点合同通过；2 处 `/skills` 可选预检浮层 skipped；[跑次报告](runs/2026-12-25-req0214-lean-browser/report.md)） |
| 边界 | 本套件是功能合同验收，≠ 可上线，≠ 发布取证；不修改导航 IA、不新增路由、不引入第二套视觉 token |

## 必做用例

| ID | 对应 Spec | 必做 | 要点／入口 |
|---|---|---|---|
| `UAT-UXF-R0` | 环境 | 是 | `lean` demo healthy；管理员登录（凭据文件仅提供路径，禁写密码）；浏览器可达；两个视口：1440×900、1280×800 |
| `UAT-UXF-01` | SC-01 | 是 | 设计系统文档 01/03/10 已补 §OQ-01–OQ-03 规则；`tokens.css` 新增 `brand-strong` 已在 01 登记；页面无第二套视觉 token |
| `UAT-UXF-02` | SC-02 | 是 | 5 个基准页可见文本对比度：正文/辅助/链接/状态文字 ≥ 4.5:1；大字（≥24px 或 ≥18.66px 粗体）≥ 3:1；状态文字只使用 `*-strong` |
| `UAT-UXF-03` | SC-03 | 是 | 5 个基准页可见文本字号 ≥ 12px；全局基座（`base.css` / `primitives.css` / `StatusPill`）无 <12px；其余 <12px 已登记在 `03-foundations-typography.md` 例外表并含期限 |
| `UAT-UXF-04` | SC-04 | 是 | 5 个基准页独立操作点击区 ≥ 24×24px（按钮、图标按钮、行内链接/文本动作、排序按钮、复选框包装、关闭按钮、伪元素扩区），视觉尺寸未放大 |
| `UAT-UXF-05` | SC-05 | 是 | 真实浏览器验证浮层：焦点进入、`Esc` 关闭（提交中除外）、关闭后焦点归还；基准页覆盖 `ConfirmDialog`（`/admin/tokens` 吊销确认）、`ModalDialog`（`/admin/agents` 新建 Agent）、`SideDrawer`（`/connections/enabled-tables` YAML 预览），可选 Skill 预检 `Dialog`；提交中 `Esc` 拦截由 `ux-foundation-tokens.test.tsx` 守护 |
| `UAT-UXF-06` | SC-06 | 是 | 基准页与共享源码无裸 hex/rgb/hsl；`node webui/scripts/lint-design-system.mjs` 退出 0（DS-R1–R5 全部 0，含新增 rgb 检查）；基准页无手写 `pl-modal-backdrop` / `pl-drawer-backdrop` |
| `UAT-UXF-07` | SC-07 | 是 | `lint-terminology`、`lint-ia-boundary`、`lint-url-driven-input` 全部退出 0；导航 IA（冻结 7 分组 / 27 入口）无改动 |
| `UAT-UXF-08` | SC-08 | 是 | 5 个基准页 × 2 视口（1440×900 / 1280×800）真实前台浏览器复核：页面渲染无 pageerror／无路由错误边界／关键内容可见；每页记录 `primaryReady` 浏览器耗时与同窗口 API 耗时**分列**；输出 JSON 证据与截图 |
| `UAT-UXF-09` | 主路径 | 是 | 5 个基准页主任务仍可完成（列表/筛选/空态/操作入口可点击）；浏览器审计无失败项；无视觉回归导致核心操作不可达 |

## 分列计时证据（SC-08 强制）

跑次报告正文须登记每页每视口的真实测量值，格式如下（`primaryReady` 为导航发起 → 页面标题 + 关键内容可见；API 为同窗口主数据请求 resource timing 最大耗时）：

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| `/admin/tokens` 1440×900 | 前台 | `__ ms` | `__ ms` |
| `/catalog` 1440×900 | 前台 | `__ ms` | `__ ms` |
| `/skills` 1440×900 | 前台 | `__ ms` | `__ ms` |
| `/connections/enabled-tables` 1440×900 | 前台 | `__ ms` | `__ ms` |
| `/admin/agents` 1440×900 | 前台 | `__ ms` | `__ ms` |
| 以上 5 页 1280×800 | 前台 | 逐页同上 | 逐页同上 |

- 计时终点定义：`primaryReady` = 页面头（`[data-testid="page-header"]`）可见且该页关键数据区已就绪（表格/空态/错误可见，且加载横幅消失）。
- API 映射：Token `/api/admin/tokens`；Catalog `/api/sources`；Skill `/api/skills`；启用表范围 `/api/connections` 与 `/api/connections/:id/tables`；Agent 列表 `/api/admin/agents`。
- 浏览器审计脚本输出 `primaryReadyMs`、`apiDurationMs`、`apiRequests` 原始列表，跑次直接引用，不得用单测或 CR 替代。

## 自动化执行方式（阶段 3 真实 Docker 浏览器 UAT）

前提：隔离 demo/lean 实例已运行（`docker compose -f deploy/compose/<file>.yml -p <project>` 管理；结束后 `down` 保留 named volume），凭据文件仅包含 URL / 管理员 id / 密码三行，不提交仓库。

```bash
# 1) 静态门禁与单测（任意工作区）
npm run typecheck
node webui/scripts/lint-design-system.mjs
node webui/scripts/lint-terminology.mjs
node webui/scripts/lint-ia-boundary.mjs
npm run lint:url-driven-input
cd webui && npx vitest run --maxWorkers=1 \
  src/__tests__/ux-foundation-tokens.test.tsx \
  src/__tests__/ui-primitives.test.tsx \
  src/__tests__/tokens-page.test.tsx \
  src/__tests__/catalog.test.tsx \
  src/__tests__/skill-list.test.tsx \
  src/__tests__/table-whitelist.test.tsx \
  src/__tests__/agent-list.test.tsx \
  scripts/__tests__/lint-design-system.test.ts

# 2) 脚本自检（无浏览器）
node scripts/uat/ux-foundation-browser-uat.mjs --selfcheck

# 3) 真实前台浏览器审计（默认有头 Chrome；Linux 无显示环境可加 --headless 或 xvfb）
node scripts/uat/ux-foundation-browser-uat.mjs \
  --webui http://127.0.0.1:<port> \
  --creds /path/to/lucy-demo-webui.txt \
  --out inbox/uat-ux-foundation-<YYYY-MM-DD>
# 可选：--viewports 1440x900,1280x800  --only tokens  --executable-path <chromium>  --channel chrome
```

脚本退出码：`0`＝全部核心检查通过；`1`＝存在 FAIL（JSON 中 `failures` 列出原因）；`2`＝环境/登录/浏览器不可用（BLOCKED，符合约定）。

## 跑次证据与判定

- 证据目录：`runs/` 下新增 `YYYY-MM-DD-ux-foundation.md`（跑次记录）与 `ux-foundation-uat/ux-foundation-uat.json` + `screenshots/`（由脚本生成；跑次按 `tier: strict` 规范登记）。
- JSON schema：`ux-foundation-uat/1`；每条页面记录包含 `primaryReadyMs`、`apiDurationMs`、`apiRequests`、`rendered`、`fonts`、`contrast`、`hitTargets`、`focus`、`overlay`、`failures`、`screenshots`。
- 判定：`PASS` 需 `summary.passed == summary.total` 且浮层 `overlay.status != "fail"`；若实例无 Token 行/无表行/无 Skill，浮层项记 `SKIPPED` 并在跑次说明原因（不得以跳过冒充通过）；核心审计任一项失败 → `FAIL`；环境或登录不可用 → `BLOCKED`。
- 本套件为 `strict` 口径；INDEX 与 `suite-faces.json` 由编排者在阶段 3 验收后统一收口，开发阶段不改共享台账。

## Fixtures 与边界

- 可写：WebUI URL、容器名、compose 文件、连接 id、库名、表数量、命令、凭据**文件路径**。
- 禁写：密码、token、secret 文件内容、客户生产主机口令。
- 不启动 Docker、不改导航 IA、不改产品 API/数据口径；脚本对页面仅执行只读浏览与浮层开合（YAML 预览为 dry-run；不保存任何变更）。
- 非目标：移动窄屏、整库旅程、跨模块或系统级故障演练。
