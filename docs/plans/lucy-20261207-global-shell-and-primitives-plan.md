# Lucy 0.45 全局壳层与共享原语统一 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 | 实施 Plan |
| 版本 / 日期 | v0.2 / 2026-12-25 |
| 状态 | S2｜终稿已确权（v0.2，2026-12-25 独立终审裁决 READY，见[独立终审记录](../reviews/2026-12-25-req0214-global-shell-s2-independent-review.md)）；设计冻结，未获开发授权；≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 授权边界 | 委托人批准 0.45 第二批套件推进至 S2 定稿；未获 S3 开发授权前不得修改运行代码、导航 IA、设计系统正文或页面实现 |
| 验收 | 按配对 Spec 的 SC-01–SC-08 与 `UAT-SUITE-GLOBAL-SHELL` 验收；UAT PASS ≠ 功能合同收口 ≠ 可上线 |

## 目标

冻结 `webui/src/app/navigation.ts`（`main @ 2a8feae9`）现有 7 分组／28 入口 IA，承接已 S2 定稿的 `REQ-0214 (1/4)` v0.2 Token 合同，统一全局壳层与共享原语的使用方式。产出是逐页迁移清单、共享组件补齐和浏览器验收方案；本 Plan 当前不写运行代码。

## 开工前置

1. `REQ-0214` 已入常青池，目标版本为 `v0.45.0`。
2. 配对 Spec 完成 S2 终稿确权。
3. 前置子项 `REQ-0214 (1/4)` 设计基座与 Token Spec（v0.2）已完成 S2 定稿，共享原语规则与 Token 契约已确认。
4. 委托人另发 S3 开发授权；任何导航 IA 变更另行取得独立确认（本 Plan 默认零 IA 变更）。

## 实施步骤

1. 壳层盘点：逐项记录 `webui/src/app/navigation.ts` 28 个入口的 PageHeader、H1、面包屑、动作数量、primary 数量与空／加载／错误态。
2. 共享原语盘点：列出 `ui/Button`、`ui/ModalDialog`／`ui/SideDrawer`／`ui/ConfirmDialog`、`ui/DataGrid`、`MetricCard`、`AsyncRegion`、`ui/EmptyState`、`ui/StatusPill`（含存量 `StatusBadge` 收敛）、Toast 与 FilterInput 的存量偏差。
3. 壳层统一：先改 AppFrame／PageHeader／侧栏视觉与动作预算，不改导航项与路由。
4. 原语迁移：按页面批次把自写浮层、表格、指标卡、筛选输入迁到共享原语。
5. 状态统一：把空／加载／错误／0 条态收敛到共享模式，补可执行下一步。
6. 可访问性补齐：浮层名称、焦点进入／归还、键盘关闭、控件名称。
7. 逐页 Plan：每个页面或强相关页面组写交互合同、元素清单与浏览器验证。
8. 结构层验证：跑 `cd webui && npm run e2e:release-ux`，确认侧栏入口与页头结构覆盖。

## 验收

- `node scripts/lint-spec-docs.mjs --file docs/specs/lucy-20261207-global-shell-and-primitives-spec.md`
- `cd webui && npm run lint:design-system`
- `cd webui && npm run lint:terminology`
- `cd webui && npm run lint:ia-boundary`
- `cd webui && npm run lint:url-driven-input`
- `cd webui && npm run lint:copy-surfaces && npm run lint:button-feedback`
- `cd webui && npm run e2e:release-ux`
- 28 个入口的 1440×900 与 1280×800 浏览器复核
- 5 个基准页的浮层键盘与焦点复核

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

不适用：本 Plan 当前只做文档起草与规则定义，不实施运行代码；实际页面批次 Plan 另写浏览器验证。
