# 配置助手 C2：授权面 MCP Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 配置助手 C2：授权面 MCP Spec |
| 文档类型 | Spec |
| 版本 | v0.3 |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P1-A |
| 架构对齐 | MCP §6.3 · AUTH-01 · AUTH-02 · AUTH-03 · AUTH-04 · AUTH-05 · AUTH-06 · AUTH-07 · AUTH-08 · 治理面 §2 · AR-01 · AR-02 · AR-03 · AR-04 · AR-05 |
| 本轮文档授权 | 委托人批准 0.45 第二批套件推进至 S2 定稿；仅修订设计与后续验证计划，不发运行开发授权，不实施、不执行 UAT |
| 撰写日期 | 2026-12-03（v0.3 修订：2026-12-25） |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [产品线 Spec](lucy-20261203-ops-full-config-assistant-program-spec.md)；[REQ-0170](lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md)；[REQ-0251 v0.2 (S2)](lucy-20261212-ops-duty-separation-spec.md)；[REQ-0262 v0.4 (S2)](lucy-20261212-system-contracts-decodenaming-spec.md)；L25-16 后续期 `lucy_ops_role_apply`／`row_policy_apply` |
| 适用范围 | 授权角色与行策略的 MCP 治理；对接「追加 token 读范围」类场景 |
| 输出位置 | docs/specs/lucy-20261203-ops-config-assistant-access-governance-spec.md |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S2 |
| 状态 | S2｜终稿已确权（v0.3，2026-12-25 独立终审裁决 READY，见[独立终审记录](../reviews/2026-12-25-req0177-s2-independent-review.md)）；设计冻结，未获开发授权；UAT：NOT RUN。 |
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

### 1.1 `lucy_ops_role_apply`

| 项 | 合同 |
|---|---|
| 等价 | `/api/admin/roles`、`/api/admin/roles/:roleId` 预览／保存语义（`main @ 2a8feae9` 代码锚点：`webui/server/admin/roles.ts`、`webui/server/admin/all-enabled-wide-package.ts`、`webui/server/admin/access-config.ts`、`webui/server/access-governance-gate.ts`） |
| 能力 | 写工具仅承接预演／提交：新建／复制／原地修改数据面授权（connections、tableSelectors、tools、行授予等既有字段）；列表／详情由独立只读能力承接（§8.2），不得因获只读而能写 |
| 窄包 | 有效范围**未**覆盖「当前全部业务已启用表」（按 `all-enabled-wide-package.ts` 等价判定），且候选能力与受影响 Agent 均在调用方明确委托上限内时，持完整 grant 的配置助手可提交；不是只凭站点 Ops 标签放行 |
| 宽包与内置保护 | 有效范围覆盖全部已启用表（含手工拼出的等价包）、写入／变更 `allow.ops`、**修改或冒用 [REQ-0262 v0.4 (S2)](lucy-20261212-system-contracts-decodenaming-spec.md) §2.3 冻结内置角色／模板 ID（`system_catalog_explorer`/`lucy_admin`、`system_usage_analyst`/`lucy_ops_reader`、`template_config_operator`/`lucy_config`、`template_ops_observer`/`lucy_ops_probe_reader`）或授予平台遥测连接（`platform-telemetry`/`lucy-ops`）**：MCP 提交一律拒绝且无写入，迁移窗内新旧双 ID 等价拦截防别名碰撞；授权范围内的预览可显示影响并给所有者既有 WebUI 治理下一步。Admin 站点身份或 Agent 自称 Admin 均不为此 MCP 工具增加高危提交通道 |
| 校验 | capability 元组并集、非法配置失败关闭；过渡期不因 data+ops 同在而拒绝（REQ-0170）；行策略模板锚点 `webui/server/admin/row-policy-templates.ts` 与 `row-policy-authority-generation.ts` |
| 影响集 | 预览列出引用该 Role 的 Agent；保存走既有访问配置写协调 |

### 1.2 `lucy_ops_row_policy_apply`

| 项 | 合同 |
|---|---|
| 等价 | 行策略模板／校验／绑定既有 Admin API |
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

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面；MCP 包装既有角色权限 API；SC-10 为既有 `/admin/roles` 回归。
- 不改变：角色列表、详情、预览确认控件与文案。

## 7. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md)。

New terms: None（授权角色≠站点角色；tableSelectors、全启用表沿用 §4.17）。


## 8. v0.45.0／P1-A 文档优化合同

### 8.1 四类核心用户与 Before／After

依据 [MCP 总纲 v0.4 §1.3–1.5／§3](../design/design-2026-12-11-mcp-capability-architecture-spec.md)。新设计只描述委托范围内的日常窄包维护；系统运维职责与数据治理职责可分授／兼岗，业务查询另授，现有权限不在本次迁移。

| 核心用户／场景 | Before：原设计差集 | After：可核对的承诺 |
|---|---|---|
| 数据部门 Ops 王五；OPS-02、STORY-03／04 | role_apply 混读写，窄包只看是否未全库，缺可授上限 | 独立只读影响面；仅在 Owner 已明确委托的工具、对象、连接／表与行策略上限内预演／提交，SC-15／16 |
| Explorer 赵六；EXP-04、STORY-02／07 | 追加读取范围的工单依赖技术问法，难判断是否已生效 | 获准追加后原 Token 读回新范围，越界仍拒绝；失败有重读／重新预演入口，SC-18 |
| 系统运维李四；STORY-01／06 | 同为 Ops 容易被当成可改业务授权 | 系统运维包不自动取得 Role／行策略写或敏感 ACL 明细，明确另授才可用，SC-17 |
| CIO 张三；CIO-01／03 | “Admin 高危”可能被理解为另有万能 MCP 通道 | 高危变更只去既有 Owner WebUI，日常窄包委托按明确上限工作；不让助手自扩权，SC-16／19 |

### 8.2 读写分离、委托上限与顺序

- Role 列表／详情及影响集用独立只读能力，与 `role_apply`、`row_policy_apply` 分授。可复用现有读取服务；目标规范名由总纲 ToolRegistry 冻结，不在本轮添加或改名运行工具。只读响应只含获授目标及影响信息，不生成可用于写入的 plan／confirm_digest，不泄露其他 Role／Agent／ACL。
- 日常窄包委托须有**服务端持久且当前有效**的授权记录，至少明确授予者／受托 Agent、目标 Role 或可创建的规范 ID 范围、受影响 Agent 集、可授工具、连接—来源—行授予元组、允许动作、有效期与版本。Owner 创建／撤销入口及记录是 §8.2.1 的**待实现扩展**，不能声称现有页面已能创建此委托。请求自带上限、`delegated_from` 字符串或工具可见均不能代替该记录；未具备权威记录时不给委托写能力。
- 每个目标必须有完整 grant，候选与影响集不得超过委托上限；不能把工具并集与表并集笛卡尔组合。行策略只使用已批准模板及参数上限，任意新谓词、未知模板或无法证明不放大的修改拒绝并给 Owner 复核下一步；不做任意 SQL 谓词蕴含猜测。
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

1. **存储事实源唯一、Digest 全覆盖与跨 REQ 共享 CAS。** 委托持久化是 [REQ-0251 v0.2 (S2)](lucy-20261212-ops-duty-separation-spec.md) `admins.yaml`（`webui/server/auth/admins-store.ts`）／`duty_policy.mcp_delegations` 的扩展，与该文件的 `generation`/`digest`、审计安全写网关和持久后运行确认共用一个权威，不另建委托文件、数据库或从 `access.yaml` 复制第二份。严格遵循 REQ-0251 v0.2 冻结规则：`duty_policy.digest` 对规范化后的 `{duty_policy(不含digest), duty_grants, duty_policy.mcp_delegations}` 整体计算；REQ-0251／0177／0178 全部写入方共享乐观并发控制（CAS 校验 `expected_generation` 与单条 `revision`），每次成功写入递增 `generation` 并重算 `digest`。
2. **人和 Agent 独立与零僵尸委托交集裁决。** 每条记录至少含服务端生成的 `delegation_id`、从已鉴权 Owner 会话取得的 `issuer_account_uid`、显式 `delegate_agent_id`、完整 `capabilities:[{capability_id,action,view}]`、`scope`、生效／到期时间、`revision` 与有效／撤销状态。`subject_account_uid` 仅在受托者确有站点账户且被显式选择时可选记录；当 `subject_account_uid` 存在时，运行时严格按 REQ-0251 v0.2 规则将 `mcp_delegations` 与该主体的现行 `duty_grants` 取**交集**裁决（撤回或收窄基础 `duty_grants` 立即生效，严禁残留僵尸委托）。不按姓名、邮箱或可复用账户 id 推断，不为 Explorer 强造 WebUI 账户，不由人的职责生成 Agent 或 Token。issuer UID 只作真实授予者身份和审计来源，不能由请求填写。
3. **范围与可授上限分清。** C2 的 scope 显式列目标 Role／允许创建的规范 ID 范围、受影响 Agent，以及可授 capability—连接—来源—行模板及参数上限的完整元组；C3 扩展见 REQ-0178 §7.2.1。缺 action／view／scope 不等于全授；空目标、`*`、任意谓词、内置系统／模板角色 ID（含 REQ-0262 双 ID 别名）与笛卡尔拼接不放行。受托 Agent 每次仍须同时满足自身 `allow.ops` 的一条完整 grant 和当前委托上限，二者不能互相补权；站点职责记录不是 Agent 的额外 Role。
4. **可信 Owner 入口是拟新增动作。** 在现有 `/admin/accounts` 页面内承载委托列表、预演、确认和撤销，不新增导航或 Tab。API 拟在现有账户管理路由树扩展 `GET /api/admin/admins/mcp-delegations` 及固定的 `POST /api/admin/admins/mcp-delegations/create/preview`、`create/commit`、`revoke/preview`、`revoke/commit`。这些路径均未实现；后续由可信服务端 registry 将其实际 method＋route＋固定动作登记为 REQ-0251 的账户／高危治理支路（受 REQ-0251 v0.2 最小权白名单约束），复用原已鉴权 Owner 硬门禁，**不再要求普通 duty grant**，空 duty 的合法首位 Owner 也能建立委托。请求字段、自称 Admin、委托内容或 MCP 工具调用不能选择／绕入该支路；普通业务路由仍无豁免。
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

最低充分档 **lean**，复用现有卷，专属 A/T1、B/T2、交叉拒绝、窄／宽包与共享 Role 多 Agent 小夹具；引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)，不重灌万表。后续先 Day-0 普通追加读范围、宽包负控与原消费者成交，再补竞态恢复；SC-10 的既有角色页回归仍真实前台浏览器＋即时计时，与 API 分列。现有 SC-01–14 原义不改，本轮增量尚未执行，测试台仍 NOT RUN。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.3 | 2026-12-25 | 补齐头部「架构对齐」字段；对齐 REQ-0251 v0.2 (S2) 的 `duty_policy.digest` 全覆盖、跨 REQ 共享 CAS 与零僵尸委托交集裁决；对齐 REQ-0262 v0.4 (S2) 冻结内置角色／遥测连接双 ID 保护并补齐 `main @ 2a8feae9` 代码锚点；经独立终审裁决 READY 后推进至 **S2 终稿确权**（未获 S3 开发授权） |
| v0.2-draft | 2026-12-12 | v0.45.0／P1-A：按总纲 v0.4 优化职责、Before／After、精确授权及主路径／恢复验收设计；仅文档授权，阶段 S0、UAT NOT RUN，不实施、不执行 UAT |
| v0.1-draft | 2026-12-03 | 初稿供评审；覆盖「MCP 补齐 Token 读范围」缺口 |
