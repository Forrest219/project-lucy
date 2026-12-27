# UAT-SUITE-REQ0330-WORKBENCH-STALL fixtures

| 元数据 | 内容 |
|---|---|
| 文档类型 | 测试合同 |
| 版本 | v1.1 |
| 需求 | REQ-0330 |
| 测试结果 | [PASS](runs/2026-12-27-docker/report.md) |

[Spec](../../../../specs/lucy-20261227-req0330-workbench-stall-spec.md) · [Plan](../../../../plans/lucy-20261227-req0330-workbench-stall-plan.md) · [UAT](../../../../qa/uat/suites/req0330-workbench-stall/suite.md) · [用例](cases.md) · [夹具](fixtures.md)

隔离 Docker lean。纯合成两份 Schema Manifest，每份约 6.75 MB、1588 表和 51236 列；先建可信基线，再加入一个已知 wiki 变更。使用专用管理身份和授权的纯 MCP 测试身份。敏感内容不入库。禁止在腾讯云单实例重放。
