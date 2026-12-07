# REQ-0215 Help Center `/help` 快赢优化 — 终稿确权复核记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0215 Help Center `/help` 快赢优化 — 终稿确权复核记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-07 |
| 撰写人 | KSXC（基于委托人两轮复核意见与源码核对） |
| 委托人 | xingchen |
| 基于材料 | [Spec v0.3](../specs/lucy-20261207-help-center-quick-wins-spec.md) · [Plan v0.3](../plans/lucy-20261207-help-center-quick-wins-plan.md) · [REQ-0215](../backlog/entries/REQ-0215-help-center-quick-wins.md) · [Help 台账](../ui-ux-feedback/pages/help.md) · [REQ-0188 Spec](../specs/lucy-20261204-help-center-ai-native-docs-spec.md) |
| 适用范围 | `REQ-0215` 终稿确权（`v0.40.0` 同列车非核心；不入五道闸分母）；**≠ 开发授权；≠ 功能合同收口；≠ UAT PASS；≠ 可上线** |
| 输出位置 | `docs/reviews/2026-12-07-req0215-help-center-quick-wins-final-review.md` |

## 复核结论

委托人在对话中确认：**「认同通过，本套 v0.3-draft 已具备进入终稿确权的条件」**，并选择 **A：现在执行终稿确权**。本记录据此将 Spec／Plan 状态登记为 `v0.3 终稿已确权`。

本轮复核已闭合两轮指出的硬冲突：

1. **QW-2 回归风险**：不把 `page.description` 置空；保留其供 `llms.txt`、`GET /api/help/nav`、AI Resources 任务路由表与 `formatHelpPageMarkdown()` 使用；只新增可选布尔位 `descriptionDuplicatesLead` 控制文章头导语展示。
2. **QW-4 位置口径**：所有页头移除来源路径与 `llms.txt`；AI Resources 文章信息区展示来源，文章操作区保留 `ApiDownloadLink` 下载；`download-surfaces.manifest.json` 的 `help-llms-txt` 路由同步为 `/help/ai-resources`。
3. **QW-5 动作撞车**：搜索空态改为“清除关键词 / 查看常见问题速查 / 进入快速上手”三条互斥动作；AI Resources 留在左侧边栏底部，不进入普通空态。
4. **QW-1 覆盖**：补齐 `HelpCenter.tsx` 文档视图、legacy 视图、`webui/src/lib/breadcrumbs.ts` 与测试断言；同名单项面包屑被 `PageHeader` 抑制为预期行为。
5. **QW-3 清洗同源**：只剥离深链模板，不误删正常“入口：”文案；匹配、计分、`firstIndex` 与摘要使用同一清洗文本。
6. **文档一致性**：台账号、台账状态、快赢工期、测试文件、`lint:button-feedback`、基准页 `/skills`、1440/1280 视口与残余文案已对齐。

## 边界

- 本记录只证明 **终稿确权**，不证明实现、UAT、功能合同收口或可上线。
- **未获开发授权**。按 `v0.40.0` 同列车非核心准入，波次 1 四条核心底座测试台全绿前不发放开发授权。
- 实现未开始；`UX-HELP-005`–`009` 仍为 `Open`。
- REQ-0188 的 E6/E7/SC-04 受控修订已在本 Spec 显式登记，但需在实现授权与实施时同批更新 manifest 与测试，不能只改文档。

## 复核证据

- `node scripts/lint-spec-docs.mjs --file docs/specs/lucy-20261207-help-center-quick-wins-spec.md`：PASS
- `node scripts/lint-spec-docs.mjs --file docs/plans/lucy-20261207-help-center-quick-wins-plan.md`：PASS
- `npm run lint:spec-docs`：PASS（802 files）
- `npm run lint:terminology`：PASS
- `npm run lint:ia-boundary`：PASS
- `npm run lint:e2e-ledger`：PASS
- `npm run pm:gaps:check -- --version v0.40.0`：仅剩既有 `REQ-0213` 未入 scope 的失败；`REQ-0215` 已正确识别
