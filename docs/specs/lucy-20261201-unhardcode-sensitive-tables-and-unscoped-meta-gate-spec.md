# 去除敏感表硬编码与全域元数据门禁重构 Spec（阶段一）

| 元数据 | 内容 |
|---|---|
| 文档名称 | 去除敏感表硬编码与全域元数据门禁重构 Spec（阶段一） |
| 文档类型 / 版本 | Spec（架构重构与客户现场适配）／**v1.3**（功能合同收口） |
| 日期 / 目标版本 | 2026-12-01／产品线 `0.35.0`（`lucy-v0.35`） |
| 功能编号 / 优先级 | **REQ-0142**／**P0** |
| 阶段 | S5.func |
| 状态 | S5.func｜**功能合同已收口**（2026-12-01，[收口记录](../reviews/2026-12-01-req0142-s5-closure-record.md)）。UAT 套件 PASS。≠ 可上线 |
| 授权边界 | **功能合同已收口**（2026-12-01）。≠ 可上线 |
| 需求 / 验收 | [常青需求池 REQ-0142](../backlog/README.md) · [条目正文](../backlog/entries/REQ-0142-unhardcode-sensitive-tables-and-unscoped-meta-gate.md) · 验收 SC-01–SC-13 · [收口](../reviews/2026-12-01-req0142-s5-closure-record.md) |
| 撰写人 / 委托人 | Claude（据 Codex 起草的 v0.1 修订）／xingchen |
| 基于材料 | v0.1 草案；2026-12-01 对抗性审批；委托人 v0.2 审阅意见（B1–B5／M1–M3，已对照现网代码复核）与 v0.3 复审通过；`webui/server/` 代码核对（acl.ts、mcp-proxy.ts、audit-*.ts、risk-review.ts、governance-observability.ts、access-governance-gate.ts、role-templates.ts、roles.ts） |
| 关联 Spec | `webui/docs/07-mcp-auth-proxy-spec.md`、`webui/docs/98-access-control-p0-runtime-spec.md`、`docs/specs/lucy-20261125-mcp-client-compat-and-sensitive-meta-visibility-spec.md`（P1-88 / REQ-030-109） |
| 实施主体 | Lucy 服务端（`webui/server/proxy/`、`webui/server/admin/`、`webui/server/access-governance-gate.ts`）；不修改 KTX 上游源码 |
| 输出位置 | `docs/specs/lucy-20261201-unhardcode-sensitive-tables-and-unscoped-meta-gate-spec.md` |

---

## 0. 本期目标（北极星）

本期只做三件事，所有条款与验收都服务于它们：

1. **解除硬编码**：运行时代码、治理链路、对外文案中不再出现内部 POC / KX 演示库的表前缀、连接名与代号。
2. **取消对问数用户的异常拦截**：客户现场的合法问数用户（含纯 MCP）走 `lucy_catalog → lucy_read_source → lucy_query` 主路径，不因全域元数据工具的门禁被拦、被误导。
3. **取消让人困惑的提示**：拒绝提示中性、可读、可自救；机器码不外露为唯一信息。

遵循仓库第一性原理「主路径可用性优先」：验收须同时覆盖「约束生效」与「合法用户仍可用」。

### 本期与后续的分界

- **本期（阶段一）**：清理硬编码 + 中性化 + 解除全域元数据工具死锁。放行条件**不得比现状更宽**。
- **后续（阶段二，另立 Spec）**：资产敏感度分级元数据（客户自定义，WebUI 标注）与工具作用域分类（Scoped / Unscoped 显式字段）。本期不交付这两个不变量的完整形态，标题与承诺不得写成已完成。
- **前向标注（不重开本条）**：[REQ-0147](lucy-20261201-ordinary-query-metadata-path-spec.md) v1.0 另立「未过全库清单的身份隐藏并拒绝 `entity_details`／`sl_validate`」，角色已授予时点了表名也同样拒绝。本条「不改变是否拦截」在 REQ-0147 收口前仍然有效；收口后只不再约束这两个工具对未过门禁身份的可见性与直调。§3.3 第 5 点「`explicit_table_required` 附既有可用来源」不在其取代范围内。本条已 PASS 的跑次不改写。阶段二不承载这件事。

---

## 闭口层级

- 层级：功能合同
- 本条承诺：移除服务端运行时及治理链路中对 `dataforai.kx_`、`poc-mysql-aliyun`、`sensitive_metadata_forbidden:kx` 的硬编码；全域元数据工具（`dictionary_search`、`discover_data`）可见性与调用门禁改为「覆盖实例全部已启用表」（Full-Inventory Parity，附 §3.2 收紧底线）；拒绝码与提示中性化并同步全部消费方；目录示例动态生成；既有依赖隐式默认前缀的实例升级后保护不变（§3.4）。
- 本条出口：SC-01 至 SC-13 的自动化验证、`tsc --noEmit` 零错误、空白客户实例（无任何 `dataforai.kx_` 配置）验收通过。
- 不在本条出口：资产敏感度图形化标注（阶段二）；Scoped / Unscoped 工具显式分类字段（阶段二）；自建 Role-Scoped 字典检索工具（长期）；上游透传结果的后置过滤（OQ-4）；`tools/list_changed` 通知（OQ-5）。
- 上线关系：本条收口不表示可上线。

---

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- 机器拒绝码新增中性枚举 `unscoped_metadata_requires_full_inventory`（替代 `sensitive_metadata_forbidden:kx`），表示全域透传元数据工具要求调用方具备实例全量已启用表权限；不新增 WebUI 界面主术语。
- 面向用户的可读文案须遵守术语标准，不暴露内部代号与物理表名（见 SC-08）。

---

## 交互合同豁免

- 原因：本 Spec 仅重构 MCP Proxy 运行时权限判定、拒绝提示、目录示例及服务端治理/风控判定口径，不改变用户可见 WebUI 表面。
- 不改变：WebUI 既有页面、导航架构、路由、表单、按钮及现有组件（OQ-2 已决纳入本期：角色列表**仅过滤展示内容**，不改页面结构、路由、表单、按钮；见 §3.6）。

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | **问数面**：客户现场无 `dataforai.kx_` 表时，全域元数据工具永远不可用；被拒时收到含内部代号的机器码；`lucy_catalog` 示例在部分场景返回硬编码 POC 表结构。**报告面**：未触碰 | **问数面**：受限角色在 `tools/list` 看不到全域工具，正常问数流程零拒绝；全覆盖角色可用；万一被调用，收到可读提示并指向 `lucy_catalog`；示例基于可见 source 动态生成。**报告面**：不变 | P1·问数面 ↑／P1·报告面 ＝ | SC-01、SC-02、SC-04、SC-07、SC-08 | — |
| P2 治理方 | **权限授权面**：`access.yaml` 配置 `sensitive_table_prefixes: []` 仍被代码强行并入 `dataforai.kx_`；审批门禁与风险巡检只识别 `kx_` 表。**语义口径面**：未触碰 | **权限授权面**：敏感前缀完全尊重客户配置；门禁与风控统一读配置。既有依赖隐式默认的实例升级后保护不变；迁移失败时有明确告警与人工补回指引（§3.4）。**语义口径面**：不变 | P2·权限授权面 ↑／P2·语义口径面 ＝ | SC-03、SC-05、SC-09 | — |
| P3 运维方 | **运行观察面**：审计与拒绝报错出现与客户环境无关的 `sensitive_metadata_forbidden:kx`。**交付运维面**：未触碰 | **运行观察面**：审计输出中性码；原因类别（权限拒绝）不变，历史统计不断档。**交付运维面**：新增一次性幂等升级步骤，不改变出包流程 | P3·运行观察面 ↑／P3·交付运维面 ＝ | SC-02、SC-06、SC-09 | — |
| P4 管理层 | 敏感资产统计受内部默认前缀干扰 | 概览与巡检仅统计客户实际配置的敏感资产 | ↑ | SC-03、SC-05（行为断言，非仅 grep） | — |

---

## 1. 背景与已核实事实

经代码扫描确认，当前服务端运行时存在以下内部 POC / KX 硬编码，以及对旧拒绝码的前缀匹配消费方：

### 1.1 硬编码点

| 问题类别 | 代码锚点 | 现状行为与缺陷 |
|---|---|---|
| 默认敏感前缀强行并入 | `webui/server/proxy/acl.ts:210`、`227-242` | `DEFAULT_SENSITIVE_TABLE_PREFIXES = ["dataforai.kx_"]` 经 `mergedConfigList` 恒定并入，客户无法通过 `access.yaml` 清除 |
| 全域元数据工具死锁与硬编码拒绝码 | `acl.ts:793-796`、`2726-2731`、`3765-3766`、`3818-3819`、`3824-3825` | `hasExplicitAccessToAllSensitiveTables` 在无匹配敏感表时 `required.length > 0` 恒为 `false`，全域工具对所有角色不可见且被拒；拒绝码写死 `sensitive_metadata_forbidden:kx` |
| 目录示例硬编码 | `acl.ts:2271-2311` | `lucyCatalog` / `kxCatalog` 写死 `poc-mysql-aliyun` / `poc_ad_revenue_daily` / `kx_` 示例，且示例仍含已被禁用的 `sl_query` |
| 治理与风控独立硬编码 | `access-governance-gate.ts:163-176`、`admin/risk-review.ts:280,403,908`、`admin/governance-observability.ts:84` | 分别写死 6 张 `kx_*` 表、`dataforai.kx_`、`["dataforai.kx_","finance","salary"]`，与运行时配置脱节 |
| 角色模板含 POC 连接 | `admin/role-templates.ts:73-103`、`admin/roles.ts:1088-1098` | `lucy_r1_exact_readonly`（`poc-mysql-aliyun`）、`kx_readonly`（`dataforai`）在 `includeTemplates` 时进入角色列表，客户可见（见 OQ-2） |

### 1.2 旧拒绝码的消费方（v0.1 漏列，改码必须同步）

| 位置 | 作用 | 改码风险 |
|---|---|---|
| `proxy/mcp-proxy.ts:6080` `isSensitiveMetadataDenial = reason.startsWith("sensitive_metadata_forbidden")` | P1-88 紧凑逃生引导（lead 文案、`nextTools`、B15 兜底）的触发条件 | **不同步则引导失效，用户只看到裸码，困惑加重** |
| `proxy/question-experience.ts:204、1502-1504` | 失败维度归类为「权限拒绝」 | 归类漂移 |
| `proxy/audit-trace-span.ts:198` | 审计 span 权限拒绝识别 | 统计断档 |
| `proxy/audit-classification.ts:461、558` | 审计分类 | 统计断档 |
| `eval/security-candidates.ts:62` | 安全评测候选正则 | 评测漏识别 |
| `proxy/acl.ts:87` | 原因枚举注释 | 文档漂移 |

---

## 2. Non-Goals

- 不修改 KTX 上游源码及 `/mcp/skills` 既有安全策略。
- 不引入 WebUI 资产敏感度标记表单；客户现阶段通过 `access.yaml` 的 `defaults.sensitive_table_prefixes` 声明敏感前缀。
- 不交付 Scoped / Unscoped 工具显式分类字段；本期沿用 `defaults.sensitive_metadata_tools` 配置名单。
- 不放宽 `AbsoluteDeny`、`raw_query_forbidden`、Row Policy、Field Exposure 的既有安全边界。
- 不评估或改造上游透传结果的后置过滤（OQ-4）。

---

## 3. 需求摘要

### 3.1 去除敏感前缀与核心表的代码级硬编码（P0）

1. **ACL 默认前缀清空**：移除 `DEFAULT_SENSITIVE_TABLE_PREFIXES`。`aclPolicy()` 读取 `defaults.sensitive_table_prefixes`，未配置时为空数组。
2. **敏感表显式授权规则保留**：`sensitiveTablePrefixes` 非空且存在匹配物理表时，继续「敏感表须显式逐表授权、不认 `*`」（`explicit_table_required:<table>`）；为空时不触发。
3. **治理与风控统一数据源**：
   - `access-governance-gate.ts` 删除 `DEFAULT_CORE_SENSITIVE_SOURCES` 与硬编码默认前缀，由调用方传入实例的 `defaults.sensitive_table_prefixes`。**实施前须盘点该导出常量的全部引用方**（含测试）；传入为空时的行为明确为「不触发敏感资产门禁」，并有测试。
   - `risk-review.ts`、`governance-observability.ts` 移除 `dataforai.kx_`、`finance`、`salary`，统一读配置。
   - **行为变化须显式记录**：`finance` / `salary` 不再作为隐式敏感词；需要保护的客户须自行配置前缀。

### 3.2 全域元数据工具门禁：解除死锁，同时不得放宽（P0）

**适用范围**：`policy.sensitiveMetadataTools`（默认 `dictionary_search`、`discover_data`），以及未指定具体表时的 `entity_details` / `sl_validate`。

**放行条件（须同时满足，`tools/list` 可见性与 `tools/call` 执行门禁统一，且两处调用同一判定函数，禁止可见性分叉）**：

1. `runtime.sourceMap` 存在，且实例内至少有 1 张已启用表。
2. **连接范围全覆盖（排除运维问数连接）**：角色的连接范围覆盖「实例全部已启用连接」，其中 **`lucy-ops`（`OPS_EVIDENCE_CONNECTION_ID`）不计入分母**。依据 Spec 149 §6：`lucy_admin` 的 `catalog_bound` 通配编译时刻意剔除 `lucy-ops`（`acl.ts:1256-1262`、`1287-1291`），运维问数连接与普通数据面正交；若计入，启用了 `lucy-ops` 的实例里 `lucy_admin` 自己也会被锁死。`tables: ["*"]` 不豁免本条。
   - **OQ-9 已决（2026-12-01，委托人选 (a)）**：核实上游 KTX 索引**包含** `lucy-ops`（运行实例内 `ktx sl ops_calls` 返回 `lucy-ops` 的 source）。本期决策：分母**排除** `lucy-ops`，`lucy_admin` 可用。已知并接受的后果：全覆盖角色经全域工具可能检索到运维连接的 schema 元数据，与现网 `T-FULL` 行为一致，**不是本期新增暴露**；对 `lucy-ops` 的结果级后置过滤纳入阶段二（OQ-4）。本 Spec 不得声称全域工具已不触及运维元数据。
3. **表范围全覆盖**：角色授权覆盖实例全部已启用表（`lucy-ops` 的表同样不计入分母），通配或逐表均可。
4. **敏感表显式**：若配置了敏感前缀且 `sourceMap` 内有匹配表，这些表须被显式逐表授权。
5. **最终行权限无限制**：判定依据是**最终行权限 `finalRowsBySource`**（`acl.ts:856`、`1851`、`3902`），而不是单一 `capability.rowGrant`。`finalRowsBySource` 同时包含 Role Row Policy 与 Spec 100 Agent Constraints（可把 Role 原本的 all 收紧为 scoped）；任一已授权来源最终非「不限制」即不放行。
6. **实例级字段暴露无裁剪且台账就绪**：与现网 `field-exposure.ts` 对 `dictionary_search` / `discover_data` 的 `INSTANCE_WIDE` 判定对齐——`admissionMode === "OPEN"` 且 `!snapshotHasAnyTrimmedOrExpectedFault(exposureSnapshot)`。Lucy 字段暴露是实例/表级（source-level），**不存在「角色级字段暴露」**，本 Spec 不引入该概念。该检查须**同时**写入 `allowedToolNames()`（可见性）与 `authorizeAndRewrite()`（调用），避免 `tools/list` 放行而 `tools/call` 被 `field_exposure_unavailable` 拦截。

> 第 2、5、6 条是相对 v0.1 的收紧底线，只影响全域透传工具，不影响问数主路径。

**热路径零 I/O（Spec 98 §8.2）**：判定所需的「实例已启用表集合」不得在热路径读 `ktx.yaml`。现网 `EffectivePolicySnapshot` 仅存 `enabledTablesDigest`（`acl.ts:2769`），无集合本体。实施须把 `enabledByConnection`（或预计算的 `enabledSourceKeys`，已排除 `lucy-ops`）随 `commitEffectivePolicyUnlocked()` 与快照水合路径一并钉入 `EffectivePolicySnapshot`；热路径只读内存快照。digest 变化即快照重算，与既有失效机制一致。

**取代 P1-88 的条款（OQ-10 已决）**：`docs/specs/lucy-20261125-mcp-client-compat-and-sensitive-meta-visibility-spec.md`（P1-88／REQ-030-109）SC-01 及 UAT `MCCC-01 Case B` 规定的「`sensitiveTables` 为空（空匹配）时一律隐藏全域元数据工具」，**自本 Spec 实施收口之日起被取代**，改为「满足 §3.2 全部放行条件即放行」。P1-88 其余合同**保持有效**：部分授权角色隐藏、被拒时的逃生引导、`nextTools` 身份过滤、B15 零来源兜底。测试台同步见 §7。

**`sourceMap` 为空或编译失败**（OQ-3 已闭合）：`runtime.sourceMap` 为非可选类型，装载失败回落为空状态；现网此时已是拒绝，新口径同为拒绝，无行为变化，可见性与调用门禁同口径。

**`sl_validate` / `entity_details` 无指定表分支**：保持现有「须全覆盖」语义，仅替换判定函数与拒绝码，不改变是否拦截。

### 3.3 拒绝码与提示：中性、可读、可自救（P0）

1. 统一返回 `unscoped_metadata_requires_full_inventory`，替代 `sensitive_metadata_forbidden:kx`。
2. **同步 §1.2 全部消费方**：以统一的谓词识别「全域元数据拒绝」（同时识别新码与历史 `sensitive_metadata_forbidden*`），各消费方改为调用同一谓词，不再各写各的前缀匹配。原因**类别**（权限拒绝）保持不变，历史审计统计不断档。
3. **用户可读文案**（`buildDenialRepairPayload`）：
   - 文案说明：全局元数据搜索当前不可用，**不影响**已授权数据源查询。
   - 指引：按 `allowedToolNames` 过滤后推荐 `lucy_catalog → lucy_read_source → lucy_query`；零可用来源走 B15 事实性兜底。
   - 不得出现内部代号（`kx`）、不得只有机器码。
4. **优先隐藏而非拒绝**：不满足放行条件的角色，`tools/list` 不返回全域工具，模型因此不会调用；拒绝仅作为绕过 `tools/list` 直调时的兜底。
5. **`explicit_table_required:<table>` 可读化（OQ-6 已决）**：面向用户的文案改为「该资产需管理员逐表授权」并附既有可用来源建议；**不回显 source 别名背后的物理表名**；机器码继续落审计，**拦截逻辑不变**。

### 3.4 既有实例升级：隐式默认前缀不静默失效（P0）

背景：清空代码默认值后，依赖隐式 `dataforai.kx_` 的既有实例，其核心财务表会失去「须显式授权」保护。

1. 新增一次性、幂等的升级步骤：当且仅当 `access.yaml` 的 `defaults` **未声明** `sensitive_table_prefixes`，**且**当前 `sourceMap` 存在以 `dataforai.kx_` 开头的物理表时，将该前缀显式写入 `access.yaml`。
2. 无该前缀表的客户实例（目标场景）**不写入任何内容**。
3. 升级步骤为运行时迁移而非产品逻辑；其字面量位于升级脚本与 demo 模板，列入 SC-05 豁免清单。
4. 迁移失败：代码中已无隐式默认，无「原默认」可回退。须**记录明确告警**，并由升级流程输出人工指引（在 `access.yaml` 补回 `defaults.sensitive_table_prefixes: ["dataforai.kx_"]`），**不得静默吞错**；不阻断启动。
5. 平滑升级（保留 volume）与从零 seed 两种路径均须覆盖。

### 3.5 目录查询示例动态化（P0）

- `lucyCatalog()` 与 `kxCatalog()` 移除写死的 `poc-mysql-aliyun` / `poc_ad_revenue_daily` / `kx_fact_financial_amount` 分支。
- 区分两条路径（Spec P1-75 握手 1 秒预算：`initialize` 调用 `lucyCatalog(identity, { enrichDescriptions: false })`，`acl.ts:2195`、`2251`；`finalSources` 四元组本身不含 measure / dimension）：
  - **快路径**（`enrichDescriptions === false`，或未取到真实 measure）：**不新增任何磁盘 I/O**，直接输出 `lucy_read_source` 引导，不拼 `lucy_query` 示例。
  - **完整路径**（`enrichDescriptions !== false` 且已有元数据可用）：基于当前身份可见 source，使用该 source 真实存在的 measure / dimension 拼装合法 `lucy_query` JSON 示例。
- 两条路径共同规则：选取规则确定（按 `connectionId`、`sourceName` 稳定排序）；排除命中敏感前缀的 source；严禁出现 `sl_query`；示例经 `rewriteCatalogExamplesForExposure()` 做字段暴露过滤。

### 3.6 角色模板列表去除不适用的演示模板（P1，OQ-2 已决）

- `roleListEntries(config, includeTemplates)`（`admin/roles.ts:1087-1098`）展示 template 条目时，**只展示其引用的全部连接在当前实例 `ktx.yaml` 中存在的模板**；`lucy_admin`、`lucy_ops_reader` 等不依赖演示连接的模板不受影响。
- 模板定义（`role-templates.ts`）与验收脚本保持不动；模板迁移至 dev/demo fixture 仍为 P2。
- 仅过滤展示内容，不改 WebUI 路由、结构、表单与按钮。该改动触及 WebUI 角色列表用户可见面，验证须按仓库「浏览器＋计时」约束走真实浏览器（SC-13）。
- 已有同名 YAML 角色不受影响（YAML 条目照常展示）。

---

## 4. 核心流程（伪代码）

```text
// 1. 全覆盖判定（webui/server/proxy/acl.ts）；仅读 EffectivePolicySnapshot 内存快照，热路径零 I/O
function hasFullInventoryAccess(identity, snapshot):
  if snapshot.sourceMap.forward.isEmpty or snapshot.sourceMap.compileError: return false   // 非可选类型；空/编译失败即拒绝（OQ-3）
  enabled = snapshot.enabledSourceKeys            // 已排除 lucy-ops，随 commitEffectivePolicyUnlocked 钉入
  if enabled.length == 0: return false

  // 连接范围：通配表也不豁免；lucy-ops 不计入分母
  if !coversAllConnections(identity.permissions.connections, enabled): return false

  // 敏感表须显式逐表授权（不认 "*"）
  if snapshot.sensitivePrefixes.length > 0:
    required = sensitiveTables(snapshot.sourceMap, snapshot.sensitivePrefixes)
    if !required.every(t => identity.permissions.tables.includes(t)): return false

  // 最终行权限（含 Role Row Policy 与 Agent Constraints）
  if any(identity.permissions.finalRowsBySource, g => g != UNRESTRICTED): return false

  // 实例级字段暴露：与 field-exposure.ts INSTANCE_WIDE 判定一致
  if exposureSnapshot.admissionMode != "OPEN"
     or snapshotHasAnyTrimmedOrExpectedFault(exposureSnapshot): return false

  if identity.permissions.tables.includes("*"): return true
  granted = set(identity.permissions.sources.map(s => s.connectionId + "\0" + s.physicalTable))
  return enabled.every(k => granted.has(k))

// 2. 可见性与调用门禁同口径
if policy.sensitiveMetadataTools.has(tool):
  if !hasFullInventoryAccess(...):
    tools/list : 不返回该工具
    tools/call : deny("unscoped_metadata_requires_full_inventory")

// 2b. allowedToolNames() 与 authorizeAndRewrite() 必须调用同一个 hasFullInventoryAccess

// 3. 统一谓词（消费方共用）
function isUnscopedMetadataDenial(reason):
  return reason == "unscoped_metadata_requires_full_inventory"
      or reason.startsWith("sensitive_metadata_forbidden")   // 历史流水兼容
```

---

## 5. 验收（SC）

每条同时给出「约束生效」与「合法用户仍可用」两面。

| ID | 合同 | 测试 / 证据锚点 |
|---|---|---|
| SC-01 | 空白客户实例（无 `sensitive_table_prefixes`、无 `dataforai.kx_` 表）：全表全连接（`lucy-ops` 不计入）、最终行权限无限制、实例字段暴露无裁剪且台账就绪的角色（含启用了 `lucy-ops` 的实例中的 `lucy_admin`），`tools/list` 可见且 `tools/call` 放行全域元数据工具；仅有部分表的角色不可见且直调被拒 | `kx-acl.test.ts`、`mcp-proxy-acl.test.ts` |
| SC-02 | 拒绝时返回 `unscoped_metadata_requires_full_inventory`，载荷 `nextTools` 经 `allowedToolNames` 过滤，`access_log.decision_reason` 准确落盘；P1-88 逃生引导**仍被触发**（锚点含 `mcp-proxy.ts` 的 `isSensitiveMetadataDenial` 一带） | `mcp-proxy-acl.test.ts`、`denial-repair-hint.test.ts` |
| SC-03 | 配置自定义前缀（如 `["finance.hr_"]`）时，`explicit_table_required` 门禁、`access-governance-gate.ts`、`risk-review.ts`、`governance-observability.ts` 均按该配置触发；配置为空时均不触发（行为断言） | `kx-acl.test.ts`、`access-governance-gate.test.ts`、`admin-governance-observability.test.ts` |
| SC-04 | `lucyCatalog()` 在任意客户连接与表名下动态生成基于可见 source 的 `lucy_query` 示例，输出稳定（同输入同输出），不含 `poc-mysql-aliyun`、`kx_`、`sl_query`；无可用 measure 时降级为 `lucy_read_source` 引导 | `kx-acl.test.ts`、`mcp-proxy-smoke.test.ts` |
| SC-05 | 静态扫描运行时代码、seed、模板、`scripts/` 中 `dataforai.kx_`、`poc-mysql-aliyun`、`sensitive_metadata_forbidden:kx` 字面量命中数为 0；**豁免清单显式列出**（测试文件、§3.4 升级脚本与 demo 模板、`role-templates.ts` 中模板定义本身（OQ-2 已决仅过滤列表展示，不改模板定义）、既有 demo 验证夹具 `scripts/smoke/lucy-delivery-isolation-smoke.mjs`、`scripts/smoke/p1-agent-e2e.mjs`、`scripts/smoke/p1-context-smoke.mjs`、`scripts/smoke/verify-202608-access-governance-gate.mjs`，它们校验交付物不含内部库或用配置前缀做门禁夹具，不是产品默认值），并以 `sensitive_metadata_forbidden` 前缀匹配的消费方改用统一谓词（扫描须覆盖前缀匹配，不止完整字面量）；`audit-trace-span.ts`、`audit-classification.ts`、`eval/security-candidates.ts`、`question-experience.ts` 各有显式单测断言：新码与历史旧码均被识别为权限拒绝，审计统计与安全评测候选不断档 | 静态检查脚本 / grep 校验 |
| SC-06 | `cd webui && ./node_modules/.bin/tsc --noEmit` 零错误，受影响测试套件全绿；依赖旧前缀的 `scripts/smoke/*` 同步修订并通过 | CI / 本地运行记录 |
| SC-07 | **主路径零拒绝**：对仅有部分表的合法角色，完整执行 `lucy_catalog → lucy_read_source → lucy_query` 的问数流程（含纯 MCP 客户端），`access_log` 中无任何 `unscoped_metadata_requires_full_inventory` 或 `sensitive_metadata_forbidden*` 拒绝记录 | `mcp-proxy-smoke.test.ts` 新增用例 |
| SC-08 | **提示可读**：被直调拒绝时，面向用户的文本不含 `kx` 等内部代号，不以裸机器码为唯一信息，包含「不影响已授权数据源查询」与可用替代工具；`explicit_table_required:<table>` 拒绝同样提供可读文案（说明需管理员逐表授权）且不回显物理表名，机器码仅落审计、拦截结果不变 | `denial-repair-hint.test.ts` |
| SC-09 | **升级不降级**：依赖隐式 `dataforai.kx_` 默认的既有实例，平滑升级后 `access.yaml` 显式含该前缀、核心表仍须显式逐表授权；无该前缀表的实例升级后 `access.yaml` 无新增敏感前缀；迁移重复执行幂等；迁移失败时有告警且不阻断启动 | 升级脚本测试（`scripts/upgrade/`）、`kx-acl.test.ts` |
| SC-10 | **门禁收紧底线**：角色连接范围小于实例范围（含 `tables: ["*"]`）、任一来源**最终行权限**非不限制（含仅由 Agent Constraints 收紧的情形）、实例内存在字段裁剪或字段暴露台账不可用时，全域元数据工具不可见且直调被拒；可见性与调用结果一致（无 `tools/list` 放行而 `tools/call` 返回 `field_exposure_unavailable` 的分叉） | `kx-acl.test.ts`、`mcp-proxy-acl.test.ts`、`field-exposure` 相关测试 |
| SC-11 | **热路径零 I/O**：`hasFullInventoryAccess` 在 `tools/list` 与 `tools/call` 热路径不读 `ktx.yaml`、不解析 YAML；`enabledSourceKeys` 来自 `EffectivePolicySnapshot`，启用表变化后随快照重算 | `acl` 快照相关测试（计数文件读取） |
| SC-12 | **握手预算**：`initialize` 路径（`enrichDescriptions: false`）的 `lucyCatalog` 不新增磁盘 I/O，示例降级为 `lucy_read_source` 引导；完整路径才拼带真实字段的 `lucy_query` 示例 | `mcp-proxy-smoke.test.ts`、握手耗时用例 |
| SC-13 | **模板列表过滤**：连接在当前实例不存在的演示模板（`lucy_r1_exact_readonly`、`kx_readonly`）不出现在角色列表；连接存在时照常出现；`lucy_admin`／`lucy_ops_reader` 不受影响；真实前台浏览器验证并记录计时（与 API 耗时分列） | `admin-roles.test.ts`、浏览器验证记录 |

---

## 6. 开放项

| ID | 问题 | 待定决策方向 |
|---|---|---|
| OQ-1 | 旧码兼容期 | **已决（2026-12-01）**：运行代码立即切换新码；历史流水通过统一谓词继续识别旧码；审计聚合依赖原因**类别**，不受码值影响。测试断言同步更新 |
| OQ-2 | `role-templates.ts` 中 `lucy_r1_exact_readonly`（`poc-mysql-aliyun`）、`kx_readonly`（`dataforai`）在角色列表以 template 形式对客户可见。是否纳入本期？ | **已决（2026-12-01，委托人选「纳入本期」）**：见 §3.6、SC-13；仅过滤列表展示，模板定义不动 |
| OQ-3 | `sourceMap` 缺失时，全域透传工具由「放行」改为「不放行」是否影响既有合法流程？ | **已闭合（2026-12-01 代码核对）**：不存在「缺失」分支。`runtime.sourceMap` 为非可选类型，装载失败时回落为 `emptySourceMapState(...)`（`acl.ts:2533`、`2549`），且 `acl.ts:3757` 对敏感元数据工具必取 `runtime.sourceMap`；`3765` 处的 `sourceMap &&` 守卫对该类工具恒真。现网空/编译失败状态下 `sensitiveTables` 为空 → `hasExplicitAccessToAllSensitiveTables` 为 `false` → 已是拒绝，新口径同为拒绝，**无行为变化**。实施时：伪代码 `if !snapshot.sourceMap` 改为「`forward` 为空或存在 `compileError` 则返回 false」，不引入新分支 |
| OQ-4 | 上游 `dictionary_search` / `discover_data` 的检索范围是否严格等于 Lucy 的 `enabled_tables ∩ sourceMap`？是否需要后置结果过滤？ | **延期至阶段二（已有初步证据）**：`ktx sl` 搜索（同属 KTX 本地语义层索引）在启用了 `lucy-ops` 的实例中会返回 `lucy-ops` 的 source（见 OQ-9），说明上游检索范围按 KTX 项目全部连接，而非 Lucy 角色可见集；`field-exposure.ts` 仅对结果做字段暴露过滤，未见按连接/角色的结果过滤。本期以 §3.2 收紧底线降低暴露；本期以 §3.2 的收紧底线降低暴露，并在 Spec 中不声称已覆盖上游全部暴露面 |
| OQ-5 | 实例新增启用表后，原全覆盖角色会失去全域工具；是否需要 `tools/list_changed` 通知或审计提示？ | **延期至阶段二**；本期明确这是已知行为，问数主路径不受影响（SC-07） |
| OQ-6 | 客户配置自有敏感前缀后，`explicit_table_required:<table>` 对问数用户暴露物理表名，是否需要同样的可读化？ | **已决（2026-12-01，委托人选「并入 SC-08」）**：见 §3.3 第 5 条、SC-08；仅改文案，不改拦截逻辑 |
| OQ-7 | 阶段二：敏感度分级元数据与 Scoped / Unscoped 工具分类的接口形态 | **延期至阶段二**，另立 Spec；建议工具声明 `scope`、资产声明 `sensitivity`，由客户在 WebUI 维护；本期不实现 |
| OQ-8 | 本条目入常青需求池登记 | **已关闭**：2026-12-01 已登记入 `docs/backlog/README.md`（稳定 ID `REQ-0142`）；终稿已确权不等于开发授权，未获另发开发授权前不得改运行代码 |
| OQ-9 | 上游 KTX 索引是否包含 `lucy-ops`？（决定 §3.2 条件 2 的分支） | **已决（2026-12-01，委托人选 (a)）**：上游索引包含 `lucy-ops`；分母排除 `lucy-ops`，`lucy_admin` 可用；运维元数据的结果级后置过滤纳入阶段二（OQ-4）。核实证据见 §3.2 条件 2 |
| OQ-10 | **与 P1-88 / REQ-030-109 的契约冲突**：该 Spec SC-01 与 UAT `MCCC-01 Case B` 明定「`sensitiveTables` 为空（空匹配）时 `tools/list` **不**含全域元数据工具（空匹配 ≠ 放行）」；本 Spec 将其改为「全覆盖即放行」。v1.0 未声明取代关系 | **已决（2026-12-01，委托人选「补写并同步 UAT 套件」）**：见 §3.2「取代 P1-88 的条款」与 §7 |

---

## 7. 测试台与关联 Spec 同步清单（OQ-10）

以下同步以**前向标注**方式登记，不改写已 PASS 的跑次记录；条款在 REQ-0142 实施收口后生效。

| 对象 | 同步内容 |
|---|---|
| P1-88 Spec 头部 | 增加「后续修订」指向本 Spec：SC-01 空匹配隐藏条款由 REQ-0142 取代，生效时点同本 Spec 收口 |
| UAT `mcp-client-compat-sensitive-meta/cases.md` | Case B 标注「待 REQ-0142 实施后改写」：空匹配 + 全覆盖角色应放行；空匹配 + 部分授权角色仍隐藏 |
| UAT `…/fixtures.md` | 1.1 标注：REQ-0142 实施后敏感前缀须在 `access.yaml` 显式配置（不再有隐式默认）；`T-FULL` 的「显式逐一列出」口径改为满足 §3.2 全覆盖条件 |
| UAT 新增 | `UAT-SUITE-UNHARDCODE-META-GATE`（SC-01／SC-07／SC-10／SC-13）**PASS**。[UMG-01／02](../qa/uat/suites/unhardcode-meta-gate/runs/2026-12-01-umg-01-02.md)、[UMG-03](../qa/uat/suites/unhardcode-meta-gate/runs/2026-12-01-umg-03-roles.md)。≠ 可上线 |

---

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1-draft | 2026-12-01 | 首稿落盘 |
| v0.2-draft | 2026-12-01 | 吸收对抗性审批意见，补齐旧拒绝码消费方盘点与既有实例迁移约束 |
| v0.3-draft | 2026-12-01 | 闭合交叉审阅 B1–B5／M1–M3，新增 SC-11／SC-12 与 OQ-9 |
| v1.0-oq1 | 2026-12-01 | OQ 闭合记录（未改既有条款）：OQ-1／OQ-3 已闭合；OQ-4／OQ-5／OQ-7 延期阶段二；OQ-6／OQ-9 附核实结论待决；新增 OQ-10（与 P1-88 SC-01 取代关系） |
| v1.0 | 2026-12-01 | **终稿确权**（委托人明示确权并登记常青需求池 `REQ-0142`）；同步本条出口 `SC-01 至 SC-12` 与 OQ-8／OQ-9 顺序；阶段 S2，未授权开发 |
| v1.1 | 2026-12-01 | OQ 决策并入条款（委托人逐项选定）：OQ-9 选 (a) 分母排除 `lucy-ops`；OQ-2 纳入本期（§3.6／SC-13）；OQ-6 并入 SC-08（§3.3 第 5 条）；OQ-10 补写取代 P1-88 SC-01 并登记同步清单（§7）；OQ-3 伪代码修正 |
| v1.2 | 2026-12-01 | 开发授权后落地。SC-05 豁免清单补上四份既有 demo 验证夹具（不是产品默认值）。阶段 S4。UAT 套件已登记，结果 NOT RUN |
| v1.3 | 2026-12-01 | 空白实例 UAT PASS。字段暴露停用时全域元数据工具改为返回全覆盖拒绝码。阶段 S5，功能合同收口。≠ 可上线 |
