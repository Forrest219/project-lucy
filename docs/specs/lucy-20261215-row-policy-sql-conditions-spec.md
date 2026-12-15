# 行级策略自定义 SQL 条件 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能 Spec / v0.1 |
| 稳定 ID | [REQ-0273](../backlog/entries/REQ-0273-row-policy-sql-conditions.md) |
| 日期 | 2026-12-15 |
| 目标版本 | [v0.44.0](../releases/v0.44.0-scope.md) |
| 台账号 | 无 |
| 阶段 | S1 |
| 状态 | S1｜草案，终稿未确权，未获开发授权，未执行 UAT |
| 授权边界 | 仅授权起草文档。下文为提案，现行配置仍只接受 eq、in |
| 架构对齐 | AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 · 治理面 §2 · AR-05 |
| 关联 | [实施计划](../plans/lucy-20261215-row-policy-sql-conditions-plan.md) · [验收套件](../qa/uat/suites/row-policy-sql-conditions/suite.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：治理方能在同一角色的一张表上配置渠道排除与账号例外，预览、保存后回读和合法查询遵守同一组行级条件。
- 本条出口：SC-01 至 SC-12 覆盖治理入口、纯 MCP、合并效果、拒绝路径和兼容回退。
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

## 2. 可输入的条件

仅在已有角色管理权限下，为明确选中的表填写。首期新增写入支持明确 names 的单来源选择器。旧前缀、整库、动态目录范围仍走原编辑路径，不隐式把多表选择器拆成新授权。一个表自身不可解析时，用户仍可取消草稿继续用旧策略。

```text
expression := conjunction (OR conjunction)*
conjunction := atom (AND atom)*
atom := comparison | '(' expression ')'
comparison := field '=' scalar | field [NOT] IN '(' scalar (',' scalar)* ')'
```

- 词法识别大小写无关的关键字、当前表标识符、SQL 单引号字符串（单引号双写）、安全整数、布尔值。仅字符串内可出现关键字或标点作为数据。全量消费输入。拒绝语句、注释、函数、通用 NOT、空组、空列表、NULL 字面量及跨源引用。禁止将不可识别输入拼入查询。
- 同类 AND、OR 可去冗余括号，AND 优先。规范化后只接受 OR 下的 AND 组。拒绝 `A AND (B OR C)`，提示显式写成两个组，禁止无界乘法展开。这里 A、B、C 表示完整比较。只含一个条件也合法。
- 字段由当前连接、Schema、来源和物理表绑定，须可证明为行级，拒绝度量及歧义字段。类型须与来源列匹配，列表同型。保留空白、前导零和大小写。无法证明类型、排序规则或字面量可安全传递时禁止新增该条件，保留原策略。新语法不改变旧值精度和既有字符串。
- 首期建议每表输入最多 8192 UTF-8 字节，括号深度 8，单列表 100 项，单值 256 UTF-8 字节，每表累计 512 个值。结构化请求同样限制规范化表示并在递归前检查规模。旧格式保留原限制。新限额为草案参数，需在终审前以实际编译长度和性能校准。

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

1. **存储**。旧 `predicates` 视为一个 AND 组，无需迁移。新格式只保存带版本的非空分组及可选 `template` 引用。两种内联形态互斥，未知键、版本、缺失操作数、同时给 value 和 values 一律拒绝。模板和个人行限制沿用原解析入口，禁止因共享类型而接受新操作符。无编辑不得改写旧格式。
2. **编写**。仅在治理请求的单表 `row_policy` 内接受临时形态 `{sql_condition: <text>, template?: <name>}`，与持久化条件形态互斥。服务端解析、绑定和规范化后才进入预览。磁盘、MCP 输入和日志不接受或保存这份原文。允许结构化 v2 走同一校验。GET 角色详情返回分组，编辑时从结构生成可往返的 SQL。
3. **预览**。复用 `POST /api/admin/roles/preview-row-policy`。单表 `requestedOnly` 请求只给展示结果，含规范化条件组、字段定位、授权影响与警示，不签发保存确认。完整预览覆盖全角色、受影响来源和 Agent，沿用原 `confirmationOnly` 约定。保留现有鉴权、字段裁剪和范围限制。错误沿用现有响应结构，新增原因区分语法、分组、类型、能力及规模，返回位置或组号，不回显策略值。
4. **确认**。角色创建、更新、复制、删除沿用现有 POST、PATCH、DELETE 流程和 `rowPolicyConfirmation`。完整候选使用规范化结构。摘要包含版本、来源、各组边界、操作符、带类型值、模板及编译依赖代次。后端在写窗内以最新权威源重算。分组变化、模板更新、基准版本过期、复制源变化或权限变更均使旧确认失效。拒绝后保留原授权并要求重验。
5. **兼容**。涉及已有 v2 的策略替换、删除或降为全部行，必须携带对该 v2 基准的显式编辑意图和完整确认，缺失即拒绝。描述等无关局部修改原样保留未知部分。旧客户端、批量套用、向导、导入和复制均不得丢组。清空输入报错，退回全部行须显式解除内联及模板限制并重新确认。
6. **可见性**。持久提交、执行生效和展示刷新分开呈现。确认运行态后才可显示已生效。已提交但结果待确认时按操作 ID 查询，禁止盲目重复写。缓存失效、旧请求重试、输出发送前检查按 AUTH-08 处理。诊断、审计和问数侧仅保留必要标识、摘要、计数、结果及脱敏原因。

## 4. 核心流程（伪代码）

```text
compile(candidate, authority):
  parse bounded input and require full consumption
  resolve every selector, template and field against authority
  for each canonical source:
    reject ambiguous or incompatible selector and unsupported paths
    for each validated role grant:
      arms = legacy single group or validated any_of
      bind template AND each group, dedupe exact leaves inside each group
      save grouped arms by source, never flatten across groups
    union valid grants by source, all absorbs only the role union
    apply existing source limits before contradiction pruning
    append personal constraints to each arm (all becomes one unconstrained arm)
    drop only arms proven contradictory, deny if scoped and no arm remains
    hash typed group structure and authority dependencies
  return complete candidate and proof only for full successful preview

execute(request):
  check complete tool/source capability and protected query shape
  resolve current FinalRows by canonical source, strip forged authority fields
  if scoped: require nonempty complete forced predicate
  emit (FinalRows) AND (user filters) before aggregation with adapter checks
  deny before dispatch if mandatory enforcement cannot be established
  recheck current authority on retry and before sending results
```

授权计算遵循 `OR_角色(模板 AND (组1 OR 组2 …)) AND 个人行限制`。没有授权元组先拒绝。任何非法角色不能被另一个全部行角色掩盖。按同来源绑定去重后、剪枝前沿用 16 个角色分支、16 条个人限制、单组 32 条、最终 64 组和总量 512 条。两个内联组占两个角色分支。全部行按既有吸收次序执行，个人限制仍然有效。禁止用平铺摘要或空列表表示全部行。

同字段先交正向集合，再扣除排除集合的并集。只有排除集合时保留原条件。不能证明引擎等价时放弃提前剪枝，完整执行原条件。查询交集只在所有组均证明冲突时触发既有通道的空交集处理，不将诊断当成授权。只筛 GDT 时账号例外仍可见。筛 GDT 且账号为其他值时不得返回任何受保护行。

## 5. 适配器与发布边界

| 路径 | v0.44 首批提案 | 失败处理 |
|---|---|---|
| MySQL 经 KTX 的合法明细和聚合 | 由绑定后的结构生成带外层括号的强制条件，not_in 输出 `NOT (字段 IN (...))`。验证字符转义、值类型、空值与重复行 | 不能保证正确编译时不发送，禁止无条件重试 |
| Hive 聚合和现有合法明细路径 | 使用同一结构，验证聚合前 WHERE 中的来源与条件。冻结明细单独绑定服务端条件，保留用户分区边界 | 条件缺失、取反丢失、来源不符、分区不成立均在分派前停止 |
| 解释、内部授权查询、报告与重试 | 沿用执行身份和相同来源授权，解释只呈现允许披露的状态。重试重算，报告不得用旧缓存扩大权限 | 不得切换身份、绕过策略或泄露值 |
| 其他连接和无法覆盖的路径 | 旧策略原样工作。首期不承诺 v2 写入，新增支持须逐路径补实测 | 阻止不支持的新增绑定并给出原因，运行时能力漂移只拒绝受影响请求 |

首批引擎为评审建议，未经实库验证不得标注支持。仅修改 Lucy 适配层。SQL 文本由服务端生成，支持绑定参数的载体优先绑定，其他载体按目标方言验证字面量往返。若某来源已有合法执行路径尚不能强制执行，禁止为该来源启用 v2，不能在上线后封死原有查询。KTX 只编译探查见[需求正文](../backlog/entries/REQ-0273-row-policy-sql-conditions.md)。

## 6. 受影响画像

| 画像 | 变更前后与判定 | 依据和补偿 |
|---|---|---|
| P1 问数方 | 问数面＝，继续用原 MCP 请求。报告面＝，按原执行身份取数 | SC-06、07、08 对照合法例外、越界和报告 |
| P2 治理方 | 权限授权面↑，单角色可直接表达例外。语义口径面＝，无需改度量或语义层 | SC-01、03、04、09 保留旧表单与预览 |
| P3 运维方 | 运行观察面＝，复用审计。交付运维面↓，存在 v2 时旧版本无法直接读取 | SC-10、11 提供降级前检查、受控转换或恢复演练，禁止静默放宽 |
| P4 管理层 | 口径质量面＝，聚合仍按授权基行计算。业务结果面＝，可解释例外来源 | SC-05、06、07 对照真实明细和计数 |

按[画像规则](../governance/user-personas.md)以最差方向 ↓ 进入产品复核。终审须裁决降级成本及补偿，不能仅凭其他画像改善抵消。

## 7. 验收与夹具

最低充分档为 [lean](../qa/uat/scale-baseline.md)，优先复用隔离卷，小批量自建 120 行数据。详细步骤与断言见[用例](../qa/uat/suites/row-policy-sql-conditions/cases.md)。

| 编号 | 可判定结果 |
|---|---|
| SC-01 | 示例、单条件、AND 优先和括号解析正确，规范化后再读分组和值类型不变 |
| SC-02 | 非法语法、超限、无权限、跨来源、度量、未知类型和未支持引擎被拒，原授权可用 |
| SC-03 | 旧表单、新建、编辑、复制、模板、批量和只读展示无丢组、无否定反转，前台覆盖完整元素清单 |
| SC-04 | 局部预览不能保存，完整确认有效。改分组、模板、基准或复制来源后旧确认被拒 |
| SC-05 | 角色并集、全部行、个人收紧、仅排除、分支冲突和同名来源隔离符合独立真值 |
| SC-06 | MySQL 纯 MCP 明细和聚合与独立真值一致，例外可查，用户筛选不能放宽 |
| SC-07 | Hive 聚合、合法明细、冻结路径实测一致。缺强制谓词或分区时未分派 |
| SC-08 | 解释、内部调用、报告、用户伪造字段、未包装工具、重试及撤权前后遵守原授权边界 |
| SC-09 | 原格式无需迁移，旧客户端不能降级覆盖，重复保存、重启和复制均无乘法放大 |
| SC-10 | 保存失败、运行确认延迟、过期展示、重复提交有真实终态，诊断不含条件值 |
| SC-11 | 回退前识别全部 v2，能无损转换的逐项验证，无法转换时阻止降级，旧授权不得复活 |
| SC-12 | 现有边界值及超一值、干净写窗授权、浏览器分列计时和 MCP 性能回归均有证据 |

## 交互合同

- 路由：/admin/roles/new、/admin/roles/:roleId、/admin/row-policies
- 基准页：/admin/agents
- 一件事：治理方在单表抽屉编辑条件，确认受影响账号范围，保存后通过行权限视图核对生效结果
- 状态：首访：显示已有条件或旧表单；空：提示先选表或尚未设置；加载：显示局部进度并防重复写；错误：指出字段或位置并保留草稿；0 条：区分筛选无匹配和无引用；成功：显示确认后的范围与生效状态；部分：标明不完整的预览或不可用的分支
- 主动作：抽屉内「应用」只更新草稿，角色保存区「确认保存」提交，视图「查看详情」只读，每组至多一个 primary，不做新导航、页内分页或直接执行 SQL
- 决定信息：展示连接、Schema、表、模板、排除清单、例外范围、NULL、新渠道、角色并集与个人限制。在覆盖全部行、范围可能扩大及展示过期时给出醒目提示
- 术语：行级策略、行权限视图、最终行约束已登记，本条新增 SQL 条件和不属于
- 台账：无新台账
- 状态维度：同一状态维度不得互相否定，草稿变更、提交回执、执行生效与展示新鲜度分别表达

## 元素清单

- E1｜/admin/roles/new｜首访｜新建角色表单｜默认简单模式，可切换 SQL 条件
- E2｜/admin/roles/new｜空｜表选择区｜引导先选可访问的表
- E3｜/admin/roles/new｜加载｜字段选择区｜等待读取时禁用未绑定的建议
- E4｜/admin/roles/new｜错误｜输入区｜标出错误位置，保留草稿并可键盘修正
- E5｜/admin/roles/new｜0 条｜字段补全区｜无匹配时保留手写输入并提示核对字段
- E6｜/admin/roles/new｜成功｜确认回执｜新建后可按原分组回读
- E7｜/admin/roles/new｜部分｜候选预览｜局部成功不允许跳过全量确认
- E8｜/admin/roles/new｜主动作｜抽屉与页尾｜应用不落库，确认保存防重复
- E9｜/admin/roles/new｜决定信息｜条件预览｜展示新渠道和未知渠道的例外效果
- E10｜/admin/roles/:roleId｜首访｜单表抽屉｜复杂条件显示规范化 SQL 和分组，不能无损转换时说明原因并禁用切回
- E11｜/admin/roles/:roleId｜空｜输入区｜空白不能保存为全部行，另有显式移除路径
- E12｜/admin/roles/:roleId｜加载｜预览区｜草稿变化废弃旧确认，忽略迟到响应
- E13｜/admin/roles/:roleId｜错误｜保存区｜基准冲突提示重新预览并保留输入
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

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：未评
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：未评
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：未评
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：未评
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：未评
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：未评

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

- 「SQL 条件」指行级策略的受限输入方式，禁称「执行 SQL」「任意 SQL」。
- 「不属于」对应 `NOT IN`，禁用「属于」展示排除项。专业标识、条件文本及数据库对象使用 `translate="no"` 与 `notranslate`。

## Design System Compliance

### Referenced Specs

[页面蓝图](../../webui/docs/design-system/25-new-page-blueprint.md)、[按钮](../../webui/docs/design-system/10-components-button.md)、[状态](../../webui/docs/design-system/16-patterns-states.md)。

### What This Change Follows

沿用当前抽屉和 ui 原语。编辑方式作为表单内选择控件，支持键盘操作、错误焦点和关闭后焦点返回。不增删改一级分组、二级菜单或分页 Tab。

### Exceptions (If Any)

无。

### Follow-up Needed

终审前完成六问。开发验证时补齐逐元素浏览器证据及设计系统检查。

## Changelog

| 版本 | 日期 | 变化 |
|---|---|---|
| v0.1 | 2026-12-15 | v0.44.0 草案，定义分组、确认、执行和降级边界 |
