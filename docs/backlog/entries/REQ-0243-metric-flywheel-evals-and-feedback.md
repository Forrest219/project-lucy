# REQ-0243：指标与 Evals 校验联动、查询日志回流与数据飞轮闭环

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0243` |
| 类型 | 需求 |
| 优先级 | P1（`v0.50.0` 核心：指标清单 4/4） |
| 阶段 | S1 |
| 目标版本 | v0.50.0 |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。2026-12-11 委托人授权设计 v0.50 指标清单 Spec 套件并拆分为 4 条独立 REQ 登记入池；Spec 04 处于 `S1` 草案状态，未获终稿确权与开发授权前禁改运行代码；≠ 功能合同收口；≠ 可上线 |

## 2026-12-12 文档落位说明

为保持套件链接完整导回本草案正文与 Spec；目标仍为 v0.50.0／S1，配对 Plan 尚未起草，未新增开发授权，不纳入本批 0.42 推进与 UAT 完成分母。

## 来源与背景

- 提出日期 / 来源：2026-12-11／委托人（xingchen）。承接 [REQ-0240](REQ-0240-metric-catalog-schema-and-storage.md)–[REQ-0242](REQ-0242-metric-semantic-binding-and-mcp.md)，补齐长期数据飞轮的最后一段闭环：让真实业务问询反哺指标沉淀，并用 `evals/` 持续守护已认证指标口径不回退。
- 痛点：指标字典上线后如果缺乏与真实问数和回归评测的联动，容易再次沦为「只写不维护的静态文档」。

## 期望方向（非实现承诺）

- 将指标中的 `verified_queries` 与既有 `evals/` 用例单向联动，支持一键生成或关联回归评测用例，形成指标口径的自动化护栏。
- 基于既有只读访问日志与问询追踪沉淀高频未纳管指标候选与口径歧义信号，以人工确认的草稿队列方式回流至指标清单（绝不静默自动发布或自动修改已认证口径）。
- 输出轻量飞轮覆盖率观测指标（已认证占比、已绑表占比、已挂载 Evals 占比、断链数），服务治理方持续迭代。

## 非目标与边界

- 不在本条范围：基础数据契约（归 [REQ-0240](REQ-0240-metric-catalog-schema-and-storage.md)）、WebUI CRUD 与 CSV 导入（归 [REQ-0241](REQ-0241-metric-catalog-webui-and-csv-import.md)）、断链巡检与 MCP 运行时工具（归 [REQ-0242](REQ-0242-metric-semantic-binding-and-mcp.md)）。
- 不做全自动无人值守改写语义层或自动发布已认证指标。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 配对 Spec：[Spec 04](../../specs/lucy-20261211-metric-flywheel-evals-spec.md)（v0.1-draft；配对 Plan 待起草）
- 同套件拆分条目：[REQ-0240](REQ-0240-metric-catalog-schema-and-storage.md) · [REQ-0241](REQ-0241-metric-catalog-webui-and-csv-import.md) · [REQ-0242](REQ-0242-metric-semantic-binding-and-mcp.md)
- 演进排期：[指标能力路线图](../../roadmap/lucy-20270101-metric-capability-roadmap.md)（2027-01-01 确认保持 `v0.50.0` 不拉前；前置指标基线用例由 [REQ-0375](REQ-0375-metric-discovery-match-and-failure-hints.md) 沉淀进 `config/evals/` 并登记 ID 供后续复用）
