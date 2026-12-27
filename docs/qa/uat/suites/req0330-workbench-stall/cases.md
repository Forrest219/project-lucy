# UAT-SUITE-REQ0330-WORKBENCH-STALL cases

| 元数据 | 内容 |
|---|---|
| 文档类型 | 测试合同 |
| 版本 | v1.0 |
| 需求 | REQ-0330 |
| 测试结果 | 未评 |

[Spec](../../../../specs/lucy-20261227-req0330-workbench-stall-spec.md) · [Plan](../../../../plans/lucy-20261227-req0330-workbench-stall-plan.md) · [UAT](../../../../qa/uat/suites/req0330-workbench-stall/suite.md) · [用例](cases.md) · [夹具](fixtures.md)

| 用例 | 必测 |
|---|---|
| WB-01 | 未登录拒绝，合法管理读成功，权限与写路径不变 |
| WB-02 | 大清单零变更和非零变更，基线、文件、影响、证据及域，破损清单阻断 |
| WB-03 | 并发、取消、超时、异常、容量与回收，失败无同步降级，随后读恢复 |
| WB-04 | 每场三探针并发与进程连续性。实栈同输入纯 MCP 前后对照，记录工具调用数、耗时、真值与管理请求重叠 |
| WB-05 | 真实前台焦点与就绪计时、API 分列。CI 故障注入包括伪 200、5xx、换代及缺证 |
| WB-06 | 系统风险清单、方法和覆盖边界，治理及回归复核 |
