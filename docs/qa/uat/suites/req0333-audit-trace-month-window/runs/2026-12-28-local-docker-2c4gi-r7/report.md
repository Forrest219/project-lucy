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
| 输出位置 | docs/qa/uat/suites/req0333-audit-trace-month-window/runs/2026-12-28-local-docker-2c4gi-r7/report.md |

- 时间：2026-12-28T03:10:06.264Z
- 镜像：project-lucy:uat-req0319
- 堆栈：http://127.0.0.1:55192 , http://127.0.0.1:57912/mcp（2C/4Gi overlay）

| 用例 | 结果 | 耗时 ms | 摘要 |
| --- | --- | ---: | --- |
| UAT-0333-R0 | PASS | 692 | {"livez":200,"readyz":200,"memoryLimitBytes":4294967296,"nanoCpus":2000000000,"processRunId":"e5b6f925-ea4c-41f8-8b57-3b61d085856d","uncleanExitCount":0} |
| UAT-0333-01 | FAIL | 37920 | Command failed: docker exec lucy-uat-req0333-lucy-1 node -e const D=require('/app/node_modules/better-sqlite3');const db=new D('/data/lucy/.ktx-ui/audit.sqlite',{readonly:true});console.log(JSON.stringify(db.prepare('EXPLAIN QUERY PLAN SELECT COUNT(*) AS cnt FROM access_log INDEXED BY idx_al_ts_duration WHERE ts >= ?').all()));db.close();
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
| UAT-0333-02 | PASS | 53628 | {"pair":{"exit":0,"monthColdMs":[720,538,873,522,575,963,1987,190,191,95,245,246],"monthWarmMs":[345,342,683,288,288,574,91,180,180,115,203,204],"answers":42,"permitLeaks":0,"sha256":"74c62a3ce31a8ab0ce459e12e6e498ec438f3b0b3268510abf48ed70facd0ae8"},"regressionVitestExit":0,"apiSmallWindow":200,"apiMonthWindow":200} |
| UAT-0333-03 | PASS | 17910 | {"negativeExit":1,"terminalStatus":503,"terminalCode":"AUDIT_TRACE_READ_TIMEOUT","retryAfter":"3","injectedWaits":43,"recoveryStatus":200,"permitsCleared":true,"sha256":"fdf5d12a8b243472405f3736389351956acd9af2a8c0fe34d616bcc3a0763c55","cancel":{"exit":0,"aborted":true,"observedStatus":null,"settleMs":13,"permitsAfter":{"running":0,"waiting":0},"recoveryStatus":200,"recoveryJobs":1,"cancelJobs":1,"sha256":"99bff9d937acd217ad0534ac5c1d6f0eaf675607b4ed1c504c77d71c241cb1a0"}} |
| UAT-0333-04 | PASS | 3 | {"sentinelDurationMs":110163,"sentinelSamples":108,"sentinelVerdict":"PASS","continuityVerified":true,"processRunId":"e5b6f925-ea4c-41f8-8b57-3b61d085856d","violations":0,"maxObservedP99Ms":43.483,"maxObservedEventLoopMs":184.025,"probeMaxLagMs":0} |
