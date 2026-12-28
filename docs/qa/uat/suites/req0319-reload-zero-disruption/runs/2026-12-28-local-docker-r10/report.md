# REQ-0319 local Docker UAT

- 时间：2026-12-28T04:01:06.347Z
- 镜像：project-lucy:uat-req0319
- 堆栈：http://127.0.0.1:55191 , http://127.0.0.1:57911/mcp

| 用例 | 结果 | 耗时 ms | 摘要 |
| --- | --- | ---: | --- |
| UAT-0319-R0 | PASS | 799 | {"livez":200,"readyz":200,"admins":["owner","lucy_admin"],"handshakes":50,"processRunId":"126002c9-7d1a-451b-a5f5-3527ba5e9290","uncleanExitCount":0} |
| UAT-0319-01 | PASS | 7287 | {"posts":30,"posts503":0,"bufferedRequestsReleased":30,"targetGeneration":3,"sse":20,"sse200":20,"reloadEvents":20,"sseGeneration":3,"closedBeforeFinish":0,"processRunId":"126002c9-7d1a-451b-a5f5-3527ba5e9290","violations":0} |
| UAT-0319-03 | PASS | 14407 | {"writes":12,"ok":12,"withReceipt":12,"reloadCoalesced":2,"physicalReloads":2,"mergedChangeCount":12,"actors":["lucy_admin","owner"],"changeTypes":["enabled_tables_update","schema_add"],"schemaCount":9,"processRunId":"126002c9-7d1a-451b-a5f5-3527ba5e9290","violations":0} |
| UAT-0319-04 | PASS | 14868 | {"recovered":["task-queued-old","task-running-old","task-legacy-old"],"terminalPreserved":["task-completed-old","task-cancelled-old","task-failed-old"],"idempotent":true} |
| UAT-0319-05 | PASS | 7659 | {"staleSessionOutcome":"transparent_reinit"} |
| UAT-0319-02 | PASS | 10108 | {"drained503":66,"methods":["GET","POST"],"samples":112,"retryAfterRange":[2,2]} |
| UAT-0319-06 | PASS | 10393 | {"holdTimeoutMs":1000,"reloadMs":1482,"samples":7,"unavailable503":7,"methods":["GET","POST"],"codes":["EXECUTION_RUNTIME_RELOADING"],"recovery200":true} |
