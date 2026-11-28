# WebUI 设计系统强制落地与受限原语库 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划／**v0.1** |
| 日期 / 功能编号 | 2026-11-28／**REQ-0123** |
| 状态 | S3｜v0.3。配对 Spec v0.4；**开发授权已获得（Batch A＋B＋C，2026-11-28）**；Batch C 实现已落工作树；浏览器抽检 PASS WITH GAP；OQ-3 未裁；≠ 功能合同收口；≠ 可上线 |
| 授权边界 | Batch A＋B＋C；禁止借本 Plan 扩权 Batch D；评测 Domain 文案冻结至 OQ-3 |
| 验收 | Spec SC-01–SC-12；本轮加 SC-06／SC-07 与非 Domain 的 SC-08 |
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

- 状态：**PASS WITH GAP**
- 证据：[docs/reviews/2026-11-28-req-0123-batch-c-browser-spotcheck.md](../reviews/2026-11-28-req-0123-batch-c-browser-spotcheck.md)

## 验收

- SC-01–SC-07 与非 Domain 的 SC-08；Batch C 抽检记录。

## 浏览器验证

- 路由：`/catalog`、`/admin/tokens`；本机 demo `http://127.0.0.1:55176`
- 视口：桌面自动化默认
- 状态：Batch C **PASS WITH GAP**
- 证据：见 Task C-UAT

## 完成定义

- Batch A 抽检有计时记录；Batch B R1／R2／R3 基线归零（R4／R5 属 C／D）；门禁绿。

## 风险

- 借本授权做 Batch C–D → 授权越界；本 Plan 明确禁止。
