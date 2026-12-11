# REQ-0241：WebUI 轻量指标清单（`/metrics`）、三区渐进表单与 CSV/Excel 批量导入

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0241` |
| 类型 | 需求 |
| 优先级 | P0（`v0.43.0` 第一批：指标清单 2/4） |
| 阶段 | S3 |
| 目标版本 | v0.43.0（第一批） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。2026-12-11 委托人已独立确认新增 `/metrics` 导航入口并发放 Wave 1（01+02）开发授权（S3）；2026-12-12 定档随 0.43 第一批发布，在独立分支 `feat/0.43-metric-catalog` 实施与验证、禁止合入 `lucy-v0.42`；≠ 功能合同收口；≠ 可上线 |

## 来源与背景

- 提出日期 / 来源：2026-12-11／委托人（xingchen）。承接 [REQ-0240](REQ-0240-metric-catalog-schema-and-storage.md) 的数据契约，面向业务人员与数据治理方提供低门槛的 WebUI 指标清单管理入口与旧 Excel 字典迁移能力。
- 痛点：指标口径长期散落在 Excel 中难以共享与检索；如果强行要求录入指标时同步配置复杂的语义层表绑定，业务人员不会用，导致上线阻力大。

## 期望方向（非实现承诺）

- 提供独立 Fastify CRUD API（`webui/server/metrics.ts`）与 WebUI `/metrics` 列表页（支持按治理状态、绑表进度、业务域与同义词筛选）。
- 采用三区渐进侧滑抽屉表单：1. 基础口径（默认展开，4 项必填 30 秒完成草稿保存）；2. 表与语义绑定（默认折叠，只读读取 `semantic-layer/` 级联下拉）；3. Agent 避坑与校验（默认折叠）。
- 提供 CSV / Excel 批量导入向导（含 `dryRun` 冲突预检、单次上限 500 条、默认跳过已认证条目不覆盖），落盘为 `draft + unbound`。
- 独立于 `publish-coordinator` 主发布流，不触发 KTX 全量重载，语义层读取异常时不阻塞纯文字指标录入。

## 非目标与边界

- 不在本条范围：数据契约与落盘底座（归 [REQ-0240](REQ-0240-metric-catalog-schema-and-storage.md)）、断链巡检与 MCP 运行时工具（归 [REQ-0242](REQ-0242-metric-semantic-binding-and-mcp.md)）、Evals 校验与审计回流飞轮（归 [REQ-0243](REQ-0243-metric-flywheel-evals-and-feedback.md)）。
- 不做仪表盘式 KPI 看板堆砌，不将指标清单嵌入发布工作台同步流。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 配对 Spec / Plan：[Spec 02](../../specs/lucy-20261211-metric-webui-form-spec.md)（v1.0，S3，`/metrics` 导航 IA 已独立确认） · [Plan](../../plans/lucy-20261211-metric-webui-form-plan.md)（v1.0，S3）
- 同套件拆分条目：[REQ-0240](REQ-0240-metric-catalog-schema-and-storage.md) · [REQ-0242](REQ-0242-metric-semantic-binding-and-mcp.md) · [REQ-0243](REQ-0243-metric-flywheel-evals-and-feedback.md)
