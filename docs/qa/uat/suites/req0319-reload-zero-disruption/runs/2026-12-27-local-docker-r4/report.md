# REQ-0319 local Docker UAT

- 时间：2026-12-27T15:48:31.905Z
- 镜像：project-lucy:uat-req0319
- 堆栈：http://127.0.0.1:55191 , http://127.0.0.1:57911/mcp

| 用例 | 结果 | 耗时 ms | 摘要 |
| --- | --- | ---: | --- |
| UAT-0319-R0 | PASS | 23 | {"livez":200,"readyz":200,"admins":["owner","lucy_admin"],"processRunId":"ddb4fefa-0236-4ba2-9700-d75d617f3960","uncleanExitCount":0} |
| UAT-0319-01 | PASS | 7065 | {"posts":30,"posts503":0,"sse":20,"reloadEvents":1,"processRunId":"ddb4fefa-0236-4ba2-9700-d75d617f3960","violations":0} |
| UAT-0319-03 | PASS | 13707 | {"writes":12,"ok":12,"withReceipt":12,"reloadCoalesced":2,"mergedChangeCount":12,"actors":["lucy_admin","owner"],"changeTypes":["enabled_tables_update","schema_add"],"schemaCount":11,"processRunId":"ddb4fefa-0236-4ba2-9700-d75d617f3960","violations":0} |
| UAT-0319-04 | PASS | 13931 | {"recovered":["task-queued-old","task-running-old","task-legacy-old"],"terminalPreserved":["task-completed-old","task-cancelled-old","task-failed-old"],"idempotent":true} |
| UAT-0319-05 | PASS | 5716 | {"staleSessionOutcome":"transparent_reinit"} |
| UAT-0319-02 | PASS | 10252 | {"drained503":62,"methods":["GET","POST"],"samples":96,"retryAfterRange":[2,2]} |
