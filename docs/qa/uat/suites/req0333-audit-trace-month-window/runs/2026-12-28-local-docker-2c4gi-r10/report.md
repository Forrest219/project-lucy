# REQ-0333 local Docker UAT

| 元数据 | 内容 |
| --- | --- |
| 文档名称 | REQ-0333 审计月窗隔离 2C/4Gi UAT 报告 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-28 |
| 撰写人 | Codex |
| 委托人 | 张兴晨 |
| 基于材料 | `run-req0333-audit-month-window.mjs`、`req0314-turns-probe.mjs`、`stability-sentinel.mjs` |
| 适用范围 | REQ-0333 `UAT-0333-R0` + `01`–`04` 本地隔离 Docker 取证；不构成可上线结论 |
| 输出位置 | docs/qa/uat/suites/req0333-audit-trace-month-window/runs/2026-12-28-local-docker-2c4gi-r10/report.md |

- 时间：2026-12-28T03:25:37.255Z
- 镜像：project-lucy:uat-req0319
- 堆栈：http://127.0.0.1:55192 , http://127.0.0.1:57912/mcp（2C/4Gi overlay）

| 用例 | 结果 | 耗时 ms | 摘要 |
| --- | --- | ---: | --- |
| UAT-0333-R0 | PASS | 848 | {"livez":200,"readyz":200,"memoryLimitBytes":4294967296,"nanoCpus":2000000000,"processRunId":"21f9b13d-a0b5-449f-bd19-54788034a910","uncleanExitCount":0} |
| UAT-0333-01 | PASS | 30451 | {"siteScale":{"exit":0,"monthColdMs":[543,659,1714,90],"monthWarmMs":[359,272,109,100],"monthMaxMs":1714,"answers":8,"sha256":"277f6d8e146bf87b9c1f06a4abfeecbb50ce7e3b0525d1b5e1560eb921326915"},"dailyMonth":{"exit":0,"answers":8,"sha256":"cebc6a0d265abde50103315cbe99a15cebed054e89b790a30f23b527c423236b"},"stackScale720h":{"seed":"{\"total\":201238,\"window30\":200567,\"hottest30\":40163,\"obligation\":365} \| [seed-audit] 复核（视图口径）：窗内 200563／全历史 201238／30天活跃 Agent 500／最热 Agent 40161／义务问询 365／长入参原始 73242 字节／宽表来源 15121／对账窗口 365 \| [seed-audit] 完成，基线达标","indexes":"stack-audit-indexes=2","checkpoint":"checkpoint [{\"busy\":0,\"log\":8,\"checkpointed\":8}]","quiesced":{"waitedMs":93412,"eventLoop":{"p99Ms":24.691,"maxMs":64.586}},"plan":["SEARCH access_log USING COVERING INDEX idx_al_ts_duration (ts>?)"],"cold":{"tag":"cold","status":200,"ms":928,"code":null,"total":151534,"totalExact":true,"partialScan":false},"warm":{"tag":"warm","status":200,"ms":198,"code":null,"total":150883,"totalExact":true,"partialScan":false}},"maxLagMs":37,"legacyMonthMaxLagMs":1704} |
| UAT-0333-02 | PASS | 50157 | {"pair":{"exit":0,"monthColdMs":[511,566,875,449,667,955,1963,206,207,109,231,232],"monthWarmMs":[305,306,609,277,249,509,108,220,220,127,197,197],"answers":42,"permitLeaks":0,"sha256":"fbf0ab218e252382866e38a85ace689fab2ec8b0e7b6af4b1dfa76a622a4914d"},"regressionVitestExit":0,"apiSmallWindow":200,"apiMonthWindow":200} |
| UAT-0333-03 | PASS | 16891 | {"negativeExit":1,"terminalStatus":503,"terminalCode":"AUDIT_TRACE_READ_TIMEOUT","retryAfter":"3","injectedWaits":43,"recoveryStatus":200,"permitsCleared":true,"sha256":"3560fc10787051e06087b31f2905379e5cb1201ca12d3ed7ba9ee3c3b242050d","cancel":{"exit":0,"aborted":true,"observedStatus":null,"settleMs":13,"permitsAfter":{"running":0,"waiting":0},"recoveryStatus":200,"recoveryJobs":1,"cancelJobs":1,"sha256":"08317bfbedc7a659c6886c8422b359ce580e11078ed85de107bf70529117a1fc"}} |
| UAT-0333-04 | PASS | 13 | {"sentinelDurationMs":98368,"sentinelSamples":97,"sentinelVerdict":"PASS","continuityVerified":true,"processRunId":"21f9b13d-a0b5-449f-bd19-54788034a910","violations":0,"maxObservedP99Ms":38.765,"maxObservedEventLoopMs":156.5,"probeMaxLagMs":37} |
