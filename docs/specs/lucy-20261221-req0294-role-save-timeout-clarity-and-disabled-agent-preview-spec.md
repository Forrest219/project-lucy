# 角色保存超时语义澄清与停用 Agent 行策略预览放行 Spec

| 元数据 | 内容 |
| --- | --- |
| 文档类型 / 版本 | Spec / v1.0 |
| 需求 ID | REQ-0294 |
| 阶段 | S5 |
| 状态 | S5｜v1.0 功能合同已收口（2026-12-23，测试台 **PASS WITH GAP**，[跑次](../qa/uat/suites/role-save-disabled-agent-preview/runs/2026-12-23-req0294-lean-uat/report.md)，[收口记录](../reviews/2026-12-23-req0294-s5-closure-record.md)；PR #188 代码已合入 `main`；≠ 可上线） |
| 日期 | 2026-12-21 |
| 架构对齐 | AUTH-02 · 治理面 §2 |
| 关联缺陷 | `LUCY-038`（P0，角色保存误报 `ACCESS_WRITE_BUSY`）、`LUCY-039`（P1，停用 Agent 阻断行策略预览） |
| 关联需求 | `REQ-0143`、`REQ-0266`、`REQ-0200` |
| 审阅记录 | [R1](../reviews/2026-12-21-req0294-adversarial-review-r1.md) · [R2](../reviews/2026-12-21-req0294-adversarial-review-r2.md) · [R3](../reviews/2026-12-21-req0294-adversarial-review-r3.md) · [S2 独立终审](../reviews/2026-12-21-req0294-s2-final-review.md) |
| Backlog | [REQ-0294 Backlog](../backlog/entries/REQ-0294-role-save-timeout-clarity-and-disabled-agent-preview.md) |
| Plan | [REQ-0294 实施计划](../plans/lucy-20261221-req0294-role-save-timeout-clarity-and-disabled-agent-preview-plan.md) |
| UAT 套件 | [`UAT-SUITE-ROLE-SAVE-DISABLED-AGENT-PREVIEW`](../qa/uat/suites/role-save-disabled-agent-preview/suite.md) |

## 交互合同

- 路由：/admin/roles/:roleId、/admin/agents
- 基准页：/admin/agents
- 一件事：管理员编辑角色并配置行策略预览/保存时，停用 Agent 不阻断预览且有透明披露，保存失败时准确区分准备超时、真实写锁冲突、连接栅栏忙与并发准入上限并保留未保存草稿，且停用 Agent 重新启用前强制行策略复核。
- 状态：首访：既有角色详情编辑与 Agent 列表页正常打开；空：全部绑定 Agent 均停用时提示「当前无活跃 Agent 受本次变更影响，已跳过 N 个停用 Agent」并允许确认保存；加载：预览、保存与重启用校验期间显示加载态且不清空未保存草稿；错误：活跃 Agent 预览失败维持 fail-closed，准备超时显示 504 耗时与无写锁占用提示，真实写锁占用显示脱敏持锁摘要，连接栅栏忙与并发上限/重建耗尽分别提示，Agent 重启用冲突保持开关关闭并列出冲突表；0 条：无受影响表时允许保存；成功：签发 confirmation 并完成角色保存或合规 Agent 启用；部分：存在停用 Agent 时预览弹层顶部展示跳过披露横幅（前 3 个名称＋展开全部＋重启用复核提示）且不阻断主确认按钮。
- 主动作：保持既有角色保存与预览确认按钮为各自 action group 唯一 primary 主动作；本条不做新页面、不做新导航、不做写锁强制解锁入口。
- 决定信息：管理员凭跳过停用 Agent 名单、活跃 Agent 冲突明细、准备耗时与预算、脱敏持锁摘要（`kind`/`phase`/`acquiredAt`/`lockAgeMs`）及 Agent 重启用冲突表清单决定重试、缩小变更或先修配置。
- 术语：已登记（角色、Agent、行策略预览、停用 Agent、写锁、准备超时）。
- 台账：无新台账
- 状态维度：准备超时（504）、真实写锁占用（409 `lock_held`）、连接栅栏忙（409 `connection_fence_busy`）、并发准入上限（409 `admission_capacity_exhausted`）、候选重建耗尽（409 `candidate_rebuild_exhausted`）与保存成功互斥且文案可区分，同一状态维度不得互相否定。

## 元素清单

- E1｜/admin/roles/:roleId｜首访｜既有角色详情编辑区与行策略预览弹层入口正常渲染｜保持既有布局与控件体系，不新增页面或导航
- E2｜/admin/roles/:roleId｜空｜全部绑定 Agent 均为停用态时预览弹层提示无活跃 Agent 受影响并展示已跳过 N 个停用 Agent｜正常签发 confirmation，不阻断确认保存
- E3｜/admin/roles/:roleId｜加载｜行策略预览与角色保存提交期间展示加载态｜禁止清空未保存的 tableSelectors 与表单草稿
- E4｜/admin/roles/:roleId｜错误｜区分展示活跃 Agent 预览失败（fail-closed 禁用确认）、504 准备超时（展示耗时与无写锁占用）、409 真实写锁（脱敏 kind/phase/lockAgeMs）、409 连接栅栏忙、409 并发准入上限/重建耗尽｜所有可重试写错误保留完整草稿并提供显式手动重试，禁止静默自动重试
- E5｜/admin/roles/:roleId｜0 条｜本次变更无受影响行策略表时正常放行｜无需额外阻断确认
- E6｜/admin/roles/:roleId｜成功｜预览签发 confirmation 并完成角色配置落盘｜刷新最新版本号并更新页面状态
- E7｜/admin/roles/:roleId｜部分｜disabledSkippedCount 大于 0 时在预览弹层顶部展示停用 Agent 跳过披露横幅｜展示数量、前 3 个名称、展开全部切换与重启用自动复核提示，不禁用主确认按钮
- E8｜/admin/roles/:roleId｜主动作｜角色编辑保存按钮与行策略预览确认保存按钮（各自 action group 唯一 primary）｜携带有效 confirmation 发起 PATCH /api/admin/roles/:roleId 保存
- E9｜/admin/roles/:roleId｜决定信息｜跳过停用 Agent 名单、活跃 Agent 冲突表与原因、准备耗时/预算、脱敏持锁摘要｜支撑管理员判断重试、缩小范围或修复配置
- E10｜/admin/agents｜首访｜既有 Agent 列表与启用/停用开关正常渲染｜沿用 /admin/agents 基准页控件体系
- E11｜/admin/agents｜空｜无停用 Agent 或无绑定行策略角色时维持既有列表空态与正常切换｜零额外干扰提示
- E12｜/admin/agents｜加载｜切换启用开关触发 PATCH /api/admin/agents/:userId 校验期间显示提交加载态｜防止重复点击提交
- E13｜/admin/agents｜错误｜重新启用返回 409 AGENT_REENABLE_ROW_POLICY_BLOCKED 时开关回弹至停用态并内联展示受阻表名与原因｜引导管理员先修正绑定角色行策略后再启用
- E14｜/admin/agents｜0 条｜重启用校验无冲突表时直接放行｜正常完成启用
- E15｜/admin/agents｜成功｜合规停用 Agent 重新启用后返回 200 OK 且开关保持启用态｜同步更新 Agent 状态
- E16｜/admin/agents｜部分｜多张绑定表中存在部分表行策略不合规时全量列出受阻表清单｜整体拒绝启用（fail-closed）
- E17｜/admin/agents｜主动作｜Agent 启用切换控件与既有保存 primary 主动作｜复用既有交互，不新增独立校验页
- E18｜/admin/agents｜决定信息｜受阻表名（connection/schema/table）与不合规原因｜帮助管理员定位需修复的角色规则

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 闭口层级

- 层级：功能合同
- 本条承诺：在严格维持运行态停用 Agent fail-closed（`acl.ts` 零修改）与 `REQ-0143` `PublicBusyHolder` 脱敏边界的前提下，完成 Track A（行策略预览源头过滤停用 Agent、覆盖 `collectAffectedGrantTables`/`computeCompleteImpact`/`traverseSessionTables`/`serializeRowPolicyPreviewSuccessBody` 三模式披露并签发 `confirmation`、重新启用前锁外预检+锁内复核强制返回 `409 AGENT_REENABLE_ROW_POLICY_BLOCKED`）与 Track B（解耦 AsyncLocalStorage 锁外准备预算默认 45s 与发布锁等待预算 15s 且覆盖 legacy/WAL 双路径、协作中止与票据滞后释放、拆分 `504 ACCESS_WRITE_PREPARATION_TIMEOUT` 与 `409 ACCESS_WRITE_BUSY` 全量 `reason` 枚举及脱敏 `holder`、`apiClient.ts` 非 JSON `504` 兜底与前端分级提示及草稿保留）。
- 本条出口：SC-01–SC-10、后端/前端单测与安全红线回归全绿、UAT 套件 `UAT-SUITE-ROLE-SAVE-DISABLED-AGENT-PREVIEW`（`RSDP-R0` 及 `RSDP-01`–`RSDP-10`）在最低充分夹具档 `lean`（复用已有卷＋小批量自建测试角色/Agent，水位定义见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)）+ 真实 Chrome `1920×1080` + 纯 MCP 下实跑全绿。
- 不在本条出口：修改 `publish-coordinator.ts` 锁文件格式或新增“手动强解写锁”运维页面；变更 MCP/ACL 运行态对停用 Agent 的拦截策略；重构 `loadSourceMap({ fresh: true })` 底层缓存架构；客户现场升级操作。
- 上线关系：本条收口不表示可上线。

---

## 1. 事实与证据等级

### A. 源码实证（Grade A — 直接核对当前仓库代码）

| 事实编号 | 代码位置 | 实证内容 |
| --- | --- | --- |
| F-A1 | `webui/server/runtime/authorization-write-liveness.ts:14,20,36-59` | `CANDIDATE_WAIT_BUDGET_MS = 15_000`；`useAccessWriteBusyMapping` 仅对 `role_policy_save`/`agent_save` 的 `action: "edit"` 生效；`PublicBusyHolder` 刻意脱敏仅暴露 `{ kind, acquiredAt, phase? }`（剥离 `operationId`/`pid`）。 |
| F-A2 | `webui/server/runtime/authorization-write-liveness.ts:61-92,306,334,352-358` | 统一错误信封为 `{ ok: false, error: { code, message, detail } }` + `Retry-After`；`reserveCandidateTicket`、`storeCandidate`、`allowCandidateRebuild` 拒绝均输出 `holder: null`。 |
| F-A3 | `webui/server/admin/roles.ts:5080-5185`、`access-roles-agent-concurrent-edit.ts:276-309,435-463` | Legacy `PATCH /api/admin/roles/:roleId` 经 `runRolesAgentMutationRequest` 设定 15s 预算，锁外执行 `resolveCatalogReuseForRolePatch`（`loadSourceMapSnapshot({ fresh: true })`）+ `resolveRoleForWrite` + `buildRoleGateInput` 后才入锁；WAL 路径 `handleWalRolePatch` 直接绕过 `runRolesAgentMutationRequest`；`withRolesAgentConnectionFence` 与重建耗尽亦返回 `holder: null` 409。 |
| F-A4 | `webui/server/publish-coordinator.ts:74-89,571-573,642-644` | `PublishLockHolder` 仅含 `{ kind, operationId, acquiredAt, pid?, validationId?, releaseId?, phase? }`（无 `actor`/`resource`）；入锁及持锁后检查 `performance.now() >= deadlineAt`，超时即抛 `PublishCoordinatorBusyError`。 |
| F-A5 | `webui/src/lib/rolesAgentAccessWrite.ts:52,124,131`、`webui/src/lib/apiClient.ts:75,216-226` | 前端仅识别 `ACCESS_WRITE_BUSY` 并统一渲染「当前有配置正在保存，你的修改已保留。」；`apiClient.ts` 的 `isGatewayHtmlResponse` 仅识别 `502`/`503`，代理改写的 HTML `504` 会落入 `INVALID_RESPONSE`。 |
| F-A6 | `webui/server/proxy/acl.ts:2955,4065,5933,6105,6648` | `if (!agent.enabled) return { ok: false, reason: "agent_disabled" };`，用于运行态拦截停用 Agent。 |
| F-A7 | `webui/server/proxy/row-policy-preview.ts:502-547,565-645,1738-1756`、`webui/server/admin/row-policy-routes.ts:116-158` | `collectAffectedGrantTables` 与 `computeCompleteImpact` 均未过滤 `enabled: false` Agent，`verifyRowPolicyPreviewConfirmation` 第 5 步严格比对 `previewedAgentIds` 与 `confirmation.affectedAgentIds`；`row-policy-routes.ts` 经 `serializeRowPolicyPreviewSuccessBody` 流式输出响应。 |
| F-A8 | `webui/server/admin/agents.ts:1487-1501,2860-2878,2893-3056` | `PATCH /api/admin/agents/:userId` 已有强制 `enabled: true` 评估的 `previewWrittenAgent`（调用 `previewAgentPermissionsForAdmin`，返回 `RoleResolutionResult`），但仅切 `enabled: true` 且 `constraints === undefined` 时会跳过 `previewWrittenAgent`，且锁内 `commitAgentPatch` 未对 `enabling` 复核 `freshConfig`。 |
| F-A9 | `webui/server/__tests__/row-policy-preview.test.ts:1160-1189` | 现有单测显式断言停用 Agent 导致 `disabledOutcome.ok === false`、`confirmation === undefined`、`error.reason === "agent_disabled"`。 |

### B. 现场取证（Grade B — 2026-12-21 华鹏生产环境工单）

- 环境：Lucy `0.40.0` / KTX `0.16.0`（WebUI `10.69.95.109:8276`、MCP `10.69.95.109:8277/mcp`）。
- 角色 `salesops_internet`：22 张表目标收口至 13 张 `scoped` 表，关联 11 个 Agent。
- 仅改 `description` 成功，带 `tableSelectors` 保存持续返回 `409 ACCESS_WRITE_BUSY`（`holder: null`）超 60 秒；调用 `POST /api/admin/roles/preview-row-policy` 在首表 `kc-starrocks/ods/ods_uss_quotation_approval_dtl` 报 `ROW_POLICY_PREVIEW_FAILED`（`reason: "agent_disabled"`）。

### C. 待验证假设（Grade C — 实施阶段实测确认）

- H1：大角色（20+ 表 × 10+ Agent）在启用 `loadSourceMapSnapshot({ fresh: true })` 时的 P95 锁外准备耗时分布，需在 S3 性能回归中验证 `PREPARATION_WALL_BUDGET_MS` 默认 `45_000ms` 的充分性，并保留环境变量覆盖能力。

---

## 2. 第一性原理、范围边界与关键权衡

### 2.1 第一性原理

1. **关注点分离（准备耗时 ≠ 锁竞争）**：锁外准备（拉取最新 source map + 编译角色 + 门禁输入构建）是**本请求自身的计算/IO 阶段**，尚未竞争发布锁；发布锁等待（`withPublishCoordinator`）才是**跨请求并发互斥阶段**。两阶段共享同一个 `15_000ms` 截止时间戳，导致慢请求必然在入锁前自我判死并伪造“别人占锁”的 409 响应。
2. **生效边界对齐（预检面向活跃面，运行态面向安全面）**：停用 Agent 在运行态已被 ACL 彻底阻断，不可能读取任何数据；因此角色行策略预检应聚焦**当前活跃可访问的 Agent**，同时透明披露被跳过的停用 Agent，并在“停用 → 启用”状态跃迁点（锁外预检 + 锁内复核）重新执行合规门禁。

### 2.2 范围边界

- **In Scope**：
  - Track A：行策略预检源头过滤停用 Agent（含 `collectAffectedGrantTables` 与 `computeCompleteImpact`）、`display`/`confirmationOnly`/`requestedOnly` 三模式响应新增 `disabledSkippedAgents`/`disabledSkippedCount`、前端预检弹层披露横幅、`PATCH /api/admin/agents/:userId` 重新启用时复用 `previewWrittenAgent`（含锁内 `freshConfig` 复核）。
  - Track B：解耦 AsyncLocalStorage 锁外准备预算（默认 45s）与锁等待预算（15s）并覆盖 legacy/WAL 双路径、协作中止与票据滞后释放、新增 `504 ACCESS_WRITE_PREPARATION_TIMEOUT`、规范化 `409 ACCESS_WRITE_BUSY` 全量 `reason` 与脱敏 `PublicBusyHolder`（增量 `lockAgeMs`）、`apiClient.ts` 非 JSON `504` 兜底、前端错误文案分级映射与草稿保留、服务端结构化诊断日志。
- **Out of Scope**：
  - 修改 `publish-coordinator.ts` 锁文件格式或新增“手动强解写锁”按钮。
  - 变更 MCP / ACL 运行态对停用 Agent 的拦截策略。
  - 重构 `loadSourceMapSnapshot({ fresh: true })` 的底层缓存架构。

### 2.3 关键设计权衡

| 编号 | 权衡问题 | 正式决策 |
| --- | --- | --- |
| D-Q1 | 停用 Agent 被跳过后，管理员会否误以为其后续启用不受影响？ | 不会。前端披露横幅强制展示跳过名单与“重启用时自动复核”说明，后端在 `PATCH /api/admin/agents/:userId`（`enabled: false -> true`）锁外+锁内双阶段强制复核。 |
| D-Q2 | 角色绑定的 Agent 全部停用时，预检报错还是允许保存？ | 允许保存。`collectAffectedGrantTables` 第 1 步仍覆盖角色自身表，`activeAgents` 为空时正常签发 `confirmation` 并披露全部停用 Agent。 |
| D-Q3 | 为什么不直接调大 `CANDIDATE_WAIT_BUDGET_MS` 而不拆 `504`？ | 单纯调大阈值只是推迟误报；一旦再次超限仍会返回 `409 ACCESS_WRITE_BUSY (holder: null)` 误导排查。必须同时做到预算解耦与错误码解耦。 |
| D-Q4 | 收到 `504 ACCESS_WRITE_PREPARATION_TIMEOUT` 时前端能否静默自动重试？ | 禁止静默自动重试，防止叠加放大 `loadSourceMapSnapshot({ fresh: true })` 负载；保留完整草稿由用户显式重试。 |
| D-Q5 | `409 ACCESS_WRITE_BUSY` 何时允许 `holder: null`，以及 `holder` 暴露哪些字段？ | 仅 `admission_capacity_exhausted` 与 `candidate_rebuild_exhausted` 允许 `holder: null`；`lock_held` 必须返回非空脱敏 `PublicBusyHolder`（`{ kind, acquiredAt, phase?, lockAgeMs? }`，严守 `REQ-0143` 不暴露 `operationId`/`pid`）；`connection_fence_busy` 返回 `{ kind: "connection_capability_fence", acquiredAt }`。 |
| D-Q6 | 是否需要新增“写锁管理/强制解锁”运维页面？ | 不需要。根因为准备超时误报而非孤儿死锁，强制解锁存在并发破坏风险；仅透出脱敏诊断字段与服务端结构化日志。 |

---

## 3. 关键设计

### D1（Track A）：行策略预检源头过滤停用 Agent、对齐 `confirmation` 签名与三模式披露

- **修改点**：`webui/server/proxy/row-policy-preview.ts`（`collectAffectedGrantTables`、`computeCompleteImpact`、`traverseSessionTables`、`RowPolicyPreviewSession`、`RowPolicyPreviewOutcome`）及 `webui/server/admin/row-policy-routes.ts`（`serializeRowPolicyPreviewSuccessBody`）。
- **行为规则**：
  1. **防幽灵影响表膨胀**：在 `collectAffectedGrantTables`（`row-policy-preview.ts:502-547`）第 2 步展开共持角色时跳过 `user.enabled === false` 的停用 Agent，避免停用 Agent 将无关宽角色的表拖入 `impact.tables`；第 1 步（`changedRoleIds` 自身表）保持不变。
  2. **源头分离（防 `verifyRowPolicyPreviewConfirmation` 第 5 步报 `impact_changed`）**：在 `computeCompleteImpact`（`row-policy-preview.ts:565-645`）中将 `user.enabled === false` 排除出 `impact.agentIds`（使 `confirmation.affectedAgentIds` 仅含活跃 Agent），同时独立收集去重、按 `agentId` 稳定升序排序的 `disabledSkippedAgents: Array<{ agentId: string; agentName: string }>` 挂入 `RowPolicyPreviewSession`。
  3. `traverseSessionTables` 仅对活跃 Agent 执行 `resolveAgentOnce` → `resolvePreviewAgentFinalRows`；`previewedAgentIds` 与 `confirmation.affectedAgentIds` 严格同源，保证携 `confirmation` 提交保存通过第 5 步复核；若预览与保存之间停用 Agent 被并发启用，严格重算路径凭 `impactDigest`、B-2 fast-path 凭 `rolesAgentsDigest`（含 `enabled`）均自动拒收，维持安全闭包。
  4. 任一活跃 Agent 解析失败维持 fail-closed，返回 `ROW_POLICY_PREVIEW_FAILED` 且不签发 `confirmation`。
  5. 活跃 Agent 全部成功（含 0 个活跃 Agent）时正常签发 `confirmation`，并在 `RowPolicyPreviewOutcome` 与 `serializeRowPolicyPreviewSuccessBody`（`row-policy-routes.ts:116-158`）覆盖 **`display`、`confirmationOnly: true`、`requestedOnly: true` 三种模式**输出：
     - `disabledSkippedCount: number`
     - `disabledSkippedAgents: Array<{ agentId: string; agentName: string }>`（`requestedOnly: true` 维持不签发 `confirmation`）。

### D2（Track A）：停用 Agent 重新启用时的强制行策略复核（锁外预检 + 锁内复核）

- **修改点**：`webui/server/admin/agents.ts`（`PATCH /api/admin/agents/:userId`，lines `1487-1501`、`2860-2878`、`2893-3056`）。
- **行为规则**：
  - 复用既有 `previewWrittenAgent`（已强制以 `enabled: true` 编译并校验有效权限与行策略），将 `enabling`（`patch.enabled === true && existingUser.enabled === false`）纳入触发条件：`if (roleSetTouched || patchHasConstraints || updatedUser.constraints !== undefined || enabling)`，堵住“仅切 `enabled: true` 且 `constraints` 为空时跳过预检”的漏洞。
  - **受阻表清单收集契约（防单字符串短路）**：`previewWrittenAgent` 底层调用 `previewAgentPermissionsForAdmin`，返回 `RoleResolutionResult`（失败时仅含单字符串 `reason`，首错即短路）。因此当 `enabling === true` 时，需对 `updatedUser` 绑定角色覆盖的所有受影响 `scoped` 行策略表执行逐表编译/行策略求值（可复用 `row-policy-preview` 的单 Agent 逐表求值能力），将全部不合规表聚合为 `failedTables: Array<{ tableKey: string; reason: string }>`（按 `tableKey` 升序去重）；若失败发生在角色解析等非表级阶段导致无法归因具体表，则返回 `failedTables: [{ tableKey: "*", reason: compiled.reason }]` 并同步在 `error.message` 中给出可读说明，确保 `E16` 多表受阻清单与 `D2` 结构化契约可无歧义落地。
  - 在锁内 `commitAgentPatch` 重读 `freshConfig` 后，若仍为 `enabling` 跃迁，必须基于 `freshConfig` 再次执行同一复核（覆盖 legacy 文件模式与 WAL 模式），消除预检与落盘之间的 TOCTOU 窗口。
  - 任一表行策略不合法（或角色解析失败）时拒绝启用，返回标准错误信封 `409 Conflict`：
    `{ ok: false, error: { code: "AGENT_REENABLE_ROW_POLICY_BLOCKED", message: "...", detail: { agentId, failedTables: Array<{ tableKey, reason }> } } }`。

### D3（Track A）：运行态安全红线零变更保证

- `webui/server/proxy/acl.ts`（第 2955、4065、5933、6105、6648 行）对 `!agent.enabled` 的拦截逻辑**一字不改**；预检跳过逻辑严禁下沉到 `acl.ts`。

### D4（Track B）：预算解耦（Legacy + WAL 双路径）与协作式中止/票据滞后释放

- **修改点**：`webui/server/runtime/authorization-write-liveness.ts`、`webui/server/admin/access-roles-agent-concurrent-edit.ts`、`webui/server/admin/roles.ts`（含 `handleWalRolePatch`）、`webui/server/publish-coordinator.ts`。
- **双阶段独立预算**：
  1. **阶段一：锁外准备（`candidate_prepare`）**
     - 引入 `PREPARATION_WALL_BUDGET_MS`（默认 `45_000ms`，环境变量 `LUCY_ACCESS_WRITE_PREPARE_BUDGET_MS`，合法区间 `5_000..300_000`）。
     - 在 AsyncLocalStorage 编辑预算上下文（`runRolesAgentMutationRequest` 覆盖 legacy `PATCH /api/admin/roles/:roleId` 与 `PATCH /api/admin/agents/:userId` 锁外准备全链路，含 `resolveCatalogReuseForRolePatch` / `resolveRoleForWrite` / `buildRoleGateInput` / `readRolesAgentCompileInputsDigest`）以及 **`handleWalRolePatch` 锁外预检阶段**统一记录 `prepareStartedAt` 并透传协作式中止探测 `aborted: () => boolean`（在 `yieldToEventLoop` 切片检查）。
     - 若准备超时（或入锁前检测 `prepareElapsedMs > PREPARATION_WALL_BUDGET_MS`），中止入锁并返回 `504` 标准信封（附带 `Retry-After`、`Cache-Control: no-store`，不新增 `X-Lucy-*` 自定义头）：
       `{ ok: false, error: { code: "ACCESS_WRITE_PREPARATION_TIMEOUT", message: "角色或权限配置准备超时，当前未触发写锁冲突，请重试。", detail: { phase: "candidate_prepare", elapsedMs, budgetMs, retryable: true, holder: null } } }`。
     - **防内存叠加**：并发候选票据仅在底层准备 Promise 真正退出（`settled`）后释放，避免 504 后用户立即重试导致多个在途 `loadSourceMapSnapshot` / 编译任务叠加触发 OOM。
  2. **阶段二：发布协调锁等待（`publish_lock_wait`）**
     - 锁外准备完成后进入 `runRolesAgentPublishWindow` 时，**重新起算**独立锁等待截止时间：`lockDeadlineAt = performance.now() + LOCK_WAIT_BUDGET_MS`（默认 `15_000ms`），`withPublishCoordinator` 仅针对 `lockDeadlineAt` 判定真实锁等待超时。

### D5（Track B）：`409 ACCESS_WRITE_BUSY` 全路径语义净化与脱敏 `holder` 契约

- 严格遵守 `REQ-0143` `PublicBusyHolder` 脱敏边界（`authorization-write-liveness.ts:43-59`），**不改锁文件格式，不向浏览器暴露 `operationId`/`pid`**；在 `{ kind, acquiredAt, phase? }` 基础上增量补充服务端实时计算的 `lockAgeMs?: number`（`Math.max(0, Date.now() - Date.parse(acquiredAt))`）。
- 全量 4 类 `409 ACCESS_WRITE_BUSY` 拒绝原因（`detail.reason`）：
  1. `lock_held`：真实发布锁等待超时，`detail.holder` 必为非空脱敏 `PublicBusyHolder`（`{ kind, acquiredAt, phase?, lockAgeMs? }`）；若抛出瞬间锁刚释放则复读 1 次，仍为空则立即重入尝试 1 次，杜绝 `lock_held` 搭配 `holder: null`。
  2. `connection_fence_busy`：`withRolesAgentConnectionFence`（`access-roles-agent-concurrent-edit.ts:276-309`）排队满或等待超时，`detail.holder` 为 `{ kind: "connection_capability_fence", acquiredAt }`。
  3. `admission_capacity_exhausted`：`reserveCandidateTicket` / `storeCandidate` 锁外票据池满，`detail.holder = null`，附带 `activeTickets`、`maxTickets`。
  4. `candidate_rebuild_exhausted`：`allowCandidateRebuild` 或 `runRolesAgentMutationRequest` 并发变更导致重建次数（1 次）耗尽，`detail.holder = null`。

### D6（Track B）：前端错误分级映射、`apiClient.ts` 504 兜底与草稿保留

- **修改点**：`webui/src/lib/rolesAgentAccessWrite.ts`、`webui/src/lib/apiClient.ts` 及角色编辑抽屉调用方。
- **网关 504 兜底**：在 `apiClient.ts` 中将非 JSON / HTML `504`（如反向代理 `proxy_intercept_errors on` 改写上游响应）识别为超时/网关错误，禁止误报为 `INVALID_RESPONSE`（「响应格式无效。」），且写路径不触发静默自动重试。
- **错误文案映射矩阵**：
  - `ACCESS_WRITE_PREPARATION_TIMEOUT` → 「配置准备超时（已耗时 {elapsedMs}s），当前无其他配置占用写锁，你的修改已保留，请重试。」
  - `ACCESS_WRITE_BUSY` + `reason === "lock_held"` → 「当前有其他配置正在保存（阶段：{holder.phase ?? holder.kind}，已持续 {lockAge}s），你的修改已保留，请稍后重试。」
  - `ACCESS_WRITE_BUSY` + `reason === "connection_fence_busy"` → 「当前存在并发连接能力校验，你的修改已保留，请稍后重试。」
  - `ACCESS_WRITE_BUSY` + `reason === "admission_capacity_exhausted"` → 「当前并发保存请求已达上限，你的修改已保留，请稍后重试。」
  - `ACCESS_WRITE_BUSY` + `reason === "candidate_rebuild_exhausted"` → 「配置在保存期间被并发更新，你的修改已保留，请重试保存。」
  - `ACCESS_WRITE_PREPARATION_LIMIT` → 保持内存/规模超限提示并保留草稿。
  - 所有上述错误均**严禁清空**表单未保存草稿。

### D7：结构化诊断日志

- 在 `candidate_prepare` 超时与 `lock_held` / `connection_fence_busy` / `admission_capacity_exhausted` / `candidate_rebuild_exhausted` 拒绝路径写入单行结构化 warn 日志，包含 `operationId`、`roleId`、`phase`、`elapsedMs`、`budgetMs`、`reason`、`holderOperationId`（仅服务端日志）、`tableSelectorCount`、`boundAgentCount`。

### D8：向后兼容性与零破坏升级

- `POST /api/admin/roles/preview-row-policy` 仅增量新增 `disabledSkippedCount` 与 `disabledSkippedAgents`，原有字段结构不变。
- `409 ACCESS_WRITE_BUSY` 保持 `admitted: false`、`retryAfterSeconds` 与 `PublicBusyHolder` 原有字段兼容，增量补充 `reason` 与 `lockAgeMs`。
- `504 ACCESS_WRITE_PREPARATION_TIMEOUT` 采用标准 `{ ok: false, error }` 信封并附带 `Cache-Control: no-store` 头（不新增 `X-Lucy-*` 自定义头）；旧客户端回退展示 `error.message`，不白屏。

### D9：触点级交互契约明细

| 触点 | 触发条件 | 服务端返回契约 | 前端呈现与用户后续动作 |
| --- | --- | --- | --- |
| 角色行策略预览（`POST /api/admin/roles/preview-row-policy`） | 角色关联含停用 Agent 且活跃 Agent 均成功（含 `display`/`confirmationOnly`/`requestedOnly`） | `200 OK`，`display`/`confirmationOnly` 签发 `confirmation`，三模式均返回 `disabledSkippedCount` 与 `disabledSkippedAgents` | 弹层顶部展示 E7 披露横幅（前 3 个名称＋展开全部＋重启用复核提示），不阻断确认保存 |
| 角色行策略预览（全停用 Agent） | 目标角色绑定全部 Agent 均为 `enabled: false` | `200 OK`，活跃影响为 0，签发 `confirmation`，返回全部停用名单 | 展示无活跃影响与跳过提示，允许直接确认保存 |
| 停用 Agent 重新启用（`PATCH /api/admin/agents/:userId`） | `enabled: false -> true` 且绑定角色行策略不合规（锁外预检或锁内复核） | `409` `{ ok: false, error: { code: "AGENT_REENABLE_ROW_POLICY_BLOCKED", detail: { agentId, failedTables } } }` | 开关回弹至关闭态，内联展示冲突表与修复指引 |
| 角色保存锁外准备超时（`PATCH /api/admin/roles/:roleId`，Legacy/WAL） | 锁外准备耗时超 `PREPARATION_WALL_BUDGET_MS`（默认 45s） | `504` `{ ok: false, error: { code: "ACCESS_WRITE_PREPARATION_TIMEOUT", detail: { phase: "candidate_prepare", elapsedMs, budgetMs, retryable: true, holder: null } } }` + `Retry-After` + `Cache-Control: no-store` | 保留草稿，提示耗时过长且无写锁占用，提供手动重试 |
| 角色保存真实写锁竞争 | 发布锁等待超过 `LOCK_WAIT_BUDGET_MS`（15s） | `409` `{ ok: false, error: { code: "ACCESS_WRITE_BUSY", detail: { reason: "lock_held", holder: { kind, acquiredAt, phase?, lockAgeMs? } } } }` | 保留草稿，展示脱敏持锁摘要与稍后重试 |
| 角色保存连接栅栏忙 | 连接能力栅栏排队满或超时 | `409` `{ ok: false, error: { code: "ACCESS_WRITE_BUSY", detail: { reason: "connection_fence_busy", holder: { kind: "connection_capability_fence", acquiredAt } } } }` | 保留草稿，提示并发连接能力校验中，请稍后重试 |
| 角色保存并发准入上限 / 重建耗尽 | 锁外票据池满或并发变更重建耗尽（无文件锁） | `409` `{ ok: false, error: { code: "ACCESS_WRITE_BUSY", detail: { reason: "admission_capacity_exhausted" \| "candidate_rebuild_exhausted", holder: null } } }` | 保留草稿，提示并发请求已达上限或配置被并发更新 |

## 核心流程（伪代码）

```text
# Track A-1: 行策略预览源头过滤停用 Agent、对齐 confirmation 并三模式披露
function computeCompleteImpact(before, after, changedRoleIds, ctx, compiledRoles):
  # collectAffectedGrantTables 第 2 步跳过 user.enabled === false，防止停用 Agent 跨角色拖入幽灵表
  tables = collectAffectedGrantTables(before, after, changedRoleIds, ctx, { skipDisabledUsers: true })
  activeAgentIds = []
  disabledSkippedAgents = []
  for user in after.users where user.roles intersects grantingRoleIds:
    if user.enabled === false:
      disabledSkippedAgents.push({ agentId: user.id, agentName: user.name ?? user.id })
    else:
      activeAgentIds.push(user.id)
  sortByAgentId(disabledSkippedAgents)
  return { tables, agentIds: normalize(activeAgentIds), disabledSkippedAgents }

function previewRowPolicy(req):
  session = buildRowPolicyPreviewSession(req) # impact.agentIds 仅含活跃 Agent
  # traverseSessionTables 仅遍历活跃 Agent；任一活跃 Agent 失败即 fail-closed 阻断 confirmation
  result = runTraversal(session, req.mode) # display / confirmationOnly / requestedOnly
  confirmation = result.ok && !req.requestedOnly ? makeConfirmation(session) : undefined
  return serializeRowPolicyPreviewSuccessBody({
    ...result, confirmation,
    disabledSkippedCount: session.disabledSkippedAgents.length,
    disabledSkippedAgents: session.disabledSkippedAgents
  })

# Track A-2: 停用 Agent 重新启用（锁外预检 + 锁内复核，逐表聚合 failedTables）
function collectReenableRowPolicyFailures(config, updatedUser):
  compiled = previewWrittenAgent(updatedUser, config.roles) # 内部强制 enabled: true
  tableFailures = evaluateAgentScopedTables(config, updatedUser) # 逐表求值，不因首错短路，按 tableKey 升序
  if tableFailures.length > 0:
    return tableFailures
  if not compiled.ok:
    return [{ tableKey: "*", reason: compiled.reason }]
  return []

function patchAgent(prev, patch):
  enabling = patch.enabled === true && prev.enabled === false
  if roleSetTouched || patchHasConstraints || updated.constraints !== undefined || enabling:
    if enabling:
      failedTables = collectReenableRowPolicyFailures(newConfig, updated)
      if failedTables.length > 0:
        return errorEnvelope(409, "AGENT_REENABLE_ROW_POLICY_BLOCKED", { agentId: updated.id, failedTables })
    else:
      compiled = previewWrittenAgent(updated, newConfig.roles)
      if not compiled.ok: return existing400Error(compiled.reason)
  return commitAgentPatch(freshConfig => {
    if enabling:
      lockedFailedTables = collectReenableRowPolicyFailures(freshConfig, merge(freshConfig, updated))
      if lockedFailedTables.length > 0:
        return errorEnvelope(409, "AGENT_REENABLE_ROW_POLICY_BLOCKED", { agentId: updated.id, failedTables: lockedFailedTables })
    persist(freshConfig, updated)
  })

# Track B: 角色保存双阶段独立预算（Legacy + WAL）与全路径错误码净化
function runRolesAgentEditWithDecoupledBudget(req, reply, preWindowWork, commitWindowWork):
  ticket = reserveCandidateTicket()
  if not ticket:
    return errorEnvelope(409, "ACCESS_WRITE_BUSY", { reason: "admission_capacity_exhausted", holder: null, activeTickets, maxTickets })
  prepStart = performance.now()
  aborted = () => performance.now() - prepStart > PREPARATION_WALL_BUDGET_MS
  prepPromise = preWindowWork({ aborted })
  try:
    prepared = await raceWithBudget(prepPromise, PREPARATION_WALL_BUDGET_MS)
    if prepared.timedOut || performance.now() - prepStart > PREPARATION_WALL_BUDGET_MS:
      return errorEnvelope(504, "ACCESS_WRITE_PREPARATION_TIMEOUT", {
        phase: "candidate_prepare", elapsedMs: round(performance.now() - prepStart),
        budgetMs: PREPARATION_WALL_BUDGET_MS, retryable: true, holder: null
      }, headers: { "Retry-After": retryAfter, "Cache-Control": "no-store" })
    # 锁外准备完成后独立起算 15s 发布锁等待预算
    lockDeadlineAt = performance.now() + LOCK_WAIT_BUDGET_MS
    return await runRolesAgentPublishWindow({ deadlineAt: lockDeadlineAt }, commitWindowWork)
  catch PublishCoordinatorBusyError as err:
    holder = sanitizePublicBusyHolderWithAge(err.lock ?? await readPublishCoordinatorLock())
    if holder is null: retryOnceOrMapExplicitReason()
    return errorEnvelope(409, "ACCESS_WRITE_BUSY", { reason: err.reason ?? "lock_held", holder })
  finally:
    # 票据严格滞后释放至底层 prepPromise 真正 settled，防止重试叠加 OOM
    void prepPromise.finally(() => releaseCandidateTicket(ticket))
```

## 4. 验收标准

| 编号 | 轨道 | 验收标准 |
| --- | --- | --- |
| SC-01 | Track A | 角色绑定混合状态 Agent（至少 1 个活跃 + 1 个停用，含停用 Agent 同时绑定其他宽角色场景）时，`POST /api/admin/roles/preview-row-policy`（`display`/`confirmationOnly`/`requestedOnly`）返回 `200 OK`，不拖入停用 Agent 独享的无关表；`display`/`confirmationOnly` 正常签发 `confirmation` 且携其调用 `PATCH /api/admin/roles/:roleId` 保存成功（不触发 `impact_changed`）；若预览与保存间停用 Agent 被并发启用则保存正确拒收。 |
| SC-02 | Track A | 角色绑定的全部 Agent 均为停用状态时，行策略预检返回 `200 OK`、签发 `confirmation`、完整披露所有停用 Agent，管理员可顺利完成角色保存。 |
| SC-03 | Track A | 角色绑定的任一**活跃** Agent 行策略解析失败时，预检严格维持 fail-closed，返回 `ROW_POLICY_PREVIEW_FAILED` 且不签发 `confirmation`。 |
| SC-04 | Track A | WebUI 行策略预览弹层在 `disabledSkippedCount > 0` 时展示 E7 披露横幅（数量 + 前 3 个名称 + 展开全部 + 重启用复核说明），且主确认按钮可正常提交保存。 |
| SC-05 | Track A | 停用 Agent 仅通过 `{ enabled: true }`（无 `roles`/`constraints` 改动）重新启用时，若其绑定角色存在不合法行策略（含锁外预检与锁内 `freshConfig` 并发复核），后端返回 `409 AGENT_REENABLE_ROW_POLICY_BLOCKED` 并列出冲突表，前端开关保持关闭；修正后可正常启用。 |
| SC-06 | Track A | 运行态安全红线零回归：停用 Agent 通过纯 MCP 客户端调用任意工具/读取表数据时，100% 返回既有 `agent_disabled` 拒绝响应。 |
| SC-07 | Track B | 当锁外准备耗时超过 `PREPARATION_WALL_BUDGET_MS`（Legacy 与 WAL 双路径）时，角色保存返回 `504` 标准信封 `{ ok: false, error: { code: "ACCESS_WRITE_PREPARATION_TIMEOUT", detail: { phase: "candidate_prepare", elapsedMs, budgetMs, retryable: true, holder: null } } }` + `Retry-After` + `Cache-Control: no-store`，**严禁**返回 `409 ACCESS_WRITE_BUSY`；且票据滞后释放至在途任务退出。 |
| SC-08 | Track B | 当锁外准备耗时超过原 15s（例如 18s）但在新准备预算内（默认 45s）且无并发写锁时，进入发布锁独立起算 15s 窗口并保存成功（`200 OK`），不再自我超时。 |
| SC-09 | Track B | 真实并发写锁竞争超时返回 `409 ACCESS_WRITE_BUSY` 时，`detail.reason === "lock_held"` 且 `detail.holder` 非空并严格遵守 `PublicBusyHolder` 脱敏边界（`kind` / `acquiredAt` / `phase?` / `lockAgeMs?`，严禁泄露 `operationId`/`pid`）；连接栅栏忙、票据上限、重建耗尽分别准确携带 `connection_fence_busy`、`admission_capacity_exhausted`、`candidate_rebuild_exhausted`。 |
| SC-10 | Track B | WebUI 收到 `ACCESS_WRITE_PREPARATION_TIMEOUT`、`ACCESS_WRITE_BUSY` 各 `reason` 及代理改写的非 JSON `504` 时分别展示对应中文提示（不误报写锁冲突、不误报「响应格式无效。」），禁止静默自动重试，且完整保留用户未保存草稿。 |

---

## 5. SC → 任务 → 证据追踪

| SC | 对应 Plan 任务 | 单测/集成证据 | UAT 用例 |
| --- | --- | --- | --- |
| SC-01 | T1 | `row-policy-preview.test.ts`（混合 Agent 放行、防幽灵表、三模式披露、携 confirmation 保存成功、并发启用拒收） | `RSDP-01` |
| SC-02 | T1 | `row-policy-preview.test.ts`（全停用 Agent 放行断言） | `RSDP-02` |
| SC-03 | T1 | `row-policy-preview.test.ts`（活跃 Agent 失败仍阻断断言） | `RSDP-03` |
| SC-04 | T4 | WebUI 预览弹层组件测试 | `RSDP-04` |
| SC-05 | T2 | Agent 重启行策略复核集成测试（含纯 `enabled: true` 与锁内复核） | `RSDP-05` |
| SC-06 | T2 | `mcp-disabled-agent-all-methods.test.ts` / `req0200-auth-guard-order.test.ts` | `RSDP-06` |
| SC-07 | T3 | `roles-agent-access-write.test.ts`（Legacy/WAL 慢准备触发 504 + 协作中止 + 票据滞后释放） | `RSDP-07` |
| SC-08 | T3 | `roles-agent-access-write.test.ts`（>15s 锁外准备仍独立入锁成功） | `RSDP-08` |
| SC-09 | T3 | `roles-agent-access-write.test.ts`（脱敏 `holder` 非空 & 4 类 `reason` 全覆盖） | `RSDP-09` |
| SC-10 | T5 | `rolesAgentAccessWrite.test.ts` + `apiClient.test.ts`（分级文案、非 JSON 504 兜底、草稿保留） | `RSDP-10` |

---

## 6. 风险与门禁

| 风险 | 影响 | 缓解措施与门禁 |
| --- | --- | --- |
| 预检跳过停用 Agent 时误改 `acl.ts` 导致运行态越权 | P0 安全事故 | 严禁修改 `acl.ts` 中 `!agent.enabled` 分支；S3 必须全量通过 `mcp-disabled-agent-all-methods.test.ts`、`mcp-admission-all-methods.test.ts`、`req0200-auth-guard-order.test.ts` 与 `RSDP-06` 纯 MCP 实测。 |
| 停用期间角色被改坏，后续重新启用 Agent 引发运行态异常 | P1 可用性缺陷 | D2 强制在 `enabled: false -> true` 锁外预检与锁内 `freshConfig` 复核双阶段门禁（`RSDP-05`）。 |
| 504 超时后用户立即点击重试导致多个在途编译叠加 OOM | P1 稳定性风险 | D4 透传协作式 `aborted` 探测，且票据严格滞后释放至底层准备 Promise `settled`，同时保持票据池并发上限与 `admission_capacity_exhausted` 快速拒绝。 |
| 反向代理改写 `504` 为 HTML 吞掉结构化错误体 | P2 体验退化 | D4 附加 `Cache-Control: no-store`；D6 在 `apiClient.ts` 对非 JSON `504` 兜底为 `GATEWAY_TIMEOUT`（保留 `Retry-After`），不误报「响应格式无效。」。 |
| 既有单测 `row-policy-preview.test.ts:1160-1189` 断言旧行为导致误判回归 | CI 失败 | 在 Plan T1 中显式将该旧断言更新为新契约，同时保留活跃 Agent 失败断言。 |

---

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；不得写「所有用户」。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
| --- | --- | --- | --- | --- | --- |
| P1 问数方 | 活跃 Agent 通过 MCP 问数按既有 ACL/行策略生效；停用 Agent 调用任意 MCP 工具被 `acl.ts` 返回 `agent_disabled` 拒绝；Live Report 固定 URL 路径未涉及 | 活跃与停用 Agent 的运行态 MCP 问数及 Live Report 可观察行为完全不变（`acl.ts` 零修改） | `＝` | `SC-06`、`RSDP-06`、`webui/server/proxy/acl.ts:2955,4065,5933,6105,6648`；未触碰 P1·问数面与 P1·报告面运行路径 | — |
| P2 治理方 | P2·权限授权面：大角色收口遇停用 Agent 即报 `ROW_POLICY_PREVIEW_FAILED (agent_disabled)` 阻断 `confirmation`；锁外准备超 15s 误报 `409 ACCESS_WRITE_BUSY (holder: null)` 误导排查；仅切 `enabled: true` 跳过行策略预检。P2·语义口径面：未触碰 | P2·权限授权面：预检源头跳过停用 Agent、三模式透明披露并在弹层展示 E7 横幅后正常签发 `confirmation`；重启用经锁外+锁内复核拦截不合规配置并列出受阻表；保存超时区分 `504` 与四类 `409` 且兜底非 JSON `504`、完整保留草稿。P2·语义口径面：未触碰 | `P2·权限授权面 ↑／P2·语义口径面 ＝` | `SC-01`–`SC-05`、`SC-07`–`SC-10`、`RSDP-01`–`RSDP-05`、`RSDP-07`–`RSDP-10`；P2·语义口径面未改语义层/Wiki/Skill/Eval 文件 | — |
| P3 运维方 | P3·运行观察面：锁外准备超时返回 `409 (holder: null)` 导致现场误判“孤儿写锁”且无环境变量调优准备预算。P3·交付运维面：未触碰部署/升级/备份恢复链路 | P3·运行观察面：可通过 `504` vs 四类 `409`、脱敏 `PublicBusyHolder`（含 `lockAgeMs`）与单行结构化 warn 日志快速定位根因，并可用 `LUCY_ACCESS_WRITE_PREPARE_BUDGET_MS` 调优预算。P3·交付运维面：不改锁文件格式与持久化 Schema，升级/回滚零迁移成本 | `P3·运行观察面 ↑／P3·交付运维面 ＝` | `SC-07`–`SC-09`、`RSDP-07`–`RSDP-09`、Spec D4/D5/D7/D8；P3·交付运维面未改部署脚本与锁文件协议 | — |
| P4 管理层 | 消费概览、审计摘要与业务报告；本变更未触碰概览指标、报告刷新或口径质量统计 | 与变更前一致，概览与业务结果面无行为变化 | `＝` | 未触碰概览/报告/审计汇总指标路径（本次仅改角色行策略预检、Agent 启用复核与授权写预算/错误映射） | — |

---

## 8. Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: 无（沿用「角色」「Agent」「行策略预览」「停用 Agent」「写锁」等既有产品术语；`ACCESS_WRITE_PREPARATION_TIMEOUT`、`ACCESS_WRITE_BUSY`、`lock_held`、`connection_fence_busy`、`admission_capacity_exhausted`、`candidate_rebuild_exhausted`、`disabledSkippedAgents` 均为接口机器字段，前端展示时须使用规范中文文案，禁止暴露“孤儿写锁”“票据池”“PublishCoordinator”等内部实现术语）。

---

## 9. 修订记录

| 版本 | 日期 | 变更摘要 |
| --- | --- | --- |
| `v1.0-rc1` | `2026-12-21` | 初版正式 Spec：基于 `LUCY-038` / `LUCY-039` 现场取证与源码实证，完成 Track A/B 完整交互合同、双阶段预算与错误码解耦设计及 SC-01–SC-10 验收标准。 |
| `v1.0-rc2` | `2026-12-21` | R1 对抗性审阅修订：修正 `PATCH` 路由与 `row-policy-routes.ts` 流式序列化点（R1-F01）；对齐 `PublicBusyHolder` 脱敏边界并增量计算 `lockAgeMs`（R1-F02）；源头在 `computeCompleteImpact` 排除停用 Agent 以消除保存阶段 `impact_changed` 炸弹（R1-F03）；补齐 `connection_fence_busy` 与 `candidate_rebuild_exhausted`（R1-F04）；复用 `previewWrittenAgent` 并增加锁内复核（R1-F05）；统一 `{ ok: false, error }` 响应信封（R1-F06）。 |
| `v1.0-rc3` | `2026-12-21` | R2 对抗性审阅修订：将预算解耦精准锚定至 AsyncLocalStorage 编辑预算并补齐 `handleWalRolePatch` WAL 路径（R2-F01）；`collectAffectedGrantTables` 跳过停用 Agent 防幽灵表膨胀（R2-F02）；补齐 `apiClient.ts` 非 JSON `504` 兜底与 `X-Lucy-Error-Code` 响应头（R2-F03）；覆盖 `display`/`confirmationOnly`/`requestedOnly` 三模式披露与并发启用拒收闭包（R2-F04）；增加协作式中止与票据滞后释放防重试 OOM（R2-F05）；按 `lint-spec-docs.mjs` 重构交互合同/元素清单/交互评审文法（R2-F06）。 |
| `v1.0-rc4` | `2026-12-21` | R3 终审修订：修正交互合同「状态」行内嵌全角分号导致的 8 段 lint 违规（R3-F04）；完成 Spec/Plan/Backlog/UAT 全套件与 R1/R2/R3 三轮审阅口径及索引统一。 |
| `v1.0` | `2026-12-21` | S2 独立终审修订并确权（[`2026-12-21-req0294-s2-final-review.md`](../reviews/2026-12-21-req0294-s2-final-review.md)）：按 `user-personas.md` §5.1 重写「受影响画像」为标准 4 画像 6 列模板（S2-F01）；明确 D2 重启用逐表聚合 `failedTables` 契约以消除 `previewWrittenAgent` 单字符串短路歧义（S2-F02）；补齐最低充分夹具档 `lean` 与复用策略声明及 `scale-baseline.md` §0 引用（S2-F03）；校正源码行号与 UAT `RSDP-04` 元素编号引用（S2-F04）；完成交互评审 Q1–Q6 全部「通过」并推进至 S2 终稿确权（待 S3 开发授权）。 |
