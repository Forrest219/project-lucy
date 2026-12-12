# REQ-0240：指标清单数据契约、独立目录（`config/metrics/`）与渐进解耦底座

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0240` |
| 类型 | 需求 |
| 优先级 | P0（`v0.42.0` 核心：指标清单 1/4） |
| 阶段 | S3 |
| 目标版本 | v0.42.0 |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。2026-12-11 委托人发放 Wave 1（01+02）开发授权（S3），并明确要求在独立分支 `feat/v0.50-metric-catalog` 实施与验证、禁止合入 `lucy-v0.41`；≠ 功能合同收口；≠ 可上线 |

## 0.42 范围与证据边界（2026-12-12）

委托人将本条纳入 `v0.42.0`。2026-12-11 的开发授权与独立分支实施事实继续保留；本次只将文档导回当前列车，未合流运行代码。阶段 S3，测试台 [UAT-SUITE-METRIC-CATALOG](../../qa/uat/suites/metric-catalog/suite.md) 待执行（`NOT RUN`）；分支既有单测通过主张未在本次复测。REQ-0243 仍为 0.50/S1 草案。

## 来源与背景

- 提出日期 / 来源：2026-12-11／委托人（xingchen）。用户希望在 Lucy 中增加指标清单以取代过去维护在 Excel 中的指标字典，前期以轻量表单承载、不做得过重，长期目标是拉通「指标 ↔ 表 ↔ 语义层」形成数据飞轮，且升级过程必须平滑、低耦合、不影响既有主路径。
- 架构调研：对标 Databricks Unity Catalog Metric Views v1.1、Apache Ossie（OSI）与 Lucy 既有 `semantic-layer/` 目录结构，确立以独立可选目录 `config/metrics/<domain>.yaml` 作为事实源的零耦合底座。

## 期望方向（非实现承诺）

- 定义 `webui/shared/metric-schema.ts`（Zod 强校验 Schema），覆盖基础口径（4 项必填即可保存 `draft`）、表与语义层软引用绑定（`unbound` / `partial` / `bound`）以及 Agent 避坑与校验字段。
- 采用独立可选目录 `config/metrics/` 与按域原子写盘，目录缺失时全栈静默降级返回空列表，不改动 `semantic-layer/`、`publish-coordinator` 或既有 `CONTENT_DIR_NAMES` 主路径。
- 明确与既有 `config/caliber-bindings/` 的分层边界，避免概念重叠。

## 非目标与边界

- 不在本条范围：WebUI 表单与 CSV 导入（Excel 先另存 CSV）（归 [REQ-0241](REQ-0241-metric-catalog-webui-and-csv-import.md)）、断链巡检与 MCP 只读工具（归 [REQ-0242](REQ-0242-metric-semantic-binding-and-mcp.md)）、Evals 校验与审计回流飞轮（归 [REQ-0243](REQ-0243-metric-flywheel-evals-and-feedback.md)）。
- 不修改 KTX 上游源码，不引入独立数据库存储指标定义。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 配对 Spec / Plan：[Spec 01](../../specs/lucy-20261211-metric-catalog-schema-spec.md)（v1.1，S3） · [Plan](../../plans/lucy-20261211-metric-catalog-schema-plan.md)（v1.1，S3）
- 同套件拆分条目：[REQ-0241](REQ-0241-metric-catalog-webui-and-csv-import.md) · [REQ-0242](REQ-0242-metric-semantic-binding-and-mcp.md) · [REQ-0243](REQ-0243-metric-flywheel-evals-and-feedback.md)
