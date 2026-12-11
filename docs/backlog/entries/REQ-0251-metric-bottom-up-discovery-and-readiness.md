# REQ-0251：指标双向起跑（Bottom-Up 语义层发现）、Agent 就绪态与已认证变更轻量提示（Wave 2.5）

| 字段 | 内容 |
|---|---|
| 稳定 ID | `REQ-0251` |
| 历史别名 | — |
| 编号说明 | 2026-12-11 由 `REQ-0246` 顺延为 `REQ-0251`：原编号与 `lucy-v0.42` 多引擎对象名/StarRocks 方言需求冲突，避免稳定 ID 复用。 |
| 类型 | 需求 |
| 优先级 | `P1`（`v0.43.0` 第一批·Wave 2.5） |
| 漏斗阶段 | `S1｜`（以 Spec 头部为唯一事实源） |
| 目标版本 | `v0.43.0`（第一批） |
| 关联 Spec | [`lucy-20261211-metric-bottom-up-discovery-and-readiness-spec.md`](../../specs/lucy-20261211-metric-bottom-up-discovery-and-readiness-spec.md)（Spec 03.5，v0.1-draft） |
| 关联 Plan | [`lucy-20261211-metric-bottom-up-discovery-and-readiness-plan.md`](../../plans/lucy-20261211-metric-bottom-up-discovery-and-readiness-plan.md)（v0.1-draft） |
| 前置依赖 | `REQ-0240`（Spec 01）、`REQ-0241`（Spec 02）、`REQ-0242`（Spec 03） |
| 授权边界 | 2026-12-11 委托人批准起草 Wave 2.5 轻量 Spec 套件并落盘提交；2026-12-12 定档随 0.43 第一批发布；**未获终稿确权（S2）与开发授权（S3）**；未授权前禁止修改运行代码；仅在独立分支 `feat/0.43-metric-catalog` 维护，禁止合入 `lucy-v0.42`；≠ 功能合同收口；≠ 可上线 |

## 背景与问题

Wave 1（`REQ-0240`/`REQ-0241`）与 Wave 2（`REQ-0242`）已建立 Top-Down（从业务口径录入/CSV 导入再渐进绑表）的指标清单底座、断链巡检与只读 MCP 旁路发现工具。但在实际落地中存在两类典型摩擦：

1. **单向录入冷启动慢**：团队已在 `semantic-layer/` 沉淀了大量可用 `measures`，若只能从零手工录入或维护 CSV 再逐条绑表，技术与业务难以快速对齐。从业务出发（Top-Down）和从表出发（Bottom-Up）都是合理起点，最终需要汇聚到「业务口径 + 语义层绑定 + `certified` 认证 + 链路健康」才能稳定供给 AI Agent。
2. **Agent 侧缺少一眼可判的就绪态与轻量路由提示**：现有 `lucy_metric_search` / `lucy_metric_read` 已返回 `bindingStatus`、`bindingHealth` 与 `ai_context.caveats`，但未收敛出面向 Agent 决策的单一 `readiness` 状态，也缺少轻量粒度/范围路由提示（`granularity`、`scope`）；同时在 WebUI 修改已认证指标核心计算/绑定字段时缺少非阻断复核提醒。

## 本条定位与轻量边界

本条定位为 **Wave 2.5 轻量级增强**，坚持「不重做、不引入重流程」原则：

- **纳入范围**：
  1. **Bottom-Up 只读发现**：新增 `GET /api/metrics/discover` 扫描未纳管的 `semantic-layer/` measures，并在 `/metrics` 现有页头动作组增加次按钮「从语义层发现」弹窗，支持勾选批量导入为 `draft + bound` 草稿。
  2. **MCP 就绪态与轻量路由字段**：在 `MetricBindingSchema` 增加全可选的 `granularity` / `scope`；在 `lucy_metric_search` / `lucy_metric_read` 增加实时派生 `readiness`（`query_ready` / `glossary_only` / `needs_attention`）并复用既有 `ai_context.caveats`。
  3. **已认证变更轻量提示**：在 `MetricDrawer` 编辑 `certified` 指标核心口径/绑定字段时展示非阻断提示，提供可选「保存时降级为草稿待复核」勾选项。
- **明确不做**：
  - 不新增数据库表、候选状态存储或新侧边栏导航路由；
  - 不修改 `lucy_query` 执行引擎、`publish-coordinator.ts` 或 `semantic-layer/` 文件；
  - 不引入外部异构 YAML 解析器、跨表复合指标引擎或多人审批工作流。
