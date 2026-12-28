# REQ-0319 local Docker UAT

- 时间：2026-12-27T15:46:04.281Z
- 镜像：project-lucy:uat-req0319
- 堆栈：http://127.0.0.1:55191 , http://127.0.0.1:57911/mcp

| 用例 | 结果 | 耗时 ms | 摘要 |
| --- | --- | ---: | --- |
| UAT-0319-R0 | PASS | 14 | {"livez":200,"readyz":200,"admins":["owner","lucy_admin"],"processRunId":"d645735c-23e0-455b-9499-6396583da277","uncleanExitCount":0} |
| UAT-0319-01 | PASS | 6907 | {"posts":30,"posts503":0,"sse":20,"reloadEvents":1,"processRunId":"d645735c-23e0-455b-9499-6396583da277","violations":0} |
| UAT-0319-03 | PASS | 13096 | {"writes":12,"ok":12,"withReceipt":12,"reloadCoalesced":2,"mergedChangeCount":12,"actors":["lucy_admin","owner"],"changeTypes":["enabled_tables_update","schema_add"],"schemaCount":11,"processRunId":"d645735c-23e0-455b-9499-6396583da277","violations":0} |
| UAT-0319-04 | PASS | 12056 | {"recovered":["task-queued-old","task-running-old","task-legacy-old"],"terminalPreserved":["task-completed-old","task-cancelled-old","task-failed-old"],"idempotent":true} |
| UAT-0319-05 | PASS | 5908 | {"staleSessionOutcome":"transparent_reinit"} |
| UAT-0319-02 | FAIL | 122933 | health timeout |
