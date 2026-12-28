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
| 输出位置 | docs/qa/uat/suites/req0333-audit-trace-month-window/runs/2026-12-28-local-docker-2c4gi-r9/report.md |

- 时间：2026-12-28T03:20:45.032Z
- 镜像：project-lucy:uat-req0319
- 堆栈：http://127.0.0.1:55192 , http://127.0.0.1:57912/mcp（2C/4Gi overlay）

| 用例 | 结果 | 耗时 ms | 摘要 |
| --- | --- | ---: | --- |
| UAT-0333-R0 | PASS | 906 | {"livez":200,"readyz":200,"memoryLimitBytes":4294967296,"nanoCpus":2000000000,"processRunId":"d0a7dc44-7049-4661-af05-053411488de4","uncleanExitCount":0} |
| UAT-0333-01 | PASS | 36453 | {"siteScale":{"exit":0,"monthColdMs":[637,554,2439,109],"monthWarmMs":[382,438,100,106],"monthMaxMs":2439,"answers":8,"sha256":"867a6a57524243040bb104fd608f3cd349628ca32c756729ad5282423254c668"},"dailyMonth":{"exit":0,"answers":8,"sha256":"0dfd5137db1d1d46410a3e2edbe123e7916f6d96438b32b48b03a6a68f66797f"},"stackScale720h":{"seed":"{\"total\":201238,\"window30\":200567,\"hottest30\":40163,\"obligation\":365} \| [seed-audit] 复核（视图口径）：窗内 200563／全历史 201238／30天活跃 Agent 500／最热 Agent 40161／义务问询 365／长入参原始 73242 字节／宽表来源 15121／对账窗口 365 \| [seed-audit] 完成，基线达标","indexes":"stack-audit-indexes=2","checkpoint":"checkpoint [{\"busy\":0,\"log\":29,\"checkpointed\":29}]","quiesced":{"waitedMs":95468,"eventLoop":{"p99Ms":25.461,"maxMs":54.002}},"plan":["SEARCH access_log USING COVERING INDEX idx_al_ts_duration (ts>?)"],"cold":{"tag":"cold","status":200,"ms":1151,"code":null,"total":147405,"totalExact":true,"partialScan":false},"warm":{"tag":"warm","status":200,"ms":223,"code":null,"total":148535,"totalExact":true,"partialScan":false}},"maxLagMs":50,"legacyMonthMaxLagMs":2430} |
| UAT-0333-02 | PASS | 66276 | {"pair":{"exit":0,"monthColdMs":[706,682,1077,614,577,886,6188,216,216,104,207,207],"monthWarmMs":[553,411,816,343,447,851,110,204,204,106,189,189],"answers":42,"permitLeaks":0,"sha256":"1643ca3cc6092a2d4e70c0fd8ace483b124f4a935ff57bcbf86a460d061af9a4"},"regressionVitestExit":0,"apiSmallWindow":200,"apiMonthWindow":200} |
| UAT-0333-03 | FAIL | 18746 | cancel probe exit=1 |
| UAT-0333-04 | PASS | 26 | {"sentinelDurationMs":122416,"sentinelSamples":121,"sentinelVerdict":"PASS","continuityVerified":true,"processRunId":"d0a7dc44-7049-4661-af05-053411488de4","violations":0,"maxObservedP99Ms":31.621,"maxObservedEventLoopMs":91.881,"probeMaxLagMs":50} |
