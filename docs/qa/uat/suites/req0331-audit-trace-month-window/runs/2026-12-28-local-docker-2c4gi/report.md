# REQ-0331 local Docker UAT

| 元数据 | 内容 |
| --- | --- |
| 文档名称 | REQ-0331 审计月窗隔离 2C/4Gi UAT 报告 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-28 |
| 撰写人 | Codex |
| 委托人 | 张兴晨 |
| 基于材料 | `run-req0331-audit-month-window.mjs`、`req0314-turns-probe.mjs`、`stability-sentinel.mjs` |
| 适用范围 | REQ-0331 `UAT-0331-R0` + `01`–`04` 本地隔离 Docker 取证；不构成可上线结论 |
| 输出位置 | docs/qa/uat/suites/req0331-audit-trace-month-window/runs/2026-12-28-local-docker-2c4gi/report.md |

- 时间：2026-12-28T00:42:41.292Z
- 镜像：project-lucy:uat-req0319
- 堆栈：http://127.0.0.1:55192 , http://127.0.0.1:57912/mcp（2C/4Gi overlay）

| 用例 | 结果 | 耗时 ms | 摘要 |
| --- | --- | ---: | --- |
| UAT-0331-R0 | PASS | 329 | {"livez":200,"readyz":200,"memoryLimitBytes":4294967296,"nanoCpus":2000000000,"processRunId":"ac9bb651-fff5-4b3f-b3b7-d00ed924de6c","uncleanExitCount":0} |
| UAT-0331-01 | PASS | 24563 | {"siteScale":{"exit":0,"monthColdMs":[479],"monthWarmMs":[391],"monthMaxMs":479,"answers":2,"sha256":"887fb77351ef5ffa59062643a006b64bf100063b1aca89a9537e7b11e0b64bd8"},"dailyMonth":{"exit":0,"answers":8,"sha256":"aa1cb67626cfb39d811041ed6f04d2e564d624249b0e04668808fb6712706a92"},"maxLagMs":72} |
| UAT-0331-02 | PASS | 38395 | {"pair":{"exit":0,"monthColdMs":[412,409,655],"monthWarmMs":[271,265,512],"answers":24,"permitLeaks":0,"sha256":"fab5ca0b82f70c482c46d118d9f9ba76456d413fb3cfda7a124ca8e5f4ffcc95"},"regressionVitestExit":0,"apiSmallWindow":200,"apiMonthWindow":200} |
| UAT-0331-03 | PASS | 9993 | {"negativeExit":1,"terminalStatus":503,"terminalCode":"AUDIT_TRACE_READ_TIMEOUT","retryAfter":"3","injectedWaits":43,"recoveryStatus":200,"permitsCleared":true,"sha256":"e14de0677582f5545655168424a1bfd39d357d1d48314773c69003f6769c278c"} |
| UAT-0331-04 | PASS | 4 | {"sentinelDurationMs":73291,"sentinelSamples":71,"sentinelVerdict":"PASS","continuityVerified":true,"processRunId":"ac9bb651-fff5-4b3f-b3b7-d00ed924de6c","violations":0,"maxObservedP99Ms":108.79,"maxObservedEventLoopMs":284.426,"probeMaxLagMs":72} |
