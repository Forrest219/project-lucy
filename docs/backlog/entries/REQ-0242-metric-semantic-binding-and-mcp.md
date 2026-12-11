# REQ-0242：指标语义层软引用断链巡检与只读 MCP 运行时工具

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0242` |
| 类型 | 需求 |
| 优先级 | P1（`v0.43.0` 第一批：指标清单 3/4） |
| 阶段 | S3 |
| 目标版本 | v0.43.0（第一批） |
| 授权边界 | 2026-12-11 委托人批准在独立开发分支 `feat/0.43-metric-catalog` 实施 Wave 2（`REQ-0242`）；2026-12-12 定档随 0.43 第一批发布，不合入 `lucy-v0.42`。当前代码与单测/静态门禁已在独立分支落地，待真机 Docker / Playwright 联调验收（UAT）与收口记录后方可推进 S5；≠ 可上线 |

## 来源与背景

- 提出日期 / 来源：2026-12-11／委托人（xingchen）。承接 [REQ-0240](REQ-0240-metric-catalog-schema-and-storage.md) 与 [REQ-0241](REQ-0241-metric-catalog-webui-and-csv-import.md)，打通「指标清单 ↔ 语义层 ↔ AI 问数 MCP 运行时」的可信消费链路，同时守住低耦合底线。
- 痛点：纯软引用解耦后，如果底层语义层表/量度更名或删除，指标绑定可能出现悬空断链；同时 AI Agent 在问数时需要直接按中文同义词召回已认证指标口径与避坑提示，但不能拖慢普通查数主路径。

## 期望方向（非实现承诺）

- 提供按需触发的只读软引用巡检能力，检测悬空 `source`、`measure_ref`、`default_segments` 与时间维度，并在 WebUI 列表与详情中诚实标注健康度，不阻断语义层发布。
- 提供受开关与权限门控的只读 MCP 工具（`lucy_search_metrics` / `lucy_get_metric`），仅暴露当前调用者有权访问源表的已认证指标（含口径、推荐量度与 `ai_context.caveats`），严格继承既有表级 ACL。
- 零绑定或目录为空时静默无副作用，不改变既有 MCP 查数主路径与工具响应预算。

## 非目标与边界

- 不在本条范围：基础数据契约（归 [REQ-0240](REQ-0240-metric-catalog-schema-and-storage.md)）、WebUI CRUD 与 CSV 导入（归 [REQ-0241](REQ-0241-metric-catalog-webui-and-csv-import.md)）、Evals 校验与审计回流飞轮（归 [REQ-0243](REQ-0243-metric-flywheel-evals-and-feedback.md)）。
- 不由指标工具直接代执行 SQL，不绕过现有权限与语义编译链路。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 配对 Spec / Plan：[Spec 03](../../specs/lucy-20261211-metric-binding-mcp-spec.md)（v0.2-draft） · [Plan](../../plans/lucy-20261211-metric-binding-mcp-plan.md)（v0.1-draft）
- 同套件拆分条目：[REQ-0240](REQ-0240-metric-catalog-schema-and-storage.md) · [REQ-0241](REQ-0241-metric-catalog-webui-and-csv-import.md) · [REQ-0243](REQ-0243-metric-flywheel-evals-and-feedback.md)
