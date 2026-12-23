# 新建连接遇执行层重载 503 后策略补编译与滞后可观测 实施计划（Plan）

| 元数据 | 内容 |
| --- | --- |
| 文档类型 / 版本 | Plan / v1.0 |
| 稳定 ID | `REQ-0302` |
| 阶段 | S5 |
| 日期 | 2026-12-22 |
| 架构对齐 | 治理面 §3 |
| 状态 | S5｜v1.0 功能合同已收口（2026-12-23，测试台 **PASS WITH GAP**，[跑次](../qa/uat/suites/req0302-connection-create-policy-sync/runs/2026-12-23-req0302-lean-day0/report.md)，[收口记录](../reviews/2026-12-23-req0302-s5-closure-record.md)；配对 Spec [v1.0](../specs/lucy-20261222-req0302-connection-create-policy-lag-after-reload-503-spec.md)）；代码已合入 `main`（PR #198）；≠ 可上线 |
| 授权边界 | 2026-12-22 委托人明示批准优化定稿并授予 S3 开发授权，授权范围为本 Plan T1–T4（从最新 `origin/main` 切短分支 `fix/req0302-connection-create-policy-lag`）；禁止修改 `ktx-mcp-reload.ts` / `mcp-process-work.ts` 单飞锁语义，禁止将重载失败伪装为 HTTP 200；≠ 可上线 |
| 验收 | Spec `SC-01`–`SC-06`（重载 503 后补编译、100ms×5 突发并发收敛与防抖窗口竞态不卡死、503 回执语义与异常区分、编译失败/降级诚实披露与自愈、400/409 未落盘不污染、200 路径兼容与 `/api/health` 纯内存只读）；Vitest 回归 + 隔离 Docker `lean` Day-0 复测 `AAGC-07` |
| 主 Spec | [REQ-0302 Spec](../specs/lucy-20261222-req0302-connection-create-policy-lag-after-reload-503-spec.md) |
| 关联 | [REQ-0302 正文](../backlog/entries/REQ-0302-connection-create-policy-lag-after-reload-503.md) · [S2 终审报告](../reviews/2026-12-22-req0301-req0302-s2-final-review.md) · [v0.44.1 补丁范围](../releases/v0.44.1-scope.md) · 关联错题本 [2026-12-22](../lessons/2026-12-22-v043-upgrade-semantic-api-503-event-loop-and-reload.md) |

## 目标

在不改变 KTX MCP 执行层重载单飞保护的前提下，彻底消除 `POST /api/connections` 写盘后因重载单飞 `503` 跳过策略重编译导致的运行时策略滞后问题，补齐准确的「防抖后、读盘前」滞后序号追踪、清晰的 `503` 回执语义与 `/api/health` 纯内存滞后观测。

## 开工前置

1. **S1 → S2 评审与终稿确权（已完成）**：2026-12-22 完成独立评审并闭环全部形态与技术阻断项（[S2 终审报告](../reviews/2026-12-22-req0301-req0302-s2-final-review.md)）。
2. **S3 开发授权（已获得）**：2026-12-22 委托人明示批准定稿并推进至 S3，授权范围为本 Plan T1–T4。
3. **开发分支**：从最新 `origin/main` 切出短开发分支 `fix/req0302-connection-create-policy-lag`。
4. **夹具档与复用**：最低充分夹具档为 `lean`（复用已有 named volume，小批量自建 5 条临时连接；水位定义见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)），不无故抬升至 `scale`/`target-10k`。

---

## 1. 实施波次与任务拆解

### Wave 1：策略滞后追踪原语与新建连接解耦（T1、T2）

#### T1：新增纯内存 `policySync` 滞后追踪器并接入合并器内部
- **目标文件**：
  - 新增 `webui/server/proxy/policy-sync-state.ts`
  - 修改 `webui/server/proxy/policy-compile-coalescer.ts` 与 `webui/server/proxy/acl.ts`
- **改造内容**：
  - 维护单调 `diskWriteSeq`、`compiledWriteSeq`、`lastDiskWriteAt`、`lastCompiledPolicyVersion`、`lastCompileFailed`、`lastCompileError`；
  - 在 `createPolicyCompileCoalescer` 内部 **300ms 防抖窗口结束之后、`compileFn()` 开始读盘之前** 捕获 `capturedSeq = currentPolicyDiskWriteSeq()`；
  - 编译成功且 `policyRuntimeAck === true` 时推进 `compiledWriteSeq = Math.max(compiledWriteSeq, capturedSeq)` 并清零 `lastCompileFailed`/`lastCompileError`；编译降级（`policyRuntimeAck === false`）或抛错时置位 `lastCompileFailed = true` 并记录脱敏摘要；
  - `lagging` 统一派生自 `(compiledWriteSeq < diskWriteSeq) || lastCompileFailed`；
  - 导出纯内存只读快照 `readPolicySyncHealthSnapshot()`（含 `scope: "connection_create_and_coalesced_compile"`）及测试复位函数。
- **验证**：单测覆盖单次写盘→编译收敛、300ms 防抖窗口内并发写盘不导致 `lagging` 卡死、编译期间新写盘保持 `lagging: true` 直到尾随编译完成、编译失败/降级置位与下次成功自愈。

#### T2：`POST /api/connections` 解耦重载异常与合并策略编译 + 规范 503 信封
- **目标文件**：`webui/server/index.ts`（`POST /api/connections` 路由，`~2695–2775` 行）
- **改造内容**：
  - `if (!dryRun)` 写盘完成后立即调用 `markPolicyDiskWrite("connection_create")`，并提取脱敏后的相对路径数组 `writtenFilePaths`；
  - 用 `try/catch` 包裹 `settleExecutionRuntime(projectRoot, digestBefore, body.id)`，仅将 `statusCode === 503 || code === "EXECUTION_RUNTIME_NOT_LOADED"` 归为 `reloadError`，其余异常记为 `unexpectedError`；
  - 无论 `reloadError` / `unexpectedError` 是否存在，统一执行 `await scheduleCoalescedPolicyCompile()`，捕获 `policyCompiled` / `policyVersion` / `policyRuntimeAck` / `policyCompileError`；
  - 若 `unexpectedError` 非空，原样抛出（不伪装为 `EXECUTION_RUNTIME_NOT_LOADED`）；
  - 若 `reloadError` 非空，设置 `Retry-After: 3` 并返回标准 `503 EXECUTION_RUNTIME_NOT_LOADED` 信封（含 `detail: { connectionId, written: true, writtenFiles, policyCompiled, policyVersion, policyRuntimeAck, retryable: true, nextAction: "retry_reload_or_refresh", reloadHint, ...(policyCompileError ? { policyCompileError } : {}) }`）；
  - 若无错误，完全沿用既有 `200 OK` 响应结构。

### Wave 2：健康检查暴露与分层验证（T3、T4）

#### T3：`GET /api/health` 接入 `policySync`
- **目标文件**：`webui/server/index.ts`（`GET /api/health`，`~1490–1503` 行）
- **改造内容**：
  - 在 `GET /api/health` 返回体 `data` 中增量加入 `policySync: readPolicySyncHealthSnapshot()`（纯内存读取，零磁盘 I/O，不影响探针延迟）。

#### T4：单测与隔离 Docker `lean` Day-0 回归验证
- **新增单测**：`webui/server/__tests__/req0302-connection-create-policy-lag.test.ts`，覆盖 `SC-01`–`SC-06`。
- **回归单测**：`api.create-connection.test.ts`、`policy-compile-coalescer.test.ts`、`ktx-mcp-reload.test.ts`。
- **第一梯队 Day-0 回归（隔离 Docker `lean` 复用卷，约 5 分钟）**：复跑 `REQ-0296` `AAGC-07`（100ms 间隔连续 5 次新建连接），核实：
  1. 5 个连接全部落盘 `ktx.yaml`，合并编译结束后运行时策略覆盖全部 5 个连接；
  2. 命中单飞 503 的响应符合 `SC-03` 信封（`written: true`、`policyCompiled: true`、中文提示与 `Retry-After`）；
  3. `/api/health.data.policySync.lagging === false` 且 `/api/livez` 无阻塞。

---

## 验收

| 用例 / 套件 | 对应 SC | 验证环境与梯队 |
| --- | --- | --- |
| `req0302-connection-create-policy-lag.test.ts` | SC-01, SC-02, SC-03, SC-04, SC-05, SC-06 | Vitest 单测（本机 + CI） |
| `api.create-connection.test.ts` + `policy-compile-coalescer.test.ts` + `ktx-mcp-reload.test.ts` | SC-02, SC-06 | Vitest 回归（本机 + CI） |
| 隔离 Docker `lean` `AAGC-07` 并发新建复测 | SC-02, SC-03, SC-06 | Docker `lean`（复用卷，Day-0 第一梯队） |

## 浏览器验证

不适用：本需求豁免交互合同，仅涉及后端 `POST /api/connections` 错误控制流与 `GET /api/health` 纯内存观测字段，不改变用户可见 WebUI 表面。

## 风险

| 风险 | 缓解与回滚 |
| --- | --- |
| 防抖窗口内并发写盘与序号推进竞态 | 强制在防抖后、读盘前捕获 `capturedSeq`，并写专项竞态单测锁死（T1）。 |
| 非重载异常被误包装成 503 | 仅匹配 `statusCode === 503 \|\| code === "EXECUTION_RUNTIME_NOT_LOADED"`，其余异常补编译后原样抛出（T2）。 |
| 回滚需求 | 本改动不修改持久化 Schema、文件格式或外部成功契约；如需紧急回退，直接 revert 该 PR 即可零数据风险回退。 |

## 完成定义

- `SC-01`–`SC-06` 全部单测与回归测试通过，`npx tsc --noEmit` 退出码为 0；
- 隔离 Docker `lean` Day-0 复测 `AAGC-07` 通过并落盘证据；
- 同步更新 `docs/backlog/README.md`、`docs/releases/v0.44.1-scope.md` 与错题本状态。
