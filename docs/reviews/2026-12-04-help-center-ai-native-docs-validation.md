# REQ-0188：Help Center 三栏按页阅读与 AI-Native 文档端点验证记录

| 元数据 | 内容 |
|---|---|
| 需求 / Spec / Plan | REQ-0188 · [Spec](../specs/lucy-20261204-help-center-ai-native-docs-spec.md) · [Plan](../plans/lucy-20261204-help-center-ai-native-docs-plan.md) |
| 日期 / 分支 | 2026-12-04 / `lucy-v0.40`（基线 `379be24d`） |
| 阶段 / 现值 | **S4｜实现已落地待真实浏览器验收**；测试台 [UAT-SUITE-HELP-AI-NATIVE-DOCS](../qa/uat/suites/help-center-ai-native-docs/suite.md) 为 `NOT RUN`。本记录不表示功能合同已收口或可上线 |

## 1. 本轮已完成验证（自动化与静态门禁）

| 检查项 | 命令 | 结果 |
|---|---|---|
| API 契约与 Spec 对齐 | `npm run lint:spec` | **PASS**（221 条 REST 路由全部对齐，含 `/api/help/nav`、`/api/help/pages/:pageId`、`/api/help/llms.txt`、`/api/help/llms-full.txt`） |
| WebUI 术语翻译防御 | `npm --prefix webui run lint:terminology` | **PASS** |
| WebUI 导航 IA 边界 | `npm --prefix webui run lint:ia-boundary` | **PASS** |
| WebUI URL 驱动输入框 | `npm --prefix webui run lint:url-driven-input` | **PASS**（184 文件） |
| WebUI 复制入口门禁 | `npm --prefix webui run lint:copy-surfaces` | **PASS**（`HelpCenter.tsx`、`MarkdownPreview.tsx` 已统一走 `copyTextWithToast` 并登记） |
| WebUI 按钮反馈门禁 | `npm --prefix webui run lint:button-feedback` | **PASS**（`llms.txt` 已改用 `ApiDownloadLink` 并登记） |
| WebUI 设计系统门禁 | `npm --prefix webui run lint:design-system` | **PASS**（`DS-R1`–`DS-R5` 全为 0） |
| 服务端同步 I/O 门禁 | `npm run lint:server-sync-io` | **PASS**（无新增同步 I/O） |
| 手册锚点门禁 | `npm run lint:handbook-anchors` | **PASS**（160 anchor links / 168 TOC sections） |
| `/help` 单元与组件测试 | `vitest run server/__tests__/help-pages.test.ts src/__tests__/help-center-v2.test.tsx src/__tests__/help-center.test.tsx` | **PASS**（3 文件 / 41 测试全绿） |
| `/help` TypeScript 检查 | `npm --prefix webui run typecheck` | `/help` 与 `MarkdownPreview` 相关文件 **0 报错**（全仓仅剩无关文件 `server/runtime/control-tool-channel.test.ts:88` 既有报错） |
| 前端生产构建 | `vite build` | **PASS**（`✓ built in 553ms`） |

## 2. 元素清单状态（合同路由 `/help、/help/:pageId`，视口 `1440×900`）

以下为当前阶段逐项登记；真实前台浏览器（1440×900，含分列计时）尚未在独立 Docker 中执行，待 `UAT-SUITE-HELP-AI-NATIVE-DOCS`（HN-01–HN-05）跑次补齐：

- E1：未执行（待独立 Docker 前台浏览器实测；jsdom 组件测已覆盖左侧分组目录与搜索框）。
- E2：未执行（待独立 Docker 前台浏览器实测；`AsyncRegion(status="pending")` 已通过类型检查与构建）。
- E3：未执行（待独立 Docker 前台浏览器实测；旧版 `/api/help/handbook` 回退路径由 35 例组件测覆盖）。
- E4：未执行（待独立 Docker 前台浏览器实测；无命中空态与清除搜索由组件测覆盖）。
- E5：未执行（待独立 Docker 前台浏览器实测；默认页与搜索结果渲染由组件测覆盖）。
- E6：未执行（待独立 Docker 前台浏览器实测；`llms.txt` 已改用 `ApiDownloadLink` 并过 `lint:button-feedback`）。
- E7：未执行（待独立 Docker 前台浏览器实测；页头来源路径与更新时间由组件测覆盖）。
- E8：未执行（待独立 Docker 前台浏览器实测；`/help/:pageId` 与旧深链解析由单测覆盖）。
- E9：未执行（待独立 Docker 前台浏览器实测；单页切换占位由 `AsyncRegion(status="pending")` 承接）。
- E10：未执行（待独立 Docker 前台浏览器实测；404 错误态由服务端单测与前端错误分支覆盖）。
- E11：未执行（待独立 Docker 前台浏览器实测；单页下搜索空态与清除由组件测覆盖）。
- E12：未执行（待独立 Docker 前台浏览器实测；三栏正文与右侧本页目录由 `help-center-v2.test.tsx` 覆盖）。
- E13：未执行（待独立 Docker 前台浏览器实测；`Copy as Markdown` 与代码块复制已走 `copyTextWithToast` 并过 `lint:copy-surfaces`）。
- E14：未执行（待独立 Docker 前台浏览器实测；面包屑与上下篇导航由 `help-center-v2.test.tsx` 覆盖）。

## 3. 未执行与环境说明

- 沙箱非联网模式下 `server/__tests__/help.test.ts` 中 5 条基于 `supertest` 绑定 `0.0.0.0` 的用例触发 `EPERM`（其余 43 条全绿）；新增的 `help-pages.test.ts` 采用 `app.inject` 全部通过。
- 本轮未重启共享 demo 容器，未执行 `git commit` / `git push`。
