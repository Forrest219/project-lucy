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

- 时间：2026-12-28T00:40:34.617Z
- 镜像：project-lucy:uat-req0319
- 堆栈：http://127.0.0.1:55192 , http://127.0.0.1:57912/mcp（2C/4Gi overlay）

| 用例 | 结果 | 耗时 ms | 摘要 |
| --- | --- | ---: | --- |
| UAT-0331-R0 | PASS | 323 | {"livez":200,"readyz":200,"memoryLimitBytes":4294967296,"nanoCpus":2000000000,"processRunId":"f2d84e05-c1d4-4619-8f77-0f5deb548e26","uncleanExitCount":0} |
| UAT-0331-01 | PASS | 21206 | {"siteScale":{"exit":0,"monthColdMs":[421],"monthWarmMs":[255],"monthMaxMs":421,"answers":2,"sha256":"84b5802c818ff725a46afee24de493d82899eb9f7e4a96743adf2d376531c5ea"},"dailyMonth":{"exit":0,"answers":8,"sha256":"4e39b457888b3664fadc57dcfaf28df31b5061c1963ffd872410e257fd51585b"},"maxLagMs":59} |
| UAT-0331-02 | PASS | 36397 | {"pair":{"exit":0,"monthColdMs":[429,438,707],"monthWarmMs":[287,253,490],"answers":24,"permitLeaks":0,"sha256":"a9348f9ac414bc61a24b43cddd12180af636e256de9fd6d319e50077272cc63c"},"regressionVitestExit":0,"apiSmallWindow":200,"apiMonthWindow":200} |
| UAT-0331-03 | PASS | 9829 | {"negativeExit":1,"terminalStatus":503,"terminalCode":"AUDIT_TRACE_READ_TIMEOUT","retryAfter":"3","injectedWaits":44,"recoveryStatus":200,"permitsCleared":true,"sha256":"45a7a9c98f8ddd92657784a4ef0beb04a83166ddc799dfa64ceec0659ebd6e70"} |
| UAT-0331-04 | FAIL | 8 | sentinel exit=1 signal=null |
