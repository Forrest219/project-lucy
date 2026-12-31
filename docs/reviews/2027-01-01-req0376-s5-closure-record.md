# REQ-0376 功能合同收口记录（S5）

2027-01-01 · 接手人收口。依据：[配对 60 轮与存量归因](../qa/uat/suites/self-identity/runs/2027-01-01-req0376-paired60.md)。

- 范围：`self_identity_get` 功能合同 SC-01～12。DI-01～10、12 沿用 12-31 补证与 01-01 复验，DI-11 以 60 轮配对 B−C 未越 D8 且 Agent 旅程工具错误按存量归因转 [REQ-0388](../backlog/entries/REQ-0388-region-followup-aggregate-sort-key.md) 收口。
- 独立复核：只读评审人核对 C→B 代码差异，结论 sound-with-conditions，条件（不写「零成本」、登记兜底扫描 O(N) 与 `token_ambiguous` 行为变化、前序越线原因未确认、大规模凭据未测）已写入跑次报告。
- 保留：历次 FAIL、BLOCKED、REGRESSION 原判不改。仓库配对脚本对 Agent 旅程仍输出 REGRESSION，本次依据治理「存量归因」与独立评审解除，而非改判脚本。
- 不在本条出口：REQ-0388 修复、整版 MIP、大规模凭据性能、发布、CI。收口不表示可上线。
