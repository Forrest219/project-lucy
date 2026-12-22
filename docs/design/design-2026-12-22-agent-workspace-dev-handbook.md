# 加工空间与看板托管：开发手册

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 开发手册 / v0.3-draft |
| 日期 | 2026-12-22 |
| 关联需求 | [REQ-0304](../backlog/entries/REQ-0304-agent-workspace-and-dashboard-hosting.md) |
| 配对文档 | [架构方案](design-2026-12-22-agent-workspace-and-dashboard-hosting.md) · [Spec](../specs/lucy-20261222-agent-workspace-and-dashboard-hosting-spec.md) · [Plan](../plans/lucy-20261222-agent-workspace-and-dashboard-hosting-plan.md) |
| 架构对齐 | MCP §6.1 · MCP §6.3 · MCP §6.5 · AUTH-02 · AUTH-06 · AUTH-07 · AUTH-08 · AR-04 |
| 核对基线 | `main` @ `93c28f0`（`VERSION=0.43.0`） |
| 授权边界 | 仅文档。本手册不构成开发授权 |

> 给写代码的 Agent 用。Spec 写“要做成什么样”，本手册写“改哪里、按什么顺序、怎么验”。两者不一致时以 Spec 为准，并在 PR 里指出。

## 1. 开工规则

### 1.1 每个 PR 的固定流程

1. 读仓库根目录 `AGENTS.md`，再读 Spec 中本 PR 涉及的章节。
2. 从最新 `origin/main` 建独立 worktree 和短分支，分支名见各 PR。
3. 用第 9 节的命令跑一遍基线。基线本来就失败的，先记录，不要顺手修。
4. 先写测试，确认它因为功能缺失而失败，再写实现。
5. 跑本 PR 的“验收命令”，全部通过后提 PR。PR 描述写清：做了什么、对应哪些 SC、跑了哪些命令和结果、没验证什么。
6. **停下，等人评审合并。** 不自己合并，不接着做下一个 PR。

### 1.2 必须停下来问人的情况

- 五项架构边界（架构方案 §8）还没有裁定结论，或没有拿到运行代码的开发授权。
- PR 2 的隔离测试有任何一条不通过。
- 需要改侧边栏、二级菜单或页内分页 Tab。
- 同一个 PR 的 CI 第二轮仍失败。
- Spec 与现有代码对不上，且有多种改法。

### 1.3 禁止

- 直接推 `main`、强推、推 `v*` 标签、批准或合并自己的 PR。
- 为了让测试通过而放宽断言、跳过测试、调低门禁基线。
- 读取 `.ktx/secrets/`，连接任何真实业务库。
- 在提交里写内网地址、真实表名、账号、密码或业务数据。仓库是公开的。
- 出现 `SET ROLE`，或在 `workspace/src/sql/executor.ts` 之外执行用户 SQL。

## 2. 容易踩的坑

以下都来自源码核对或实测。行号以 `93c28f0` 为准，之后会漂移，请按符号名查找。

| # | 位置 | 现象 | 做法 |
|---|---|---|---|
| T1 | `mcp/tool-profile.ts` 的 `toInternalExecutionArgs` | 会把 `connection_id` 改成 `connectionId`，严格 Schema 随后报未知字段 | `Workspace` 分类直接返回原参数 |
| T2 | `proxy/mcp-proxy.ts` 的 `setAuditExecArgs`、`summarizeArgsForAudit`、`canonicalExecutionArgsRecord` | 参数原文进审计，SQL 会被存下来 | 三处都传 `redactWorkspaceArgs()` 的结果，见 5.4 |
| T3 | `admin/roles.ts` 的 `validateRoleShape` | `allow` 下未知键被拒绝，返回值会重建对象 | 放行并返回 `workspace` |
| T4 | `admin/roles.ts` 的 `mergeStoredOpsForPatch` | 有 4 个调用点：普通写入 2 个，WAL 写入 2 个 | 改函数本身，一次覆盖 4 处，两条路径都要有测试 |
| T5 | `admin/roles.ts` 的 `isToolOnlyRoleChange` | 不含 `workspace`，只改空间授权时会被当成“只改工具”，走错复用路径 | 加入比较字段 |
| T6 | `proxy/acl.ts` 的 `makePermissions` | 摘要字段一变，所有 Agent 的 `snapshotHash` 都变 | 只在 `workspaceGrants` 非空时加入摘要 |
| T7 | `proxy/acl.ts` 的 `classifyTool` 和 `absoluteDenyOrUnclassifiedReason` | 没登记的工具一律当成绝对禁止 | 增加 `Workspace` 分支。功能关闭时仍返回 `tool_unclassified:<tool>`，与基线一致 |
| T8 | `proxy/acl.ts` 的 `allowedToolNames` | 过滤函数结尾是 `return true` | `Workspace` 分支放在前缀判断之前 |
| T9 | `proxy/audit-privacy.ts` 的 `LUCY_FIXED_CODE_PREFIXES` | 没登记的错误码会被替换成占位符 | 登记全部 `workspace_*` 错误码 |
| T10 | `proxy/inquiry-feedback.ts` 的 `LOCAL_REASON_CATEGORY` | 没登记的错误码归为 `unknown`，用户看到笼统文案 | 逐个登记分类，见 5.5 |
| T11 | `admin/mcp-tools.ts` | 工具清单由旧别名生成。新工具没有别名，不会出现在普通工具勾选页 | 正是想要的结果，不要加别名。补一条测试固定下来 |
| T12 | `auth/oidc-client.ts` 的 `verifyIdToken` | 只返回 `sub`，没有邮箱 | 增加可选返回 `email`、`emailVerified`，现有调用方不变 |
| T13 | `web-security.ts` 的 `onSend` | 对所有响应写死 `X-Frame-Options: DENY` | 按路由配置选择，默认值逐字不变 |
| T14 | `scripts/gates/lucy-ci-workflow.test.mjs` | 固定 `spec-checks` 里只有 2 次 `npm audit` | 新建独立作业，见 PR 2 第 8 步 |
| T15 | `scripts/lint/server-sync-io-gate.mjs` | `webui/server/` 不允许新增同步文件读写 | 密钥文件用 `node:fs/promises` 读取 |
| T16 | 代理请求体上限 1 MiB | 大页面不能走 MCP | `page_html` 上限 256 KiB，更大的走上传地址 |
| T17 | PostgreSQL 建视图时不检查表权限 | 保存成功但一查就报错 | 先试跑，见参考代码 `trialRun` |
| T18 | 视图当前版本在 `pub`，被取代后移到 `archive` | 把物理位置存下来，下次发布后就失效 | 用 `physicalOf(name, version, currentVersion)` 现算 |
| T19 | 工具入参 Schema 顶层用联合类型 | 部分 MCP 客户端不接受顶层 `anyOf` | 扁平对象加 `superRefine` |
| T20 | 复制角色 | 会连同 `allow.workspace` 一起复制，造成空间冲突 | 复制时去掉该字段 |
| T21 | `admin/authorization-summary.ts` 的 `partitionToolsForDisplay` | 未知分类会落入“语义读取”组 | `Workspace` 分类跳过，由空间授权区单独展示 |
| T22 | 部分 npm 版本安装 `workspace` 依赖时报 `edgesOut` | 无法生成锁文件 | 用 `npm install --legacy-peer-deps` 生成一次锁文件，之后只用 `npm ci` |

## 3. 参考代码

随本手册另附一个 `参考代码` 目录，不在仓库里。已在 PostgreSQL 16、Node.js 22 上通过类型检查和 40 项测试，**没有**接入 Lucy 运行过。

| 文件 | 内容 | 用在 |
|---|---|---|
| `shared/workspace-contract.ts` | 9 个工具的 Schema、授权结构、错误码、信封 | PR 1，原样使用 |
| `workspace/src/control/migrations/0001_init.sql` | 控制库全部表、约束、不可变触发器 | PR 2，原样使用 |
| `workspace/src/space/provision.ts` | 建空间库和三个账号 | PR 2，原样使用 |
| `workspace/src/sql/executor.ts` | 执行用户 SQL、超时取消、错误转换、数值精度 | PR 2，原样使用 |
| `workspace/src/auth/service-token.ts` | 互签令牌 | PR 2；Lucy 侧在 PR 4 按同样规则实现一份 |
| `workspace/src/view/view-ddl.ts` | 试跑、草稿重建、发布、版本定位、依赖查询 | PR 3，原样使用 |
| `workspace/src/refresh/schedule.ts`、`claim.sql` | 下次更新时间、带租约的领取 | PR 5，原样使用 |
| `workspace/src/dashboard/embed.ts` | 把数据安全地放进页面 | PR 5，原样使用 |
| `workspace/test/*.test.ts` | 隔离、版本、合同、结构测试 | 随对应 PR 带入，不得删减断言 |
| `workspace/kestra/workspace_refresh.yml` | 定时流程 | PR 7，需在所选镜像上验证 |
| `deploy/compose/docker-compose.workspace.yml` | 部署 | PR 7，已通过 `docker compose config`，没有实际启动过 |

“原样使用”指先照搬并跑通测试，再接业务代码。确需修改时，在 PR 里说明原因。

## 4. 目录和约定

```text
webui/shared/workspace-contract.ts        共用合同（事实源）
webui/server/workspace/
  config.ts           读环境变量和密钥文件，决定功能是否开启
  grants.ts           解析 allow.workspace，匹配工具和空间
  authority.ts        生成授权结论
  descriptors.ts      tools/list 用的工具描述
  service-token.ts    签名和验签
  gateway.ts          调用后台服务
  audit-redaction.ts  审计脱敏
  internal-routes.ts  POST /api/internal/workspace/authority
  viewer-store.ts     查看账号和会话
  viewer-auth.ts      查看人登录
  viewer-routes.ts    查看、预览、上传
  admin-routes.ts     看板管理、查看账号管理
  frame.ts            隔离页面响应头
workspace/
  package.json  package-lock.json  tsconfig.json  Dockerfile
  src/
    server.ts  config.ts  contract.ts（副本）  errors.ts
    auth/       service-token.ts  jti-store.ts  kestra-auth.ts
    control/    db.ts  migrate.ts  migrations/  locks.ts  events.ts  plans.ts
    space/      provision.ts  registry.ts  crypto.ts
    sql/        executor.ts
    sync/       sources.ts  mysql.ts  postgres.ts  types.ts  load.ts
    dataset/    service.ts
    view/       view-ddl.ts  service.ts
    dashboard/  service.ts  embed.ts  page-check.ts  approval.ts  slug.ts
    refresh/    schedule.ts  claim.sql  tick.ts  worker.ts  execute.ts  notify.ts
    tools/      dispatch.ts
    routes/     internal.ts  health.ts
    cleanup.ts
  test/
  kestra/workspace_refresh.yml
deploy/compose/docker-compose.workspace.yml
skills/workspace-dashboard/SKILL.md
```

约定：

- TypeScript 严格模式，ESM，相对导入写 `.js` 后缀。
- 服务自己拼的标识符一律经过 `ident()`，值一律参数化。
- 业务错误只抛 `WorkspaceError`，由 `routes/internal.ts` 统一转成信封。其他异常返回 `workspace_unavailable`，细节只进日志。
- 日志字段白名单：`run_id`、`space`、`tool`、`code`、`duration_ms`、`step`。不记录 SQL、页面、数据行、连接串。
- 时间一律存 `timestamptz`，对外输出带时区的 ISO 8601。

### 后台服务的配置

除 Spec §10 的变量外，限制项使用以下名称，默认值见 Spec §9：

`WORKSPACE_MAX_DATASET_ROWS`、`WORKSPACE_MAX_SPACE_BYTES`、`WORKSPACE_MAX_VIEW_DEPTH`、`WORKSPACE_TRIAL_TIMEOUT_MS`、`WORKSPACE_COMPUTE_TIMEOUT_MS`、`WORKSPACE_RUN_TIMEOUT_MS`、`WORKSPACE_MAX_BINDINGS`、`WORKSPACE_MAX_RESULT_ROWS`、`WORKSPACE_MAX_SNAPSHOT_BYTES`、`WORKSPACE_MAX_PAGE_BYTES`、`WORKSPACE_MAX_DASHBOARDS`、`WORKSPACE_RUN_CONCURRENCY`、`WORKSPACE_TRIAL_CONCURRENCY`。

配置在启动时用 zod 校验。缺密钥、密钥短于 32 字节、三个密钥有重复，都直接退出并打印变量名，不打印值。

### 来源配置 `sources.yaml`

```yaml
sources:
  billing:                       # 与 Lucy 的连接标识一致
    type: mysql                  # mysql | postgres | starrocks（实验性）
    host: db.example.internal
    port: 3306
    database: finance
    user: lucy_workspace_ro
    password_file: /run/secrets/source_billing_password
    tls: required                # required | disabled
```

启动时只检查格式，不连库。连接失败只影响对应来源的数据集。

## 5. Lucy 侧的关键接入

### 5.1 工具登记

`webui/server/mcp/tool-registry.ts`：

- `ToolRegistryClass` 增加 `"Workspace"`。
- 追加 9 条记录：`toolClass: "Workspace"`、`minLegacyGrant: []`、`legacyAliases: []`、`budgetTier: "none"`、`accessGrade: "control"`。`capabilityId` 为 `cap.workspace.<工具名>`，`operationNamespaceId` 为 `op.workspace.<工具名>`。写工具加 `write: true`。
- `domain`：`data_*` 用 `data`，`gov_*` 用 `governance`，`obs_*` 用 `observe`。
- 导出 `CANONICAL_WORKSPACE_TOOLS`。

`req0252-tool-registry-step-a.test.ts` 的总数由 24 改为 33，并断言其中 `Workspace` 正好 9 个。

标题和说明用中文，写清用途与下一步，例如：

| 工具 | 说明 |
|---|---|
| `data_workspace_get` | 查看我的加工空间：可引入的表、已有数据集、视图和看板，以及哪些能编辑。开始前先调用它 |
| `gov_dataset_apply` | 把一张已授权的表引入加工空间，之后可以在视图里直接使用。默认只预演 |
| `gov_view_apply` | 保存一个视图草稿。写一条 SELECT，直接用数据集名或视图名。会先试跑并返回样例 |
| `data_view_run` | 试跑一个视图，返回最多 200 行 |
| `gov_view_publish` | 把视图草稿发布为正式版本。看板只能使用已发布的视图 |
| `gov_dashboard_apply` | 新建或修改看板草稿：标题、数据、更新时间、查看人和页面。返回上传地址或预览链接 |
| `gov_dashboard_publish` | 发布看板，或退回到旧修订。发布会先更新一次数据，成功后才生效 |
| `gov_workspace_refresh_start` | 立即更新一个看板或数据集 |
| `obs_workspace_status_get` | 查看更新进度、失败原因和下一步 |

### 5.2 授权编译

`webui/server/proxy/acl.ts`：

```ts
// ToolClass 增加 "Workspace"
const WORKSPACE_TOOL_SET = new Set<string>(CANONICAL_WORKSPACE_TOOLS);

// CompiledRole 和 EffectivePermissions 各增加
workspaceGrants?: Array<WorkspaceGrant & { roleId: string }>;
```

- 编译角色时用 `workspaceGrantSchema.safeParse` 读取 `role.allow.workspace`。格式错误只丢弃这一项，不让整个角色编译失败，写一条警告日志。
- 角色的 `allow.tools` 里出现 `Workspace` 工具时，编译失败，原因 `workspace_tool_in_allow_tools`，做法与控制面工具一致。
- 多个角色的授权放进同一个数组，每条保留 `roleId`，不合并。
- 旧式 `user.allow` 直配返回空数组。
- `checkToolChannelOnly` 和 `authorizeAndRewrite` 各加一个分支，位置在 `CONTROL_PLANE_TOOL_SET` 分支之后：

```ts
if (WORKSPACE_TOOL_SET.has(toolName)) {
  if (!resolved.ok) return { allowed: false, reason: resolved.reason };
  const granted = (resolved.permissions.workspaceGrants ?? []).some((g) => g.tools.includes(toolName));
  return granted ? { allowed: true } : { allowed: false, reason: `workspace_not_granted:${toolName}` };
}
```

- `isWorkspaceFeatureEnabled()` 为假时：`absoluteDenyOrUnclassifiedReason` 对这 9 个工具返回 `tool_unclassified:<tool>`，`allowedToolNames` 不返回它们。

### 5.3 授权结论

`webui/server/workspace/authority.ts`：

```ts
export async function compileWorkspaceAuthority(roleId: string, actor: string): Promise<
  | { ok: true; authority: Authority }
  | { ok: false; code: "role_missing" | "grant_missing" | "unavailable" }
>;
```

1. 取当前已提交的策略配置。角色不存在返回 `role_missing`，没有 `allow.workspace` 返回 `grant_missing`。
2. 用 `previewRolePermissionsForAdmin(roleId)` 编译这一个角色。它默认会重读来源目录，成本较高，因此按“策略代次 + 角色标识”缓存结果，最多 64 条，代次变化即失效。
3. 取 `capabilities` 中 `tool` 为 `lucy_query` 或 `data_query_run` 的条目，按 `connectionId + schema + sourceName` 去重。
4. `rowGrantIsAll(rowGrant)` 为假 → `importable: false, reason: "row_restricted"`。
5. 用 `loadServingGeneration()` 取当前代次，对每张表取 `loadExposureSet`，再调 `exposureDecision`。不允许 → `exposure_unavailable`；`trimmed` → 把 `excluded` 转小写放进 `excluded_columns`。
6. `policy_version` 取编译结果的 `snapshotHash`。
7. 编译失败或抛错返回 `unavailable`，调用方一律按拒绝处理。

Agent 行限制：读取该 Agent 自身的 `agentConstraintsBySource`，与空间的表有交集时返回 `workspace_agent_constrained`。

### 5.4 代理分流

`webui/server/proxy/mcp-proxy.ts`，在 `if (rpcMethod === "tools/call" && toolName && isControlPlaneTool(toolName))` 之前插入。此处已完成认证、工具授权和参数解析，还没有进入问询预算和上游转发。

```ts
if (rpcMethod === "tools/call" && toolName && isWorkspaceTool(toolName) && isWorkspaceFeatureEnabled()) {
  const envelope = await invokeWorkspaceTool({ toolName, args: toolArgs, identity });
  // 以下照抄控制面分支：组装 JSON-RPC、写响应、recordRequestAudit、recordMcpTraceForTool、return
}
```

- `invokeWorkspaceTool`（`workspace/gateway.ts`）按 Spec §6 第 1 段实现，内部不抛异常，任何失败都返回信封。
- 出错时，响应同时带 `result.isError: true`，`data` 里保留 `code`、`message`、`next_step`、`detail`。
- 并发用独立的计数器，上限 8，等待队列 16，超出返回 `workspace_unavailable`。
- 写操作超时后不自动重试，`next_step` 写“用同一个 `idempotency_key` 再提交一次，不会重复执行”。

审计脱敏：

```ts
/** sql 和 page_html 换成 { bytes, sha256 }，其余字段原样保留。非 Workspace 工具直接返回原对象。 */
export function redactWorkspaceArgs(tool: string | undefined, args: unknown): unknown;
```

在工具名解析之后算出 `auditArgs`，用于解析段的 `setAuditExecArgs`、`summarizeArgsForAudit`，以及 `recordRequestAudit` 闭包里的 `setAuditExecArgs` 和 `canonicalExecutionArgsRecord`。

测试：带一段唯一标记的 SQL 发起调用，断言 `writeLog` 的全部调用参数、审计库文件和标准输出里都搜不到这段标记。

### 5.5 错误码分类

在 `LOCAL_REASON_CATEGORY` 登记：

| 分类 | 错误码 |
|---|---|
| `authorization` | `workspace_not_granted`、`workspace_agent_constrained`、`workspace_table_not_available`、`workspace_column_not_allowed`、`workspace_not_editable` |
| `input` | `workspace_space_required`、`workspace_invalid_arguments`、`workspace_relation_not_found`、`workspace_sql_rejected`、`workspace_dataset_too_large`、`workspace_result_too_large`、`workspace_object_not_found`、`workspace_object_in_use`、`workspace_upstream_not_published`、`workspace_page_rejected`、`workspace_plan_invalid`、`workspace_idempotency_conflict` |
| `availability` | `workspace_query_timeout`、`workspace_authority_unavailable`、`workspace_unavailable` |

### 5.6 角色保存

`webui/server/admin/access-config.ts` 的 `YamlRole.allow` 增加 `workspace?: WorkspaceGrant`。`webui/server/admin/roles.ts`：

- `validateRoleShape`：放行 `workspace`，用 `workspaceGrantSchema` 校验，返回值带上它。没有该字段时**不要**写出 `workspace: undefined`，避免改变现有快照。
- `mergeStoredOpsForPatch` 改名为 `mergeStoredGrantsForPatch`：`ops` 和 `workspace` 各自独立判断。请求没带该键则沿用已存的；带 `workspace: null` 表示删除。
- `isToolOnlyRoleChange` 增加 `workspace`。
- 新增 `workspaceGrantExpands(before, after): boolean`。以下任一情况为真：从无到有、改 `space`、增加工具、`edit` 由 `own` 改成 `space`、增加 `audience` 条目。为真时要求所有者，提示“仅所有者可新增或扩大加工空间授权”。
- 创建、修改两条路径的预检和最终提交都要查所有者，普通写入和 WAL 写入都覆盖。检查点与现有 `roleCarriesOpsGrant` 的调用位置一一对应。
- 空间唯一：提交窗口内用最新配置检查，冲突返回 409 `workspace_space_conflict`。
- `space` 一旦保存过就不能改名，返回 400 `workspace_space_immutable`。要换空间，先删除授权再新建。
- 复制角色时丢弃该字段。
- `webui/server/admin/openapi-document.ts` 同步字段说明。

## 6. 后台服务的关键逻辑

### 6.1 工具分发

`POST /internal/v1/tools/:tool` 的处理顺序，缺一步都不行：

1. 读取原始正文，上限 8 MiB。先验签名，再解析 JSON。
2. 路径中的工具名与正文一致。
3. 用 `toolRequestSchema` 校验外层，再用对应工具的 Schema 校验 `args`。
4. 取空间。不存在就创建（只在 `data_workspace_get` 和 `gov_dataset_apply` 时创建）。空间已绑定其他 `role_id` 时返回 `workspace_unavailable` 并记录事件。
5. 写工具：预演走 `plan`，提交走 `commit`。
6. 执行，写 `event`，返回信封。

### 6.2 预演和提交

```ts
interface WriteTool<A> {
  /** 会影响结果的当前状态，例如对象版本号、草稿摘要、上游版本、表授权 */
  stateDigest(ctx: Ctx, args: A): Promise<string>;
  preview(ctx: Ctx, args: A): Promise<Record<string, unknown>>;   // 不改变任何持久状态
  commit(ctx: Ctx, args: A): Promise<Record<string, unknown>>;
}
```

- `args_digest`：去掉 `dry_run`、`plan_id`、`confirm_digest`、`idempotency_key` 后，按键名排序的 JSON 的 SHA-256。
- `confirm_digest = "sha256:" + sha256(tool, actor, space, args_digest, state_digest)`。
- 预演：算出两个摘要，写入 `plan`，15 分钟过期。
- 提交，按顺序：
  1. 以 `(space, actor, tool, idempotency_key)` 插入 `idempotency`。已存在时：参数摘要不同 → `workspace_idempotency_conflict`；有 `response` → 原样返回并加 `replayed: true`；`response` 为空且创建不到 10 分钟 → `workspace_unavailable`，提示稍后再试；超过 10 分钟 → 接管并重新执行。
  2. 取空间锁。
  3. 校验 `plan`：没过期、没用过、工具、人、空间、参数摘要都一致，且重新计算的 `state_digest` 不变。不满足 → `workspace_plan_invalid`。
  4. 执行。成功后写 `response`，标记 `plan.used_at`。
  5. 业务失败时删除 `idempotency` 行，让用户修正后可以用同一个键。
- 空间库和控制库不能放进同一个事务。顺序固定为**先改空间库，再改控制库**。每次取到空间锁后，先调 `reconcileDraft(name)`：控制库记录的草稿摘要与 `draft` 里视图的注释（`COMMENT ON VIEW … IS '<sha256>'`）不一致时，按控制库重建。参考代码的 `replaceDraft` 已经写入这个注释。

### 6.3 空间锁

用控制库的会话级咨询锁：`pg_advisory_lock(hashtextextended('space:' || $1, 0))`，占用一个独立连接，最多等 10 秒，超时返回 `workspace_unavailable`。更新运行和写工具用同一把锁。试跑（`data_view_run`）不取锁。

同步读取业务库的阶段不持锁，只在“替换基础表 + 计算快照”时持锁，避免大表同步期间用户无法保存。

### 6.4 密码加密

`space/crypto.ts`：AES-256-GCM。格式 `0x01 | nonce(12) | tag(16) | 密文`，附加认证数据为 `space:<id>`，防止把一个空间的密文挪给另一个空间。加密密钥文件必须正好 32 字节或其 Base64。

### 6.5 同步

`sync/load.ts`：

1. 读来源的列信息。请求的列不存在，或在 `excluded_columns` 里 → `workspace_column_not_allowed`。没指定列时取全部允许的列。
2. 有 `row_window` 时，列必须是日期或时间类型。起点按部署时区的当天零点往前推。
3. 类型映射：

| MySQL | PostgreSQL 来源 | 空间库类型 |
|---|---|---|
| `tinyint(1)`、`boolean` | `bool` | `boolean` |
| 其他整数 | `int2`、`int4`、`int8` | `bigint`；无符号 `bigint` 用 `numeric(20,0)` |
| `decimal(p,s)` | `numeric` | 相同精度的 `numeric` |
| `float`、`double` | `float4`、`float8` | `double precision` |
| `date` | `date` | `date` |
| `datetime`、`timestamp` | `timestamp` | `timestamp` |
| — | `timestamptz` | `timestamptz` |
| `json` | `json`、`jsonb` | `jsonb` |
| `char`、`varchar`、`text`、`enum`、`set` | `text` 类、`uuid` | `text` |
| 二进制、空间类型 | `bytea` 等 | 不支持，返回 `workspace_column_not_allowed` 并列出列名 |

   MySQL 的 `0000-00-00` 转为空值，并在运行记录里计数。文本里的 `\u0000` 去掉，同样计数。
4. 建 `staging.<name>__<运行标识前 8 位>`，流式写入，每批 1000 行，参数化插入。读到上限加 1 行就停止，返回 `workspace_dataset_too_large`。
5. 核对列结构摘要。已有列缺失或类型变化 → `dataset_schema_drift`，保留旧数据。
6. 首次同步时创建 `base.<name>`，之后只 `TRUNCATE` 加 `INSERT … SELECT`。
7. 不论成功失败，最后删除暂存表。服务启动时清理残留的暂存表和 `trial_*`。

业务库连接：只读账号，每个来源最多 2 个连接，会话设为只读，语句超时 25 分钟。

用户主动改列（重新 `upsert`）导致结构变化时：建新的暂存表并填充，然后在空间锁内，`sync` 账号无法删除被视图依赖的表，因此只允许**增加列**（`ALTER TABLE … ADD COLUMN`）。要删列或改类型，且仍有视图引用时，返回 `workspace_object_in_use`，提示新建一个数据集。

### 6.6 视图

- `gov_view_apply`：按 Spec §6 第 2 段。`trialRun` 用 `DRAFT_PATH`，成功后 `replaceDraft`，再更新 `view.draft_*`，并把失败的下游标为 `invalid`。
- 层数用 `upstreamOf` 算：视图层数 = 最长的视图链，基础表不计。超过上限返回 `workspace_sql_rejected`，`detail` 带 `depth` 和 `max`。
- `gov_view_publish`：先用 `PUBLISH_PATH` 试跑。报找不到对象时，若该名称在草稿里存在，返回 `workspace_upstream_not_published`，否则返回 `workspace_relation_not_found`。成功后 `publishView`，再从 `upstreamOf(…, "pub", name)` 算出上游并写入 `view_version`。
- 上游出现 `archive` 中的对象是正常的，按 `<名称>__v<版本>` 解析回视图标识和版本。
- 删除视图：有已发布的下游或在用的看板修订引用时，返回 `workspace_object_in_use`。

### 6.7 看板

- 新建时生成 `slug`：`d` 加 12 位随机字符，用 `crypto.randomInt`。
- 页面检查（`page-check.ts`）：必须是合法 UTF-8；去掉空白后不为空；包含 `<html`、`<body`、`<div` 或 `<!doctype` 之一；不超过上限。外部资源引用只给警告（列出最多 10 个地址），不拒绝，因为浏览器会拦下。
- `gov_dashboard_apply` 的返回：`dashboard_id`、`url`、`missing`（还缺什么）、`warnings`、`upload`、`preview_url`。
- 预览使用 `draft_page` 和一份即时计算的数据，不写快照。预演状态不签发上传和预览凭据。
- 发布时把草稿固化成修订，`data_bindings` 写入每个视图的**当前已发布版本**，`required_tables` 由各版本的上游展开得到，含实际用到的列。
- 发布只创建候选修订和一个带修订号的运行。运行成功后，修订已通过审批才切换；`pending_admin` 只保存快照，不切换。管理员确认时再创建一个带该修订号的运行，成功后切换。
- 审批（`approval.ts`）：

```ts
/** viewers 的每一条都被 audience 覆盖才算通过。email 可以被同域名的 domain 覆盖，反过来不行。 */
export function coveredByAudience(viewers: string[], audience: string[]): { ok: boolean; outside: string[] };
/** 打开看板时用：邮箱命中 viewers，且邮箱命中 audience 或该修订由管理员批准。 */
export function mayView(email: string, viewers: string[], audience: string[], approval: string): boolean;
```

  邮箱和域名先转小写再比较。`domain:example.com` 只匹配 `@example.com`，不匹配子域名。
- 退回：以旧修订的内容建一个新修订号，不改写历史。旧视图版本仍在 `archive`，所以能重算。

### 6.8 更新

`refresh/tick.ts`，由 Kestra 调用。接口立即返回 `{ accepted: true, running }`，以下步骤在后台执行：

1. 用 `pg_try_advisory_lock` 保证同一时间只有一次 tick。
2. 对每个在用空间调用 Lucy 的权限核对接口，并发 4，每次超时 5 秒：
   - `role_missing` 或 `grant_missing` → 空间 `suspended`，看板 `restricted`。
   - 某张表不再可引入，或已同步的列变成不对外暴露 → 数据集 `revoked`，`TRUNCATE` 该基础表，引用它的看板改为 `restricted`，删除其快照。
   - 接口不可用 → 本轮跳过该空间，不删数据，也不为它生成任务。
   - 授权恢复 → 空间改回 `active`；数据集需要重新同步后才能用，看板在下次更新成功后恢复。
3. 到期的看板（`next_refresh_at <= now()`）各插入一个运行，已有未结束运行的跳过。随后用 `nextRunAt` 算下一次。停机跨过多次时，自然只补一次。
4. 唤醒执行器。

`refresh/worker.ts`：进程内执行器，上限 2 个。循环执行 `claim.sql`，领到就跑，领不到就停。启动时、tick 后、有新任务入队时唤醒。每 5 分钟续租一次，续租时核对 `lease_token`，不是自己的就中止。收到 `SIGTERM` 后停止领取，最多等 20 秒，未完成的靠租约过期重跑。

`refresh/execute.ts`：按 Spec §6 第 3 段。每进入一步先更新 `step`：`authorize`、`sync:<数据集>`、`replace`、`compute:<key>`、`reauthorize`、`commit`。最后的提交在一个控制库事务里完成，并带条件 `WHERE lease_token = $1`，影响 0 行就回滚放弃。

重试：

| 情况 | 处理 |
|---|---|
| 业务库或空间库连不上、锁等待超时、Lucy 不可用 | `queued`，5 分钟后重试，再失败 15 分钟后，第 3 次失败标 `failed` |
| 权限不足 | `restricted`，不重试 |
| SQL 报错、超行数、列结构变化、计算超时 | `failed`，不重试 |

`failed` 时通知负责人，同一看板连续失败只在第一次和之后每 24 小时各通知一次，恢复后通知一次。Webhook 失败只记日志。

### 6.9 清理

每天一次（由 tick 判断距上次清理是否超过 24 小时）：按 Spec §4.4 的保留策略清理修订、快照、运行、事件；删除过期的 `plan`、`ticket`、`used_jti`；删除 7 天前的 `idempotency`；删除 30 天没有被引用的 `archive` 视图。当前生效的修订和快照永不清理。

## 7. 查看端

### 7.1 接口返回

```ts
// GET /api/viewer/auth/status
{ ok: true, data: { signed_in: boolean, email?: string, methods: Array<"oidc" | "local"> } }
// GET /api/viewer/dashboards
{ ok: true, data: { items: Array<{ slug, title, description, owner, updated_at, data_as_of, last_refresh: "succeeded" | "failed" | "pending" }> } }
// GET /api/viewer/dashboards/:slug
{ ok: true, data: { slug, title, description, owner, updated_at, data_as_of, last_refresh, state: "ready" | "preparing" | "restricted", frame_url: string | null } }
// GET /api/workspace/dashboards（管理员）
{ ok: true, data: { items: Array<{ id, slug, space, title, owner, owner_active, status, approval, outside_viewers: string[], viewer_count, last_viewed_at, last_refresh }> } }
// POST /api/workspace/dashboards/:id/actions（管理员）
{ action: "approve" | "reject" | "pause" | "resume" | "retire" | "rollback", revision?: number, expected_status: string }
```

- 未登录返回 401。看板不存在、不在名单、已下线，都返回 404 和完全相同的正文。
- 管理员的 `approve`、`reject`、`retire`、`rollback` 要求所有者。`pause`、`resume` 管理员都可以。状态和 `expected_status` 不符返回 409。
- `owner` 是 Agent 标识，Lucy 侧转换成 Agent 名称再返回。

### 7.2 查看人存储

`.ktx-ui/workspace-viewer.sqlite`，用 `better-sqlite3`，参照 `security/store.ts` 的打开方式和文件权限：

```sql
CREATE TABLE viewer_account (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1, must_change INTEGER NOT NULL DEFAULT 1, created_by TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE viewer_session (token_sha256 TEXT PRIMARY KEY, email TEXT NOT NULL, method TEXT NOT NULL,
  created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX viewer_session_email ON viewer_session(email);
```

Cookie 里是 256 位随机令牌，库里只存摘要。每次请求检查空闲和最长时限，`last_seen_at` 每 5 分钟最多写一次。停用账号时删除其全部会话。

限流参照 `auth/rate-limit.ts`，使用独立的计数桶，查看人登录失败不能影响管理员登录。

### 7.3 隔离页面

`registerWebSecurity` 的 `onSend` 改为：

```ts
const frame = request.routeOptions.config?.lucyFrame === true;
reply.header("Content-Security-Policy", frame ? FRAME_CONTENT_SECURITY_POLICY : CONTENT_SECURITY_POLICY);
reply.header("X-Frame-Options", frame ? "SAMEORIGIN" : "DENY");
if (frame) reply.header("Cache-Control", "no-store");
```

其余响应头不变。只有 `/api/viewer/dashboards/:slug/frame` 和 `/api/workspace/previews/:token/frame` 两条路由设置 `config: { lucyFrame: true }`，用测试枚举全部路由固定这一点。出错时（401、404）用普通响应头。

`frame` 接口每次请求都重新做一遍完整检查，不信任外壳页已经查过。

### 7.4 前端

开始前先确认 GUI 改版是否已合入 `main`。没合入就先停在后端。

| 页面 | 文件 | 要点 |
|---|---|---|
| 看板列表 | `webui/src/pages/dashboards/DashboardList.tsx` | 查看人和管理员共用。管理员已登录时显示管理列 |
| 看板外壳 | `webui/src/pages/dashboards/DashboardView.tsx` | 标题、负责人、数据更新时间、失败提示，下面是 `iframe` |
| 登录面板 | `webui/src/pages/dashboards/ViewerSignIn.tsx` | 嵌在以上两页，不单独占路由 |
| 角色授权区 | `webui/src/components/RoleWorkspaceGrant.tsx` | 放进 `RoleDetail.tsx` 的工具区域内，不新增 Tab |

- 路由在 `App.tsx` 里挂到 `RequireAuth` **外面**，与 `/login` 同级，不加载 `AppFrame`。
- `iframe` 写法固定：`<iframe sandbox="allow-scripts" referrerPolicy="no-referrer" title={title} src={frameUrl} />`。不监听它的 `message` 事件。
- 组件用 `components/ui` 里的 `PageHeader`、`AsyncRegion`、`Button`、`ConfirmDialog`、`DataGrid`、`EmptyState`、`StatusPill`。
- 在 `webui/server/admin/ui-usage.ts` 登记两个隐藏页面。不改 `navigation.ts`。
- `RoleDetail.tsx` 的 `serializeDraft` 必须带上 `workspace`。没动过这一区时不带该键，由后端保留。

角色授权区的字段：空间标识（保存后只读）、可用工具（多选，按“查看、开发、发布”分组，提供“全部勾选”）、可编辑范围（只能改自己的／可改本空间全部）、可看范围（每行一条邮箱或域名）、可引入的表（只读列表，标出不可引入的原因）。

## 8. 逐 PR 任务单

### PR 0 文档

- 分支 `codex/req0299-spec`（历史分支名，未随需求编号改名；需求编号已顺延为 REQ-0304），目标 `main`。内容：架构方案、Spec、Plan、本手册、需求条目和三个索引。
- 验收命令：`npm run lint:spec-suite`。
- 文档提交后记录检查结果。进入 PR 1 前须完成五项裁定、独立终审和终稿确权，并另获开发授权。

### PR 1 合同

- 分支 `feat/req0304-01-contract`。
- 新增 `webui/shared/workspace-contract.ts`（参考代码原样）、`webui/server/__tests__/req0304-contract.test.ts`。
- 修改 `webui/docs/00-product-terminology-standard.md`，登记 Spec §14 的 6 个词条。
- 测试：参考代码 `pure.test.ts` 中 contract 部分，再加每个工具至少 1 个合法和 3 个非法样例。
- 验收：`cd webui && npx vitest run server/__tests__/req0304-contract.test.ts && npm run typecheck && npm run lint:terminology`。
- 不做：登记工具、改代理。

### PR 2 后台骨架和隔离

- 分支 `feat/req0304-02-isolation`。**这是整个方案的安全基础，先做。**
- 步骤：
  1. 建 `workspace/`，带入 `package.json`、`tsconfig.json`、`errors.ts`、`contract.ts`（副本）。
  2. 带入 `provision.ts`、`executor.ts` 和 `isolation.test.ts`，跑通。
  3. 带入 `0001_init.sql` 和 `control-schema.test.ts`。写 `migrate.ts`：在咨询锁内按文件名顺序执行，记录文件名和 SHA-256，已执行的文件内容变化时拒绝启动。
  4. 写 `space/crypto.ts`、`space/registry.ts`（取空间，不存在则创建；`provisioning` 状态从头重做）。
  5. 带入 `service-token.ts`，写 `jti-store.ts`（插入 `used_jti`，主键冲突即为重复）和 `kestra-auth.ts`（`timingSafeEqual`）。
  6. 写 `server.ts`、`config.ts`、`routes/health.ts`。`livez` 只看进程，`readyz` 检查控制库和迁移。
  7. 写 `workspace/Dockerfile`：Node.js 22 的 slim 镜像，`npm ci --omit=dev`，非 root 用户 `10001`。
  8. CI：在 `lucy-ci.yml` 新增作业 `workspace-checks`，写法照 `webui-typecheck`（`env.ACTIVE`、`required_check`、`outputs.outcome`），用 `services.postgres` 起 `postgres:16-alpine`，设置 `WORKSPACE_TEST_PG_URL`，执行类型检查、测试和 `npm audit --omit=dev --audit-level=high`。同步修改 `scripts/gates/ci-scope.mjs` 的 `checks.full`，以及 `ci-required` 的 `needs`。
  9. 静态检查测试 `workspace/test/static-rules.test.ts`：`src/` 中不得出现 `SET ROLE`；除 `executor.ts` 外不得出现 `queryMode` 和 `CREATE VIEW`；`contract.ts` 与 `webui/shared` 的事实源逐字节一致。
- 测试另加：创建空间中途失败后重试；密钥错误时解密失败；密文换到别的空间时解密失败；迁移文件被改动时拒绝启动。
- 验收：第 9 节的后台命令，加 `npm run test:ci-workflow-contracts`、`npm run lint:spec-suite`。
- 完成标志：SC-08、SC-09、SC-10 的测试全部通过，并在 PR 里贴出结果。**不通过就停。**

### PR 3 数据集和视图

- 分支 `feat/req0304-03-datasets-views`，依赖 PR 2。
- 新增 `sync/`、`dataset/`、`view/service.ts`、`control/plans.ts`、`control/locks.ts`、`control/events.ts`、`tools/dispatch.ts`、`routes/internal.ts`。带入 `view-ddl.ts` 和 `view-versions.test.ts`。
- 实现 5 个工具：`data_workspace_get`、`gov_dataset_apply`、`gov_view_apply`、`data_view_run`、`gov_view_publish`。
- 数据集首次同步需要执行器：先实现 `worker.ts` 和 `claim.sql` 的数据集部分，PR 5 再加看板。
- 必须有的测试：

| 测试 | 断言 | SC |
|---|---|---|
| 未授权表和不存在的表 | 返回体除名称外完全相同 | SC-05 |
| 行级受限的表 | 不能引入 | SC-05 |
| 不暴露的列 | 不出现在 `base` 和返回中，指定该列时报错 | SC-05 |
| MySQL 和 PostgreSQL 各一张表关联 | 结果等于独立计算 | SC-06 |
| 类型映射 | 6.5 表中每行一个用例，含最大值、空值、`0000-00-00` | SC-06 |
| 省略 `dry_run` | 控制库和空间库无变化 | SC-11 |
| 同一幂等键并发提交 10 次 | 只执行一次，其余返回同一结果 | SC-11 |
| 预演后上游发布新版 | 提交返回 `workspace_plan_invalid` | SC-11 |
| `own` 改别人的视图 | 拒绝；`space` 允许 | SC-12 |
| 超行数 | 失败，旧数据不变 | SC-18 |
| 来源删列 | 失败，旧数据不变 | — |
| 写入一半时结束进程 | 重启后基础表是完整的旧数据，暂存表已清理 | SC-17 |

- MySQL 测试用 `WORKSPACE_TEST_MYSQL_URL`，CI 里加一个 `mysql:8` 服务。
- 验收：后台命令全部通过。

### PR 4 Lucy 授权和转发

- 分支 `feat/req0304-04-lucy-gateway`，依赖 PR 1，可与 PR 2、3 并行。
- 按第 5 节实现。新增 `workspace/` 下的 `config.ts`、`grants.ts`、`authority.ts`、`descriptors.ts`、`service-token.ts`、`gateway.ts`、`audit-redaction.ts`、`internal-routes.ts`。
- `POST /api/internal/workspace/authority` 要加进 `isPublicApi` 的精确匹配，并在处理函数里验签。验签失败返回 404。
- 测试用一个假的后台服务（`node:http`），不依赖 PR 2、3 的代码。
- 必须有的测试：

| 测试文件 | 断言 | SC |
|---|---|---|
| `req0304-tool-surface.test.ts` | 有授权时看到工具；无授权时 `tools/list` 与基线逐字节相同；仅加工角色看不到两个看板工具，直调被拒；增加授权后可见，收回后仍可试算视图；标准和旧版两种工具名模式都验证 | SC-01、02、03 |
| `req0304-feature-off.test.ts` | 不启动扩展、不提供扩展配置，关闭总开关后启动 Lucy，纯 MCP 问数成功，`tools/list`、`initialize`、直接调用的错误、响应头与基线相同，`snapshotHash` 不变 | SC-27 |
| `req0304-role-write.test.ts` | 普通写入和 WAL 写入都保留该字段；非所有者不能扩大；可以缩小；空间冲突；复制不带该字段 | SC-04 |
| `req0304-token-stability.test.ts` | 新增、修改、删除授权后，原 Token 可用，`hasEffectiveControlPlaneWriteGrant` 结果不变 | SC-01 |
| `req0304-authority.test.ts` | 行限制、列限制、台账不可读、两个角色不拼接、Agent 行限制 | SC-03、05 |
| `req0304-gateway.test.ts` | 签名内容、超时、断开、非 JSON、超大响应、并发上限；写操作不重试；调用期间收回 Token 则不返回数据 | SC-26 |
| `req0304-audit.test.ts` | SQL 和页面标记不出现在审计、日志、错误中 | SC-28 |

- 转发排队或超时期间，并发发起 `lucy_query`，断言它不等待。
- 同步更新 `docs/SYSTEM_HANDBOOK.md` 的“可用工具面”、`scripts/gates/handbook-tool-surface.mjs`（增加读取 `CANONICAL_WORKSPACE_TOOLS` 的来源）及其测试。
- 验收：第 9 节的 Lucy 命令，加 `npm run lint:handbook-tool-surface`、`npm run lint:codename-freeze`、`npm run lint:server-sync-io`。

### PR 5 看板和更新

- 分支 `feat/req0304-05-dashboards`，依赖 PR 3。
- 新增 `dashboard/`、`refresh/` 其余文件、`cleanup.ts`。带入 `embed.ts`、`schedule.ts`。实现剩下 4 个工具和 Spec §4.3 的看板接口。
- 必须有的测试：

| 测试 | 断言 | SC |
|---|---|---|
| 在 6 个步骤各注入一次失败 | 旧快照、旧修订、基础表都不变 | SC-14 |
| 计算完成后、提交前收回授权 | 不产生快照，看板 `restricted` | SC-21 |
| 在每个步骤结束进程，租约过期后重跑 | 只有一个快照 | SC-17 |
| 两个执行器抢同一个运行 | 只有一个成功提交 | SC-17 |
| 停机跨过 5 次计划时间 | 只补 1 次 | SC-16 |
| 单份数据 1001 行 | 失败，原因 `workspace_result_too_large` | SC-18 |
| 待确认的修订完成更新后 | 旧修订和旧快照仍然生效；确认并重新更新后才切换 | SC-19 |
| 名单在范围内、超出范围、范围缩小后重新发布 | 自动通过；待确认且旧修订可用；超出者不能看 | SC-19 |
| 退回 | 链接不变，页面、视图版本、名单一起退回 | SC-25 |
| 视图发布新版 | 看板结果不变，重新发布后才变 | SC-13 |
| 收回一张表 | 10 分钟内基础表清空、快照删除 | SC-21 |

- 时间相关测试注入时钟，不用真实等待。
- 验收：后台命令全部通过。

### PR 6 查看

- 分支 `feat/req0304-06-viewer`，依赖 PR 4、5，**并等 GUI 改版合入 `main`**。
- 按第 7 节实现。可拆成两个 PR：先后端，后前端。
- 浏览器安全测试 `webui/tests/e2e/req0304-frame-isolation.spec.ts`，用真实 Chromium。准备一个恶意页面，另起一个端口的接收服务，依次尝试并断言全部失败：
  - `fetch`、`XMLHttpRequest`、`WebSocket`、`EventSource`、`sendBeacon`
  - 图片、样式、字体、脚本、`<link rel=prefetch>`、`<link rel=dns-prefetch>`
  - 表单提交、`window.open`、`location = 外部地址`、`top.location`、`<meta http-equiv=refresh>`
  - 读取 `document.cookie`、`localStorage`、`parent.document`
  - 数据里放 `</script><script>…`

  接收服务收到的请求数必须为 0。DNS 预取和 WebRTC 若拦不住，如实记录为已知限制。
- 权限测试：未登录、不在名单、不存在、已下线、授权收回、管理员会话直接访问 `frame`，逐一断言状态码和正文。
- 交互元素 E1–E27 在 1440×900 逐项截图，并记录打开耗时。
- 验收：Lucy 命令，加 `npm run lint:design-system`、`npm run lint:ia-boundary`、`npm run lint:copy-surfaces`、`npm run e2e:smoke`。

### PR 7 部署

- 分支 `feat/req0304-07-deploy`，依赖 PR 5。
- 带入 Compose 文件和 Kestra 流程，选定一个 Kestra 开源版镜像并锁定摘要。
- 在该镜像上逐项确认：流程能加载；`secret()` 能读到 `SECRET_` 变量；`io.kestra.plugin.core.http.Request` 的 `timeout` 生效；登录已启用；匿名统计和 AI 功能已关闭；数据存在 `workspace-postgres` 的独立库和独立账号中。任何一项与文件不符，以镜像实际行为为准修改。
- 写密钥生成脚本 `scripts/workspace/generate-secrets.sh`：文件权限 600，已存在则不覆盖。
- 写手册 `docs/runbooks/runbook-agent-workspace.md`：启用、停用、升级、备份、恢复、换密钥、常见失败。**备份和恢复必须实际演练一次**并附记录。
- 先在不部署扩展的环境记录纯 MCP 问数基线。启用后分别停止 Workspace、空间 PostgreSQL 和 Kestra，每次只停一个，检查问数、治理页面和 `readyz`，记录受影响操作的提示，恢复后再测下一项。
- 验收：在空目录按手册从零启动成功；看板到点自动更新一次；`docker compose down` 后无残留容器。

### PR 8 使用说明和端到端验收

- 分支 `feat/req0304-08-skill-uat`，依赖 PR 6、7。
- `skills/workspace-dashboard/SKILL.md`：先看可用的表 → 引入 → 写视图 → 发布视图 → 写页面 → 预览 → 发布 → 查看状态。附一个完整的 HTML 模板，演示从 `#lucy-data` 读数据、空数据和字符串数值的处理。
- 新建 UAT 套件 `docs/qa/uat/suites/agent-workspace-dashboards/`，登记 INDEX 和 e2e 台账。
- 按下表保留配置、脱敏请求与结果。使用同一组模拟数据，分开验证发布和查看权限。

| 场景 | 操作与预期结果 | 合同 |
|---|---|---|
| 独立 Lucy | 不安装扩展，验证原工具清单和问数。另在扩展开启后用未授权角色复查原问数路径 | SC-02、27 |
| 仅加工 | 试算成功，直接调用看板创建、发布均被拒绝，核对修订数量不变 | SC-03 |
| 加工与发布 | 授权后在可看范围内发布，名单内可查看、名单外被拒。撤销发布授权后新发布被拒，试算仍成功 | SC-03、19、20 |

- 端到端：用纯 MCP 客户端，从引入 4 张表做到看板自动更新一次。至少两种客户端各走一遍，其中一种是 Codex。
- SC-01 至 SC-28 逐项留证。没验证的写“未验证”，不写“通过”。

## 9. 命令

```bash
# 首次
npm ci && npm ci --prefix webui && npm ci --prefix workspace
npm run hooks:install
cp -n ktx.yaml.example ktx.yaml
cp -n webui/config/access.yaml.example webui/config/access.yaml

# 测试用数据库。只绑定本机，测试完删除
export PGPASSWORD=$(openssl rand -hex 16)                # 先生成，启动容器和跑测试都用它
docker compose -p lucy-ws-test -f workspace/test/docker-compose.yml up -d --wait
export WORKSPACE_TEST_PG_URL=postgres://postgres@127.0.0.1:55439/postgres
docker compose -p lucy-ws-test -f workspace/test/docker-compose.yml down -v

# 后台
npm --prefix workspace run typecheck
npm --prefix workspace test

# Lucy
npm --prefix webui run typecheck
npm --prefix webui test                                   # 全量较慢，提交前跑
cd webui && npx vitest run server/__tests__/req0304-*.test.ts   # 开发时跑

# 门禁
npm run lint:spec-suite
LUCY_REDACTION_EVENT=pull_request LUCY_REDACTION_BASE_SHA=$(git merge-base origin/main HEAD) \
  LUCY_REDACTION_HEAD_SHA=$(git rev-parse HEAD) npm run lint:evidence-redaction     # 提交后跑
npm run lint:server-sync-io && npm run lint:codename-freeze && npm run lint:handbook-tool-surface
npm run test:ci-workflow-contracts && npm run test:root-contracts
```

`workspace/test/docker-compose.yml` 在 PR 2 新增，只含 `postgres:16-alpine`；PR 3 再加 `mysql:8`。Codex 的运行环境不能用 Docker 时，自行安装 PostgreSQL 16，设置 `PGPASSWORD` 和 `WORKSPACE_TEST_PG_URL`。PR 3 的 MySQL 用 `WORKSPACE_TEST_MYSQL_URL` 和 `WORKSPACE_TEST_MYSQL_PASSWORD`。连接串和代码里都不要写密码，`lint:evidence-redaction` 会拦下。**不能用模拟替身代替真实数据库**，那样验不出隔离问题。

## 10. SC 与 PR 对照

| SC | PR | SC | PR | SC | PR | SC | PR |
|---|---|---|---|---|---|---|---|
| 01 | 4 | 08 | 2 | 15 | 5、7 | 22 | 6 |
| 02 | 4 | 09 | 2 | 16 | 5、7 | 23 | 6 |
| 03 | 4、5 | 10 | 2 | 17 | 3、5 | 24 | 5、6 |
| 04 | 4 | 11 | 3 | 18 | 3、5 | 25 | 5 |
| 05 | 3、4 | 12 | 3 | 19 | 5 | 26 | 4、7 |
| 06 | 3 | 13 | 3、5 | 20 | 6 | 27 | 4、6、7 |
| 07 | 2、3 | 14 | 5 | 21 | 5、6 | 28 | 4、7 |

全部 SC 在 PR 8 复验一次。

## 11. 尚未验证的内容

写代码前不要当作已知事实：

- 参考代码没有接入 Lucy 运行过，Lucy 本身也没有启动过。
- Kestra 流程没有在任何镜像上执行过。
- Compose 只做了配置合并检查，没有启动过容器。
- MySQL、StarRocks 的同步没有测试过。
- 隔离页面没有在浏览器里测试过。
- `previewRolePermissionsForAdmin` 在大规模来源目录下的耗时没有测过，5.3 的缓存是预防措施。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: 沿用配对 Spec §14，不新增词条。
