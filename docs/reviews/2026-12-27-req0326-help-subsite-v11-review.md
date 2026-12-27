# REQ-0326 系统手册独立子站 v1.1 增量终审

2026-12-27 · [需求](../backlog/entries/REQ-0326-help-center-major-upgrade.md) · [Spec](../specs/lucy-20261227-help-center-major-upgrade-spec.md) · [Plan](../plans/lucy-20261227-help-center-major-upgrade-plan.md) · [UAT](../qa/uat/suites/req0326-help-center-major-upgrade/suite.md)

## 结论

S2｜v1.1 终稿已确权，未获开发授权。委托人批准同域独立子站。独立复审已关闭本轮唯一阻断 B1。测试台 NOT RUN。主系统导航、Docs MCP、REQ-0215 开发和发布均未获本次授权。

## 审阅基线与限制

以 `7d18d8012` 及 [v1.0 终审](2026-12-27-req0326-help-center-final-review.md) 为基线，保留首败、快赢依赖及缓存交接约束。以下行号相对该提交，源码路径以 `webui/` 为根。增量覆盖独立布局、六个入口、统计、匿名 HTTP 与 MCP 边界。未连接客户实例，未实施新版页面。

## 发现与处置

| 现状及依据 | 定稿决定与验收 |
|---|---|
| `src/lib/publicAccess.ts:9–10` 只认根。`src/app/App.tsx:368–378,432–434,621–622,646–686,720–735` 将阅读与管理端初始化、命令面板和路由绑定。`server/static-assets.ts:179–188` 已有 SPA 回退。 | 在 BrowserRouter 内、管理认证树外分流。独立布局、缓存、搜索与错误恢复，沿用同源 API、构建与镜像。不能承诺服务停机时仍可访问。HC-01/11/12/13。 |
| `src/components/HelpButton.tsx:13,24`、`SidebarAccountMenu.tsx:170–174`、`CommandPalette.tsx:97–104,383–388` 与 `src/pages/Login.tsx:285`、`admin/AdminAccounts.tsx:337`、`admin/Audit.tsx:3265` 分别提供入口。Spec 188 原有管理侧栏语义。 | 六入口保留目标并新标签打开，原页上下文保留。子站内同标签阅读，返回固定概览走主系统鉴权。顶栏四个文档链接不改主菜单或分页。HC-11。 |
| `src/app/ui-usage-beacon.ts:6–26` 用路径防抖，`src/lib/auth.tsx:64–90` 的管理端失败回退不适合匿名观察。`server/admin/ui-usage.ts:149,230,264–281,466–490,706–719` 按实际请求身份和路径分类落库。 | 统计不阻塞阅读，状态失败跳过。沿用 Spec 148 与 `server/auth/guard.ts:131–173`。按下文 B1 验收。 |
| `server/mcp/tool-registry.ts:86,321–370` 的 Wiki 与 Skill 有各自范围，`server/proxy/mcp-proxy.ts:12863–12874,12908–12942` 的资源读取未提供随包手册。`server/auth/guard.ts:60` 与 `server/index.ts:2629–2703` 已有公开帮助 GET。 | 普通用户有 WebUI HTTP 访问能力时可由 Agent 检索原文，无需人先登录。只有数据 MCP 时无法原生检索随包手册。HC-09 验合法问数与拒绝，HC-13 分开验 HTTP 和 MCP。 |

## 独立终审

两次独立只读 Codex CLI 会话均禁用子代理与网页搜索。第一轮审查 v1.1 增量，阅读、入口、账本、授权及 MCP 边界通过。**首轮未通过**，B1 指出身份检查和实际写入之间可以换号，原 HC-12 没有唯一归属或落库判据。

Spec §3、Plan W1a、[HC-12](../qa/uat/suites/req0326-help-center-major-upgrade/cases.md) 与[夹具](../qa/uat/suites/req0326-help-center-major-upgrade/fixtures.md) 明确 GET 只作资格检查，按 POST 的服务端身份计数。延迟甲的成功响应，切乙后再发只记乙。退出或过期后拒绝且不入库。控制超时与路径返回竞态，逐臂比对脱敏行增量和网络时序。根含尾斜杠归 help，子路径归 unknown，均不进菜单排行。

**第二轮 B1 专项复审通过**，确认 POST 身份、双账号、分类和只读落库四项一致，无遗留阻断，允许冻结 S2。到期夹具仅缩短隔离浏览器 Cookie 有效期，不据此推断服务端空闲超时行为。

## 未发现问题与复核

- 按[治理清单](../governance/spec-and-ledger-governance.md) 1–16、18–23 沿用 v1.0 核查，增量同步文档配对、入口与交互、SC-11–13、E17–18、HC-11–13、画像、账本及版本范围。仍需前台计时、负例和恢复证据。W1a 先保留 FAQ，W1b 核 REQ-0215 独立验收且保留门户前回滚点，W2 才切门户。
- 第 17 条五问。① P1 问数与报告、P2 语义与授权、P3 交付与观察、P4 口径与结果均已列明。② 匿名文档查阅及治理定位改善，问数与报告主路径保留，P4 不变。③ P3 下载多一步，保留 AI Resources 及免登录 `/api/help/llms.txt`，以 HC-04/08/13 验证。④ 按最差子面判 ↓，补偿无新增账号或客户端前置，实际不可达即阻断。⑤ 无会话、跨标签和纯 MCP 人群均有用例。
- 第 24 条复核 AUTH-01/06、MCP §6.3、ADJ-004/005，沿用前审架构基线，不改授权、动态工具发现或治理写入，未见新增裁定差集。

## 补充验证

在本地临时配置以 `buildServer().inject` 直测现行路由。required 且 me 为空，无 Cookie 或授权头。`GET /api/help/search?q=MCP%20401` 返回 200 并命中 `troubleshooting` 的 `mcp-401`，`GET /api/help/pages/troubleshooting.md` 返回 200 且含对应原文，`GET /api/help/llms.txt` 返回 200，保护对照 `GET /api/project` 返回 401。结果只证明当前应用层 HTTP 能力。未测外部反代、浏览器、实际 MCP 会话或候选 UAT。

两份单文件严格检查、`lint:spec-suite`、`lint:inventory-stage`、`lint:terminology`、`lint:ia-boundary`、本条本地链接和差异空白检查通过。测试台 184 行严格违规 0，存量告警 37，三账 217 行违规 0，防洗绿无新增。v0.45.0 范围雷达本条无差集，容量预警 24/5，仍为非核心跟踪。
