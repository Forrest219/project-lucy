# REQ-0301：调用审计增强读（traceSchema=1）移出主线程

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0301` |
| 类型 | `需求` |
| 优先级 | `P1` |
| 阶段 | `S3`（Spec/Plan v1.0 已完成 S2 独立终审并获委托人 S3 开发授权） |
| 目标版本 | `v0.44.1`（2026-12-22 委托人批准定稿并授予 S3 开发授权） |
| 授权边界 | 2026-12-22 经 S2 独立终审闭环并获委托人明示授予 S3 开发授权，授权范围为配对 Plan T1–T4；≠ 可上线 |

## 来源与背景

- 提出日期 / 来源：2026-12-22，REQ-0296 规模臂 UAT（`AAGC-04`，100 万审计行夹具）与真实浏览器复测；委托人同日决定另立本项并推进挂车 `v0.44.1` 补丁。
- 现象或痛点：`/admin/audit` 页面实际走增强读路径（`traceSchema=1`：`handleTraceCallsList` / `handleTraceTurnsList` / `handleTraceFacets`），该路径把时间窗内全部调用 `SELECT *` 读入内存并在主线程逐行计算、过滤后再分页。实测（2C/2Gi 容器）：24h（约 1.0–1.4 万行）单请求阻塞事件循环约 300–400ms，3d 约 1.1s，7d 约 2.9s，30d（约 20 万行）触发 JS 堆溢出、看护重启后再次溢出、重启预算拒绝，WebUI 整体不可用。
- REQ-0296 已加 2 万行上限护栏（超限返回 `AUDIT_TRACE_WINDOW_TOO_LARGE`，不再崩溃），但 24h 默认视图在高密度部署下仍使 `/api/livez` P99 达 220–318ms（1–4 名管理员持续使用），未达 SC-04 的 200ms 线。

## 期望方向（非实现承诺）

- 增强读的逐行计算与过滤移出主线程（只读 Worker），或改为 SQL 侧过滤与分页，使主线程单请求开销与时间窗行数解耦。
- 在维持现有增强读语义（readToken、水位、facets、分页一致性）的前提下，取消或大幅放宽 2 万行上限。
- 验收以 1M 行夹具下页面真实路径（`traceSchema=1`）并发访问时 `/api/livez` P99 < 200ms 为准。

## 非目标与边界

- 不改审计写入与 Schema；不改 legacy 列表路径（已由 REQ-0296 收口）。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 目标补丁：[v0.44.1 补丁范围](../../releases/v0.44.1-scope.md)
- 来源：[REQ-0296](REQ-0296-admin-audit-guardrails-and-config-compile-relief.md)
- 错题本：[2026-12-22-v043-upgrade-semantic-api-503-event-loop-and-reload.md](../../lessons/2026-12-22-v043-upgrade-semantic-api-503-event-loop-and-reload.md)
- 主 Spec：[lucy-20261222-req0301-audit-trace-read-off-main-thread-spec.md](../../specs/lucy-20261222-req0301-audit-trace-read-off-main-thread-spec.md)（`v1.0`，`S3`）
- 配对 Plan：[lucy-20261222-req0301-audit-trace-read-off-main-thread-plan.md](../../plans/lucy-20261222-req0301-audit-trace-read-off-main-thread-plan.md)（`v1.0`，`S3`）
- S2 终审记录：[2026-12-22-req0301-req0302-s2-final-review.md](../../reviews/2026-12-22-req0301-req0302-s2-final-review.md)
