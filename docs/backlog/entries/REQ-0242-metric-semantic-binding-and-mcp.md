# REQ-0242：指标语义层软引用断链巡检与只读 MCP 运行时工具

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0242` |
| 类型 | 需求 |
| 优先级 | P1（`v0.42.0` 核心：指标清单 3/4） |
| 阶段 | S3 |
| 目标版本 | v0.42.0 |
| 授权边界 | 2026-12-11 委托人批准在独立开发分支 `feat/v0.50-metric-catalog` 实施 Wave 2（`REQ-0242`，不合入 `lucy-v0.41`）。当前代码与单测/静态门禁已在独立分支落地，待真机 Docker / Playwright 联调验收（UAT）与收口记录后方可推进 S5；≠ 可上线 |

## 0.42 范围与证据边界（2026-12-12）

委托人将本条纳入 `v0.42.0`。2026-12-11 的开发授权与独立分支实施事实继续保留；本次只将文档导回当前列车，未合流运行代码。阶段 S3，测试台 [UAT-SUITE-METRIC-CATALOG](../../qa/uat/suites/metric-catalog/suite.md) 待执行（`NOT RUN`）；分支既有单测通过主张未在本次复测。REQ-0243 仍为 0.50/S1 草案。

## 来源与背景

- 提出日期 / 来源：2026-12-11／委托人（xingchen）。承接 [REQ-0240](REQ-0240-metric-catalog-schema-and-storage.md) 与 [REQ-0241](REQ-0241-metric-catalog-webui-and-csv-import.md)，打通「指标清单 ↔ 语义层 ↔ AI 问数 MCP 运行时」的可信消费链路，同时守住低耦合底线。
- 痛点：纯软引用解耦后，如果底层语义层表/量度更名或删除，指标绑定可能出现悬空断链；同时 AI Agent 在问数时需要直接按中文同义词召回已认证指标口径与避坑提示，但不能拖慢普通查数主路径。

## 策略裁定（2026-12-12）

- O1＝A：所有通过身份认证的问答角色可只读查看未绑表的已认证纯文字指标，不返回物理库表信息，不授予查数权限（Spec 03 SC-09）。
- O2＝A：有权限用户读取断链指标时仍返回业务口径并明确标注 `bindingHealth: "broken_link"`；继续遵守同源 ACL，不能据此自动执行查询（SC-13）。
- 本次裁定闭合原待决项；未执行测试，不构成 UAT 通过或功能收口。

## 期望方向（非实现承诺）

- 提供按需触发的只读软引用巡检能力，检测悬空 `source`、`measure_ref`、`default_segments` 与时间维度，并在 WebUI 列表与详情中诚实标注健康度，不阻断语义层发布。
- 提供受开关与权限门控的只读 MCP 工具（`lucy_metric_search` / `lucy_metric_read`），仅暴露当前调用者有权访问源表的已认证指标（含口径、推荐量度与 `ai_context.caveats`），严格继承既有表级 ACL。
- 零绑定或目录为空时静默无副作用，不改变既有 MCP 查数主路径与工具响应预算。

## 非目标与边界

- 不在本条范围：基础数据契约（归 [REQ-0240](REQ-0240-metric-catalog-schema-and-storage.md)）、WebUI CRUD 与 CSV 导入（归 [REQ-0241](REQ-0241-metric-catalog-webui-and-csv-import.md)）、Evals 校验与审计回流飞轮（归 [REQ-0243](REQ-0243-metric-flywheel-evals-and-feedback.md)）。
- 不由指标工具直接代执行 SQL，不绕过现有权限与语义编译链路。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 配对 Spec / Plan：[Spec 03](../../specs/lucy-20261211-metric-binding-mcp-spec.md)（v0.3-draft，S3） · [Plan](../../plans/lucy-20261211-metric-binding-mcp-plan.md)（v0.2-draft，S3）
- 同套件拆分条目：[REQ-0240](REQ-0240-metric-catalog-schema-and-storage.md) · [REQ-0241](REQ-0241-metric-catalog-webui-and-csv-import.md) · [REQ-0243](REQ-0243-metric-flywheel-evals-and-feedback.md)
