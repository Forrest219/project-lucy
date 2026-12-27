# UAT-SUITE-RUNTIME-BLACKBOX-DIAGNOSTICS-BUNDLE 用例清单

> 逐条对齐 `REQ-0297` Spec `SC-01`–`SC-07` 与元素清单 `E1`–`E9`。

| 用例 ID | 对齐 SC / 元素 | 档位 | 场景与输入 | 预期结果与通过标准 |
| --- | --- | --- | --- | --- |
| `RBDB-R0` | 前置门禁 | `lean` | 核验容器版本 SHA、cgroup 内存限额配置、`/api/health` 与 `.ktx-ui/` 持久卷挂载 | 镜像 SHA 与候选一致，`.ktx-ui/runtime-heartbeat.json` 在 10s 内自动生成且 `cleanExit === false` |
| `RBDB-01` | `SC-01` / `E1, E9` | `lean` | 向运行中 Lucy 进程发送 `SIGTERM`，待其优雅退出后检查 `.ktx-ui/causal-diagnostics.jsonl` 与 `runtime-heartbeat.json` | `causal-diagnostics.jsonl` 同步记录 `kind: "process_exit"`（含 `signal: "SIGTERM"`、`uptimeS`、`rssMb`、`cgroupMemoryLimitMb`、`inFlightCount`），且 `runtime-heartbeat.json` 标记 `cleanExit: true` |
| `RBDB-02` | `SC-02` / `E1, E9` | `lean` | 确认 `runtime-heartbeat.json` 为 `cleanExit: false` 且存在在途慢请求时，向容器主进程发送 `SIGKILL`，随后重启容器并检查因果日志与 `/admin/audit` 首访 | 重启后 `causal-diagnostics.jsonl` 自动写入 `unclean_exit_detected`（含上一进程 `processRunId`、`lastHeartbeatAt`、`lastRssMb`、`cgroupMemoryLimitMb`、`memoryUtilizationRatio`、`lastInFlightRequests`）；`/admin/audit` 首访展示上次异常退出标识 |
| `RBDB-03` | `SC-03` | `lean` | 发起带 `Authorization`、`Cookie` 与非白名单敏感 query 参数的请求、客户端提前断开的请求，以及 20 次正常快速 `/api/livez` | `.ktx-ui/http-access.jsonl` 准确记录业务/管理请求的 `statusCode`、`durationMs`、`clientAborted: true`、`hasSince` 等白名单元数据；全文检索零出现 `Authorization`/`Cookie`/请求体/敏感 query 原值；正常快速 `/api/livez` 不写入 |
| `RBDB-04` | `SC-04` | `lean` | 写入模拟访问日志超过 20 MiB 阈值；另在受控只读/无写权目录故障注入下继续发起业务请求 | 达 20 MiB 自动轮转至 `.1`，总占用 ≤40 MiB；磁盘写异常仅记内部告警计数，主业务请求 100% 正常返回且进程不崩溃 |
| `RBDB-05` | `SC-05` / `E2, E9` | `lean` | 注入 >1,200ms 同步事件循环阻塞（连续 2 次间隔 <10s），检查 `causal-diagnostics.jsonl`；并在无异常窗口验证 `/admin/audit` 空态 | 生成 `event_loop_stall` 记录（含 `stallMs >= 1000`、`rssMb`、`inFlightRequests`），10s 内连续卡顿触发冷却合并并记录 `suppressedCount`；无异常窗口页面展示明确空态说明 |
| `RBDB-06` | `SC-06` / `E3, E5, E6, E8, E9` | `lean` | 分别以管理员与非管理员身份调用 `GET /api/admin/diagnostics/incident-bundle?hours=2`；并在 Chrome `1920×1080` `/admin/audit` 点击「导出诊断包」 | 非管理员返回 `403`；管理员流式下载成功，解压含 `manifest.json`、`runtime-heartbeat.json`、`causal-diagnostics.slice.jsonl`、`http-access.slice.jsonl`、`config-audit-summary.json`（零明文凭证/无 `.env`/无 SQLite 原库）；空子日志在 `manifest.json` 明确标注 0 条 |
| `RBDB-07` | `SC-07` / `E4, E7` | `lean` | 传入 `hours=48`；并发超限请求诊断包；以及在超大访问日志下触发切片截断 | `hours=48` 返回 `400 DIAGNOSTIC_RANGE_EXCEEDED`；并发超限返回 `503 DIAGNOSTIC_EXPORT_BUSY` + `Retry-After`；超切片上限仍返回 `200` 完整压缩包且 `manifest.json` 标 `truncated: true` 与保留区间；页面错误保留当前选择、不静默重试 |
