# 设计：行权限配置任务向导（Phase 1）

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-28 |
| 需求 | [REQ-0130](../backlog/entries/REQ-0130-row-policy-setup-wizard.md) |
| Spec | [lucy-20261128-row-policy-setup-wizard-spec.md](../specs/lucy-20261128-row-policy-setup-wizard-spec.md) |
| 来源 | [2026-11-28 审阅](../reviews/2026-11-28-row-policy-ux-functional-review.md) §3.4.1；委托人「开 phase1」 |
| 状态 | 设计已定稿；Spec v1.0 经 Kimi 三轮对抗定稿；≠ 可上线 |

## 已锁定决策

| 项 | 选择 |
|---|---|
| 形态 | 完整任务向导 + 一键落库（非引导壳） |
| 入口 | `/admin/row-policies` 页顶 CTA；**不**改侧栏／导航 IA |
| Agent 角色 | 落库时**替换**为仅新建专用 Role（确认后） |
| 谁 | 只选已有 Agent |
| 取值 | 字段 + 等于／属于；尽力 distinct，失败手填披露 |
| 实现 | 编排 API `POST /api/admin/row-policy/setup-wizard`（dryRun-first） |

## 页面流摘要

谁 → 哪张表 → 哪些取值 → 确认（含角色替换警告）→ dryRun → commit。

## 专用 Role 摘要

- `roleId`：`rp_<agentId>_<sourceName>`（冲突自动后缀）；可改。
- v2；`connections`＋单条 scoped `tableSelector`（内联行条件）；**禁止** catalog_bound。
- 默认工具：`lucy_catalog`、`lucy_query`、`lucy_explain_query`、`lucy_begin_question`、`lucy_continue_question`（不含 `lucy_read_source`／`lucy_freshness`）。
- 确认仅 Role create 消费一次；Agent 替换靠 CAS＋`replaceRoles`＋owner 门。

## 非目标

新建 Agent、多表、改导航、P1-29 硬存在性门禁、改 FinalRows 代数。
