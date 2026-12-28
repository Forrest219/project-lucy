# REQ-0319 local Docker UAT

- 时间：2026-12-27T16:01:52.636Z
- 镜像：project-lucy:uat-req0319
- 堆栈：http://127.0.0.1:55191 , http://127.0.0.1:57911/mcp

| 用例 | 结果 | 耗时 ms | 摘要 |
| --- | --- | ---: | --- |
| UAT-0319-R0 | PASS | 874 | {"livez":200,"readyz":200,"admins":["owner","lucy_admin"],"handshakes":50,"processRunId":"a5bcea04-076b-4951-a3b4-37d870d9a9a5","uncleanExitCount":0} |
| UAT-0319-01 | PASS | 7123 | {"posts":30,"posts503":0,"sse":20,"sse200":20,"reloadEvents":20,"processRunId":"a5bcea04-076b-4951-a3b4-37d870d9a9a5","violations":0} |
| UAT-0319-03 | PASS | 13539 | {"writes":12,"ok":12,"withReceipt":12,"reloadCoalesced":2,"mergedChangeCount":12,"actors":["lucy_admin","owner"],"changeTypes":["enabled_tables_update","schema_add"],"schemaCount":11,"processRunId":"a5bcea04-076b-4951-a3b4-37d870d9a9a5","violations":0} |
| UAT-0319-04 | PASS | 12616 | {"recovered":["task-queued-old","task-running-old","task-legacy-old"],"terminalPreserved":["task-completed-old","task-cancelled-old","task-failed-old"],"idempotent":true} |
| UAT-0319-05 | PASS | 5638 | {"staleSessionOutcome":"transparent_reinit"} |
| UAT-0319-02 | PASS | 10671 | {"drained503":62,"methods":["GET","POST"],"samples":104,"retryAfterRange":[2,2]} |
