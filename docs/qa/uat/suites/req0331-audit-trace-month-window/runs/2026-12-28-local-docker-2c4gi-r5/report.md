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
| 输出位置 | docs/qa/uat/suites/req0331-audit-trace-month-window/runs/2026-12-28-local-docker-2c4gi-r5/report.md |

- 时间：2026-12-28T02:18:58.682Z
- 镜像：project-lucy:uat-req0319
- 堆栈：http://127.0.0.1:55192 , http://127.0.0.1:57912/mcp（2C/4Gi overlay）

| 用例 | 结果 | 耗时 ms | 摘要 |
| --- | --- | ---: | --- |
| UAT-0331-R0 | PASS | 356 | {"livez":200,"readyz":200,"memoryLimitBytes":4294967296,"nanoCpus":2000000000,"processRunId":"48290a49-27cd-4493-a6b7-690d65ee03d2","uncleanExitCount":0} |
| UAT-0331-01 | FAIL | 103559 | stack 720h cold HTTP 0 code=null |
| UAT-0331-02 | PASS | 50073 | {"pair":{"exit":0,"monthColdMs":[702,587,940,489,444,790,1784,459,459,116,237,238],"monthWarmMs":[374,337,671,277,311,589,115,216,216,93,225,225],"answers":42,"permitLeaks":0,"sha256":"f8d459e4b656376ed099388d3eb013a15ba5adf38de09da8d977fdaee8d4d0ae"},"regressionVitestExit":0,"apiSmallWindow":200,"apiMonthWindow":200} |
| UAT-0331-03 | PASS | 17030 | {"negativeExit":1,"terminalStatus":503,"terminalCode":"AUDIT_TRACE_READ_TIMEOUT","retryAfter":"3","injectedWaits":43,"recoveryStatus":200,"permitsCleared":true,"sha256":"48faf6deea0e9e60b93ce2080d46c2c5745238e747c9ec31f3fdaee57d8168c8","cancel":{"exit":0,"aborted":true,"observedStatus":null,"settleMs":11,"permitsAfter":{"running":0,"waiting":0},"recoveryStatus":200,"recoveryJobs":1,"cancelJobs":1,"sha256":"428fc4583ee2933478a3fa7093daa621e75ef85ba0e3d8af2a2cf38807fdf45e"}} |
| UAT-0331-04 | FAIL | 22 | sentinel exit=1 signal=null |
