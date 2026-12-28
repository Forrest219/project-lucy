# MCP 问询端到端性能跑次槽

[REQ-0348 真实问答归因与复验](2026-12-28-req0348/report.md)保留各配置分母与两项产品阻断。

[REQ-0349 判据校准与双需求复验](2026-12-28-req0349/report.md)保留首判、四项独立判定、历史复算与原合同阻断。

正式验收现值见[测试台](../../../INDEX.md)。本目录也归档诊断跑次，包括 [REQ-0340 PR 复验](2026-12-28-req0340/report.md)。另见[真实 Agent 就绪及双测程复验](2026-12-28-req0345/report.md)。诊断结果不能替代正式基线、发布判定或持续运行证据。

正式跑次文件名：`YYYY-MM-DD-<agent>-<baseline-seed|formal|scheduled-proof|upgrade|optimization-ab>.md`。

每份跑次必须链接同 `runId` 的公开 `summary.json／attempts.ndjson／negative-controls.json`、独立 verifier 结果和候选／环境／题库／配置／预算／客户端／模型指纹。私有凭据与客户材料不得放入本目录。
