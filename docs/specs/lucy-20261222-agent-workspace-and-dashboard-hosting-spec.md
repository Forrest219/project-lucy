# 加工空间与看板托管 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 加工空间与看板托管 Spec |
| 文档类型 / 版本 | Spec / v0.3-draft |
| 撰写日期 | 2026-12-22 |
| 委托人 | xingchen |
| 架构对齐 | MCP §6.1 · MCP §6.3 · MCP §6.5 · AUTH-02 · AUTH-06 · AUTH-07 · AUTH-08 · AR-04 |
| 基于材料 | [架构方案](../design/design-2026-12-22-agent-workspace-and-dashboard-hosting.md)；[Live Report 设计](../design/design-agent-live-report.md)；源码只读核对（`main` @ `93c28f0`）；PostgreSQL 16.15 隔离实测（2026-12-22） |
| 适用范围 | Lucy MCP 代理、WebUI 服务、角色配置；新增独立后台服务 `lucy-workspace`；Docker Compose 单实例部署 |
| 输出位置 | `docs/specs/lucy-20261222-agent-workspace-and-dashboard-hosting-spec.md` |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S1 |
| 状态 | S1｜v0.3-draft 草案，待评审。架构方案 §8 的 C1–C5 未裁定，终稿未确权，未获运行代码开发授权；UAT：NOT RUN |
| 关联需求 | [REQ-0304](../backlog/entries/REQ-0304-agent-workspace-and-dashboard-hosting.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261222-agent-workspace-and-dashboard-hosting-plan.md) · [开发手册](../design/design-2026-12-22-agent-workspace-dev-handbook.md) |
| 建议分支 | `feat/req0304-agent-workspace-dashboards`，从最新 `origin/main` 创建，PR 目标 `main` |

> **编号注记（2026-12-22）**　原拟 `REQ-0299`；因在途 PR #192（`REQ-0299`／`REQ-0300`）与 PR #191（`REQ-0301`–`REQ-0303`）已占用，顺延为 `REQ-0304`；正文内容不变，仍为 S1｜v0.3-draft 待评审草案。

## 闭口层级

- 层级：功能合同
- 本条承诺：Lucy 可独立提供原有问数能力。接入扩展后，按 `allow.workspace.tools` 逐项授权。加工角色可引入授权表、编写和试算视图。另获看板创建和发布授权后，可发布定时更新的 HTML 看板。查看人通过固定链接登录，单独核验查看资格。
- 本条出口：SC-01–SC-28。
- 不在本条出口：行级受限表的引入；按查看人显示不同数据；Excel 等文件上传；StarRocks 作为空间数据库；K8s／Helm 交付；多副本；拖拽做图；AI 自动重写结论；客户现场交付。
- 上线关系：本条收口不表示可上线。

## 1. 术语与标识

| 名称 | 定义 | 标识规则 |
|---|---|---|
| 加工空间（space） | 与一个 Lucy 角色一一对应的隔离开发范围 | `^[a-z][a-z0-9_]{1,30}$`，创建后不可改 |
| 数据集（dataset） | 从业务连接同步进空间的一张基础表 | `^[a-z][a-z0-9_]{0,47}$`，空间内唯一，与视图共用命名范围 |
| 空间视图（view） | 一条查询语句，可引用数据集和其他空间视图 | 同上 |
| 托管看板（dashboard） | 页面、数据绑定、更新计划、查看名单的集合 | `slug`：`d` 加 12 位随机小写字母和数字，不可改 |
| 看板修订（revision） | 一次发布形成的不可变版本 | 看板内从 1 递增 |
| 数据快照（snapshot） | 一次成功更新的全部数据 | UUID |
| 更新运行（run） | 一次同步与计算的执行 | UUID |

### 部署与授权边界（待裁定）

Lucy 独立运行是默认形态。接入 Workspace 后，按角色明确列出可用工具。只做加工的角色省略 `gov_dashboard_apply` 和 `gov_dashboard_publish`，发布角色按需追加。查看资格单独核验。首期共享后台，仅设一个部署总开关。§2.2 第 4 条与 SC-01 的密钥规则以架构方案 C4 裁定为前提。

## 2. 角色配置：`allow.workspace`

### 2.1 结构

在 `access.yaml` 的角色 `allow` 下新增一个可选对象：

```yaml
roles:
  income_dev:
    permission_model_version: 2
    allow:
      connections: [billing]
      tableSelectors:                    # 沿用现有配置，决定能读哪些表
        - connection: billing
          schema: finance
          names: [bill_detail, cost_detail, product, customer]
          row_access: all
      tools: [lucy_catalog, lucy_read_source, lucy_query]
      workspace:                         # 新增
        space: income
        tools:                           # 能用的工具，见 §3，不允许 "*"
          - data_workspace_get
          - gov_dataset_apply
          - gov_view_apply
          - data_view_run
          - gov_view_publish
          - gov_dashboard_apply
          - gov_dashboard_publish
          - gov_workspace_refresh_start
          - obs_workspace_status_get
        edit: own                        # own：只能改自己创建的；space：可改本空间全部
        audience:                        # 看板可以自动开放给哪些人
          - "domain:example.com"
          - "email:partner@example.org"
```

### 2.2 规则

1. 一个 `space` 只能出现在一个角色中。重复时，保存角色返回 `workspace_space_conflict`，不写入。
2. `tools` 必须是非空的显式列表，只接受 §3 的 9 个名称。`edit` 缺省为 `own`。`audience` 缺省为空，表示所有查看人都要管理员确认。
3. `allow.workspace` 与 `allow.ops`、`allow.tools` 互不替代。旧式 `user.allow` 直配的用户不能获得该授权。
4. **不触发凭据换发。** `allow.workspace` 不计入 `controlPlaneWriteTools()`，不改变 `hasEffectiveControlPlaneWriteGrant` 的结果。新增、修改、删除该授权都不作废现有 Token。
5. 只有 `owner` 可以新增或扩大 `allow.workspace`。`operator` 可以查看和缩小。
6. **编辑其他字段不能丢失该授权。** `validateRoleShape` 目前拒绝未识别的键，并重建 `allow` 对象。必须让它识别 `workspace`，并把 `mergeStoredOpsForPatch` 的保留规则扩展到该字段。
7. 一个 Agent 持有多个空间授权时，调用工具必须传 `space`；只有一个时可以省略。不同角色的授权不能拼接使用。

### 2.3 可引入的表

对某空间，Lucy 单独编译该空间对应的角色（复用 `previewRolePermissionsForAdmin` 所用的角色编译路径，不与 Agent 的其他角色合并），逐表判断：

| 条件 | 结果 |
|---|---|
| 角色对该表有 `lucy_query` 能力，且 `rowGrant` 为全部行 | 可引入 |
| `rowGrant` 不是全部行 | 不可引入，原因 `row_restricted` |
| 字段暴露台账（`_exposure`）不可读 | 不可引入，原因 `exposure_unavailable` |
| 有不对外暴露的字段 | 可引入，但排除这些字段 |

Agent 自身配置了行限制（`constraints`）且涉及该空间的任一表时，该 Agent 不能使用这个空间，返回 `workspace_agent_constrained`。

## 3. MCP 工具合同

### 3.1 通用约定

- 工具名和协议字段使用 `snake_case`，符合 MCP 总纲 §6.1。工具只以规范名注册，不提供 `lucy_*` 别名。
- 注册到 `webui/server/mcp/tool-registry.ts`，新增 `toolClass: "Workspace"`。`minLegacyGrant` 为空，授权只看 `allow.workspace`。
- 未授权的工具不出现在 `tools/list`；直接调用返回 `workspace_not_granted:<tool>`。
- 返回格式沿用现有控制面信封 `{ ok, data | error }`。
- **写工具一律先预演再提交**：`dry_run` 缺省为 `true`，返回 `plan_id`、`confirm_digest` 和变更摘要。提交时传 `dry_run: false`、`plan_id`、`confirm_digest`、`idempotency_key`。预演结果 15 分钟内有效，绑定 Agent、空间、工具和参数。
- 同一 `idempotency_key`、同一参数重复提交，返回原结果并标 `replayed: true`；参数不同返回 `workspace_idempotency_conflict`。
- 所有拒绝都带 `next_step`，写明可以执行的下一步。

### 3.2 工具清单

| 工具 | 类型 | 用途 |
|---|---|---|
| `data_workspace_get` | 读 | 列出我的空间、可引入的表、已有数据集、视图、看板，以及哪些可编辑 |
| `gov_dataset_apply` | 写 | 引入、调整或移除数据集 |
| `gov_view_apply` | 写 | 新建、修改或删除视图草稿，提交时自动试跑 |
| `data_view_run` | 读 | 试跑草稿或已发布视图，返回样例 |
| `gov_view_publish` | 写 | 把草稿发布为正式版本 |
| `gov_dashboard_apply` | 写 | 新建或修改看板草稿，取得上传地址和预览链接；暂停、恢复、下线 |
| `gov_dashboard_publish` | 写 | 发布看板，或退回到某个旧修订 |
| `gov_workspace_refresh_start` | 写 | 立即更新一个看板或数据集 |
| `obs_workspace_status_get` | 读 | 查看同步、更新的状态和失败原因 |

### 3.3 入参与返回

**`data_workspace_get`**

- 入参：`space?`、`view?`（`summary`｜`tables`｜`datasets`｜`views`｜`dashboards`，默认 `summary`）、`name?`、`limit?`（默认 50，上限 200）、`cursor?`
- 返回：每个对象带 `editable`、`owner`、`status`。`tables` 视图给出可引入的表及不可引入的原因。传 `name` 时返回单个对象详情；视图详情含 SQL 和上下游。
- 未授权的表不返回，也不提示其存在。

**`gov_dataset_apply`**

- 入参：`space?`、`action`（`upsert`｜`remove`）、`name`、`connection_id`、`schema_name`、`table`、`columns?`、`row_window?`（`{ column, last_days }` 或 `{ column, last_months }`）
- 提交后立即排入首次同步，返回 `run_id`。首次同步完成前，数据集状态为 `syncing`，不能被视图引用。
- 仍被视图引用的数据集不能移除，返回 `workspace_object_in_use` 和引用者清单。

**`gov_view_apply`**

- 入参：`space?`、`action`（`upsert`｜`delete`）、`name`、`sql`（≤ 64 KiB）、`description`（说明粒度和口径，必填）
- SQL 中直接写数据集名或视图名，不带库名和 schema 名。
- 预演时在一次性 schema 中创建视图并试跑，随后删除；提交时先重复同样的检查，通过后才替换草稿。
- 返回：`columns`、前 20 行样例、`row_count_capped`（最多数到 1001）、耗时、受影响的下游草稿。

**`data_view_run`**

- 入参：`space?`、`name`、`stage`（`draft`｜`published`）、`limit?`（默认 100，上限 200）
- 返回：`columns`、`rows`、`truncated`、`data_as_of`（所用数据集中最早的同步时间）。

**`gov_view_publish`**

- 入参：`space?`、`name`、`note?`
- 只能引用已同步的数据集和已发布的视图。引用了草稿时返回 `workspace_upstream_not_published`，并列出名称。
- 正在使用旧版本的看板不受影响，直到看板重新发布。

**`gov_dashboard_apply`**

- 入参：`space?`、`action`（`upsert`｜`pause`｜`resume`｜`retire`）、`dashboard_id?`、`title`、`description?`、`data`（数组，每项 `{ key, view }`）、`schedule`、`viewers`、`page_html?`（≤ 256 KiB）
- `schedule`：`{ every: "hour"｜"day"｜"week"｜"month", at: "08:00", weekday?, day? }`，时区由部署配置决定，返回中写明时区。不接受 cron 表达式。
- 页面有两种提交方式：小页面直接放在 `page_html`；否则使用返回的 `upload`（`url`、`method: PUT`、`expires_at`、`max_bytes`）上传。
- 页面和数据都齐备后返回 `preview_url`，有效 15 分钟，绑定首个打开它的浏览器。
- `viewers`：`email:` 或 `domain:` 开头的条目，最多 200 条。

**`gov_dashboard_publish`**

- 入参：`space?`、`action`（`publish`｜`rollback`）、`dashboard_id`、`revision?`（退回时必填）
- `publish` 先完成一次完整更新，成功后才生效。首次更新失败时修订不生效，旧修订继续服务。
- 完整更新可能超过工具调用的 60 秒上限，因此提交后**立即返回**，不等更新完成。返回：`url`、`revision`、`run_id`、`state: "refreshing"`、`approval`（`auto_approved`｜`pending_admin`）、`next_refresh_at`。用 `obs_workspace_status_get` 查看结果。

**`gov_workspace_refresh_start`**

- 入参：`space?`、`target`（`{ kind: "dashboard"｜"dataset", id }`）
- 同一对象已有运行时返回该运行的 `run_id`，不重复启动。发布时如果已有运行正在执行，返回 `workspace_unavailable` 并提示稍后再发布；只是排队时，把它改成本次发布的运行。同一对象两次手动更新至少间隔 5 分钟。

**`obs_workspace_status_get`**

- 入参：`space?`、`run_id?`、`dashboard_id?`、`limit?`
- 返回最近运行的状态、起止时间、失败步骤、原因码和下一步。不返回主机名、内部地址、连接串或密码。

### 3.4 错误码

| 错误码 | 含义 | `next_step` |
|---|---|---|
| `workspace_not_granted:<tool>` | 角色没有该工具 | 联系管理员开通 |
| `workspace_space_required` | 有多个空间但没指定 | 返回可选空间 |
| `workspace_agent_constrained` | Agent 有行限制，不能使用空间 | 使用没有行限制的角色 |
| `workspace_invalid_arguments` | 入参不符合 Schema | 返回出错的字段 |
| `workspace_object_not_found` | 名称或标识不存在，或不属于这个空间 | 调用 `data_workspace_get` 查看 |
| `workspace_table_not_available` | 表不可引入。未授权与不存在使用同一错误码 | 调用 `data_workspace_get` 查看可引入的表 |
| `workspace_column_not_allowed` | 请求了不对外暴露的字段 | 返回可用字段 |
| `workspace_dataset_too_large` | 超过行数上限 | 减少列、设置 `row_window` |
| `workspace_relation_not_found` | SQL 引用了空间里没有的表或视图 | 返回名称，提示先引入 |
| `workspace_sql_rejected` | 不是单条查询，或数据库拒绝执行 | 返回数据库的脱敏原因和位置 |
| `workspace_query_timeout` | 试跑或计算超时 | 减少数据量，或拆分视图 |
| `workspace_result_too_large` | 看板单份数据超过上限 | 先汇总再展示 |
| `workspace_not_editable` | 没有编辑权 | 复制一份再改，或联系负责人 |
| `workspace_object_in_use` | 仍被引用 | 返回引用者 |
| `workspace_upstream_not_published` | 引用了未发布的视图 | 返回名称 |
| `workspace_page_rejected` | 页面过大、为空或不是 HTML | 返回上限和具体原因 |
| `workspace_plan_invalid` | 预演结果过期、不匹配或状态已变化 | 重新预演 |
| `workspace_idempotency_conflict` | 同一键用于不同参数 | 换一个键 |
| `workspace_authority_unavailable` | 暂时无法核对权限 | 稍后重试，旧数据不受影响 |
| `workspace_unavailable` | 后台服务不可用 | 稍后重试，问数不受影响 |

## 4. 后台服务 `lucy-workspace`

### 4.1 形态

- 仓库新增顶层目录 `workspace/`，独立的 `package.json` 和 `Dockerfile`。Node.js ≥ 22、TypeScript、Fastify、`pg`、`mysql2`、`zod`、`jose`，与仓库现有技术一致。
- 单进程、单副本。只监听容器内网 `7900`，Compose 不发布端口。
- 不引用 `webui/server` 的代码。两边共用的类型和工具 Schema 放在 `webui/shared/workspace-contract.ts`，构建时复制，用合同测试保证一致。

### 4.2 Lucy 与后台服务之间的认证

| 方向 | 凭据 | 要求 |
|---|---|---|
| Lucy → 服务 | HS256 JWT，`iss=lucy`、`aud=lucy-workspace`、有效期 60 秒、随机 `jti`、`body_sha256` | 服务校验签名、受众、时效、正文摘要，10 分钟内拒绝重复 `jti` |
| 服务 → Lucy | 同样格式，`iss=lucy-workspace`、`aud=lucy` | 只能调用权限核对接口 |
| Kestra → 服务 | 独立的 Bearer 密钥 | 只能调用 `POST /scheduler/tick` |

三个密钥分别存放、各不相同，至少 32 字节，从文件读取。缺失或过短时，服务拒绝启动，Lucy 保持功能关闭。

Lucy 转发工具调用时，正文带上授权结论：

```json
{
  "tool": "gov_view_apply",
  "args": { "…": "已通过入参校验" },
  "authority": {
    "actor": "agent:wangmin",
    "space": "income",
    "role_id": "income_dev",
    "edit": "own",
    "policy_version": "sha256:…",
    "audience": ["domain:example.com"],
    "tables": [
      { "connection_id": "billing", "schema": "finance", "table": "bill_detail",
        "source_name": "bill_detail", "importable": true, "excluded_columns": ["phone"] }
    ]
  }
}
```

`excluded_columns` 是不对外暴露的列，一律小写，空数组表示没有限制。沿用 Lucy 字段暴露台账的写法，比较时忽略大小写。服务不得自行推断或缓存授权结论用于其他请求。

### 4.3 内部接口（前缀 `/internal/v1`）

| 方法和路径 | 调用方 | 用途 |
|---|---|---|
| `POST /tools/:tool` | Lucy | 执行一个工具 |
| `PUT /uploads/:ticket` | Lucy | 接收页面文件 |
| `GET /dashboards` | Lucy | 列表，按查看人或按空间过滤 |
| `GET /dashboards/:slug` | Lucy | 元数据和所需的表清单，不含数据 |
| `GET /dashboards/:slug/page` | Lucy | 已填入快照的完整页面 |
| `GET /previews/:token/page` | Lucy | 草稿预览页面 |
| `POST /dashboards/:id/actions` | Lucy | 管理员确认、拒绝、暂停、恢复、下线、退回 |
| `POST /scheduler/tick` | Kestra | 核对授权、生成到期任务、唤醒执行器，立即返回。可安全重复调用 |
| `GET /livez`、`GET /readyz` | 容器编排 | 健康检查，不含业务信息 |

Lucy 侧新增 `POST /api/internal/workspace/authority`：入参 `{ space, role_id }`，返回该空间当前的授权结论。只接受后台服务的签名请求。

### 4.4 控制库（数据库 `workspace_control`）

| 表 | 关键列 | 约束 |
|---|---|---|
| `space` | `id`、`role_id`、`status`（`provisioning`／`active`／`suspended`）、`db_name`、三个账号的加密密码 | `role_id` 唯一 |
| `dataset` | `id`、`space_id`、`name`、来源三段名、`columns`、`row_window`、`status`、`last_sync_at`、`row_count`、`schema_digest` | `(space_id, name)` 唯一 |
| `view` | `id`、`space_id`、`name`、`owner`、`draft_sql`、`draft_status`、`description`、`current_version` | `(space_id, name)` 唯一 |
| `view_version` | `view_id`、`version`、`sql`、`sql_sha256`、`columns`、`upstream`、`depth`、`published_by`、`published_at` | 不可修改 |
| `dashboard` | `id`、`slug`、`space_id`、`owner`、`status`、`active_revision`、`approval_status` | `slug` 唯一 |
| `dashboard_revision` | `dashboard_id`、`revision`、`title`、`page_html`、`page_sha256`、`data_bindings`（绑定到具体视图版本）、`required_tables`、`schedule`、`viewers` | 不可修改 |
| `refresh_run` | `id`、`target`、`trigger`、`status`、`attempt`、`step`、`reason`、起止时间 | 同一对象最多一个未结束的运行 |
| `snapshot` | `id`、`dashboard_id`、`revision`、`payload`（JSONB）、`data_as_of`、`policy_version`、`created_at` | 写入后不可修改 |
| `plan`、`idempotency`、`ticket` | 预演、幂等、上传和预览凭据 | 到期清理；凭据只存摘要 |
| `event` | 时间、主体、动作、对象、结果、摘要 | 只增不改 |

保留策略：每个看板保留最近 20 个修订；快照保留当前生效的和最近 7 份；`refresh_run` 90 天；`event` 180 天。

### 4.5 空间数据库

每个空间一个数据库 `ws_<space>`，三个登录账号按架构方案 §6 创建。库内 schema：

| schema | 内容 | 归属 |
|---|---|---|
| `base` | 同步来的基础表 | `ws_<space>_sync` |
| `staging` | 同步中的临时表 | `ws_<space>_sync`，其他账号无权限 |
| `draft` | 视图草稿 | `ws_<space>_dev` |
| `pub` | 当前发布版本 | `ws_<space>_dev` |
| `archive` | 历史版本，命名 `<视图名>__v<版本>` | `ws_<space>_dev` |

创建时必须完成：

1. 回收 `PUBLIC` 对数据库的 `CONNECT` 和 `TEMP`，以及对 `public` schema 的全部权限。
2. 三个账号都是 `NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`，互不为成员。
3. 不安装 `dblink`、`postgres_fdw`、`file_fdw` 及任何过程语言扩展。
4. `ws_<space>_dev` 对本库有 `CREATE` 权限，用于建一次性 schema；用户 SQL 接触不到这项权限，因为它只能作为 `CREATE VIEW` 的查询部分执行。
5. 密码随机生成，用 AES-256-GCM 加密后存入控制库，加密密钥从文件读取。

### 4.6 执行用户 SQL 的强制要求

以下各条来自实测，缺一不可：

1. 创建视图只用 `ws_<space>_dev`，试跑和计算只用 `ws_<space>_read`。**禁止使用共用账号加 `SET ROLE`。**
2. 用户 SQL 只能走扩展查询协议（`pg` 的 `queryMode: "extended"`）。
3. 创建语句的前半段固定为 `CREATE VIEW <schema>.<name> AS`，名称由服务校验并加引号，后面只拼接用户 SQL。
4. 试跑和计算每次都显式执行 `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY`，在事务内用 `SET LOCAL` 设置 `statement_timeout`、`lock_timeout`、`work_mem`、`search_path`。
5. 服务自己计时，超过上限 5 秒后主动取消查询，不依赖数据库的超时设置。
6. 每次执行用新连接，结束即关闭，不放回连接池。
7. 空间级互斥锁放在控制库，不用空间数据库的咨询锁。用户 SQL 可以占用后者。
8. 数据库报错只返回错误类别、对象名和位置，不返回 SQL 原文以外的内部信息。

### 4.7 视图版本

利用 PostgreSQL 的特性：视图绑定的是对象本身，改名不影响已有引用。

- **草稿**：在一个事务里删除同名草稿及依赖它的草稿，再按依赖顺序重建。重建失败的下游草稿标为 `invalid`，不影响本次保存。`search_path` 为 `draft, pub, base`。
- **发布**：在一个事务里把 `pub` 中的旧版本移到 `archive` 并改名，再创建新版本。`search_path` 为 `pub, base`，因此引用不到草稿。
- **固定版本**：下游视图和看板继续使用旧版本，直到自己重新发布。看板修订记录视图标识和版本号，**不记录物理位置**：同一版本发布时在 `pub`，被新版本取代后移到 `archive`，位置在使用时按当前版本推算。
- **循环引用**：重建时旧对象已删除，循环会变成“找不到对象”，自然被拒绝。
- **清理**：没有任何修订或视图引用的 `archive` 视图，30 天后删除。

### 4.8 同步

- 来源在 `sources.yaml` 中配置：Lucy 连接标识 → 类型、地址、只读账号、密码文件、TLS。这份配置与 Lucy 的 `ktx.yaml` 分开，**不读取 `.ktx/secrets/`**。
- 第一版支持 PostgreSQL 和 MySQL。StarRocks 与 Doris 走 MySQL 协议，标为实验性，需单独取证。
- 只发送由服务生成的 `SELECT <列> FROM <表> [WHERE <时间窗口>]`，标识符按来源方言转义，窗口值参数化。
- 流式读取，写入 `staging`。先核对行数上限和列结构，全部成功后，在一个事务里对本次涉及的表执行 `TRUNCATE` 加 `INSERT … SELECT`。
- **不能用改名替换基础表**，否则视图仍读旧表，新表也没有原来的授权。
- 来源列消失或类型不兼容时，本次同步失败，保留旧数据，原因 `dataset_schema_drift`。来源新增列不影响已有数据集。

### 4.9 更新计划与 Kestra

- 更新计划存在控制库。Kestra 只有一条固定流程，随代码放在 `workspace/kestra/`，每 5 分钟运行一次。
- 每次领取任务时，服务同时向 Lucy 核对全部在用空间的授权，删除已收回授权的数据，并把受影响的看板标为 `restricted`。
- 到期判断由服务完成。停机期间错过的多次更新，恢复后只补一次。
- Kestra 的流程只有一个 HTTP 请求任务，调用 `POST /internal/v1/scheduler/tick`。领取、并发、重试和失败通知全部由服务完成，因此不依赖 Kestra 的循环和错误处理语法。
- 服务内的执行器最多同时执行 2 个运行。领取时写入 35 分钟租约，服务重启后由下一次 tick 重新领取。
- 可重试的失败最多执行 3 次，间隔 5 分钟和 15 分钟。用尽后标为 `failed` 并通知负责人。权限收回、数据超限、SQL 错误不重试。
- Kestra 的管理界面只绑定本机地址，启用登录，关闭 AI 功能和匿名统计。
- 失败通知由服务发送到部署配置的 Webhook，内容含看板名、负责人、失败步骤、时间和链接，不含数据和 SQL。

## 5. Lucy 侧改动

### 5.1 MCP 代理

| 文件 | 改动 |
|---|---|
| `webui/server/mcp/tool-registry.ts` | 登记 9 个工具，新增 `Workspace` 分类；同步更新冻结数量的断言 |
| `webui/server/workspace/grants.ts`（新） | 解析 `allow.workspace`，匹配工具和空间 |
| `webui/server/workspace/authority.ts`（新） | 生成授权结论 |
| `webui/server/workspace/gateway.ts`（新） | 签名、转发、超时、错误转换 |
| `webui/server/proxy/acl.ts` | `EffectivePermissions` 增加 `workspaceGrants`；为 `Workspace` 分类增加独立授权分支 |
| `webui/server/proxy/mcp-proxy.ts` | 在控制面分流之前增加 `Workspace` 分支；`tools/list` 按授权加入描述 |
| `webui/server/admin/roles.ts` | 校验、保留、所有者门禁 |
| `webui/server/admin/mcp-tools.ts` | 不改代码。补测试，固定新工具不出现在普通工具勾选页 |

约束：

1. 新分支只在工具属于 `Workspace` 分类时进入。其他工具的授权、预算、缓存、调度和返回不变。
2. 转发超时 60 秒，并发上限 8，使用独立连接池，不占用问数的执行容量和问询预算。
3. 审计复用 `recordRequestAudit`。`sql`、`page_html` 只记录长度和 SHA-256。
4. `initialize` 指令只在功能开启且该 Agent 有授权时，增加一段使用说明。
5. **入参不改名。** `translateIncomingToolCall` 会把 `connection_id` 等键改成驼峰，`Workspace` 分类必须跳过这一步。
6. **审计先脱敏再捕获。** 现有代码会把执行参数原文写入审计（上限 64 KiB），不处理就会留下 SQL 和页面内容。`setAuditExecArgs`、`summarizeArgsForAudit`、`canonicalExecutionArgsRecord` 三处都要传脱敏后的参数。
7. 复制角色时不带 `allow.workspace`，否则两个角色会占用同一个空间。
8. 详细写法以一个 Skill 提供（`skills/workspace-dashboard/`），由 `skill_get` 读取，按现有 `roles_allowed` 授权。

### 5.2 WebUI 服务

| 路径 | 认证 | 用途 |
|---|---|---|
| `POST /api/viewer/auth/login`、`logout`，`GET /api/viewer/auth/status` | 公开入口，限流 | 查看人登录 |
| `POST /api/viewer/auth/oidc/start`、`GET …/callback` | 公开入口 | 查看人单点登录，独立回调地址 |
| `GET /api/viewer/dashboards` | 查看人会话 | 我能看的看板 |
| `GET /api/viewer/dashboards/:slug` | 查看人会话 | 标题、更新时间、状态 |
| `GET /api/viewer/dashboards/:slug/frame` | 查看人会话 | 隔离页面 |
| `GET /api/workspace/previews/:token/frame` | 预览凭据 | 草稿预览 |
| `PUT /api/workspace/uploads/:ticket` | 上传凭据 | 上传页面 |
| `GET /api/workspace/dashboards`、`POST …/:id/actions` | 管理员会话 | 管理 |
| `GET /api/workspace/viewers`、`POST /api/workspace/viewers`、`POST /api/workspace/viewers/:id/actions` | 管理员会话 | 创建、停用本地查看账号，重置密码，作废会话 |
| `POST /api/internal/workspace/authority` | 服务签名 | 权限核对 |

除管理接口外，以上路径不经过管理员会话检查，但必须在 `isPublicApi`（`auth/guard.ts`）和 `public-entry-surface.ts` 中逐条精确登记，不能放开整个前缀。

### 5.3 查看人身份

1. 查看人与 WebUI 管理员、MCP Agent 完全分开。Cookie `lucy_viewer_session`，`HttpOnly`、`SameSite=Lax`，HTTPS 下加 `Secure`。空闲 8 小时、最长 12 小时失效。
2. 会话和本地查看账号存在 Lucy 侧的 `.ktx-ui/workspace-viewer.sqlite`，可以逐个或按账号作废。查看人身份不进入后台服务的数据库，后台只收到已核实的邮箱。
3. 支持两种登录：企业单点登录（复用现有 OIDC 客户端代码，要求身份提供方返回已验证的邮箱。现有 `verifyIdToken` 只返回 `sub`，需增加 `email` 和 `email_verified`；`email_verified` 不为 `true` 时拒绝登录）；本地查看账号（管理员创建，复用现有密码哈希与限流）。
4. 管理员身份不自动获得看板内容。要看内容，需用查看人身份登录，并在名单内。
5. WebUI 处于无认证模式（`open`）时，本功能不启用。

## 6. 核心流程（伪代码）

```text
# 1. 工具调用（Lucy 代理）
on tools/call(tool) where registry.class(tool) == Workspace:
  if feature disabled: return unknown tool
  grants = effectivePermissions(identity).workspaceGrants
  candidates = [g for g in grants if tool in g.tools]        # 同一条授权内匹配，不拼接
  if none: deny workspace_not_granted:<tool>
  grant = select by args.space, or the only candidate; else deny workspace_space_required
  authority = compileRoleAuthority(grant.role_id)            # 只编译该角色
  if agentConstraints(identity) intersects authority.tables: deny workspace_agent_constrained
  args = validate(schema[tool], args)                        # 未知字段拒绝
  audit.begin(tool, digest(args.sql, args.page_html))
  result = gateway.post(sign(tool, args, authority), timeout = 60s)
  if transport failure: result = workspace_unavailable       # 不重试写操作
  before output: recheck token revocation and grant          # 复用现有发送前屏障
  audit.end(result.code); return envelope(result)

# 2. 保存视图（后台服务）
apply_view(authority, name, sql, dry_run):
  require identifier(name), size(sql) <= 64 KiB, editable(view, authority)
  with control.lock(space):
    # 先试跑，再替换。顺序不能反：先删旧草稿会持有锁，另一连接的试跑会被阻塞
    trial = random schema name
    as dev: CREATE SCHEMA trial; extended("CREATE VIEW trial.name AS " + sql); grant read
    try:
      as read: BEGIN READ ONLY; sample = SELECT * FROM trial.name LIMIT 1001; COMMIT
    finally:
      as dev: DROP SCHEMA trial CASCADE                     # 启动时清理残留的 trial_*
    if failed: return mapped error                           # 草稿未改动
    dependents = draft views depending on draft.name         # 查 pg_depend，不解析 SQL
    if dry_run: return plan(digest(name, sql, upstream versions), sample, dependents)
    verify plan_id, confirm_digest, idempotency_key, upstream unchanged
    as dev: BEGIN
      DROP VIEW draft.name CASCADE
      extended("CREATE VIEW draft.name AS " + sql)
      for v in dependents in order: SAVEPOINT; recreate v, or roll back to it and mark invalid
    COMMIT; record event
  return columns, sample, invalid_dependents

# 3. 更新看板（后台服务，由定时、手动或发布触发）
execute(run):                                                # 由服务内执行器调用，已持有租约
  if run already terminal: return stored result              # 可安全重复调用
  rev = run.revision or dashboard.active_revision            # 发布触发的运行带修订号，定时和手动的不带
  authority = lucy.authority(space, role_id)
  if unreachable: raise retryable workspace_authority_unavailable
  if role missing or any rev.required_tables not importable:
    mark dashboard restricted; finish(run, "restricted"); return
  datasets = transitive datasets of rev.data_bindings
  for d in datasets: load d into staging, check limit and columns              # 不持锁，避免大表同步时用户无法保存
  with control.lock(space):
    tx(sync): for d in datasets: TRUNCATE base.d; INSERT FROM staging.d   # 一起替换
    tx(read, REPEATABLE READ READ ONLY):
      for b in rev.data_bindings: rows = SELECT * FROM physical_of(b.view, b.version) LIMIT max_rows + 1
        if count > max_rows: raise workspace_result_too_large              # 不静默截断
  authority2 = lucy.authority(space, role_id)                # 计算期间可能被收回
  if authority2 no longer covers rev: mark restricted; discard; return
  tx(control): insert snapshot
               if rev is active_revision: current_snapshot = it
               elif rev.approval in (auto_approved, approved): active_revision = rev; current_snapshot = it
               else: 只保存快照，不切换              # 等管理员确认，旧修订继续服务
  finish(run, "succeeded")
on error: keep current_snapshot and active_revision; record step and reason

# 4. 打开看板（Lucy WebUI）
open(slug, session):
  if no valid viewer session: 401 and show login
  meta = workspace.dashboard(slug)
  if meta missing or viewer not in meta.viewers: 404         # 两者返回相同
  if meta.status not in (active, paused): 404
  authority = compileRoleAuthority(meta.role_id)
  if not covers(authority, meta.required_tables): show restricted; return no data
  if viewer not in authority.audience and revision not approved by admin: 404
  page = workspace.page(slug)                                # 数据已填入
  reply with isolation headers (§8.2); record event dashboard_viewed
```

说明：一次性 schema 只存在于单次试跑，由 `dev` 账号创建，仅授权给本空间的 `read` 账号。“先试跑再替换”的顺序已实测：反过来做会触发锁等待超时。

## 7. 状态

| 对象 | 状态 | 转换 |
|---|---|---|
| 空间 | `provisioning` → `active` ⇄ `suspended` | 首次调用时创建；角色被删除或失去 `allow.workspace` 时暂停；恢复授权后可用。不自动删除数据 |
| 数据集 | `syncing` → `ready`；`ready` → `failed` → `ready`；任意 → `revoked` | 授权收回时，10 分钟内删除该空间中的对应数据 |
| 视图草稿 | `valid`、`invalid` | 见 §4.7 |
| 看板 | `draft` → `active` ⇄ `paused`；`active` ⇄ `restricted`；任意 → `retired` | `paused` 仍可查看旧数据；`restricted` 和 `retired` 不可查看 |
| 审批 | `auto_approved`、`pending_admin`、`rejected` | 见 §8.1 |
| 更新运行 | `queued` → `running` → `succeeded`｜`failed`｜`restricted`；`running` 超过 35 分钟由下次领取时收回重跑 | — |

## 8. 安全要求

### 8.1 发布审批

1. 查看名单的每一条都落在该空间 `audience` 范围内时，自动通过，立即发布。
2. 任何一条超出范围时，修订进入 `pending_admin`。旧修订继续服务，新修订先算一次数据以便尽早发现错误，但不生效。管理员确认后重新更新一次，成功后才切换。
3. 每次发布都重新判断。`audience` 被缩小后，超出范围的查看人立即失去访问。
4. 管理员在看板列表中可以看到每个看板的负责人、查看人数、最近查看时间和负责人是否仍有授权，用于定期检查。

### 8.2 页面隔离

外壳页用 `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer">` 加载隔离页面。隔离页面的响应头固定为：

```text
Content-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline';
  img-src data:; font-src data:; base-uri 'none'; form-action 'none';
  frame-ancestors 'self'; sandbox allow-scripts
X-Frame-Options: SAMEORIGIN
Cache-Control: no-store
```

- 只对 `…/frame` 两条路径使用这组响应头。`registerWebSecurity` 按路由配置选择策略，其他路径保持不变。
- 禁止添加 `allow-same-origin`、`allow-popups`、`allow-top-navigation`、`allow-forms`、`allow-downloads`。
- 外壳页沿用现有策略 `default-src 'self'`，因此隔离页面不能跳转到外部地址。
- 外壳页不处理隔离页面发来的任何消息。

### 8.3 页面与数据的约定

- 页面是单个 HTML 文件，≤ 2 MiB，脚本、样式、图表库都要内联。
- 服务在文档类型声明之后、其他内容之前插入 `<script type="application/json" id="lucy-data">`，解析器会把它归入 `<head>`。数据中的 `<`、`>`、`&`、U+2028、U+2029 全部转义。

```json
{
  "meta": { "title": "…", "updated_at": "2026-12-22T08:03:11+08:00", "data_as_of": "…", "last_refresh": "succeeded" },
  "data": {
    "monthly_margin": {
      "columns": [{ "name": "month", "type": "text" }, { "name": "income", "type": "numeric" }],
      "rows": [["2026-11", 5268000.55]]
    }
  }
}
```

- 数值超出 JavaScript 能精确表示的范围时，以字符串输出，并在 `columns` 中标 `encoding: "string"`。
- 数据更新时间和“最近一次更新失败”的提示由外壳页显示，页面无法隐藏或伪造。

### 8.4 其他

1. 密码、密钥、业务数据和 SQL 原文不写入日志。
2. 上传和预览凭据为 256 位随机数，数据库只存摘要，一次性使用。
3. 后台服务、PostgreSQL、Kestra 都不发布到外网端口。
4. 备份包含控制库、全部空间库和加密密钥文件。密钥与数据分开保存。

## 9. 限制

全部可以用环境变量调整，右列为默认值。

| 项目 | 默认值 |
|---|---|
| 单个数据集行数 / 单个空间总容量 | 200 万行 / 20 GiB |
| 视图叠加层数 | 3 |
| 试跑超时 / 看板单份数据计算超时 | 30 秒 / 5 分钟 |
| 单次更新总时长 | 30 分钟 |
| 看板数据份数 / 单份行数 / 单份快照大小 | 10 / 1000 / 5 MiB |
| 页面大小 | 2 MiB |
| 更新频率 | 最快每小时 |
| 每个空间的看板数 | 50 |
| 同时执行的更新 / 试跑 | 2 / 4 |

## 10. 配置与部署

新增 `deploy/compose/docker-compose.workspace.yml`，与现有 Compose 文件叠加使用。包含 `lucy-workspace`、`workspace-postgres`（PostgreSQL 16）、`workspace-kestra`，镜像锁定到摘要。

| 变量 | 位置 | 说明 |
|---|---|---|
| `LUCY_WORKSPACE_ENABLED` | Lucy | 默认关闭。关闭时工具不可见，相关路径返回 404 |
| `LUCY_WORKSPACE_URL` | Lucy | 后台服务内网地址 |
| `LUCY_WORKSPACE_SIGNING_KEY_FILE` | Lucy、服务 | Lucy 签名密钥 |
| `LUCY_WORKSPACE_CALLBACK_KEY_FILE` | Lucy、服务 | 服务回调 Lucy 的签名密钥 |
| `LUCY_PUBLIC_WEBUI_URL` | Lucy | **新增变量**。WebUI 对外地址，用于生成看板和上传链接。未配置时本功能不启用 |
| `WORKSPACE_PG_ADMIN_URL_FILE` | 服务 | 用于创建空间库和账号 |
| `WORKSPACE_ENCRYPTION_KEY_FILE` | 服务 | 加密空间账号密码 |
| `WORKSPACE_SOURCES_FILE` | 服务 | 业务库只读连接 |
| `WORKSPACE_LUCY_URL` | 服务 | Lucy WebUI 的内网地址，用于核对权限 |
| `WORKSPACE_KESTRA_TOKEN_FILE` | 服务、Kestra | 定时任务凭据。Kestra 开源版通过 `SECRET_` 开头的环境变量读取，值需 Base64 编码 |
| `WORKSPACE_TIMEZONE` | 服务 | 默认 `Asia/Shanghai` |
| `WORKSPACE_ALERT_WEBHOOK_FILE` | 服务 | 失败通知地址，可不配置 |

**健康检查**：后台服务状态不影响 Lucy 的 `livez` 和 `readyz`。状态在 `obs_workspace_status_get` 和看板列表页显示。

**升级与回退**：控制库结构变更用按序号的迁移脚本，只允许向前兼容的增量变更。关闭 `LUCY_WORKSPACE_ENABLED` 即可停用，不需要改动 `access.yaml`；旧版本 Lucy 会忽略 `allow.workspace`，但在旧版本中保存该角色会丢失此字段，回退说明中必须写明。

## 11. 成功标准

| ID | 合同 |
|---|---|
| SC-01 | 已接入的用户在角色获得授权后，不改地址、不换密钥、不重装，重新获取工具列表即可看到并使用新工具；原 Token 未作废 |
| SC-02 | 没有授权的 Agent，`tools/list` 与本功能开启前完全一致；直接调用返回 `workspace_not_granted:<tool>` |
| SC-03 | 只授权部分工具时，只有这些可见、可调用；两个角色的授权不能拼接。仅加工角色可试算视图，看不到两个看板工具，直接调用也被拒绝且不产生修订。发布角色在授权范围内可完成发布。撤销看板工具授权后再次调用被拒绝，已授权的视图试算仍可用 |
| SC-04 | 在 WebUI 修改该角色的说明或表清单并保存后，`allow.workspace` 原样保留；非 `owner` 不能新增或扩大授权 |
| SC-05 | 未授权的表、不存在的表返回相同错误，不泄露是否存在；行级受限的表不能引入；不暴露的字段不会被同步 |
| SC-06 | 两张来自不同连接的表引入后，可以在一个视图中关联，结果与独立计算一致 |
| SC-07 | SQL 引用空间里没有的表时被拒绝，包括藏在子查询、CTE 和另一个视图中的情况 |
| SC-08 | 用 `set_config` 切换身份并嵌套查询、连接其他空间的库、读取服务器文件，全部失败 |
| SC-09 | 夹带第二条语句、写入数据、创建对象、关闭只读后写入，全部失败，且空间内没有残留对象 |
| SC-10 | 超时查询在上限加 5 秒内结束，不影响同时进行的其他试跑 |
| SC-11 | 写工具省略 `dry_run` 时不产生变更；重复提交只执行一次；预演后上游发生变化时提交被拒绝 |
| SC-12 | `edit: own` 的用户不能修改他人的视图和看板，`edit: space` 可以；所有人都不能修改基础表 |
| SC-13 | 发布新版视图后，已发布的看板结果不变；看板重新发布后才使用新版 |
| SC-14 | 看板的一次更新中任何一步失败，旧快照完整保留，外壳页显示失败提示，负责人收到通知 |
| SC-15 | 来源数据变化后，到点自动更新，用户不做任何操作；用户电脑关机、用户账号停用后仍然更新 |
| SC-16 | 计划时间后 15 分钟内完成更新（lean 夹具）；停机跨过多次计划时间，恢复后只补一次 |
| SC-17 | 同一 `run_id` 重复执行、执行中途服务重启，都不产生重复快照，也不留下部分更新的数据 |
| SC-18 | 看板单份数据超过行数上限时，更新失败并说明原因，不静默截断 |
| SC-19 | 查看名单在 `audience` 内时立即发布；超出时进入待确认，旧修订继续可用；`audience` 缩小后，超出的人立即不能查看 |
| SC-20 | 未登录、不在名单、看板不存在，都不返回任何数据；后两种情况的响应相同 |
| SC-21 | 收回角色对任一所用表的授权后，下一次打开看板即停止显示，包括旧快照；10 分钟内删除该空间中的对应数据 |
| SC-22 | 查看人会话不能访问任何管理接口；管理员会话不能直接读取看板内容 |
| SC-23 | 隔离页面不能读取 Cookie、本地存储和外层页面，不能访问外网，不能跳转到外部地址 |
| SC-24 | 数据中含 `</script>` 等内容时，页面不执行注入的代码 |
| SC-25 | 改版和退回后链接不变；退回时页面、视图版本、名单一起退回 |
| SC-26 | 停掉后台服务、PostgreSQL 或 Kestra 任意一个，Lucy 问数、治理页面和健康检查正常；新工具返回可执行的下一步 |
| SC-27 | 功能关闭且未安装扩展后台时，Lucy 能独立启动并通过纯 MCP 完成原有问数，工具清单、接口、页面响应头和 `initialize` 指令与基线一致 |
| SC-28 | 日志、审计、错误返回和通知中，不出现密码、密钥、业务数据行和 SQL 原文 |

**验收分层**：SC-08、SC-09、SC-23、SC-24 为安全必过项，任何一条失败都不能收口。

**性能分级**：本条在共享代理文件中增加局部分支，不改原有授权、预算、调度和缓存，按普通 MCP 功能做局部对照。对照用例为同一 Agent 的 `lucy_query`，改前改后各 10 次。实际改动触及共享热路径时，升级为专项 MIP。

**夹具档**：`lean`。两个来源库（MySQL、PostgreSQL），共 4 张基础表，每张不超过 1 万行。使用专属 Compose 项目名和数据卷。

## 12. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 取数后在本机做视图和看板，手动更新，别人打不开 | 在原来的 Agent 中完成开发和发布，自动更新，有固定链接 | ↑ | SC-01、SC-15 | — |
| P2 治理方 | 数据离开平台后无法管理 | 看板的权限和负责人可查可停；多一项角色配置 | ↑ | SC-04、SC-19、SC-21 | — |
| P3 运维方 | 维护一个 Lucy 容器 | 启用后多维护三个容器及其备份 | ↓ | §10 | 默认关闭；停用不影响问数（SC-26、SC-27）；提供部署、备份、恢复手册 |
| P4 管理层 | 看到的本地看板无法确认数据时间和来源 | 固定链接，明确显示更新时间和更新是否失败 | ↑ | SC-14 | — |

## 13. 导航 IA

不增删改一级分组、二级菜单项或页内分页 Tab。看板列表通过链接进入，角色授权在现有角色详情页内编辑。如果以后要在侧边栏增加入口，需要委托人单独确认。

## 交互合同

- 路由：新路由：/dashboards、新路由：/dashboards/:slug、/admin/roles/:roleId
- 基准页：/admin/agents
- 一件事：查看人找到并打开自己有权查看的看板；管理员在同一列表处理待确认、停用和退回，并在角色详情中配置空间授权。
- 状态：首访：未登录时显示登录面板，登录后回到原链接；空：说明没有可查看的看板或尚未配置授权，并写明下一步；加载：保留页面结构并显示加载提示；错误：在面板内写明原因并提供重试；0 条：筛选无结果时提示调整条件并保留已选条件；成功：显示标题、更新时间和内容；部分：更新失败时显示上一次成功的数据和失败提示
- 主动作：每页至多一个 primary。列表页为「打开看板」，看板页无 primary，角色详情沿用既有「保存」；不做 在线编辑、拖拽做图、免登录分享
- 决定信息：标题、负责人、数据更新时间、最近更新结果、查看范围和待确认原因
- 术语：本条新增加工空间、托管看板、可编辑范围、可看范围
- 台账：无新台账
- 状态维度：看板状态、更新结果、审批状态分别显示，同一状态维度不得互相否定

## 元素清单

- E1｜/dashboards｜首访｜主工作区｜未登录时显示登录面板，登录后回到列表
- E2｜/dashboards｜空｜主工作区｜写明没有可查看的看板，并提示向负责人申请
- E3｜/dashboards｜加载｜主工作区｜显示加载提示，不显示为空
- E4｜/dashboards｜错误｜主工作区｜写明原因并提供重试，后台服务不可用时说明问数不受影响
- E5｜/dashboards｜0 条｜筛选区｜提示调整条件，已选条件保留
- E6｜/dashboards｜成功｜列表｜显示标题、负责人、更新时间和更新结果
- E7｜/dashboards｜部分｜列表｜更新失败的看板带失败标识，仍可打开
- E8｜/dashboards｜主动作｜列表｜每行「打开看板」，管理操作收在更多菜单并需二次确认
- E9｜/dashboards｜决定信息｜列表｜管理员可见查看人数、最近查看时间、待确认原因
- E10｜/dashboards/:slug｜首访｜主工作区｜未登录时显示登录面板，登录后打开原看板
- E11｜/dashboards/:slug｜空｜主工作区｜首次更新未完成时说明正在准备数据
- E12｜/dashboards/:slug｜加载｜内容区｜显示加载提示，标题先出现
- E13｜/dashboards/:slug｜错误｜主工作区｜无权查看与不存在使用同一说明，不泄露看板信息
- E14｜/dashboards/:slug｜0 条｜内容区｜数据为空时由页面显示，外壳仍显示更新时间
- E15｜/dashboards/:slug｜成功｜内容区｜完整显示看板内容
- E16｜/dashboards/:slug｜部分｜页头｜更新失败时提示正在显示上一次成功的数据
- E17｜/dashboards/:slug｜主动作｜页头｜无 primary，只提供返回列表
- E18｜/dashboards/:slug｜决定信息｜页头｜标题、负责人、数据更新时间始终可见
- E19｜/admin/roles/:roleId｜首访｜加工空间授权区｜未配置时折叠并写明用途
- E20｜/admin/roles/:roleId｜空｜加工空间授权区｜未选择工具时说明用户看不到新工具
- E21｜/admin/roles/:roleId｜加载｜加工空间授权区｜显示加载提示，保存不可用
- E22｜/admin/roles/:roleId｜错误｜加工空间授权区｜空间标识冲突或无权修改时写明原因，已填内容保留
- E23｜/admin/roles/:roleId｜0 条｜可引入的表｜没有可引入的表时逐项写明原因
- E24｜/admin/roles/:roleId｜成功｜加工空间授权区｜显示已授权的工具、可编辑范围和可看范围
- E25｜/admin/roles/:roleId｜部分｜可引入的表｜部分表不可引入时分别标明原因
- E26｜/admin/roles/:roleId｜主动作｜页头｜沿用既有「保存」为唯一 primary
- E27｜/admin/roles/:roleId｜决定信息｜加工空间授权区｜说明保存后用户无需更换密钥，并显示可引入的表数量

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：未评
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：未评
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：未评
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：未评
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：未评
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：未评

## 14. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md).

New terms: 实施前在术语标准中登记以下词条。

| 英文标识 | UI 主术语 | 不使用 |
|---|---|---|
| Workspace / space | 加工空间 | 工作台、工作区 |
| Dataset | 数据集 | 底表 |
| Workspace view | 空间视图 | 视图（单独使用，会与数据库视图混淆） |
| Hosted dashboard | 托管看板 | 大屏、驾驶舱、报告 |
| Edit scope | 可编辑范围 | 编辑权限（裸用） |
| Audience | 可看范围 | 受众 |

工具名、空间标识、表名、字段名和链接按标准添加翻译防御。

## 15. 待裁定与待确认

| # | 事项 | 由谁定 | 影响 |
|---|---|---|---|
| 1 | 架构方案 §8 的 C1–C5 | 委托人 | 未裁定不能终稿确权 |
| 2 | 名单超出可看范围时转管理员确认（§8.1 第 2 条）是否接受 | 需求方 | 若要求全部自动通过，数据可能发给无权查看的人，需另行评估 |
| 3 | 后台服务和数据库由谁运维 | 需求方 | 开工前确定 |
| 4 | 公司的身份提供方是否返回已验证邮箱（`email_verified: true`） | Lucy 开发 | 不返回时，第一版只用本地查看账号 |
| 5 | ~~需求编号是否已被占用~~　已核实（2026-12-22）：`REQ-0299`–`REQ-0303` 已被在途 PR #191／#192 占用，本条顺延为 `REQ-0304` | 需求台维护人 | 已关闭；若合入前再次被占用，按序顺延并同步 4 份文档与 3 个索引 |

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1-draft | 2026-12-22 | 初稿。基于只读源码核对和 PostgreSQL 隔离实测；未改运行代码，未执行 UAT |
| v0.2-draft | 2026-12-22 | 按源码接入点和参考代码实测修订：列限制改为 `excluded_columns`；视图物理位置改为推算；Kestra 只调用一个接口，重试移入服务；补审计脱敏、入参不改名、复制角色、查看账号管理接口。功能范围和 SC 不变 |
| v0.3-draft | 2026-12-22 | 明确 Lucy 独立运行、按角色组合扩展及五项待裁定边界。补充 SC-03 的直接调用与撤权检查、SC-27 的无扩展启动和纯 MCP 验证。未执行 UAT |
