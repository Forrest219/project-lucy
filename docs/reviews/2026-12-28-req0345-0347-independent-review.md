# 真实宿主、审计大库与 CI 基线独立终审

2026-12-28，independent_final 只读审查设计与公开材料。R1 退修后补齐四画像、夹具档位、复用和流程。R2 按各项独立合同复核通过，设计阻断清零。下列为改状态、加回链前的 SHA-256 前缀。

| 独立项 | Spec / Plan | R1 处置与 R2 结论 |
|---|---|---|
| REQ-0345 真实 Agent 调用可靠性与回执复核 | [Spec](../specs/lucy-20261228-req0345-agent-reliability-spec.md) `5dabc4beb835` / [Plan](../plans/lucy-20261228-req0345-agent-reliability-plan.md) `46d1f6d8802f` | 增加指定服务、同一进程等待、同会话逐轮取证及错配反例。原题只发一次，原计时保留。 READY |
| REQ-0346 审计大库窗口性能与隔离验证 | [Spec](../specs/lucy-20261228-req0346-audit-window-spec.md) `e1fda2a8db8e` / [Plan](../plans/lucy-20261228-req0346-audit-window-plan.md) `6e8d62e73c79` | 保留静稳、实际限额、连续性及原窗口全量预算，区分非注入超时、取消、许可恢复。 READY |
| REQ-0347 CI 事件与拟合并树基线同步 | [Spec](../specs/lucy-20261228-req0347-ci-base-spec.md) `7447919f3a4c` / [Plan](../plans/lucy-20261228-req0347-ci-base-plan.md) `ccefd71b00b2` | 先核对可信目标、实际合并 SHA 和双亲。事件只读，临时副本同步检查器及后续取值。 READY |

仅为 S2 确权。委托人对工程治理和恢复验证的授权单独登记。未替代产品侧验收。旧跑次没有完整初始化证据，限定延时实验不能解释所有历史零调用。
