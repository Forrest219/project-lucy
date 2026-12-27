# REQ-0318：大明细异步导出、响应压缩与令牌级并发隔离

| 字段 | 内容 |
| --- | --- |
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0318` |
| 阶段 | `S3`（2026-12-27 开发授权已获得，允许与 `REQ-0319` 并行；以配对 Spec 头部「阶段」格为唯一事实源） |
| 优先级 | P1（目标版本 `v0.46.0`） |
| 领域 | 大结果集治理 / 响应压缩 / 令牌级并发隔离 |
| 架构对齐 | MCP §6.3 · 治理面 §2.1 · AR-02 |
| Spec | [REQ-0318 Spec](../../specs/lucy-20261225-req0318-async-detail-export-and-concurrency-isolation-spec.md)（v1.1，S3） |
| Plan | [REQ-0318 Plan](../../plans/lucy-20261225-req0318-async-detail-export-and-concurrency-isolation-plan.md)（v1.1，S3） |
| UAT 套件 | [`UAT-SUITE-REQ0318-ASYNC-DETAIL-EXPORT`](../../qa/uat/suites/req0318-async-detail-export/suite.md) |
| 规划路线图 | [2026-12-25 现场故障修复总纲](../../roadmap/lucy-20261225-field-gap-remediation-program.md) |
| 独立终审 | [S2 独立终审记录](../../reviews/2026-12-25-req0316-0319-0318-s2-final-review.md) |
| 授权与并行裁定 | [S3 开发授权与 REQ-0319 并行设计裁定记录](../../reviews/2026-12-27-req0318-s3-authorization-and-parallel-with-0319.md) |
| 创建日期 | 2026-12-25 |

## 背景与现场证据

结合 `20-现场故障与取证` 与 `证据/运维取证-20261225/`（`cgroup.txt` 2C 容器 `6.15%` CPU 节流、`memory.peak=1132MB`）分析，在 `REQ-0316` 完成运行时止血、`REQ-0319` 完成热重载 `503` 无损治理之后，仍需从架构层解决重负载与高并发场景的“长尾拥堵与相互挤占”问题（已明确与 `503` 重载治理彻底解耦）：

1. **大明细同步返回挤占主线程与内存**：
   - 当用户通过 MCP 或分析接口请求大行数明细结果（万级行/多 MB JSON）时，同步全量序列化与一次性响应传输会引发短暂内存尖峰、长时间占用事件循环与下游网关传输超时。
2. **大载荷 HTTP 响应缺少协商压缩**：
   - 大体积 JSON/明细响应在未开启 `gzip` / `br` 协商压缩时，不仅放大内网与网关带宽开销，也拉长连接占用时间，加剧弱网或代理链路下的 `clientAborted`。
3. **交互式查询与批量/导出任务缺少令牌级并发隔离**：
   - 单一共享并发池下，少数批量跑数或大明细导出任务会抢占全部数据库连接、工作槽位与 CPU 配额，导致同一令牌或相邻租户的轻量交互式问答延迟飙升。

## 范围界定

- **纳入本条（`v0.46.0` P1）**：
  1. 大明细查询异步导出通道（创建导出任务 → 轮询/状态查询 → 流式分片写出与受控临时文件下载/自动过期清理）。
  2. HTTP 响应内容协商压缩（`br` / `gzip`，按阈值触发并严格排除 SSE `text/event-stream` 流与探活端点）。
  3. 令牌级（Token-level）双泳道并发隔离：将交互式（Interactive）查询与批量/导出（Batch/Export）任务分池限流，互不饥饿，超出配额返回带 `Retry-After` 的 `429`。
- **明确排除**：
  - UAT 防 503 洗绿与进程连续性硬门禁 → 见 `REQ-0317`（`ed58e5f6`，S2 工程门禁；本条不修改 `/api/admin/audit` 的 `503 AUDIT_QUERY_BUSY` 限流槽位，且本条 UAT 须接入 `REQ-0317` 门禁）。
  - Watchdog 止血、事件循环防阻塞与遥测口径 → 见 [REQ-0316](REQ-0316-runtime-stall-watchdog-and-telemetry-hygiene.md)（`v0.44.3`）。
  - 热重载 `503` 准入缓冲、多管理员合批与会话自愈 → 见 [REQ-0319](REQ-0319-reload-zero-disruption-and-session-resilience.md)（`v0.45.0`）。

## 预期收益

- 大明细结果不再阻塞同步请求与主线程 JSON 序列化，显著压低容器 RSS 尖峰。
- 大载荷 JSON 响应经 `br`/`gzip` 压缩后传输体积降低 `65%+`，缩短慢客户端连接占用时长。
- 批量导出与重查询高峰期，轻量交互式问答 P95 延迟保持稳定，不再被同令牌/邻租户批处理拖垮。
