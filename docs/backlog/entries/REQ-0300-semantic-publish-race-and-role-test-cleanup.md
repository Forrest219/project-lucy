# REQ-0300：语义发布状态落盘时序排查与角色测试停机排空/清理加固

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0300` |
| 类型 | `稳定性修复` |
| 优先级 | `P1`（`v0.44.0` 发版前 CI 门禁可信度加固；不入既有核心分母） |
| 阶段 | `S5`（2026-12-22 排查收口；以 Spec 头部「阶段」格为唯一事实源） |
| 目标环境 | Lucy Server 工程门禁（目标列车 `v0.44.1`，随版落地） |
| Spec | [语义发布状态落盘时序排查与角色测试停机排空/清理加固 Spec](../../specs/lucy-20261222-req0300-semantic-publish-race-and-role-test-cleanup-spec.md)（`v1.0`） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。本条实施授权来自 REQ-0299 S3 开发授权边界（2026-12-22 委托人明示「允许按本 Plan 修改服务端代理代码并同步排查 `REQ-0300`」）；仅改测试文件，未改任何运行代码 |

## 来源与背景

- 提出日期 / 来源：2026-12-22，源自 `v0.43.0` 升级打包前测试报告 `QA-043-5F570F31`（P1-01 语义发布状态测试不稳定、P1-02 定时 CI 角色测试清理临时目录 `ENOTEMPTY`）。
- 现象或痛点：
  1. `api.semantic-assets.publish.test.ts` 在 `5f570f31` 上出现“模拟 reindex 退出 2 却返回 `published`（L237）”与“校验拒绝返回 `404` 而非 `422`（L430）”；虽在 `290a6324` 三轮复跑 `17/17` 未复现，但 `semantic-assets.ts` 存在进程级模块状态 `publishLockHolder` 与异步状态落盘时序，需先排除生产代码竞态，再清理测试文件第 27 行未使用静态 `import { buildServer } from "../index"` 及异步 settle 缺失。
  2. 定时 CI 第 1 片角色测试删除临时目录报 `ENOTEMPTY`；仅在测试侧增加 `rm` 重试可能掩盖服务 `app.close()` 时后台审计/WAL 异步写入未排空的停机隐患，需先排查停机 drain 逻辑，再将测试重试清理作为兜底。

## 排查结论与处置（2026-12-22，S5 收口）

- **P1-01（生产无竞态）**：`publishLockHolder` 进程级模块状态在 `vi.resetModules()` ＋ 每用例动态加载 `buildFreshServer()` 的隔离下无跨用例泄漏；不稳定源自未使用的静态 `import { buildServer }` 残留与固定 `setTimeout(50)` 早于异步状态翻转。已删除静态 import、固定 sleep 改为 `waitForReleaseStatus()` 状态轮询。
- **P1-02（停机 drain 无缺陷）**：`ENOTEMPTY` 为测试进程异步写入与 `rm` 删除的竞态，服务 `app.close()` 无未排空后台审计/WAL 写入隐患。已在角色相关 4 个测试套件的全部临时目录 `rm` 增加 `maxRetries: 5, retryDelay: 50` 重试清理兜底。
- **出口**：加固合入 `main`（`bb7a0605`，PR #192），单测 81/81 PASS；纯工程门禁，无产品运行时改动，随 `v0.44.1` 发布落地。归档 Spec 见头部「Spec」行。

## 期望方向（非实现承诺）

- 按 `releaseId` 核查 `webui/server/semantic-assets.ts` 的 `validationId` 快照生命周期、`publishLockHolder` 状态隔离与 `reindex_failed` 落盘顺序，确认无生产竞态（若有则修复），并补齐状态机单测与测试隔离修复。
- 核查角色相关测试（`admin-roles.test.ts`、`split-wal-role-patch.test.ts`、`role-save-resilience.test.ts`、`req0294-role-save-and-reenable.test.ts`）对应的审计/WAL 后台写入是否在 `app.close()` 正确 flush/await，再抽取公共重试清理辅助函数兜底。

## 非目标与边界

- 不重构语义发布工作台 UI 或变更 `publish-coordinator.ts` 锁文件协议。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 归档 Spec：[lucy-20261222-req0300-semantic-publish-race-and-role-test-cleanup-spec.md](../../specs/lucy-20261222-req0300-semantic-publish-race-and-role-test-cleanup-spec.md)
- 随版落地：[v0.44.1 补丁范围](../../releases/v0.44.1-scope.md)
- 实施授权来源：REQ-0299 S3（[S2 确权记录](../../reviews/2026-12-22-req0299-s2-final-confirmation.md)）
