# 配置助手 C3：凭证面 MCP Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 配置助手 C3：凭证面 MCP Spec |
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
| 基于材料 | [产品线 Spec](lucy-20261203-ops-full-config-assistant-program-spec.md)；[REQ-0161 §5](lucy-20261202-lucy-config-control-plane-role-spec.md)；[REQ-0170](lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md)；[REQ-0251 v0.2 (S2)](lucy-20261212-ops-duty-separation-spec.md)；[REQ-0262 v0.4 (S5)](lucy-20261212-system-contracts-decodenaming-spec.md)；L25-16 `agent_apply`／`token_issue` |
| 适用范围 | Agent 绑定与 Token 签发／续期／吊销的 MCP 面 |
| 输出位置 | docs/specs/lucy-20261203-ops-config-assistant-credentials-spec.md |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S4.1 |
| 状态 | S4.1｜开发授权已获得（v0.4）。已接入助手和凭据元数据受托只读工具及兼容别名。已验证单体文件模式普通助手受托启停、撤权和重启重放。受托绑定、私交、续期、吊销、分离写入与恢复已验证，CAC-11 前台复验待补。[分离及恢复](../qa/uat/suites/ops-config-assistant-credentials/runs/2026-12-27-credentials-wal/report.md)。[集成裁决](../reviews/2026-12-27-ops-s5-integration.md)。正式 UAT **BLOCKED** |
| 关联需求 | [REQ-0178](../backlog/entries/REQ-0178-ops-config-assistant-credentials.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261203-ops-config-assistant-credentials-plan.md) |
| 产品线 | [REQ-0182 Program](lucy-20261203-ops-full-config-assistant-program-spec.md) |
| 测试台 | [UAT-SUITE-OPS-CA-CREDENTIALS](../qa/uat/suites/ops-config-assistant-credentials/suite.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：配置助手经 MCP 管理 Agent 绑定／启停／个人行限制，以及 Token 签发／续期／吊销；门禁与首次写权转换与 REQ-0161／0170 一致。
- 本条出口：SC-01–SC-12（原义保留）及本轮 SC-13–SC-17；均为后续验收设计，本次不执行。
- 不在本条出口：登录账户（`lucy_ops_admin_apply`）；Role 字段编辑（C2）；Wiki／语义内容写。
- 上线关系：本条收口不表示可上线。仅当 C1a、C1b、C2、C3 各自功能合同收口且测试台均为 PASS，方可宣称完整配置助手就绪；C1b 仍阻塞时不得宣称，其他波不得替代。

## 1. 工具合同

### 1.1 `gov_agent_apply`（兼容别名 `ops_agent_apply`）与独立只读工具 `gov_agent_read`

| 项 | 合同 |
|---|---|
| 等价与改造锚点 | `/api/admin/agents`、详情绑定／启停／个人行限制（`main @ 2a8feae9` 代码锚点：`webui/server/admin/agents.ts`、`webui/server/admin/all-enabled-wide-package.ts`、`webui/server/admin/req0161-first-grant.ts`、`webui/server/proxy/agent-constraints.ts`、`webui/server/access-recovery.ts`）。S3 同步在 `tool-registry.ts` 与 `control-plane.ts` 登记规范写工具 `gov_agent_apply`（别名 `ops_agent_apply`，逐动作显式拆分 `actions: ["bind" | "toggle" | "constraints"]`）与独立只读工具 `gov_agent_read`（别名 `ops_agent_read`） |
| 窄绑定与个人行限制 Schema 边界 | 仅数据面窄包，且目标 Agent、候选完整角色集、显式动作均在明确委托上限内：持完整 `allow.ops` grant（含显式 `actions` 子集，缺 `actions` 一律 fail-closed）的配置助手可预演／提交；不能只凭 Ops 标签或工具可见性放行。**个人行限制现网边界**：现网 `User.constraints`（`agent-constraints.ts:134-179`）仅支持内联 v1 `predicates`、**不支持模板引用**。因此 v0.45.0 C3 冻结为：仅当委托显式允许且仅限于「委托白名单 `(connection, source, column, allowed_values_subset)` 内的等值／`IN` 收窄（或 S3 扩展 `template_ref` 后仅绑定白名单静态行策略模板展开的 v1 谓词）」时才可修改 `constraints`，严禁任意 SQL 谓词或放宽既有 `constraints` |
| 高危绑定、混合角色启停与内置保护 | 目标 Agent 完整已提交或候选角色集中**任一**角色涉及全启用表等价宽包（**强制使用 `rolesTouchAllEnabledWidePackage` `some` 语义，禁止沿用Wave-1 修复前 `agents.ts:2909-2915, 3450-3456` 的 `every` 语义导致 `[宽包, 窄包]` 混合角色绕过启停／删除门禁**）、控制面写授权、或 [REQ-0262 v0.4 (S5)](lucy-20261212-system-contracts-decodenaming-spec.md) §2.3 冻结内置高权／遥测角色及 `ROLE_TEMPLATES` 高权保留 ID（`system_catalog_explorer`/`lucy_admin`、`template_config_operator`/`lucy_config`、`system_usage_analyst`/`lucy_ops_reader`、`template_ops_observer`/`lucy_ops_probe_reader` 及含 `platform-telemetry`/`lucy-ops` 的角色，迁移窗内新旧双 ID 等价拦截）：本 MCP 工具一律拒绝，给所有者既有 WebUI 治理路径；站点 Admin 标签不产生高危 MCP 例外 |
| 校验 | 共同提交窗口；过渡期允许 data+ops 同 Agent；`allow.ops` 校验改造对齐 REQ-0177 §1.1 |

### 1.2 `gov_token_apply`（兼容别名 `lucy_ops_token_issue`）与独立只读工具 `gov_token_read`

| 项 | 合同 |
|---|---|
| 等价与改造锚点 | `/api/admin/tokens`、`/api/admin/agents/:userId/tokens`（代码锚点：`webui/server/admin/tokens.ts`、`webui/server/admin/token-expiry-policy.ts`、`webui/server/admin/token-display-hint.ts`、`webui/server/access-store/wal-operation-claims.ts`）。S3 同步登记规范写工具 `gov_token_apply`（对齐总纲 L344；兼容别名 `lucy_ops_token_issue`，在 `allow.ops` 中按显式 `actions: ["issue" | "renew" | "revoke"]` 逐动作分授，缺 `actions` 一律 fail-closed）与独立只读工具 `gov_token_read`（别名 `ops_token_read`，仅返回 `token_id`/`token_display_hint`/`expires_at`/`status`）。S3 须在 `tokens.ts:1171` 补齐 `revoke` 的 `dryRun` 预览能力以承接统一 `preview → commit` |
| 普通问数 Token 与 `renew` 语义冻结 | 对无控制面写、非宽包、非内置高权／遥测角色且在明确委托目标集内的 Agent：按逐动作 grant 签发／续期／吊销；不能因管理一名 Agent 就取得所有 Agent 凭据。**`renew` 语义冻结（对齐现网 `tokens.ts:1466-1716`）**：`renew` **仅严格延展 `expires_at` 元数据，绝不轮换密钥、绝不产生明文**；密钥轮换须走显式 `revoke` + 新 `idempotency_key` `issue` |
| 高危 Token | 目标完整角色集中任一角色涉控制面写、宽包或内置高权／遥测角色：本 MCP 工具返回 `OWNER_REQUIRED` 类拒绝、无明文；由所有者经既有 WebUI 凭据入口处理，不新增 Admin 专用 MCP 通道 |
| 明文单次交付、运行确认硬门与单轨幂等权威 | **强制运行确认门槛**：C3 `issue` 仅在**持久提交且 `runtimeAck === true` 均完成**后的首次私有响应交付一次明文（见 §7.4），**严禁沿用Wave-1 修复前 `tokens.ts:1001-1025, 1120-1155` 普通分支在未获 `runtimeAck` 时即返回明文的放宽逻辑**；服务端永不落盘明文。**单轨唯一幂等权威（防双库裂脑）**：Access WAL 模式下以 Access WAL 库 `idempotency_keys`（`wal-schema.ts:154-169`）为唯一幂等事实源（legacy 模式以共同提交内的 `ops_operations` 为唯一源，严禁双库并写）；确定性键映射固定为 `operation_id = deterministicUuidV8(instance_binding, "mcp:" + delegate_agent_id, "op.gov.token_apply", idempotency_key)`、`actor = "mcp:" + delegate_agent_id`、`request_digest = sha256(canonicalJson({ action, target_agent_id, normalized_candidate }))`（角色 ID 先按 `REQ-0262` §2.3 规范化）。同 `idempotency_key` 异 `(actor, request_digest)` 一律返回 `409 IDEMPOTENCY_CONFLICT`；同键同指纹重放仅返回脱敏回执（含 `token_id`、`token_display_hint` 与 `plaintext_already_delivered: true`），严禁回显或静默重生新密钥；调用方丢失明文时唯一恢复路径是显式 `revoke` 后使用新 `idempotency_key` 重新 `issue`。日志／UAT／仓库禁止落明文 |
| 首次写权 | 从无控制面写到可写：旧 Token 须已持久吊销后再授；扩权复核规则引用 REQ-0170 §3.4／[REQ-0161 §5.2／§5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界)（等价摘要不得替代该节完整不变量） |

## 2. 成功标准

| ID | 合同 |
|---|---|
| SC-01 | 授权可见 agent_apply／token_issue；无 grant 拒绝 |
| SC-02 | 窄包 Agent 绑定成交；复读一致 |
| SC-03 | 宽包／ops 绑定非 Admin 拒绝 |
| SC-04 | 普通问数 Token 签发后纯 MCP 可初始化；吊销后新旧会话均拒 |
| SC-05 | 高危 Token：非 Admin 拒绝且无明文 |
| SC-06 | **首次获写**（按 §5.2.1 通用谓词，Agent 完整授权集中无任何有效控制面写能力）：未先持久吊销旧 Token 则授予失败；失权重授（失去全部有效控制面写后再授）同按首次，先吊销后重签 |
| SC-07 | **已有写权扩权**（已有至少一项有效控制面写能力）：走所有者复核；原有效单钥合法调用且不重复整钥吊销；不得误标为首次 |
| SC-08 | 消费 REQ-0161 §5.2.1 三组：共享 Role 多 Agent、普通凭据先提交／授予先提交两顺序、失败／重启及同一恢复围栏；未确认写权不交付明文（对齐 [0161 §5.2／§5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界)） |
| SC-09 | WebUI Token／Agent 主路径回归 |
| SC-10 | 证据无明文 Token |
| SC-11 | 术语与翻译防御 |
| SC-12 | 完整配置助手宣称仅当产品线各波合同满足 |

## 3. 核心流程（伪代码）

```text
解析完整 grant／委托目标与动作 → 独立只读查询不得签发或写入
重读目标 Agent 完整角色集：高危绑定／凭据 → MCP 拒绝并转所有者既有 WebUI
普通窄包且在委托上限内 → 逐动作授权（issue／renew／revoke 不互相推导）
issue → 预演及提交时均核验私有接收人和通道，缺失则不创建凭证，转授权 WebUI 路径
preview → commit（plan_id／confirm_digest／idempotency_key，沿用 L25-16）
Token 写入：重读 ACL 共享窗口 → 按 §5.2.1 三组判定首次／扩权／失权重授
首次／失权重授：旧 Token 持久吊销后重签；扩权：所有者复核、原单钥仍可用
部分失败／重启：未确认写权与受影响概念写调用同一恢复围栏；已吊销不复活
```

**伪代码豁免（复用段）：** 共同提交窗口、§5.2.1 完整谓词与恢复围栏不重写算法，以 [REQ-0161 §5.2／§5.2.1](lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 为唯一权威；本条只定义 MCP 包装与 SC 消费口径。

## 4. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。不混用岗位名与画像。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数面：凭既有 Token 查数。报告面：未触碰 | 问数面：合法变更后仍可用。报告面：不变 | 问数面 ＝／报告面 ＝ | SC-04、SC-09 对照问数 | 范围外仍拒绝；WebUI 问数主路径回归 |
| P2 治理方 | 权限授权面：所有者绑定 Agent／签发／吊销 Token；语义口径面：未触碰 | 权限授权面：窄包可 MCP；高危仍 Admin、首次／扩权谓词不变。语义口径面：不变 | 权限授权面 ↑（窄）／高危 ＝；语义口径面 ＝ | SC-02–SC-08；0161 §5.2.1 | 所有者经既有 WebUI Admin 入口代签／复核（SC-07、SC-09） |
| P3 运维方 | 交付／升级／恢复路径：本波不改交付契约。运行观察面：既有 Admin API 审计 | 交付／升级／恢复路径不变（＝）。运行观察面：不另立审计 SC；若验 MCP 来源可区分，承接既有控制面审计合同／WebUI 访问日志口径（本条不宣称 ↑） | 交付路径 ＝；运行观察面 ＝ | 闭口「不在本条出口」审计独立化；SC-09 WebUI 回归 | 高危绑定仍 Admin（SC-03、SC-05） |
| P4 管理层 | 口径质量面／业务结果面：未触碰 | 不变 | 口径质量面 ＝；业务结果面 ＝ | 不改问数口径定义与报表聚合出口（`webui/server/semantic-layer.ts`） | — |

## 5. 导航 IA

不增删导航。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面；仅新增 MCP 工具包装既有 Admin API；SC-09 为既有 Token／Agent 页回归。
- 不改变：访问治理 Agent／Token 页的控件、布局与文案。

## 6. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md)。

New terms: None（「配置助手」「授权角色」「站点角色」沿用 §4.17；工具 ID、Agent id、错误码做翻译防御）。


## 7. v0.45.0／P1-A 文档优化合同

### 7.1 四类核心用户与 Before／After

依据 [MCP 总纲 v0.10-draft §1.3–1.5／§3](../design/design-2026-12-11-mcp-capability-architecture-spec.md)。本条仅凭证与 Agent 生命周期，不吞 C2 Role 编辑或所有者账户治理。

| 核心用户／场景 | Before：原设计差集 | After：可核对的承诺 |
|---|---|---|
| 数据部门 Ops 王五；OPS-02、STORY-04／05 | 普通问数 Token 与高危 Token 仅按 Admin/Ops 描述，委托目标和动作不清 | 对明确委托的普通窄包 Agent 分别授绑定／启停／issue／renew／revoke；不自动有全实例凭据管理权，SC-13／14 |
| Explorer 赵六；EXP-04、STORY-02／05 | 人员交接与凭据失效可能被混同为“用户不能问数” | 合法新凭据可初始化并完成原业务任务，旧身份撤权按合同拒绝；其他人的问数仍可用，SC-15 |
| 系统运维李四；STORY-01／06 | 安装巡检可能被误认为可签发任意 Token | 技术运维包不默认取得凭据明文或 Agent 绑定写；故障恢复不临时扩大权限，SC-14／17 |
| CIO 张三；CIO-03／04 | Admin 字样可能被当成专用高危 MCP 签发通道 | 控制面写／全启用表等高危绑定和凭据交所有者既有 WebUI；账户停用与 MCP 撤权分别核对，SC-14／15 |

### 7.2 最小委托、只读与凭据安全顺序

1. 独立只读工具 `gov_agent_read`（别名 `ops_agent_read`）与 `gov_token_read`（别名 `ops_token_read`）只返回获授 Agent 的脱敏绑定／启停／凭据元数据，不返回 Token 明文、完整 hash、不可见 Role／grant 或写确认；与各写动作分授。写工具规范名冻结为 `gov_agent_apply`（别名 `ops_agent_apply`）与 `gov_token_apply`（别名 `lucy_ops_token_issue`），在 `allow.ops` 中通过白名单 `actions` 字段逐动作授权。
2. 普通委托沿 [REQ-0177 §8.2.1](lucy-20261203-ops-config-assistant-access-governance-spec.md) 消费 [REQ-0251 v0.2 (S2)](lucy-20261212-ops-duty-separation-spec.md) 同一 `admins.yaml`／`duty_policy.mcp_delegations` 权威扩展及 Owner 创建／撤销动作，共享统一规范化 `duty_policy.digest`、乐观 CAS（`expected_generation` + `revision`）、`revoke`+`create` 变更口径及**零僵尸委托交集裁决**（仅经 0251 明确核验无已绑定 WebUI 账户时可省略 `subject_account_uid`，已有绑定则与现行 `duty_grants` 实时取交集，后续绑定变化使旧委托失效）。C3 只特化目标 Agent／可创建的规范 ID 范围、可绑定的完整 Role 集与个人行限制白名单收窄规则（见 §1.1）；issuer account_uid、显式 delegate_agent_id、可选 subject_account_uid、完整 capability/action/view、scope、有效期和 revision 沿同一 Schema，不另存第二份。不得从请求、同名账户或 `delegated_from` 推导委托，不能签超出目标合法授权的凭据；`issue`/`renew`/`revoke`/`bind`/`toggle`/`constraints` 分别验显式 `actions`，不能由一项推出其余项。每次同时满足受托 Agent 自身完整 `allow.ops` grant 与当前委托，缺任一则不写。
3. 预演及共同提交窗口内都重读目标 Agent **完整**已提交／候选角色集；任一角色涉高危宽包（`some` 语义，非 `every`）、控制面写、REQ-0262 内置高权／遥测角色（含双 ID 别名）或 `lucy-ops` 连接时，MCP 拒绝并给 Owner WebUI 下一步，即使调用者自称 Admin 也不放行。停用、删除等可等效吊销／恢复高危 Agent 的动作沿既有所有者门禁，不绕到普通生命周期接口。
4. 预演不创建凭据、不交明文；确认绑定目标、动作、候选角色／行限制、委托与授权版本（含补齐 `revoke` 预览）。提交先权威复核，再复用 0161 共同提交／恢复记录与 §1.2 冻结的单轨唯一幂等权威（WAL `idempotency_keys` 或 legacy `ops_operations`）及确定性键映射。仅在持久终态与 `runtimeAck === true` 均完成后，**首次 `issue` 私有成功响应**交付一次明文；`renew` 只延展 `expires_at` 不产生明文；回包丢失后的同键同指纹重放只回原脱敏回执（含 `token_id`、`token_display_hint` 与 `plaintext_already_delivered: true`）及下一步，同键异参返回 `409 IDEMPOTENCY_CONFLICT`，严禁回显／重生 Token。需要新凭据时须按既有合法 `revoke` ＋ 新 `idempotency_key` 重新 `issue` 处理，不用同幂等键制造第二把钥匙。
5. 首次获写／扩权／失权重授、共享 Role 多 Agent、两种并发顺序及失败／重启完全继承 0161 §5.2／§5.2.1；本优化不重写、不降格。账号、Agent、Token 是分别核对的撤权对象；停用 WebUI 账号不能叙事为已吊销所有 MCP Token，历史已交付数据也不能追回。

```text
read: authorize target projection -> sanitized metadata only
preview: load live delegation/complete target Roles -> classify ordinary vs high-risk (incl. REQ-0262 built-ins)
if high-risk or outside action/target ceiling: reject -> existing Owner WebUI
bind action+target+candidate+authority versions; for issue require verified recipient and private endpoint; no credential in preview
commit in existing shared window: re-read all (CAS + zero-zombie intersection) -> apply 0161 transition/recovery ordering
if not durable/runtime-confirmed: no credential plaintext; return truthful recovery state
issue: recheck live authority, bound recipient and private endpoint immediately before delivery
if recheck fails: withhold plaintext, record non-delivery and require revocation before replacement
else: deliver once only to the verified private endpoint
ordinary response and replay: sanitized receipt only; never resend
verify revoked old identity rejected and independent legitimate consumer still succeeds
```

#### 7.2.1 Owner 准备委托与 C3 消费边界

Owner 经 REQ-0177 §8.2.1 定义的固定账户管理路由创建／撤销委托，使用 REQ-0251 v0.2 的可信 registry route/action 治理支路（受最小权白名单约束）、原 Owner 认证及同文件代次／统一 `digest` CAS／安全写网关；空 duty 的合法 Owner 不被普通职责门禁锁住，请求字段与 MCP 调用不能选择这条支路。委托不会自动创建人／Agent 绑定或 Token，经 0251 确认 Explorer 无绑定时 `subject_account_uid` 可缺省。C3 的 scope 必须明确目标 Agent、候选**完整** Role 集、个人行限制白名单收窄范围（见 §1.1，不以不存在的参数化模板假设跳过校验）；不能以获准一个 Role 推出可拼接任意其他 Role。Owner 确认委托持久化及运行终态后，显式受托且已获完整 `allow.ops` grant（含显式 `actions`）的 Agent 才能管理获授普通目标；撤销或收窄基础 `duty_grants` 使旧计划失效，但不等于吊销该 Agent 全部业务 Token。

#### 7.2.2 原 SC-06–08 的高危正向入口

保留三组写权转换的原判据，明确验证入口，不能为通过旧 SC 增加高危 MCP 后门：

| 原验收 | 正向执行入口及证据 | 同窗 MCP 负控 |
|---|---|---|
| SC-06 首次获写／失权重授 | 真实 Owner 通过既有 WebUI 的 Role／Agent／Token 高危治理入口，按 0161 共同提交先持久吊销旧 Token、确认写权并显式重签；新凭据按原授权验活 | C3 MCP 不得授予控制面写／宽包或替高危目标签发，既有／新会话也无 Admin 例外 |
| SC-07 已有写权扩权 | Owner 通过同一既有 WebUI 高危入口复核，原有效单钥继续合法且不重复整钥吊销 | MCP 高危操作仍拒绝，不能借“扩权而非首次”放行 |
| SC-08 共享 Role／两种并发／失败重启 | Owner WebUI 写入与普通 MCP 读／写对照并发，沿 0161 同一恢复围栏保存原判据和终态；未确认写权不交付明文 | 高危 C3 调用全程为拒绝负控，普通委托内目标独立完成合法生命周期操作 |

因此 C3 MCP 正向只管理委托内的普通窄包目标；高危正向是既有 Owner WebUI 的兼容回归，不由普通受托 Agent 执行。后续必须前台浏览器计时与 API 分列，并以原身份纯 MCP 验活；本次不执行。

### 7.3 SC 增量与后续验证设计（本次不执行）

| ID | 可打假的判据 |
|---|---|
| SC-13 | Owner 通过 0177 §8.2.1／0251 单源可信入口创建委托，显式受托 Agent 同时具完整 ops grant 后，普通目标正向预演／提交成交；无站点账户的 Explorer 不因缺 subject_account_uid 被拒。仅元数据读不能签发／吊销，issue 不推导其他动作；无委托、无 ops grant、基础 `duty_grants` 撤回后的僵尸委托或目标 A 委托管理 B 均拒绝 |
| SC-14 | 目标完整角色集含宽包、控制面写或 REQ-0262 内置高权／遥测角色（含双 ID 别名）时，各高危等效绑定／启停／删除／凭据操作由 MCP 拒绝、无明文／写入；给合法 Owner WebUI 下一步并证明该既有路径可用；Ops/Admin 标签不能成为 MCP 例外 |
| SC-15 | 交接场景分别核对账户与 MCP 凭据；吊销后旧身份既有／新调用按原合同拒绝，合法新身份可初始化并完成原范围任务，其他人同窗仍可用；不声称追回已交付数据 |
| SC-16 | 撤委托／目标扩为高危发生在预演后时提交拒绝；真实进程持久化／运行确认／重启和回包丢失故障不提前交明文；同键重放仅回 `plaintext_already_delivered: true` 脱敏回执、不重生／回显 Token，同键异参拒绝；显式 revoke 后新键重新 issue 按原协议成交 |
| SC-17 | 同人兼岗／分人、Explorer 额外授权与单钥共存均沿实际 grant；系统运维包不默认签凭据。SC-06–08 的首次／扩权／失权重授、完整写权全集、共享 Role 与恢复围栏按 §7.2.2 的 Owner WebUI 正向＋高危 MCP 负控证明，不增加高危 MCP 例外 |

最低充分档 **lean**，复用既有卷；专属普通窄包、宽包／控制面写、读者与委托管理者及两种并发顺序夹具。水位只引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)；不重灌数据。后续先 Day-0 新凭据合法问数、旧凭据撤权和一次故障恢复，再补全矩阵；SC-09 的 Agent／Token 既有页回归须真实前台浏览器＋即时计时，与 API 分列。证据全程无明文，实际签发／吊销和 UAT 本次均禁止执行，测试台仍 NOT RUN。

### 7.4 2026-12-27 评估补遗 · 私有领取与人员交接（F01、F02、F04、F07）

**签发前**　受托操作人、目标 Agent 和最终使用者分列。按 [0177 §8.4](lucy-20261203-ops-config-assistant-access-governance-spec.md) 从 0251 复核关联、委托和动作，不另建映射。仅明确核验无绑定时允许纯 MCP 受托人省略站点 UID。关系未知、失效或后续改绑时旧委托不可用。签发操作另须有经核验的目标接收人和只向该人交付的私有接收端。预演摘要绑定接收人、私有通道、对象与授权版本，提交前复核。§1.2 的签发候选摘要纳入接收人及私有通道绑定标识，同键更换接收人或通道即冲突。任何一项无法证明均不创建凭证，交有权人员按 [WebUI 签发成功页](lucy-20261214-token-mcp-config-download-spec.md) 通过企业安全渠道交接。

**首次私有交付**　§1.2 的首次私有响应限可信宿主隔离于模型、普通工具结果和会话历史的本地私有接收端。宿主须在发送前复核接收人与授权，不能将可领取明文或等效凭证交给代办人、模型、日志、遥测或普通回执。持久化后至发送前如已撤权、接收人或通道变化，禁止交付，标明“已创建，未交付”，通知有权人员按下文吊销后再办理，不得凭先前确认继续发送。不具备该能力的宿主不得开启 MCP 签发。此为启用前的设计约束，尚无正式接收端验收证据。

| 使用者看到的状态 | 所需证据与下一步 |
|---|---|
| 已创建，接收未确认 | 持久化与运行确认均完成。仅显示脱敏标识和原操作状态。重放的 `plaintext_already_delivered: true` 仅表示不可再次取明文，不能证明本人已收到 |
| 已交付，待验证 | 有与本次操作及指定接收人匹配的私有领取确认或由接收人独立核验的交接记录。由接收人用自己的客户端发起原范围问题 |
| 接入已验证 | 新身份初始化和真实问题核对均成功，越界请求仍拒绝。仅有本人领取记录或工具可见性不足以结案 |

**失败与离职**　回包丢失先查同一操作的脱敏结果，终态未知不重复签发。确认无法领取时由有吊销权者显式吊销并确认旧凭证失效后才可新键重签。转岗和离职逐项清点登录账户、职责、委托、共享角色、Agent 与各 Token，保留未完成项和责任人。验证撤销委托不误撤独立业务读取，离职后旧会话与新调用均按撤权失效，接任者独立接入，其他人继续问数。见 SC-04、SC-10、SC-13–17。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.4 | 2026-12-25 | 按二轮源码级独立审阅（`main @ 2a8feae9`）闭合 4 项 Major：① 冻结独立只读工具（`gov_agent_read`/`gov_token_read`）、写工具规范名（`gov_agent_apply`/`gov_token_apply`）及 `allow.ops[].actions` 显式逐动作授权与 `renew` 纯元数据延展语义；② 对齐 `agent-constraints.ts:134-179` 现实，冻结个人行限制白名单收窄规则（消除不支持模板引用的 Schema 偏差）；③ 冻结单轨唯一幂等权威（WAL `idempotency_keys` / legacy `ops_operations`）与确定性 UUIDv8 映射、`409 IDEMPOTENCY_CONFLICT` 及角色 ID 先规范化再哈希；④ 强制 S3 封堵 3 处现网安全盲区（普通 Token 强制 `runtimeAck === true` 才交明文、混合角色启停/删除切 `some` 语义、补齐 `revoke` `dryRun` 预览）；二轮独立终审裁决 READY 并维持 **S2 终稿确权**（未获 S3 开发授权） |
| v0.3 | 2026-12-25 | 补齐头部「架构对齐」字段；对齐 REQ-0251 v0.2 (S2) 与 REQ-0262 v0.4 (S2)；明确回包丢失重放 `plaintext_already_delivered` 脱敏边界；经一轮独立终审推进至 S2 |
| v0.2-draft | 2026-12-12 | v0.45.0／P1-A：按总纲 v0.4 优化职责、Before／After、精确授权及主路径／恢复验收设计；仅文档授权，阶段 S0、UAT NOT RUN，不实施、不执行 UAT |
| v0.1-draft | 2026-12-03 | 初稿供评审；暂不开发。Batch 3：首次写权／SC-08 钉 0161 §5.2.1 |
