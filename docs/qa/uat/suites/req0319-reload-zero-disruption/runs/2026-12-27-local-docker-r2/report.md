# REQ-0319 local Docker UAT

- 时间：2026-12-27T15:40:30.238Z
- 镜像：project-lucy:uat-req0319
- 堆栈：http://127.0.0.1:55191 , http://127.0.0.1:57911/mcp

| 用例 | 结果 | 耗时 ms | 摘要 |
| --- | --- | ---: | --- |
| UAT-0319-R0 | PASS | 13 | {"livez":200,"readyz":200,"admins":["owner","lucy_admin"],"processRunId":"63c59de2-6d11-4a0b-9aab-f8022353b818","uncleanExitCount":0} |
| UAT-0319-01 | PASS | 7048 | {"posts":30,"posts503":0,"sse":20,"reloadEvents":1,"processRunId":"63c59de2-6d11-4a0b-9aab-f8022353b818","violations":0} |
| UAT-0319-03 | PASS | 13101 | {"writes":12,"ok":12,"withReceipt":12,"reloadCoalesced":2,"mergedChangeCount":12,"actors":["lucy_admin","owner"],"changeTypes":["enabled_tables_update","schema_add"],"schemaCount":11,"processRunId":"63c59de2-6d11-4a0b-9aab-f8022353b818","violations":0} |
| UAT-0319-04 | PASS | 11383 | {"recovered":["task-queued-old","task-running-old","task-legacy-old"],"terminalPreserved":["task-completed-old","task-cancelled-old","task-failed-old"],"idempotent":true} |
| UAT-0319-05 | FAIL | 5348 | stale session got neither transparent recovery nor MCP_SESSION_EXPIRED: HTTP 0 TypeError: fetch failed |
| UAT-0319-02 | FAIL | 34860 | Command failed: docker compose -f deploy/compose/docker-compose.sqlite-demo.yml -p lucy-uat-req0319-r2 up -d --no-build lucy
 Image project-lucy:sqlite-demo Pulling 
 Image project-lucy:sqlite-demo Pulling 
 Image project-lucy:sqlite-demo error from registry: 🚫 👀-> https://github.com/DaoCloud/public-image-mirror/issues/2328 🔗 这镜像不在白名单. this image is not in the allowlist. 
 Image project-lucy:sqlite-demo error from registry: 🚫 👀-> https://github.com/DaoCloud/public-image-mirror/issues/2328 🔗 这镜像不在白名单. this image is not in the allowlist. 
 Container lucy-uat-req0319-r2-lucy-data-init-1 Recreate 
 Container lucy-uat-req0319-r2-lucy-data-init-1 Error response from daemon: No such image: project-lucy:sqlite-demo 
Error response from daemon: No such image: project-lucy:sqlite-demo
 |
