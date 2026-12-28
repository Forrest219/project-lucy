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
| 输出位置 | docs/qa/uat/suites/req0333-audit-trace-month-window/runs/2026-12-28-local-docker-2c4gi-r2/report.md |

- 时间：2026-12-28T02:10:55.627Z
- 镜像：project-lucy:uat-req0319
- 堆栈：http://127.0.0.1:55192 , http://127.0.0.1:57912/mcp（2C/4Gi overlay）

| 用例 | 结果 | 耗时 ms | 摘要 |
| --- | --- | ---: | --- |
| UAT-0333-R0 | PASS | 323 | {"livez":200,"readyz":200,"memoryLimitBytes":4294967296,"nanoCpus":2000000000,"processRunId":"83b74d1a-e5a0-4a12-8103-f471829e82c0","uncleanExitCount":0} |
| UAT-0333-01 | FAIL | 20931 | site-scale probe exit=1 |
| UAT-0333-02 | FAIL | 28395 | pair probe exit=1 |
| UAT-0333-03 | PASS | 16426 | {"negativeExit":1,"terminalStatus":503,"terminalCode":"AUDIT_TRACE_READ_TIMEOUT","retryAfter":"3","injectedWaits":43,"recoveryStatus":200,"permitsCleared":true,"sha256":"fda869f4fc78cbb871c4fe160d05f9766be361c345108f4d4ede85bfd3e8e79c","cancel":{"exit":0,"aborted":true,"observedStatus":null,"settleMs":0,"permitsAfter":{"running":0,"waiting":0},"recoveryStatus":200,"recoveryJobs":1,"cancelJobs":0,"sha256":"d421e6ebb66ca1df60d0dfff216d9851c786387c9a0131e8b90059468f2efc23"}} |
| UAT-0333-04 | PASS | 12 | {"sentinelDurationMs":66097,"sentinelSamples":65,"sentinelVerdict":"PASS","continuityVerified":true,"processRunId":"83b74d1a-e5a0-4a12-8103-f471829e82c0","violations":0,"maxObservedP99Ms":157.286,"maxObservedEventLoopMs":282.067,"probeMaxLagMs":0} |
