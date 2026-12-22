# REQ-0296：管理端审计查询护栏、配置审计失败态可见性与大规模冷启动/编译防阻塞

| 元数据 | 内容 |
| --- | --- |
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0296` |
| 关联缺陷 | `LUCY-010`（P1，入口反复 503 与进程更替未定性） |
| 类型 | `事故修复` |
| 优先级 | `P1`（待排期；不入既有核心分母） |
| 阶段 | 以主 Spec 头部「阶段」格为唯一事实源（当前 `S5`） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。2026-12-22 委托人已明示授予 `S3` 开发授权（范围：配对 Plan T1–T6，开发分支 `feat/req-0296-0297-audit-guardrails-blackbox`）；≠ 可上线 |

## 来源与背景

- 提出日期 / 来源：2026-12-22 / 现场取证 `forrest-20261221-2328-审计日志导出`（`LUCY-010`，Lucy `0.43.0` / SHA `b6ee54b1`）与仓库源码核查。
- 现象或痛点：
  1. 无时间窗 `GET /api/admin/audit` 在主线程同步执行 3 次全表 `better-sqlite3` 扫描/聚合且未使用 `withHeavyWorkPermit` 限流，现场直接触发 `502`/`503` 与进程重启。
  2. `GET /api/admin/config-audit` 与 `/export.csv` 硬编码 `write_status = 'committed'` 且未查询 `error_reason`，抹掉了失败/未提交配置写入的排障证据。
  3. 3,378+ 源大规模冷启动装载缺少事件循环分片让出，出现 5.6–11.3s 事件循环停顿，易饿死共享主线程上的 `/api/livez` 探针。
  4. 高频连续配置写入叠加触发多次全量策略编译/重载，放大主线程阻塞风险。

## 期望方向（非实现承诺）

- `GET /api/admin/audit` 强制默认 24h 时间窗与 31 天上限，解耦分页列表与重聚合统计（`includeSummary=1` + 30s TTL 缓存 + 只读 SQLite Worker + `withHeavyWorkPermit` 并发护栏与 `summaryDegraded` 降级）。
- `GET /api/admin/config-audit` 与 `/export.csv` 放开 `writeStatus` 过滤（默认 `committed`，支持 `failed`/`pending`/`rolled_back`/`all`）并输出脱敏 `errorReason`。
- 大规模源冷启动装载接入 `yield-slices.ts` 分片让出事件循环，保护 `/api/livez`。
- 高频配置写入触发的 `acl_policy_compile`/重载接入 `latest-coalescer` 防抖合并与 Worker 卸载。

## 非目标与边界

- 不重构底层 SQLite 审计表持久化 Schema，不改动 MCP 鉴权/ACL 语义，不新增导航或页面，不放开无界全表导出。
- 进程生命周期黑匣子与全局 HTTP 访问日志由姊妹需求 `REQ-0297` 承接。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 主 Spec：[lucy-20261222-req0296-admin-audit-guardrails-and-config-compile-relief-spec.md](../../specs/lucy-20261222-req0296-admin-audit-guardrails-and-config-compile-relief-spec.md)
- 配对 Plan：[lucy-20261222-req0296-admin-audit-guardrails-and-config-compile-relief-plan.md](../../plans/lucy-20261222-req0296-admin-audit-guardrails-and-config-compile-relief-plan.md)
- UAT 套件：[`UAT-SUITE-ADMIN-AUDIT-GUARDRAILS-COMPILE-RELIEF`](../../qa/uat/suites/admin-audit-guardrails-compile-relief/suite.md)
- S2 终审报告：[2026-12-22-req0296-req0297-s2-final-review.md](../../reviews/2026-12-22-req0296-req0297-s2-final-review.md)
