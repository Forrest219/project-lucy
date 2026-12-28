# REQ-0319 local Docker UAT

- 时间：2026-12-27T15:12:52.322Z
- 镜像：project-lucy:uat-req0319
- 堆栈：http://127.0.0.1:55191 , http://127.0.0.1:57911/mcp

| 用例 | 结果 | 耗时 ms | 摘要 |
| --- | --- | ---: | --- |
| UAT-0319-R0 | PASS | 17 | {"livez":200,"readyz":200,"processRunId":"13b2d583-2f15-417d-bea8-025e4b39a6df","uncleanExitCount":0} |
| UAT-0319-01 | PASS | 6948 | {"posts":30,"posts503":0,"sse":20,"reloadEvents":1,"processRunId":"13b2d583-2f15-417d-bea8-025e4b39a6df","violations":0} |
| UAT-0319-03 | FAIL | 6355 | only 1/12 concurrent writes returned 200 |
| UAT-0319-04 | PASS | 11657 | {"recovered":["task-queued-old","task-running-old","task-legacy-old"],"idempotent":true} |
| UAT-0319-05 | PASS | 5649 | {"staleSessionOutcome":"transparent_reinit"} |
| UAT-0319-02 | FAIL | 9564 | no 503 observed during SIGTERM drain window |
