# Lucy Help Center `/help` 快赢优化 Plan（终稿）

| 字段 | 内容 |
|---|---|
| 文档类型 | 实施 Plan |
| 版本 / 日期 | v0.3 / 2026-12-07 |
| 状态 | S5｜v0.3 终稿已确权（2026-12-07，委托人复核通过；Spec 同批终稿确权）；开发授权已获得，五项功能合同收口 · [收口](../reviews/2026-12-27-req0215-help-quick-wins.md) |
| 授权边界 | 2026-12-27 委托人单独授权五项改动补齐与验证，再与 REQ-0326 集成。旧线四条底座未全绿，保留原判定，本次只对本条单列放行。 |
| 验收 | 按配对 Spec 的 SC-01–SC-08 与 `UAT-SUITE-HELP-CENTER-QUICK-WINS` 验收；UAT PASS ≠ 功能合同收口 ≠ 可上线 |

## 目标

用约 1.5–2 人日完成 `/help` 五项首屏级快赢：术语与面包屑统一、标题/导语去重、搜索摘要降噪、页头开发向信息收敛到 AI Resources、搜索空态下一步。不改变三栏 IA、搜索接口和正文信息架构。

## 开工前置

1. `REQ-0215` 已入常青池，目标版本为 `v0.45.0`，并进入同列车非核心跟踪。
2. 配对 Spec 完成终稿确权；`REQ-0188` 的 E6/E7/SC-04 受控修订在同一终稿确认中明确批准。
3. 单项授权仅覆盖 v0.45.0 非核心帮助功能，不改旧线底座结论。
4. 委托人已单独发出开发授权；授权范围只覆盖 `/help` 快赢五项，不扩到搜索筛选、角色卡或新页面。
5. `docs/ui-ux-feedback/pages/help.md` 的 `UX-HELP-005`–`009` 已登记为 Open；施工前只核对状态，不重复补录。

## 实施步骤

1. 先写测试：`help-center.test.tsx`、`help-center-v2.test.tsx` 与 `webui/server/__tests__/help-pages.test.ts` 覆盖面包屑、标题/导语去重、摘要清洗、空态与 AI Resources 下载；后端测试同时断言 `llms.txt`、`/api/help/nav` 与任务路由表的 description 不被清空。
2. QW-1：改 `HelpCenter.tsx` 文档视图与 legacy 视图，同步 `webui/src/lib/breadcrumbs.ts`；把“系统帮助”改为“系统手册”。明确 `PageHeader` 同名单项面包屑被抑制是预期行为，并更新原“系统帮助”断言。
3. QW-2：在服务端构建 `HelpPage` 时用与 `extractPageDescription()` 相同的纯文本归一化口径比较首段；**不把 `page.description` 置空**，只补可选布尔位 `descriptionDuplicatesLead`，前端据此隐藏文章头导语。`llms.txt`、`GET /api/help/nav` 与 AI Resources 任务路由表继续使用完整 description。前端只隐藏与页面标题同名的首个展示标题，保留页面 id 锚点。
4. QW-3：把清洗规则收窄为仅剥离“深链：/help?section=…”模板；保留“入口：/overview”等正常业务文案。`searchHelpSlicesV2()` 的匹配、计分、`firstIndex` 与摘要统一使用清洗后的文本。
5. QW-4：把来源路径从所有页头移除，迁到 AI Resources 文章信息区；把 `ApiDownloadLink` 从全局页头迁到 AI Resources **文章操作区**（与 Copy as Markdown／.md 并列），不再放在任何页头。直接读取 nav.sourcePath 展示来源，保留原机器文档与校验器、`download-surfaces.manifest.json` 的 `help-llms-txt` 路由为 `/help/ai-resources`、及其触发点与 `help-center-v2.test.tsx`。
6. QW-5：搜索空态补“清除关键词 / 查看常见问题速查 / 进入快速上手”三条互斥动作；不把 AI Resources 放进普通空态，AI Resources 仍留在左侧边栏底部。
7. 对比度：只改帮助页 `mark` 与选中态；小号文字 ≥ 4.5:1，选中态同时有左侧指示条或下划线，不以颜色为唯一线索。
8. 浏览器验证：1440×900 跑交互合同 E1–E14；1280×800 做结构补充复核；记录页面 ready 与 API 耗时。
9. 更新 `UX-HELP-005`–`009`：代码修复并评审后才写 Fixed，浏览器复核后才写 Verified。

## 验收

- `node scripts/lint-spec-docs.mjs --file docs/specs/lucy-20261207-help-center-quick-wins-spec.md`
- `npm --prefix webui test -- help-center.test.tsx help-center-v2.test.tsx`
- `npm --prefix webui test -- server/__tests__/help-pages.test.ts`
- `npm run lint:terminology`
- `npm run lint:url-driven-input`
- `npm --prefix webui run lint:design-system`
- `npm --prefix webui run lint:button-feedback`
- `npm --prefix webui run typecheck`
- 1440×900 与 1280×800 真实浏览器复核 E1–E14
- 搜索、目录、返回系统概览、AI Resources 下载四条路径可用

## 完成定义

- 五项快赢全部落地，SC-01–SC-08 有证据。
- 页面不再出现“系统帮助”面包屑、重复标题/导语、搜索摘要深链、页头来源路径与 llms 并列。
- AI Resources 页可见来源路径并提供可点击的 `llms.txt` 下载。
- 搜索空态有清除关键词、常见问题速查、快速上手三条互斥下一步，且不出现未登记术语。
- 1440/1280 无横向溢出；搜索、目录、返回系统概览、AI Resources 下载均可用。
- `UX-HELP-005`–`009` 按台账规则更新；未完成项明确标记。

## 风险

| 风险 | 止损 |
|---|---|
| 去重破坏锚点 | 只隐藏同名展示标题，保留页面 id 锚点；标题/导语测试覆盖锚点 |
| 导语去重在前端前缀比对失效 | 服务端保留 description，只补 `descriptionDuplicatesLead` 布尔位；不在前端用含 Markdown/截断的 description 做前缀比对 |
| 搜索清洗误删正常文案 | 只剥深链模板，不删“入口：”；匹配与摘要同源 |
| 迁移 llms 下载导致按钮门禁失败 | 同步 `download-surfaces.manifest.json`（路由 `/help/ai-resources` 与触发点）、`help-center-v2.test.tsx`；验收跑 `lint:button-feedback` |
| 对比度调整影响全站 | 只改帮助页高亮/选中态，不动全局 token |
| 快赢扩张成中型改版 | 五项为硬边界；新增诉求另开 REQ/Spec |

## 浏览器验证

- 路由：/help、/help/:pageId
- 视口：1440×900
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14
- 证据：docs/reviews/2026-12-27-req0215-help-quick-wins.md

## 补充浏览器验证（1280×800）

- 视口：1280×800。
- 目的：结构补充复核，不作为交互合同的主证据视口。
- 检查：右侧 On this page 按现有断点隐藏；左侧目录、正文、搜索与页头不产生横向溢出；E4／E11 空态与 E6／E13 主动作仍可达。
