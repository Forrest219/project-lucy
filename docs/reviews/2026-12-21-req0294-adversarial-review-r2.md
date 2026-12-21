# REQ-0294 对抗性审阅报告（第 2 轮 / R2：并发竞态、WAL/Legacy 双路径、HTTP 504 网关与交互合同门禁审计）

| 元数据 | 内容 |
| --- | --- |
| 审阅对象 | `REQ-0294` 正式优化 Spec 套件（`v1.0-rc2` → `v1.0-rc3`） |
| 审阅轮次 | 第 2 轮（共 3 轮） |
| 审阅日期 | 2026-12-21 |
| 审阅模式 | 并发竞态、双存储路径、传输网关与门禁文法对抗性审阅（Grade A 实证，零运行代码改动） |
| 审阅覆盖源码 | `webui/server/admin/roles.ts`、`webui/server/proxy/row-policy-preview.ts`、`webui/src/lib/apiClient.ts`、`scripts/lint-spec-docs.mjs` |
| 结论 | 发现 **6 项实质性缺陷**（2 Critical、3 High、1 Medium），全部已回写至 `v1.0-rc3` 闭环；进入第 3 轮（UAT 可执行性、Plan DoD/回滚、三账一致与全量门禁零告警终审）。 |

---

## 1. 发现清单（全量 Grade A 源码实证）

| 编号 | 级别 | 位置（`v1.0-rc2`） | 源码实证与对抗性缺陷 | 处置与 `v1.0-rc3` 修订 |
| --- | --- | --- | --- | --- |
| `R2-F01` | **CRITICAL** | Spec D4 / Plan T3 | **锁外准备真实调用链识别不精确 + WAL 路由剖面（`handleWalRolePatch`）完全绕过 `runRolesAgentMutationRequest`**：<br>1. 实查 `webui/server/admin/roles.ts:5080-5185`：`PATCH /api/admin/roles/:roleId` 的 legacy 路径并不调用 `prepareAccessCandidateOutsideLock`，而是由 `runRolesAgentMutationRequest` 提前设置 AsyncLocalStorage 预算，再执行 `executeRequest`（内部执行 `resolveCatalogReuseForRolePatch` → `loadSourceMapSnapshot({ fresh: true })` → `resolveRoleForWrite` → `buildRoleGateInput` → `readRolesAgentCompileInputsDigest`），最后进入 `runRolesAgentPublishWindow`。<br>2. 更严重的是，当启用 `options?.walRoleRoutes` 时（`roles.ts:5089`），路由直接返回 `handleWalRolePatch(...)`，**完全绕过了 `runRolesAgentMutationRequest`**！若仅在 `runRolesAgentMutationRequest` 做预算解耦，WAL 模式下慢准备仍会在 `runRolesAgentPublishWindow` 误报 `409 ACCESS_WRITE_BUSY`。 | 修订 Spec D4 与 Plan T3：明确预算解耦作用于 **AsyncLocalStorage 编辑预算上下文**（覆盖 `runRolesAgentMutationRequest` 内的锁外准备全链路，以及 `handleWalRolePatch` 的锁外预检阶段），在进入 `runRolesAgentPublishWindow` 前检查准备预算并在入锁时独立起算 `LOCK_WAIT_BUDGET_MS`（15s），确保 legacy 与 WAL 双路径口径完全一致。 |
| `R2-F02` | **CRITICAL** | Spec D1 / Plan T1 | **`collectAffectedGrantTables` 中停用 Agent 跨角色桥接引发「幽灵影响表」膨胀与跨角色误伤**：<br>1. 实查 `row-policy-preview.ts:449-468`：`collectAffectedGrantTables` 第 2 步遍历 `before` / `after` 的全部 `config.users`，未跳过 `user.enabled === false`。<br>2. 若某停用 Agent 同时绑定了本次修改的小角色 `role_A` 与另一个 2,000 表的宽角色 `role_B`（且无任何活跃 Agent 同时持有两者），停用 Agent 会把 `role_B` 的全部 2,000 张表拖入 `impact.tables`，不仅导致预览无谓膨胀（放大 `LUCY-038` 超时风险），若 `role_B` 某表有配置异常还会直接阻断 `role_A` 的预览。 | 修订 Spec D1 与 Plan T1：在 `collectAffectedGrantTables` 第 2 步跳过 `user.enabled === false` 的停用 Agent；第 1 步（`changedRoleIds` 自身授权表）保持不变，确保即便全停用角色仍对其自身表集完成预览与 `confirmation` 签发。 |
| `R2-F03` | **HIGH** | Spec D4 / D6 / D8 / Plan T5 | **HTTP `504` 在反向代理（Nginx/ALB）下被 HTML 改写时，`apiClient.ts` 会误判为 `INVALID_RESPONSE`（「响应格式无效。」）**：<br>1. 实查 `webui/src/lib/apiClient.ts:75,216-226`：`isGatewayHtmlResponse` 仅识别 `502` 与 `503`，不识别 `504`。<br>2. 生产环境反向代理若配置 `proxy_intercept_errors on`，将上游 `504` JSON 替换为 HTML 超时页后，`apiRequest` 尝试 `response.json()` 失败，会抛出 `INVALID_RESPONSE`（「响应格式无效。」），掩盖超时语义并破坏草稿保留体验。 | 修订 Spec D4/D6/D8 与 Plan T3/T5：<br>1. 后端 `504 ACCESS_WRITE_PREPARATION_TIMEOUT` 附带 `Cache-Control: no-store` 与 `X-Lucy-Error-Code: ACCESS_WRITE_PREPARATION_TIMEOUT` 响应头。<br>2. `webui/src/lib/apiClient.ts` 将非 JSON / HTML `504` 纳入网关超时兜底映射（区分于 `INVALID_RESPONSE`），并确保写路径不触发静默自动重试、完整保留草稿。 |
| `R2-F04` | **HIGH** | Spec D1 / D2 / SC-01 / Plan T1 | **确认竞态（预览时停用 → 保存前被并发启用）与三种预览模式（`display` / `confirmationOnly` / `requestedOnly`）披露覆盖核验**：<br>1. 核验 `verifyRowPolicyPreviewConfirmation`（`row-policy-preview.ts:1165-1310`）：严格重算路径通过 `impactDigest` 比对天然拦截“预览时停用、保存前启用”的并发漂移；B-2 fast-path 通过 `rolesAgentsDigest`（涵盖 `users[].enabled`）触发 `authority_drift` 拦截，安全闭包成立。<br>2. 但 `row-policy-preview.ts:942-960` 存在 `display`、`confirmationOnly: true`（角色详情页实际提交前调用）、`requestedOnly: true` 三种分支，`v1.0-rc2` 未明确 `requestedOnly: true` 是否同样回传 `disabledSkippedAgents`。 | 修订 Spec D1 与 Plan T1：明确三种预览模式（`display`、`confirmationOnly: true`、`requestedOnly: true`）均返回一致的 `disabledSkippedCount` / `disabledSkippedAgents`（`requestedOnly: true` 维持不签发 `confirmation`），并补充“预览时停用 → 保存前被并发启用 → 保存拒收 `impact_changed`/`authority_drift`”的后端并发单测断言。 |
| `R2-F05` | **HIGH** | Spec D4 / 风险与门禁 / Plan T3 | **Node.js `Promise.race` 超时无法中止在途编译任务，立即释放票据会引发用户点击重试后的内存叠加风暴**：<br>1. `v1.0-rc2` 伪代码在 `candidate.timedOut` 后立即 `finally { releaseCandidateTicket() }`，但后台未完成的 `loadSourceMapSnapshot({ fresh: true })` / `resolveRoleForWrite` 仍在占用事件循环与堆内存。<br>2. 若管理员看到 504 后立即连续点击重试，多个在途编译会在进程内叠加触发 OOM。 | 修订 Spec D4、第 6 节风险与 Plan T3：<br>1. 向锁外准备链路透传协作式中止探测 `aborted: () => boolean`（复用 `row-policy-preview.ts:579-592` 已验证的 `yieldToEventLoop` + `aborted` 模式），超时后在下一个协作切片尽快退出。<br>2. 候选票据严格绑定至底层准备 Promise 真正退出（`settled`）后才释放，避免重试叠加踩踏堆内存。 |
| `R2-F06` | **MEDIUM** | Spec 交互合同 / 元素清单 / 交互评审 / Plan 浏览器验证 | **`interaction-contract` 机器门禁存在 5 处文法违规（`git add` 后将直接阻塞 CI）**：<br>实查 `scripts/lint-spec-docs.mjs:1214-1231,1520-1615`：<br>1. `基准页` 白名单仅允许 `/admin/tokens`、`/catalog`、`/skills`、`/connections/enabled-tables`、`/admin/agents`，`/admin/roles` 不合法（应为 `/admin/agents`）。<br>2. `主动作` 必须同时包含 `primary` 与 `不做`。<br>3. `状态维度` 必须包含精确短语「同一状态维度不得互相否定」。<br>4. `元素清单` 必须采用 `- E1｜<路由>｜<元素>｜...｜...` 五段全角竖线格式，并覆盖路由下全部非不适用状态及「主动作」「决定信息」。<br>5. `交互评审` 必须采用 `REVIEW_LABELS` 规定的 Q1–Q6 精确标签与 `未评`/`通过` 格式；Plan `浏览器验证` 的 `状态` 须与 `E1、…、En` 完全一致。 | 在 `v1.0-rc3` 中将 Spec 的「交互合同」「元素清单」「交互评审」与 Plan 的「浏览器验证」严格按 `lint-spec-docs.mjs` 文法重构（原 Q1–Q6 技术设计决策迁入第 2.3 节「关键设计权衡」，保留全部信息不丢失），确保 `lint-spec-docs.mjs --file` 严格模式 0 报错、0 告警。 |

---

## 2. 本轮修订追踪

- **Spec**：`v1.0-rc2` → `v1.0-rc3`（重写交互合同/元素清单/交互评审以满足门禁文法；将设计权衡 Q1–Q6 保留至 §2.3；更新 D1 覆盖 `collectAffectedGrantTables` 与三模式披露；更新 D4 覆盖 AsyncLocalStorage 预算、WAL 双路径与协作中止/票据滞后释放；更新 D6/D8 覆盖 `apiClient.ts` 非 JSON `504` 兜底；更新修订记录）。
- **Plan**：`v1.0-rc2` → `v1.0-rc3`（同步 T1/T3/T5 改动项与单测覆盖，同步「浏览器验证」`E1`–`E27` 清单）。
- **UAT**：同步更新 `cases.md`（补充 `RSDP-01` 确认 `confirmationOnly` 披露与 `RSDP-07` `X-Lucy-Error-Code` 响应头断言）。
