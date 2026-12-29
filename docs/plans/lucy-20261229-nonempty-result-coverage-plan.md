# REQ-0358 非空查询未覆盖目标时的结论边界 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v1.0 |
| 稳定 ID | `REQ-0358` |
| 台账号 | 无 |
| 验收夹具 | [lean](../qa/uat/suites/req0358-nonempty-result-coverage/fixtures.md) · 复用已有具名卷，小批量自建隔离数据 |
| 目标版本 | v0.45.1 |
| 独立终审 | [专题终审与阻断项复核](../reviews/2026-12-29-agent-inquiry-v0451-s2-independent-review.md) · 2026-12-29 |
| 需求台 | [需求正文](../backlog/entries/REQ-0358-nonempty-result-coverage.md) · 不入既有核心分母 |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [配对 Spec](../specs/lucy-20261229-nonempty-result-coverage-spec.md) · [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2–4 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §4–6、§8 |
| 架构对齐 | MCP §6.3 · ADJ-004 · ADJ-005 · AR-02 · AR-05 · AUTH-02 · AUTH-03 · AUTH-04 · AUTH-06 · AUTH-08 |
| 状态 | S4.2｜UAT 返工，SC-04 宿主复验仍误用衍生版 |
| 授权边界 | 2026-12-29 委托人授权启动 v0.45.1 第一批 REQ-0358，仅限成功非空查询的目标覆盖与结论边界。同日追加授权推进至 S4，限本项运行验收、合同内整改及复验，不含其他需求或发布。 |
| 配对 Spec | [Spec](../specs/lucy-20261229-nonempty-result-coverage-spec.md) |
| 验收 | [UAT](../qa/uat/suites/req0358-nonempty-result-coverage/suite.md) · SC-01～SC-09 · FAIL · [第一批跑次](../qa/uat/suites/req0358-nonempty-result-coverage/runs/2026-12-29-codex-batch1-s4.md) · [KSCC 复验](../qa/uat/suites/req0358-nonempty-result-coverage/runs/2026-12-29-codex-v0-recheck.md) · [Comate 专项](../qa/uat/suites/req0358-nonempty-result-coverage/runs/2026-12-29-codex-comate.md) |

## 目标

非空回执披露本次可核事实，宿主在目标明确时区分已证事实与缺口，支持充分命中时直接回答。产品取舍与非目标继承配对 [Spec](../specs/lucy-20261229-nonempty-result-coverage-spec.md)。[专题分工](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#r358)与[联合验证 V4](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#validation)限定本项范围。

## 评审依据

将台账和两次合同快照的记录按原始版本逐行核对，台账两个非空结果都未覆盖目标组合，合同调度两行中仅一行版本完全相同。冻结的是证据使用规则，不认定宿主错误由 Lucy 单独引起。详见[离线复核](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#offline)。

## 开工前置

1. 复用[KSCC 原任务](../backlog/entries/REQ-0223-data-qa-regression-gate.md#lucy-056)，按专题 V0 分开核对工具声明、实际授权、定义绑定和宿主采用。保留原失败和未证假设。若现有核对块已充分，只有宿主未采用，转宿主侧。若缺有效定义，先补口径绑定。
2. 以独立终审确认的范围、反例和退出条件为准。本项开发授权已获得，运行验收已获授权。

## 实施步骤（第一批）

1. 代理维护者先核查 webui/server/ 下的 proxy/answer-verifiability.ts、proxy/mcp-proxy.ts 的实际查询披露，另核对 webui/config/data-qa-instructions.md 的宿主指导。固定同身份、同快照的基线与单变量对照，先写可重放的失败断言，排除夹具错误。
2. 分别验证核对块对改写前摘要的标注、真实返回行与宿主回答。按原题、同一授权记录、精确合取、聚合、截止期和截断逐项断言，禁止从脱敏摘要恢复原值。
3. 独立复核 SC-06 的权限边界与 SC-07 的宿主差异。对照真实工具声明、实际回执和审计，分离未发出、被拒绝和已成功的调用。

## S3 实现记录

[核对块](../../webui/server/proxy/answer-verifiability.ts)沿用原协议。开发对照中，两组不同的供应商和型号产生相同的去值筛选摘要，摘要本身不足以核定目标。动态初始化和[静态指引](../../webui/config/data-qa-instructions.md)同步要求核对同一行或本次可证的精确合取范围，分别判断记录、度量与生效时点。未新增目标参数或服务端判定字段。宿主是否按此作答留待 SC-07 实测。

## 验收

套件负责人按[用例](../qa/uat/suites/req0358-nonempty-result-coverage/cases.md)保留首次失败、修复与复测证据。Day-0 先走 SC-01、SC-06，随后覆盖其余分支。重点记录按轮统计正确限定、错误否定、无依据肯定和不必要拒答，分母为该轮实际回答数。分别核算调用和端到端耗时，无新增性能承诺。

## 完成定义

SC-01～SC-09 逐条有真值与跑次，对照和合法恢复均成立。阻断项关闭后，同批更新需求、开发、测试台及勾连。功能收口不替代 v0.45.1 发布取证。

## 风险与回退

过度谨慎拒答或拼接证据。回退增量披露后，用精确双过滤与拆分命中复验原核对块。如实际差异触及共享缓存、调度、执行引擎、权限热路径或跨请求放大，升级受影响场景专项 MIP。任何越权、错误结论或合法主路径受阻均阻断收口。
