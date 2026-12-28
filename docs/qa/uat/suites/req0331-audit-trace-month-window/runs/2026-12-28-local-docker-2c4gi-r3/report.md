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
| 输出位置 | docs/qa/uat/suites/req0331-audit-trace-month-window/runs/2026-12-28-local-docker-2c4gi-r3/report.md |

- 时间：2026-12-28T02:12:45.246Z
- 镜像：project-lucy:uat-req0319
- 堆栈：http://127.0.0.1:55192 , http://127.0.0.1:57912/mcp（2C/4Gi overlay）

| 用例 | 结果 | 耗时 ms | 摘要 |
| --- | --- | ---: | --- |
| UAT-0331-R0 | PASS | 351 | {"livez":200,"readyz":200,"memoryLimitBytes":4294967296,"nanoCpus":2000000000,"processRunId":"784eb5cb-2d6a-4db6-8470-65b68c09a3a2","uncleanExitCount":0} |
| UAT-0331-01 | FAIL | 20720 | site-scale probe exit=1 |
| UAT-0331-02 | FAIL | 27128 | pair probe exit=1 |
| UAT-0331-03 | PASS | 12660 | {"negativeExit":1,"terminalStatus":503,"terminalCode":"AUDIT_TRACE_READ_TIMEOUT","retryAfter":"3","injectedWaits":44,"recoveryStatus":200,"permitsCleared":true,"sha256":"1e9b4dfa7171f863edd450aa8e79ae8574c6a5e7feb8b00635e8b1f2540c30c6","cancel":{"exit":0,"aborted":true,"observedStatus":null,"settleMs":0,"permitsAfter":{"running":0,"waiting":0},"recoveryStatus":200,"recoveryJobs":1,"cancelJobs":0,"sha256":"36d23b072dc148811a7914b8346836c5a038dd596951847000edecc6829fb3ee"}} |
| UAT-0331-04 | PASS | 17 | {"sentinelDurationMs":60886,"sentinelSamples":60,"sentinelVerdict":"PASS","continuityVerified":true,"processRunId":"784eb5cb-2d6a-4db6-8470-65b68c09a3a2","violations":0,"maxObservedP99Ms":88.146,"maxObservedEventLoopMs":297.271,"probeMaxLagMs":0} |
