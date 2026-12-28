# REQ-0319 local Docker UAT

- 时间：2026-12-27T17:26:20.949Z
- 镜像：project-lucy:uat-req0319
- 堆栈：http://127.0.0.1:55191 , http://127.0.0.1:57911/mcp

| 用例 | 结果 | 耗时 ms | 摘要 |
| --- | --- | ---: | --- |
| UAT-0319-R0 | PASS | 607 | {"livez":200,"readyz":200,"admins":["owner","lucy_admin"],"handshakes":50,"processRunId":"86ed1f47-a982-47fb-af44-47723ded1393","uncleanExitCount":0} |
| UAT-0319-01 | PASS | 7233 | {"posts":30,"posts503":0,"bufferedRequestsReleased":30,"sse":20,"sse200":20,"reloadEvents":20,"processRunId":"86ed1f47-a982-47fb-af44-47723ded1393","violations":0} |
| UAT-0319-03 | PASS | 12409 | {"writes":12,"ok":12,"withReceipt":12,"reloadCoalesced":1,"physicalReloads":1,"mergedChangeCount":12,"actors":["lucy_admin","owner"],"changeTypes":["enabled_tables_update","schema_add"],"schemaCount":9,"processRunId":"86ed1f47-a982-47fb-af44-47723ded1393","violations":0} |
| UAT-0319-04 | PASS | 13147 | {"recovered":["task-queued-old","task-running-old","task-legacy-old"],"terminalPreserved":["task-completed-old","task-cancelled-old","task-failed-old"],"idempotent":true} |
| UAT-0319-05 | PASS | 5319 | {"staleSessionOutcome":"transparent_reinit"} |
| UAT-0319-02 | PASS | 10462 | {"drained503":60,"methods":["GET","POST"],"samples":108,"retryAfterRange":[2,2]} |
