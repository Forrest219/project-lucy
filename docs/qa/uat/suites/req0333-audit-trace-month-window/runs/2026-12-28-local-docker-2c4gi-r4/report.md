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
| 输出位置 | docs/qa/uat/suites/req0333-audit-trace-month-window/runs/2026-12-28-local-docker-2c4gi-r4/report.md |

- 时间：2026-12-28T02:15:06.398Z
- 镜像：project-lucy:uat-req0319
- 堆栈：http://127.0.0.1:55192 , http://127.0.0.1:57912/mcp（2C/4Gi overlay）

| 用例 | 结果 | 耗时 ms | 摘要 |
| --- | --- | ---: | --- |
| UAT-0333-R0 | PASS | 531 | {"livez":200,"readyz":200,"memoryLimitBytes":4294967296,"nanoCpus":2000000000,"processRunId":"2cb344bb-0909-4374-aec3-883ee82fcbe8","uncleanExitCount":0} |
| UAT-0333-01 | FAIL | 30342 | probe maxLagMs=1753 > 1000ms |
| UAT-0333-02 | PASS | 48050 | {"pair":{"exit":0,"monthColdMs":[688,630,947,439,471,761,1940,297,298,125,229,229],"monthWarmMs":[318,333,650,277,320,576,108,249,249,121,288,288],"answers":42,"permitLeaks":0,"sha256":"bc2b58311e5c621f2359dcd38a74ceaeb151b092774596c334aeef8d42f6b61f"},"regressionVitestExit":0,"apiSmallWindow":200,"apiMonthWindow":200} |
| UAT-0333-03 | PASS | 13063 | {"negativeExit":1,"terminalStatus":503,"terminalCode":"AUDIT_TRACE_READ_TIMEOUT","retryAfter":"3","injectedWaits":44,"recoveryStatus":200,"permitsCleared":true,"sha256":"0a9c21b9b0934bdd1cdd846251a84f9b9a246d644b334c6d565d19e93e692eab","cancel":{"exit":0,"aborted":true,"observedStatus":null,"settleMs":0,"permitsAfter":{"running":0,"waiting":0},"recoveryStatus":200,"recoveryJobs":1,"cancelJobs":0,"sha256":"bd96c02f041f9e398f18b14a15cc6d644f223f9ff1d354e0ac9eb8b248bba0d9"}} |
| UAT-0333-04 | PASS | 5 | {"sentinelDurationMs":92004,"sentinelSamples":89,"sentinelVerdict":"PASS","continuityVerified":true,"processRunId":"2cb344bb-0909-4374-aec3-883ee82fcbe8","violations":0,"maxObservedP99Ms":105.316,"maxObservedEventLoopMs":346.292,"probeMaxLagMs":0} |
