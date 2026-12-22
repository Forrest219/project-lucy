# 语义发布状态落盘时序排查与角色测试停机排空/清理加固 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 工程门禁加固 Spec / v1.0，2026-12-22 |
| 需求 ID | [REQ-0300](../backlog/entries/REQ-0300-semantic-publish-race-and-role-test-cleanup.md)（P1，随 `v0.44.1` 发布落地） |
| 阶段 | S5 |
| 状态 | S5｜工程门禁加固已收口：排查确认生产语义发布状态机无时序竞态，测试不稳定源自测试侧模块状态残留与固定 sleep；测试隔离与清理加固已合入 `main`（`bb7a0605`，PR #192），单测出口 81/81 PASS；纯工程门禁，无产品运行时改动，随 `v0.44.1` 发布落地 |
| 日期 | 2026-12-22 |
| 实施授权来源 | REQ-0299 S3 开发授权边界（2026-12-22 委托人明示：「允许按本 Plan 修改服务端代理代码并同步排查 `REQ-0300`」）；本条为排查完成后的归档 Spec，不改运行代码 |
| 台账号 | 无 |
| Backlog | [REQ-0300 正文](../backlog/entries/REQ-0300-semantic-publish-race-and-role-test-cleanup.md) |
| 验收与出口 | 单测出口：`bb7a0605` 相关测试套件全量 81/81 PASS（2026-12-22）；纯工程门禁，无产品运行时改动，不挂 UAT 套件 |

## 1. 问题背景与排查结论

源自 `v0.43.0` 升级打包前测试报告 `QA-043-5F570F31`（P1-01、P1-02）：

1. **P1-01 语义发布状态测试不稳定**：`api.semantic-assets.publish.test.ts` 在 `5f570f31` 上曾出现「模拟 reindex 退出 2 却返回 `published`」与「校验拒绝返回 `404` 而非 `422`」；`290a6324` 三轮复跑 17/17 未复现。
   - **排查结论（生产无竞态）**：`semantic-assets.ts` 的 `publishLockHolder` 为进程级模块状态，在 `vi.resetModules()` ＋ 每用例动态 `import("../index")` 的 `buildFreshServer()` 隔离下不产生跨用例泄漏；release 状态翻转发生在事件循环异步 settle，固定 `setTimeout(50)` 在满载 CI runner 上可能早于翻转完成，导致断言读到旧状态（两类失败同源）。生产状态机按 `releaseId` 的 `validationId` 快照与 `reindex_failed` 落盘顺序无竞态，无需改生产代码。
2. **P1-02 角色测试临时目录删除 `ENOTEMPTY`**：定时 CI 第 1 片角色测试删除临时目录失败。
   - **排查结论（停机 drain 无缺陷）**：服务 `app.close()` 无未排空的审计/WAL 后台写入隐患；`ENOTEMPTY` 源自测试进程自身对临时目录的异步写入与 `rm` 删除的竞态，属测试侧清理时序问题。

## 2. 已落地的测试侧加固（`bb7a0605`，合入 `main`）

1. **语义发布测试隔离修复**（`api.semantic-assets.publish.test.ts`）：
   - 删除第 27 行未使用的静态 `import { buildServer } from "../index"`（模块状态残留源头），统一改用每用例动态加载的 `buildFreshServer()`；
   - 固定 `setTimeout(50)` 替换为 `waitForReleaseStatus()` 状态轮询（25ms 步长、5s 上限），以确定性等待替代定时猜测。
2. **角色相关测试清理兜底**：`admin-roles.test.ts`、`req0294-role-save-and-reenable.test.ts`、`role-save-resilience.test.ts`、`split-wal-role-patch.test.ts` 的全部临时目录 `rm` 增加 `maxRetries: 5, retryDelay: 50` 重试清理。

## 3. 核心流程（伪代码）

伪代码豁免：本条为纯测试侧工程门禁加固，不改变任何产品运行时代码路径，无核心流程可伪代码化。

## 4. 闭口层级

- 层级：功能合同
- 收口性质：纯工程门禁收口（仅测试侧加固，无产品运行时改动）
- 本条承诺：`QA-043-5F570F31` P1-01／P1-02 两类 CI 不稳定的根因完成排查定性（生产无竞态），测试隔离与清理加固合入 `main` 并以单测出口收口。
- 本条出口：`bb7a0605` 相关测试套件 81/81 PASS（2026-12-22）。
- 不在本条出口：任何产品运行时代码变更；语义发布工作台 UI 重构；`publish-coordinator.ts` 锁文件协议变更。
- 上线关系：随 `v0.44.1` 发布落地；本条收口不表示可上线。

## 4. 非目标与边界

- 不改任何产品运行时代码（含 `semantic-assets.ts` 生产路径与停机 drain 逻辑）。
- 不重构语义发布工作台 UI，不变更 `publish-coordinator.ts` 锁文件协议。
- 测试清理重试仅作兜底，不替代对未来真实停机排空缺陷的排查（若后续发现 `app.close()` 未排空后台写入，另立需求跟踪）。

## 5. 关联

- 常青需求池：[REQ-0300 正文](../backlog/entries/REQ-0300-semantic-publish-race-and-role-test-cleanup.md)
- 随版落地：[v0.44.1 补丁范围](../releases/v0.44.1-scope.md)
- 来源测试报告：`QA-043-5F570F31`（`v0.43.0` 升级打包前测试）
- 实施授权来源：REQ-0299 S3（[确权记录](../reviews/2026-12-22-req0299-s2-final-confirmation.md)）
