# 系统手册独立子站与免登录深链 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v1.2 · 2026-12-28 |
| 需求／目标 | [REQ-0326](../backlog/entries/REQ-0326-help-center-major-upgrade.md) · P1 · v0.45.0 非核心跟踪 |
| 状态 | S5｜v1.2 正式 UAT 通过并已收口（2026-12-28 候选 7a3691e67；v1.1 全量 + v1.2 增量） |
| 授权边界 | 独立子站设计已获批准。2026-12-27 委托人授权实施，REQ-0215 单独补齐与验证后集成；2026-12-28 委托人批准 UX-HELP-010..014 修复与文档对齐，并批准复盘与 S5 推进。不改管理导航，不发布。 |
| 架构对齐 | AUTH-01 · AUTH-06 · MCP §6.3 · ADJ-004 · ADJ-005 · AR-04 |
| 验收 | [Spec](../specs/lucy-20261227-help-center-major-upgrade-spec.md) SC-01–13 · [HC-R0、HC-01–13](../qa/uat/suites/req0326-help-center-major-upgrade/cases.md) · [v1.2 UAT 报告](../qa/uat/suites/req0326-help-center-major-upgrade/runs/2026-12-28-7a3691e67/report.md) · [S5 复盘](../reviews/2026-12-28-req0326-0320-s5-closure.md) · [v1.1 审阅](../reviews/2026-12-27-req0326-help-subsite-v11-review.md) |
| 夹具档／复用 | lean，复用隔离项目 named volume。mip exempt，问询执行不变。 |

## 目标

先让登录恢复与分享链接脱离管理壳，直接在独立文档界面打开，再让用户用三条任务路径找到手册内容。W1 和 W2 是同一功能合同，不能以路由修复或新门户截图单独收口。二期另案。

## 开工前置

1. 复核 [版本范围单](../releases/v0.45.0-scope.md) 的开线前置和列车容量。核实本条终稿、委托人 S3 授权及范围后，从最新 origin/main 建独立 worktree，PR 回 main。重查 `/start`、Help 相关在途差异。未获确认不改运行导航。
2. 复核 [REQ-0215 终审](../reviews/2026-12-07-req0215-help-center-quick-wins-final-review.md) 与其 Plan。四条核心底座未全绿，保留旧线记录。2026-12-27 委托人单列授权 REQ-0215 补齐与验证，仅限本次帮助功能，不代表列车开线。W1a 可在本条授权后单做，先于任何匿名扩面落地自有属性检查、未知路径与未知 section 处理。W1b 是外部依赖检查，未交付则由该条负责人独立建套件、施工、取证，阻断 W2 集成，禁止在本条绕行。已交付时核验提交及测试台证据，发现差异交原责任条目处理。
3. 记录对照源码、实际跑包指纹、手册和指南摘要、原入口、访问统计、深链及登录恢复行为。[夹具](../qa/uat/suites/req0326-help-center-major-upgrade/fixtures.md) 冻结身份、期望值、视口与故障恢复方法。实际负责人、镜像和运行结果在授权后据实登记。

## 实施步骤与交接

| 顺序／负责人 | 最小施工面及操作 | 交接条件 |
|---|---|---|
| W1a 前端 | `webui/src/lib/publicAccess.ts` 统一严格匹配，`app/App.tsx` 在 BrowserRouter 内、AuthProvider 外分流。保留两条显式 Route，移除 AppFrame 的帮助路由、壳样式与预取匹配，不留同路径副本。新 `HelpLayout` 自有查询实例、错误边界、异步占位与 Toast，复用品牌。落地安全解析、旧别名与未知目标恢复。保留原 FAQ，顶栏先只给已有目标。 | [W1a 验收子集](../qa/uat/suites/req0326-help-center-major-upgrade/cases.md)，不登记全套通过 |
| W1a 入口与观察 | 更新 `HelpButton`、`SidebarAccountMenu`、`CommandPalette`、`Login`、`AdminAccounts`、`Audit` 的新标签行为，清除无效管理选中态。子站内的返回使用普通整页导航。独立处理访问统计，保留 300 ms 防抖，按路径进入编号取消过时任务，状态检查失败跳过。只发 pathname，按 POST 有效身份入库。保持 `auth/guard.ts` 与统计服务端不变。 | 六入口、主系统登录与退出、认证延迟、按 HC-12 复核跨标签换号、退出与分类落库，读者缓存隔离 |
| W1b 快赢负责人／0326 复核 | 核 `server/help-pages.ts`、`server/index.ts`、`src/lib/types.ts`、`src/lib/breadcrumbs.ts`、`HelpCenter.tsx`，检查 §3 的显示去重、JSON 校验器、搜索清洗和下载迁移。首次改变 JSON 的提交必须同步交付版本化 ETag、双向缓存测试、API 文档与清单。缺项由首次变更方在交接前补正并重新取证，禁止延至 W2。 | 原 SC-01–08 在原布局独立取证。与 W1a 合并后重验五项效果及新壳入口，记录该组合为门户前回滚点。原 UX 台账由原条目更新。 |
| W2a 前端 | 将 `HelpCenter.tsx` 的职责限定为 URL、查询和模式编排。复用 W1a 解析器，扩展门户、tools 与定位历史。提取 `HelpLegacyFallback`、`HelpArticleView`、`HelpSearchPanel`。保持 query key 和原文复制语义，禁用门户及 tools 的虚构页请求。 | 先验已落地的旧响应与跨版本分支，涉及新门户、示例及搜索交互的完整 HC-02/04/07/08 在 W2b 后执行 |
| W2b 前端／内容 | 完成通栏首页、可展开目录、顶栏手册链接（v1.2 起含接入首页入口）与版本展示，新建 `HelpHomePortal`、`HelpToolsMatrix`，维护有类型的目标表、排障索引与六类模板。按实际 nav 生成地址，指南使用固定列表。核对 `ApiDownloadLink.tsx` 和 `lib/downloadApiFile.ts` 的可选源码校验与读取异常，回归未传选项的旧调用方。对照 0215 后基线逐项验证，不引入 iframe、CMS 或站点发权。 | HC-03/05/06，断链、错误下载与模板污染均阻断 |
| W2c 测试／交付 | 收齐前台浏览器、缓存、直接 MCP、任务计时及失败恢复证据，复查 E1–18 和两套清单。 | HC-R0 和 HC-01–13，任一缺证不得交接为已通过 |

W1a 与 REQ-0215 分支可分别开发，不互相代签。W1a 保留现有下载位置至快赢交接，W1b 集成时消除重复标题、返回按钮和下载入口。W2a 的内部重构不向用户暴露未完成链接。独立子站沿用现有构建与 SPA 回退，禁止新增服务、跨域调用、转发 MCP Token 或把管理端 Cookie 作为阅读条件。

## 验收与门禁

- 文档阶段执行两份 `node scripts/lint-spec-docs.mjs --file <路径>`、`npm run lint:spec-suite`（含 `lint:spec`、`lint:e2e-ledger`）、`npm run lint:inventory-stage`、`npm run lint:terminology`、`npm run lint:ia-boundary`、`git diff --check`，用 `node scripts/pm/release-gap-radar.mjs --version v0.45.0 --json` 单查本条。状态切换后重跑。
- 运行阶段先写失败测试。服务端覆盖别名全量映射、首段与围栏、清洗排序、白名单、条件请求。前端覆盖两个身份入口、路径表、组合输入、防抖与历史、缺字段、慢回包、剪贴板与下载拒绝。`login-public-help` 单测只验登录链接不足以证明子路由可达，另补应用级用例。
- 根目录追加 `npm run lint:url-driven-input`。在 `webui/` 跑 `npm test -- server/__tests__/help.test.ts server/__tests__/help-pages.test.ts src/__tests__/help-center.test.tsx src/__tests__/help-center-v2.test.tsx src/__tests__/login-public-help.test.tsx` 并追加 `src/__tests__/{public-access.test.ts,app-shell.test.tsx,sidebar-account-menu.test.tsx,command-palette.test.tsx,ui-usage-beacon.test.tsx}` 及新增的入口、隔离、下载和配置用例。把原 AppFrame 内渲染帮助的断言移到应用级边界测试，保留受保护路径反例。执行 `npm run lint:copy-surfaces`、`npm run lint:button-feedback`、`npm run lint:design-system` 及 `npm run build`。
- 施工时同步 `webui/docs/06-navigation-ia.md` 的既有手册入口说明、Spec 188 AC-04/08、Spec 148 访问统计说明，不改主菜单树。同批核对 `webui/docs/03-api-spec.md`（可选字段、缓存和搜索）、`webui/scripts/{copy,download}-surfaces.manifest.json`。迁移原 `help-copy-markdown`、`help-llms-txt` 的实际文件和计数，后者路由改 `/help/ai-resources`。新增配置、自检复制和两种源码下载按实际调用点登记并补 UAT-COPY、UAT-BTN 用例。点击覆盖须有真实探针，未取证不得提前写 click。
- 进栈先跑约 5–10 分钟 Day-0，再跑完整对照。REQ-0188 HN-01–05 按新版差异重放，不改历史结果。纯 MCP 用独立最小权限 Token，无浏览器会话，不将发现工具等同问数成功。若改动扩至问询执行，停止并重审架构与 MIP 风险。

## 浏览器验证

- 路由：/help、/help/:pageId
- 视口：1440×900
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18
- 证据：docs/reviews/2026-12-27-req0326-s5.md

## 补充视口与计时

1280×800 补验全元素，右栏按现有断点可隐藏，门户完整目录可展开，文章左栏、搜索、正文和主动作仍可达。无移动窄屏承诺。前台 Chrome，导航至可操作及点击至目标可见用墙钟计时，与同窗各 API 分列。报告主视口各元素判定仅一次，补充视口单列。按 HC-10 区分系统加载与用户操作时间。

## 开发交接

W1a 为 `738900e94`，REQ-0215 独立交付为 `44cca72f6`，两者合并后门户切换前回滚点为 `55ee3f08f`。W2a、W2b 已实施。W2c 参考[开发验证](../qa/uat/suites/req0326-help-center-major-upgrade/runs/2026-12-27-dev/report.md)，首次正式跑次冷开回退已返工，[正式复验](../qa/uat/suites/req0326-help-center-major-upgrade/runs/2026-12-27-7f96155c1/report.md)通过。2026-12-27 委托人授权 HC-10 由三个隔离 Claude Code 会话独立扮演。

## 完成定义

开发提交、测试报告、版本指纹和 SC 对照表齐全，所有必做项通过且无未解决降级，再按测试台实判更新 INDEX、需求、Spec、Plan 和勾连表。失败保留首败与复验。不得以其他套件结果替代本条运行证据。功能合同收口不授予上线或交付权限。

## 风险与回滚

错页、认证回跳、越权、配置泄露、无效下载或主路径回退立即阻断。先保留脱敏复现证据。W2 可连同 tools 链接、门户入口和导航状态整批回退到已验证的 W1a＋快赢组合，包含构建产物和调用清单，恢复 FAQ 默认页，不撤免登录修复。若问题在 W1，连同根分流、六入口和观察逻辑回退到前一已验证整包，记录旧版子路径限制，给出 `/help?section=admin-break-glass` 和 `/api/help/handbook` 逃生。核验旧前端＋新接口、新前端＋旧接口与原包，按目标包合同重放 HC-R0/01/07/08/11/12/13，缺失的新能力单列。状态仍按失败处理，禁止放宽 guard 或删除缓存证据。

## W1a 开发验证

2026-12-27，原主干服务、独立构建、无账户 customer、本地前台 Chrome。1440×900 与 1280×800 延迟认证响应 2100 ms，/help/quick-start/ 导航至标题 828 / 809 ms（导航 API 5 / 4 ms，正文 3 / 3 ms），刷新 825 / 817 ms。直接打开恢复链接 814 / 806 ms。constructor 未发文章请求。/overview 进入登录，点击恢复链接另开前台 839 / 850 ms，opener 为空，原登录页保留。两项首败已修正，9 文件 153 项通过。本轮只覆盖阶段子集。
