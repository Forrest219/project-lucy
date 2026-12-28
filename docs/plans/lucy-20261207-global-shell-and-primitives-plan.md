# Lucy 0.45 全局壳层与共享原语统一 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 | 实施 Plan |
| 版本 / 日期 | v0.3 / 2026-12-25 |
| 状态 | S5｜功能合同已收口（v0.3，2026-12-25 隔离 Docker `lean` 真实 Chrome UAT [`UAT-SUITE-GLOBAL-SHELL`](../qa/uat/suites/global-shell-and-primitives/suite.md) 87/87 路由×视口与 10/10 浮层 PASS，见[S5 收口记录](../reviews/2026-12-25-req0214-global-shell-s5-closure-record.md)）；**≠ 伞形 REQ-0214 全量完成；≠ 可上线** |
| 授权边界 | 委托人已批准 2/4 的 S3 开发；本范围已完成实施与真实 Chrome UAT 收口。3/4、4/4 与导航 IA 仍须各自授权。 |
| 验收 | 已按配对 Spec 的 SC-01–SC-08 与 [`UAT-SUITE-GLOBAL-SHELL`](../qa/uat/suites/global-shell-and-primitives/suite.md) 实跑通过（[2026-12-25 跑次](../qa/uat/suites/global-shell-and-primitives/runs/2026-12-25-batch2-s3-browser/report.md)）；≠ 伞形全量完成 ≠ 可上线 |

## 目标

冻结现行 `webui/src/app/navigation.ts` 现有 7 分组／28 入口 IA，承接已 S5 收口的 `REQ-0214 (1/4)` v0.2 Token 合同，统一全局壳层与共享原语的使用方式。2/4 已完成共享壳层、5 个基准页原语收敛与全站结构门禁；其余页移交 3/4、4/4，余量目标为 `v0.45.x`。

## 开工前置

1. `REQ-0214` 已入常青池，目标版本为 `v0.45.0`。
2. 配对 Spec 完成 S2 终稿确权。
3. 前置子项 `REQ-0214 (1/4)` 设计基座与 Token Spec（v0.2）已 S5 收口，共享原语规则与 Token 契约已确认。
4. 委托人另发 S3 开发授权；任何导航 IA 变更另行取得独立确认（本 Plan 默认零 IA 变更）。

## 实施步骤

1. 壳层与原语底座修复：修复 `PageHeader.tsx:55-61` ReactNode 标题同名面包屑抑制失效 Bug；为 `ui/ModalDialog.tsx` 补齐 `closeDisabled`；将 `ui/StatusPill.tsx:31` `size="xs"` 升级为 ≥ 12px 对齐 1/4 Token；将 `MetricCard` 纳入 `ui/index.ts`。
2. 5 个基准页原语与浮层收敛（`/admin/tokens`、`/catalog`、`/skills`、`/connections/enabled-tables`、`/admin/agents`）：替换 4 页非 Radix 手写浮层（`Tokens.tsx:526`、`RenewTokenDialog.tsx:59`、`CatalogBatchPanel.tsx:170`、`TableWhitelist.tsx:1513`、`AgentList.tsx:506`）；迁移 `Catalog.tsx` 并删除 `StatusBadge.tsx`；收敛 `SkillList.tsx` 局部状态标签与裸加载/错误态。
3. 存量债务基线登记：盘点并向 `lint:design-system` 补齐 17 个 `pl-drawer-backdrop`、7 个 `pl-modal-backdrop`、12 个 `pl-wiki-preflight-*` 及 5 处局部状态标签的只减不增基线，剩余 23 页逐页迁移清单移交 3/4 与 4/4 子 Plan。
4. 多视口与 IA 冻结门禁补齐：扩展 `e2e:release-ux` 覆盖 `1440×900` 与 `1280×800` 横向溢出、同 action group 单 primary 与 5 基准页浮层键盘/焦点闭环，并运行 `navigation.test.ts` 锁定 7 分组／28 入口零漂移。
5. 前台浏览器复核与计时：在 5 个基准页执行真实前台浏览器复核与即时计时（页面与 API 耗时分列），完成 28 入口双视口检查。

## 验收

- `node scripts/lint-spec-docs.mjs --file docs/specs/lucy-20261207-global-shell-and-primitives-spec.md`
- `cd webui && npm run lint:design-system`（含新增非 Radix 浮层与 `StatusBadge` 门禁）
- `cd webui && npm run lint:terminology`
- `cd webui && npm run lint:ia-boundary`（文案越界）＋ `cd webui && npm run test -- src/__tests__/navigation.test.ts`（7 分组／28 入口冻结锁定）
- `cd webui && npm run lint:url-driven-input`
- `cd webui && npm run lint:copy-surfaces && npm run lint:button-feedback`
- `cd webui && npm run e2e:release-ux`（S3 扩展覆盖 `1920×1080` + `1440×900` + `1280×800`）
- 28 个入口在 `1440×900` 与 `1280×800` 下无横向溢出；5 个基准页（`/admin/tokens`、`/catalog`、`/skills`、`/connections/enabled-tables`、`/admin/agents`）浮层键盘／焦点与前台浏览器计时留证

## 完成定义

- 28 个入口的壳层结构盘点完成，偏差清单挂到逐页 Plan。
- 共享原语迁移完成，存量偏差只减不增。
- 页头动作、H1、面包屑、浮层与空态规则在浏览器中可复核。
- 导航项、路由与页内分页 Tab 未发生未授权变更。
- 所有验收项有证据；未完成项明确标记。

## 风险

| 风险 | 止损 |
|---|---|
| 顺手改导航 | 本 Plan 默认零 IA 变更；任何 IA 变更独立确认 |
| 共享原语迁移破坏页面行为 | 逐页 Plan + 交互合同 + 浏览器验证；保留回滚点 |
| 页面批次过多导致收口失控 | 按 28 项清单分批；每批有独立验收 |
| 只统一外观不改状态 | 把空／加载／错误态与可执行下一步纳入 SC |

## 浏览器验证

不适用：本 Plan 对应 Spec 走交互合同豁免；2/4 收口所用真实前台浏览器证据见[跑次报告](../qa/uat/suites/global-shell-and-primitives/runs/2026-12-25-batch2-s3-browser/report.md)，不把本豁免段改写成验收主张。
