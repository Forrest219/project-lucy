# REQ-0214（子项 1/4：设计基座与 Token 精修）S5 收口记录

- **日期**：2026-12-25
- **范围**：仅闭合 `REQ-0214` 子项 **1/4**（`lucy-20261207-ux-foundation-and-tokens-spec.md`）。伞形 `REQ-0214` 其余 3/4（壳层与原语、旅程统一、27 入口视觉精修）仍为 S1 草案，故需求池伞形行阶段码保持 `S1｜`。（已作废，不得当作现值：2/4 已于同日 S5，3/4 与 4/4 现为 v0.3 S1，伞形现为 S1，入口已校准为 28，余量目标 `v0.45.x`。）
- **分支**：`feat/req0214-ux-foundation-tokens`
- **结论**：**S5｜UAT PASS**（10/10 基准页×视口真实前台 Chrome 通过；6/6 可触发浮层焦点合同通过；2 处 `/skills` 可选预检浮层 skipped 如实记录；≠ 可上线，待 PR 合入 `main` 与后续发布门禁）

## 证据链

- Spec：[`docs/specs/lucy-20261207-ux-foundation-and-tokens-spec.md`](../specs/lucy-20261207-ux-foundation-and-tokens-spec.md)
- Plan：[`docs/plans/lucy-20261207-ux-foundation-and-tokens-plan.md`](../plans/lucy-20261207-ux-foundation-and-tokens-plan.md)
- 独立终审（S2）：[`docs/reviews/2026-12-25-req0214-ux-foundation-s2-independent-review.md`](2026-12-25-req0214-ux-foundation-s2-independent-review.md)
- UAT 套件：[`docs/qa/uat/suites/ux-foundation-and-tokens/suite.md`](../qa/uat/suites/ux-foundation-and-tokens/suite.md)
- UAT 跑次：[`docs/qa/uat/suites/ux-foundation-and-tokens/runs/2026-12-25-req0214-lean-browser/report.md`](../qa/uat/suites/ux-foundation-and-tokens/runs/2026-12-25-req0214-lean-browser/report.md)
- 结构化 JSON：[`ux-foundation-uat.json`](../qa/uat/suites/ux-foundation-and-tokens/runs/2026-12-25-req0214-lean-browser/ux-foundation-uat.json)

## 门禁与单测

- `npm run typecheck`：PASS
- 前端回归单测（`ux-foundation-tokens` / `tokens-page` / `admin-agents` / `table-whitelist`）：4 files / 179 tests PASS
- `lint-design-system`（DS-R1..R5=0）、`lint-terminology`、`lint-ia-boundary`、`lint-url-driven-input`：PASS
- 导航 IA 边界：未增删改一级分组、二级菜单项或二级页内分页 Tab。

## UAT 发现与修复

1. `/admin/tokens` 表格 Agent 链接点击高度 `16px` → 补齐 `pl-inline-link`（≥24px）。
2. `/admin/agents` `.pl-policy-degrade-metric-toggle` 与 `.pl-policy-degrade-notice-actions a` 点击高度 `16px` → 补齐 `inline-flex min-h-6 items-center`。
3. `/connections/enabled-tables` YAML 预览 `SideDrawer` 在 `1440×900` 异步禁用触发按钮导致焦点退回 `<body>` → 新增 `returnFocusTo` 参数透传，三个共享浮层原语补齐 `aria-modal="true"`。
