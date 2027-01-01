# REQ-0318 Plan：大明细异步导出、响应压缩与令牌级并发隔离

| 字段 | 内容 |
| --- | --- |
| 文档类型 | 实施计划 Plan（重负载治理与并发隔离） |
| 稳定 ID | `REQ-0318` |
| 版本 | `v1.0` |
| 阶段 | S2 |
| 状态 | S2｜终稿已确权（设计冻结，待 S3 开发授权；未改运行代码，≠ 可上线） |
| 授权边界 | 仅完成 S2 终稿确权与设计冻结；未获委托人明示 S3 开发授权前，禁止修改运行代码、禁止部署、禁止宣称可上线 |
| 架构对齐 | MCP §6.3 · 治理面 §2.1 · AR-02 |
| 对应 Spec | [REQ-0318 Spec](../specs/lucy-20261225-req0318-async-detail-export-and-concurrency-isolation-spec.md) |
| 对应 Backlog | [REQ-0318](../backlog/entries/REQ-0318-async-detail-export-and-concurrency-isolation.md) |
| 验收 | [`UAT-SUITE-REQ0318-ASYNC-DETAIL-EXPORT`](../qa/uat/suites/req0318-async-detail-export/suite.md) + 导出流式压测、压缩协商单测、双泳道隔离压测与受影响场景 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md)（接入 `REQ-0317` 进程连续性门禁与 `lint:uat-anti-greenwash`） |
| 目标版本 | —（0.48.x 及以后评估） · [2027-01-02 规划](../backlog/README.md#plan-046-0102) |
| 排期说明 | 先评估同步分页能力和实际导出需求 |
| 独立终审 | [S2 独立终审记录](../reviews/2026-12-25-req0316-0319-0318-s2-final-review.md) |
| 更新日期 | 2026-12-25 |

## 目标

在已完成 `v0.44.3` 运行时止血（`REQ-0316`）与 `v0.45.0` 热重载无损治理（`REQ-0319`）的基础上，补齐重负载长尾保护：
1. 落地大明细异步导出通道（`queued → running → ready/failed/expired`），支持流式 CSV/JSONL 写出、令牌级鉴权下载（跨令牌 `403`）、TTL 自动清理与启动期孤儿文件清理。
2. 落地非 SSE 响应的 `br` / `gzip` 流式协商压缩中间件（复用 `REQ-0316` `onResponseCleanup` 防止监听器泄漏）。
3. 落地令牌级 `interactive` / `batch` 双泳道并发隔离调度器，超限统一返回带 `Retry-After` 的 `429`（与 `REQ-0319` 的 `503` 及 `REQ-0317` 验证的 `/api/admin/audit` `503 AUDIT_QUERY_BUSY` 严格解耦）。

## 开工前置

1. [REQ-0316](../specs/lucy-20261225-req0316-runtime-stall-watchdog-and-telemetry-hygiene-spec.md)（`v0.44.3`）与 [REQ-0319](../specs/lucy-20261225-req0319-reload-zero-disruption-and-session-resilience-spec.md)（`v0.45.0`）已稳定收口。
2. 本 Spec 套件已完成 S2 终稿确权（见[终审记录](../reviews/2026-12-25-req0316-0319-0318-s2-final-review.md)），并取得委托人针对 `REQ-0318` 的明示 **S3 开发授权**。
3. 协同确认 `REQ-0317`（`ed58e5f6`）防洗绿与进程连续性门禁已就绪，确保本条新增 UAT 脚本零违规接入。
4. 确认容器临时存储挂载路径（`/tmp` 或受控持久卷子目录）的可用容量与权限满足 `512 MiB` 导出缓存上限；环境档位遵循 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。

## 浏览器验证

不适用：本需求不改变用户可见 WebUI 表面（仅提供服务端异步导出 API/工具合同、HTTP 响应协商压缩与令牌级并发隔离调度），无需浏览器验证。

## 实施分步

### Phase 1：HTTP 响应协商压缩中间件（E-02）
- 实现流式压缩中间件，按 `Accept-Encoding` 协商 `br`（quality `4`，支持环境变量降级为仅 `gzip`）/ `gzip`（level `6`），强制设置 `Vary: Accept-Encoding`。
- 明确跳过 `text/event-stream`、`< 1024B` 载荷、已压缩媒体及 `/api/livez`、`/api/readyz`、`/api/internal/liveness-progress`。
- 接入 `REQ-0316` 的 `onResponseCleanup` 统一清理注册器，确保慢客户端断连时正确销毁压缩流且无 `close` 监听器泄漏。

### Phase 2：令牌级双泳道并发隔离调度器（E-03）
- 实现 `TokenLaneLimiter`，区分 `interactive`（全局预留 `>= 70%`，单令牌默认 `8`，短等待 `500ms`）与 `batch`（全局上限 `<= 30%`，单令牌默认 `2`，`0ms` 立即拒绝）。
- 超限统一返回 `429 Too Many Requests` + `Retry-After` + `CONCURRENCY_LIMIT_EXCEEDED`，与 `503` 语义严格分离；暴露泳道观测指标 `in_flight`、`queued`、`rejected_429_total`、`wait_duration_ms`。

### Phase 3：大明细异步导出与 TTL 清理器（E-01）
- 实现异步导出任务状态存储、分块流式 CSV/JSONL 写出器（每块 `yieldToEventLoop()`，受最大行数 `200,000`、最大体积 `100 MiB`、超时 `180s` 保护）及带令牌校验（跨令牌 `403`）的流式下载接口。
- 显式 `mode: "async_export"` 立即走异步句柄；超过同步阈值（`> 2,000` 行或 `> 2 MiB`）自动降级通过环境变量开关渐进启用，保护未适配异步句柄的历史 P1 客户端。
- 实现受控分批让出的 TTL 过期清理器（默认 `30m`）、启动期孤儿文件清理与 `512 MiB` 磁盘配额守卫。

## 验收

1. **自动化单测与集成测试**：覆盖压缩协商与 SSE/探活排除、双泳道配额隔离与 `429` 响应头、导出状态机（含超限/超时/跨令牌 `403`/TTL 清理/孤儿清理）全部场景。
2. **第一梯队 Day-0（隔离 Docker `lean` 2C/2Gi 栈）**：完成 [`UAT-SUITE-REQ0318-ASYNC-DETAIL-EXPORT`](../qa/uat/suites/req0318-async-detail-export/suite.md) 全部用例 `UAT-0318-R0` + `UAT-0318-01`–`04`（接入 `REQ-0317` `process-continuity-gate`）。
3. **第二梯队 2C/2Gi 混部压测与 `UAT-MIP`**：在 2 路 `100,000` 行异步导出同时运行时，30 路交互式 MCP 查询 100% HTTP 200 且 P95 延迟增幅 `< 20%`，Node 堆内存增量 `< 80MB`，挂接 `stability-sentinel --mode=gate`，并执行受影响场景 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md)。

## 完成定义

- `SC-01`–`SC-06` 全部具备本机自动化、隔离 Docker 实栈 `runs/` 与 `UAT-MIP` 可复核证据，CI 与 `lint:uat-anti-greenwash` 全绿。
- 测试台 `INDEX.md` 与 `e2e-ledger.md` 同步登记 `PASS`。
- 更新 API 与运维配置文档，记录同步导出阈值、渐进开关、双泳道默认配额及导出目录配额参数。
- 仅证明本条功能合同收口，不表示可上线或替代发布取证。

## 风险

| 风险 | 影响 | 缓解措施 |
| --- | --- | --- |
| `br` 压缩在 2C CPU 节流容器下消耗过多 CPU | 增加请求尾延迟 | 限制 Brotli 压缩质量为 `quality=4`（偏速度档位），并支持环境变量动态降级为仅 `gzip` |
| 临时导出文件在异常重启后残留占满磁盘 | 后续导出创建失败 | 启动期扫描临时导出目录并清理过期/孤儿临时文件，结合 `512 MiB` 硬配额防止打满容器盘 |
| 历史客户端未适配 `202` 异步导出句柄 | 调用方解析失败 | 保留可配置的同步兼容开关与显式 `mode: "async_export"` 渐进启用路径，小结果集零行为变化 |
