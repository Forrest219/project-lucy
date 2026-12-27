# 加工空间与看板托管 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 加工空间与看板托管 Spec |
| 文档类型 / 版本 | Spec / v1.0 |
| 撰写日期 | 2026-12-22 |
| 委托人 | xingchen |
| 架构对齐 | MCP §6.1 · MCP §6.3 · MCP §6.5 · AUTH-02 · AUTH-06 · AUTH-07 · AUTH-08 · 治理面 §2 · AR-04 · ADJ-006 · ADJ-007 · ADJ-008 · ADJ-009 · ADJ-010 · ADJ-011 · ADJ-012 · ADJ-013 · ADJ-014 |
| 基于材料 | [架构方案](../design/design-2026-12-22-agent-workspace-and-dashboard-hosting.md)；[Live Report 设计](../design/design-agent-live-report.md)；终审主干 `eb00bfe3b`。原稿 `93c28f0` 的 PostgreSQL 16.15 隔离实验仅为历史输入 |
| 适用范围 | Lucy MCP 代理、WebUI 服务、角色配置；新增独立后台服务 `lucy-workspace`；Docker Compose 单实例部署 |
| 输出位置 | `docs/specs/lucy-20261222-agent-workspace-and-dashboard-hosting-spec.md` |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S2 |
| 状态 | S2｜v1.0 终稿已确权，未获开发授权，未执行 UAT |
| 关联需求 | [REQ-0304](../backlog/entries/REQ-0304-agent-workspace-and-dashboard-hosting.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261222-agent-workspace-and-dashboard-hosting-plan.md) · [开发手册](../design/design-2026-12-22-agent-workspace-dev-handbook.md) |
| 建议分支 | `feat/req0304-agent-workspace-dashboards`，从最新 `origin/main` 创建，PR 目标 `main` |
| 决策与验收 | [架构](../design/design-2026-12-22-agent-workspace-and-dashboard-hosting.md) · [手册](../design/design-2026-12-22-agent-workspace-dev-handbook.md) · [裁定](../governance/arch-decisions.md) · [UAT](../qa/uat/suites/agent-workspace-dashboards/suite.md)（NOT RUN） |
| 本次修订 | 2026-12-27，基线 `eb00bfe3b`，未排期，仅文档 |
| 终稿确权 | 2026-12-27 · [独立终审与闭环](../reviews/2026-12-27-req0304-s2-independent-review.md) · 仅 S2 |

> **编号注记（2026-12-22）**　原拟 `REQ-0299`；因在途 PR #192（`REQ-0299`／`REQ-0300`）与 PR #191（`REQ-0301`–`REQ-0303`）已占用，顺延为 `REQ-0304`；原文档分支 `codex/req0299-spec` 仅保留历史名称。

## 闭口层级

- 层级：功能合同
- 本条承诺：Lucy 可独立提供原有问数能力。接入扩展后，按 `allow.workspace.tools` 逐项授权。加工角色可引入授权表、编写和试算视图。另获看板创建和发布授权后，可发布定时更新的声明式交互看板。查看人通过固定链接登录，单独核验查看资格。
- 本条出口：SC-01–SC-36。
- 不在本条出口：自由 HTML、脚本托管、通用 BI 和 ETL、Workspace 直连业务库、行级受限表的引入；按查看人显示不同数据；Excel 等文件上传；StarRocks 作为空间数据库；K8s／Helm 交付；多副本；拖拽做图；AI 自动重写结论；客户现场交付。
- 上线关系：本条收口不表示可上线。

## 1. 术语与标识

| 名称 | 定义 | 标识规则 |
|---|---|---|
| 加工空间（space） | 与一个 Lucy 角色一一对应的隔离开发范围 | `^[a-z][a-z0-9_]{1,30}$`，创建后不可改 |
| 数据集（dataset） | 经 Lucy 受控提取并同步进空间的授权副本 | `^[a-z][a-z0-9_]{0,47}$`，空间内唯一，与视图共用命名范围 |
| 空间视图（view） | 一条查询语句，可引用数据集和其他空间视图 | 同上 |
| 托管看板（dashboard） | 声明式布局、数据绑定、更新计划、查看名单的集合 | `slug`：`d` 加 12 位随机小写字母和数字，不可改 |
| 看板修订（revision） | 一次发布形成的不可变版本 | 看板内从 1 递增 |
| 数据快照（snapshot） | 一次成功更新的全部数据 | UUID |
| 更新运行（run） | 一次同步与计算的执行 | UUID |

### 部署与授权边界

默认独立运行。一个总开关、一个可选后台。仅加工角色不授两个看板工具。按空间、工具、动作和对象同时核验。C1–C6、D1–D3 已确认，见架构 §8。首期禁止直接执行 Agent 业务库 SQL，禁止实时联邦计算。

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
        copy_grants:                     # 明列来源、列、窗口上限和保留天数
          - { connection_id: billing, schema_name: finance, table: bill_detail, columns: [day, amount], window_column: day, max_days: 31, retention_days: 7 }
        runtime_principal: svc_income    # Lucy 受管身份引用，不含凭据
        distribution_limit: ["domain:example.com", "email:partner@example.org"]
        max_skew_seconds: 3600           # 示例值，按空间核准
        dashboard_agents: [income_publisher]  # 稳定 Agent ID，限制两个看板工具
        audience:                        # 看板可以自动开放给哪些人
          - "domain:example.com"

```

### 2.2 规则

1. 一个 `space` 只能出现在一个角色中。重复时，保存角色返回 `workspace_space_conflict`，不写入。
2. `tools` 必须是非空的显式列表，只接受 §3 的 9 个名称。`edit` 缺省为 `own`。`audience` 缺省为空，表示硬上限内的名单均需管理员确认。未设置硬上限则拒绝分发。
3. `allow.workspace` 与 `allow.ops`、`allow.tools` 互不替代。旧式 `user.allow` 直配的用户不能获得该授权。
4. **首次写权转换（C4）**。空间写权按 §3.2 六个写工具的有效授权计算，与现有控制面谓词分别判定。旧控制面写权不能代替空间转换，反之亦然。三项只读工具可沿用既有凭据。首次获写及完全失权后重授，须按 §2.4 执行。
5. 只有 `owner` 可以新增或扩大 `allow.workspace`。`operator` 可以查看和缩小。
6. **编辑其他字段不能丢失该授权。** `validateRoleShape` 目前拒绝未识别的键，并重建 `allow` 对象。必须让它识别 `workspace`，并把 `mergeStoredOpsForPatch` 的保留规则扩展到该字段。
7. 一个 Agent 持有多个空间授权时，调用工具必须传 `space`；只有一个时可以省略。不同角色的授权不能拼接使用。

8. **同空间交接**。单一空间角色决定授权上限。`dashboard_agents` 由 Owner 在该角色内按不可复用 Agent ID 指定，只收窄两个看板工具。缺省空、未知、停用或未绑定成员不获这两个工具。生效还须角色列出工具及主体通过对应首写／首次分发确认，ID 名单不授予任何读写能力。移出立即失权并失效未完成候选。普通加工人可发布空间视图，发布人仅引用同一角色已发布视图及授权列创建自己的看板，无须编辑他人草稿。该限制也用于列表、直调、预演、提交和角色变更影响集。另一个空间即使同名视图也不可作为输入。仅加工部署直接省略两个工具。

### 2.3 可引入的表

对某空间，Lucy 单独编译该空间对应的角色（复用 `previewRolePermissionsForAdmin` 所用的角色编译路径，不与 Agent 的其他角色合并），逐表判断：

| 条件 | 结果 |
|---|---|
| 角色对该表有 `lucy_query` 能力，且 `rowGrant` 为全部行 | 还须匹配本角色 `copy_grants` 及专用运行身份当前许可 |
| `rowGrant` 不是全部行 | 不可引入，原因 `row_restricted` |
| 字段暴露台账（`_exposure`）不可读 | 不可引入，原因 `exposure_unavailable` |
| 有不对外暴露的字段 | 只取显式允许且已暴露的列。明确请求隐藏列时拒绝 |

Agent 自身配置了行限制（`constraints`）且涉及该空间的任一表时，该 Agent 不能使用这个空间，返回 `workspace_agent_constrained`。

`copy_grants` 默认为空。规范化的连接、schema、表、列、窗口和保留期不可跨条目拼接。窗口列必须可用，期限均为正整数。省略列或窗口只采用已授权上限，越界请求拒绝。复制授权与全行读取、字段暴露、实际运行身份逐一取交集。仅获查询权不能建立副本。授权收缩、字段失效或到期时立即封锁受影响数据及全部下游，清理见 §4.8。

### 2.4 凭据转换与运行身份

1. 在共同提交窗口重读最新角色、Agent 绑定与 Token，比较所有受影响 Agent 前后有效空间写权。角色修改、重新绑定、失权重授、普通及 WAL 路径同判。不能靠停用或关闭扩展开关绕过转换。无授权时不得因功能重新开启而复活旧许可。
2. 首写必须先持久吊销该 Agent 转换前全部旧 Token，核对失败或有遗漏则整笔拒绝，不写授权或意图。激活后显式签新凭据。须连续问数时另建独立受限加工 Agent，原只读身份保持不变。禁止仅给同一身份多签一把无范围限制的钥匙来替代转换。
3. 已有同级写权再扩权由 Owner 复核，首次获得分发能力（含退回，撤销后重授重新判断）另行显式确认，绑定主体、空间、范围与策略版本。确认缺失不得激活。缩权即时生效，无需换钥。控制面 REQ-0161 的原判定和持久吊销协议仍单独成立。
4. 专用运行身份由 Lucy 管理并限用途，每个空间绑定明确身份，修订记录身份引用及授权版本。该身份不能发布、改策略或代人登录。创建者和发布负责人分别留痕。作者停用时通知管理员、登记交接待办与接任审计，不沿用作者 Token。仅已批准且运行授权仍有效的任务可续刷，交接前禁止以失效身份改版。身份失效立即停止提取与分发。

### 2.5 权威、激活与并发

- Lucy 以已激活 ACL、来源映射和字段暴露代次为执行权威。角色预览仅供配置检查，不使用预览用户、展示缓存或服务自报的角色执行。记录原始调用者、实际角色、空间不可复用 ID、绑定代次、运行身份和所需列。空间名或角色名删除重建不得接管旧副本。策略摘要覆盖这些依赖、授权范围、确认和撤销代次，不由客户端给定。
- 角色和 Agent 的创建、复制、重绑、启停、删除、授予及批量导入，与签发、续期、吊销共享普通写和 WAL 最终检查。按最新完整绑定集合重算前后，纯只读、空间写、空间分发、控制面写分别判断。只有 Owner 能创建、重绑、启停或删除变更前后任一侧含空间写权的 Agent、扩大空间资格、变更发布成员、绑入含写权角色、签发或续期可写凭据、配置运行身份及分发上限。operator 仅按原有权限缩权，不能通过改来源、角色克隆、凭据或接任扩大范围。无等价检查的导入路径拒绝生效。首写判定不因账号暂时停用而漏掉已有 Token。
- 持久提交前锁内复核受影响主体集合、角色和 Token 版本及吊销事实。普通和 WAL 均须覆盖并发新增绑定、并发发钥。变化则整笔拒绝并重取。首写须先独立完成旧钥吊销，核验失败不写授权，已吊销凭据不可复活。持久成功与运行时 ACK、展示更新分开记账。待激活期间新增权不可用，缩权先封锁。ACK 失败按原操作号对账，禁止重复发钥。关闭扩展不得清空既有转换事实，重新启用先核验当前权限。
- Owner 在角色详情登记限用途运行身份引用、空间绑定、允许来源和有效期。Lucy 按稳定主体 ID 管理启停与版本，禁止从对话 Token、查看人或管理员会话转换。仅能读取绑定任务所需的当前交集。作者停用不等于服务身份失效。运行身份撤销或换绑须废止旧任务及批准，重新核准后才可运行。交接由 Owner 指定仍有资格的接任人并审计，不能借交接改来源或名单。

**撤权传递。** Lucy 对每个空间持久保存单调递增的授权序号、失权对象与未确认事件。角色、成员、表列、运行身份、受众或审批收缩时，在准入封锁下与策略变更同事务写出事件。跨存储变更先持久登记封锁和待决事件，恢复核对权威提交后再定案。替换配置、离线导入或回退不能证明连续性时提升代次、隔离并全量核对。授权摘要相同也不得合并中间撤权。

Workspace 主动接收通知并每分钟按游标补拉，包括暂停、无请求及无到期运行的空间。以事件 ID 幂等持久登记清理对象，逐项核销后向 Lucy 确认连续水位。漏号、离线或恢复旧备份先核对两侧实例代次及清理回执，历史不完整则废弃受影响副本、重建后再开放。重授不抵销清理义务，未确认前禁止使用旧代次。仅名单或个人资格收缩停止相应分发和任务，不误删其他合法主体的数据。数据许可收回才触发全血缘清理。

### 2.6 写入与交付屏障

Lucy 为每个操作登记唯一 ID、当前授权代次、目标、有效期与请求摘要。工具转发和响应交付是两个独立检查点。服务在每个持久效果前通过内网授权接口取得仅限该操作和代次的一次性许可。Lucy 在共享授权提交窗口裁决，已进入封锁或依赖不确定时不得授权。按空间串行提交，撤权先关闭新准入，登记在途许可并通知失效。未获许可的旧请求即使签名尚有效也须拒绝。已获许可与撤权并发时，以许可登记作为顺序点，已排序的效果只能对账，未完成的候选不得再向用户晋升。失联、租约失效或恢复未完成时保持隔离，撤权后按血缘补清。

MCP 结果、重放回执、提取流和查看响应在每次异步等待后重核主体、授权、对象版本及撤销代次。审计释放记录须在交付前持久化，在首字节及后续写入点同步检查有效屏障，失效时不再发字节并取消下游。已交付的数据无法追回。服务暂不可验证返回无数据的暂时失败，不将授权未知当作永久收权删除副本。

## 3. MCP 工具合同

### 3.1 通用约定

- 工具名和协议字段使用 `snake_case`，符合 MCP 总纲 §6.1。工具只以规范名注册，不提供 `lucy_*` 别名。
- 注册到 `webui/server/mcp/tool-registry.ts`，新增 `toolClass: "Workspace"`。`minLegacyGrant` 为空，授权只看 `allow.workspace`。
- 未授权的工具不出现在 `tools/list`；直接调用返回 `workspace_not_granted:<tool>`。
- 返回格式沿用现有控制面信封 `{ ok, data | error }`。
- **写工具一律先预演再提交**：`dry_run` 缺省为 `true`，返回 `plan_id`、`confirm_digest` 和变更摘要。提交时传 `dry_run: false`、`plan_id`、`confirm_digest`、`idempotency_key`。预演结果 15 分钟内有效，绑定 Agent、空间、工具、动作、规范参数、当前政策、对象及上游版本、名单与确认摘要。预演不得排真实任务、改变业务对象或向查看人分发。
- 同一 `idempotency_key`、同一参数重复提交，重验当前权限后返回允许披露的原回执并标 `replayed: true`；参数不同返回 `workspace_idempotency_conflict`。
- 所有拒绝都带 `next_step`，写明可以执行的下一步。

列表、直接调用、拒绝提示、`initialize` 和缓存键共用已激活的空间授权。canonical 和 legacy 两种会话都仅展示获授的规范名，不增加旧别名，不依赖空 `minLegacyGrant` 推导授权。绝对禁用、部署开关、全局禁止、降级和目录不可信拦截先行。角色 `tools: ["*"]`、控制面写权或普通工具列表均不能获得空间能力。保留标准入参校验，仅跳过内部键名改写。控制面分流前本地终结所有 Workspace 请求，错误、降级和超时也不得转给 KTX。普通目录配置补录也必须过滤空间名。原始入参、预演、异常和重放均先脱敏再进入任何审计、调试或追踪出口。

### 3.2 工具清单

| 工具 | 类型 | 用途 |
|---|---|---|
| `data_workspace_get` | 读 | 列出我的空间、可引入的表、已有数据集、视图、看板，以及哪些可编辑 |
| `gov_dataset_apply` | 写 | 引入、调整或移除数据集 |
| `gov_view_apply` | 写 | 新建、修改或删除视图草稿，提交时自动试跑 |
| `data_view_run` | 读 | 试跑草稿或已发布视图，返回样例 |
| `gov_view_publish` | 写 | 把草稿发布为正式版本 |
| `gov_dashboard_apply` | 写 | 新建或修改看板草稿，校验布局与数据绑定；暂停、恢复、下线 |
| `gov_dashboard_publish` | 写 | 发布或以历史修订为输入创建退回候选，均需分发确认 |
| `gov_workspace_refresh_start` | 写 | 立即更新一个看板或数据集 |
| `obs_workspace_status_get` | 读 | 查看同步、更新的状态和失败原因 |

### 3.3 入参与返回

**`data_workspace_get`**

- 入参：`space?`、`view?`（`summary`｜`tables`｜`datasets`｜`views`｜`dashboards`，默认 `summary`）、`name?`、`limit?`（默认 50，上限 200）、`cursor?`
- 返回：每个对象带 `editable`、`owner`、`status`。`tables` 视图给出可引入的表及不可引入的原因。传 `name` 时返回单个对象详情；视图详情仅对可编辑人返回定义，其他人只见已授权依赖摘要。样例、血缘、列表和试跑同样受当前列范围与到期检查。
- 未授权的表不返回，也不提示其存在。

**`gov_dataset_apply`**

- 入参：`space?`、`action`（`upsert`｜`remove`）、`name`、`connection_id`、`schema_name`、`table`、`columns?`、`row_window?`（`{ column, last_days }` 或 `{ column, last_months }`）
- `remove` 只接收空间、名称和通用写字段。`upsert` 的来源、列或窗口变化创建新数据集定义版本，不允许按同名对象替换已发布依赖。已有绑定保留原版本并按其自身权限刷新，或显式重绑重新审批。
- 新建或修改提交后立即排入首次同步，返回 `run_id`。首次同步完成前，数据集状态为 `syncing`，不能被视图引用。月窗口按实际日历折算后仍须满足 `max_days`。
- 仍被视图引用的数据集不能移除，返回 `workspace_object_in_use` 和引用者清单。

**`gov_view_apply`**

- 入参：`space?`、`action`（`upsert`｜`delete`）、`name`、`sql`（≤ 64 KiB）、`description`（说明粒度和口径，必填）
- `delete` 只需名称、空间和通用写字段，存在依赖即拒绝。其余定义字段仅 `upsert` 必填。
- SQL 中直接写数据集名或视图名，不带库名和 schema 名。
- 预演时在一次性 schema 中创建视图并试跑，随后删除；提交时先重复同样的检查，通过后才替换草稿。
- 返回：`columns`、前 20 行样例、`row_count_capped`（最多数到 1001）、耗时、受影响的下游草稿。

**`data_view_run`**

- 入参：`space?`、`name`、`stage`（`draft`｜`published`）、`limit?`（默认 100，上限 200）
- 返回：`columns`、`rows`、`truncated`、`data_as_of`（所用数据集中最早的来源时间）。

**`gov_view_publish`**

- 入参：`space?`、`name`、`note?`
- 只能引用已同步的数据集和已发布的视图。引用了草稿时返回 `workspace_upstream_not_published`，并列出名称。
- 正在使用旧版本的看板不受影响，直到看板重新发布。

**`gov_dashboard_apply`**

- `upsert` 提交 `space?`、`dashboard_id?`、`title`、`description?`、`data: [{ key, view, columns }]`、`layout`、`schedule`、`viewers`、`responsible_owner`。只接受 §8.2 结构。返回草稿版本和校验摘要，禁止文件上传与脚本预览。
- `schedule` 为 `{ every: "hour"｜"day"｜"week"｜"month", at: "08:00", weekday?, day? }`，时区由部署配置决定并回显。不接受 cron。`viewers` 为最多 200 个规范化邮箱或已验证域条目。
- `pause`、`resume`、`retire` 仅接收空间、对象和动作。暂停、恢复、下线仅对在权负责人且具有该对象编辑权的调用者开放。恢复须同时具备当前发布权及有效分发确认，不得改变生效修订或扩大名单。

**`gov_dashboard_publish`**

- 入参：`space?`、`action`（`publish`｜`rollback`）、`dashboard_id`、`revision?`（退回时必填）
- 发布与退回都生成不可变候选，按 §8.1 校验。返回 `url`、`revision`、`approval`、`state`。待批时 `pending_admin`，不排运行。可执行时立即返回 `refreshing`、`run_id` 和 `next_refresh_at`，用状态工具查询。首次更新成功后才切换。旧版仅在当前授权有效时可见。

**`gov_workspace_refresh_start`**

- 入参：`space?`、`target`（`{ kind: "dashboard"｜"dataset", id }`）
- 仅允许刷新当前有权维护的数据集或有效修订，不能借刷新晋升草稿、暂停项或待批项。
- 同一对象已有运行时返回该运行的 `run_id`，不重复启动。发布时如果已有运行正在执行，返回 `workspace_unavailable` 并提示稍后再发布；已排队时同样拒绝，不改写原运行绑定。同一对象两次手动更新至少间隔 5 分钟。

**`obs_workspace_status_get`**

- 入参：`space?`、`run_id?`、`dashboard_id?`、`limit?`
- 返回最近运行的状态、起止时间、失败步骤、原因码和下一步。不返回主机名、内部地址、连接串或密码。

### 3.4 错误码

| 错误码 | 含义 | `next_step` |
|---|---|---|
| `workspace_not_granted:<tool>` | 角色没有该工具或动作资格 | 联系管理员开通 |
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
| `workspace_layout_rejected` | 布局、组件、选项或绑定越界 | 修改指定字段后再预演 |
| `workspace_distribution_denied` | 超过分发上限或确认无效 | 缩小名单并重新发起 |
| `workspace_source_skew` | 来源时间缺失或时差超限 | 检查各来源水位后重新同步 |
| `workspace_principal_inactive` | 运行身份失效 | 联系 Owner 恢复合法绑定 |
| `workspace_copy_denied` | 缺少复制许可或窗口越界 | 核对列和期限 |
| `workspace_plan_invalid` | 预演结果过期、不匹配或状态已变化 | 重新预演 |
| `workspace_idempotency_conflict` | 同一键用于不同参数 | 换一个键 |
| `workspace_authority_unavailable` | 暂时无法核对权限 | 稍后重试，核验前不返回数据 |
| `workspace_unavailable` | 后台服务不可用 | 稍后重试，问数不受影响 |

## 4. 后台服务 `lucy-workspace`

### 4.1 形态

- 仓库新增顶层目录 `workspace/`，独立的 `package.json` 和 `Dockerfile`。Node.js ≥ 22、TypeScript、Fastify、`pg`、`zod`、`jose`，与仓库现有技术一致。
- 单进程、单副本。只监听容器内网 `7900`，Compose 不发布端口。
- 不引用 `webui/server` 的代码。两边共用的类型和工具 Schema 放在 `webui/shared/workspace-contract.ts`，构建时复制，用合同测试保证一致。

### 4.2 Lucy 与后台服务之间的认证

| 方向 | 凭据 | 要求 |
|---|---|---|
| Lucy → 服务 | HS256 JWT，`iss=lucy`、`aud=lucy-workspace`、有效期 60 秒、随机 `jti`、`body_sha256` | 服务校验签名、受众、时效、正文摘要，10 分钟内拒绝重复 `jti` |
| 服务 → Lucy | 同样格式，`iss=lucy-workspace`、`aud=lucy` | 仅权限核对和绑定任务的提取申请 |

两个方向分别使用独立密钥，至少 32 字节，从文件读取。缺失或过短时扩展拒绝启动，核心照常运行。签名同时绑定方法、路径和正文，防重放记录跨重启有效。服务签名只认证调用方，实际权利由 Lucy 重算。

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
    "runtime_principal": "svc_income",
    "distribution_limit": ["domain:example.com", "email:partner@example.org"],
    "copy_grants": [{"connection_id":"billing","schema_name":"finance","table":"bill_detail","columns":["day","amount"],"window_column":"day","max_days":31,"retention_days":7}],
    "tables": [
      { "connection_id": "billing", "schema": "finance", "table": "bill_detail",
        "source_name": "bill_detail", "importable": true, "excluded_columns": ["phone"] }
    ]
  }
}
```

`excluded_columns` 是不对外暴露的列，一律小写，空数组仅表示没有额外排除列，仍须显式匹配复制许可。沿用 Lucy 字段暴露台账的写法，比较时忽略大小写。服务不得自行推断或缓存授权结论用于其他请求。

### 4.3 内部接口（前缀 `/internal/v1`）

| 方法和路径 | 调用方 | 用途 |
|---|---|---|
| `POST /tools/:tool` | Lucy | 执行一个工具 |
| `GET /dashboards/:slug/snapshot` | Lucy | 按已核准修订与快照标识返回最小展示数据和布局，版本变化拒绝 |
| `GET /dashboards` | Lucy | 列表，按查看人或按空间过滤 |
| `GET /dashboards/:slug` | Lucy | 元数据和所需的表清单，不含数据 |
| `POST /dashboards/:id/actions` | Lucy | 管理员确认、拒绝、暂停、恢复、下线、退回、负责人交接 |
| `GET /livez`、`GET /readyz` | 容器编排 | 健康检查，不含业务信息 |

Lucy 侧新增 `POST /api/internal/workspace/authority` 与 `POST /api/internal/workspace/extract`，仅接受签名内网请求。前者按显式动作区分核权、领取／接管、提交许可、撤权拉取和清理确认，核对空间、角色、实际主体及任务绑定，动作与请求体签名且逐项鉴权，返回最小摘要。后者按 §4.8 返回受限流及终态，服务端从可信绑定解析运行身份，拒绝任意 SQL、连接串、未登记任务及自报主体。

**可信任务绑定。** 候选获准激活前，Lucy 由已复核的提交登记不可变执行定义（空间、对象、版本、完整来源列与窗口、运行身份、调度策略、批准摘要）。未批草稿不得登记活动调度。首次数据集同步用数据集授权，首次发布用候选批准，在定时生效前仅放行一次首刷。定时触发时 Lucy 按当前定义核对到期槽，手动触发核对原调用授权。通过 `authority` 的领取动作原子绑定 `run_id`、代次及期限，校验唯一槽和前任租约后按来源发一次性提取许可。服务不能自行扩充绑定。`extract` 逐项核对许可、代次、实际记录及当前策略，重试换新许可。Lucy 持久保存有效定义、批准摘要、槽位、最高代次和过期时间。撤权、取消、替代、停用和版本切换原子冻结旧登记。恢复双向比对，Lucy 的期限和最高代次优先，未知状态先隔离。两个内网接口禁止经对外代理发布，使用认证加密传输，签名覆盖规范路径、查询串和字节摘要。拒绝重复请求、错误受众和不可信时间。跨服务调用失败不得降级直连。

### 4.4 控制库（数据库 `workspace_control`）

| 表 | 关键列 | 约束 |
|---|---|---|
| `space` | `id`、`role_id`、`status`（`provisioning`／`active`／`suspended`）、`db_name`、三个账号的加密密码 | `role_id` 唯一 |
| `dataset` | `id`、`space_id`、`name`、来源三段名、`columns`、`row_window`、`status`、`version`、`source_as_of`、`expires_at`、`last_sync_at`、`row_count`、`schema_digest` | `(space_id, name)` 唯一 |
| `dataset_definition`、`sync_batch` | 数据集 ID、不可变定义版本、物理对象、批次 ID、运行 ID、来源水位和到期时间 | 视图版本绑定定义，快照绑定批次。名称不作版本键 |
| `view` | `id`、`space_id`、`name`、`owner`、`draft_sql`、`draft_status`、`description`、`current_version` | `(space_id, name)` 唯一 |
| `view_version` | `view_id`、`version`、`sql`、`sql_sha256`、`columns`、`upstream`、`depth`、`published_by`、`published_at` | 不可修改 |
| `dashboard` | `id`、`slug`、`space_id`、`owner`、`status`、`active_revision`、`current_snapshot`、`responsible_owner`、`handover_status` | `slug` 唯一 |
| `dashboard_revision` | `dashboard_id`、`revision`、`title`、`layout`、`layout_sha256`、`base_revision`、`candidate_epoch`、`runtime_principal`、`lineage_digest`、`data_bindings`（绑定到具体视图版本）、`required_tables`、`schedule`、`viewers` | 不可修改 |
| `refresh_run` | `id`、`target`、`trigger`、`status`、`attempt`、`lease_epoch`、`lease_until`、`expected_revision`、`slot`、`step`、`reason`、起止时间 | 同一对象最多一个未结束的运行，唯一槽及运行 ID |
| `snapshot` | `id`、`dashboard_id`、`revision`、`payload`（JSONB）、`run_id`（唯一）、`source_versions`、`data_as_of`、`policy_version`、`created_at` | 写入后不可修改 |
| `plan`、`idempotency` | 摘要、主体、空间、工具、幂等键、操作状态和回执 | 按空间、主体、工具和幂等键唯一，已消费计划不可复用 |
| `approval`、`lineage`、`effect_journal` | 修订、审批人、决定、策略摘要、受众、来源版本与列 | 决定追加留痕，血缘双向可查，两库按操作 ID 存效果标记 |
| `event` | 时间、主体、动作、对象、结果、摘要 | 只增不改 |

保留策略：每个看板保留最近 20 个修订；快照保留当前生效的和最近 7 份；`refresh_run` 90 天；`event` 180 天。仍被引用的修订不能提前清除。撤权和复制保留期优先，禁止使用到期数据及其派生快照。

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
4. `ws_<space>_dev` 对本库有 `CREATE` 权限，用于建一次性 schema；须通过语法树、依赖及函数校验将用户输入限制为 `CREATE VIEW` 的查询部分执行。
5. 密码随机生成，用 AES-256-GCM 加密后存入控制库，加密密钥从文件读取。

### 4.6 执行用户 SQL 的强制要求

建视图前按 PostgreSQL 方言解析单条查询，递归核对 CTE、子查询、关系、列和函数。只允许已解析到本空间授权对象的投影、过滤、关联、分组和审核过的聚合、窗口及日期函数。拒绝未知节点、系统对象、动态执行、外部 I/O、写操作和身份／会话变更。试算、发布、刷新均重验完整依赖。只允许未限定的业务关系名，按空间与版本解析到受控对象，固定系统搜索路径。授权检查包含表达式、函数实参、转换、联接键、过滤及排序列，禁止凭输出列倒推血缘。只在叶子列完整可见时执行。每任务必须有进程级内存、临时文件和空间并发上限，不把 `work_mem` 当作任务总额。启动时校验限额及取消能力，缺失或无法执行则禁用该扩展。语法检查与数据库权限须同时通过。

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

1. 只支持经 Lucy 受治理提取的 MySQL、PostgreSQL 来源。Workspace 无业务库驱动连接配置、账号或网络直连权限。内部 Worker 使用绑定任务的服务身份，禁止保存对话 Token。首期不开独立执行器。
2. 提取申请含 `run_id, lease_epoch, space, role_id, dataset_version, source_ref, columns, row_window, policy_version`。Lucy 核对在册绑定、声明范围、字段暴露、全行许可、复制许可、撤权、预算和审计，按规范化字段构造受控读取。拒绝先于源库访问。不得把服务签名当作业务授权。
3. 独立限流、连接池与队列，受源连接总容量约束并为交互问数留出容量。传输带背压，断流、取消、配额耗尽、身份失效或策略变化须终止上游，释放资源，销毁暂存。成功终态含可信业务水位（由 Lucy 按该来源核准的完成批次或业务时间列提取，统一 UTC，禁止以抓取时间冒充；空数据无可靠水位按缺失处理）、来源时间、列结构、行数、完整性摘要和授权版本。缺终态、列丢失或类型变化不得提交，新增列不自动复制。
4. 按运行代次隔离暂存。跨源只在同一空间副本内计算。按来源列 → 数据集版本 → 各层视图版本 → 修订 → 快照记录可逆查的血缘。展示各来源水位，`data_as_of` 取最早值。使用同一运行的完整水位向量，以最新减最早校验 `max_skew_seconds`，多源未设阈值、缺水位或超限均不得晋升。禁止在展示层再拼来源。
5. 同组校验通过且授权仍有效，空间锁内单事务 `TRUNCATE` 加 `INSERT … SELECT` 仅在同一定义版本内替换数据，保留对象身份。不同定义使用不同物理对象。控制库与空间库分别持久化操作标识和版本，故障后核对两侧提交标记才可继续。版本未对齐时禁止读写相关对象。
6. 保留期限从该批授权副本落地时计，派生快照期限取全部输入最早到期值，复用、回退和恢复不重置。版本血缘及策略摘要随物理副本同时提交。撤权、过期或字段收缩即禁止新提取、试算和分发，包括旧快照、暂停和回退。清理任务独立于业务刷新和暂停开关，按撤权生效时间计，在线 10 分钟内清除对应副本、暂存、派生数据和快照，保留脱敏清理回执。停机或清理失败保持隔离并告警，恢复时先补清、记录超时再开放，不以重授跳过清理。

**双库恢复及幂等。** 所有有副作用的空间业务动作（含审批、停用、交接、撤销、退回）在最新权限检查后按主体、空间、动作、幂等键锁定；浏览器管理写也要求对象版本和二次确认。已有键先验摘要及当前权利，再查原回执，不重复消费计划。新请求在锁内验证未消费计划并将其与操作 ID 原子占用。管理动作以服务端确认摘要和对象版本作为计划，内部定时动作使用当前执行定义与槽位许可。控制库先持久化意图，空间事务内同时写效果标记和输入版本，控制库最后比较代次、授权许可和前序版本，一次写入终态、审计和回执。仅控制库的动作使用同一事务。响应丢失查原键。已记效果缺回执时只补结算，确认无效果且原授权有效才可重试，不确定时冻结对象。后台启动和每次变更前按操作 ID 对账，旧代次禁止继续写。撤权后即使效果已落地也不可交付或复活。回执保存对象与版本摘要，样例按当前授权重新读取。幂等键不可因计划到期而复用。

### 4.9 内置调度与恢复

计划和时区持久化。首期服务内每 5 分钟扫描到期任务及清理队列。保留调度适配接口，未来外部触发仅唤醒扫描。无外部调度服务依赖或公开触发路由。错过多个周期只补最新一次。手动、定时、审批首刷共用同一运行入口。

定时槽取计划版本与应执行 UTC 时刻，手动及首刷槽取操作 ID。并发领取和接管使用数据库时间及条件更新。`(target, slot)` 唯一，同对象至多一个未完成运行。同时运行上限 2，单次上限 30 分钟。领取取得 35 分钟租约和递增代次，失效任务沿用原 `run_id` 重新领取，过期执行者不能写入。暂时故障最多三次尝试，退避 5、15 分钟。每次尝试均有新代次，超过租约或取消后不得写空间库、快照、终态或通知。拒权、超限、SQL 错误不自动重试。失败通知仅含负责人、对象、步骤、时间与内部链接。

## 5. Lucy 侧改动

### 5.1 MCP 代理

| 文件 | 改动 |
|---|---|
| `webui/server/mcp/tool-registry.ts` | 登记 9 个工具，新增 `Workspace` 分类；同步更新冻结数量的断言 |
| `webui/server/workspace/grants.ts`（新） | 解析 `allow.workspace`，匹配工具和空间 |
| `webui/server/workspace/authority.ts`（新） | 生成授权结论 |
| `webui/server/workspace/gateway.ts`（新） | 签名、转发、超时、错误转换 |
| `webui/server/proxy/acl.ts` | `EffectivePermissions` 增加 `workspaceGrants`；为 `Workspace` 分类增加独立授权分支 |
| `webui/server/proxy/mcp-proxy.ts` | 在统一认证和拒绝检查后、控制面分流之前增加 `Workspace` 分支；`tools/list` 按授权加入描述 |
| `webui/server/admin/roles.ts` | 校验、保留、所有者门禁 |
| `webui/server/admin/mcp-tools.ts` | 从构建普通目录的注册表输入中剔除 Workspace，正常和读取失败回退均不得展示 |

约束：

1. 新分支只在工具属于 `Workspace` 分类时进入。其他工具的授权、预算、缓存、调度和返回不变。
2. 转发超时 60 秒，并发上限 8，使用独立连接池，不占用问数的执行容量和问询预算。
3. 审计复用 `recordRequestAudit`。`sql`、`layout` 只记录长度和 SHA-256。
4. `initialize` 指令只在功能开启且该 Agent 有授权时，增加一段使用说明。
5. **入参不改名。** `translateIncomingToolCall` 会把 `connection_id` 等键改成驼峰，`Workspace` 分类必须跳过这一步。
6. **审计先脱敏再捕获。** 现有代码会把执行参数原文写入审计（上限 64 KiB），不处理就会留下 SQL 和页面内容。`setAuditExecArgs`、`summarizeArgsForAudit`、`canonicalExecutionArgsRecord` 三处都要传脱敏后的参数。
7. 复制角色时不带 `allow.workspace`，否则两个角色会占用同一个空间。
8. 详细写法以一个 Skill 提供（`skills/workspace-dashboard/`），由 `skill_get` 读取，按现有 `roles_allowed` 授权。

**目录分离**。代理的 `DEFAULT_KNOWN_TOOLS` 纳入九规范名，`allowedToolNames` 显式并入当前身份的独立空间候选，过滤前排除通配隐式授予，保留显式全局拒绝。两个 profile 的描述均由本地注册生成，不等待 KTX 返回同名工具。`admin/mcp-tools.ts` 构建 `KNOWN_TOOLS` 时先按分类排除，旧配置、模板、普通 `allow.tools` 与 `user.allow` 写入或编译不得夹带空间工具。`usage-classification.ts` 的内存 `accessGrade` 和 SQL `accessGradeSql` 对九工具均归 `control`，不把只读空间工具计成控制面写授权。

### 5.2 WebUI 服务

| 路径 | 认证 | 用途 |
|---|---|---|
| `POST /api/viewer/auth/login`、`logout`，`GET /api/viewer/auth/status` | 公开入口，限流 | 查看人登录 |
| `POST /api/viewer/auth/oidc/start`、`GET …/callback` | 公开入口 | 查看人单点登录，独立回调地址 |
| `POST /api/viewer/auth/verify` | 限流、一次性挑战 | 本地激活和重置验证，不暴露账号是否存在 |
| `GET /api/viewer/dashboards` | 查看人会话 | 我能看的看板 |
| `GET /api/viewer/dashboards/:slug` | 查看人会话 | 当前修订、负责人、各来源时间和更新状态，按快照同等核验 |
| `GET /api/viewer/dashboards/:slug/snapshot` | 查看人会话 | 复核有效授权后返回固定修订的布局和最小数据，`no-store` |
| `GET /api/workspace/dashboards`、`POST …/:id/actions` | 管理员会话 | 核准、拒绝、交接、暂停、恢复、下线及退回，动作及委托上限单独校验 |
| `POST /api/workspace/delegations/:id/actions` | Owner 会话 | 授予、缩小或撤销审批委托，绑定版本和期限 |
| `GET /api/workspace/viewers`、`POST /api/workspace/viewers`、`POST /api/workspace/viewers/:id/actions` | 管理员会话 | 创建、停用本地查看账号，重置密码，作废会话 |
| `POST /api/internal/workspace/authority`、`POST /api/internal/workspace/extract` | 内网服务签名及任务授权 | 权限核对、受控数据提取 |

查看人接口和内部接口只豁免管理员会话。逐方法与精确路由配置 `isPublicApi` 的管理员会话豁免，分别强制查看人、登录或内部服务校验。`public-entry-surface.ts` 只分类轻量入口，不提供授权，不把流式提取或快照列为公开轻读。查看响应显式 `private, no-store`，状态变更校验来源和 CSRF，校验失败即拒绝，不放开整个前缀。管理接口另验动作授权。查看登录外壳仅精确匹配两个路由和合法 slug，回跳限同站目标。

### 5.3 查看人身份

1. 查看人与 WebUI 管理员、MCP Agent 完全分开。Cookie `lucy_viewer_session`，`HttpOnly`、`SameSite=Lax`，HTTPS 下加 `Secure`。空闲 8 小时、最长 12 小时失效。
2. 会话和本地查看账号存在 Lucy 侧的 `.ktx-ui/workspace-viewer.sqlite`，可以逐个或按账号作废。后台不存查看人账号或会话，Lucy 根据当前已验证身份匹配已批准名单，只传主体引用及本次决定。
3. 支持两种登录：企业单点登录（复用现有 OIDC 客户端代码，要求身份提供方返回已验证的邮箱。现有 `verifyIdToken` 只返回 `sub`，需增加 `email` 和 `email_verified`；`email_verified` 不为 `true` 时拒绝登录）；本地查看账号（管理员创建，复用现有密码哈希与限流）。
4. 管理员身份不自动获得看板内容。要看内容，需用查看人身份登录，并在名单内。
5. WebUI 处于无认证模式（`open`）时，本功能不启用。

### 5.4 管理与身份归属

| 动作 | 必要资格 | 失效行为 |
|---|---|---|
| 查看账号创建、停用、重置、作废会话、变更绑定、交接及审批委托 | 已认证 Owner，禁止 open 模式。管理员不能自取激活或恢复凭据 | 变更即撤销旧会话、挑战和相关缓存，重置后重新验证 |
| 查管理元数据、暂停、拒绝、批准 | Owner 或当前持有该动作委托的 operator，仅可见受托空间和授权摘要 | 每次核对管理员启用状态、范围和期限。不能读取快照 |
| 恢复、下线、退回 | Owner 且受当前数据与分发上限约束。恢复及退回须重新走发布校验 | 不继承旧批准，不得绕过当前发布人确认 |
| 查看、筛选 | 独立有效查看人会话及当前修订许可 | 管理会话、Agent 凭据、仅有邮箱文本均不能查看 |

Lucy 持久化 Owner 发出的委托记录，键为管理员 ID、空间 ID、动作、来源列上限、受众上限、到期时间和版本。缺省无委托，禁止转授。批准、首刷、分发时均核对当前委托、硬上限和名单交集，撤销或过期使依赖该批准的例外失效。Owner 也不能超硬上限。操作留痕，负责人交接不携带审批权。

本地账号创建时处于未验证状态。仅向目标邮箱发送限次、短时、一次性挑战，绑定账号、邮箱、用途和版本，验证成功后由收件人自设密码。重置同样处理，挑战只存摘要，不能通过管理接口取回。没有可信投递通道时禁用本地注册及恢复。OIDC 按受信 `issuer + sub` 验签并要求已验证邮箱、独立回调、state 与 nonce。每个规范地址仅绑定一种登录来源和稳定查看人 ID，冲突拒绝，不自动合并或接管。迁移须原身份及新邮箱重新验证、Owner 核准并作废旧会话和原批准。名单中明确邮箱绑定核实后的稳定 ID，未注册时保留待验证项，域匹配只承认经验证的精确域。

## 6. 核心流程（伪代码）

```text
# 1. 工具调用（Lucy 代理）
on tools/call(tool) where registry.class(tool) == Workspace:
  if feature disabled: return unknown tool
  grants = effectivePermissions(identity).workspaceGrants
  candidates = [g for g in grants if tool in effective_member_tools(g, identity)]        # 同一条授权内匹配，不拼接
  if none: deny workspace_not_granted:<tool>
  if count_distinct_spaces(grants) > 1 and not args.space: deny workspace_space_required
  grant = match(candidates, args.space or only_space(grants)) or deny
  authority = compileRoleAuthority(grant.role_id)            # 只编译该角色
  require current credential, action and object scope; for data recheck lineage and expiry
  if agentConstraints(identity) intersects authority.tables: deny workspace_agent_constrained
  args = validate(schema[tool], args)                        # 未知字段拒绝
  audit.begin(tool, digest(args.sql, args.layout))
  if committed_key_exists: verify argument digest and current rights; return via audited send barrier
  if write and committing:
    require unused plan bound to actor, space, operation, versions, policy and args
    reserve durable idempotency key; replays check current rights and never repeat effects
  result = gateway.post(sign(tool, args, authority), timeout = 60s)
  # service revalidates inside lock before effect; persist effect marker and receipt
  # on ambiguous outcome reconcile by operation id before retry; stale writers cannot commit
  if transport failure: result = workspace_unavailable       # 不重试写操作
  before output: recheck token revocation and grant          # 复用现有发送前屏障
  audit.end(result.code); return via guarded_send(envelope(result), current_authorization_stamp)

# 2. 保存视图（后台服务）
apply_view(authority, name, sql, dry_run):
  require identifier(name), size(sql) <= 64 KiB, editable(view, authority)
  with control.lock(space):
    validated_query = validate_and_bind(sql, current_authorized_dependencies, function_allowlist) or deny
    # 先试跑，再替换。顺序不能反：先删旧草稿会持有锁，另一连接的试跑会被阻塞
    trial = random schema name
    try:
      as dev: CREATE SCHEMA trial; extended("CREATE VIEW trial.name AS " + validated_query); grant read
      as read: BEGIN READ ONLY; sample = SELECT * FROM trial.name LIMIT 1001; COMMIT
    finally:
      as dev: DROP SCHEMA IF EXISTS trial CASCADE                     # 启动时清理残留的 trial_*
    if failed: return mapped error                           # 草稿未改动
    dependents = draft views depending on draft.name         # 查 pg_depend，不解析 SQL
    if dry_run: return plan(digest(name, sql, upstream versions), sample, dependents)
    verify plan_id, confirm_digest, idempotency_key, upstream unchanged, current commit permit
    as dev: BEGIN
      DROP VIEW draft.name CASCADE
      extended("CREATE VIEW draft.name AS " + validated_query)
      for v in dependents in order: SAVEPOINT; recreate v, or roll back to it and mark invalid
    COMMIT; record event
  return columns, sample, invalid_dependents

# 3. 数据集与看板共享提取，不共享分发门槛
execute(run, lease_epoch):
  assert valid_local_lease_and_lucy_claim(run, lease_epoch)
  if run.kind == dataset:
    pin = immutable_definition(run.dataset_id, run.definition_version)
    require current copy and runtime grants, valid dataset operation
    inputs = [pin]                             # 无看板、无分发权限也可运行
  else:
    rev = pinned_candidate_or_active_revision(run)
    require current release, runtime, approval, lineage and copy authority
    inputs = pinned_transitive_definitions(rev)
  for d in inputs: stage(lucy.extract(bound_request(run, d)), require_terminal_receipt=True)
  require complete_group_and_freshness()
  with control.lock(space):
    recheck lease, policy, inputs, target version and operation-specific commit permit
    replace_group_in_one_space_transaction_with_marker(); reconcile_effect_markers()
    if run.kind == dataset:
      compare_and_set_current_definition_batch_and_ready_once(run); finish_and_return()
    candidate = compute_read_only(rev.pinned_views, approved_columns, limit_plus_one)
    require no_overflow and current_authority_and_approval(rev) and fresh_activation_permit
    tx(control, compare_and_set=lease_epoch + active_revision + candidate_epoch + policy_epoch):
      insert_snapshot_once(run.id, candidate)
      switch_revision_and_snapshot_together(); finish(run, "succeeded")
  on withdrawal: restrict affected objects immediately; enqueue cleanup for revoked data
  on other failure: discard staging and candidate result; record reason and notify
    dataset: fail attempted batch; retain prior ready batch only if still authorized and unexpired
    dashboard: retain only still-authorized last success; resolve candidate per §7

# 4. 登录查看，列表、详情、快照各自复核
open(slug, session):
  require live_viewer(session) else 401
  meta = current_revision_snapshot_and_policy(slug)
  require meta and listed(viewer, meta) and state in (active, paused) else 404
  require runtime_active and valid_lineage_and_copy_scope(meta) else no_data
  require current_distribution_limit and approval_valid_for(meta, viewer) else 404
  result = read_exact_snapshot(meta.revision, meta.snapshot_id)
  before_send: recheck session, policy, revision, snapshot, expiry and durable audit
  on mismatch or uncertainty: discard response; return no_data
  return no_store(approved_layout_and_minimal_fields(result))
```

说明：一次性 schema 只存在于单次试跑，由 `dev` 账号创建，仅授权给本空间的 `read` 账号。原稿实验中，先删除旧草稿再试跑曾触发锁等待超时，因此保留先试跑再替换的顺序。

## 7. 状态

| 对象 | 状态 | 转换 |
|---|---|---|
| 空间 | `provisioning` → `active` ⇄ `suspended` | 首次调用时创建；角色被删除或失去 `allow.workspace` 时暂停；重授后须先按 §4.8 完成撤权清理和重新同步 |
| 数据集 | `syncing` → `ready`；首次失败 `failed` → `syncing`；刷新失败且旧批有效保持 `ready`；任意 → `revoked` | 授权收回时，10 分钟内删除该空间中的对应数据 |
| 视图草稿 | `valid`、`invalid` | 见 §4.7 |
| 看板 | `draft` → `active` ⇄ `paused`；`active` ⇄ `restricted`；任意 → `retired` | `paused` 仅在授权有效时可查看旧数据；`restricted` 和 `retired` 不可查看 |
| 审批 | `auto_approved`、`pending_admin`、`approved`、`rejected`、`invalidated` | 见 §8.1 |
| 更新运行 | `queued` → `running` → `succeeded`｜`failed`｜`restricted`；`running` 超过 35 分钟由下次领取时收回重跑 | — |

**数据集**。首次同步没有上一批，失败标为 `failed`，不可引用。按 §4.9 自动重试耗尽后由具有相应权限的 Agent 通过 `gov_workspace_refresh_start` 重新发起。更新失败不覆盖有效旧批次，单列本次运行结果。未发布数据集不要求看板或分发资格。只允许仍在登记的定义参与计算，改变来源、列、窗口时重建视图版本并重走发布。

**候选**。每个看板最多一个未终结候选。提交以当前生效修订、草稿版本和单调候选代次为条件。`pending_admin → refreshing → active`，自动通过直接进入 `refreshing`。待批或失败候选可由新发布原子取代，旧候选标 `superseded` 并撤销批准、运行登记和迟到许可。排队或运行中仍按 §3.3 拒绝冲突发布。审批拒绝、确认失效或停用终止候选。首刷耗尽重试转 `failed`，通过新的发布预演与提交生成新候选、重判审批，禁止刷新失败候选绕过审批。激活时同时比较当前候选、基准修订、生命周期、批准及租约，任何变化不切换。普通刷新只更新原生效修订的快照，不改变待批候选。首次尚无生效修订时外部查看统一无数据，仅管理端显示候选进度。

## 8. 安全要求

### 8.1 发布审批

1. `distribution_limit` 是 Owner 设置的硬上限，缺省为空（禁止分发）。`audience` 是自动范围，必须包含于硬上限内。规范化邮箱和验证域后逐条判定，邮箱授权不覆盖整个域。禁止空查看名单。发布主体、数据范围和运行身份必须先合法。
2. 名单全部落在非空自动范围内才可自动通过。超出自动范围或自动范围为空，在硬上限内进入 `pending_admin`。有相应分发授权的管理员逐次确认，超出其委托范围或硬上限一律拒绝。待批、拒绝和首刷失败均不切换。
3. 显式批准绑定修订、名单、来源与列、运行身份、策略版本和批准人。更换来源、回退或改变名单必须按当前规则生成候选重判，不复用历史批准。审批与激活之间再核验。授权收缩时立即阻止受影响人员访问，历史人工例外同步失效，不能自动转成人工豁免。
4. 每次查看、列表、快照下载响应和恢复均重验当前资格，元数据与内容固定到同一修订、同一快照。授权未知不返回数据。交接、审批、分发、拒绝、失败及消费反馈按主体和版本留痕。

### 8.2 声明式交互

只接受版本化 JSON。首期允许 KPI、表格、折线图和柱图，筛选、排序与联动仅使用当前获准快照字段。组件、属性、输入类型、绑定、大小和嵌套均按白名单校验。拒绝未知字段、原始 HTML、脚本、样式代码、回调、外部资源及上传票据。不得开放任意表达式、动态执行或富文本透传。保留全站 CSP 和禁止嵌框策略。

### 8.3 数据合同

```json
{
  "data": [{"key":"profit","view":"monthly_margin","columns":["month","income"]}],
  "layout": {
    "version":1,
    "filters":[{"key":"profit","column":"month"}],
    "components":[{"type":"line","key":"profit","x":"month","y":"income"}]
  }
}
```

发布时把 `view` 固定为不可变版本。仅返回声明并核准的列，超出 JS 安全精度的数值用字符串并标 `encoding: "string"`。标题、标签和数据值以文本渲染。负责人、各来源时间、最近成功时间、失败或过期状态由平台显示，布局无权隐藏。口径争议经既有质量反馈流程关联看板、修订和快照标识，只向有权负责人提供脱敏摘要。查看人不能发起源库查询。受限 HTML／CSS 与自由脚本分阶段另审，首期不提供开关。

### 8.4 其他

1. 密码、密钥、业务数据和 SQL 原文不写入日志。
2. 查看接口不缓存数据。服务端禁止把对话 Token、源库凭据写入任务、修订或快照。
3. 后台服务、PostgreSQL 都不发布到外网端口。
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
| 布局大小 / 组件数 / 嵌套深度 | 256 KiB / 50 / 8 |
| 更新频率 | 最快每小时 |
| 每个空间的看板数 | 50 |
| 同时执行的更新 / 试跑 | 2 / 4 |

## 10. 配置与部署

新增 `deploy/compose/docker-compose.workspace.yml`，与现有 Compose 文件叠加使用。包含 `lucy-workspace`、`workspace-postgres`（PostgreSQL 16），镜像锁定到摘要。

| 变量 | 位置 | 说明 |
|---|---|---|
| `LUCY_WORKSPACE_ENABLED` | Lucy | 默认关闭。关闭时工具不可见，相关路径返回 404 |
| `LUCY_WORKSPACE_URL` | Lucy | 后台服务内网地址 |
| `LUCY_WORKSPACE_SIGNING_KEY_FILE` | Lucy、服务 | Lucy 签名密钥 |
| `LUCY_WORKSPACE_CALLBACK_KEY_FILE` | Lucy、服务 | 服务回调 Lucy 的签名密钥 |
| `LUCY_PUBLIC_WEBUI_URL` | Lucy | **新增变量**。WebUI 对外地址，用于生成看板链接。未配置时本功能不启用 |
| `WORKSPACE_PG_ADMIN_URL_FILE` | 服务 | 用于创建空间库和账号 |
| `WORKSPACE_ENCRYPTION_KEY_FILE` | 服务 | 加密空间账号密码 |
| `WORKSPACE_LUCY_URL` | 服务 | Lucy WebUI 的内网地址，用于核对权限和受控流式提取 |
| `WORKSPACE_TIMEZONE` | 服务 | 默认 `Asia/Shanghai` |
| `WORKSPACE_ALERT_WEBHOOK_FILE` | 服务 | 失败通知地址，可不配置 |

**健康检查**：后台服务状态不影响 Lucy 的 `livez` 和 `readyz`。状态在 `obs_workspace_status_get` 和看板列表页显示。

**升级与回退**：增量迁移，升级前备份。停用先拒绝新任务、失效在途租约、停止分发，关闭入口后保留隔离存储。回退旧版本前备份角色，禁止旧版写回丢失授权字段。恢复后先核验授权、凭据吊销、运行身份和清理队列，再启用调度。

## 11. 成功标准

| ID | 合同 |
|---|---|
| SC-01 | 原地址不变。既有只读凭据可问数与使用获授只读工具。首次空间写权须完成凭据转换或使用独立受限加工身份。旧只读 Token 不能写，合法新凭据能提交。 |
| SC-02 | 没有授权的 Agent，`tools/list` 与本功能开启前完全一致；直接调用返回 `workspace_not_granted:<tool>` |
| SC-03 | 同一角色下按发布成员限制有效工具。只授权部分工具时，只有这些可见、可调用；两个角色的授权不能拼接。仅加工角色可试算视图，看不到两个看板工具，直接调用也被拒绝且不产生修订。同角色发布成员可引用加工人发布的视图完成发布。撤销看板工具授权后再次调用被拒绝，已授权的视图试算仍可用 |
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
| SC-14 | 一般更新失败且授权有效时保留完整旧快照，平台显示失败提示并通知负责人。撤权、到期或无法核验时绝不回退展示 |
| SC-15 | 停用创建人并关闭客户端，专用运行身份有效的已发布看板仍自动更新，登记交接并核验接任人。运行身份失效时立即阻止刷新和分发。 |
| SC-16 | 计划时间后 15 分钟内完成更新（lean 夹具）；停机跨过多次计划时间，恢复后只补一次 |
| SC-17 | 同一 `run_id` 重复执行、执行中途服务重启，都不产生重复快照，也不留下部分更新的数据 |
| SC-18 | 看板单份数据超过行数上限时，更新失败并说明原因，不静默截断 |
| SC-19 | 当前硬上限内按自动范围判定，空自动范围或超出则人工批准。越上限不得批准。收缩立即生效，历史批准不得绕过。 |
| SC-20 | 未登录、不在名单、看板不存在，都不返回任何数据；后两种情况的响应相同 |
| SC-21 | 收回角色对任一所用表的授权后，下一次打开看板即停止显示，包括旧快照；10 分钟内删除该空间中的对应数据 |
| SC-22 | 查看人会话不能访问任何管理接口；管理员会话不能直接读取看板内容 |
| SC-23 | 合法声明式组件、筛选和联动可用。拒绝自由脚本、HTML、外部资源和未知绑定，不改变平台 CSP、嵌框及管理会话策略。 |
| SC-24 | 标题、标签、数据中的标记仅作文本显示。无脚本执行、外部请求或未绑定字段下发。平台来源时间和更新提示始终可见。 |
| SC-25 | 改版和回退保持固定链接。按当前权限重新核准旧布局、视图与名单，创建新修订。首刷成功后原子切换，历史审批不继承。 |
| SC-26 | 分别停止后台服务、空间 PostgreSQL 或暂停内置调度，Lucy 问数、治理页面和健康检查正常；受影响的新工具返回可执行的下一步 |
| SC-27 | 功能关闭且未安装扩展后台时，Lucy 能独立启动并通过纯 MCP 完成原有问数，工具清单、接口、页面响应头和 `initialize` 指令与基线一致 |
| SC-28 | 日志、审计、错误返回和通知中，不出现密码、密钥、业务数据行和 SQL 原文 |
| SC-29 | SQL 语法树、函数和嵌套依赖白名单、资源上限有效。合法两层视图可复用，未写回认证指标。六项禁用工具仍拒绝。 |
| SC-30 | 仅有查询权不可复制。越列、越窗、跨角色拼权均拒绝。合法复制、期限清除及任一来源撤权可沿完整血缘定位至旧快照。 |
| SC-31 | 多源时间可见。阈值内及等于阈值可晋升，缺水位或超限不切换。当前仍授权才允许旧快照附提示。 |
| SC-32 | 角色和 Agent 绑定两入口覆盖普通与 WAL、多主体、失权重授、吊销核验故障和并发签发。任何一人不合格整笔拒绝。同级扩权复核，首次分发另确认。 |
| SC-33 | 专用身份经统一策略流式提取，拒绝先于源库读取。无 Workspace 源库配置或直连。取消、背压、断流、策略变更均清理，合法问数不被挤占。 |
| SC-34 | 改来源、审批后缩权、回退、暂停恢复和发送前撤权均重验。并发改版不能混用名单与快照，授权未知无数据。 |
| SC-35 | 无外部调度依赖。错过多期补一次，旧租约不能提交。重启恢复不复活已撤权副本，备份恢复后先复核再开放。 |
| SC-36 | 查看人可见版本、来源时间与失败状态，负责人按授权追踪访问、失败与口径反馈。无自动认证或通用编辑器，审计仅含获准摘要。 |

**终审补充判据（并入原编号）**。SC-01～04、32 含同角色不同成员、Owner 绑定／发钥／续期、双 profile 与首写 ACK。SC-05、13、33 含独立数据集同步、可信登记代次和定义固定。SC-19～22、34 含委托与邮箱归属、失权重授和无请求清理。SC-14、17、25、35 含候选失败重提、取代及双库恢复。SC-02、28 含普通目录双路径、发现及内存／SQL 分类一致性。具体反例与正例见 W-09～14。

**验收分层**：SC-01–36 全部留证。原 SC-08、09、23、24 及凭据转换、复制、审批、撤权和身份隔离不得豁免。

**性能分级**：MIP linked。共享鉴权、撤权及批量提取资源关联专项，按 UAT 套件核对受影响场景。局部前后各 10 次纯 MCP 对照的非预期错误率必须为 0，不代替专项。

**夹具档**：`lean`。复用隔离命名卷，缺失时小批量自建。两个来源库（MySQL、PostgreSQL），共 4 张基础表，每张不超过 1 万行。使用专属 Compose 项目名和数据卷。

## 12. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 取数后在本机做视图和看板，手动更新，别人打不开 | 纯问数保持，扩展可自动更新。但同一身份首写须换钥 | ↓ | SC-01、SC-15、SC-32 | 纯 MCP 沿用原只读 Agent，另开受限加工身份后验证双客户端并行问数与加工 |
| P2 治理方 | 数据离开平台后无法管理 | 看板的权限和负责人可查可停；扩权增加确认步骤 | ↓ | SC-04、SC-19、SC-21 | WebUI 展示影响清单并保留既有授权；未启用扩展仍能编辑原角色 |
| P3 运维方 | 维护一个 Lucy 容器 | 启用后多维护两个容器及其备份 | ↓ | §10 | 默认关闭；停用不影响问数（SC-26、SC-27、SC-35）；提供部署、备份、恢复手册 |
| P4 管理层 | 看到的本地看板无法确认数据时间和来源 | 固定链接，明确显示更新时间和更新是否失败 | ↑ | SC-14 | — |

**产品级复核**。按最差子面，P1 问数面既有入口不变，但同身份升级增加一次换钥成本，按 ↓ 复核，独立身份补偿使原问数仍可用。P3 运行观察面可追踪、交付运维面因两个可选服务及备份负担判 ↓，整体 ↓。独立 Lucy 默认不装扩展，安装后可单独停用，SC-26／27／35 验证健康、恢复和问数。因此设计未违反主路径优先。P1 的同一身份显式转换会中断旧凭据，须先提供独立加工 Agent 路径（SC-01／32），纯问数无强制迁移。P2 仅在扩大授权时增加确认，原有治理路径保留（SC-04）。以上为合同评审，未执行。

## 13. 导航 IA

不增删改一级分组、二级菜单项或页内分页 Tab。看板列表通过链接进入，角色授权在现有角色详情页内编辑。如果以后要在侧边栏增加入口，需要委托人单独确认。

设计采用 [新页蓝图 §1–3](../../webui/docs/design-system/25-new-page-blueprint.md)。列表沿用 `PageHeader`、`DataGrid`、`RowMoreMenu`，详情页提供 `backAction`。页头动作至多三个，各组最多一个主操作。区域使用 `AsyncRegion`，破坏性操作使用带影响清单的 `ConfirmDialog`。截断字段可展开核对。管理列表与查看内容分开取数。隐藏路由同步 `App.tsx` 与适用的使用统计映射。

## 交互合同

- 路由：新路由：/dashboards、新路由：/dashboards/:slug、/admin/roles/:roleId
- 基准页：/admin/agents
- 一件事：查看人找到并打开自己有权查看的看板；管理员在同一列表处理待确认、停用和退回，并在角色详情中配置空间授权。
- 状态：首访：未登录时显示登录面板，登录后回到原链接；空：说明没有可查看的看板或尚未配置授权，并写明下一步；加载：保留页面结构并显示加载提示；错误：在面板内写明原因并提供重试；0 条：筛选无结果时提示调整条件并保留已选条件；成功：显示标题、更新时间和内容；部分：仍获授权且更新失败时显示上一次成功的数据和失败提示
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
- E7｜/dashboards｜部分｜列表｜更新失败的看板带失败标识，仍有权限才可打开
- E8｜/dashboards｜主动作｜列表｜每行「打开看板」，按委托显示管理动作，更多菜单含审批、交接及二次确认
- E9｜/dashboards｜决定信息｜列表｜管理员可见查看人数、最近查看时间、待确认原因
- E10｜/dashboards/:slug｜首访｜主工作区｜未登录时显示登录面板，登录后打开原看板
- E11｜/dashboards/:slug｜空｜主工作区｜无生效版本时向查看人显示统一不可用提示，仅管理端显示准备状态
- E12｜/dashboards/:slug｜加载｜内容区｜显示加载提示，核权前不显示对象信息
- E13｜/dashboards/:slug｜错误｜主工作区｜无权查看与不存在使用同一说明，不泄露看板信息
- E14｜/dashboards/:slug｜0 条｜内容区｜数据为空时由页面显示，外壳仍显示更新时间
- E15｜/dashboards/:slug｜成功｜内容区｜完整显示看板内容
- E16｜/dashboards/:slug｜部分｜页头｜仍有权限且更新失败时提示正在显示上一次成功的数据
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
- E27｜/admin/roles/:roleId｜决定信息｜加工空间授权区｜显示复制列与期限、自动范围与硬上限、审批委托、发布成员、运行身份、受影响 Agent、首写换钥及首次分发确认

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 14. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md).

New terms: 以下为本合同的术语表，实施时同步术语标准。

| 英文标识 | UI 主术语 | 不使用 |
|---|---|---|
| Workspace / space | 加工空间 | 工作台、工作区 |
| Dataset | 数据集 | 底表 |
| Workspace view | 空间视图 | 视图（单独使用，会与数据库视图混淆） |
| Hosted dashboard | 托管看板 | 大屏、驾驶舱、报告 |
| Edit scope | 可编辑范围 | 编辑权限（裸用） |
| Audience | 可看范围 | 受众 |
| Dashboard member / Approval delegation | 发布成员 / 审批委托 | 管理员默认授权 |
| Distribution limit / Runtime principal | 分发上限 / 运行身份 | 自动范围 / 创建人 |
本节六问结果仅为交互合同静态评审，真实浏览器、即时计时及 E1–E27 仍未执行。

工具名、空间标识、表名、字段名和链接按标准添加翻译防御。

## 15. 部署前提与拒绝策略

交付运维方负责备份和运行限额，Owner 负责运行身份、审批上限及交接。具体人员、主机和来源水位配置随部署确定。缺服务负责人、运行身份、资源隔离或可信时间依据时禁止启用相应任务。无可验证的登录方法时关闭查看与发布。不得为演示放宽登录、授权或数据完整性要求。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1-draft | 2026-12-22 | 初稿。基于只读源码核对和 PostgreSQL 隔离实测；未改运行代码，未执行 UAT |
| v0.2-draft | 2026-12-22 | 按源码接入点和参考代码实测修订：列限制改为 `excluded_columns`；视图物理位置改为推算；Kestra 只调用一个接口，重试移入服务；补审计脱敏、入参不改名、复制角色、查看账号管理接口。功能范围和 SC 不变 |
| v0.3-draft | 2026-12-22 | 明确 Lucy 独立运行、按角色组合扩展及五项待裁定边界。补充 SC-03 的直接调用与撤权检查、SC-27 的无扩展启动和纯 MCP 验证。未执行 UAT |
| v0.4-draft | 2026-12-27 | 落实 ADJ-006–014，替换原凭据、直连、HTML 与外部调度合同，扩充到 SC-36。未执行 UAT |
| v1.0 | 2026-12-27 | 独立终审后冻结成员和首写控制、撤权代次、任务与定义版本、候选及恢复、查看人身份、目录和审计合同。S2，未获开发授权 |
