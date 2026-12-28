# REQ-0319 local Docker UAT

- 时间：2026-12-27T15:50:25.662Z
- 镜像：project-lucy:uat-req0319
- 堆栈：http://127.0.0.1:55191 , http://127.0.0.1:57911/mcp

| 用例 | 结果 | 耗时 ms | 摘要 |
| --- | --- | ---: | --- |
| UAT-0319-R0 | PASS | 662 | {"livez":200,"readyz":200,"admins":["owner","lucy_admin"],"handshakes":50,"processRunId":"8412a714-5440-4e01-8a7d-dd32cb98190f","uncleanExitCount":0} |
| UAT-0319-01 | PASS | 7010 | {"posts":30,"posts503":0,"sse":20,"sse200":20,"reloadEvents":20,"processRunId":"8412a714-5440-4e01-8a7d-dd32cb98190f","violations":0} |
| UAT-0319-03 | FAIL | 13325 | final snapshot missing schemas: {"expected":["uat_my60xpim_0","uat_my60xpim_1","uat_my60xpim_2","uat_my60xpim_3","uat_my60xpim_4","uat_my60xpim_5","uat_my60xpim_6","uat_my60xpim_7","uat_my60xpim_8","uat_my60xpim_9","uat_my60xpim_10"],"actual":["main","uat_my60xpim_0","uat_my60xpim_1","uat_my60xpim_10","uat_my60xpim_2","uat_my60xpim_3","uat_my60xpim_4","uat_my60xpim_6","uat_my60xpim_7","uat_my60xpim_8","uat_my60xpim_9"]} |
| UAT-0319-04 | PASS | 16810 | {"recovered":["task-queued-old","task-running-old","task-legacy-old"],"terminalPreserved":["task-completed-old","task-cancelled-old","task-failed-old"],"idempotent":true} |
| UAT-0319-05 | PASS | 5764 | {"staleSessionOutcome":"transparent_reinit"} |
| UAT-0319-02 | PASS | 10639 | {"drained503":62,"methods":["GET","POST"],"samples":102,"retryAfterRange":[2,2]} |
