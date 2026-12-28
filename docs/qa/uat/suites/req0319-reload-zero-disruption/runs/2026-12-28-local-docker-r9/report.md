# REQ-0319 local Docker UAT

- 时间：2026-12-28T02:05:41.533Z
- 镜像：project-lucy:uat-req0319
- 堆栈：http://127.0.0.1:55191 , http://127.0.0.1:57911/mcp

| 用例 | 结果 | 耗时 ms | 摘要 |
| --- | --- | ---: | --- |
| UAT-0319-R0 | PASS | 644 | {"livez":200,"readyz":200,"admins":["owner","lucy_admin"],"handshakes":50,"processRunId":"6f30a41f-df76-48c0-a4a7-af9e09049359","uncleanExitCount":0} |
| UAT-0319-01 | PASS | 6906 | {"posts":30,"posts503":0,"bufferedRequestsReleased":30,"sse":20,"sse200":20,"reloadEvents":20,"processRunId":"6f30a41f-df76-48c0-a4a7-af9e09049359","violations":0} |
| UAT-0319-03 | PASS | 12402 | {"writes":12,"ok":12,"withReceipt":12,"reloadCoalesced":1,"physicalReloads":1,"mergedChangeCount":12,"actors":["lucy_admin","owner"],"changeTypes":["enabled_tables_update","schema_add"],"schemaCount":9,"processRunId":"6f30a41f-df76-48c0-a4a7-af9e09049359","violations":0} |
| UAT-0319-04 | PASS | 13330 | {"recovered":["task-queued-old","task-running-old","task-legacy-old"],"terminalPreserved":["task-completed-old","task-cancelled-old","task-failed-old"],"idempotent":true} |
| UAT-0319-05 | PASS | 5582 | {"staleSessionOutcome":"transparent_reinit"} |
| UAT-0319-02 | PASS | 10177 | {"drained503":68,"methods":["GET","POST"],"samples":130,"retryAfterRange":[2,2]} |
