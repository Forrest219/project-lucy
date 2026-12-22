# REQ-0306 数据加工与调度增值模块 I4：异步建模编排闭环与样本预演（Execution Bridge）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。不是功能 Spec，不构成开发授权 |
| 稳定 ID | `REQ-0306` |
| 类型 | 需求 |
| 优先级 | P1（Lucy × Moz 可开关数据加工与调度增值模块 · 能力测试波次 I4） |
| 阶段 | S3（以配对 Spec 头部「阶段」格为唯一事实源） |
| 目标版本 | `v0.50.0`（能力测试；独立可开关增值模块，依赖 I1–I3 闭环，不挤占 `v0.45.0` 主线） |
| 关联制品 | [Spec](../../specs/lucy-20261223-data-modeling-async-orchestration-and-preview-spec.md) · [Plan](../../plans/lucy-20261223-data-modeling-async-orchestration-and-preview-plan.md) · [终审报告](../../reviews/2026-12-23-req0306-moz-spec007-s2-final-review.md) · [v0.50.0 范围单](../../releases/v0.50.0-scope.md) · 对侧 `project-moz/docs/specs/spec-007-async-modeling-worker-and-preview-bridge.md`（`SPEC-007`） |
| 授权边界 | 2026-12-23 获委托人明示开发授权（S3）。仅限独立分支实施，≠ 可上线 |

## 来源与背景

`REQ-0248`（I1 Handoff）、`REQ-0249`（I2 Staging & 行权预填）与 `REQ-0250`（I3 新鲜度/血缘透传与统一路由）已打通「问数移交 → 成品暂存审批 → 可核对回流问数」链路，但中间从 `handoff.v1.json` 到沙箱 dbt 建模、样本预演与提审仍依赖数据工程师/本地 Coding Agent 手动执行 `dw` CLI。本需求（I4）通过中性 SPI 消费对侧异步建模 Worker（参考实现：Moz `SPEC-007` Execution Bridge），在 `modules.data_modeling.enabled=true`（默认 `false`）时向 Lucy 单一 `ToolRegistry` 提供两个纯只读 MCP 包装工具（`data_modeling_status` 与 `data_modeling_preview`），在对话中无感回显加工进度、五门禁预检摘要与脱敏样本预览，并串联 `data_handoff_prepare` 异步投递，补齐「对话发起建表 → 脱敏样本确认 → 管理员审批上线 → 定时刷新 → MCP 可查」最后一段体验闭环。

## 期望方向

- 仅在 `modules.data_modeling.enabled=true` 且 `capabilities.v1` 声明支持 `preview` / `handoff_intake` 能力时生效；关闭态零注册、零暴露、零网络探测。
- 新增只读工具 `data_modeling_status` 与 `data_modeling_preview`（挂入 `webui/server/mcp/tool-registry.ts` `conditional: "data_modeling_flag"`，遵循 `REQ-0200` 鉴权先于参数校验，默认不自动授给存量只读或 `*` 角色）。
- `data_modeling_preview` 严格消费对侧只读 `GET /spi/products/<id>/preview`（行数硬上限 `<= 50`、脱敏截断、有界超时 `<= 2000ms`、不消耗 `data_query_run` 问询预算），并附带人工确认/发布工作台审批跳转提示。
- `data_handoff_prepare` 支持可选异步投递至对侧受控 `POST /spi/handoffs`（幂等、零凭据、失败不阻塞交接包返回）。

## 边界

- 不在 Lucy 内嵌 dbt IDE、SQL 编辑器或 Airflow DAG 编辑器；不在 Lucy 内同步执行 `dw build` / `dw check` / Airflow 触发。
- 不绕过人工审批自动合入 PR、自动取消 Airflow 暂停或自动向业务角色开放新表。
- 不改变用户可见 WebUI 页面、路由或导航 IA（纯 MCP 工具与 SPI 适配层）。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 目标版本范围单：[docs/releases/v0.50.0-scope.md](../../releases/v0.50.0-scope.md)
- 前序波次：`REQ-0248`（I1）、`REQ-0249`（I2）、`REQ-0250`（I3）
- 对侧：`project-moz` `SPEC-007`（受控异步建模 Worker、只读样本预演 SPI 与人工审批激活边界）
