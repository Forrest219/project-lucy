# REQ-0300：语义发布状态落盘时序排查与角色测试停机排空/清理加固

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0300` |
| 类型 | `稳定性修复` |
| 优先级 | `P1`（`v0.44.0` 发版前 CI 门禁可信度加固；不入既有核心分母） |
| 阶段 | `S0`（草稿占位；待排查生产时序结论后决定是否升独立 Spec 或按工程门禁修复授权） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。未获开发授权前不得改运行代码 |

## 来源与背景

- 提出日期 / 来源：2026-12-22，源自 `v0.43.0` 升级打包前测试报告 `QA-043-5F570F31`（P1-01 语义发布状态测试不稳定、P1-02 定时 CI 角色测试清理临时目录 `ENOTEMPTY`）。
- 现象或痛点：
  1. `api.semantic-assets.publish.test.ts` 在 `5f570f31` 上出现“模拟 reindex 退出 2 却返回 `published`（L237）”与“校验拒绝返回 `404` 而非 `422`（L430）”；虽在 `290a6324` 三轮复跑 `17/17` 未复现，但 `semantic-assets.ts` 存在进程级模块状态 `publishLockHolder` 与异步状态落盘时序，需先排除生产代码竞态，再清理测试文件第 27 行未使用静态 `import { buildServer } from "../index"` 及异步 settle 缺失。
  2. 定时 CI 第 1 片角色测试删除临时目录报 `ENOTEMPTY`；仅在测试侧增加 `rm` 重试可能掩盖服务 `app.close()` 时后台审计/WAL 异步写入未排空的停机隐患，需先排查停机 drain 逻辑，再将测试重试清理作为兜底。

## 期望方向（非实现承诺）

- 按 `releaseId` 核查 `webui/server/semantic-assets.ts` 的 `validationId` 快照生命周期、`publishLockHolder` 状态隔离与 `reindex_failed` 落盘顺序，确认无生产竞态（若有则修复），并补齐状态机单测与测试隔离修复。
- 核查角色相关测试（`admin-roles.test.ts`、`split-wal-role-patch.test.ts`、`role-save-resilience.test.ts`、`req0294-role-save-and-reenable.test.ts`）对应的审计/WAL 后台写入是否在 `app.close()` 正确 flush/await，再抽取公共重试清理辅助函数兜底。

## 非目标与边界

- 不重构语义发布工作台 UI 或变更 `publish-coordinator.ts` 锁文件协议。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 配对 Spec / Plan：待排查生产时序后裁定
