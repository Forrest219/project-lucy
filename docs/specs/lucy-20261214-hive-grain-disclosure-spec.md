# Hive 来源粒度披露与单表声明引导

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Spec / v1.0 |
| 日期 / 稳定 ID / 台账号 | 2026-12-14 / REQ-0271 / 无 |
| 终审 | [2026-12-14 定稿记录](../reviews/2026-12-14-hive-detail-final-review.md) |
| 目标版本 | [v0.42.3](../releases/v0.42.3-scope.md)（不入既有核心分母） |
| 架构对齐 | AUTH-03 · AUTH-06 · AUTH-09 · 治理面 §2.4 |
| 夹具档 | Docker lean，复用已核验数据卷，新增身份与故障小批量自建 |
| 阶段 | S4.1 |
| 状态 | S4.1｜v1.0 开发授权已获得，候选复验中 |
| 关联 | [需求](../backlog/entries/REQ-0271-hive-grain-disclosure.md) · [测试台](../qa/uat/INDEX.md) · [套件](../qa/uat/suites/hive-detail-recovery/suite.md) · [Plan](../plans/lucy-20261214-hive-grain-disclosure-plan.md) |

## 问题与决策

[单变量对照](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-14-hive-detail-simulation/evidence/clean-before.log) 中，两个未声明来源分别展示 15 和 9 列。授权成立仍可因 row_identity_unproven 拒绝。单表维护包分别发布四列声明后，同一身份原请求恢复。继承 [REQ-0183](lucy-20261204-mcp-detail-grain-and-filter-ref-honesty-spec.md) 的明细保护与 [REQ-0237](lucy-20261210-hive-partition-complete-detail-retrieval-spec.md) 的独立取全资格。

## 闭口层级

- 层级：功能合同
- 本条承诺：从来源读取、解释到查询区分展示粒度、可信行身份和本次可执行条件，帮助管理员安全补充单表声明。
- 本条出口：GR-01–GR-04 及对应自动化、同候选隔离复验和测试台证据。对照[模拟基线](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-14-hive-detail-simulation/report.md)。
- 不在本条出口：真实环境升级、现场根因确认、发布放行、其他合同的完整验收。
- 上线关系：本条收口不表示可上线。

## 同一来源的三种答案

沿用现有 YAML、grain 和 detailPlanning。在已授权、可安全披露且可见列非空的来源成功结果中必须附 detailEligibility 摘要，包含 displayOrigin 和 identity。旧响应可缺席，拒绝访问、零可见列或披露会暴露隐藏依赖时省略摘要。在解释与拒绝回执复用相同判定及原 detail_reason。旧客户端忽略增量仍能解析。不得把诊断字段写回治理文件。

| 字段 | 约定 |
|---|---|
| displayOrigin | governed_overlay、catalog_governed、manifest_pk、inferred_all_columns、none 或 unknown。来自实际投影记录，禁止靠列数或列名相等推断。 |
| identity | declared、unproven、invalid、unknown。declared 仅表示声明可供规划采用，不代表唯一性已验证。沿用规划器真实 grainOrigin，不把 inferred_all_columns 传入执行。 |
| blockedAt | 仅已知且可披露时提供 publication 或 identity。无阻断信息不保证查询成功。来源读取不替用户构造请求，解释和实查还须验证过滤、权限、预算与当前视图。 |

治理声明优先级沿用 overlay、目录显式、清单主键。空声明按既有契约继续解析，非法引用不能降级到其他键。显式声明恰好覆盖全列仍标显式。来源展示与执行来自不同投影时分列说明。暴露裁剪见 REQ-0272，隐藏依赖不回显键名。无发布证明时身份未知，提示按 REQ-0212 处理，不能据此指导修改表。已通过规划后失败转 REQ-0270。

来源读取与实查分开判定。缺声明或声明无效时仍返回可安全提供的列与摘要，身份分别记 unproven 或 invalid。治理交接在说明中呈现，不能把实查拒绝变成整表读取失败。

## 单表维护

当具备对象权限且生效证明完整却缺可信声明时，问数方看到“此表尚未确认来源粒度，请联系治理人员。确认并发布后可重试原请求。”不要求 Agent 增加 COUNT。管理员从现有发布工作台查看单表语义维护包流程。仅对能识别的合并型预览追加路径提示，普通校验仍保留 OVERLAY_MISSING_TABLE。意图不明给条件式说明，不自动补 table，不自动改变导入类型。

以单表 refs 建范围快照，导出 semantic-maintenance-package/v1，只修改目标覆盖文件的 grain，校验展示差异、只读依赖和绑定风险。valid=true 伴 QUERY_BIND_REF_UNKNOWN 不得显示“无风险”。沿用已有确认、摘要、幂等与并发冲突规则。错误列不得据此获得明细资格。发布完成重读原定义和原查询，核对其他字段未变。无需新增路由、角色或 MCP 写工具。

## 同一工作台的共同约束

GR 仅负责上传校验区，PG 仅负责生效进度区。两区错误可并存，保留待处理文件与校验结果，状态刷新不重新提交文件。先执行权限保护，再按发布协调状态确定是否允许写。发布中或状态不明时不得重复提交，保留只读进度刷新与维护包说明。可写时沿用既有唯一主动作。两区共用 PageHeader，状态徽标不计入动作。可见动作合计最多三个，其中最多一个 primary、最多两个次级控件，溢出收进“更多”。其他操作组各最多一个 primary。错误出现不抢走另一分区焦点。按联合用例同一录制逐项判定。

## 核心流程（伪代码）

```text
source = authorizeAndProjectVisibleSource()
if !source.canDiscloseEligibility(): return visibleSourceWithoutSummary()
display = source.recordedOriginOrUnknown()
if !proofCurrent(): return safeSummary(display, unknown, publication)
identity = resolveDetailGrainFromSameView()
if !identity.visible: return existingVisibilityProtection()
if identity.invalidOrMissing:
    return visibleSourceWithSafeIdentityAndHandoff(source, identity)
return declaredSummaryWithoutExecutionPromise()
```


## 验收判据

| 编号 | 必须观察到的结果 |
|---|---|
| GR-01 | 无声明、无列、清单主键、显式目录、覆盖声明、同全列声明、空声明与无效列逐项对照。不得从全列推导主键，缺身份时拒绝明细且聚合可用。 |
| GR-02 | 来源、解释、实查在同一发布代一致。缺证明与不可见字段不误导改表，解释不执行。同名跨库、换代和裁剪后不泄露声明。按联合用例验证旧宿主能忽略可选摘要。 |
| GR-03 | 单表 dryRun 经普通校验仍受保护，界面给出维护包路径。错误列提示绑定风险，合法包只改目标 grain。篡改只读内容、过期摘要和重复提交无额外写入。 |
| GR-04 | 文件引用不变的两表分别发布后，计数仍为 614、1706，原请求返回 5 条重复日期。全字段保留 NULL，未改对照可用。单页成功不得承诺稳定分页。 |

## 受影响画像

依据[画像规范](../governance/user-personas.md)按最差子面判定，以下为设计预期。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 全列易被当成明细资格 | 能辨明推导与声明 | 问数面 ↑／报告面 ＝，整体 ＝ | GR-01。固定报告 URL 未改 | — |
| P2 治理方 | 单表文件受保护后缺少下一步 | 用维护包核对差异 | 语义口径面 ↑／权限授权面 ＝，整体 ＝ | GR-03。角色与行策略配置未改 | — |
| P3 运维方 | 证明问题易与错误列混淆 | 按同代结论定位 | 运行观察面 ↑／交付运维面 ＝，整体 ＝ | GR-02。安装与恢复入口未改 | — |
| P4 管理层 | 原计数及完整性口径 | 沿用 | 口径质量面 ＝／业务结果面 ＝ | 未改管理看板指标或对外报告 | — |

## Terminology Compliance

This feature follows [Lucy Product Terminology Standard](../../webui/docs/00-product-terminology-standard.md).

New terms: 无新增产品名。沿用来源粒度、原始明细、语义维护包和追踪 ID。协议枚举只用于机器判定。

## 交互合同

- 路由：/publish/workbench
- 基准页：/catalog
- 一件事：判断当前文件能否安全导入并找到单表维护路径。
- 状态：首访：上传前说明单表合并与完整定义的适用范围；空：没有文件时保留上传入口；加载：校验中不允许重复提交；错误：合并型文件缺表时说明维护包路径，保留原文件；0 条：筛选无结果时可清除筛选；成功：按表展示生效结果并提示原请求复查；部分：逐项定位风险，未通过项不写入。
- 主动作：沿用既有校验和发布步骤，维护包说明为次级链接。页头最多三个动作，每组最多一个 primary。
- 决定信息：文件、目标、覆盖风险与下一步可展开核对。长文本可展开查看完整原因。
- 术语：沿用发布工作台、语义维护包、同步索引。
- 台账：无新台账
- 状态维度：校验、发布进度和生效证明分别展示。

## 元素清单

- E1｜/publish/workbench｜首访｜工作台入口｜上传前说明单表合并与完整定义的适用范围
- E2｜/publish/workbench｜空｜待发布区｜没有文件时保留上传入口
- E3｜/publish/workbench｜加载｜校验区｜校验中不允许重复提交
- E4｜/publish/workbench｜错误｜错误详情｜合并型文件缺表时说明维护包路径，保留原文件
- E5｜/publish/workbench｜0 条｜筛选结果｜筛选无结果时可清除筛选
- E6｜/publish/workbench｜成功｜完成回执｜按表展示生效结果并提示原请求复查
- E7｜/publish/workbench｜部分｜待处理列表｜逐项定位风险，未通过项不写入
- E8｜/publish/workbench｜主动作｜操作区｜沿用既有校验和发布步骤，维护包说明为次级链接
- E9｜/publish/workbench｜决定信息｜状态详情｜文件、目标、覆盖风险与下一步可展开核对

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## Design System Compliance

### Referenced Specs

沿用 [页面规范](../../webui/docs/design-system/25-new-page-blueprint.md)、[按钮规范 §3](../../webui/docs/design-system/10-components-button.md)与发布工作台既有组件。
### What This Change Follows

复用行内提示、详情展开、原按钮层级及焦点顺序，技术对象添加 translate="no" 与 notranslate。
### Exceptions (If Any)

无。
### Follow-up Needed

前台验证键盘访问、长文本和异常恢复。无导航或分页变更。

## 修订记录

2026-12-14 · v1.0 完成联合设计复核，按委托人授权冻结功能合同与验收条件。

2026-12-14 · v0.3 明确摘要边界及空声明、覆盖声明对照。

2026-12-14 · v0.2 第一轮约束工作台分区和兼容性。

2026-12-14 · v0.1 根据前线报告与隔离模拟建立增量合同，待评审。
