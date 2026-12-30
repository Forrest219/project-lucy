# REQ-0359 维度值按需检索与短名消歧 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v1.0 |
| 稳定 ID | `REQ-0359` |
| 台账号 | 无 |
| 验收夹具 | [lean](../qa/uat/suites/req0359-dimension-value-discovery/fixtures.md) · 复用已有具名卷，小批量自建隔离数据 |
| 目标版本 | v0.45.1 |
| 独立终审 | [专题终审与阻断项复核](../reviews/2026-12-29-agent-inquiry-v0451-s2-independent-review.md) · 2026-12-29 |
| 需求台 | [需求正文](../backlog/entries/REQ-0359-dimension-value-discovery.md) · 不入既有核心分母 |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [配对 Spec](../specs/lucy-20261229-dimension-value-discovery-spec.md) · [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2–4 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §4–6、§8 |
| 架构对齐 | MCP §6.3 · ADJ-004 · ADJ-005 · AR-02 · AR-05 · AUTH-02 · AUTH-03 · AUTH-04 · AUTH-06 · AUTH-08 |
| 状态 | S5｜委托人复核撤销 SC-09 主 FAIL 并明示接受剩余缺口为 accepted gaps，功能合同已收口 |
| 授权边界 | 2026-12-29 委托人批准按 v0.45.1 统一范围启动开发，完成后执行联合验收；2026-12-30 委托人复核撤销 SC-09 主 FAIL 并明示接受剩余合成缺口为 accepted gaps、批准判 PASS WITH GAP。仅限功能合同收口，未授权发布或变更客户环境。 |
| 配对 Spec | [Spec](../specs/lucy-20261229-dimension-value-discovery-spec.md) |
| 验收 | [UAT](../qa/uat/suites/req0359-dimension-value-discovery/suite.md) · SC-01～SC-09 · PASS WITH GAP · [跑次](../qa/uat/suites/req0359-dimension-value-discovery/runs/2026-12-30-codex-round3.md) · [复核裁定](../reviews/2026-12-30-req0358-0359-r3-re-adjudication.md) |

## 目标

在当前可见维度中定向取候选，说明是否取全，保留同名多码和明细重复行。产品取舍与非目标继承配对 [Spec](../specs/lucy-20261229-dimension-value-discovery-spec.md)。[专题分工](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#r359)与[联合验证 V2](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#validation)限定本项范围。

## 评审依据

同源渠道列 360 行中 6 行与后续精确名称相等，实际精确筛选也返回 6 行、3 种编码。证据支持复用现有筛选和保留同名多码，不足以认定需要新服务或缩短了耗时。详见[离线复核](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#offline)。

## 开工前置

1. 复用[KSCC 原任务](../backlog/entries/REQ-0223-data-qa-regression-gate.md#lucy-056)，按专题 V0 分开核对工具声明、实际授权、定义绑定和宿主采用。保留原失败和未证假设。既有定向筛选配合字段用法即可解决时只补用法，停止新增检索能力评估。
2. 以独立终审确认的范围、反例和退出条件为准。按本次开发授权实施。

## 实施步骤（获授权后）

1. 代理维护者先核查 webui/server/ 下的 mcp/tool-profile.ts 的查询投影、proxy/mcp-proxy.ts 的查询分流与 proxy/detail-result-projection.ts 的明细投影。固定同身份、同快照的基线与单变量对照，先写可重放的失败断言，排除夹具错误。
2. 先以现有同源筛选建立明细真值，再核对初始化指导与宿主展示。仅对候选视图去重，原查询、行数和用户明确索取的明细保持不变。
3. 独立复核 SC-06 的权限边界与 SC-07 的宿主差异。对照真实工具声明、实际回执和审计，分离未发出、被拒绝和已成功的调用。

## 验收

套件负责人按[用例](../qa/uat/suites/req0359-dimension-value-discovery/cases.md)保留首次失败、修复与复测证据。Day-0 先走 SC-01、SC-06，随后覆盖其余分支。重点记录各候选的真值与误选、返回行数、响应字节和工具往返数。分别核算调用和端到端耗时，无新增性能承诺。

## 完成定义

SC-01～SC-09 逐条有真值与跑次，对照和合法恢复均成立。阻断项关闭后，同批更新需求、开发、测试台及勾连。功能收口不替代 v0.45.1 发布取证。

## 风险与回退

归一化误并同名多码或丢失明细。撤回候选展示调整，以原始六行逐行核对。如实际差异触及共享缓存、调度、执行引擎、权限热路径或跨请求放大，升级受影响场景专项 MIP。任何越权、错误结论或合法主路径受阻均阻断收口。
