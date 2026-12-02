# REQ-0128：问询期 query-bind 失败可追溯（MCP／审计同码关联）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0128` |
| 类型 | `需求`（运维／治理定位；问数失败可观测性） |
| 优先级 | `P1` |
| 阶段 | `S1`（Spec **v0.1-draft**；仅方向登记；**不做详细设计／不立 Plan**；终稿未确权；未获开发授权） |
| 目标版本 | `—`（可调；未挂发版列车） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。未获委托人另发开发授权前禁止改运行代码 |

## 来源与背景

- 提出日期／来源：2026-11-28／委托人（xingchen）；在 REQ-0126 功能合同收口讨论后裁定：发布期护栏不够，问询失败仍需可定位痕迹。
- 已核实：REQ-0126 提供维护期 `QUERY_BIND_*`／确认链／release digest；MCP 失败路径不发射同族码，配置审计亦未系统写入风险码，排障易盲找。

## 期望方向（非实现承诺）

- 问询失败现场或可检索审计中，对可判定的 query-bind 类失败挂载同族风险码／物理对象／可选 digest 关联。
- 非 query-bind 失败保持上游诚实，不得伪造成 `QUERY_BIND_*`。
- 详细 API、审计 schema、UI 与验收编号：**升 S2 前再设计**；本条阶段明确不做。

## 非目标与边界

- 不重做 REQ-0128 门禁；不改 KTX；本阶段不立 Plan／设计稿；不改运行代码。
- 入池／草案 Spec 不授权开发。

## 关联

- Spec：[docs/specs/lucy-20261128-query-bind-runtime-failure-trace-spec.md](../../specs/lucy-20261128-query-bind-runtime-failure-trace-spec.md)
- 前序：[REQ-0126](REQ-0126-semantic-query-bind-guard.md)（发布期 query-bind 护栏，S5）
- 常青需求池：[docs/backlog/README.md](../README.md)
