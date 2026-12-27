# UAT-SUITE-REQ0328-CALL-MONITOR cases

| 元数据 | 内容 |
|---|---|
| 文档类型 | 测试合同 |
| 版本 | v1.0 |
| 需求 | REQ-0328 |
| 测试结果 | [PASS](runs/2026-12-27-docker/report.md) |

[Spec](../../../../specs/lucy-20261227-req0328-call-monitor-spec.md) · [Plan](../../../../plans/lucy-20261227-req0328-call-monitor-plan.md) · [UAT](../../../../qa/uat/suites/req0328-call-monitor/suite.md) · [用例](cases.md) · [夹具](fixtures.md)

| 用例 | 必测 |
|---|---|
| CM-01 | 管理授权、未授权拒绝与恢复。确认没有改动纯 MCP、审计写入及授权链 |
| CM-02 | 四窗口真值、旧参数、同秒顺序、过滤、错误、拒绝、分位和空窗口 |
| CM-03 | Worker 异常、饱和、超时、断开，资源回收和下一请求成功，无同步降级，迟退不复用槽，缺库不建库，部署入口缺 worker 失败及恢复，容量超限不返部分数据 |
| CM-04 | 长窗口并发三探针，持续业务健康，前后进程代次与标识一致，真实重叠。A/B 进程内心跳按 Spec 判定；另验合法纯 MCP 真值及管理读重叠，记录两版即时计时 |
| CM-05 | 前台 Chrome 直达和 1h、24h、7d、30d 切换，确认当前窗口 DOM 与 API 一致且没有残留错误，真值与时延分列 |
| CM-06 | 503、假 200、代次变化或缺证、数据不符等负控不得通过，保留原记录 |
