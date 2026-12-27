# 加工空间与看板托管：开发手册

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 开发手册 / v1.0 |
| 日期 | 2026-12-27 |
| 关联需求 | [REQ-0304](../backlog/entries/REQ-0304-agent-workspace-and-dashboard-hosting.md) |
| 配对文档 | [架构方案](design-2026-12-22-agent-workspace-and-dashboard-hosting.md) · [Spec](../specs/lucy-20261222-agent-workspace-and-dashboard-hosting-spec.md) · [Plan](../plans/lucy-20261222-agent-workspace-and-dashboard-hosting-plan.md) |
| 架构对齐 | MCP §6.1 · MCP §6.3 · MCP §6.5 · AUTH-02 · AUTH-06 · AUTH-07 · AUTH-08 · 治理面 §2 · AR-04 · ADJ-006 · ADJ-007 · ADJ-008 · ADJ-009 · ADJ-010 · ADJ-011 · ADJ-012 · ADJ-013 · ADJ-014 |
| 状态 | S2｜v1.0 终稿已确权，未获开发授权 |
| 基线 | 原稿 `53e5e4db0`，主干 `eb00bfe3b`。以下为目标设计，未执行 UAT |
| 授权边界 | 仅文档，[UAT](../qa/uat/suites/agent-workspace-dashboards/suite.md)（NOT RUN） |
| 终稿确权 | 2026-12-27 · [独立终审与闭环](../reviews/2026-12-27-req0304-s2-independent-review.md) · 仅 S2 |

## 1. 使用范围

本手册为 [Plan](../plans/lucy-20261222-agent-workspace-and-dashboard-hosting-plan.md) 的代码定位与测试设计。原稿来自 [PR #190](https://github.com/Forrest219/project-lucy/pull/190)。旧参考代码、镜像检查和数据库实验均不代表现行验收。实施先核对最新主干符号，按 Spec 合同校验，不沿用旧文件清单中的直连、上传或外置定时方案。

### 1.1 每个 PR 的固定流程

1. 读仓库根目录 `AGENTS.md`，再读 Spec 中本 PR 涉及的章节。
2. 从最新 `origin/main` 建独立 worktree 和短分支。
3. 用第 9 节的命令跑一遍基线。基线本来就失败的，先记录，不要顺手修。
4. 先写测试，确认它因为功能缺失而失败，再写实现。
5. 跑本 PR 的对应门禁，全部通过后提 PR。PR 描述写清：做了什么、对应哪些 SC、跑了哪些命令和结果、没验证什么。
6. **停下，等人评审合并。** 不自己合并，不接着做下一个 PR。

### 1.2 必须停下来问人的情况

- 尚未获得独立的运行代码开发授权。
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

下表为旧稿源码定位提示，具体调用点及数量在开工时重新核对。行号以 `93c28f0` 为准，之后会漂移，请按符号名查找。

| # | 位置 | 现象 | 做法 |
|---|---|---|---|
| T1 | `mcp/tool-profile.ts` 的 `toInternalExecutionArgs` | 会把 `connection_id` 改成 `connectionId`，严格 Schema 随后报未知字段 | `Workspace` 分类直接返回原参数 |
| T2 | `proxy/mcp-proxy.ts` 的 `setAuditExecArgs`、`summarizeArgsForAudit`、`canonicalExecutionArgsRecord` | 参数原文进审计，SQL 会被存下来 | 三处都传 `redactWorkspaceArgs()` 的结果，见 §5 |
| T3 | `admin/roles.ts` 的 `validateRoleShape` | `allow` 下未知键被拒绝，返回值会重建对象 | 放行并返回 `workspace` |
| T4 | `admin/roles.ts` 的 `mergeStoredOpsForPatch` | 有 4 个调用点：普通写入 2 个，WAL 写入 2 个 | 改函数本身，一次覆盖 4 处，两条路径都要有测试 |
| T5 | `admin/roles.ts` 的 `isToolOnlyRoleChange` | 不含 `workspace`，只改空间授权时会被当成“只改工具”，走错复用路径 | 加入比较字段 |
| T6 | `proxy/acl.ts` 的 `makePermissions` | 摘要字段一变，所有 Agent 的 `snapshotHash` 都变 | 只在 `workspaceGrants` 非空时加入摘要 |
| T7 | `proxy/acl.ts` 的 `classifyTool` 和 `absoluteDenyOrUnclassifiedReason` | 没登记的工具一律当成绝对禁止 | 增加 `Workspace` 分支。功能关闭时仍返回 `tool_unclassified:<tool>`，与基线一致 |
| T8 | `proxy/acl.ts` 的 `allowedToolNames` | 过滤函数结尾是 `return true` | `Workspace` 分支放在前缀判断之前 |
| T9 | `proxy/audit-privacy.ts` 的 `LUCY_FIXED_CODE_PREFIXES` | 没登记的错误码会被替换成占位符 | 登记全部 `workspace_*` 错误码 |
| T10 | `proxy/inquiry-feedback.ts` 的 `LOCAL_REASON_CATEGORY` | 没登记的错误码归为 `unknown`，用户看到笼统文案 | 逐个登记分类，见 §5 |
| T11 | `admin/mcp-tools.ts` | 无别名也进入普通目录，配置中的工具还会再次补录 | 注册遍历及配置补录均排除空间工具，读配置失败的回退同验 |
| T12 | `auth/oidc-client.ts` 的 `verifyIdToken` | 只返回 `sub`，没有邮箱 | 增加可选返回 `email`、`emailVerified`，现有调用方不变 |
| T13 | `web-security.ts` | 现有安全响应头覆盖所有页面 | 组件首期保持不变，禁止开放自定义脚本 |
| T14 | `admin/req0161-first-grant.ts` 与 `access-store/wal-joint-rows.ts` | 原规则只覆盖控制面 | 空间谓词独立计算，普通和 WAL 共同验证 |
| T15 | `scripts/lint/server-sync-io-gate.mjs` | `webui/server/` 不允许新增同步文件读写 | 密钥文件用 `node:fs/promises` 读取 |
| T16 | 代理请求体上限 | 布局必须有界 | 超过 256 KiB 直接拒绝，不发上传凭据 |
| T17 | PostgreSQL 建视图时不检查表权限 | 保存成功但一查就报错 | 先试跑，见参考代码 `trialRun` |
| T18 | 视图当前版本在 `pub`，被取代后移到 `archive` | 把物理位置存下来，下次发布后就失效 | 用 `physicalOf(name, version, currentVersion)` 现算 |
| T19 | 工具入参 Schema 顶层用联合类型 | 部分 MCP 客户端不接受顶层 `anyOf` | 扁平对象加 `superRefine` |
| T20 | 复制角色 | 会连同 `allow.workspace` 一起复制，造成空间冲突 | 复制时去掉该字段 |
| T21 | `admin/authorization-summary.ts` 的 `partitionToolsForDisplay` | 未知分类会落入“语义读取”组 | `Workspace` 分类跳过，由空间授权区单独展示 |

## 3. 契约与代码入口（PR 1）

从 `webui/server/mcp/tool-registry.ts`、`proxy/acl.ts`、`proxy/mcp-proxy.ts`、`admin/roles.ts` 和 `ops/ops-grants.ts` 追到实际提交路径。共享合同建议落 `webui/shared/workspace-contract.ts`，只放可序列化结构与校验，不允许后台引用管理服务运行对象。冻结九工具和读写标志，以实际基线加九验证数量。默认关闭时不改变原工具发现和问询指导。

## 4. 隔离与视图（PR 2）

按 Spec §4.4–4.7 分离控制库和各空间库。`workspace/src/sql/executor.ts` 统一做语法树、授权对象、函数、字段、预算检查。不得只用文本匹配或数据库只读默认值。真实隔离库验证试算、拒绝和清理。上游缺失时下游草稿标无效，历史发布版本仍固定。

### 4.1 视图

- `gov_view_apply`：按 Spec §6 第 2 段。`trialRun` 用 `DRAFT_PATH`，成功后 `replaceDraft`，再更新 `view.draft_*`，并把失败的下游标为 `invalid`。
- 层数用 `upstreamOf` 算：视图层数 = 最长的视图链，基础表不计。超过上限返回 `workspace_sql_rejected`，`detail` 带 `depth` 和 `max`。
- `gov_view_publish`：先用 `PUBLISH_PATH` 试跑。报找不到对象时，若该名称在草稿里存在，返回 `workspace_upstream_not_published`，否则返回 `workspace_relation_not_found`。成功后 `publishView`，再从 `upstreamOf(…, "pub", name)` 算出上游并写入 `view_version`。
- 上游出现 `archive` 中的对象是正常的，按 `<名称>__v<版本>` 解析回视图标识和版本。
- 删除视图：有已发布的下游或在用的看板修订引用时，返回 `workspace_object_in_use`。

## 5. Lucy 授权与工具代理（PR 3）

`webui/server/mcp/tool-registry.ts`：

- `ToolRegistryClass` 增加 `"Workspace"`。
- 追加 9 条记录：`toolClass: "Workspace"`、`minLegacyGrant: []`、`legacyAliases: []`、`budgetTier: "none"`、`accessGrade: "control"`。`capabilityId` 为 `cap.workspace.<工具名>`，`operationNamespaceId` 为 `op.workspace.<工具名>`。写工具加 `write: true`。
- `domain`：`data_*` 用 `data`，`gov_*` 用 `governance`，`obs_*` 用 `observe`。
- 导出 `CANONICAL_WORKSPACE_TOOLS`。

分别处理列表过滤和直接调用。按同一完整授权选空间，不能合并不同角色上的来源、工具或列。统一身份、绝对禁止工具、共享审计和发送屏障必须保留。`budgetTier` 不豁免独立提取配额。对 `sql`、`layout`、样例、名单和凭据做采集前脱敏。`workspace_*` 错误按授权、输入、可用性分类，保留可执行的下一步。

- 在 `DEFAULT_KNOWN_TOOLS`、`allowedToolNames` 候选和本地工具描述同时登记，先按身份收窄，再投影两个 profile。不能只改过滤器。普通工具直接配置按类别拒绝，通配不得授予。
- 在 `proxy/usage-classification.ts` 令 `ACCESS_CONTROL_TOOLS` 包含九规范名。分别验证 `accessGrade` 与 `accessGradeSql`，不改原控制面写谓词。
- 对照 `admin/agents.ts`、`admin/tokens.ts` 以及 `access-store/wal-joint-rows.ts`，增加空间独立影响集和提交窗口内的 Owner 核验，不能沿用只截取 `allow.ops` 的投影。绑定、启停、签发、续期及批量路径均按 Spec §2.5。
- Lucy 受管存储持久化运行身份、审批委托、成员确认、任务登记、撤权序号和清理确认。按 Spec §2.5–2.6、§4.3 逐项验证，不使用预览身份或以配置摘要充当单调序号。

### 5.1 角色保存

`webui/server/admin/access-config.ts` 的 `YamlRole.allow` 增加 `workspace?: WorkspaceGrant`。`webui/server/admin/roles.ts`：

- `validateRoleShape`：放行 `workspace`，用 `workspaceGrantSchema` 校验，返回值带上它。没有该字段时**不要**写出 `workspace: undefined`，避免改变现有快照。
- `mergeStoredOpsForPatch` 改名为 `mergeStoredGrantsForPatch`：`ops` 和 `workspace` 各自独立判断。请求没带该键则沿用已存的；带 `workspace: null` 表示删除。
- `isToolOnlyRoleChange` 增加 `workspace`。
- 新增 `workspaceGrantExpands(before, after): boolean`。以下任一情况为真：从无到有、改 `space`、增加工具、扩大发布成员、`edit` 由 `own` 改成 `space`、扩大自动范围、分发上限、复制列／窗口／保留期，变更运行身份或放宽水位阈值。为真时要求所有者，提示“仅所有者可新增或扩大加工空间授权”。
- 创建、修改两条路径的预检和最终提交都要查所有者，普通写入和 WAL 写入都覆盖。检查点与现有 `roleCarriesOpsGrant` 的调用位置一一对应。
- 空间唯一：提交窗口内用最新配置检查，冲突返回 409 `workspace_space_conflict`。
- `space` 一旦保存过就不能改名，返回 400 `workspace_space_immutable`。要换空间，先删除授权再新建。
- 复制角色时丢弃该字段。
- `webui/server/admin/openapi-document.ts` 同步字段说明。

### 5.2 首写与提交

覆盖角色保存、绑定／启停、签发／续期、撤销、普通及 WAL 两条路径。授权变化与并发发钥使用同一提交窗口。分别计算原控制面与空间的有效写权，任一转换未完成须整笔拒绝。禁用账号与过期 Token 也进入吊销核对。首次分发另核对 Owner 对当前范围的显式确认。测试原只读 Agent 和独立受限 Agent 并行使用。

### 5.3 预演和提交

```ts
interface WriteTool<A> {
  /** 会影响结果的当前状态，例如对象版本号、草稿摘要、上游版本、表授权 */
  stateDigest(ctx: Ctx, args: A): Promise<string>;
  preview(ctx: Ctx, args: A): Promise<Record<string, unknown>>;   // 不改变业务对象
  commit(ctx: Ctx, args: A): Promise<Record<string, unknown>>;
}
```

- `args_digest`：去掉 `dry_run`、`plan_id`、`confirm_digest`、`idempotency_key` 后，按键名排序的 JSON 的 SHA-256。
- `confirm_digest = "sha256:" + sha256(tool, actor, space, args_digest, state_digest)`。
- 预演：算出两个摘要，写入 `plan`，15 分钟过期。
- 在控制库保留 `(space, actor, tool, idempotency_key)` 与请求摘要。重试先复核当前权限、摘要和回执，禁止按超时直接重做。锁内重算计划版本并核验一次性确认。校验通过再持久登记意图，业务提交写操作标识，成功回写回执与计划消费标记。
- 空间库与控制库之间中断时，按操作标识与效果摘要对账。已生效补回执，明确未生效才允许重试，不确定时隔离并告警。读取回执也经过脱敏、审计和发送前复核。

### 5.4 空间锁

用控制库的会话级咨询锁：`pg_advisory_lock(hashtextextended('space:' || $1, 0))`，占用一个独立连接，最多等 10 秒，超时返回 `workspace_unavailable`。更新运行和写工具用同一把锁。试跑（`data_view_run`）不取锁。

消费 Lucy 提取流的阶段不持锁，在替换基础表、计算快照和提交前校验时持锁，避免大表同步期间用户无法保存。

### 5.5 密码加密

`space/crypto.ts`：AES-256-GCM。格式 `0x01 | nonce(12) | tag(16) | 密文`，附加认证数据为 `space:<id>`，防止把一个空间的密文挪给另一个空间。加密密钥文件必须正好 32 字节或其 Base64。

## 6. 提取、发布与调度（PR 4–5）

- Lucy 侧建议在 `server/workspace/authority.ts` 与 `extract.ts` 绑定服务身份、任务、租约、列、行范围、复制期和来源。对照普通查询同源的策略、字段暴露和审计。缺许可时检查源库访问计数为零。禁止以独立源库密码绕开提取。
- 后台 `sync` 按任务代次消费数据与终态。校验行数、结构、摘要、水位和过期时间。按 Spec §4.8 生成血缘，模拟撤权、流中断和两库提交间重启。行数超过限额拒绝，禁止静默截断。
- `publish` 固定数据绑定、布局和不可变修订。审批、首刷、回退、交接都检查当前身份及分发硬上限。取运行时及提交前各复核一次，临界区比对策略、视图和修订版本。
- `scheduler` 内置扫描和租约恢复，调度适配器只能唤醒扫描。停机多期补一次，失效执行者晚到时不得覆盖新版本。将拒权、可重试错误和数据过期分开记录。

数据集同步入口在 PR 4 完成，不依赖 PR 5 的看板。定义版本、物理对象和同步批次分离，旧视图不可读取替换来源。PR 5 加候选代次、基准修订、审批失效及失败重提。清理事件和补拉游标须独立于刷新调度，普通授权变更和 WAL 都接入；离线期间授权恢复原值仍补清。

## 7. 查看端（PR 6）

`auth/guard.ts` 与 `public-entry-surface.ts` 逐项登记 Spec §5.2。外壳可显示登录提示，内容必须有效查看会话。管理会话只能读取其权限内的管理信息。审计带对象、版本和结果，不含数据行或凭据。

### 7.1 查看人存储

以下仅为草图。需按 Spec §5.4 同时实现 Owner 管理门禁、限期邮箱挑战、稳定主体、委托版本和会话失效。`.ktx-ui/workspace-viewer.sqlite` 用 `better-sqlite3`，参照 `security/store.ts` 的打开方式和文件权限：

```sql
CREATE TABLE viewer_account (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, method TEXT NOT NULL,
  issuer TEXT, subject TEXT, password_hash TEXT, verified_at TEXT, enabled INTEGER NOT NULL DEFAULT 0,
  generation INTEGER NOT NULL, UNIQUE(issuer,subject));
CREATE TABLE viewer_session (token_sha256 TEXT PRIMARY KEY, viewer_id TEXT NOT NULL REFERENCES viewer_account(id),
  generation INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE viewer_challenge (digest TEXT PRIMARY KEY, viewer_id TEXT NOT NULL, email TEXT NOT NULL,
  purpose TEXT NOT NULL, generation INTEGER NOT NULL, expires_at INTEGER NOT NULL, consumed_at INTEGER);
```

Cookie 里是 256 位随机令牌，库里只存摘要。每次请求检查空闲和最长时限，`last_seen_at` 每 5 分钟最多写一次。停用账号时删除其全部会话。

限流参照 `auth/rate-limit.ts`，使用独立的计数桶，查看人登录失败不能影响管理员登录。

### 7.2 组件与前端

| 页面 | 文件 | 要点 |
|---|---|---|
| 看板列表 | `webui/src/pages/dashboards/DashboardList.tsx` | 查看人和管理员共用。管理列依据独立管理员资格显示 |
| 看板外壳 | `webui/src/pages/dashboards/DashboardView.tsx` | 标题、负责人、数据更新时间、失败提示，下方用平台组件渲染获准快照 |
| 登录面板 | `webui/src/pages/dashboards/ViewerSignIn.tsx` | 嵌在以上两页，不单独占路由 |
| 角色授权区 | `webui/src/components/RoleWorkspaceGrant.tsx` | 放进 `RoleDetail.tsx` 的工具区域内，不新增 Tab |

- 路由在 `App.tsx` 里挂到 `RequireAuth` **外面**，与 `/login` 同级，不加载 `AppFrame`。
- 组件用 `components/ui` 里的 `PageHeader`、`AsyncRegion`、`Button`、`ConfirmDialog`、`DataGrid`、`EmptyState`、`StatusPill`。
- 在 `webui/server/admin/ui-usage.ts` 登记两个隐藏页面。不改 `navigation.ts`。
- `RoleDetail.tsx` 的 `serializeDraft` 必须带上 `workspace`。没动过这一区时不带该键，由后端保留。

按 Spec §8.2 拒绝未知组件、回调或外部资源。所有文本按字面展示。角色区域显式呈现复制范围、自动范围、硬上限、运行身份、审批委托、发布成员、换钥影响和首次发布确认。扩大授权前显示受影响的 Agent。更新失败与失权分别验证。

## 8. 部署和验收（PR 7–8）

- 未来 Compose 仅增加 Workspace 和空间 PostgreSQL，内网监听，签名密钥和存储密钥分开，备份恢复核对旧租约、失效授权、清理队列和身份交接。停用与版本回退按 Spec §10。
- 后续 Skill 示例只用声明式布局，演示两个来源、两层视图、名单审批、失败恢复和状态查询。不得发布真实连接、凭据或数据。
- SC、PR 映射见 [Plan](../plans/lucy-20261222-agent-workspace-and-dashboard-hosting-plan.md)。双客户端各走一次完整流程，测试台按 [用例](../qa/uat/suites/agent-workspace-dashboards/cases.md) 记录样本、失败、未执行和证据。

## 9. 验证入口

文档阶段使用 `npm run lint:spec-suite`、`npm run lint:terminology` 和 `npm run lint:ia-boundary`。开发授权后再执行实际模块的类型检查、单测与设计系统检查。真实库用专属项目名和 `docker compose -f deploy/compose/<file>.yml -p <project>`，一次性用例 `run --rm`，结束 `down` 保留命名卷。未创建的目录或命令不得记作已验证。

## Terminology Compliance

This feature follows [产品术语标准](../../webui/docs/00-product-terminology-standard.md).

New terms: 见 Spec §14。
