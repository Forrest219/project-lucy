# REQ-0359 维度值按需检索与短名消歧

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0359 |
| 类型 | 需求 |
| 优先级 | 待评估，不入既有核心分母 |
| 阶段 | S5｜委托人复核撤销 SC-09 主 FAIL 并明示接受剩余缺口为 accepted gaps，功能合同已收口 |
| 目标版本 | v0.45.1 |
| 独立终审 | [专题终审与阻断项复核](../../reviews/2026-12-29-agent-inquiry-v0451-s2-independent-review.md) · 2026-12-29 |
| 配套文档 | [Spec](../../specs/lucy-20261229-dimension-value-discovery-spec.md) · [Plan](../../plans/lucy-20261229-dimension-value-discovery-plan.md) · [UAT](../../qa/uat/suites/req0359-dimension-value-discovery/suite.md) · PASS WITH GAP · [跑次](../../qa/uat/suites/req0359-dimension-value-discovery/runs/2026-12-30-codex-round3.md) · [复核裁定](../../reviews/2026-12-30-req0359-r3-re-adjudication.md) |
| 授权边界 | 2026-12-29 委托人批准按 v0.45.1 统一范围启动开发，完成后执行联合验收；2026-12-30 委托人复核撤销 SC-09 主 FAIL 并明示接受剩余合成缺口为 accepted gaps、批准判 PASS WITH GAP。仅限功能合同收口，未授权发布或变更客户环境。 |

## 来源与背景

- 任务：消费侧 Agent 要用业务短名定位渠道值，避免逐列拉取大量重复明细。见 [LUCY-056 脱敏案例](REQ-0223-data-qa-regression-gate.md#lucy-056)，调用 6–9。
- 证据：供应商、渠道、模型各成功返回 360 行。逐列按原值去重分别为 52、129、134 种，渠道含一个空值。目标渠道下存在三种编码。实际发生了大范围读取，尚未证明现有筛选无法缩小返回。
- 决定：继续。同源渠道列 360 行中 6 行与后续精确名称相等，实际精确筛选也返回 6 行、3 种编码。证据支持复用现有筛选和保留同名多码，不足以认定需要新服务或缩短了耗时。后续验证方式如下。先用相同角色、同一短名和快照对照原三次明细与已有受限筛选，记录候选正确性、返回行数及往返次数。若现有查询配合字段说明已足够，则只补使用示例，停止新增能力评估。

## 任务与依据

依据[愿景](../../governance/vision.md) §1、§5、§6 和[架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md) §2–3，沿用可见字段和行权限。用户明确索取明细时仍保留合法重复。

## 期望方向（非实现承诺）

- 正例：在当前可见维度内用短名查到规范候选，标明所属字段和是否取全。多义值保留候选并可进一步核对。
- 反例：不把渠道当供应商或模型，不把同名多码强并为同一对象，不通过计数、样例、联想提示泄露不可见值，不把截断解释为不存在。

## 非目标与边界

[REQ-0335](REQ-0335-dimension-value-listing-degradation.md) 已结案，涉及明细不可用时自动降级。本案三次明细均可用，保留原结案和 REQ-0124 D2，不改无度量查询默认粒度或自动注入分组。不预设新索引、新接口或跨源值字典。

## 专题分工

[REQ-0357](REQ-0357-business-source-discovery.md) 定位来源，本条只在已授权字段中按需找值。[REQ-0356](REQ-0356-empty-result-field-guidance.md) 可提示检查字段，不因此额外读取真实值。不同列中分别找到候选不足以证明组合存在，见 [REQ-0358](REQ-0358-nonempty-result-coverage.md)。

[本条边界](../../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#r359) · [联合验证 V2 及共用反例](../../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#validation) · [Comate 20525](REQ-0223-data-qa-regression-gate.md#comate-20525) · [KSCC LUCY-056](REQ-0223-data-qa-regression-gate.md#lucy-056) · [常青需求池](../README.md) · [台账勾连](../../governance/e2e-ledger.md)
