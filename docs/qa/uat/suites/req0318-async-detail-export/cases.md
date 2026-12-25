# 用例清单：`UAT-SUITE-REQ0318-ASYNC-DETAIL-EXPORT`

| 用例编号 | 对应 Spec | 梯队 | 场景与核心步骤 | 必过断言 |
| --- | --- | --- | --- | --- |
| `UAT-0318-R0` | `SC-05` | Day-0 | 隔离 Docker `lean`（2C/2Gi，含 `REQ-0316`+`REQ-0319`）就绪校验：检查探针、2 个独立令牌（`token-A`/`token-B`）、100,000 行测试表与 `REQ-0317` `process-continuity-gate` 基线 | 全探针 HTTP `200`，`processRunId` 非空、`uncleanExitCount === 0`；小结果集同步查询零变化；新增脚本 0 违规通过 `lint:uat-anti-greenwash` |
| `UAT-0318-01` | `SC-01` | Day-0 | **大明细异步导出全生命周期与跨令牌鉴权**：`token-A` 以 `mode: "async_export"` 导出 `100,000` 行明细；轮询至 `ready`；分别用 `token-B` 与 `token-A` 下载；缩短 TTL 至 `60s` 验清理 | 任务经 `queued → running → ready`，Node 堆增量 `< 80MB`；`token-B` 返回 `403`；`token-A` 流式下载精确 `100,000` 行；TTL 后物理文件删除且状态为 `expired` |
| `UAT-0318-02` | `SC-02` | Day-0 | **大载荷响应协商压缩与 SSE/探活排除**：分别携带 `Accept-Encoding: br, gzip`、`gzip`、无压缩头请求 `50KB` JSON、`500B` 小接口、`/api/livez` 及 `GET /mcp` SSE 流 | `50KB` JSON 返回 `br`/`gzip` + `Vary: Accept-Encoding`（压缩率 `>= 65%`）；`< 1024B`、`/api/livez`、SSE 严格不压缩；慢客户端断连 `MaxListenersExceededWarning === 0` |
| `UAT-0318-03` | `SC-03`, `SC-05` | Day-0 | **令牌级双泳道并发隔离与标准 `429`**：`token-A`（`batch=2, interactive=8`）同时提交 5 路导出，同时 `token-A`/`token-B` 发起 30 路交互式查询 | 超限 3 路导出立即返回 `429`（含 `Retry-After`、`CONCURRENCY_LIMIT_EXCEEDED`、`lane: "batch"`，绝不返回 `503`）；30 路交互查询 **100% HTTP 200** 且 P95 增幅 `< 20%`；`processRunId` 恒定 |
| `UAT-0318-04` | `SC-04` | Day-0 | **导出超限、磁盘配额与重启孤儿文件清理**：触发超出 `maxRows`/`maxBytes`/`512 MiB` 的导出，以及模拟导出中途重启 | 安全中止、清理未完成分片并标记 `failed`（附超限码），无 OOM 或磁盘打满；重启后自动清理孤儿临时文件 |
