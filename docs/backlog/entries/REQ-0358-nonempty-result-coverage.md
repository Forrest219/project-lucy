# REQ-0358 非空查询未覆盖目标时的结论边界

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0358 |
| 类型 | 需求 |
| 优先级 | 待评估，不入既有核心分母 |
| 阶段 | S4.2 |
| 目标版本 | v0.45.1 |
| 独立终审 | [专题终审与阻断项复核](../../reviews/2026-12-29-agent-inquiry-v0451-s2-independent-review.md) · 2026-12-29 |
| 配套文档 | [Spec](../../specs/lucy-20261229-nonempty-result-coverage-spec.md) · [Plan](../../plans/lucy-20261229-nonempty-result-coverage-plan.md) · [UAT](../../qa/uat/suites/req0358-nonempty-result-coverage/suite.md) · FAIL · [第一批跑次](../../qa/uat/suites/req0358-nonempty-result-coverage/runs/2026-12-29-codex-batch1-s4.md) · [KSCC 复验](../../qa/uat/suites/req0358-nonempty-result-coverage/runs/2026-12-29-codex-v0-recheck.md) · [Comate 专项](../../qa/uat/suites/req0358-nonempty-result-coverage/runs/2026-12-29-codex-comate.md) |
| 授权边界 | 2026-12-29 委托人授权启动 v0.45.1 第一批 REQ-0358，仅限成功非空查询的目标覆盖与结论边界。同日追加授权推进至 S4，限本项运行验收、合同内整改及复验，不含其他需求或发布。 |

## 来源与背景

- 任务：用户追问某渠道是否有指定版本的采购折扣。Agent 需要区分「某台账未收录」和「该业务组合无折扣」。见 [LUCY-056 脱敏案例](REQ-0223-data-qa-regression-gate.md#lucy-056)，调用 9、10、13、14、18–21。
- 证据：按渠道查 6 行，按版本查 1 行且属于其他渠道，两次均非空，未触发空结果指引。用户指出合同口径后查到目标组合。更正所称全天适用也超出 Agent 本次自行读取的字段。
- 决定：继续。将台账和两次合同快照的记录按原始版本逐行核对，台账两个非空结果都未覆盖目标组合，合同调度两行中仅一行版本完全相同。冻结的是证据使用规则，不认定宿主错误由 Lucy 单独引起。后续验证方式如下。固定相同授权、题面和返回行，对照现有回执与明确列出已核对象、范围和缺失条件的回执。若仅明确业务定义即可消除越界结论，或宿主已有充分提示却未采用，分别转配置或宿主侧，保留首败。

## 任务与依据

依据[愿景](../../governance/vision.md) §1、§5、§6 和[架构框架](../../roadmap/lucy-20261212-product-architecture-framework.md) §2–3，Lucy 提供可核对证据，消费侧 Agent 负责结论。保留纯 MCP，未提供用户原话时不猜意图。

## 期望方向（非实现承诺）

- 正例：只问台账时允许回答「在该台账及本次条件下未查到」。查询足以支持的事实继续交付。用户补充对象后能在授权范围内核对，注明具体来源和基准日。
- 反例：另一渠道、相似后缀、未取全、未读时段或断连均不能证明目标不存在或全天有效。区分业务方提供和工具独立核验的依据。限权时只说明实际能核对的范围，不提示隐藏资产。
- 观察同一组问句中错误否定和正确限定各自的次数，防止一律拒答掩盖错误。

## 非目标与边界

[REQ-030-018](../../specs/lucy-20261107-empty-result-next-step-guidance-spec.md) 处理空返回，[REQ-030-022](../../specs/lucy-20261107-answer-verifiability-spec.md) 披露已执行查询，[REQ-TE-006](../../plans/lucy-20261115-post-030-trust-evidence-requirement-pool.md#req-te-006按用途是否够用规则证据) 关注用途规则。这里补非空结果对目标组合及结论的支持范围。不承诺审查宿主最终文本，不强制每题遍查所有来源。

## 专题分工

成功且确实 0 行走 [REQ-0356](REQ-0356-empty-result-field-guidance.md)。非空但缺目标、只返回计数 0 或字段为空由本条判断。确需另选来源或核对同名多码时分别参考 [REQ-0357](REQ-0357-business-source-discovery.md)、[REQ-0359](REQ-0359-dimension-value-discovery.md)，不自动跨源补查。

[本条边界](../../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#r358) · [联合验证 V4 及共用反例](../../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#validation) · [Comate 20525](REQ-0223-data-qa-regression-gate.md#comate-20525) · [KSCC LUCY-056](REQ-0223-data-qa-regression-gate.md#lucy-056) · [常青需求池](../README.md) · [台账勾连](../../governance/e2e-ledger.md)

## 2026-12-29 增量复验

[实测记录](../../qa/uat/suites/req0358-nonempty-result-coverage/runs/2026-12-29-codex-v0-recheck.md) · [Comate 专项](../../qa/uat/suites/req0358-nonempty-result-coverage/runs/2026-12-29-codex-comate.md)。KSCC 把仅返回的衍生版用于回答原版。补充完整版本名核对指引后，三个新会话仍有两个误答。精确版本正控可答。保留 SC-04 首败并转宿主采用复验，不扩展服务端推断。

[Comate 专项](../../qa/uat/suites/req0358-nonempty-result-coverage/runs/2026-12-29-codex-comate.md)。相同的衍生版查询在三个 Comate 临时任务中一次明确拒绝外推，一次先肯定后限定，一次未限定即肯定。精确原版正控命中 0.72。继续保留宿主复验失败。
