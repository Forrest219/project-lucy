# 宽角色行策略序列化去笛卡尔积与治理全链路乘法放大消除 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 宽角色行策略序列化去笛卡尔积与治理全链路乘法放大消除 |
| 文档类型 | Spec（功能合同） |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Gemini |
| 委托人 | xingchen |
| 基于材料 | `lucy-v0.40` 初排 `5cee0617`、首次复核 `3c49472c`、二次复审基线 `8e04624b`；[REQ-0157](lucy-20261202-role-row-policy-webui-save-roundtrip-spec.md)；[REQ-0171](lucy-20261202-control-data-plane-decoupling-spec.md)；[错题本](../lessons/2026-12-02-role-row-policy-webui-save-predicate-multiply.md)；[规模基线](../qa/uat/scale-baseline.md) |
| 适用范围 | `lucy-v0.40` 分支宽角色行策略单写序列化契约、预览与发布锁校验、模板批量接口及治理读面乘法放大消除；不触及已锁定的 `lucy-v0.35` |
| 输出位置 | docs/specs/lucy-20261202-wide-role-cartesian-elimination-spec.md |
| 稳定 ID | REQ-0172 |
| 阶段 | S4 |
| 状态 | S4｜v1.1 修复批次已落地、静态 CR2 PASS（[CR1](../reviews/2026-12-06-req0172-wrc01-t1t4-cr1.md)＋[CR2-fix](../reviews/2026-12-06-req0172-wrc01-t1t4-cr2-fix.md)）；候选 v2 实机 WRC-01 两次 FAIL（单次宽 Role 展开仍超 640 MiB 预算，`rss-replace`——[WRC r2](../qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-06-v2-wrc-r2/report.md)）。**挂起补丁开发（2026-12-09 委托人裁定变更，原「确权 A」作废）：停止预览摘要化／切片让出补丁推进，转入第一性原理架构审阅（Opus 推演中），待正交 IR／流式哈希／增量索引方案确权后再行授权**；≠ UAT PASS；≠ 功能合同收口；≠ 可上线。 |
| 授权边界 | 按[总实施计划](../plans/lucy-20261203-v040-architecture-integration-plan.md)在 `lucy-v0.40` 实施和验收，由 KSXC CLI 分任务开发，Codex 审查与监督。 |
| 配对计划 | [Plan](../plans/lucy-20261202-wide-role-cartesian-elimination-plan.md) |

## 修订记录

- 修订提案（2026-12-07，待委托人对 B3／B4 确权；不改阶段与状态行）。承接 [REQ-0213](../backlog/entries/REQ-0213-high-pressure-hardening.md) 的 `SC-09`、`SC-10`，新增「高压加固补充合同（预览摘要化与快确认次序）」一节。运行代码待对应批次确权后方可改。
- v1.0（2026-12-03）。委托人确认 REQ-0172 审核通过，冻结 `8e04624b` 上的 v0.4-draft 功能合同与验收标准，阶段升 S2。
- v0.4-draft（2026-12-03）。对应二次复审 B-1／B-2、H-1 至 H-3、M-1／M-2 与 L-1，冻结预览凭据协议、权威目录证据和兼容回退，补去重顺序、写回及锁内共享上下文，校正伪代码、测试台与基线。
- v0.3-draft（2026-12-02）。按委托人授权修订 Spec／Plan／UAT。补组级谓词编译分桶、选择器计数、快确认与严格复算的分支合同、密集角色计数和 UAT 错误码。
- v0.2-draft（2026-12-02）。把消除权限乘法放大列为 0.40 架构升级的联合验收项；以 `3c49472c` 复核保存、预览、模板和治理读面，补充可信确认、跨 Schema 唯一键、个人约束隔离以及权限等价负控。
- v0.1-draft（2026-12-02）。初稿。记录 `groupTableGrants` 谓词笛卡尔积根因，补充全链路 6 处笛卡尔积／乘法放大风险排查矩阵及 1 处干净对照，定义单写序列化契约、预览／批量接口／治理读面线性化约束与 SC-01–SC-08 验收门槛。

## 背景与问题定性

在宽角色治理场景下（例如 `uat_role_wide_3k` 中 200 张表共享同一条行策略谓词），旧版 WebUI 编辑保存曾触发 `400 INVALID_ROLE / final_rows_limit_exceeded`。上游数据结构把按表共享的策略组展开为「表数 × 谓词数」：

1. **上游序列化膨胀**：`webui/src/lib/rolePermissionDraft.ts` 的 `groupTableGrants` 已将 `(connection, schema, template, predicates)` 完全相同的表归入同一组 `names[]`，却在构造 `predicates` 时执行 `group.names.flatMap((name) => (group.predicates ?? []).map(...))`，人为附着虚构的 `sourceName` 将 `P` 条共享谓词复制为 `N × P` 条。
2. **下游止血未治本**：`lucy-v0.40` 提交 `5cee0617` 仅在 `webui/src/pages/admin/RoleDetail.tsx`（`serializeDraft`）剥离 `sourceName` 并增加出口去重函数 `dedupeInlineRowPolicyPredicates`。上游 `groupTableGrants`、`buildTableAllow` 与 `RowPolicyReferenceDraft` 仍产出 `N × P` 重复谓词，任何其他调用方、测试夹具或未来向导复用该函数都会直接继承缺陷。
3. **编译侧二次扫描**：旧载荷中 200 表 × 200 重复谓词可产生 40,000 次绑定并触发单表分支上限。现有出口去重后，后端对 200 表只需 200 次合法绑定，但 `scopedGrantForSource` 仍逐表扫描整个绑定数组，共访问 40,000 次。命名选择器也会对每个候选来源重新规范化整组表名。
4. **同类乘法放大普遍存在**：对 `lucy-v0.40` 全仓治理链路排查后，确认除本缺陷外，预览确认、模板批量查询、能力物化与多张治理读面仍存在 `O(T × A)`、`O(B × T_all × R)`、`O(U × T_all)`、`O(T × R × C)` 等乘法级放大隐患，在 `target-3m` 规模下会直接拉爆接口延迟并挤占发布锁窗口。

## 与既有合同的关系

- **与 REQ-0173**：权限序列化、编译、预览与授权视图归本条。MCP 问数护栏、目录描述、语义依赖与启用表大列表见[跨模块性能合同](lucy-20261202-runtime-work-deduplication-spec.md)。联合跑次可复用证据，各套件独立判定。
- **与 REQ-0157（0.35 事故登记）**：REQ-0157 在 `lucy-v0.35` 上仅作 S1 登记且明确「本分支暂不开发」。本条在 `lucy-v0.40` 全面承接并扩展 REQ-0157，将修复范围从单一保存往返升级为上游契约根治 + 全链路笛卡尔积消除。
- **与 REQ-0171（单机控制面与数据面解耦）**：REQ-0171 的 `T01B` 已落地出口去重止血，`T02` 负责数据面按角色索引替换 `byUserId` 预物化。本条与 REQ-0171 互补：根除 `rolePermissionDraft` 上游膨胀，并消除控制面预览、模板批量、行权限视图、授权摘要与访问关系图中的乘法级放大，且严禁改动任何既定权限裁决语义（Spec 98/99/100、多角色 `OR`、Agent 行限制 `AND`）。
- **共同验收**：最终 0.40 候选须在同一隔离 Docker 镜像中分别留存本条宽角色与治理读面的证据，以及 REQ-0171 的真实前台浏览器、纯 MCP 同窗正确性、故障隔离和容量证据。两条验收保留各自的判定和用例编号。即使权限治理延迟下降，企业级并发或高压吞吐仍须经 REQ-0171／REQ-0139 的独立跑次判定。

### 当前版本复核

- 用 `buildTableAllow` 直接构造同组 50 表 × 1 谓词、200 表 × 1 谓词和 200 表 × 5 谓词。三组各产出一个选择器，分别携带 50、200 和 1,000 条谓词。修复目标分别为 1、1 和 5 条。该计数在 `RoleDetail` 出口去重之前取得。
- 角色预览按受影响表查找可达 Agent，并在每张表内重新调用权限求值。确认保存重新执行预览；模板批量每个请求表仍通过 `readRowPolicyTemplateViewModel` 调用整个 `listRowPolicyTables`。行权限表清单存在先遍历 Agent、再扫描全量权限表的循环。
- 优先验收 `CR-01`、`CR-02` 和 `CR-04`，随后重用同代角色索引改造 `CR-03`、`CR-05` 和 `CR-06`。预览与模板结果各自可能有真实的「表 × 受影响 Agent」或「表 × 适用模板」输出；统计应分开记录实际输出规模与内部重复编译、读盘和扫描次数。

## 全链路笛卡尔积与乘法级放大风险排查矩阵

> 初排基线为 `5cee0617`，以 `8e04624b` 的函数名复核。矩阵中的其余旧行号属于初排快照。

| 风险 ID | 严重度 | 源码位置 | 放大形态 / 复杂度 | 规模触发表现（`target-3m`） | 0.40 治理目标 |
|---|---|---|---|---|---|
| `CR-01` | **P0** | `webui/src/lib/rolePermissionDraft.ts`（`groupTableGrants` L351–371、`buildTableAllow`）<br>`webui/src/pages/admin/RoleDetail.tsx`（`serializeDraft` L379–385）<br>`webui/server/proxy/row-policy.ts`（`compileScopedRowGrant`）<br>`webui/server/proxy/agent-constraints.ts`（`enforceFinalRowsLimits` L197–226） | `N_tables × P_predicates` 序列化膨胀 → 编译态 `N² × P` | 旧载荷可触发分支谓词上限；当前 200 张表共享 1 条谓词时，即使出口去重，200 次合法绑定仍触发 40,000 次筛选访问 | 根除上游谓词复制，命名选择器只规范化一次，绑定结果按规范来源一次分桶；保留上限、归因和授权语义（SC-01、SC-02） |
| `CR-02` | **P0** | `webui/server/proxy/row-policy-preview.ts`（`buildRowPolicyPreviewSession` L358–383、`previewSessionTables` L497–618、`verifyRowPolicyPreviewConfirmation`） | `O(T_impact × A_reachable × R)` 无 memo 编译 + 双重目录 I/O（预览与保存发布锁内各跑一遍） | 200 受影响表 × 10 可达 Agent = 2,000 次完整 Agent 权限编译，且 `previewSessionTables` 对每表重复调未缓存的 `resolveServerCatalogCapability` 与 `loadSourceFieldCatalogWithProvenance`；确认保存时在**共享发布锁内**再跑一遍同构双层循环 | 预览会话与确认校验共享单次目录缓存与 `roleCompileMemo`；按 `(agent, roleSet)` 预编译一次复用全表；发布锁内禁重复全量目录 I/O（SC-03、SC-04） |
| `CR-03` | **P0/P1** | `webui/server/proxy/acl.ts`（`buildCapabilities`、`resolveEffectivePermissions`、`commitEffectivePolicyUnlocked`，@8e04624b 按函数名定位） | `O(A × R × Tools × Sources)` 能力元组笛卡尔预物化 | 数据面由 REQ-0171 `RolePolicyIndex` 收敛，但控制面读接口（`row-policy-views.ts` L488/779、`authorization-summary.ts` L595–612、`access-map.ts`）仍把能力摊平为 `Tools × Sources` 数组并做线性查找 | 控制面读模型改用按 `canonicalSourceKey` 建索引的 `Map` 视图，消除 `(role, tool, source)` 摊平与重复存储（SC-05、SC-06） |
| `CR-04` | **P1** | `webui/server/admin/routes/row-policy.ts`（`POST /api/admin/row-policy/templates/batch` L647–656、`GET /api/admin/row-policy/templates` L900–920、`readRowPolicyTemplateViewModel`） | `O(B × T_all × R)`（批量每表重跑一次 `listRowPolicyTables`）+ `O(T_tpl × Refs × Tables)` 串行无缓存 | 批量上限 `ROW_POLICY_TEMPLATES_BATCH_MAX = 600`；一次请求 200 表会调用 200 次 `listRowPolicyTables` → 200 次读 `access.yaml` 并全量编译所有角色；全量模板查询跨模板重复读同表目录 | 批量接口先构建一次 `RowPolicyViewBase` 与字段目录缓存再投影所有请求表；全量模板查询共享表级目录缓存（SC-05） |
| `CR-05` | **P1** | `webui/server/admin/row-policy-views.ts`（`listRowPolicyTables` L670–684）<br>`webui/server/admin/authorization-summary.ts`（`deriveAuthorizationSummary` L595–601、`buildAuthorizationSummary` L945–977、`templateRefsBySourceKeyOf` L1119–1136） | `O(U × T_all)` 全表×全用户双层遍历 + `O(T × R × C)` / `O(R × S × C)` 嵌套 `.find()` + Role 双编译 | 500 Agent × 3,000 表 = 150 万次内层循环；`entry.grants` 按 `(role, tool, source)` 重复推入同一 `(role, source)`；授权摘要对同一 Role 先调 `previewSubjectPermissionsForCandidate` 又调 `compileRoleForAdmin` | 反向按角色受影响表集聚合用户数；`entry.grants` 按 `(role, source)` 去重；`capabilities` 预建 `Map` 将 `.find()` 降为 `O(1)`；消除 Role 双编译（SC-06） |
| `CR-06` | **P2** | `webui/server/admin/access-map.ts`（`countOrphanGrants` L1281–1300、`foldAccessMapGraph` L698） | `O(N_declared × N_sourceMap)` 线性 `.filter()` + `O(E × V)` 边循环内 `.find()` | 大目录 3,000 表 × 200 角色多选择器时孤儿统计与图折叠产生百万级线性扫描 | `sourceMapEntries` 预建多键索引 `Map`；`graph.nodes` 预建 `id -> node` `Map`（SC-07） |
| `CTRL-01` | **干净对照** | `webui/src/pages/admin/AgentDetail.tsx`（`serializeConstraints` L142–166） | 线性 `O(N + P)` | 每条约束独立保留 `names[]` 与 `predicates[]`，未按表数复制谓词，确认无同类缺陷 | 纳入回归守卫，防止未来重构退化（SC-08） |

## 闭口层级

- 层级：功能合同
- 本条承诺：在 `lucy-v0.40` 上从源头消除宽角色行策略组内谓词笛卡尔积序列化，并消除预览确认、模板批量端点、行权限视图、授权摘要与访问关系图中的 6 处乘法级放大（`CR-01` 至 `CR-06`），保证权限裁决与现行语义 100% 等价且在 `target-3m` 规模下满足响应与编译次数硬门槛。
- 本条出口：SC-01 至 SC-08 在单测、规模基准测试与 `target-3m` 隔离 Docker（`2C/2Gi`＋前台 Chrome 1920×1080）有完整跑次证据，静态／单测防回归门禁全绿。
- 不在本条出口：`lucy-v0.35` 任何运行代码修改、多副本状态外置（归 REQ-0139）、角色按连接混用模型改版（归 REQ-0152）、WebUI 导航或布局重构。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[docs/governance/user-personas.md](../governance/user-personas.md)。4 画像逐行判定。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 宽角色因保存被拒或发布锁内预览卡顿而延迟获得授权，严重时拖慢同窗控制面 | 宽角色保存与行策略生效一次通过，不因共享谓词被误拒，权限裁决与现行语义 100% 等价 | ↑ | SC-01、SC-02、SC-03、SC-08 | — |
| P2 治理方 | 200+ 表共享行策略预览即报 `final_rows_limit_exceeded`；模板批量加载与授权摘要在大目录下响应缓慢 | 宽角色预览、保存、模板批量查询、行权限视图与授权摘要均在线性复杂度内完成，无虚假谓词膨胀 | ↑ | SC-01、SC-03、SC-04、SC-05、SC-06 | — |
| P3 运维方 | 发布锁内重复全量目录读与二次方编译制造隐蔽 CPU／锁争用尖峰 | 预览与确认校验复用缓存与角色编译结果，发布锁持有时间显著收缩，复杂度上限受自动化门禁守护 | ↑ | SC-03、SC-04、SC-07、SC-08 | — |
| P4 管理层 | 访问关系图与授权概览在大目录下偶发高延迟 | 孤儿统计与图折叠线性化，统计口径完全不变 | ＝ | SC-06、SC-07 | — |

无 `↓` 项。

## 第一性原理

| 新约束 | 合法用户的逃生 |
|---|---|
| 共享表组（`names[]`）内的谓词按「组级集合」单写存储，禁止按表数复制并附着伪 `sourceName` | 单表特例覆写通过独立表组（单表 `names: [t]`）表达，UI 与 YAML 往返完全可逆，不丢失任何单表差异化规则 |
| 后端对外部手工编辑或旧客户端提交的重复谓词保留显式可观测诊断，同时拒绝真正超限（去重后 `> 32`）的非法配置 | 真正超过安全上限 `MAX_PREDICATES_PER_DNF_ARM = 32` 的规则仍按 fail-closed 拦截并给出精确去重后计数与原因，不放宽安全边界 |
| 预览、确认校验与模板批量接口必须按请求构建一次共享上下文与 `roleCompileMemo`，禁止在表循环内重复全库编译或无缓存读盘 | 缓存严格绑定单次请求／会话快照代次，不跨写操作复用陈旧结果，保证权限与目录变更实时可见 |

## 功能合同与目标设计

### 1. 上游单写序列化契约（根治 `CR-01`）

- **数据结构修正**：在 `webui/src/lib/rolePermissionDraft.ts` 中，`groupTableGrants` 归并同 `(connection, schema, template, predicates)` 的表组后，**组内 `predicates` 必须保持组级唯一列表（长度 `= P`，而非 `N × P`）**，不再使用 `group.names.flatMap(...)` 复制谓词，也不再为共享谓词注入伪造的 `sourceName`。
- **单表覆写隔离**：若某张表存在与其他表不同的谓词或模板，其在 `groupTableGrants` 中天然落入独立分组，序列化为独立的 `tables.allow` 条目，确保语义与现行权限代数 100% 等价。
- **下游出口简化**：`RoleDetail.tsx`（`serializeDraft`）中提交 `5cee0617` 引入的 `dedupeInlineRowPolicyPredicates` 降级为防御性断言／兜底（不得掩盖上游膨胀）；新增单测直接断言 `buildTableAllow` 与 `groupTableGrants` 的原始输出即满足 `predicates.length === uniquePredicateCount`。
- **规范化顺序**：先用 `parseRowPolicyShape` 验证全部输入。角色写入口的 `normalizeRoleForSave`／`resolveRoleForWrite` 使用同一精确去重规则，在单个选择器的 AND 谓词列表中把同形重复项折叠为首次出现的项。编译器 `compileScopedRowGrant` 对直接读取的旧配置、模板展开后的输入再做同规则的防御性去重，先折叠确定相同的输入，再绑定字段；绑定结果按规范来源分桶，同一来源和同一 AND 分支内精确等价的绑定可再折叠。最后才交给 `enforceFinalRowsLimits`。保持角色 OR、个人约束 AND、每分支 32 条及其余 DNF 上限。
- **精确等价键**：使用输入字段标识或绑定后的规范字段、运算符、原始标量类型和值。字符串内容保留大小写和空白，数字、字符串、布尔分别编码；`in` 对经既有解析认可的值使用原始有序列表。保守地保留 `eq` 与单值 `in`、值顺序不同的 `in`、作用范围不同的绑定。不用可能归一化值的 `rowGrantDigest` 判断精确相等。
- **落盘与诊断**：成功的角色 create／PATCH／copy（含向导转发 create）按去重后的目标内联谓词落盘，预览候选、CAS 后候选及运行时使用同一规范化结果。保留模板引用，不对旧 YAML 或模板做读时写回、批量迁移或跨选择器折叠。删除路径只删除目标角色。预览及写入成功响应增加可选 `data.rowPolicyDiagnostics`，字段为 `duplicatePredicatesRemoved`、`inputPredicateCount` 和 `normalizedPredicateCount`，三个计数均以本次目标内联序列化为口径，不包含行规则值或凭据。后台编译计数另记。真实超限保留现行错误码并在 `error.detail` 附最终分支计数和上限。
- **后端绑定与筛选**：命名选择器的名称及别名规范化一次，再按既有规则与已启用表求交集。合法绑定按连接、Schema 和逻辑来源一次分桶，保留同名表、别名、无匹配、冲突及错误归因。

### 2. 行策略预览与发布锁校验线性化（根治 `CR-02`）

- **会话级目录与能力缓存**：`buildRowPolicyPreviewSession` 与 `previewSessionTables` 共享同一 `Map<CanonicalSourceKey, SourceCatalogEntry>` 与 `Map<string, ServerCatalogCapability>`，单次预览中每张受影响表最多读取一次字段目录与连接能力（消除当前每表双读且第二遍无缓存的问题）。
- **按主体角色集去重编译**：对完整影响范围覆盖的 Agent，每个身份最多求值一次，并共享本次预览的角色编译结果。角色集可共享角色授权部分；Agent 的个人约束逐身份应用，最终权限结果只以完整身份及有效输入键缓存。在表循环中按规范来源键投影到实际可达 Agent。调用次数以不同 Agent 和角色计数，输出量以实际影响关系计数。
- **锁内工作复用**：PATCH 在重新授权、恢复门禁及读取锁内权威基线后创建一个 `windowCatalog` 和一个 `roleCompileMemo`，贯穿 `resolveRoleForWrite`、`verifyRowPolicyPreviewConfirmation`、`buildRoleGateInput` 及 RACS 的 `readRolesAgentCompileInputsDigest`。同一窗口按项目、规范化角色定义、候选或基线配置、目录／能力／启用表／模板与工具分类输入标识缓存，完全相同的编译身份实际编译一次；不同候选输入分别编译。窗口结束即释放，锁外预览 memo 不带入。三个检查的顺序、独立判定及拒绝原因保持一致。快路径 P95 从锁内基线复核开始，覆盖规范化、预览确认、治理 gate 与 RACS 验证，结束于首个持久写入或撤权意图之前。

#### 凭据线格式和生命周期（B-1）

现行 `rowPolicyConfirmation` 对象保留 `vocabularyVersion: "v0.25-row-policy-confirmation-1"`、五个摘要和两份影响集合。在成功完整预览的 `data.confirmation` 及后续写请求的 `rowPolicyConfirmation` 同一个对象中可选加 `previewProof`。它是 32 字节安全随机数的无填充 Base64URL 字符串（43 个字符），服务端只以其摘要索引内存条目。现行对象、客户端与 RACS 顶层 `previewToken` 均继续适用。

| 写入口 | 凭据绑定的 `operation` | 对象身份 |
|---|---|---|
| `POST /api/admin/roles` | `role.create` | 新角色 ID、目标必须不存在。行策略向导预览签发同一操作并原样转发至该入口 |
| `PATCH /api/admin/roles/:roleId` | `role.patch` | 路由角色 ID 与当前对象版本 |
| `DELETE /api/admin/roles/:roleId` | `role.delete` | 路由角色 ID 与当前对象版本、候选动作为移除 |
| `POST /api/admin/roles/:roleId/copy` | `role.copy` | 源角色 ID 与版本、目标 `newRoleId` 与目标必须不存在 |

标准行策略预览请求增加可选 `operation`，复制另带 `copySourceRoleId`。服务端核对操作与候选、对象存在性、操作者账号与身份、项目、源／目标版本和成功覆盖范围。旧预览调用缺少操作时仍返回旧确认对象。只有完整预览成功才签发，且签发记录绑定五个摘要与规范化影响集合。

- **存活规则**：自签发起固定 5 分钟，不续期；控制面进程最多 512 项，先删除过期项，再按最早签发顺序淘汰，重启全失效。日志、审计、YAML 及 WAL 业务数据不保存原始凭据。锁内只把未过期有效条目接纳给一个操作。可重试且证明未提交时，原操作者可在有效期内以同一操作 ID 和请求重试；不同操作不得挪用。提交或结果不确定时结束该凭据的使用，RACS 按既有回执处理不确定结果。无操作 ID 的旧写入口使用单次消费，重试需重新预览。
- **重放顺序**：鉴权后先按现有 RACS 身份、对象与请求摘要处理已有回执，完全匹配的已记录操作返回既有结果，即使原凭据已过期或实例重启。凭据字节不参与 RACS 业务请求摘要；稳定业务键、版本和摘要校验继续生效。没有已记录回执的新写在锁内验证凭据／严格复算后才进入原有持久认领和撤权流程。凭据本身不替代 CAS，也不授予写权限。
- **三个结果**：完整的旧确认对象只要缺少 `previewProof` 字段，就走严格复算。字段存在但格式错误、显式空值、过期、淘汰、篡改或绑定不一致，或者权威版本已证明漂移，返回 `409 ROW_POLICY_PREVIEW_REQUIRED`，零写入、零撤权意图并保留草稿。有效凭据的版本证据不全时走严格复算；证据齐全且相等时快确认。整个旧确认对象缺失或格式不合规沿用现有 409。严格复算保留可合法成功的入口。

#### 快路径权威代次（B-2）

本轮增加在写入围栏内读取的权威复合快照。语义输入使用 `PublishBaseline.generation` 加所属项目／内容根身份和已验证发布清单摘要，清单覆盖全部参与的 Manifest／Overlay 实际内容（含不存在标记）。连接能力使用控制面新登记的按连接能力快照版本与摘要，覆盖连接配置版本、驱动能力、状态和原因。能力诊断、连接配置变化及失败恢复必须先使旧证明失效。快路径仅适用于可证明由发布或连接写入围栏独占管理的不可变版本；控制面与策略编译器应消费同一已验证快照。现行可被宿主直接编辑的内容树、读侧缓存、TTL、mtime、异步 watcher 和 `sourceMapVersion` 均不能单独证明权威内容一致。

兼容载体绑定锁内 `access.yaml` 的 CAS／完整内容版本、角色和 Agent 约束、模板摘要、启用表和工具分类。WAL 载体绑定已确认的 `policyRev`、`rowPolicyTemplateRev`、`catalogRev`／已验证发布代次、启用表摘要和实际角色／Agent 约束；单独验证外部目录输入。两个载体均要求语义发布、连接能力与权限提交在共同围栏内完成读代次及写前校验。任何依赖无法证明，包括允许直接改盘、能力仍由即时探测决定、快照过期或受损，直接走严格复算；有明确漂移即拒绝并要求重新预览。快路径只取权威小记录，零逐表读目录。没有可证明的快路径夹具时，记录该分项 BLOCKED，严格复算的合法功能照常验收。

### 3. 模板批量端点与全量模板视图去重编译（根治 `CR-04`）

- `POST /api/admin/row-policy/templates/batch` 在单次请求内只构建一次 `RowPolicyViewBase`，每个规范来源最多读取一次字段目录，之后按真实表与模板关系判断适用性。分别记录读模型构建、模板判断和序列化字节。无模板、单表等价、逐键失败和 `onlyWithTemplates` 保持一致。
- `GET /api/admin/row-policy/templates` 在无 `table` 参数遍历全部模板引用时，跨模板复用同一请求级 `sourceCatalogCache`，避免同一张被多模板引用的表被重复加载字段目录。

### 4. 控制面能力视图与治理读面索引化（根治 `CR-03`、`CR-05`、`CR-06`）

- **行权限表清单（`row-policy-views.ts`）**：
  - 按角色建立成员集合，同一授权角色组合复用并集基数。500 Agent 共用宽角色时，成员集合与组合并集各构建一次。指定 Agent 筛选按需查成员关系。
  - `entry.grants` 仅折叠同角色、同规范来源、同有效授权的记录，真实差异沿用现行合并与展示规则。
- **授权摘要（`authorization-summary.ts`）**：
  - 为每个角色贡献预建 `capabilitiesBySourceKey: Map<CanonicalSourceKey, Capability[]>`，将 `deriveAuthorizationSummary` 与 `templateRefsBySourceKeyOf` 中的线性 `.find()` 降为 `O(1)`；
  - `buildAuthorizationSummary` 复用同一 `roleCompileMemo`，消除对同一 Role 先调 `previewSubjectPermissionsForCandidate` 再调 `compileRoleForAdmin` 的双编译。
- **访问关系图（`access-map.ts`）**：
  - `countOrphanGrants` 预建 `sourceMapIndex`（按 `sourceName` 与 `connection::schema::table` 建 `Set/Map`），消除每个声明表名对 `sourceMapEntries` 的线性 `.filter()`；
  - `foldAccessMapGraph` 预建 `nodeById: Map<string, GraphNode>`，消除边循环内 `graph.nodes.find(...)`。

## 高压加固补充合同（预览摘要化与快确认次序，REQ-0213 提案）

本节为修订提案，待委托人确权后生效。验收映射 [REQ-0213 Spec](lucy-20261207-high-pressure-hardening-spec.md) 的 `SC-09`、`SC-10` 与套件用例 `HPH-09`、`HPH-10`。

### 预览摘要化与切片让出（`SC-09`，B3）

- **合同**：影响面按「角色到成员」索引求取，同一角色组合只编译一次；逐表预览循环按片让出事件循环。对 `roleCompileMemo` 与现行预览结果逐表等价；`previewProof`、确认对象与 `409 ROW_POLICY_PREVIEW_REQUIRED` 语义不变。
- **前置**：REQ-0213 的 `SC-02`（请求级截止）、`SC-03`（交互重活准入）、`SC-04`（同键合并）已合入，避免同一文件在同批并改。
- **验收**：200 表 × 20 可达 Agent 暖预览 P95 ≤ 1.5 秒（沿用 SC-03）；预览期间 `eventLoop.p99Ms` ≤ 250 ms。

### 快确认次序（`SC-10`，B4 数据门控）

- **合同变更**：快确认（B-2）的实施次序放到 D171-07 之后。开工判据：B2 后 HWS-02 并发写仍排队超时，且已有可证明的发布基线夹具（候选当前 `readPublishAuthority` 返回 `unavailable / baseline_missing`）。不满足判据则登记「不开工，附数据」，不改本 Spec 其余合同。
- **实施方案**：见 [快确认 Plan](../plans/lucy-20261207-row-policy-fast-confirm-authority-plan.md)。

## 核心流程（伪代码）

```text
serializeGroups(entries):
  return groupByScopeAndTypedPredicates(entries).map(group =>
    selector(group.names, group.template, exactInlinePredicates(group.predicates)))

compileScopedRowGrant(raw, selector, windowCatalog):
  predicates = stableExactDistinct(parseRowPolicyShape(raw), fieldAndTypedOperatorKey)
  matched = intersectEnabledTables(normalizeSelectorOnce(selector), windowCatalog)
  grantsBySource = Map()
  for source in matched:
    bound = bindFields(predicates, windowCatalog.getFields(source.canonicalKey))
    grantsBySource[source.canonicalKey] = stableExactDistinct(bound, boundTypedKey)
  return grantsBySource

preview(candidate, affected, context):
  # 扩展后的 options 接受 windowCatalog 和 roleCompileMemo
  for agent in affected.agents:
    roleGrant = compileRoleSetOnce(candidate, agent.roleSet, context.roleCompileMemo)
    effectiveByAgent[agent.id] = applyOwnConstraints(roleGrant, agent.enabled, agent.constraints)
  # 在每个主体独立应用约束之后才验证最终分支与总量
  for agentPermissions in effectiveByAgent:
    enforceFinalRowsLimits(agentPermissions)
  return projectActualAffectedRelations(affected, effectiveByAgent, context.windowCatalog)

patchWithRowPolicy(request):
  authorizeWriteRoute(request)
  replay = inspectExactRacsReceipt(request)
  if replay.exists: return replay.preservingRequestAndActorChecks()
  with existingPublishFence:
    recheckWriteAuthorizationAndRecovery()
    baseline = readCurrentAuthority()
    context = makeWindowCatalogAndRoleCompileMemo(baseline)
    candidate = resolveRoleForWrite(request, baseline, context)
    proof = classifyConfirmation(request.rowPolicyConfirmation, candidate, baseline, context)
    if proof.invalidOrKnownMismatch: return 409 ROW_POLICY_PREVIEW_REQUIRED
    if proof.legacyWithoutFieldOrMissingAuthorityEvidence:
      if strictPreviewAndCompare(candidate, request, context).failed: return 409 ROW_POLICY_PREVIEW_REQUIRED
    else:
      confirmExactCurrentProof(proof, context)  # 快路径零逐表目录 I/O
    gate = buildRoleGateInput(candidate, baseline, context)
    verifyGateAndRacsBinding(gate, candidate, context)
    return existingClaimIntentAndCASWrite(candidate.canonicalInlinePredicates)

handleTemplateBatch(project, requestedTables):
  base = readRowPolicyViewBase(project)
  fields = cacheByCanonicalSource()
  return projectActualTableTemplatePairs(base, requestedTables, fields)
```

## 验收标准

每个正式延迟门槛使用至少 40 个有效样本计算最近秩 P95，预先冻结镜像摘要、角色与 Agent、模板数、缓存初态及背景负载。所有超时与错误计入原始结果并单独判定。冷暖态、浏览器与 API 以及快确认与严格复算分列。

| 编号 | 验收标准（硬通过／失败门槛） | 验证方式 |
|---|---|---|
| SC-01 | 200 表共享 1 或 5 条谓词时，原始序列化产生 1 或 5 条。精确去重后做 200 或 1,000 次字段绑定，分桶仅遍历每次绑定一次，命名选择器归一化一次。单表覆写、别名和跨 Schema 往返等价 | 单元与往返等价测试 |
| SC-02 | 前台 Chrome 在 `target-3m` 预览、确认保存及二次往返成功。验证 32 条合法、33 条互异拒绝、旧输入精确重复成功后规范落盘、模板与内联结合后真实超限仍拒绝，`eq`／单值 `in`、不同值类型和字符串保持独立。诊断计数正确，拒绝保留草稿并且零写入 | 真实浏览器＋API 正反对照 |
| SC-03 | 200 表 × 20 可达 Agent，每个 Agent 求值至多一次、每个唯一角色实际编译一次、每个规范来源目录读取至多一次、每连接能力读取至多一次。暖态预览 P95 ≤ 1.5 秒，冷态单列 | 服务端调用计数＋规模压测 |
| SC-04 | 计时覆盖锁内基线复核、角色校验、确认、治理 gate 与 RACS 验证。快路径 P95 ≤ 100 ms、零全量预览、零逐表目录 I/O，同一编译身份实际编译一次。四个入口及向导验证绑定与留存；无凭据字段的旧对象或无法证明代次走严格复算。已知漂移、失效或篡改返回 `409 ROW_POLICY_PREVIEW_REQUIRED`、零写入／撤权意图。已记录的 RACS 请求按原合同重放 | 计时、调用计数、过期、淘汰、重启、旧重放、外部改盘与能力漂移对照 |
| SC-05 | 200 表批量只构建一次 `RowPolicyViewBase`，批量及全量模板每个规范表目录读取至多一次。冻结模板数和共享率，记录适用性判断、响应字节和逐键失败等价。暖态 P95 ≤ 500 ms，冷态单列 | 服务端计数断言＋规模压测 |
| SC-06 | 500 Agent 共用宽角色时同一成员集合与角色组合并集各构建一次，授权摘要每个唯一角色实际编译一次。金样本允许折叠完全相同的授予，保留有效授权、排序、计数、失败状态与个人约束 | 等价性快照回归＋调用次数断言 |
| SC-07 | `access-map.ts` 的 `countOrphanGrants` 与 `foldAccessMapGraph` 在 3,000 表 × 200 角色夹具下使用索引查询，输出与优化前金样本 100% 等价且计算耗时 `P95 ≤ 300ms` | 规模基准单测 + 等价对照 |
| SC-08 | `AgentDetail.tsx`（`CTRL-01`）约束序列化继续保持线性无复制；全量既有行权限、ACL 与授权摘要自动化回归 100% 通过，无权限裁决语义变更 | 回归套件 + 静态／单测防退化守卫 |

## 交互合同

- 路由：/admin/roles/:roleId、/admin/row-policies、/admin/agents/:userId
- 基准页：/admin/agents
- 一件事：治理方在宽角色（≥200 张共享行策略表）下编辑、预览并保存角色权限配置，不被虚假谓词膨胀阻断，且模板与行权限视图保持快速响应
- 状态：首访：正常加载角色草稿与行策略分组，尚无数据时展示正在加载；空：不适用：本条不改变无行策略或无模板时的既有空态；加载：预览、保存与批量模板查询期间展示既有加载态并防重复提交；错误：真正超过 32 条互异谓词或预览代次过期（`409 ROW_POLICY_PREVIEW_REQUIRED`）时在面板内明确提示原因并保留草稿供重试或重新预览；0 条：不适用：本条不改变零条含义；成功：预览与保存均返回 200 并回显无重复的组级谓词；部分：不适用：本条不引入部分成功
- 主动作：不新增 primary。不做新的页头按钮。沿用既有保存权限配置、预览影响与确认保存动作
- 决定信息：预览面板展示真实去重后的谓词条数与受影响表／Agent 数量；若因代次漂移被拒则明确提示重新预览
- 术语：角色、Agent、行权限、正在加载…、保存权限配置、确认保存均已登记
- 台账：无新台账
- 状态维度：表单脏态、预览校验态、保存提交态与错误提示分开呈现。同一状态维度不得互相否定

## 元素清单

- E1｜/admin/roles/:roleId｜首访｜行权限配置区｜正确折叠展示 200+ 表共享行策略分组，不重复展开谓词
- E2｜/admin/roles/:roleId｜加载｜保存与预览区｜触发预览与确认保存时进入加载态并防重复点击
- E3｜/admin/roles/:roleId｜错误｜保存与预览区｜真正超 32 条互异谓词或预览代次过期时写明原因并保留草稿
- E4｜/admin/roles/:roleId｜成功｜保存与预览区｜200+ 表宽角色预览与保存返回 200，刷新后二次保存幂等
- E5｜/admin/roles/:roleId｜主动作｜页头与保存区｜不新增主按钮，沿用既有保存权限配置与确认保存
- E6｜/admin/roles/:roleId｜决定信息｜影响预览面板｜准确展示组级谓词数、受影响表数与受影响 Agent 数
- E7｜/admin/row-policies｜首访｜表清单与模板区｜规模档下快速加载去重后的角色授权与批量模板状态
- E8｜/admin/row-policies｜加载｜表清单与模板区｜批量模板查询与视图加载期间展示既有加载态且无 503 中断
- E9｜/admin/row-policies｜错误｜表清单与模板区｜接口失败时面板内写明原因并保留既有重试入口
- E10｜/admin/row-policies｜成功｜表清单与模板区｜展示按角色去重后的行权限表清单与模板可用性
- E11｜/admin/row-policies｜主动作｜页头｜不新增主按钮，沿用既有页面操作入口
- E12｜/admin/row-policies｜决定信息｜表清单与模板区｜准确反映去重后授权角色数、受影响 Agent 数与模板状态
- E13｜/admin/agents/:userId｜首访｜个人行限制区｜正常加载既有个人行限制分组草稿
- E14｜/admin/agents/:userId｜加载｜保存区｜保存期间进入既有提交加载态并防重复点击
- E15｜/admin/agents/:userId｜错误｜保存区｜接口报错时面板内写明原因并保留草稿
- E16｜/admin/agents/:userId｜成功｜个人行限制区｜多表共享个人行限制保存保持线性无复制（CTRL-01 回归）
- E17｜/admin/agents/:userId｜主动作｜保存区｜不新增主按钮，沿用既有 Agent 权限保存动作
- E18｜/admin/agents/:userId｜决定信息｜个人行限制区｜准确展示多表共享行限制的组级谓词条数与生效状态

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## Terminology Compliance

This feature follows [webui/docs/00-product-terminology-standard.md](../../webui/docs/00-product-terminology-standard.md).

New terms: None. 沿用既有「角色」「Agent」「行权限」「正在加载…」「保存权限配置」「确认保存」及治理页既有术语。
