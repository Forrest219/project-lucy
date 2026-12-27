# REQ-0273 行级策略支持自定义 SQL 条件

| 项目 | 登记 |
|---|---|
| 来源 | 2026-12-15 委托人提出渠道排除与账号例外场景 |
| 阶段 | S5｜功能合同已收口（2026-12-17 终候选 `33bf71ab` 复验 PASS WITH FINDINGS；≠ 可上线；≠ 发布取证） |
| 目标版本 | [v0.43.0 范围单](../../releases/v0.43.0-scope.md)，2026-12-15 委托人指定（原排期 v0.44.0，已随 PR #123 提前合入） |
| 配对文档 | [Spec](../../specs/lucy-20261215-row-policy-sql-conditions-spec.md) · [Plan](../../plans/lucy-20261215-row-policy-sql-conditions-plan.md) · [验收套件](../../qa/uat/suites/row-policy-sql-conditions/suite.md) · [S5 收口记录](../../reviews/2026-12-17-req0273-s5-closure-record.md) |
| 优先级 | P1（建议） |
| 需求台 | [常青需求池](../README.md) |

## 要解决的问题

治理方希望在一个授权角色的一张表上直接填写以下条件，允许名单外的渠道，同时给指定账号例外。

```sql
channel_name NOT IN ('GDT', 'OCEAN') OR account_id = 'xxxxx'
```

建议在现有行级策略抽屉提供「SQL 条件」输入。治理方输入类似 WHERE 后面的布尔表达式，服务端解析成可校验、可预览的条件组，再沿用 Lucy 的授权和执行链路。示例的右值仍是固定值，新增能力是排除和同一角色内的或关系。若要按登录身份、字段或另一张授权表动态取值，需要另定可信来源、变更生效与撤权规则。

### 先确认这条规则的实际范围

下表只描述这个角色单独授予的行。假定账号字段是字符串，渠道比较按目标数据源的比较规则执行。

| 渠道 | 账号 | 本角色可见 | 原因 |
|---|---|---|---|
| GDT 或 OCEAN | 其他账号 | 否 | 两个分支均不成立 |
| GDT 或 OCEAN | xxxxx | 是 | 账号例外覆盖两个渠道 |
| 新增渠道 NEW | 其他账号或 NULL | 是 | 渠道不在排除清单 |
| NULL | 其他账号 | 否 | 渠道条件结果未知，账号不匹配 |
| NULL | xxxxx | 是 | 账号分支成立 |

**新增渠道默认可见**。若新渠道须审批后才能开放，应继续使用允许清单。空字符串也要单独验证，SQLite 样例中空串可见。按 [SQL 的 NULL 规则](https://www.postgresql.org/docs/current/functions-comparisons.html#FUNCTIONS-COMPARISONS-NOT-IN)，只有整个条件为 TRUE 才授予行。禁止列表中写 NULL。例外若只适用于 GDT，第二分支应写成 `(channel_name = 'GDT' AND account_id = 'xxxxx')`。

## 当前设计与缺口

探查基线为 `lucy-v0.42` 的 `ef611447`。既有边界见[权限与授权体系总纲 §4](../../design/design-2026-12-12-permission-authorization-architecture-spec.md)、[行级策略 Spec 99](../../../webui/docs/99-access-control-p1-row-policy-spec.md) 和[个人行限制 Spec 100](../../../webui/docs/100-access-control-p15-agent-constraints-spec.md)。

| 环节 | 已有行为 | 本需求要改的地方 |
|---|---|---|
| [角色抽屉](../../../webui/src/components/RoleRowPolicyPanel.tsx)与[预览](../../../webui/src/components/admin/RowPolicyDnfPreview.tsx) | 只可选等于、属于。部分格式化逻辑将所有非等号条件显示为属于 | 增加条件输入、分组和排除语义，避免显示反义或回写丢失 |
| [角色保存](../../../webui/server/admin/roles.ts)与[模板展开](../../../webui/server/admin/row-policy-templates.ts) | 只识别 template、predicates。模板与手写条件合成单个 AND 列表 | 旧模板应用到整个表达式，保留引用和分组 |
| [策略编译](../../../webui/server/proxy/row-policy.ts)与[按来源投影](../../../webui/server/proxy/acl.ts) | parseRowPolicyShape 仅接受 eq、in 和标量值。已有 orArms 可合并多个角色，但 bySource 和 scopedGrantForSource 每个来源构造单个 AND 分支 | 从绑定、投影到摘要都保留分支边界，不能先摊平再重组 |
| [个人行限制](../../../webui/server/proxy/agent-constraints.ts)与[查询交集](../../../webui/server/proxy/row-policy.ts) | 前者把非 eq 按正向集合求交，后者只识别 eq、in | 分别处理允许集与排除集，不能把排除项当成允许项 |
| [MCP 代理](../../../webui/server/proxy/mcp-proxy.ts)、[Hive](../../../webui/server/hive/row-policy.ts)与[明细过滤](../../../webui/server/proxy/detail-fetch-filters.ts) | 代理将强制谓词编译至 KTX filters。Hive 另验聚合前的 WHERE。冻结明细有独立的条件绑定和输出逻辑 | 同一份强制条件必须覆盖所有执行路径，单改前端或编译器会漏掉其他消费者 |

当前无法精确表达该规则。拆成两个角色可以做并集，但仍只能枚举允许渠道，未来新增渠道的行为也会改变。仅补一个「不属于」选项会把两条条件按 AND 执行，恰好挡住需要例外的账号在 GDT、OCEAN 上的行。

## 推荐方案

### 1. 同一份策略，两种编辑方式

保留现有简单表单。治理方可在当前表的抽屉中切换到「SQL 条件」，粘贴表达式，按当前表补全字段。只接受条件本身，无需写 WHERE。解析失败时标出出错位置并保留草稿。预览显示以下三层信息。

1. **本角色**。分两组展示「渠道不属于 GDT、OCEAN」或「账号等于 xxxxx」。提示新增渠道、NULL 及账号例外覆盖范围。允许用合成样例解释每个分支，不读取真实业务明细。
2. **角色合并**。按实际受影响的 Agent 展示同来源的其他授权。如果另一个角色已授予全部行，明确指出该角色及其影响。若需求是让某个人在所有角色下都不能看到某些行，角色内排除无法保证这一点，需另评估个人行限制。
3. **最终行约束**。叠加个人行限制，展示变更前后的条件、确认影响范围。不能证明范围只缩小时，提示可能扩大。局部预览不能代替完整保存确认。

只有一个正向 AND 分支且能无损回写时才允许切回旧表单。复杂策略保留 SQL 编辑和分组预览。旧客户端遇到不认识的策略时禁止覆盖。编辑为空须报错，清除限制须显式选择「全部行」并走原确认流程。向导批量套用、复制角色、模板更新同样不得默默清空复杂策略。沿用现有导航。

### 2. 用受限语法表达授权

首期建议只开放授权角色的表级条件。SQL 输入和结构化请求都经过同一套服务端校验。

- 支持当前表的行级字段、`=`、`IN`、`NOT IN`、`AND`、`OR` 和括号。AND 优先于 OR。首期要求表达式能直接表示为「组间 OR、组内 AND」。例如 `A OR (B AND C)` 可用，`A AND (B OR C)` 提示改写为 `(A AND B) OR (A AND C)`，避免后台自动分配展开。此处 A、B、C 各代表一个完整比较条件。
- 右值仅接受带类型的字符串、安全整数与有限小数和布尔字面量（精确词法与无损往返边界以功能 Spec §2 为准）。列表非空、同类型、不得含 NULL。保留引号内空白、前导零和字符大小写，字符串内单引号用双写表示。字段沿用 Spec 99 与现有绑定器的 ASCII 安全标识符规则，按字段目录绑定，拒绝跨表、度量与无法证明为行级的字段。新表达式需要确认字段类型、排序规则和引擎支持，不依赖隐式类型转换。
- 词法与语法完整解析，限制输入字节数、嵌套深度、列表长度和总节点数。拒绝常量对常量、子查询、函数、任意 NOT、注释、分号、动态变量及未消费的尾部内容。字段必须从目录解析，适配器能绑定参数时优先绑定，KTX 字符串载体只由 Lucy 按受支持方言从已校验节点生成。参考 [OWASP SQL 防护建议](https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html)。
- 暂不扩展个人行限制和行策略模板本身的语法。现有模板仍作为共同条件作用于每个分支。保留受保护来源对用户查询形状的限制，客户端不能通过 MCP 提交授权表达式。查询侧 OR 与 JOIN 的讨论另见 [REQ-0137](REQ-0137-rls-controlled-analytical-query-shapes.md)。身份宏等动态授权见[既有冻结边界](../../access-control/adr-post-p15-roadmap-freeze.md)。

若后续确实需要非固定取值，建议按业务来源分别评估。每个人的账号不同但变化少时，可先用现有个人行限制配置静态收紧，不能借此给某人额外放行。若要让例外账号随身份变化，需要在例外分支中绑定经服务端验证的身份属性，缺失时拒绝，禁止由问数请求传值。若名单由业务系统维护，需要定义授权名单的发布版本、失效时间、刷新失败处理和撤权时限，再决定如何接入。两项都不纳入首期。

### 3. 存储结构与合并语义

下例是建议的数据格式，当前版本不能加载。保留旧 `row_policy.predicates`，老配置无需迁移。新格式仅持久化带版本的条件组，编辑时由结构反向生成规范 SQL。禁止同时写两种内联形态。模板引用仍可单独保留。

```yaml
row_access: scoped
row_policy:
  version: 2
  any_of:
    - all_of:
        - { field: channel_name, op: not_in, values: ['GDT', 'OCEAN'] }
    - all_of:
        - { field: account_id, op: eq, value: 'xxxxx' }
```

以已获授工具和来源为前提，计算顺序如下。没有模板或个人行限制时对应项为 TRUE。

```text
本角色授予 = 模板 AND (条件组 1 OR 条件组 2 OR …)
有效行授予 = 同一来源上各角色授予的并集
最终行约束 = 有效行授予 AND 个人行限制
查询可见行 = 最终行约束 AND 用户过滤条件
```

例如模板限定 `region = 'CN'`，个人行限制为 `team = 'A'`。只持有本角色时，例外账号也必须同时满足这两个条件。任何来源绑定失败、空组、未知版本或无法执行的操作符均拒绝，不能删掉一个条件后继续执行。角色中的「全部行」只吸收角色并集，个人行限制依然有效。

### 4. 实现时需同时解决的四件事

1. **保留分支身份**。按连接、Schema、来源及物理表核实目标。按来源保存分组，绑定前后都不能把多个组还原为单个谓词列表。规范形对组内叶子排序并精确去重、去重完全相同的组；组顺序保留用于展示，摘要与计数用规范键，不跨组分配展开。角色摘要、保存确认证明、授权缓存、行权限视图与审计要区分操作符、值类型及分组关系。即使叶子相同，AND 改 OR 也要作废旧确认。诊断和问数侧只披露必要摘要，隐藏策略值；Explain、错误、报告、重试回执与审计不得返回策略值（value／values）、条件原文或规范 SQL，旧格式与 v2 同规则，治理侧授权编辑仍按原权限展示；须区分策略账号字面量与用户合法查询返回的业务字段，并明确 Explain 旧载荷和单测的调整及兼容方式。
2. **按分支求交**。同字段先对所有等于、属于取交集，再扣除各排除集的并集。仅有排除条件时保留原谓词。比较规则或排序规则无法证明一致时不提前裁掉分支，仍须完整下推条件。仅在所有分支都可证明冲突时按既有规则拒绝。权限冲突与查询条件冲突分开诊断。例如用户只筛 GDT 时例外账号仍可能有行，同时筛 GDT 和其他账号时才与示例的两个分支都冲突。
3. **防止规模放大**。当前 `roleArmsForGrant` 直接计数 `orArms`，首期沿用其每来源 16 分支上限，两个组占两个分支。保留个人限制 16 条、每组 32 条、最终分支 64 组、总谓词 512 条等既有限额。模板与个人限制计入实际各组开销，剪枝前检查。预览给出超限项、实际值和上限。大角色重复保存不得增加分支数，见 [REQ-0172](REQ-0172-wide-role-cartesian-elimination.md)。
4. **保持执行一致**。KTX 输出优先使用 `NOT (字段 IN (...))`，在整条策略外加括号再与用户过滤相交。Hive 保留[聚合前强制谓词结构校验](../../../webui/server/hive/ast-check.ts)。冻结明细单独扩展服务端强制条件绑定，避免顺带扩大用户筛选语法，分区边界仍须独立成立。同一 canonical source 的行授予必须在所有已授权工具与角色之间按来源统一合成，结果与工具、角色顺序无关，禁止按工具各自计算或首次出现覆盖；预览、查询、解释、内部授权查询、重试与报告复用同一最终行约束。类型、排序规则及字面量安全须有带版本的权威元数据证明；缺失、漂移或无法证明时不得提前剪枝，并在保存或分派前拒绝受影响请求。保存前检查目标路径的表达能力，存在不支持的路径时保留已生效配置并指明原因。运行期发现漂移时在取数前拒绝受影响请求。

5. **明确确认并发与绑定层次**。确认必须区分硬绑定（目标角色候选、操作意图、编辑基准、复制源、模板内容代次、编译与元数据代次、受影响表）与受影响范围绑定（受影响 Agent、其在该来源的其他角色行授予与个人限制摘要）。相关依赖、目标角色或元数据变化必使旧确认失效；与目标角色和受影响依赖无关的其他角色或全局版本漂移仅作诊断，不得单独否决合法确认。有 proof、无 proof、快速确认与严格重算四路径遵循同一语义，无法证明无关时退回严格重算并重新确认。预览保持默认完整展示、`requestedOnly` 仅展示不签确认、`confirmationOnly` 完整走查但 `tables` 为空及双标志优先语义。

6. **统一持久加载与降级接管**。`row_policy.version` 是条件结构版本，与角色 `permission_model_version` 独立且须满足其要求（generation 1 禁用 scoped）。外部配置、导入、恢复与运行期重验必须对未知版本、空组、同时出现 `predicates` 与 `any_of`、未知键以及持久化 `sql_condition` 一律拒绝受影响授权（fail-closed），不得静默丢弃条件或退化为全部行；无关来源的合法查询继续可用并给出可执行修复原因。任何旧版本程序遇到 v2 或未知版本必须按未知结构拒绝，不得解释为空策略；存在不可无损转换的 v2 时，由降级前治理／运维检查入口阻止旧版本接管并给出转换或恢复路径。

## 本次探查证据

2026-12-15 使用合成表 `db.src AS t` 和虚构数据，没有访问业务数据库。以下只验证局部语义与编译行为，未执行产品 UAT。

| 探查 | 结果 |
|---|---|
| 调用现有 parseRowPolicyShape 和强制条件编译函数 | eq 成功，not_in 返回 `row_policy_op_forbidden`，直接传 or 返回 `row_policy_invalid_key`，输出层独立拒绝 not_in |
| 在内存中将假设的新操作符交给现有 isAndGroupUnsatisfiable | 与 GDT 等值相交被判为无冲突，与 OTHER 等值相交被判冲突，恰好相反。当前入口已拒绝该操作符，此为扩展风险 |
| SQLite 内存库执行原始表达式 | 10 个组合覆盖两个排除渠道、例外账号、新渠道、NULL 和空串，结果见前表 |
| SQLite 内存库对照两种表达式及分组下推 | 5 种渠道 × 3 种账号 × 2 个地区 × 2 个团队 × 2 个批次，共 120 行。原式与显式括号写法逐行比较，包括未知值，差异 0。叠加模板 CN、个人限制 A、用户筛选第 1 批后，整体相交与分支分别相交均返回预期的 9 行，其中 5 行账号为 xxxxx |
| 本机 KTX 0.16.0 经 Lucy [编译桥](../../../webui/server/hive/compile-bridge.ts)生成 Hive、MySQL 聚合 SQL | 在示例之外追加 `AND t.region = 'CN'`。直接输入 `t.channel_name NOT IN (...)` 时两个方言均输出 `NOT t.channel_name IN (...)`。Hive 校验将前者解析为带否定标记的 IN，将后者解析为一元 NOT 包裹 IN，返回 `hive_sql_forced_predicate_missing` |
| 同一编译样例改用 `NOT (t.channel_name IN (...))` | 两个方言均保留明确括号，Hive 结构校验通过。单元素列表也通过。未在 HiveServer2 或 MySQL 实库执行 |

## 评审入口

2026-12-15 由探查进入 v0.44.0 草案。以上保留原始场景及探查依据。语法、适配器、交互、画像与验收编号以[功能 Spec](../../specs/lucy-20261215-row-policy-sql-conditions-spec.md)为准，主干集成与基线复核见[范围单](../../releases/v0.44.0-scope.md)。本次授权提交并推送文档分支，不含产品开线或运行代码。

2026-12-15 经 Codex 独立复核后修订文档至 Spec／Plan v0.2：补齐确认并发绑定、跨工具同来源合并、诊断脱敏、元数据证明、持久加载与降级接管、撤权失败与重放六项合同，以及画像六列表与产品级结论、数值与标识符兼容边界、预览三模式、限额计数和术语同步；验收扩至 SC-01 至 SC-18，见[用例](../../qa/uat/suites/row-policy-sql-conditions/cases.md)。仍为 S1 草案，未获开发授权，未执行 UAT。

2026-12-16 按 REQ-0275 主干规范将文档迁至 `origin/main` 基线（替代分支 `docs/req0273-row-policy-sql` → `main`）：原 `docs/v0.44-row-policy-sql` 保留为来源，范围单与 Plan 的目标分支改为 main 单任务短分支 + PR，功能合同内容不变。

2026-12-16 补齐交互六问 Q1–Q6 并按 Codex 独立终审修订至 Spec／Plan v0.5：闭合受控旧版清单（`v0.42.x`/`v0.43.x`）、降级维护写窗与逐笔预推预期摘要链（严禁事后采当前态，覆盖末笔转换后篡改窗，SC-17）；补齐检查点起始水位与原子结束水位 `(target_end_seq, target_end_hash)`、链式哈希与完整 `canonical_replay_payload`、四类完整性阻断及切回前冻结写窗零增量同步（SC-18）；明确 Explain 脱敏白名单骨架 `{field, op, valueCount, redacted: true}` 与旧客户端兼容验收（SC-15）；定值输入硬上限并补齐编译输出超 4 MiB fail-closed 兜底、对齐 `UAT-MIP pr` 绝对上限与中位数口径（SC-12）。

2026-12-17 终候选 `33bf71ab` 隔离 lean 复验（[跑次](../../qa/uat/suites/row-policy-sql-conditions/runs/2026-12-17-33bf71ab/report.md) · [首轮底账](../../qa/uat/suites/row-policy-sql-conditions/runs/2026-12-16-80f2c892/report.md)）判定 **PASS WITH FINDINGS** 并收口 S5（功能合同；≠ 可上线；≠ 发布取证）：首轮 BLOCKED 的 SQL-12 R0 规模基线＋`UAT-MIP pr` MCP lane、SQL-17 三步降级与旧解析器直读、SQL-07 Hive 冻结明细及 E16／E22 浏览器故障注入均已闭合；保留 Finding 见[收口记录](../../reviews/2026-12-17-req0273-s5-closure-record.md)。
