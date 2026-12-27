# 角色保存超时语义澄清与停用 Agent 行策略预览放行 实施计划（Plan）

| 元数据 | 内容 |
| --- | --- |
| 文档类型 / 版本 | Plan / v1.0 |
| 稳定 ID | REQ-0294 |
| 阶段 | S5 |
| 日期 | 2026-12-21 |
| 架构对齐 | AUTH-02 · 治理面 §2 |
| 状态 | S5｜v1.0 功能合同已收口（2026-12-23，测试台 **PASS WITH GAP**，[跑次](../qa/uat/suites/role-save-disabled-agent-preview/runs/2026-12-23-req0294-lean-uat/report.md)，[收口记录](../reviews/2026-12-23-req0294-s5-closure-record.md)；配对 Spec [v1.0](../specs/lucy-20261221-req0294-role-save-timeout-clarity-and-disabled-agent-preview-spec.md)；PR #188 代码已合入 `main`；≠ 可上线） |
| 授权边界 | 当前处于 S2 终稿已确权阶段，尚未获得委托人 S3 开发授权，严禁修改任何运行态代码；仅在获得委托人明示 S3 开发授权后启动 T1–T6；严格遵守不改 `acl.ts` 停用拦截、不改锁文件格式、不破坏 `REQ-0143` `PublicBusyHolder` 脱敏边界、不新增强制解锁页面；≠ 可上线 |
| 验收 | Spec SC-01–SC-10（停用 Agent 预览源头过滤/防幽灵表/三模式披露、重启用锁外+锁内逐表复核、运行态安全红线零回归、Legacy/WAL 双路径 504 准备超时与 409 全路径语义净化及脱敏 `holder`、`apiClient.ts` 非 JSON `504` 兜底与草稿保留）；S3 后按本 Plan T1–T6 及 `UAT-SUITE-ROLE-SAVE-DISABLED-AGENT-PREVIEW`（夹具档 `lean`）执行 |
| 主 Spec | [REQ-0294 Spec](../specs/lucy-20261221-req0294-role-save-timeout-clarity-and-disabled-agent-preview-spec.md) |
| 审阅记录 | [R1](../reviews/2026-12-21-req0294-adversarial-review-r1.md) · [R2](../reviews/2026-12-21-req0294-adversarial-review-r2.md) · [R3](../reviews/2026-12-21-req0294-adversarial-review-r3.md) · [S2 独立终审](../reviews/2026-12-21-req0294-s2-final-review.md) |
| 关联 | [REQ-0294 Backlog](../backlog/entries/REQ-0294-role-save-timeout-clarity-and-disabled-agent-preview.md) · [`UAT-SUITE-ROLE-SAVE-DISABLED-AGENT-PREVIEW`](../qa/uat/suites/role-save-disabled-agent-preview/suite.md) |

## 目标

在不放松运行态停用 Agent fail-closed 安全红线、不修改发布协调锁文件格式、不破坏 `REQ-0143` 脱敏边界、不新增运维强制解锁页面的前提下，彻底消除 `LUCY-038`（角色保存锁外准备超时误报 `409 ACCESS_WRITE_BUSY (holder: null)`）与 `LUCY-039`（角色行策略预览遇 `enabled: false` 停用 Agent 整批失败阻断 `confirmation` 签发）两类生产阻断故障，使权限收口主路径具备清晰的错误归因、可预测的超时预算与透明的停用 Agent 披露/重启用防线。

## 开工前置

1. **S2 终稿确权（已完成）**：独立终审已确认 Spec `v1.0` 的双阶段独立预算（默认 45s 准备预算 + 15s 锁等待预算，覆盖 Legacy/WAL 双路径）、`504 ACCESS_WRITE_PREPARATION_TIMEOUT` 与 `409 ACCESS_WRITE_BUSY`（全量 4 类 `reason` 与脱敏 `PublicBusyHolder`）错误契约，以及停用 Agent 源头过滤与重启用逐表双阶段复核契约（见 [S2 独立终审](../reviews/2026-12-21-req0294-s2-final-review.md)）。
2. **S3 开发授权（待获取）**：须由委托人明示 S3 开发授权后方可修改运行代码；未获授权前仅维护文档与三账一致性。
3. **安全红线复核**：开工前确认 `webui/server/proxy/acl.ts`（第 2955、4065、5933、6105、6648 行）处于只读禁改范围，并核对运行态停用 Agent 回归套件可正常执行。
4. **UAT 环境与夹具**：S3 实施完成后按 `UAT-SUITE-ROLE-SAVE-DISABLED-AGENT-PREVIEW` 在最低充分夹具档 `lean`（复用已有卷＋小批量自建测试角色/Agent，水位定义见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)）+ 真实 Chrome `1920×1080` + 纯 MCP 客户端下实跑 `RSDP-R0` 与 `RSDP-01`–`RSDP-10`。

## 1. 实施策略与波次划分

本需求拆分为 **3 个顺序波次（6 个原子任务 T1–T6）**，坚持“后端契约先闭环 → 前端分级呈现 → 端到端与安全红线回归”的顺序，确保每一步都可独立回滚、独立验证。

> **阶段门禁声明**：当前处于 `S2` 终稿已确权阶段，尚未获 `S3` 开发授权，**禁止修改任何运行态代码**。以下 T1–T6 仅在获得委托人明确 `S3` 开发授权后启动。

### Wave 1：后端域契约与安全门禁（T1、T2、T3，可并行开发后合流）

#### T1（Track A）：行策略预检源头过滤停用 Agent、防幽灵表膨胀、对齐 `confirmation` 与三模式披露
- **归属文件**：
  - `webui/server/proxy/row-policy-preview.ts`（`collectAffectedGrantTables`、`computeCompleteImpact`、`traverseSessionTables`、`RowPolicyPreviewSession`、`RowPolicyPreviewOutcome`）
  - `webui/server/admin/row-policy-routes.ts`（`serializeRowPolicyPreviewSuccessBody`）
  - `webui/server/__tests__/row-policy-preview.test.ts`
- **关键改动**：
  1. 在 `collectAffectedGrantTables`（`row-policy-preview.ts:502-547`）第 2 步跳过 `user.enabled === false`，防止停用 Agent 将无关宽角色表拖入 `impact.tables`（第 1 步角色自身表不变）。
  2. 在 `computeCompleteImpact`（`row-policy-preview.ts:565-645`）源头剔除 `user.enabled === false` 出 `impact.agentIds`（保证 `confirmation.affectedAgentIds` 与 `previewedAgentIds` 一致，避免保存阶段第 5 步报 `impact_changed`），同时收集去重并按 `agentId` 升序排序的 `disabledSkippedAgents`。
  3. `traverseSessionTables` 仅对活跃 Agent 执行 `resolveAgentOnce` → `resolvePreviewAgentFinalRows`，保持任一活跃 Agent 失败时的 fail-closed 阻断行为；活跃 Agent 全部成功（含 0 个活跃 Agent）时正常签发 `confirmation`。
  4. 同步更新 `RowPolicyPreviewOutcome` 与 `webui/server/admin/row-policy-routes.ts:116-158` 的 `serializeRowPolicyPreviewSuccessBody`（覆盖 `display`、`confirmationOnly: true`、`requestedOnly: true` 三种模式），输出 `disabledSkippedCount` 与 `disabledSkippedAgents`。
  5. 更新 `webui/server/__tests__/row-policy-preview.test.ts:1160-1189` 既有旧契约用例，新增混合 Agent（含防幽灵表、三模式披露、携 `confirmation` 提交保存通过、预览后并发启用拒收）、全停用 Agent、活跃 Agent 失败覆盖用例（对应 `SC-01`、`SC-02`、`SC-03`）。
- **硬红线**：不得修改 `webui/server/proxy/acl.ts` 中的 `!agent.enabled` 拦截分支。

#### T2（Track A）：停用 Agent 重新启用时的行策略合法性复核（锁外预检 + 锁内复核）
- **归属文件**：
  - `webui/server/admin/agents.ts`（`PATCH /api/admin/agents/:userId`，lines `1487-1501`、`2860-2878`、`2893-3056`）
  - 新增/补充单测：Agent 重启行策略合规校验测试（覆盖仅切 `enabled: true` 且 `constraints` 为空路径、多表受阻全量清单与并发角色改坏的锁内复核）
- **关键改动**：
  1. 在 `PATCH /api/admin/agents/:userId` 将 `enabling`（`patch.enabled === true && existingUser.enabled === false`）纳入行策略复核触发条件；针对 `previewWrittenAgent` 单字符串短路限制，对受影响 `scoped` 行策略表逐表求值聚合 `failedTables`（按 `tableKey` 升序去重，非表级解析失败以 `tableKey: "*"` 透出）。
  2. 在 `commitAgentPatch` 锁内重读 `freshConfig` 后对 `enabling` 跃迁再次执行同一复核（覆盖 legacy 文件模式与 WAL 模式），消除 TOCTOU 窗口。
  3. 若任一绑定表存在不合法行策略，中止保存并返回 `{ ok: false, error: { code: "AGENT_REENABLE_ROW_POLICY_BLOCKED", detail: { agentId, failedTables } } }`（`409`）；合规时放行保存（对应 `SC-05`）。
  4. 回归运行态安全红线套件：`mcp-disabled-agent-all-methods.test.ts`、`mcp-admission-all-methods.test.ts`、`req0200-auth-guard-order.test.ts`（对应 `SC-06`）。

#### T3（Track B）：AsyncLocalStorage 预算解耦（Legacy + WAL 双路径）+ 协作中止与票据滞后释放 + 全路径错误码净化
- **归属文件**：
  - `webui/server/runtime/authorization-write-liveness.ts`
  - `webui/server/admin/access-roles-agent-concurrent-edit.ts`
  - `webui/server/admin/roles.ts`（`handleWalRolePatch` 锁外准备预算接入）
  - `webui/server/publish-coordinator.ts`
  - `webui/server/__tests__/roles-agent-access-write.test.ts`
- **关键改动**：
  1. 在 `authorization-write-liveness.ts` 新增 `ACCESS_WRITE_PREPARATION_TIMEOUT_CODE = "ACCESS_WRITE_PREPARATION_TIMEOUT"` 与可配置的 `PREPARATION_WALL_BUDGET_MS`（默认 `45_000ms`，环境变量 `LUCY_ACCESS_WRITE_PREPARE_BUDGET_MS`，合法区间 `5_000..300_000`，非法值回退默认并打 warn 日志），保留 `LOCK_WAIT_BUDGET_MS = 15_000` 专用于发布锁等待。
  2. 在 `runRolesAgentMutationRequest` 的 AsyncLocalStorage 编辑预算上下文（覆盖 legacy `PATCH /api/admin/roles/:roleId` 与 `PATCH /api/admin/agents/:userId` 锁外准备全链路）以及 `handleWalRolePatch` 锁外预检阶段，统一按 `PREPARATION_WALL_BUDGET_MS` 计时并透传协作式 `aborted` 探测；超时返回 `504` 标准信封 + `Retry-After` + `Cache-Control: no-store`（不新增 `X-Lucy-*` 自定义头；非 JSON `504` 由 `apiClient.ts` 兜底为 `GATEWAY_TIMEOUT` 并保留 `Retry-After`）。
  3. 并发候选票据严格滞后释放至底层准备 Promise `settled`，防止 504 后立即重试引发在途编译叠加 OOM。
  4. 锁外准备成功后进入 `runRolesAgentPublishWindow` 时，**独立起算** `lockDeadlineAt = performance.now() + LOCK_WAIT_BUDGET_MS` 再进入 `withPublishCoordinator`。
  5. 全路径净化 `409 ACCESS_WRITE_BUSY` 并坚守 `REQ-0143` `PublicBusyHolder` 脱敏边界：
     - `lock_held`：保证非空脱敏 `holder`（`{ kind, acquiredAt, phase?, lockAgeMs? }`，严禁泄露 `operationId`/`pid`）；若抛出瞬间锁已释放则自动复读/重试一次。
     - `connection_fence_busy`：`withRolesAgentConnectionFence` 返回 `{ kind: "connection_capability_fence", acquiredAt }`。
     - `admission_capacity_exhausted` 与 `candidate_rebuild_exhausted`：显式携带 `detail.reason` 且 `holder: null`。
  6. 补充结构化诊断 warn 日志（含 `operationId`、`roleId`、`phase`、`elapsedMs`、`budgetMs`、`reason`、`holderOperationId`、`tableSelectorCount`、`boundAgentCount`），并在 `roles-agent-access-write.test.ts` 补齐 `SC-07`、`SC-08`、`SC-09` 单测。

---

### Wave 2：前端分级提示与草稿保留（T4、T5，依赖 Wave 1 契约稳定）

#### T4（Track A）：WebUI 行策略预览弹层停用披露与 Agent 重启阻断提示
- **归属文件**：
  - 角色行策略预览弹层组件及 API 类型定义
  - Agent 列表/详情启用切换交互处理
- **关键改动**：
  1. 消费 `disabledSkippedCount` / `disabledSkippedAgents`，当 `disabledSkippedCount > 0` 时渲染 E7 披露横幅（数量、前 3 个名称、展开全部、重启复核提示），且不禁用主确认按钮（对应 `SC-04`）。
  2. 消费 `409 AGENT_REENABLE_ROW_POLICY_BLOCKED`，保持启用开关处于关闭态并内联展示冲突表清单与修复指引（对应 `SC-05`）。

#### T5（Track B）：WebUI 保存错误分级映射、`apiClient.ts` 非 JSON `504` 兜底与草稿保护
- **归属文件**：
  - `webui/src/lib/rolesAgentAccessWrite.ts`
  - `webui/src/lib/apiClient.ts`
  - 角色编辑保存反馈展示区与对应前端单测
- **关键改动**：
  1. 在 `apiClient.ts` 中为代理改写的非 JSON / HTML `504` 提供网关超时兜底映射，避免误报 `INVALID_RESPONSE`（「响应格式无效。」），且写路径不触发静默自动重试。
  2. 在 `rolesAgentAccessWrite.ts` 区分映射 `ACCESS_WRITE_PREPARATION_TIMEOUT`（504）、`ACCESS_WRITE_BUSY`（`lock_held` / `connection_fence_busy` / `admission_capacity_exhausted` / `candidate_rebuild_exhausted`）与 `ACCESS_WRITE_PREPARATION_LIMIT`，输出 Spec D6 中文文案。
  3. 确保所有可重试错误均完整保留用户未保存的 `tableSelectors` 与其他表单字段，提供显式“重试保存”操作（禁止静默自动重试，对应 `SC-10`）。

---

### Wave 3：全链路测试与 UAT 验证（T6）

#### T6：单测全绿 + 精简 Docker / 真实 Chrome / 纯 MCP 实跑 UAT
- 运行后端与前端全量相关单测与类型检查。
- 按 [`UAT-SUITE-ROLE-SAVE-DISABLED-AGENT-PREVIEW`](../qa/uat/suites/role-save-disabled-agent-preview/suite.md) 在精简 Docker + 真实 Chrome 1920×1080 + 纯 MCP 客户端下执行 `RSDP-R0` 及 `RSDP-01`–`RSDP-10`，沉淀证据并更新 UAT 索引与 `e2e-ledger.md`。

---

## 2. 测试矩阵

| 层级 | 测试文件 / 套件 | 覆盖目标 |
| --- | --- | --- |
| 后端单测（Track A） | `webui/server/__tests__/row-policy-preview.test.ts` | `SC-01`, `SC-02`, `SC-03` |
| 后端单测（Track A 重启） | Agent 重启行策略复核测试（新增或合入既有 agents 测试） | `SC-05` |
| 后端安全红线回归 | `mcp-disabled-agent-all-methods.test.ts`, `mcp-admission-all-methods.test.ts`, `req0200-auth-guard-order.test.ts` | `SC-06`（零回归） |
| 后端单测（Track B） | `webui/server/__tests__/roles-agent-access-write.test.ts` | `SC-07`, `SC-08`, `SC-09` |
| 前端单测（Track A/B） | `rolesAgentAccessWrite.test.ts` + `apiClient.test.ts` + 预览横幅组件测试 | `SC-04`, `SC-10` |
| 端到端 UAT | `UAT-SUITE-ROLE-SAVE-DISABLED-AGENT-PREVIEW`（`RSDP-R0`, `RSDP-01`–`RSDP-10`） | `SC-01`–`SC-10` 全链路 |

---

## 3. 回滚与降级方案

- **Track B 预算调优**：运维可通过环境变量 `LUCY_ACCESS_WRITE_PREPARE_BUDGET_MS`（合法区间 `5_000..300_000`，非法值安全回退默认 `45_000` 并记 warn 日志）在不发版情况下动态调整锁外准备预算，应对超大数据源场景。
- **整体代码回滚**：Wave 1–2 不涉及数据库 Schema 迁移、锁文件格式变更或持久化文件格式破坏，任一异常均可直接按 commit revert 回滚，不影响既有角色与 Agent 配置文件。

---

## 验收

- 以 Spec SC-01–SC-10 为准：Track A 行策略预览源头过滤停用 Agent、防幽灵表膨胀、三模式披露 `disabledSkippedAgents`、重启用锁外+锁内复核与运行态安全红线零回归；Track B Legacy/WAL 双路径锁外准备预算（45s）与锁等待预算（15s）独立计时、协作中止与票据滞后释放、`504 ACCESS_WRITE_PREPARATION_TIMEOUT` 与 `409 ACCESS_WRITE_BUSY` 全量 `reason` 语义净化与脱敏 `holder`、`apiClient.ts` 非 JSON `504` 兜底与前端分级提示及草稿完整保留。
- 安全红线回归：`mcp-disabled-agent-all-methods.test.ts`、`mcp-admission-all-methods.test.ts`、`req0200-auth-guard-order.test.ts` 及纯 MCP `RSDP-06` 100% 通过。
- 前台浏览器验证：真实 Chrome `1920×1080` 按 Spec 元素清单 E1–E18 实测并留证；未执行前不得宣称已完成。

## 完成定义

- Spec 经 S2 终稿确权并获 S3 开发授权后，T1–T6 全部实施完成且前后端单测与类型检查全绿。
- UAT 套件 `UAT-SUITE-ROLE-SAVE-DISABLED-AGENT-PREVIEW`（`RSDP-R0` 与 `RSDP-01`–`RSDP-10`）实跑全绿，证据回填至 `docs/qa/uat/INDEX.md` 与 `docs/governance/e2e-ledger.md`。
- `REQ-0294` 的 Backlog、Spec、Plan 与问题台账（`LUCY-038`/`LUCY-039`）状态同步；不虚标 S5。

## 浏览器验证

- 路由：/admin/roles/:roleId、/admin/agents
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18
- 证据：未执行
