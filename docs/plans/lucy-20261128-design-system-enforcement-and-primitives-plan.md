# WebUI 设计系统强制落地与受限原语库 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v0.1** |
| 日期 / 功能编号 | 2026-11-28／**REQ-0123** |
| 状态 | S5.func｜功能合同已收口（2026-11-29）。配对 Spec；Batch A–D 已入库；OQ-3＝A；D1-A／D2-A 已落；测试台现值 **PASS**（2026-12-07 补证前台分列计时：[补证跑次](../qa/uat/suites/design-system-enforcement/runs/2026-12-07-cursor-ds123-supp.md)，前次 [formal](../qa/uat/suites/design-system-enforcement/runs/2026-11-29-cursor-ds123-formal.md)）；[收口](../reviews/2026-11-29-req0123-s5-closure-record.md)。≠ 可上线 |
| 授权边界 | Batch A–D；OQ-3＝A（评测域）；2026-11-30 文案落地与远程对齐；正式 UAT／收口（D1-A／D2-A／D5-A） |
| 验收 | Spec SC-01–SC-12（正式浏览器跑次全绿） |
| 关联 | [Spec](../specs/lucy-20261128-design-system-enforcement-and-primitives-spec.md) |

## 目标

落地受限原语库与 `lint:design-system`，使新建／改版页遵循统一按钮与确认交互。

## 开工前置

1. Spec Batch A 终稿确权与开发授权已获（2026-11-28）。
2. 不改导航 IA；不引入重型组件库。

## 任务分解

### Task A：Batch A 原语与门禁（已入库 `0447b97c`）

1. `<Button>`／`<ConfirmDialog>` 入 `webui/src/components/ui/`。
2. `lint:design-system` 存量只减不增。
3. 新页蓝图登记。

### Task B：Batch B 止血（已授权）

1. 清非 Token 色板 + 失效 `border-border`/`bg-bg`；裸表迁 `.pl-data-grid`；剥 `.pl-btn--xs` min-w。
2. 14 处 `window.confirm` → `<ConfirmDialog>`（含 `useRolesAgentDraftGuard`）；下调 baseline；DS-R2→0。

### Task A-UAT：Batch A／B 浏览器抽检（已完成）

见 [A／B 抽检](../reviews/2026-11-28-req-0123-batch-a-b-browser-spotcheck.md)。

### Task C：Batch C 体验升级（已授权并实现）

1. `<DataGrid>`／`SortableTh` 落地 Catalog／Tokens／AgentList／RunList／PublishHistory。
2. `AsyncRegion` 清零 DS-R5；`<EmptyState>` 补空态 Next-Step。
3. 非 Domain Placeholder（AccessMap 等）；Domain 文案待 OQ-3。

### Task C-UAT：Batch C 浏览器抽检

- 状态：**PASS WITH GAP**（含 2026-11-29 AgentList／PublishHistory 排序补验；RunList 空态未点排序）
- 证据：[docs/reviews/2026-11-28-req-0123-batch-c-browser-spotcheck.md](../reviews/2026-11-28-req-0123-batch-c-browser-spotcheck.md)

### Task D：Batch D 架构收口（已入库 `00b2b04e`）

1. StatusPill／SideDrawer／ModalDialog；`app.css` 分层；CommandPalette＋`/`。
2. 静态 R1–R5＝0。

### Task D-UAT：Batch D 浏览器抽检

- 状态：**PASS WITH GAP**
- 证据：[docs/reviews/2026-11-28-req-0123-batch-d-browser-spotcheck.md](../reviews/2026-11-28-req-0123-batch-d-browser-spotcheck.md)

## 验收

- SC-01–SC-07 与非 Domain 的 SC-08；A–D 抽检记录（均 PASS WITH GAP）。

## 浏览器验证

- 路由：/admin/tokens
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6
- 证据：docs/reviews/2026-11-29-req0123-browser-evidence.md

## 完成定义

- A–D 抽检有计时记录；R1–R5＝0；门禁绿；OQ-3 仍开放。≠ 功能合同收口。

## 风险

- 未授权越界改 IA／Domain 文案；OQ-3 未裁前不得改评测 Domain 文案。
