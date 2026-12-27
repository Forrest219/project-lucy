# REQ-0329 纯 MCP 聚合追问纠错与首字计时保真

2026-12-27 委托人授权解除 [REQ-0251](REQ-0251-ops-duty-separation-and-mcp-alignment.md) 真实问数阻断。独立登记本次修复，范围限 Lucy 查询纠错、真实客户端复验和计时证据保真。目标版本待定，不入既有核心分母。

只读问数人希望接着已有的月份、区域、退货查询追问，输入出错时能在原权限下更正并取得可核验答案。[旧跑次](../../qa/uat/suites/ops-duty-separation/runs/2026-12-27-du2/decision.md)中三次对话未完成，另有首字计时被误脱敏。不得改写原答案、猜列、扩大授权或更换模型。

[常青池](../README.md) · [Spec](../../specs/lucy-20261227-mcp-aggregate-recovery-spec.md) · [Plan](../../plans/lucy-20261227-mcp-aggregate-recovery-plan.md) · [原场景联验](../../qa/uat/suites/mcp-aggregate-recovery/suite.md)
