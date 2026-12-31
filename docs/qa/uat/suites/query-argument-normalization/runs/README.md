# UAT-SUITE-QUERY-ARGUMENT-NORMALIZATION 跑次槽

已有跑次：
- **[2027-01-01 隔离 Docker lean + Claude Code 跑次](2027-01-01-isolated-lean-qan-claude-code/report.md)**（候选 `de5ae9aa`／镜像 `project-lucy:uat-v0460-de5ae9aa`／`gitDirty=false`）：**PASS WITH FINDINGS**（S5｜2027-01-01 委托人批准 07b/07e 宿主澄清/暂停降观察项），协议面 49/49 PASS，Claude Code QAN-07 零旁路且必做全过；见 [S5 收口记录](../../../../../reviews/2027-01-01-req030-113-s5-closure-record.md)。
- 历史底账：[2026-12-25 隔离 Docker lean 部分跑次](2026-12-25-isolated-lean-qan/report.md)（候选 `main@2a8feae9`，Kimi Code 宿主已取消评估，保留作诊断底账）。

后续按日期和候选建立独立报告，遵循[套件证据要求](../suite.md)。关联测试台与本套件 08 局部计时对照，禁止存放令牌、正文及原始敏感参数。


## 逐题记录

报告头记录构建、模型、配置、身份、策略、数据与规则指纹。每个变体独占一行，关联[联合判据](../../context-content/cases.md#联合验收与证据归属)。错误与后续恢复分行，未适用字段说明原因。

| 题号／轮次 | 用户原话与澄清次数 | 会话／调用／审计键 | 来源／任务／版本 | 首查及独立真值 | 交付途径与采用 | 结果及首错 | MCP／总耗时／用户等待 |
|---|---|---|---|---|---|---|---|
| 见 [2026-12-25 部分跑次](2026-12-25-isolated-lean-qan/report.md) | — | — | — | — | — | FAIL（部分执行）；逐题自然语言表未按列填齐（证据缺口，不主张 PASS） | — |

附上判定器校准、授权与恢复、真实 MCP 计时及清理证据。引用其他套件时列明可复用项、差异及需重跑项。


逐场记录实际可见来源集合、澄清前后的业务说明、等待期间零执行证据，以及新授权代次或新说明生效后的首查结果。
