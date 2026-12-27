# REQ-0294：角色保存超时语义澄清与停用 Agent 行策略预览放行

## 元信息

| 字段 | 值 |
| --- | --- |
| 稳定 ID | `REQ-0294` |
| 类型 | 缺陷治理 + 能力补齐（双轨） |
| 优先级 | `P0`（Track B 角色保存误报写锁）/ `P1`（Track A 停用 Agent 阻断行策略预览） |
| 阶段 | `S2` |
| 来源 | 现场故障取证 `20261221-huapeng-孤儿写锁/salesops_internet角色权限调整-运维工单.md`（台账 `LUCY-038`、`LUCY-039`） |
| 目标环境 | Lucy Server / WebUI（目标列车 `v0.44.0`；回溯现场 `0.40.0`） |
| Spec | [角色保存超时语义澄清与停用 Agent 行策略预览放行 Spec](../../specs/lucy-20261221-req0294-role-save-timeout-clarity-and-disabled-agent-preview-spec.md)（`v1.0`） |
| Plan | [角色保存超时语义澄清与停用 Agent 行策略预览放行 Plan](../../plans/lucy-20261221-req0294-role-save-timeout-clarity-and-disabled-agent-preview-plan.md)（`v1.0`） |
| UAT 套件 | [`UAT-SUITE-ROLE-SAVE-DISABLED-AGENT-PREVIEW`](../../qa/uat/suites/role-save-disabled-agent-preview/suite.md) |
| 审阅记录 | [R1](../../reviews/2026-12-21-req0294-adversarial-review-r1.md) · [R2](../../reviews/2026-12-21-req0294-adversarial-review-r2.md) · [R3](../../reviews/2026-12-21-req0294-adversarial-review-r3.md) · [S2 独立终审](../../reviews/2026-12-21-req0294-s2-final-review.md) |

## 来源与背景

2026-12-21 现场运维对角色 `salesops_internet`（原 22 张表收口至 13 张 `scoped` 表，关联 11 个 Agent）执行权限收口时，连续触发两类互相叠加的阻断：

1. **Track B（`LUCY-038`，P0）**：提交带 `tableSelectors` 的角色保存请求时，后端持续返回 `409 ACCESS_WRITE_BUSY`，`detail: { admitted: false, retryAfterSeconds: 5, holder: null }`，前端提示「当前有配置正在保存，你的修改已保留。」，且等待超过 60 秒仍无法恢复；但仅修改角色 `description`（不携带 `tableSelectors`）可立即保存成功。现场因此误判为“孤儿写锁”并被迫暂停变更。
2. **Track A（`LUCY-039`，P1）**：对包含 `scoped` 行策略变更的角色发起 `POST /api/admin/roles/preview-row-policy` 预检时，只要该角色绑定的 11 个 Agent 中存在 `enabled: false` 的停用 Agent，预检即在首张表 `kc-starrocks/ods/ods_uss_quotation_approval_dtl` 触发 `ROW_POLICY_PREVIEW_FAILED`（`reason: "agent_disabled"`），直接阻断 `confirmation` 令牌签发，导致管理员无法完成高影响变更确认。

## 现状事实（源码实证）

### A. 既有代码与行为事实（直接读源码确认）

- **Track B 根因（自准备超时被误映射为并发写锁忙）**：
  - `webui/server/runtime/authorization-write-liveness.ts:20` 定义固定预算 `CANDIDATE_WAIT_BUDGET_MS = 15_000`；`reserveCandidateTicket` / `storeCandidate` / `allowCandidateRebuild` 在超限或拒绝时调用 `accessWriteBusyRefusal(null)`。
  - `webui/server/admin/access-roles-agent-concurrent-edit.ts`（`resolveEditAdmission`、`runRolesAgentMutationRequest`）在锁外先签发候选票据并设定 `deadlineAt = nowMs + 15_000`，再执行 `prepareAccessCandidateOutsideLock(...)`（`webui/server/proxy/acl.ts:5550`，包含 `loadSourceMap({ fresh: true })` 与 `compileRoleFromArguments`）。
  - 当大角色（多表 + 多 Agent）的锁外准备耗时 `>= 15_000ms` 时，进入 `withPublishCoordinator`（`webui/server/publish-coordinator.ts:571-573, 642-644`）瞬间命中 `performance.now() >= options.deadlineAt` 并抛出 `PublishCoordinatorBusyError(lock, kind)`，此时并无其他持锁者，`lock` 为 `null`。
  - `runRolesAgentPublishWindow`（`access-roles-agent-concurrent-edit.ts:385-387`）将所有 `PublishCoordinatorBusyError` 无差别映射为 `409 ACCESS_WRITE_BUSY`（`holder: null`）；前端 `webui/src/lib/rolesAgentAccessWrite.ts:52,124,131` 进而一律展示「当前有配置正在保存，你的修改已保留。」，彻底掩盖了“自身锁外准备超时”的真实原因。
- **Track A 根因（行策略预检对停用 Agent 一刀切 fail-closed）**：
  - `webui/server/proxy/acl.ts:4065, 5933` 中 `if (!agent.enabled) return { ok: false, reason: "agent_disabled" };` 属于运行态强安全红线。
  - `webui/server/proxy/row-policy-preview.ts:1738-1756` 的 `traverseSessionTables` 遍历 `usersWithRoles` 时未区分 `agent.enabled === false`，直接调用 `resolveAgentOnce` → `resolvePreviewAgentFinalRows`，遇到 `!resolved.ok` 即写入 `tableOutcome.error = { code: "ROW_POLICY_PREVIEW_FAILED", message: resolved.reason, reason: resolved.reason }`，中断预检并拒绝签发 `confirmation`。
  - `webui/server/__tests__/row-policy-preview.test.ts:1160-1189` 当前显式固化了“停用 Agent 导致预检失败且不签发 `confirmation`”的旧契约。

### B. 现存前置能力

- `REQ-0143`（S4，v0.45.0）与 `REQ-0266`（S4.1，PR #160）已建立锁外候选准备、短临界区发布协调与并发编辑准入框架，以及 `ACCESS_WRITE_PREPARATION_LIMIT`（内存上限）错误码，但未覆盖“锁外准备耗时超预算”与“真实持锁竞争”的语义拆解，也未解决停用 Agent 阻断行策略预览的问题。

### C. 约束与安全红线

- **运行态零退让**：跳过停用 Agent **仅限**角色行策略预览/确认签发链路（`row-policy-preview.ts`）；运行态 MCP/ACL 鉴权（`acl.ts:2955, 4065, 5933, 6105, 6648` 及 `mcp-disabled-agent-all-methods.test.ts`、`mcp-admission-all-methods.test.ts`、`req0200-auth-guard-order.test.ts`）必须维持严格 fail-closed（`agent_disabled`）。
- **重新启用强制复核**：任何曾因停用而被预检跳过的 Agent，在管理员执行“重新启用（`enabled: false -> true`）”时，必须基于最新角色/行策略重新校验合规性，存在冲突或失效配置时拒绝启用并给出明确原因。

## 期望方向

1. **Track A（停用 Agent 行策略预览放行 + 透明披露 + 重启复核）**：
   - 在 `collectAffectedGrantTables` 与 `computeCompleteImpact` 源头排除 `enabled: false` 的停用 Agent（防幽灵影响表膨胀并对齐 `confirmation.affectedAgentIds`），仅对活跃 Agent 计算影响面并决定 `confirmation` 签发；在 `display` / `confirmationOnly` / `requestedOnly` 三模式下通过 `disabledSkippedCount` 与 `disabledSkippedAgents` 完整披露跳过明细，前端预检弹层明确展示。
   - `PATCH /api/admin/agents/:userId` 重新启用停用 Agent（含纯 `{ enabled: true }` 切换）时，锁外复用 `previewWrittenAgent` 预检并在锁内 `commitAgentPatch` 基于 `freshConfig` 复核，不合规时返回 `409 AGENT_REENABLE_ROW_POLICY_BLOCKED`，禁止“带病复活”。
2. **Track B（锁外准备超时与真实写锁忙彻底解耦）**：
   - 解耦 AsyncLocalStorage 锁外准备预算（默认 45s，覆盖 Legacy 与 WAL `handleWalRolePatch` 双路径，支持协作中止与票据滞后释放）与发布锁等待预算（15s）；锁外准备超时返回标准信封 `504 ACCESS_WRITE_PREPARATION_TIMEOUT`（含 `detail: { phase, elapsedMs, budgetMs, retryable: true, holder: null }`、`Retry-After`、`Cache-Control: no-store`，不新增 `X-Lucy-*` 自定义头）。
   - `409 ACCESS_WRITE_BUSY` 规范化 4 类 `detail.reason`：`lock_held`（返回非空脱敏 `PublicBusyHolder` `{ kind, acquiredAt, phase?, lockAgeMs? }`，严守 `REQ-0143` 不向浏览器暴露 `operationId`/`pid`）、`connection_fence_busy`（`{ kind: "connection_capability_fence", acquiredAt }`）、`admission_capacity_exhausted`（`holder: null`）、`candidate_rebuild_exhausted`（`holder: null`）。
   - 前端补齐 `apiClient.ts` 非 JSON `504` 兜底与 `rolesAgentAccessWrite.ts` 分级中文提示（禁止静默自动重试），并完整保留用户未保存表单草稿。

## 非目标与边界

- 不修改发布锁底层文件锁协议（`publish-coordinator.ts` 原子锁机制与租约回收策略保持不变，仅补充原因区分与只读诊断透出）。
- 不新增独立导航菜单或运维排障专页（诊断信息全部收敛在既有角色编辑保存反馈与只读接口/日志中）。
- 不放宽任何运行态 MCP / ACL 对停用 Agent 的拦截逻辑。
- 不在本阶段修改任何运行态代码（S2 终稿已确权，待委托人明确 S3 开发授权后实施）。

## 关联

- 现场取证与台账：`LUCY-038`、`LUCY-039`（Nutstore `BUG-TRACKER.md` / `BUG-TRACKER.csv`）
- 相关历史需求：`REQ-0143`、`REQ-0266`、`REQ-0200`
