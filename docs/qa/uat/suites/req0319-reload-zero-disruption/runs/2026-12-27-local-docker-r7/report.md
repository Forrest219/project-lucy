# REQ-0319 local Docker UAT

- 时间：2026-12-27T16:18:25.829Z
- 镜像：project-lucy:uat-req0319
- 堆栈：http://127.0.0.1:55191 , http://127.0.0.1:57911/mcp

| 用例 | 结果 | 耗时 ms | 摘要 |
| --- | --- | ---: | --- |
| UAT-0319-R0 | PASS | 819 | {"livez":200,"readyz":200,"admins":["owner","lucy_admin"],"handshakes":50,"processRunId":"678dd711-2b91-4e69-91fe-de5079e3be2c","uncleanExitCount":0} |
| UAT-0319-01 | PASS | 7012 | {"posts":30,"posts503":0,"sse":20,"sse200":20,"reloadEvents":20,"processRunId":"678dd711-2b91-4e69-91fe-de5079e3be2c","violations":0} |
| UAT-0319-03 | PASS | 11048 | {"writes":12,"ok":12,"withReceipt":12,"reloadCoalesced":1,"physicalReloads":1,"mergedChangeCount":12,"actors":["lucy_admin","owner"],"changeTypes":["enabled_tables_update","schema_add"],"schemaCount":9,"processRunId":"678dd711-2b91-4e69-91fe-de5079e3be2c","violations":0} |
| UAT-0319-04 | PASS | 14584 | {"recovered":["task-queued-old","task-running-old","task-legacy-old"],"terminalPreserved":["task-completed-old","task-cancelled-old","task-failed-old"],"idempotent":true} |
| UAT-0319-05 | PASS | 5853 | {"staleSessionOutcome":"transparent_reinit"} |
| UAT-0319-02 | PASS | 11281 | {"drained503":50,"methods":["GET","POST"],"samples":102,"retryAfterRange":[2,2]} |
