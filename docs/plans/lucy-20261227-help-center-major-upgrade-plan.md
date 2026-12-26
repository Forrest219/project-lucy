# 系统手册门户与免登录深链 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v1.0 · 2026-12-27 |
| 需求／目标 | [REQ-0326](../backlog/entries/REQ-0326-help-center-major-upgrade.md) · P1 · v0.45.0 非核心跟踪 |
| 状态 | S2｜v1.0 终稿已确权，未获开发授权 |
| 授权边界 | 仅文档。无开发、其他需求、导航变更或发布授权。 |
| 架构对齐 | AUTH-01 · AUTH-06 · MCP §6.3 · ADJ-004 · ADJ-005 · AR-04 |
| 验收 | [Spec](../specs/lucy-20261227-help-center-major-upgrade-spec.md) SC-01–10 · [HC-R0、HC-01–10](../qa/uat/suites/req0326-help-center-major-upgrade/cases.md) · [审阅](../reviews/2026-12-27-req0326-help-center-final-review.md) |
| 夹具档／复用 | lean，复用隔离项目 named volume。mip exempt，问询执行不变。 |

## 目标

先让登录恢复与分享链接可靠到达，再让用户用三条任务路径找到手册内容。W1 和 W2 是同一功能合同，不能以路由修复或新门户截图单独收口。二期另案。

## 开工前置

1. 复核 [版本范围单](../releases/v0.45.0-scope.md) 的开线前置和列车容量。确认本条 S2、委托人 S3 授权及范围后，从最新 origin/main 建独立 worktree，PR 回 main。重查 `/start`、Help 相关在途差异。未获确认不改运行导航。
2. 复核 [REQ-0215 终审](../reviews/2026-12-07-req0215-help-center-quick-wins-final-review.md) 与其 Plan。版本顺延不取消四条核心底座全绿和独立授权条件。W1a 可在本条授权后单做，先于任何匿名扩面落地自有属性检查、未知路径与未知 section 处理。W1b 是外部依赖检查，未交付则由该条负责人独立建套件、施工、取证，阻断 W2 集成，禁止在本条绕行。已交付时核验提交及测试台证据，发现差异交原责任条目处理。
3. 记录对照源码、实际跑包指纹、手册和指南摘要、现有选中态和登录恢复行为。[夹具](../qa/uat/suites/req0326-help-center-major-upgrade/fixtures.md) 冻结身份、期望值、视口与故障恢复方法。实际负责人、镜像和运行结果在授权后据实登记。

## 实施步骤与交接

| 顺序／负责人 | 最小施工面及操作 | 交接条件 |
|---|---|---|
| W1a 前端 | `webui/src/lib/publicAccess.ts` 抽单段匹配，`app/App.tsx`、`HelpButton.tsx`、`SidebarAccountMenu.tsx` 与帮助壳统一。在 `HelpCenter.tsx` 提前交付 §3 的安全目标解析、旧别名与未知目标恢复，并补应用级测试。只读核对 auth guard，勿扩公开 API。先给 RequireAuth 加真实路由集成断言，再改判断。 | 仅 [HC-R0/01/02 的 W1a 子集](../qa/uat/suites/req0326-help-center-major-upgrade/cases.md)，登录恢复与保护页成对。不得登记整条通过 |
| W1b 快赢负责人／0326 复核 | 核 `server/help-pages.ts`、`server/index.ts`、`src/lib/types.ts`、`src/lib/breadcrumbs.ts`、`HelpCenter.tsx`，检查 §3 的显示去重、JSON 校验器、搜索清洗和下载迁移。首次改变 JSON 的提交必须同步交付版本化 ETag、双向缓存测试、API 文档与清单。缺项由首次变更方在交接前补正并重新取证，禁止延至 W2。 | 原 SC-01–08 证据可追溯，记录门户前基线。原 UX 台账由原条目更新。 |
| W2a 前端 | 将 `HelpCenter.tsx` 的职责限定为 URL、查询和模式编排。复用 W1a 解析器，扩展门户、tools 与定位历史。提取 `HelpLegacyFallback`、`HelpArticleView`、`HelpSearchPanel`。保持 query key 和原文复制语义，禁用门户及 tools 的虚构页请求。 | 先验已落地的旧响应与跨版本分支，涉及新门户、示例及搜索交互的完整 HC-02/04/07/08 在 W2b 后执行 |
| W2b 前端／内容 | 新建 `HelpHomePortal`、`HelpToolsMatrix`，维护有类型的目标表、排障索引与六类模板。按实际 nav 生成地址，指南使用固定列表。核对 `ApiDownloadLink.tsx` 和 `lib/downloadApiFile.ts` 的可选源码校验与读取异常，回归未传选项的旧调用方。对照 0215 后基线逐项验证，不引入 iframe、CMS 或站点发权。 | HC-03/05/06，断链、错误下载与模板污染均阻断 |
| W2c 测试／交付 | 收齐前台浏览器、缓存、直接 MCP、任务计时及失败恢复证据，复查 E1–16 和两套清单。 | HC-R0 和 HC-01–10，任一缺证不得交接为已通过 |

## 验收与门禁

- 文档阶段执行两份 `node scripts/lint-spec-docs.mjs --file <路径>`、`npm run lint:spec-suite`（含 `lint:spec`、`lint:e2e-ledger`）、`npm run lint:inventory-stage`、`npm run lint:terminology`、`npm run lint:ia-boundary`、`git diff --check`，用 `node scripts/pm/release-gap-radar.mjs --version v0.45.0 --json` 单查本条。状态切换后重跑。
- 运行阶段先写失败测试。服务端覆盖别名全量映射、首段与围栏、清洗排序、白名单、条件请求。前端覆盖两个身份入口、路径表、组合输入、防抖与历史、缺字段、慢回包、剪贴板与下载拒绝。`login-public-help` 单测只验登录链接不足以证明子路由可达，另补应用级用例。
- 根目录追加 `npm run lint:url-driven-input`。在 `webui/` 跑 `npm test -- server/__tests__/help.test.ts server/__tests__/help-pages.test.ts src/__tests__/help-center.test.tsx src/__tests__/help-center-v2.test.tsx src/__tests__/login-public-help.test.tsx` 并纳入新增的应用路由、导航、下载和配置用例。执行 `npm run lint:copy-surfaces`、`npm run lint:button-feedback`、`npm run lint:design-system` 及 `npm run build`。
- 实施同批核对 `webui/docs/03-api-spec.md`（可选字段、缓存和搜索）、`webui/scripts/{copy,download}-surfaces.manifest.json`。迁移原 `help-copy-markdown`、`help-llms-txt` 的实际文件和计数，后者路由改 `/help/ai-resources`。新增配置、自检复制和两种源码下载按实际调用点登记并补 UAT-COPY、UAT-BTN 用例。点击覆盖须有真实探针，未取证不得提前写 click。
- 进栈先跑约 5–10 分钟 Day-0，再跑完整对照。REQ-0188 HN-01–05 按新版差异重放，不改历史结果。纯 MCP 用独立最小权限 Token，无浏览器会话，不将发现工具等同问数成功。若改动扩至问询执行，停止并重审架构与 MIP 风险。

## 浏览器验证

- 路由：/help、/help/:pageId
- 视口：1440×900
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16
- 证据：未执行

## 补充视口与计时

1280×800 补验全元素，右栏按现有断点可隐藏，左栏、搜索、正文和主动作仍可达。无移动窄屏承诺。前台 Chrome，导航至可操作及点击至目标可见用墙钟计时，与同窗各 API 分列。报告主视口各元素判定仅一次，补充视口单列。按 HC-10 区分系统加载与用户操作时间。

## 完成定义

开发提交、测试报告、版本指纹和 SC 对照表齐全，所有必做项通过且无未解决降级，再按测试台实判更新 INDEX、需求、Spec、Plan 和勾连表。失败保留首败与复验。不得以其他套件结果替代本条运行证据。功能合同收口不授予上线或交付权限。

## 风险与回滚

错页、认证回跳、越权、配置泄露、无效下载或主路径回退立即阻断。先保留脱敏复现证据。W2 可整批回退到已验证的 W1a＋快赢组合，包含构建产物和调用清单，恢复 FAQ 默认页，不撤免登录修复。若问题在 W1，回退到前一已验证整包，记录旧版子路径限制，给出 `/help?section=admin-break-glass` 和 `/api/help/handbook` 逃生。核验旧前端＋新接口、新前端＋旧接口与原包，重放 HC-R0/01/07/08。状态仍按失败处理，禁止放宽 guard 或删除缓存证据。
