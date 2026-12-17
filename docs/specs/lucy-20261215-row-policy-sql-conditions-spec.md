# 行级策略自定义 SQL 条件 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能 Spec / v0.5 |
| 稳定 ID | [REQ-0273](../backlog/entries/REQ-0273-row-policy-sql-conditions.md) |
| 日期 | 2026-12-16 |
| 目标版本 | [v0.44.0](../releases/v0.44.0-scope.md) |
| 台账号 | 无 |
| 阶段 | S5 |
| 状态 | S5｜功能合同已收口（2026-12-17 隔离 lean 复验 [PASS WITH FINDINGS](../qa/uat/suites/row-policy-sql-conditions/runs/2026-12-17-33bf71ab/report.md)：SQL-01 至 SQL-18 全项有终候选或合同允许的隔离替身／定向单测证据，首轮 BLOCKED 的 SQL-12／SQL-17／SQL-07 与 E16／E22 已闭合；保留 Finding 见[收口记录](../reviews/2026-12-17-req0273-s5-closure-record.md)）；≠ 可上线；≠ 发布取证 |
| 收口范围 | 功能合同 SC-01 至 SC-18；不含发布取证与整版上线 |
| 授权边界 | 功能合同已收口（S5）；本条收口不表示可上线。 |
| 测试套件 | [UAT-SUITE-ROW-POLICY-SQL-CONDITIONS](../qa/uat/suites/row-policy-sql-conditions/suite.md) · PASS WITH FINDINGS（[2026-12-17-33bf71ab](../qa/uat/suites/row-policy-sql-conditions/runs/2026-12-17-33bf71ab/report.md) · [首轮底账 2026-12-16-80f2c892](../qa/uat/suites/row-policy-sql-conditions/runs/2026-12-16-80f2c892/report.md)） |
| 架构对齐 | AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 · 治理面 §2 · AR-05 |
| 关联 | [实施计划](../plans/lucy-20261215-row-policy-sql-conditions-plan.md) · [验收套件](../qa/uat/suites/row-policy-sql-conditions/suite.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：治理方能在同一角色的一张表上配置渠道排除与账号例外，预览、保存后回读和合法查询遵守同一组行级条件。
- 本条出口：SC-01 至 SC-18 覆盖治理入口、纯 MCP、合并效果、拒绝路径、并发确认、跨工具同来源、诊断脱敏、元数据证明、持久加载和兼容回退。
- 不在本条出口：任意 SQL、个人行限制新语法、动态授权、用户查询形状放宽、全库旅程和整版发布取证。
- 上线关系：本条收口不表示可上线。

## 1. 业务语义与边界

输入示例为单表布尔条件，不写 WHERE。

```sql
channel_name NOT IN ('GDT', 'OCEAN') OR account_id = 'xxxxx'
```

| 渠道 | 其他账号 | xxxxx | 账号为 NULL |
|---|---|---|---|
| GDT 或 OCEAN | 不可见 | 可见 | 不可见 |
| 新渠道 NEW | 可见 | 可见 | 可见 |
| NULL | 不可见 | 可见 | 不可见 |

只授予条件为 TRUE 的基行。空串按来源真实比较语义执行，不能转成 NULL。提示新渠道默认可见、例外覆盖两个渠道和未知渠道。若例外只适用于 GDT，应将第二组写为 `(channel_name = 'GDT' AND account_id = 'xxxxx')`。

沿用[授权总纲 §4、§8](../design/design-2026-12-12-permission-authorization-architecture-spec.md)、[治理面提交及读取分离](../roadmap/lucy-20261209-governance-plane-unified-architecture.md)和[架构框架](../roadmap/lucy-20261212-product-architecture-framework.md)。对[Spec 99](../../webui/docs/99-access-control-p1-row-policy-spec.md)只增角色内联条件语法与分支表达，对[Spec 100](../../webui/docs/100-access-control-p15-agent-constraints-spec.md)扩展分支计数和求交。保留来源身份、用户过滤限制和[自动强制执行](lucy-20261120-row-policy-automatic-enforcement-spec.md)。身份宏、字段对字段比较、名单子查询与[查询侧 OR](../backlog/entries/REQ-0137-rls-controlled-analytical-query-shapes.md)另议。

### 1.1 第一性原理检查

| 问题 | 结论 |
|---|---|
| 本条生效后，最终用户（含纯 MCP）原先能完成的主任务是否仍能完成？ | 是。旧策略、旧客户端与纯 MCP 查询路径不变（§3.5、SC-09）；未启用新语法的来源不受影响（§5）。SQL 条件是治理方新增的可选编辑方式，不改变现有问数请求形状。 |
| 若增加拒绝／门禁，逃生或钉选路径是否在同一部署实况下可执行且纳入必做 UAT？ | 是。新增拒绝均发生在治理写入或受影响请求分派前：非法条件保留原策略并给出位置／原因（SC-02），降级不可转换时阻止旧版本接管并给出转换或隔离恢复路径（SC-11、SC-17）；不新增问数侧门禁。 |
| 验收是否同时覆盖「约束触发」与「合法路径成交」？ | 是。SC-02 将拒绝与原授权可用成对验收；SC-06、07 对照独立真值同时验例外可见与越界不可见；SC-13 成对验收无关变化成功与相关变化拒绝。 |
| 是否避免把「宿主缺席／凭据缺席」记成用例前置 BLOCKED 从而掩盖产品不可用？ | 是。部署实况显式包含纯 MCP（Cursor／Claude／WorkBuddy 等）、WebUI 治理控制台和 Docker compose 单机，不依赖宿主 attestation；BLOCKED 仅用于真实引擎或隔离环境缺失，见 §6 与套件判定。 |

## 2. 可输入的条件

仅在已有角色管理权限下，为明确选中的表填写。首期新增写入支持明确 names 的单来源选择器。旧前缀、整库、动态目录范围仍走原编辑路径，不隐式把多表选择器拆成新授权。一个表自身不可解析时，用户仍可取消草稿继续用旧策略。

```text
expression := conjunction (OR conjunction)*
conjunction := atom (AND atom)*
atom := comparison | '(' expression ')'
comparison := field '=' scalar | field [NOT] IN '(' scalar (',' scalar)* ')'
field := identifier | identifier '.' identifier
scalar := string | number | boolean
```

- 词法识别大小写无关的关键字（AND、OR、NOT、IN、TRUE、FALSE）、当前表标识符、SQL 单引号字符串（单引号双写）、数值和布尔值。仅字符串内可出现关键字或标点作为数据。全量消费输入。拒绝语句、注释、函数、通用 NOT、空组、空列表、NULL 字面量及跨源引用。禁止将不可识别输入拼入查询。
- **字段标识符**：沿用 [Spec 99](../../webui/docs/99-access-control-p1-row-policy-spec.md) 与现有绑定器（`row-policy.ts` 的 `SAFE_IDENT`／`SAFE_QUALIFIED`）的 ASCII 安全标识符规则：`^[A-Za-z_][A-Za-z0-9_]*$`，或与当前来源一致的 `sourceName.field` 限定形态。首期不引入引号／反引号标识符，不支持中文、空格或特殊字符列名；字段名与关键字重名、字段名不符合安全标识符或限定符指向其他来源时，拒绝该字段的 SQL 条件编辑并给出原因。字段匹配大小写按既有目录绑定的 `normalizeRef` 规则，绑定结果使用目录字段名；规范 SQL 回写只输出通过既有安全标识符校验的字段并保留目录显示大小写。
- **字符串与数值**：字符串按目标方言单引号双写，保留引号内空白、前导零、大小写与空串（`''` 合法，表示空字符串，不等同 NULL）。数值字面量接受可选负号的十进制安全整数和有限小数（`-?(0|[1-9][0-9]*)(\.[0-9]+)?`），解析后必须是有限且可与既有 JSON number 无损往返的值；拒绝前导零、指数、NaN／Infinity、超出安全整数范围或无法无损表示的小数。布尔值仅 `TRUE`／`FALSE`。列表非空、同类型且不得含 NULL。
- **兼容旧值**：旧配置中既有的任意 number（含超出上述范围的小数）、混合类型列表、首尾带空白的字符串由旧表单与旧解释路径原样保留，无编辑不得改写。只有能无损映射为上述字面量的条件才允许切换到 SQL 条件编辑；不能无损表示时标明原因并禁用切换（E10），不强行重写。旧表单编辑不得把未修改条件做字符串化、trim 或过滤空值后写回；仅用户主动编辑的条件按原类型与规则写回。
- **去冗余与规范形**：同类 AND、OR 可去冗余括号，AND 优先。规范化后只接受 OR 下的 AND 组。拒绝 `A AND (B OR C)`，提示显式写成两个组，禁止无界乘法展开。这里 A、B、C 表示完整比较。只含一个条件也合法。规范形定义：组内叶子按 `(field, op, 带类型值)` 排序并精确去重；完全相同的组去重；组顺序保留输入顺序用于展示；摘要与计数以排序后的规范键计算。规范化不改变语义，不跨组分配展开。
- **类型、排序规则与字面量安全**：字段由当前连接、Schema、来源和物理表绑定，须可证明为行级，拒绝度量及歧义字段。类型与比较语义必须来自带版本的权威元数据（来源列类型、字符集／排序规则或引擎比较语义）。类型须与来源列匹配、列表同型。元数据缺失、类型不明、版本过期或无法证明排序规则和字面量可安全传递时，禁止新增该条件；不能证明引擎等价时不得提前剪枝，必须完整执行原条件；仍不能证明强制条件可正确执行时，在保存或分派前拒绝受影响请求。元数据与能力代次纳入确认摘要（§3.4），其变化使旧确认失效。新语法不改变旧值精度和既有字符串。
- **限额**：正式确定单表输入硬上限为每表输入最多 8192 UTF-8 字节，括号深度 8，单列表 100 项，单值 256 UTF-8 字节，每表累计 512 个输入值（仅计用户输入的内联条件值，不含模板与个人限制）。结构化请求对规范化表示应用相同限制并在递归前检查规模。绑定后的执行限额独立沿用既有常量：每来源角色分支 16、个人限制 16 条、单组 32 条、最终 64 组、总量 512 条谓词，模板／内联组／角色并集／个人限制按展开后实际谓词计数，顺序为绑定→组内精确去重→限额→剪枝。上述参数约束输入与展开规模，不承诺多角色展开后的完整编译桥响应（含计划元信息、操作符、括号与完整 SQL）在所有组合下必然低于编译桥 `4 MiB`（`DEFAULT_MAX_OUTPUT_BYTES`）硬限；当实际编译输出超过 `4 MiB` 或目标引擎 SQL 长度上限时，必须在保存或分派前 fail-closed 拒绝（返回 `row_policy_limit_exceeded` 或 `row_policy_capability_unsupported`）并保留原授权可用，治理方通过拆分角色、收窄条件或保留旧策略路径处理。旧格式保留原限制。实现阶段 `SQL-12` 须在 MySQL 与 Hive 两个承诺引擎上分别对输入／执行边界值及超一值做实库编译与执行验证，并执行 `UAT-MIP pr` 判定绝对上限与中位数达标；若触发 `UAT-MIP pr` 红线只允许收紧上限并同步修订合同，禁止私自放宽。

## 3. 数据合同与读写路径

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

1. **存储**。旧 `predicates` 视为一个 AND 组，无需迁移。新格式只保存带版本的非空分组及可选 `template` 引用。两种内联形态互斥，未知键、版本、缺失操作数、同时给 value 和 values 一律拒绝。模板和个人行限制沿用原解析入口，禁止因共享类型而接受新操作符。无编辑不得改写旧格式。`row_policy.version` 是条件结构版本，与角色 `permission_model_version` 独立：v2 仍须满足角色权限模型要求（generation 1 禁用 scoped／row_policy；只有支持 scoped 的权限模型版本可写 v2），两者均按既有写入与加载校验拒绝不兼容组合。
2. **持久配置加载与接管**。外部配置、导入、恢复以及运行期重验使用与保存相同的结构校验：未知 `row_policy.version`、空组、同时出现 `predicates` 与 `any_of`、未知键一律拒绝受影响授权（fail-closed），不得静默丢弃条件、忽略 `any_of` 或退化为全部行；临时 `sql_condition` 出现在持久配置、导入或恢复中时作为非法策略拒绝，不得保存或执行原文。受影响角色／来源给出可执行修复原因，无关来源的合法查询继续可用。**受控旧版本接管边界与三步降级写窗**：本合同仅承诺受控前序版本 **`v0.42.x` 与 `v0.43.x`**（其 `parseRowPolicyShape` 实测拒绝未知键 `version`/`any_of`，遇到 v2 时对受影响授权 fail-closed，不退化为全部行），不宣称能约束未登记历史二进制或绕过规程的外部工具。受控降级必须按三步规程执行：① **进入降级维护写窗**：冻结全部常规治理写入（角色／模板／个人行限制的 `POST`/`PATCH`/`DELETE` 与批量向导写接口），仅开放带显式降级维护凭据的**受控降级转换专用写入**（串行执行，且仅允许将可无损转换的 v2 条件还原为等价旧格式 `predicates`，禁止新增 v2、放宽权限或修改无关角色），记录停写后初始配置快照与摘要 `pre_digest`（作为 `expected_digest_0`）；② **扫描与预期摘要链转换**：运行新版内置降级前检查入口扫描全部持久配置（含角色、模板引用、草稿与待重放事务）识别全部 `row_policy.version >= 2`。存在不可无损转换的 v2 时检查入口返回非零并**阻断受控降级**；全部可无损转换时，按确定顺序执行 `N` 笔专用串行转换——第 `i` 笔（首笔 `i=1` 强制绑定 `expected_digest_0 = pre_digest`）在落盘前先基于上一步已验证预期状态与本笔已批准转换**预先计算出 `expected_digest_i`**，写入时以原子 CAS 校验 `current_digest === expected_digest_{i-1}` 才落盘并核验实际摘要等于 `expected_digest_i`；任一步不匹配立即中止。全部 `N` 笔完成后，以预先推导出的 `expected_digest_N` 作为 `expected_post_digest`（**严禁**事后读取未经验证的当前配置状态作为预期摘要）；③ **复扫与摘要核验**：在维持冻结写窗下复扫确认 `v2_count === 0` 且实际配置摘要严格等于 `expected_post_digest`（防止最后一笔转换后、切换前的非授权篡改），方允许切换至 `v0.42.x`/`v0.43.x`（SC-11、SC-17）。若绕过检查入口直接以 `v0.42.x`/`v0.43.x` 启动含 v2 配置，由旧版解析器对受影响角色 fail-closed 兜底，但该操作不视为受支持降级路径。
3. **编写**。仅在治理请求的单表 `row_policy` 内接受临时形态 `{sql_condition: <text>, template?: <name>}`，与持久化条件形态互斥。服务端解析、绑定和规范化后才进入预览。磁盘、MCP 输入和日志不接受或保存这份原文。允许结构化 v2 走同一校验。GET 角色详情返回分组；仅可无损生成规范 SQL 的策略提供 SQL 编辑切换，不能无损转换时说明原因并禁用切换，仍可用旧表单或只读展示。
4. **预览**。复用 `POST /api/admin/roles/preview-row-policy`，保持三种模式：默认完整预览返回完整逐表展示并仅在完整成功时签发确认；`requestedOnly` 只遍历并展示请求的表、不签发保存确认（同时置 `confirmationOnly` 时 `confirmationOnly` 优先，仍走完整走查）；`confirmationOnly` 走完整确认路径但不保留或返回逐表展示（`tables` 为空），只返回确认所需结果与首个失败摘要。保存确认只来自完整路径（默认或 `confirmationOnly`）。展示含规范化条件组、字段定位、授权影响与警示。保留现有鉴权、字段裁剪和范围限制。错误沿用现有响应结构，新增原因沿用 `row_policy_*` 前缀并返回位置或组号，不回显策略值、字面量或原文：`row_policy_sql_syntax_error`（语法／未全量消费）、`row_policy_group_not_dnf`（非 OR-of-AND 分组）、`row_policy_type_mismatch`（类型、列表同型或字面量）、`row_policy_capability_unsupported`（引擎、路径或元数据能力不支持）、`row_policy_limit_exceeded`（输入规模；执行限额沿用 `final_rows_limit_exceeded` 与 axis）、`row_policy_roundtrip_unavailable`（不能无损往返 SQL）、`row_policy_version_unsupported`（未知结构版本）；既有 `row_policy_invalid_key`、`row_policy_op_forbidden`、`row_policy_field_unresolved` 等保持稳定。
5. **确认**。角色创建、更新、复制、删除沿用现有 POST、PATCH、DELETE 流程和 `rowPolicyConfirmation`。完整候选使用规范化结构。确认绑定必须显式区分层次，且在后端写窗内以最新权威源重算：
   - **硬绑定**：目标角色候选摘要（规范化分组、版本、来源、各组边界、操作符、带类型值、表身份）、操作意图（create／update／copy／delete）与编辑基准、复制源版本、引用模板内容代次、编译输入代次（来源映射、启用表、manifest／overlay、目录能力、列类型与比较元数据）以及受影响表集合。
   - **受影响范围绑定**：受影响 Agent 集合，以及这些 Agent 在受影响来源上的其他角色行授予摘要与个人行限制摘要。只要这些依赖或分组、模板内容、基准、复制源、元数据／能力代次发生变化，旧确认必须失效，拒绝后保留原授权并要求重新预览。
   - **无关漂移**：与目标角色和受影响来源／Agent 依赖无关的其他角色或全局访问／策略版本上涨只作诊断，不单独否决已满足硬绑定的合法确认，快速确认／proof 可继续成功；不得因无关写入误拒合法并发编辑。
   - **四路径一致**：有 proof、无 proof、快速确认、严格重算遵循同一绑定与失效语义；无法证明无关或任一受影响依赖变化时退回严格重算并重新预览确认，不得存在更宽松路径。
6. **兼容**。涉及已有 v2 的策略替换、删除或降为全部行，必须携带对该 v2 基准的显式编辑意图和完整确认，缺失即拒绝。描述等无关局部修改原样保留未知部分。旧客户端、批量套用、向导、导入和复制均不得丢组；模板更新、复制、批量修改已有 v2 必须走同一校验与确认机制。清空输入报错，退回全部行须显式解除内联及模板限制并重新确认。
7. **可见性、撤权失败、恢复与重放**。持久提交、执行生效和展示刷新分开呈现；确认运行态后才可显示已生效，运行确认与展示发布任一成功不得冒充另一方成功。已提交但结果待确认时按操作 ID 查询，禁止盲目重复写；提交后进程中断再以同一操作 ID 重试不得重复执行或生成第二笔业务提交，同一操作 ID 携带不同候选或分组必须拒绝。已提交的收窄或撤权不得因运行确认超时、发布失败退回旧宽权限；旧缓存、报告、挂起请求和重试在恢复、发送前按当前权威重验并按 AUTH-08 处理，禁止向旧身份继续送达结果。**检查点与撤权恢复完整性合同**：① **起始水位**：写入 v2 前建立的检查点须一并持久化当前授权快照、起始单调水位 `checkpoint_seq`、`checkpoint_at`、检查点末条日志哈希 `checkpoint_log_hash` 及快照 SHA-256 校验和；② **结束水位与链式可重放日志**：其后每次授权持久提交（含角色修改、收窄、撤权与删除）须在同一持久事务中原子推进权威结束水位 `latest_committed_seq` 与末条链哈希 `latest_log_hash`，并落盘一条不可篡改的链式日志记录 `{ seq, prev_hash, entry_hash, operation_id, committed_at, op_type, target_subject, canonical_replay_payload }`（其中 `entry_hash = SHA256(prev_hash || seq || operation_id || canonical_replay_payload)`，`canonical_replay_payload` 须包含重放撤权所需的完整目标主体与目标状态／操作参数，日志保留期覆盖对应检查点生命周期）；③ **四类完整性阻断**：隔离环境恢复检查点前，必须先从当前权威状态读取可信结束水位 `(target_end_seq, target_end_hash)`，再导出 `checkpoint_seq < seq <= target_end_seq` 全部记录并校验连续性与哈希链。只要出现**中间序号断档**、**尾部记录截断**（末条 `seq < target_end_seq` 或 `entry_hash !== target_end_hash`）、**哈希链／快照校验和失败或日志不可读**、**`canonical_replay_payload` 缺失或不足以重放**，必须**阻断自动切回**，保持新版修复或经人工逐一核对全部受影响身份与授权后方可放行；④ **切回写窗同步与幂等重放**：完整性通过后按 `seq` 升序幂等重放全部后续撤权（重复重放不报错、不放大权限）。**正式切回前必须先冻结授权写入（恢复冻结写窗）**，并原子核验当前权威水位 `latest_committed_seq === target_end_seq` 且 `latest_log_hash === target_end_hash`；若预演验证后、切回前发生新增提交（水位前进），**禁止直接切回**，必须先在冻结写窗内对增量区间 `(target_end_seq, latest_committed_seq]` 完成同样的完整性校验与幂等重放、直至零增量匹配后方可原子切回。恢复失败或阻断期间未受影响的合法身份仍可按当前有效授权正常查询（SC-18）。
8. **诊断脱敏与旧客户端兼容**。治理侧角色详情、预览与行权限视图在既有管理员权限下可展示编辑所需的策略值与分组；问数侧 Explain、查询错误、报告、重试回执和审计不得输出策略值（`value`／`values`）、条件原文或规范化 SQL 原文。旧格式策略与 v2 同规则。须区分策略配置中的账号字面量与用户合法查询返回的业务字段，不得误伤正常结果。**Explain 脱敏载荷与旧客户端兼容合同**：`lucy_explain_query` 返回的 `forcedPredicateAst` 保持既有外层键 `digests`、`sources`（补充 `armCount`、`predicateCount`）与 `forcedFilters: { or: [{ and: [...] }] }` 嵌套骨架，并新增 `redacted: true`；但彻底移除全部叶子节点的 `value` 与 `values` 字段，仅保留白名单结构 `{ field, op, valueCount, redacted: true }`。`digest` 仅作带服务端结构摘要的版本标识，不得对单值做无盐哈希以防低基数策略值被彩虹表反推。旧客户端依赖 `finalRowsNonTrue`、`forcedPredicateAst.digests`、`forcedPredicateAst.sources`、`forcedFilters.or.length`、`field`/`op` 的主路径继续兼容可用；依赖读取 `value`/`values` 的旧单测与消费者按本安全合同调整为断言脱敏白名单（SC-15）。

## 4. 核心流程（伪代码）

```text
compile(candidate, authority):
  parse bounded input and require full consumption
  normalize groups deterministically (sort/dedupe leaves, dedupe identical groups)
  validate types, collation and literal safety against versioned metadata
  resolve every selector, template and field against authority
  for each canonical source:
    reject ambiguous or incompatible selector and unsupported paths
    for each validated role grant across all tools and roles:
      arms = legacy single group or validated any_of
      bind template AND each group, dedupe exact leaves inside each group
      save grouped arms by source, never flatten across groups
    union valid grants by source independent of tool and role order; all absorbs only the role union
    apply existing source limits before contradiction pruning
    append personal constraints to each arm (all becomes one unconstrained arm)
    drop only arms proven contradictory, deny if scoped and no arm remains
    hash typed group structure, template content generation and metadata/authority dependencies
  return complete candidate and proof only for full successful preview

confirm(confirmation, request, authority):
  recompute latest authority in the write window
  require hard bindings match (candidate, template content, base/copy source, compile metadata, operation)
  reject if any affected source/Agent dependency changed
  treat unrelated global version drift as diagnostic only; never reject solely for it
  if proof or fast path cannot establish all bindings, fall back to strict recompute and re-preview
  on mismatch or inability to prove: reject and retain original authorization

execute(request):
  check complete tool/source capability tuple and protected query shape
  resolve current FinalRows once per canonical source across all granted tools
  strip forged authority fields from request
  if scoped: require nonempty complete forced predicate
  emit (FinalRows) AND (user filters) before aggregation with adapter checks
  deny before dispatch if mandatory enforcement cannot be established or metadata drifted
  recheck current authority on retry, after revocation, and before sending results
  redact policy values from question-side explain, errors, reports, retry receipts and audit
```

授权计算遵循 `OR_角色(模板 AND (组1 OR 组2 …)) AND 个人行限制`。没有授权元组先拒绝。任何非法角色不能被另一个全部行角色掩盖。所有已授权工具与角色对同一 canonical source 的行授予按来源统一合成，结果与工具、角色顺序无关；禁止按工具各自计算后覆盖或取首次出现。按同来源绑定去重后、剪枝前沿用 16 个角色分支、16 条个人限制、单组 32 条、最终 64 组和总量 512 条。两个内联组占两个角色分支。全部行按既有吸收次序执行，个人限制仍然有效。禁止用平铺摘要或空列表表示全部行。

同字段先交正向集合，再扣除排除集合的并集。只有排除集合时保留原条件。不能证明引擎等价时放弃提前剪枝，完整执行原条件。查询交集只在所有组均证明冲突时触发既有通道的空交集处理，不将诊断当成授权。只筛 GDT 时账号例外仍可见。筛 GDT 且账号为其他值时不得返回任何受保护行。

## 5. 适配器与发布边界

| 路径 | v0.44 首批提案 | 失败处理 |
|---|---|---|
| MySQL 经 KTX 的合法明细和聚合 | 由绑定后的结构生成带外层括号的强制条件，not_in 输出 `NOT (字段 IN (...))`。验证字符转义、值类型、空值与重复行 | 不能保证正确编译或元数据证明时不发送，禁止无条件重试 |
| Hive 聚合和现有合法明细路径 | 使用同一结构，验证聚合前 WHERE 中的来源与条件。冻结明细单独绑定服务端条件，保留用户分区边界 | 条件缺失、取反丢失、来源不符、分区不成立或元数据漂移均在分派前停止 |
| 解释、内部授权查询、报告与重试 | 按来源统一合成跨工具授权，使用同一最终行约束。解释只呈现允许披露的脱敏摘要与状态 | 不得切换身份、绕过策略或泄露策略值／条件原文 |
| 其他连接和无法覆盖的路径 | 旧策略原样工作。首期不承诺 v2 写入，新增支持须逐路径补实测 | 阻止不支持的新增绑定并给出原因，运行时能力漂移只拒绝受影响请求 |

首批引擎（MySQL 经 KTX 与 Hive 聚合／合法明细）已于 2026-12-16 获委托人裁决确认，未经实库验证不得标注支持。仅修改 Lucy 适配层。SQL 文本由服务端生成，支持绑定参数的载体优先绑定，其他载体按目标方言验证字面量往返。若某来源已有合法执行路径尚不能强制执行，禁止为该来源启用 v2，不能在上线后封死原有查询。KTX 只编译探查见[需求正文](../backlog/entries/REQ-0273-row-policy-sql-conditions.md)。

类型、排序规则与字面量安全首期以连接 schema 的带版本列类型、字符集与排序规则权威元数据为准；现有字段目录只提供列名与度量集合，不足以证明 `NOT IN` 在大小写不敏感、尾随空格、字符集或排序规则下的排除范围。无法证明时不得提前剪枝；仍不能证明执行正确时，保存阶段拒绝该来源的 v2 绑定或运行期在分派前拒绝受影响请求，并给出可恢复原因（治理方可通过刷新元数据或回退旧策略修复）。跨工具同来源合成、诊断脱敏与撤权失败处理按 §3、§4 执行。

## 6. 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 通过原 MCP 请求和报告按当前执行身份取数，查询形状受限 | 同一路径与请求形状不变；配置新语法的角色按最终行约束可见合法例外行，越界行仍不可见，诊断不含策略值 | 问数面＝／报告面＝ | SC-06、07、08、15 | — |
| P2 治理方 | 单表行级策略只能配 eq／in 的单一 AND 列表，排除加例外需拆角色近似表达 | 单表抽屉可切换「SQL 条件」查看分组、影响范围与预览，旧表单和模板可继续使用 | 权限授权面↑／语义口径面＝ | SC-01 至 04、09、13、16、17 | — |
| P3 运维方 | 旧版本可直接读取现存 eq／in 配置，升级或降级没有策略结构检查 | 运行观察面＝（复用审计与健康接口）；交付运维面在写入 v2 后旧版本不能直接读取该策略，降级前须做兼容检查、转换或恢复 | 运行观察面＝／交付运维面↓ | SC-10、11、17、18 | Docker compose 单机部署与既有运维实况下：写 v2 前建检查点，降级前运行检查入口扫描全部 v2（SC-17）；可无损转换的经治理写入逐来源还原并比对（SC-11）；不可转换时保持可读取 v2 的版本修复，必要时隔离环境恢复检查点并重放之后撤权（SC-11、SC-18）；禁止静默放宽 |
| P4 管理层 | 聚合与计数按授权基行计算，口径不因角色分行改变 | 同样按授权基行聚合；例外范围可在预览与审计摘要解释，不改变业务口径 | 口径质量面＝／业务结果面＝ | SC-05、06、07 | — |

最差方向为 P3·交付运维面 `↓`，触发产品级复核。按 [`user-personas.md`](../governance/user-personas.md) §4.4.3 写明：**该负向不构成「主路径可用性优先」原则的违反**——问数与旧策略主路径不变，旧版本遇到不可读 v2 按 fail-closed 拒绝而非复活宽权限，补偿路径与验收 SC-11、SC-17、SC-18 已挂接；由终审确认降级成本与补偿，不得以 P2 的 `↑` 抵消。

部署实况点名：纯 MCP（Cursor／Claude／WorkBuddy 等）、WebUI 治理控制台、Docker compose 单机。不依赖宿主 attestation；不把宿主或凭据缺席记成用例前置 BLOCKED。

## 7. 验收与夹具

最低充分档为 [lean](../qa/uat/scale-baseline.md)，优先复用隔离卷，小批量自建 120 行数据。详细步骤与断言见[用例](../qa/uat/suites/row-policy-sql-conditions/cases.md)。

| 编号 | 可判定结果 |
|---|---|
| SC-01 | 示例、单条件、AND 优先、括号及标识符／数值字面量解析正确；规范化排序与去重后再读分组和值类型不变；可无损往返，不能无损表示时禁用切换 |
| SC-02 | 非法语法、非 DNF 分组、超限、无权限、跨来源、度量、未知类型、不安全标识符、元数据缺失和未支持引擎被拒并给稳定拒因与位置，原授权可用 |
| SC-03 | 旧表单、新建、编辑、复制、模板、批量和只读展示无丢组、无否定反转、未修改值不被 trim／字符串化，前台覆盖完整元素清单 |
| SC-04 | 三种预览模式及双标志语义正确；局部预览不能保存，完整确认有效；改分组、模板、基准或复制源后旧确认被拒 |
| SC-05 | 角色并集、全部行、个人收紧、仅排除、分支冲突和同名来源隔离符合独立真值 |
| SC-06 | MySQL 纯 MCP 明细和聚合与独立真值一致，例外可查，用户筛选不能放宽 |
| SC-07 | Hive 聚合、合法明细、冻结路径实测一致。缺强制谓词或分区时未分派 |
| SC-08 | 内部调用、报告、用户伪造字段、未包装工具、重试及撤权前后遵守原授权边界；解释遵守 SC-15 |
| SC-09 | 原格式无需迁移，旧客户端不能降级覆盖，重复保存、重启和复制均无乘法放大且规范形／摘要／分支数稳定 |
| SC-10 | 保存失败、运行确认延迟、过期展示、重复提交有真实终态，诊断不含条件值 |
| SC-11 | 回退前识别全部 v2，能无损转换的逐项验证，无法转换时阻止降级，旧授权不得复活 |
| SC-12 | 输入硬上限（8192B／深 8／列表 100／单值 256B／总值 512）与既有执行上限在 MySQL 与 Hive 两个承诺引擎上分别验证边界值合法编译执行与超一值稳定拒因（原授权不变），并验证编译输出超 4 MiB 硬限时 fail-closed 拒绝且原授权可用；下游 64 组／512 总量独立触发限额校验并记录先触发轴；干净写窗授权、浏览器分列计时与 `UAT-MIP pr`（按既有规则判绝对上限与中位数达标）均有证据 |
| SC-13 | 确认绑定与并发：无关角色或全局版本漂移不误拒，受影响来源角色、个人限制、模板、目标角色、复制源或元数据变化必使旧确认失效；proof／无 proof／快速确认／严格重算四路径一致 |
| SC-14 | 跨工具同来源行域合并与工具／角色顺序无关；预览、查询、解释、内部授权查询一致；未授权工具与来源组合仍拒绝 |
| SC-15 | 问数侧 Explain、错误、报告、重试回执与审计不含策略值、条件原文或规范 SQL；Explain `forcedPredicateAst` 保持 `digests`/`sources`/`forcedFilters.or[].and[]` 嵌套骨架并新增 `redacted: true`，叶子仅输出 `{field, op, valueCount, redacted: true}` 且不提供低基数反推哈希；旧客户端主路径可解析且不破 schema；治理侧管理员仍可见策略值；用户业务字段不被误脱敏；旧格式与 v2 同规则 |
| SC-16 | 类型、排序规则与字面量安全由带版本连接 schema 权威元数据证明；元数据缺失、漂移或无法证明时拒写或分派前拒绝且不提前剪枝；边界值与独立只读基准一致 |
| SC-17 | 持久配置加载、导入、恢复与运行期重验对未知版本、空组、混合形态和持久 `sql_condition` fail-closed；v2 与权限模型版本关系正确；受控降级冻结常规治理写、首笔绑定 `pre_digest` 并按预期摘要链预先推导 `expected_digest_1..N`（`expected_post_digest` 不得事后读取当前状态计算），转换中及末笔转换后切换前篡改均被阻断，不可转换 v2 时阻断受控降级，合法转换后复扫 0 残留且严格匹配 `expected_post_digest`，模拟 `v0.42.x`/`v0.43.x` 直读含 v2 配置 fail-closed；无关来源仍可用 |
| SC-18 | 撤权持久提交后运行确认超时或失败不退回旧宽权限；运行确认与展示发布终态分开；同操作 ID 重放不重复执行且不同候选被拒；检查点绑定起始水位 `checkpoint_seq`、结束水位 `(target_end_seq, target_end_hash)` 与链式可重放日志，中间断档、尾部截断、哈希校验失败或重放载荷不足四类负例均阻断自动切回；正式切回前须进入恢复冻结写窗并原子核验水位零增量（预演后切回前新增撤权必须捕获并补齐重放后才可切回），幂等重放与未受影响合法身份正常查询均有正反证据 |

## 交互合同

- 路由：/admin/roles/new、/admin/roles/:roleId、/admin/row-policies
- 基准页：/admin/agents
- 一件事：治理方在单表抽屉编辑条件，确认受影响账号范围，保存后通过行权限视图核对生效结果
- 状态：首访：显示已有条件或旧表单；空：提示先选表或尚未设置；加载：显示局部进度并防重复写；错误：指出字段或位置并保留草稿；0 条：区分筛选无匹配和无引用；成功：显示确认后的范围与生效状态；部分：标明不完整的预览或不可用的分支
- 主动作：抽屉内「应用」只更新草稿，角色保存区「确认保存」提交，视图「查看详情」只读，每组至多一个 primary，不做新导航、页内分页或直接执行 SQL
- 决定信息：展示连接、Schema、表、模板、排除清单、例外范围、NULL、新渠道、角色并集与个人限制。在覆盖全部行、范围可能扩大、确认已失效及展示过期时给出醒目提示
- 术语：行级策略、行权限视图、最终行约束已登记；本条新增「SQL 条件」「不属于」
- 台账：无新台账
- 状态维度：同一状态维度不得互相否定，草稿变更、提交回执、执行生效与展示新鲜度分别表达

## 元素清单

- E1｜/admin/roles/new｜首访｜新建角色表单｜默认简单模式，可切换 SQL 条件
- E2｜/admin/roles/new｜空｜表选择区｜引导先选可访问的表
- E3｜/admin/roles/new｜加载｜字段选择区｜等待读取时禁用未绑定的建议
- E4｜/admin/roles/new｜错误｜输入区｜按稳定拒因标出错误位置，保留草稿并可键盘修正
- E5｜/admin/roles/new｜0 条｜字段补全区｜无匹配时保留手写输入并提示核对字段
- E6｜/admin/roles/new｜成功｜确认回执｜新建后可按原分组回读
- E7｜/admin/roles/new｜部分｜候选预览｜局部成功不允许跳过全量确认
- E8｜/admin/roles/new｜主动作｜抽屉与页尾｜应用不落库，确认保存防重复
- E9｜/admin/roles/new｜决定信息｜条件预览｜展示新渠道和未知渠道的例外效果
- E10｜/admin/roles/:roleId｜首访｜单表抽屉｜复杂条件显示规范化 SQL 和分组，不能无损转换时说明原因并禁用切回
- E11｜/admin/roles/:roleId｜空｜输入区｜空白不能保存为全部行，另有显式移除路径
- E12｜/admin/roles/:roleId｜加载｜预览区｜草稿变化废弃旧确认，忽略迟到响应
- E13｜/admin/roles/:roleId｜错误｜保存区｜基准或受影响依赖冲突提示重新预览并保留输入
- E14｜/admin/roles/:roleId｜0 条｜受影响对象区｜无引用显示零个 Agent，不宣称全部行
- E15｜/admin/roles/:roleId｜成功｜角色回执｜确认生效后回读新策略，复制不改变原角色
- E16｜/admin/roles/:roleId｜部分｜回执区｜运行待确认时可查询进度，展示滞后不冒充生效
- E17｜/admin/roles/:roleId｜主动作｜确认区｜移除限制须确认影响，取消不改变原策略
- E18｜/admin/roles/:roleId｜决定信息｜影响范围｜对比修改前后各组和其他角色的全部行覆盖
- E19｜/admin/row-policies｜首访｜表列表｜展示可查看的受限表
- E20｜/admin/row-policies｜空｜详情区｜未选表时提示先选表
- E21｜/admin/row-policies｜加载｜单表区｜切表不残留上一张表的策略
- E22｜/admin/row-policies｜错误｜详情区｜读取失败显示原因与重试入口
- E23｜/admin/row-policies｜0 条｜搜索区｜无匹配时可清除筛选
- E24｜/admin/row-policies｜成功｜角色分支区｜不属于与属于可区分，分组完整
- E25｜/admin/row-policies｜部分｜展示状态区｜标明不可用项，不能由缺失项推断全部行
- E26｜/admin/row-policies｜主动作｜表操作区｜查看详情不写入策略
- E27｜/admin/row-policies｜决定信息｜最终行约束区｜分开显示模板、角色并集、个人限制和生效状态

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

- 「SQL 条件」指行级策略的受限输入方式，禁称「执行 SQL」「任意 SQL」。
- 「不属于」对应 `NOT IN`，禁用「属于」展示排除项。专业标识、条件文本及数据库对象使用 `translate="no"` 与 `notranslate`。
- 实施时同步 `webui/docs/00-product-terminology-standard.md` 的 Row Policy／Equals-In／Row Policy Editor／Row Policy View 行及登记流程（`:278`、`:296`、`:907`、`:1154-1163`），将操作符范围由仅 `eq|in` 更新为含 `not_in` 与「不属于」，并补关键文案断言。

## Design System Compliance

### Referenced Specs

[页面蓝图](../../webui/docs/design-system/25-new-page-blueprint.md)、[按钮](../../webui/docs/design-system/10-components-button.md)、[状态](../../webui/docs/design-system/16-patterns-states.md)。

### What This Change Follows

沿用当前抽屉和 ui 原语。编辑方式作为表单内选择控件，支持键盘操作、错误焦点和关闭后焦点返回。不增删改一级分组、二级菜单或分页 Tab。

### Exceptions (If Any)

无。

### Follow-up Needed

交互六问（Q1–Q6）已评并通过；开发验证时补齐逐元素浏览器证据及设计系统检查；实施时同步术语标准。

## Changelog

| 版本 | 日期 | 变化 |
|---|---|---|
| v0.1 | 2026-12-15 | v0.44.0 草案，定义分组、确认、执行和降级边界 |
| v0.2 | 2026-12-15 | 按 Codex 独立复核修订：补齐确认并发绑定、跨工具同来源、诊断脱敏、元数据证明、持久加载与降级接管、撤权失败与重放合同；修正画像六列表与产品级结论、数值与标识符兼容边界、三模式预览、限额计数及术语同步；SC 扩至 SC-18 |
| v0.3 | 2026-12-16 | 补齐交互评审 Q1–Q6 全部通过；按 Codex 终审 4 项阻断意见与委托人 6 项业务裁决闭合：收窄受控旧版清单（`v0.42.x`/`v0.43.x`）与三步停写降级规程（F5/SC-17）；补齐检查点水位 `checkpoint_seq`、校验和与断档阻断合同（F6/SC-18）；明确 Explain 脱敏白名单骨架 `{field, op, valueCount, redacted: true}` 与旧客户端兼容验收（F3/SC-15）；以最坏编译长度上界核算定值输入硬上限并明确实现期实库回归边界（M1–M3/SC-12） |
| v0.4 | 2026-12-16 | 按 Codex 二次终审 3 项修订意见严密化合同：明确降级维护写窗冻结常规写、专用串行转换写与 `pre_digest`/`expected_base_digest`/`expected_post_digest` 防并发漂移（SC-17）；补齐权威结束水位 `(target_end_seq, target_end_hash)`、链式哈希与完整 `canonical_replay_payload` 及四类完整性阻断（SC-18）；补齐可复核编译长度上界假设并将 MySQL／Hive 边界、超限与 `UAT-MIP pr` 判定对齐至 Plan 步骤 1 与 SQL-12 |
| v0.5 | 2026-12-16 | 按 Codex 三次终审 4 项阻断与 Plan 建议闭合：降级首笔绑定 `pre_digest`、逐笔预推预期摘要链（严禁事后采当前态）并覆盖末笔转换后切换前篡改窗（SC-17）；切回前强制冻结授权写并原子核验结束水位零增量（预演后新增撤权必补齐重放，SC-18）；移除未强制假设的绝对上界宣称，明确编译输出超 4 MiB 时 fail-closed 兜底与原授权可用（SC-12）；对齐 `UAT-MIP pr` 既有绝对上限与中位数判定口径并区分 Plan 步骤 1（旧版基线）与步骤 6（新版边界验收） |
| v0.5-s5 | 2026-12-17 | 隔离 lean 终候选 `33bf71ab` 复验判定 PASS WITH FINDINGS 并收口 S5（功能合同；≠ 可上线；≠ 发布取证）：首轮 BLOCKED 的 SQL-12 R0 规模基线＋`UAT-MIP pr` MCP lane、SQL-17 三步降级与旧解析器直读、SQL-07 Hive 冻结明细及 E16／E22 浏览器故障注入均已闭合；保留 Finding 见[收口记录](../reviews/2026-12-17-req0273-s5-closure-record.md) |
