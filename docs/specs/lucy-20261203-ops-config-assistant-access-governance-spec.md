# 配置助手 C2：授权面 MCP Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 配置助手 C2：授权面 MCP Spec |
| 文档类型 | Spec |
| 版本 | v0.4 |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P1-A |
| 架构对齐 | MCP §6.3 · AUTH-01 · AUTH-02 · AUTH-03 · AUTH-04 · AUTH-05 · AUTH-06 · AUTH-07 · AUTH-08 · 治理面 §2 · AR-01 · AR-02 · AR-03 · AR-04 · AR-05 |
| 原 S2 文档授权 | 委托人批准 0.45 第二批套件补齐缺口并终稿确权；仅修订设计与后续验证计划，不发运行开发授权，不实施、不执行 UAT |
| 评估补遗 | [2026-12-27 收口前评估](../reviews/2026-12-27-ops-governance-recovery-preclosure-assessment.md) · 本次仅修订设计与验收口径，保留历史阶段与证据，不新增运行授权 |
| 撰写日期 | 2026-12-03（v0.4 修订：2026-12-25） |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [产品线 Spec](lucy-20261203-ops-full-config-assistant-program-spec.md)；[REQ-0170](lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md)；[REQ-0251 v0.2 (S2)](lucy-20261212-ops-duty-separation-spec.md)；[REQ-0262 v0.4 (S5)](lucy-20261212-system-contracts-decodenaming-spec.md)；L25-16 后续期 `lucy_ops_role_apply`／`row_policy_apply` |
| 适用范围 | 授权角色与行策略的 MCP 治理；对接「追加 token 读范围」类场景 |
| 输出位置 | docs/specs/lucy-20261203-ops-config-assistant-access-governance-spec.md |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S5 |
| 状态 | S5｜v0.4。单体授权角色与静态行策略通过[同镜像验收](../qa/uat/suites/ops-config-assistant-access-governance/runs/2026-12-27-lean/report.md)。UAT PASS |
| 关联需求 | [REQ-0177](../backlog/entries/REQ-0177-ops-config-assistant-access-governance.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261203-ops-config-assistant-access-governance-plan.md) |
| 产品线 | [REQ-0182 Program](lucy-20261203-ops-full-config-assistant-program-spec.md) |
| 测试台 | [UAT-SUITE-OPS-CA-ACCESS](../qa/uat/suites/ops-config-assistant-access-governance/suite.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：配置助手经 MCP 创建／复制／修改**窄／部分表**授权角色（含 tableSelectors／工具包）与行策略；等价全启用表宽包与 `allow.ops` 变更仍仅 Admin。
- 本条出口：SC-01–SC-14（原义保留）及本轮 SC-15–SC-19；均为后续验收设计，本次不执行。
- 不在本条出口：Token 签发（C3）；Wiki 正文（C1a）；语义发布（C1b）；登录账户。
- 上线关系：本条收口不表示可上线。≠ 完整配置助手就绪。

## 1. 工具合同

### 1.1 `gov_role_apply`（兼容别名 `lucy_ops_role_apply`）与独立只读工具 `gov_role_read`

| 项 | 合同 |
|---|---|
| 等价与改造锚点 | `/api/admin/roles`、`/api/admin/roles/:roleId` 预览／保存语义（`main @ 2a8feae9` 代码锚点：`webui/server/admin/roles.ts`、`webui/server/admin/all-enabled-wide-package.ts`、`webui/server/admin/access-config.ts`、`webui/server/access-governance-gate.ts`、`webui/server/admin/role-templates.ts`）。S3 须在 `tool-registry.ts` 与 `control-plane.ts` 同步登记规范写工具 `gov_role_apply`（旧别名 `lucy_ops_role_apply`）与独立只读工具 `gov_role_read`（旧别名 `ops_role_read`，支持 `view: "list" | "detail" | "impact"`，永不生成写 `plan_id`/`confirm_digest`） |
| 能力 | 写工具仅承接预演／提交：新建／复制／原地修改数据面授权（connections、tableSelectors、tools、行授予等既有字段）；列表／详情／影响集由独立只读工具 `gov_role_read` 承接（§8.2），不得因获只读而能写 |
| 窄包（含手工 `tableSelectors` 补齐） | 有效范围**未**覆盖「当前全部业务已启用表」，且候选能力与受影响 Agent 均在调用方明确委托上限内时，持完整 grant 的配置助手可提交；不是只凭站点 Ops 标签放行。**Wave-1 修复前**：原 `all-enabled-wide-package.ts:56-75` 仅查 `lucy_admin` 与 `source_scope === "catalog_bound"`、**漏检手工 `tableSelectors` 拼出的全启用表等价包**。现已补强，C2 激活前须保留回归证据 |
| 宽包、内置模板全集与 `lucy-ops` 禁区 | 有效范围覆盖全部已启用表（含手工 `tableSelectors` 拼出的等价包）、写入／变更 `allow.ops`、**新建／覆盖／修改／删除任何 `ROLE_TEMPLATES` 保留 ID 全集（`role-templates.ts:72-270`，覆盖 `REQ-0262` §2.3 核心双 ID `system_catalog_explorer`/`lucy_admin`、`system_usage_analyst`/`lucy_ops_reader`、`template_config_operator`/`lucy_config`、`template_ops_observer`/`lucy_ops_probe_reader` 及其他预置模板 ID，禁止沿用 `roles.ts:4256` 的 `allowTemplateId: true` 同名覆盖，并补齐 `lucy_ops_reader` 删除保护）或授予平台遥测连接（`platform-telemetry`/`lucy-ops`，显式列为 C2/C3 委托绝对禁区，不因 `all-enabled-wide-package.ts:31-33` 剔除 `lucy-ops` 而漏防）**：MCP 提交一律拒绝且无写入，迁移窗内新旧双 ID 等价拦截防别名碰撞；授权范围内的预览可显示影响并给所有者既有 WebUI 治理下一步。Admin 站点身份或 Agent 自称 Admin 均不为此 MCP 工具增加高危提交通道 |
| 校验 | capability 元组并集、非法配置失败关闭；过渡期不因 data+ops 同在而拒绝（REQ-0170）；S3 同步改造 `roles.ts:1188-1203`、`ops-grants.ts:23-29` 与 `acl.ts:439` 使 `allow.ops[].tools` 通过 `tool-registry.ts` 双轨接受规范名（`gov_*`）与旧名（`lucy_ops_*`）并支持白名单可选 `actions?: string[]` 字段 |
| 影响集 | 预览列出引用该 Role 的 Agent；保存走既有访问配置写协调 |

### 1.2 `gov_row_policy_apply`（兼容别名 `lucy_ops_row_policy_apply`）与独立只读工具 `gov_row_policy_read`

| 项 | 合同 |
|---|---|
| 等价与现网静态模板边界 | 对齐 `webui/server/admin/row-policy-templates.ts`、`webui/server/admin/routes/row-policy.ts` 与 `row-policy-authority-generation.ts`；S3 同步登记规范写工具 `gov_row_policy_apply`（兼容 `lucy_ops_row_policy_apply`）与只读工具 `gov_row_policy_read`（兼容 `ops_row_policy_read`）。**现网 Schema 冻结边界**：`row-policy-templates.ts:213` 仅支持静态 v1 `predicates` 模板（无参数化机制）。因此 v0.45.0 C2 冻结为「**仅允许在 Role 上绑定／解绑 Owner 预先批准并列入委托白名单 `allowed_row_policy_templates: string[]` 的静态模板名**」，禁止经 MCP 新建／编辑／删除模板定义、禁止传入任意内联 SQL 谓词或未列明模板；参数化模板归后续独立增强。Wave-1 已在 `routes/row-policy.ts` 为模板 CRUD 补齐 `requireOwnerForOps` 门禁，防止借篡改模板绕过窄包委托 |
| 边界 | 与 Role 窄／宽门禁一致；放大谓词等既有事故合同不得回退 |

### 1.3 可选：对象 ACL 批量

Skill／Wiki 挂角色时：同角色匹配；跨角色拼接拒绝；分步可恢复（架构 D3）。若本波不做，须在状态行写明集外。

## 2. 典型旅程（验收叙事）

纯 MCP：读取目标授权角色 → 预览追加只读表／视图 → 提交 → 绑定该角色的问数 Token（如既有 `token_caigou_yunying` 所绑 Role）复读目录／查询可见新范围。Token **明文签发**仍属 C3；本条可只验 Role 变更对**已有** Token 的热读生效（与现网 Role 热读一致处须写明）。

## 3. 成功标准

| ID | 合同 |
|---|---|
| SC-01 | 授权助手可见 role_apply；无 grant 拒绝 |
| SC-02 | 窄包：追加只读表／视图成交；复读 Role 与问数可见性一致 |
| SC-03 | 等价全启用表宽包：非 Admin 提交拒绝、无写入 |
| SC-04 | 变更 `allow.ops`：非 Admin 拒绝 |
| SC-05 | 非法／未知选择器失败关闭 |
| SC-06 | 多授权角色 capability 并集：不笛卡尔放大（对照 REQ-0170 SC-13） |
| SC-07 | 行策略 apply 成交与拒绝路径 |
| SC-08 | 预览影响 Agent 列表完整可核对 |
| SC-09 | 审计可区分 MCP；失败无成功变更审计 |
| SC-10 | WebUI 角色权限页主路径回归 |
| SC-11 | 问数方：范围外仍拒绝；范围内可用 |
| SC-12 | （若含对象 ACL）同角色匹配与跨角色拒绝 |
| SC-13 | 术语：授权角色 ≠ 站点角色 |
| SC-14 | 不宣称完整配置助手／不吞 C3 |

## 4. 核心流程（伪代码）

```text
完整 grant＋独立只读能力 → 读取获授 Role 和影响集（不签发写确认）
role_apply：重读委托上限 → preview 窄包变更 → 锁内重验完整影响集 → commit
宽包／allow.ops／自扩权：MCP 拒绝且无写入 → 所有者既有 WebUI 路径
row_policy_apply：同等门禁
可选对象 ACL：同角色匹配
问数热读：已有 Token 复读可见性
```

**伪代码豁免（复用段）：** `role_apply`／`row_policy_apply` 的 preview→commit 提交复核、持久化、运行确认与失败／重启恢复顺序，语义不变地复用 [L25-16 §4.1 preview→commit](lucy-20261028-v0p25-lucy-ops-control-plane-spec.md#41-preview--commitd3已拍板)、[§6 核心流程](lucy-20261028-v0p25-lucy-ops-control-plane-spec.md#6-核心流程伪代码)、[REQ-0170 §3.4 校验与提交边界](lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md#34-校验与提交边界) 与既有 Admin API；不重写。写权转换与恢复围栏以 [REQ-0161 §5.2](lucy-20261202-lucy-config-control-plane-role-spec.md#52-tokenagentrole-共同提交规则)／[§5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 为准。

## 5. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数面：Role 变更后热读。报告面：未触碰 | 问数面：范围内仍可用。报告面：不变 | 问数面 ＝；报告面 ＝ | SC-11 | 范围外诚实拒绝 |
| P2 治理方 | 语义口径面：未触碰。权限授权面：WebUI 改 Role／行策略 | 语义口径面 ＝。权限授权面：窄包可 MCP、宽包仍 Admin | 权限授权面 ↑（窄）／高危 ＝ | SC-02–04、SC-06 | Admin WebUI 改宽包（SC-03） |
| P3 运维方 | 交付／升级／恢复路径：本波不改交付契约。运行观察面：一般 | 交付／升级／恢复路径不变（＝）。运行观察面：MCP 权限变更审计可区分 | 交付路径 ＝；运行观察面 ↑ | SC-09 | 宽包仍 WebUI Admin（SC-03） |
| P4 管理层 | 口径质量面／业务结果面：未触碰 | 不变 | 口径质量面 ＝；业务结果面 ＝ | 不改 `webui/server/semantic-layer.ts` 聚合出口与 Live Report／管理层报表挂载；本条只改授权 Role／行策略 MCP 包装 | — |

## 6. 导航 IA

不增删导航。文案若改角色页说明，不触发 IA 结构确认。

## 交互合同

- 路由：/admin/roles/new、/admin/roles/:roleId
- 基准页：/admin/agents
- 一件事：所有者明确授予或撤回助手的动作，再在账户管理中另行限定委托范围与有效期
- 状态：首访：定位配置助手任务；空：未选动作不授权；加载：等待对应角色或工具可用；错误：保留草稿可重试；0 条：不适用：任务是固定选项，没有结果筛选；成功：确认后读取新授权；部分：不适用：一次保存一个完整角色
- 主动作：保存权限配置为表单唯一 primary，不做批量签发或自动委托
- 决定信息：区分登录账户和授权角色，核对工具、动作、业务范围及首次获写处置
- 术语：已登记的授权角色、登录账户、配置助手和凭证
- 台账：无新台账
- 状态维度：保存与实际问数分别核对，同一状态维度不得互相否定

## 元素清单

- E1｜/admin/roles/new｜首访｜角色表单｜选择助手任务
- E2｜/admin/roles/new｜空｜角色表单｜保持未选择或核对既有角色
- E3｜/admin/roles/new｜加载｜角色表单｜等待角色和工具就绪
- E4｜/admin/roles/new｜错误｜角色表单｜草稿可改正并重试
- E5｜/admin/roles/new｜成功｜角色表单｜确认后读取结果
- E6｜/admin/roles/new｜主动作｜角色表单｜先预演后确认
- E7｜/admin/roles/new｜决定信息｜角色表单｜角色及其任务或数据范围
- E8｜/admin/roles/:roleId｜首访｜角色表单｜选择助手任务
- E9｜/admin/roles/:roleId｜空｜角色表单｜保持未选择或核对既有角色
- E10｜/admin/roles/:roleId｜加载｜角色表单｜等待角色和工具就绪
- E11｜/admin/roles/:roleId｜错误｜角色表单｜草稿可改正并重试
- E12｜/admin/roles/:roleId｜成功｜角色表单｜确认后读取结果
- E13｜/admin/roles/:roleId｜主动作｜角色表单｜先预演后确认
- E14｜/admin/roles/:roleId｜决定信息｜角色表单｜角色及其任务或数据范围

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 7. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md)。

New terms: None（授权角色≠站点角色；tableSelectors、全启用表沿用 §4.17）。


## 8. v0.45.0／P1-A 文档优化合同

### 8.1 四类核心用户与 Before／After

依据 [MCP 总纲 v0.10-draft §1.3–1.5／§3](../design/design-2026-12-11-mcp-capability-architecture-spec.md)。新设计只描述委托范围内的日常窄包维护；系统运维职责与数据治理职责可分授／兼岗，业务查询另授，现有权限不在本次迁移。

| 核心用户／场景 | Before：原设计差集 | After：可核对的承诺 |
|---|---|---|
| 数据部门 Ops 王五；OPS-02、STORY-03／04 | role_apply 混读写，窄包只看是否未全库，缺可授上限 | 独立只读影响面；仅在 Owner 已明确委托的工具、对象、连接／表与行策略上限内预演／提交，SC-15／16 |
| Explorer 赵六；EXP-04、STORY-02／07 | 追加读取范围的工单依赖技术问法，难判断是否已生效 | 获准追加后原 Token 读回新范围，越界仍拒绝；失败有重读／重新预演入口，SC-18 |
| 系统运维李四；STORY-01／06 | 同为 Ops 容易被当成可改业务授权 | 系统运维包不自动取得 Role／行策略写或敏感 ACL 明细，明确另授才可用，SC-17 |
| CIO 张三；CIO-01／03 | “Admin 高危”可能被理解为另有万能 MCP 通道 | 高危变更只去既有 Owner WebUI，日常窄包委托按明确上限工作；不让助手自扩权，SC-16／19 |

### 8.2 读写分离、委托上限与顺序

- Role 列表／详情及影响集由冻结的独立只读工具 `gov_role_read`（别名 `ops_role_read`）与 `gov_row_policy_read`（别名 `ops_row_policy_read`）承接，与写工具 `gov_role_apply`、`gov_row_policy_apply` 分授（S3 同步登记进 `tool-registry.ts` 与 `control-plane.ts`）。只读响应只含获授目标及影响信息，不生成可用于写入的 plan／confirm_digest，不泄露其他 Role／Agent／ACL。
- 日常窄包委托须有**服务端持久且当前有效**的授权记录，至少明确授予者／受托 Agent、目标 Role 或可创建的规范 ID 范围、受影响 Agent 集、可授工具、连接—来源—静态行策略模板白名单（`allowed_row_policy_templates`）元组、允许动作、有效期与版本。Owner 创建／撤销入口及记录是 §8.2.1 的**待实现扩展**，不能声称现有页面已能创建此委托。请求自带上限、`delegated_from` 字符串或工具可见均不能代替该记录；未具备权威记录时不给委托写能力。
- 每个目标必须有完整 grant，候选与影响集不得超过委托上限；不能把工具并集与表并集笛卡尔组合。行策略仅允许绑定／解绑委托白名单内的已批准静态模板名，禁止新建／改写模板、禁止任意内联 SQL 谓词或未列明模板，拒绝并给 Owner 复核下一步；不做任意 SQL 谓词蕴含猜测。
- 宽包、`allow.ops`、给自己／所控 Agent 补回未授职责、扩大委托或等效高危写入，本工具提交一律拒绝；可见范围内的预演给出具体影响与所有者既有 WebUI 路径，不能给 Agent 一个声称 Admin 的布尔值放行。所有者进入 WebUI 仍执行既有高危、首次获写及共同提交合同。
- 预演绑定最新目标版本、候选元组、影响 Agent、委托版本及授权事实；提交在既有共同提交窗口内重读全部事实再判定，撤权／委托过期／新增受影响 Agent 均使原确认失效。失败保留草稿并给重读／重新预演，不回落为无上限写。

```text
read: require read capability + authorized target projection -> no write confirmation
preview/write: load current server delegation and one complete grant per target
if wide/ops/self-escalation/unprovable row expansion: reject -> existing Owner WebUI
compile candidate and all referencing Agents as capability tuples; require within ceiling
bind candidate+impact+authority versions in plan
commit in shared access-config window: re-read versions/ceiling/ACL/revocations
if changed: reject without business write -> re-read and preview again
persist through existing coordinator -> runtime confirmation/recovery -> original Token re-read
```

#### 8.2.1 Owner 委托创建／撤销与单一权威（对齐 REQ-0251 v0.2 S2）

1. **存储事实源唯一、Digest 规范化序列化、顶层保留与跨 REQ 共享 CAS。** 委托持久化是 [REQ-0251 v0.2 (S2)](lucy-20261212-ops-duty-separation-spec.md) `admins.yaml`（`webui/server/auth/admins-store.ts`）／`duty_policy.mcp_delegations` 的扩展，与该文件的 `generation`/`digest`、审计安全写网关和持久后运行确认共用一个权威，不另建委托文件、数据库或从 `access.yaml` 复制第二份。**S3 存储层前置改造**：现网 `admins-store.ts:76-83,397-418` 仅输出 `{ version, admins }` 会静默擦除根级未知键，S3 必须先由 `REQ-0251` 改造 `admins-store.ts` 完整读写根级 `duty_policy`（含 `mcp_delegations`）与 `duty_grants`。严格遵循统一规范化序列化公式：`duty_policy.digest = sha256(canonicalJson({ schema_version, mode, generation, duty_grants, mcp_delegations }))`（单一哈希位置，避免 REQ-0251/0177/0178 重复哈希分歧）；全部写入方共享乐观并发控制（CAS 校验 `expected_generation` 与单条 `revision`），每次成功写入递增 `generation` 并重算 `digest`；委托收窄或延展统一走 `revoke` + `create`（不提供原地扩权编辑），消除单条 `revision` 语义歧义。
2. **人和 Agent 独立与零僵尸委托交集裁决。** 每条记录至少含服务端生成的 `delegation_id`、从已鉴权 Owner 会话取得的 `issuer_account_uid`、显式 `delegate_agent_id`、完整 `capabilities:[{capability_id,action,view}]`、`scope`、生效／到期时间、`revision` 与有效／撤销状态。`subject_account_uid` 仅在 0251 明确核验受托主体无绑定时允许省略；若存在已绑定 WebUI 账户，运行时按 REQ-0251 v0.2 规则将 `mcp_delegations` 与该主体的现行 `duty_grants` 取**实时交集**裁决（撤回或收窄基础 `duty_grants` 立即生效，严禁残留僵尸委托）。关系变更后按 §8.4 先撤旧委托再显式新建。不按姓名、邮箱或可复用账户 id 推断，不为 Explorer 强造 WebUI 账户，不由人的职责生成 Agent 或 Token。issuer UID 只作真实授予者身份和审计来源，不能由请求填写。
3. **范围与可授上限分清。** C2 的 scope 显式列目标 Role／允许创建的规范 ID 范围、受影响 Agent，以及可授 capability—连接—来源—静态行策略模板白名单（`allowed_row_policy_templates`）的完整元组；C3 扩展见 REQ-0178 §7.2.1。缺 action／view／scope 不等于全授；空目标、`*`、任意谓词、`ROLE_TEMPLATES` 保留 ID 全集（含 REQ-0262 双 ID 别名）、`platform-telemetry`/`lucy-ops` 连接与笛卡尔拼接不放行。受托 Agent 每次仍须同时满足自身 `allow.ops` 的一条完整 grant 和当前委托上限，二者不能互相补权；站点职责记录不是 Agent 的额外 Role。
4. **可信 Owner 入口是拟新增动作（含保留 ID 防撞）。** 在现有 `/admin/accounts` 页面内承载委托列表、预演、确认和撤销，不新增导航或 Tab。API 拟在现有账户管理路由树（`webui/server/auth/routes.ts:354-985`）扩展 `GET /api/admin/admins/mcp-delegations` 及固定的 `POST /api/admin/admins/mcp-delegations/create/preview`、`create/commit`、`revoke/preview`、`revoke/commit`。**路由防撞约束**：现网 `ADMIN_ID_RE`（`admins-store.ts:84`）允许创建 `id = "mcp-delegations"` 的管理员账户，S3 必须将 `mcp-delegations` 加入保留管理员 ID 黑名单，并将静态委托路由注册在 `:adminId` 参数路由之前。这些路径均未实现；后续由可信服务端 registry 将其实际 method＋route＋固定动作登记为 REQ-0251 的账户／高危治理支路（受 REQ-0251 v0.2 最小权白名单约束），复用原已鉴权 Owner 硬门禁，**不再要求普通 duty grant**，空 duty 的合法首位 Owner 也能建立委托。请求字段、自称 Admin、委托内容或 MCP 工具调用不能选择／绕入该支路；普通业务路由仍无豁免。
5. **最小预演／提交合同。** 创建预演显式接收受托 Agent、可选受托账户 UID、完整能力／scope／有效期和 `expected_policy_generation`；服务端核对真实 Agent、Role、目标和上限，返回目标差异、generation／digest、`plan_id` 与 `confirm_digest`，无业务写入。提交携带原计划／摘要、`expected_policy_generation` 与幂等键，在 REQ-0251 唯一写窗口内重新验证 Owner、完整目标、委托内容与全部版本，再原子写同文件并等待运行确认；冲突重做预演，不先写独立委托库。撤销按固定 revoke 路由以 `delegation_id`＋expected revision／generation 预演并提交，持久记录撤销且递增代次；回包丢失只重放原回执，失败／重启沿 REQ-0251 持久目标恢复，不能复活已撤委托。Owner 列表只返回治理所需脱敏元数据，不返回任何 Token。
6. **合法主路径与激活门槛。** 先由 Owner 经上述可信入口创建窄委托并确认持久／运行终态，再由显式受托且本来具有完整 ops grant 的 Agent 在纯 MCP 维护普通窄包；撤销后旧计划／后续委托写拒绝，不误收回该 Agent 原有无关业务读取。两条权威任一未就绪时不开放新写能力，已有合法 Owner 治理和普通问数入口保持。此 Owner UI 增量的交互与浏览器计时由 REQ-0251 承载，本条不得用原“纯 MCP”豁免覆盖该新增交互。

### 8.3 SC 增量与后续验证设计（本次不执行）

| ID | 可打假的判据 |
|---|---|
| SC-15 | 仅只读授权可读获授 Role／影响面但不能产生写确认或提交；仅写授权不能借列表读出其他 ACL；新增只读能力失败不破坏已有 WebUI 读取 |
| SC-16 | 空 duty 的合法 Owner 经 §8.2.1 可信入口创建／确认委托；显式受托 Agent 同时有完整 ops grant 时才可按 A/T1＋B/T2 原元组维护。无委托、无 ops grant、A/T2、跨 grant 拼接、自扩权、超上限模板参数、过期委托及基础 `duty_grants` 撤回后的僵尸委托均无写入；合法追加后原消费者纯 MCP 可查询且未授范围仍拒绝；无站点账户的获授 Explorer 不因缺 subject_account_uid 被拒 |
| SC-17 | 宽包、allow.ops、高危等价变更以及 REQ-0262 内置角色／遥测连接（含新旧双 ID 别名）的 MCP 提交拒绝且无成功审计／写入；提示不泄露不可见 ACL；所有者既有 WebUI 路径可完成合法高危治理，系统运维包不自动取得该能力 |
| SC-18 | Owner 撤销委托或在预演后改变委托／Role／引用 Agent，旧提交拒绝并可按新合法授权重新预演；委托写入／撤销按 0251 同文件 `generation`/`digest` CAS 与运行确认恢复，业务写按 0161 共同恢复围栏；回包丢失、持久化／运行确认／重启故障不复活已撤委托，原合法 Token 热读与无关问数不被错误回收 |
| SC-19 | 同人组合两职责包不放大委托，分人时互不继承；显式获授 Explorer 与已有 data+ops 单钥仍合法；首次／扩权／失权重授按完整有效写权全集处理，不因新增工具另算首次 |

最低充分档 **lean**，复用现有卷，专属 A/T1、B/T2、交叉拒绝、窄／宽包与共享 Role 多 Agent 小夹具；引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)，不重灌万表。后续先 Day-0 普通追加读范围、宽包负控与原消费者成交，再补竞态恢复；SC-10 的既有角色页回归仍真实前台浏览器＋即时计时，与 API 分列。现有 SC-01–14 原义不改，测试台记录单体范围 PASS。

### 8.4 2026-12-27 评估补遗 · 首次委托与人员变更（F01、F02、F07、F09）

[0251](lucy-20261212-ops-duty-separation-spec.md) 持有站点入口与人和 Agent 的关联事实，§8.2.1 只消费该事实。使用站点端点分类核对所有者的治理动作，MCP 注册表只登记真实工具。两者共享能力语义，不通过包名或角色名放行。

1. 所有者从 `/admin/accounts` 区分“分配本人职责”和“委托助手”，选择实际执行的 Agent，核对其正式角色、工具、动作与对象上限。先由所有者按 0161 准备工具写权并完成首次获写凭证转换，再创建有限委托。缺工具、缺委托、无对应对象分别告知处理人。当前无法在角色页准备所需授权时，使用有权人员的既有角色及行策略管理路径，不把模板复制当作新工具开通。
2. 关联由所有者经 0251 核验，绑定到 Agent 的不可变身份或受控代次。仅确认无绑定时可省略账户 UID。已绑定则核对有效账户 UID，将其当前职责与委托实时取交集，另验受托 Agent 自身完整授权。关联未知或失效时仅拒绝受影响的委托操作，提示所有者核对。请求缺字段、账户同名重建或账户被停用均不能推导为无绑定。
3. 关联建立、改绑、解除或 Agent 重建使原委托和预演失效。按 0251 同一策略代次变更，先使旧委托失效，再按新关系显式新建。未确认运行生效前不得按旧关系继续提交。预演、提交临界区与敏感读出前复核当前关系及授权。已授权的无关业务读取保持可用。0178 复用此规则。
4. 操作人复核变更对象、引用 Agent 与受影响范围，普通窄包按批准模板执行，高危交所有者在现有 WebUI 处理。回执区分已保存、执行已确认、列表已刷新和原用户已验证，待刷新时查原回执，避免重复写入。见 SC-15–19。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.4 | 2026-12-25 | 按二轮源码级独立审阅（`main @ 2a8feae9`）闭合 4 项 Major：① 冻结独立只读工具（`gov_role_read`/`gov_row_policy_read`）与写工具规范名（`gov_role_apply`/`gov_row_policy_apply`）及兼容别名；② 对齐 `row-policy-templates.ts:213` 静态 v1 模板现实，冻结 v0.45.0 仅允许绑定／解绑 `allowed_row_policy_templates` 白名单并补齐 `routes/row-policy.ts` Owner 门禁；③ 强制 S3 补齐 `all-enabled-wide-package.ts` 手工 `tableSelectors` 宽包检测、封禁 `ROLE_TEMPLATES` 保留 ID 全集（含 `lucy_ops_reader` 删除保护）与 `lucy-ops` 连接禁区；④ 补齐 `allow.ops` 双轨规范名与 `actions` 扩展、`admins-store.ts` 顶层保留与 `mcp-delegations` 保留 ID 防撞、统一 `digest` 序列化公式及 `revoke`+`create` 变更口径；二轮独立终审裁决 READY 并维持 **S2 终稿确权**（未获 S3 开发授权） |
| v0.3 | 2026-12-25 | 补齐头部「架构对齐」字段；对齐 REQ-0251 v0.2 (S2) 与 REQ-0262 v0.4 (S2) 冻结内置角色／遥测连接双 ID 保护；经一轮独立终审推进至 S2 |
| v0.2-draft | 2026-12-12 | v0.45.0／P1-A：按总纲 v0.4 优化职责、Before／After、精确授权及主路径／恢复验收设计；仅文档授权，阶段 S0、UAT NOT RUN，不实施、不执行 UAT |
| v0.1-draft | 2026-12-03 | 初稿供评审；覆盖「MCP 补齐 Token 读范围」缺口 |
