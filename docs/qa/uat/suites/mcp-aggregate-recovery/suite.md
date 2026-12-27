# UAT-SUITE-MCP-AGGREGATE-RECOVERY 纯 MCP 聚合追问

[REQ-0329](../../../../specs/lucy-20261227-mcp-aggregate-recovery-spec.md) · [夹具](fixtures.md) · [原失败](../ops-duty-separation/runs/2026-12-27-du2/decision.md)。仅纯 MCP。按原职责分授档位 mip linked，关联 [UAT-MIP](../mcp-inquiry-performance/suite.md)。保留全部失败，缺证阻断。

| 用例 | 必做与独立期望 |
|---|---|
| SC-01 | Day-0 旧版与候选各跑同名和异名、限定和未限定 2×2。核对错误可纠正，成功与独立汇总一致。 |
| SC-02 | Day-0 验证错误标签、无来源计数、粒度别名排序与更正后的结果，确认不回显内部细节。单测覆盖中文真实字段成功、未知错误及上游敏感文本。关联拒绝与合法对照。 |
| SC-03 | 同镜像运行 PR 选择器，17×20 MCP，Claude Code 2.1.346 与 DeepSeek-Flash 5×3 对话共 33 轮。逐轮真值与原口径一致，哨兵通过。保留基线缺失。 |
| SC-04 | 原始脱敏记录校验、重算和泄露检查。真值来自独立夹具聚合，不得用固定客户端替换对话。 |

[2026-12-27 原题复验](runs/2026-12-27-aggregate/report.md) **PASS**。功能判据已满足，PR 两路均为 SEED_ONLY。
