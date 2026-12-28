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
| 输出位置 | docs/qa/uat/suites/req0333-audit-trace-month-window/runs/2026-12-28-local-docker-2c4gi-r6/report.md |

- 时间：2026-12-28T02:21:12.562Z
- 镜像：project-lucy:uat-req0319
- 堆栈：http://127.0.0.1:55192 , http://127.0.0.1:57912/mcp（2C/4Gi overlay）

| 用例 | 结果 | 耗时 ms | 摘要 |
| --- | --- | ---: | --- |
| UAT-0333-R0 | PASS | 324 | {"livez":200,"readyz":200,"memoryLimitBytes":4294967296,"nanoCpus":2000000000,"processRunId":"d9989121-ee52-49a9-adb7-65caa0e121dc","uncleanExitCount":0} |
| UAT-0333-01 | PASS | 27013 | {"siteScale":{"exit":0,"monthColdMs":[533,504,1925,106],"monthWarmMs":[342,281,110,105],"monthMaxMs":1925,"answers":8,"sha256":"a456b73f835b972367d1328fc428bf81c58eb8dce4b286f2bffd3c3c4c8df280"},"dailyMonth":{"exit":0,"answers":8,"sha256":"5b0f4a683cb4e8a0e10e2eb40b2ae30fb350e7540995b7943148dac27122389c"},"maxLagMs":5,"legacyMonthMaxLagMs":1915} |
| UAT-0333-02 | PASS | 46132 | {"pair":{"exit":0,"monthColdMs":[566,511,833,481,645,915,1841,187,187,88,229,229],"monthWarmMs":[345,339,653,262,272,531,118,191,192,104,165,165],"answers":42,"permitLeaks":0,"sha256":"b814fb45e7657620c6a8dfca6c5ff04509ef45055d161c1e5195546f0821b6b7"},"regressionVitestExit":0,"apiSmallWindow":200,"apiMonthWindow":200} |
| UAT-0333-03 | PASS | 16478 | {"negativeExit":1,"terminalStatus":503,"terminalCode":"AUDIT_TRACE_READ_TIMEOUT","retryAfter":"3","injectedWaits":43,"recoveryStatus":200,"permitsCleared":true,"sha256":"bf000ec939cc8d3c5c379dde512a08e7802b93c25d7d6fecc2c1166e1b2df8e6","cancel":{"exit":0,"aborted":true,"observedStatus":null,"settleMs":9,"permitsAfter":{"running":0,"waiting":0},"recoveryStatus":200,"recoveryJobs":1,"cancelJobs":1,"sha256":"f06b9110ccd4e9ed6629c740f3c193e081ace758d637cb2d57d4e8a0f669a690"}} |
| UAT-0333-04 | PASS | 5 | {"sentinelDurationMs":89959,"sentinelSamples":88,"sentinelVerdict":"PASS","continuityVerified":true,"processRunId":"d9989121-ee52-49a9-adb7-65caa0e121dc","violations":0,"maxObservedP99Ms":148.374,"maxObservedEventLoopMs":333.709,"probeMaxLagMs":5} |
