# REQ-0295（`LUCY-040`／P-01 + P-03）：described-only 结算清门禁与 MCP 重载 unsupported 回退

- 编号：`REQ-0295`
- 外部/内部跟踪号：`LUCY-040`（P-01）；P-03 同步纳入
- 来源：2026-12-21 FDE 异常报告（`20261221-zhangxingchen-语义装载门禁与产品缺口复盘`）
- 类别：缺陷修复／运行时可靠性
- 优先级：P1（Track A 最小修复；承接现场 P0 门禁滞留阻塞与管理端重载假不支持症状；不入既有核心分母）
- 阶段：`S5｜`（最小修复、审阅整改、单测与 2026-12-21 隔离 Docker `lean` Day-0 UAT 已完成并落盘，见 [S5 收口记录](../../reviews/2026-12-21-req0295-s5-closure-record.md) 与 [UAT 跑次](../../qa/uat/suites/req0295-lucy040-gate-clear-reload-fallback/runs/2026-12-21-mcode-req0295-lean-docker/report.md)）
- 目标版本：`v0.44.0`
- 关联：`REQ-0292`（`LUCY-031`，S4，PR #173）、`REQ-0149`（S5）、[UAT 套件](../../qa/uat/suites/req0295-lucy040-gate-clear-reload-fallback/suite.md)（`UAT-SUITE-REQ0295-LUCY040-GATE-CLEAR-RELOAD-FALLBACK`，`mip local`）

## 背景与现场证据

2026-12-21 现网实例（`http://10.69.95.109:8276` 管理端、`http://10.69.95.109:8277/mcp` MCP 端，运行版本 Lucy `0.40.0`、`gitSha=29b418375ef5bb3dc38951b5378b6710ad9742ce`、`KTX 0.16.0`）累计产生 **81 次 `semantic_execution_stale` 拒绝**，影响 4 个账号（`zhangxingchen1` 42、`lianghuapeng` 34、`lucy-admin` 3、`wangyanping1` 2）。业务侧修复已处理 25/30 张存量表，但以下两处产品侧缺口导致恢复路径无法自愈：

1. **P-01（`LUCY-040`）：仅 `described` 变更结算成功后未清除 `semantic_execution_stale` 门禁**
   - 结算审计 `config-audit-settlement-20261221.json` 显示：
     - `id: 2534`（`2026-12-09T13:22:32.831Z`）：失败，`changedSourceCount: 15`
     - `id: 2747`（`2026-12-21T07:59:42.844Z`）：失败，`changedSourceCount: 10`
     - `id: 2751`（`2026-12-21T08:14:24.238Z`）：**confirmed**，`changedSourceCount: 0`，`describedSourceCount: 1` —— 未清除 `ods_cost` 的 stale 门禁
     - `id: 2754`（`2026-12-21T09:55:11.352Z`）：重试 confirmed，`changedSourceCount: 10`
     - `id: 2783`（`2026-12-21T10:07:13.391Z`）：重试 confirmed，`changedSourceCount: 15`
   - 根因：`webui/server/semantic-execution-settle.ts` 中 `try` 阶段已对 `settleKeys = [...input.changed, ...input.described]` 执行独立 overlay 与 readback 校验，但 `finally` 中 `status === "confirmed"` 分支仅调用 `clearSemanticExecutionStale(projectRoot, [...gateSources])`，其中 `gateSources` 仅包含 `input.changed`。

2. **P-03：`POST /api/admin/mcp-runtime/reload` 在 `reloadStatus === "unsupported"` 时未回退到 KTX MCP 热重载**
   - 当主重载回调返回 `reloadStatus: "unsupported"` 时，管理端接口直接透传 unsupported，未尝试复用 `reloadKtxMcpExecutionRuntime(projectRoot, { deadlineAt, connectionId })` 完成重载与状态映射。

## 最小修复方案

1. **P-01（`webui/server/semantic-execution-settle.ts`）**
   - 仅将 `status === "confirmed"` 分支的清门禁参数改为 `[...new Set([...input.changed, ...input.described])]`。
   - 保持失败分支（`armSemanticExecutionStale`）继续只使用 `gateSources`（fail-closed），不扩大失败锁面。

2. **P-03（`webui/server/admin/mcp-runtime.ts` + `webui/server/admin/mcp-runtime-reload.ts`）**
   - 在 `McpRuntimeDependencies` 增加可选注入 `reloadKtxMcpExecutionRuntime`，并从 `mcp-runtime-reload.ts` 导出 `persistReloadState`。
   - 当 `reloadExecutionRuntime` 返回 `reloadStatus === "unsupported"` 时：
     - 先补齐非空 `requestId`（`result.requestId || cli-<uuid>`）并在重载前读取 `requestedDigest`（`result.requestedDigest || readKtxYamlDigest(projectRoot)`），避免空摘要导致 REQ-0149 D3 `triggerSemanticExecutionLinkage` 静默跳过。
     - 调用 `reloadKtxMcpExecutionRuntime(projectRoot, { ...(connectionId ? { connectionId } : {}), deadlineAt: Date.now() + 60_000 })`，外层 `try/catch` 兜底将异常转为可审计的 `failed` 响应。
     - `reloaded` / `started` → 复读 `actualDigest`，仅当与 `requestedDigest` 一致时映射为 `reloadStatus: "succeeded"`、`configVerification: "verified"`、`mcpReachable: "reachable"` 并持久化 `ktx-reload.state.json`（`activation: "current"`）；若期间磁盘配置变更则诚实报 `unverified` 与 `activation: "reload_required"`。
     - `skipped` → 保持 `reloadStatus: "unsupported"` 并透传 `detail` 与计时。
     - `failed` → 映射为 `reloadStatus: "failed"`、`configVerification: "unverified"`，持久化失败状态并透传 `detail`。
   - 统一将 `effectiveResult` 传给 `recordReloadAudit`、`triggerSemanticExecutionLinkage` 和响应体。

## 验收与后续步骤

- 单测覆盖（5/5 PASS + `tsc --noEmit` exit 0）：
  - `semantic-execution-settle-spx05.test.ts`：`changed: []`、`described: [source]` 结算 `confirmed` 时清除既有 stale 门禁且不误清无关 stale 源；结算失败时维持门禁不清除。
  - `mcp-runtime-reload.test.ts`：`reloadExecutionRuntime` 返回真实空 `requestId`/`requestedDigest` 的 `unsupported` 时，fallback 返回 `reloaded` 补齐摘要/ID、映射为 `succeeded`/`verified` 并持久化 `GET /api/admin/mcp-runtime/status` 状态；返回 `failed` 或抛异常时映射为 `failed`/`unverified` 并落审计与失败状态；返回 `skipped` 时保持 `unsupported` 并落审计。
- 审阅记录：[2026-12-21 审阅与 S4.1 推进记录](../../reviews/2026-12-21-req0295-review-and-s4-handoff.md)。
- Day-0 UAT（2026-12-21 已完成）：隔离 Docker `lean` 栈 `lucy-req0295-uat`（镜像 `project-lucy:req0295-uat`，`gitDirty=true`）真实管理 HTTP API＋纯 MCP 实跑 R0、U-01～U-05 全 PASS；跑次报告 [report.md](../../qa/uat/suites/req0295-lucy040-gate-clear-reload-fallback/runs/2026-12-21-mcode-req0295-lean-docker/report.md)，`docs/qa/uat/INDEX.md` 已登记 **PASS**，收口见 [S5 收口记录](../../reviews/2026-12-21-req0295-s5-closure-record.md)。
- 后续（S5 之后，不改变本项 S5 判定）：合入 `v0.44.0` 后以干净提交重建候选镜像复核（当前镜像 `gitDirty=true`，Finding F-01）；同步闭环 `REQ-0292` P0-2 `sn` live SQL Server smoke（不在本项证据内）。≠ 可上线；≠ 替代 Release Gate。
