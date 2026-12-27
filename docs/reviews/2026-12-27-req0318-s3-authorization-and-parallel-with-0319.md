# REQ-0318 S3 开发授权与 REQ-0319 并行设计裁定记录

| 元数据 | 内容 |
| --- | --- |
| 文档名称 | REQ-0318 S3 开发授权与 REQ-0319 并行设计裁定记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-27 |
| 撰写人 | Codex（KSXC） |
| 委托人 | 张星尘（zhangxingchen） |
| 基于材料 | `REQ-0318` Spec v1.0 / Plan v1.0（[S2 独立终审](2026-12-25-req0316-0319-0318-s2-final-review.md)，READY）；`REQ-0319` Spec/Plan v1.1（2026-12-27 S3）；`REQ-0316`/`REQ-0317` 收口状态；`main @ 2c4fedb8d` 源码核对 |
| 适用范围 | `REQ-0318` S3 开发授权登记、`REQ-0318` 与 `REQ-0319` 并行开发、合入与 UAT 顺序约束 |
| 输出位置 | `docs/reviews/2026-12-27-req0318-s3-authorization-and-parallel-with-0319.md` |

## 1. 授权记录

- 2026-12-27，委托人 zhangxingchen 明示「确权 318」并确认第 ① 项，按仓库口径记录为：**授予 `REQ-0318` S3 开发授权**（允许按 Spec v1.1 / Plan v1.1 修改运行代码并做本地隔离 Docker 收口），同时**允许改写 Plan 开工前置**：`REQ-0319` 稳定收口不再阻塞 `REQ-0318` 开发，改为与 `REQ-0319` 并行，`REQ-0318` 实栈 UAT 排在 `REQ-0319` 并入镜像之后。
- 授权范围仅限 `REQ-0318` 闭口层级（大明细异步导出、HTTP 响应协商压缩、令牌级双泳道并发隔离），不包含正式发布、客户交付、导航 IA 变更；`S3 ≠ UAT PASS ≠ 可上线`。
- 关联 S2 终审：[REQ-0316/0319/0318 S2 独立终审与 REQ-0317 协同评审记录](2026-12-25-req0316-0319-0318-s2-final-review.md)。

## 2. 318 与 319 设计对比与并行裁定

| 维度 | `REQ-0319` | `REQ-0318` | 裁定 |
| --- | --- | --- | --- |
| 故障域 | 配置热重载/排空 `503`、SSE 断流、`404` 会话风暴 | 大明细同步返回、大载荷传输、批量跑数抢占并发槽位 | 正交 |
| 错误语义 | 仅 `503`（`EXECUTION_RUNTIME_RELOADING` / `SERVICE_DRAINING`），带 `Retry-After` | 仅 `429 CONCURRENCY_LIMIT_EXCEEDED`，带 `Retry-After` 与 `lane` | 严格分离 |
| 作用层级 | `/mcp` 准入缓冲、SSE 排空、配置写入口去抖合批、启动孤儿执行态、会话自愈 | HTTP 响应压缩、令牌级双泳道限流、异步导出任务/TTL/配额 | 分层 |
| 已有共享件 | `unavailable-retry-after.ts`（503 专用）、`reload-coordinator.ts`、`mcp-session-resilience.ts`、`orphan-execution-reconcile.ts` | 复用 `REQ-0316` `onResponseCleanup`；429 使用独立实现 | 318 不改 319 模块 |
| 热点文件 | `mcp-proxy.ts`（503/会话分支）、`mcp-process-work.ts`、`index.ts`（`settleExecutionRuntime`）等 | `index.ts`（压缩注册/导出路由）、`mcp-proxy.ts`（工具面/限流）等 | 同文件不同区域，需写者顺序 |

**裁定：可以并行（有条件）。** 约束如下：

1. **写者隔离**：`REQ-0318` 不修改 `reload-coordinator.ts`、`unavailable-retry-after.ts` 的 503 合同/常量、`mcp-session-resilience.ts`、`orphan-execution-reconcile.ts`、`mcp-process-work.ts` 的 `ReloadAdmissionQueue` 及 `mcp-proxy.ts` 的 503/会话分支；429 独立实现，最多复用纯时间计算函数。
2. **判定顺序**：重载准入/`503`（`REQ-0319`）先于并发泳道/`429`（`REQ-0318`），禁止语义互串。
3. **启动孤儿边界**：`REQ-0319` 只收敛 `semantic-batch-tasks`；`REQ-0318` 只管导出任务临时文件/TTL/配额，互不读写。
4. **合入顺序**：`REQ-0319` 收口/先合 → `REQ-0318` rebase 到最新 `main` 后合；共享台账（`INDEX.md`、`e2e-ledger.md` 等）的行改动最后 rebase。
5. **验收顺序**：`REQ-0318` 纯模块/单测可先做；`UAT-0318-R0` 与 `fixtures.md` 明确要求实栈镜像已合入 `REQ-0316` 与 `REQ-0319`，实栈 UAT 须排在 `REQ-0319` 并入镜像之后。

## 3. 同步镜像

- `docs/specs/lucy-20261225-req0318-async-detail-export-and-concurrency-isolation-spec.md`（v1.0 → v1.1，S2 → S3，补并行边界）
- `docs/plans/lucy-20261225-req0318-async-detail-export-and-concurrency-isolation-plan.md`（v1.0 → v1.1，S3，改写开工前置与风险）
- `docs/backlog/entries/REQ-0318-async-detail-export-and-concurrency-isolation.md`、`docs/backlog/README.md`、`docs/governance/e2e-ledger.md`、`docs/qa/uat/INDEX.md`、`docs/qa/uat/suites/req0318-async-detail-export/suite.md`
- `docs/README.md`、`docs/plans/README.md`、`docs/roadmap/README.md`、`docs/roadmap/lucy-20261225-field-gap-remediation-program.md`
