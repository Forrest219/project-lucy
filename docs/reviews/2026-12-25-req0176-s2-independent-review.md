# REQ-0176 配置助手 C1b 语义发布 MCP — S2 独立终审记录

| 字段 | 内容 |
|---|---|
| 评审日期 | 2026-12-25 |
| 评审对象 | [REQ-0176 Spec v0.3](../specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md) · [Plan v0.3](../plans/lucy-20261203-ops-config-assistant-semantic-publish-plan.md) · [Backlog Entry](../backlog/entries/REQ-0176-ops-config-assistant-semantic-publish.md) |
| 基线锚点 | `main @ 2a8feae9` (`webui/server/publish-coordinator.ts`, `webui/server/ops/control-plane.ts`, `webui/server/ops/ops-locks.ts`) · 对齐 `REQ-0182 v0.5 (S2)`、`REQ-0251 v0.2 (S2)`、`REQ-0262 v0.4 (S2)` |
| 评审结论 | **PASS WITH MINOR → READY（已全部收口至 v0.3 S2 终稿；S3 开发前置仍受 §3 硬门禁约束，未授予 S3 开发授权）** |
| 剩余 Major 阻塞 | 无（0 项） |

## 核对结论

1. **S2 文档冻结与 S3 开发前置清晰解耦**：明确 S2 终稿确权冻结接口合同、锁序纪律、幂等与安全护栏；同时完整保留 §3 S3 开发前置门槛（Wave B 实证、G31 门禁、D8 恢复闭环及有效 staged plan），前置未闭环前禁止进入 S3 实现。
2. **协调器锁序与 `main @ 2a8feae9` 锚点一致**：核对 `publish-coordinator.ts`（`PUBLISH_COORDINATOR_LOCK_REL = ".ktx-ui/semantic-publish.lock"`、`withPublishCoordinator` `AsyncLocalStorage` 可重入锁）与 `ops-locks.ts`（`withKtxYamlWriteLock → withDisplayWriteBarrier → withPublishCoordinator`、`PublishCoordinatorBusyError → ops_publish_window_busy`），合同约束与现行源码完全吻合。
3. **工具注册边界**：确认 `control-plane.ts` 现行注册 15 个 `lucy_ops_*` 工具且尚未注册 `lucy_ops_semantic_publish`，符合 S2 纯文档冻结状态。

## Minor 项收口记录

1. **禁止裸锁与逆序加锁**：Spec v0.3 显式禁止在 D8／恢复路径中脱离 `AsyncLocalStorage` 上下文裸调 `acquirePublishCoordinatorLock`，并禁止逆序获取写锁。
2. **双别名共用控制面护栏**：Spec v0.3 明确 `gov_semantic_publish` 与 `lucy_ops_semantic_publish` 别名必须共用同一套幂等键、D8 状态机、协调器锁与鉴权链路，禁止分叉实现。
3. **执行期 `duty_policy.digest` 二次校验**：Spec v0.3 要求 publish 执行期重验 `duty_policy.digest`，防止 plan→apply 窗口内策略漂移。
4. **禁止 S3 占位注册**：明确在 S3 前置闭环与正式授权前，禁止在 `control-plane.ts` 中预埋空壳／占位工具注册。
