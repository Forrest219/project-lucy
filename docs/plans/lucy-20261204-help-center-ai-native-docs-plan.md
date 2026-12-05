# Help Center 三栏按页阅读与 AI-Native 文档端点优化 Plan

| 元数据 | 内容 |
|---|---|
| 文档版本 / 日期 | v1.0 / 2026-12-04 |
| 主 Spec / 需求 | [Spec](../specs/lucy-20261204-help-center-ai-native-docs-spec.md) / REQ-0188 |
| 状态 | S5｜功能合同已收口（2026-12-05）。UAT **PASS WITH FINDINGS**（[跑次](../qa/uat/suites/help-center-ai-native-docs/runs/2026-12-05-cursor-hn.md)）· [收口](../reviews/2026-12-05-req0188-s5-closure-record.md)。**≠ 可上线** |
| 授权边界 | 委托人 2026-12-04 指示继续推进 `/help` 优化并按仓库 Spec 规范落盘 Spec 套件；可改 `/help` 前后端、帮助 API 契约、复制／下载清单、Spec／Plan／UAT 套件及索引行；不改主导航 IA、问数运行时或共享容器，不提交／推送 |
| 验收 | 主 Spec SC-01–SC-08；[UAT](../qa/uat/suites/help-center-ai-native-docs/suite.md) |

## 目标

将 `/help` 从 300 KB 整本单页渲染重构为按页加载的三栏文档阅读体验，同时对外提供免登录、机器可读的 `.md` / `llms.txt` / `llms-full.txt` 端点与 `ETag` 304 缓存，并确保全面通过仓库类型检查、前端规范门禁与 Spec 套件门禁。

## 开工前置

- 确认分支处于 `lucy-v0.40`，保留工作区其他在途任务（UAT/cutover）文件不动。
- 读取 `AGENTS.md`、`webui/docs/03-api-spec.md`、`webui/scripts/copy-surfaces.manifest.json`、`webui/scripts/download-surfaces.manifest.json` 及既有 `/help` 源码与测试。
- 明确浏览器验收边界：静态门禁与 jsdom 单测不替代独立 Docker 前台浏览器实测；未完成前台浏览器取证前阶段停留在 S4，测试台记 `NOT RUN`。

## 实施步骤

1. 服务端实现 `webui/server/help-pages.ts` 并在 `webui/server/index.ts` 注册 `/api/help/nav`、`/api/help/pages/:pageId`（含 `.md`）、`/api/help/llms.txt`、`/api/help/llms-full.txt` 与 `ETag` 304 处理，升级 `/api/help/search` 支持多词与分组元信息。
2. 前端升级 `webui/src/app/App.tsx`、`/help/:pageId` 路由、`webui/src/pages/HelpCenter.tsx`、`webui/src/components/MarkdownPreview.tsx`、`webui/src/lib/types.ts`、`webui/src/lib/queryKeys.ts` 与 `webui/src/styles/base.css`，实现三栏布局、ScrollSpy、悬停预取、代码块复制、Copy as Markdown 与旧版回退路径。
3. 修复门禁与类型问题：`AsyncRegion` 状态改用 `pending`；剪贴板调用统一走 `copyTextWithToast` 并登记 `copy-surfaces.manifest.json`；`llms.txt` 改用 `ApiDownloadLink` 并登记 `download-surfaces.manifest.json`；补齐术语翻译防御；在 `webui/docs/03-api-spec.md` 登记 4 个新增端点。
4. 运行 `npm run lint:spec`、`webui` 全部 6 项 `pretest` 门禁、`/help` 相关 41 项 Vitest 测试、TypeScript 类型检查与 `vite build`。
5. 落盘 REQ-0188 Spec 套件（需求正文、Spec、Plan、UAT Suite/Cases/Fixtures）并同步登记常青需求池、`docs/README.md`、`docs/plans/README.md`、`docs/qa/uat/INDEX.md`、`docs/qa/uat/suite-faces.json` 与 `docs/governance/e2e-ledger.md`。
6. 待后续窗口：在独立 Docker lean 环境中执行 `UAT-SUITE-HELP-AI-NATIVE-DOCS`（HN-01–HN-05）真实前台浏览器与分列计时验证，全部通过后再评估推进至 S5。

## 验收与完成定义

- 自动化与门禁阶段（本轮已完成）：SC-01–SC-07 对应单测、组件测、`lint:spec`、WebUI 全量 `pretest` 门禁、`/help` 零 TS 报错与 `vite build` 全部通过；Spec 套件新增项无 `lint:spec-docs` / `lint:uat-verdict` / `lint:e2e-ledger` 新增违规。
- 最终功能合同收口（待执行）：SC-08 在独立 Docker 环境中完成真实前台浏览器实测并留存分列计时跑次，INDEX 判定转 PASS 后方可收口。

## 浏览器验证

- 路由：/help、/help/:pageId
- 视口：1440×900
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14
- 证据：未执行

## 风险

- 本次工作区同时存在其他在途 UAT/cutover 改动：仅修改与 `/help` 相关的文件及共享索引新增行，不触碰其他任务文件。
- 沙箱环境下 `supertest` 绑定 `0.0.0.0` 会触发 `EPERM`：新增 `help-pages.test.ts` 已采用 `app.inject` 避免端口监听依赖；完整端口级回归待独立 Docker 候选验证。
- 独立 Docker 前台浏览器验收尚未执行：当前诚实保持阶段 `S4` 与测试台 `NOT RUN`，不提前主张 S5 或可上线。
