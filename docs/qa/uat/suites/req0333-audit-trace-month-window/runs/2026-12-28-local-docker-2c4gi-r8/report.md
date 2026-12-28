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
| 输出位置 | docs/qa/uat/suites/req0333-audit-trace-month-window/runs/2026-12-28-local-docker-2c4gi-r8/report.md |

- 时间：2026-12-28T03:15:32.619Z
- 镜像：project-lucy:uat-req0319
- 堆栈：http://127.0.0.1:55192 , http://127.0.0.1:57912/mcp（2C/4Gi overlay）

| 用例 | 结果 | 耗时 ms | 摘要 |
| --- | --- | ---: | --- |
| UAT-0333-R0 | PASS | 797 | {"livez":200,"readyz":200,"memoryLimitBytes":4294967296,"nanoCpus":2000000000,"processRunId":"6fa503c8-1434-42c3-890c-ba3ec34a5902","uncleanExitCount":0} |
| UAT-0333-01 | FAIL | 32053 | Command failed: docker exec lucy-uat-req0333-lucy-1 node -e const D=require('/app/node_modules/better-sqlite3');const db=new D('/data/lucy/.ktx-ui/audit.sqlite',{readonly:true});console.log(JSON.stringify(db.prepare('EXPLAIN QUERY PLAN SELECT COUNT(*) AS cnt FROM access_log INDEXED BY idx_al_ts_duration WHERE ts >= ?').all()));db.close();
[eval]:1
const D=require('/app/node_modules/better-sqlite3');const db=new D('/data/lucy/.ktx-ui/audit.sqlite',{readonly:true});console.log(JSON.stringify(db.prepare('EXPLAIN QUERY PLAN SELECT COUNT(*) AS cnt FROM access_log INDEXED BY idx_al_ts_duration WHERE ts >= ?').all()));db.close();
                                                                                                                                                                                                                                                                     ^

RangeError: Too few parameter values were provided
    at [eval]:1:262
    at runScriptInThisContext (node:internal/vm:209:10)
    at node:internal/process/execution:446:12
    at [eval]-wrapper:6:24
    at runScriptInContext (node:internal/process/execution:444:60)
    at evalFunction (node:internal/process/execution:279:30)
    at evalTypeScript (node:internal/process/execution:291:3)
    at node:internal/main/eval_string:74:3

Node.js v22.23.5
 |
| UAT-0333-02 | PASS | 69442 | {"pair":{"exit":0,"monthColdMs":[964,1200,1706,749,741,1135,3424,324,325,191,357,358],"monthWarmMs":[477,508,995,404,548,1304,180,361,362,188,387,388],"answers":42,"permitLeaks":0,"sha256":"ed6bbe21fa8765a786cad1a943b1635b91164a1a074ecc13b5cbac321c00c317"},"regressionVitestExit":0,"apiSmallWindow":200,"apiMonthWindow":200} |
| UAT-0333-03 | PASS | 17823 | {"negativeExit":1,"terminalStatus":503,"terminalCode":"AUDIT_TRACE_READ_TIMEOUT","retryAfter":"3","injectedWaits":43,"recoveryStatus":200,"permitsCleared":true,"sha256":"b5848f41c1e76d3c11ceee3794ce434aab74f8e4786d793a5c5f4e200d2ed008","cancel":{"exit":0,"aborted":true,"observedStatus":null,"settleMs":11,"permitsAfter":{"running":0,"waiting":0},"recoveryStatus":200,"recoveryJobs":1,"cancelJobs":1,"sha256":"ccb2ceb1e36682fbbf0f7de3b641e54a9d12b349fcf763e673243120aeed534f"}} |
| UAT-0333-04 | PASS | 4 | {"sentinelDurationMs":120127,"sentinelSamples":118,"sentinelVerdict":"PASS","continuityVerified":true,"processRunId":"6fa503c8-1434-42c3-890c-ba3ec34a5902","violations":0,"maxObservedP99Ms":56.361,"maxObservedEventLoopMs":214.434,"probeMaxLagMs":0} |
