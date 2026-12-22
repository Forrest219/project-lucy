# 新建连接遇执行层重载 503 后策略补编译与滞后可观测 实施计划（Plan）

| 元数据 | 内容 |
| --- | --- |
| 文档类型 / 版本 | Plan / v0.1-draft |
| 需求 ID | `REQ-0302` |
| 阶段 | `S1｜`（草案；未终审、未获 S3 开发授权；**≠ 可开工；≠ 可上线**） |
| 目标版本 | `v0.44.1` |
| 配对 Spec | [REQ-0302 Spec](../specs/lucy-20261222-req0302-connection-create-policy-lag-after-reload-503-spec.md)（`v0.1-draft`） |
| 日期 | 2026-12-22 |

## 目标

在不改变 KTX MCP 执行层重载单飞保护的前提下，彻底消除 `POST /api/connections` 写盘后因重载单飞 `503` 跳过策略重编译导致的运行时策略滞后问题，并补齐清晰的 `503` 回执语义与 `/api/health` 内存态滞后观测。

## 开工前置

1. 本 Plan 与配对 Spec 完成 S2 独立审阅并获委托人终稿确权；
2. 委托人明示授予 `REQ-0302` 的 S3 开发授权；
3. 从最新 `origin/main` 切出短开发分支 `fix/req0302-connection-create-policy-lag`。

---

## 1. 实施波次与任务拆解

### Wave 1：策略滞后追踪原语与新建连接解耦（T1、T2）

#### T1：新增内存态 `policySync` 滞后追踪器
- **目标文件**：`webui/server/proxy/policy-compile-coalescer.ts`（或独立模块 `webui/server/proxy/policy-sync-state.ts` 并在 `acl.ts` 与 `index.ts` 引用）
- **改造内容**：
  - 维护单调 `diskWriteSeq`、`compiledWriteSeq`、`lastDiskWriteAt`、`lastCompiledPolicyVersion`、`lastCompileError`；
  - 在 `scheduleCoalescedPolicyCompile()` 执行前捕获 `capturedSeq = currentDiskWriteSeq()`，编译成功且 `capturedSeq >= diskWriteSeq` 时更新 `compiledWriteSeq = capturedSeq` 并清零 `lastCompileError`；编译失败记录脱敏错误摘要；
  - 导出纯内存只读快照函数 `readPolicySyncHealthSnapshot()` 及测试复位函数。
- **验证**：单测覆盖单次写盘→编译收敛、并发写盘乱序完成不误清 `lagging`、编译失败置位与下次成功自愈。

#### T2：`POST /api/connections` 解耦重载异常与合并策略编译 + 规范 503 信封
- **目标文件**：`webui/server/index.ts`（`POST /api/connections` 路由，`~2695–2765` 行）
- **改造内容**：
  - `if (!dryRun)` 写盘完成后立即调用 `markPolicyDiskWrite("connection_create")`；
  - 用 `try/catch` 包裹 `settleExecutionRuntime(projectRoot, digestBefore, body.id)`，捕获 `reloadError` 而不提前退出；
  - 随后统一执行 `await scheduleCoalescedPolicyCompile()`，捕获 `policyVersion` / `policyRuntimeAck` / `policyCompileError`；
  - 若存在 `reloadError`：设置 `Retry-After: 3` 并返回标准 `503 EXECUTION_RUNTIME_NOT_LOADED` 信封，携带 `detail: { connectionId, written: true, writtenFiles, policyCompiled, policyVersion, policyRuntimeAck, retryable: true, nextAction: "retry_reload_or_refresh", ...(policyCompileError ? { policyCompileError } : {}) }`；
  - 若无 `reloadError`：沿用既有 `200 OK` 响应结构。

### Wave 2：健康检查暴露与回归测试（T3、T4）

#### T3：`GET /api/health` 接入 `policySync`
- **目标文件**：`webui/server/index.ts`（`GET /api/health`，`~1490–1503` 行）
- **改造内容**：
  - 在 `GET /api/health` 返回体 `data` 中增量加入 `policySync: readPolicySyncHealthSnapshot()`（纯内存读取，不影响探针延迟）。

#### T4：单测与隔离 Docker `lean` 回归验证
- **新增单测**：`webui/server/__tests__/req0302-connection-create-policy-lag.test.ts`，覆盖 `SC-01`–`SC-06`（单次重载 503 补编译、100ms×5 并发突发收敛、编译同时失败诚实披露与自愈、400/409 未落盘不污染 `policySync`、`/api/health` 字段校验）。
- **回归单测**：`api.create-connection.test.ts`、`policy-compile-coalescer.test.ts`、`ktx-mcp-reload.test.ts`。
- **UAT 回归**：复跑 `REQ-0296` `AAGC-07`（100ms 间隔连续 5 次新建连接），确认运行时策略与磁盘 5 个连接完全一致、`/api/health.data.policySync.lagging === false` 且 `/api/livez` 无阻塞。

---

## 2. 测试矩阵

| 用例 / 套件 | 对应 SC | 验证环境 |
| --- | --- | --- |
| `req0302-connection-create-policy-lag.test.ts` | SC-01, SC-02, SC-03, SC-04, SC-05, SC-06 | Vitest 单测 |
| `api.create-connection.test.ts` + `policy-compile-coalescer.test.ts` | SC-02, SC-06 | Vitest 回归 |
| 隔离 Docker `lean` `AAGC-07` 并发新建复测 | SC-02, SC-03 | Docker `lean` |

## 3. 回滚与降级方案

- 本改动仅涉及 `POST /api/connections` 异常控制流与纯内存观测字段，不修改任何持久化 Schema、文件格式或外部契约；如需回滚，直接 revert 该 PR 即可零数据风险回退。

## 完成定义

- `SC-01`–`SC-06` 全部单测与回归测试通过，`npx tsc --noEmit` 退出码为 0；
- 隔离 Docker `lean` 复测 `AAGC-07` 通过并落盘证据；
- 更新 `docs/backlog/README.md`、`docs/releases/v0.44.1-scope.md` 与错题本状态。
