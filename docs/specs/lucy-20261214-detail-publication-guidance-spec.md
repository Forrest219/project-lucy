# 明细查询的发布状态与恢复指引

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Spec / v1.0 |
| 日期 / 稳定 ID / 台账号 | 2026-12-14 / REQ-0212 / 无 |
| 终审 | [2026-12-14 定稿记录](../reviews/2026-12-14-hive-detail-final-review.md) |
| 目标版本 | [v0.42.3](../releases/v0.42.3-scope.md)（不入既有核心分母） |
| 架构对齐 | AUTH-06 · AUTH-09 · 治理面 §2.4 · 治理面 §5.3 |
| 夹具档 | Docker lean，复用已核验数据卷，新增身份与故障小批量自建 |
| 阶段 | S4.1 |
| 状态 | S4.1｜v1.0 开发授权已获得，候选复验中 |
| 关联 | [需求](../backlog/entries/REQ-0212-detail-query-needs-sync-index-guidance.md) · [测试台](../qa/uat/INDEX.md) · [套件](../qa/uat/suites/hive-detail-recovery/suite.md) · [Plan](../plans/lucy-20261214-detail-publication-guidance-plan.md) |

## 问题与决策

[原始需求](../backlog/entries/REQ-0212-detail-query-needs-sync-index-guidance.md) 涵盖首次启用后从未同步的情形。两个模拟实例又出现发布仍在重建时提示再次同步，随后原批次自行完成。承接 [REQ-0225](lucy-20261209-publish-authority-observability-and-recovery-spec.md) 的证明与 [REQ-0236](lucy-20261210-hive-partition-detail-recovery-spec.md) 的恢复语义。保持既有运维探针归属 REQ-0228。

## 闭口层级

- 层级：功能合同
- 本条承诺：把首次缺证明、相关发布进行中、终态仍失效和已恢复分开指引。保留合法查询和原有保护。
- 本条出口：PG-01–PG-05 及对应自动化、同候选隔离复验和测试台证据。对照[模拟基线](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-14-hive-detail-simulation/report.md)。
- 不在本条出口：真实环境升级、现场根因确认、发布放行、其他合同的完整验收。
- 上线关系：本条收口不表示可上线。

## 状态与动作

按当前请求绑定的实例、目标发布代和影响范围，读取既有权威结论及协调状态。不得仅凭最近一次记录、时间差、锁文件或同名表认定相关。无确定关联时返回未知。状态读前后代次或批次变化，最多再读一次，仍冲突则提示核验。状态提示只读，不能开启查询、延长租约或自动重建。

| 观察 | 管理侧 | 纯 MCP |
|---|---|---|
| 当前视图 proven 且请求仍可准入 | 显示当前已生效。另有发布时单列其进度 | 原请求继续，不因另有批次统一拦截 |
| 缺证明且确认相关批次正在执行 | 新版返回 check_release_status，提示“正在发布，请查看进度，无需再次同步。” | 原保护生效，提示待发布完成后重试原请求，无权者不见批次细节 |
| 首次接入无基线，确认无活动发布且允许同步 | 保留 run_sync_index，先核对待发布变更再由有权人员确认 | 交治理人员处理，确认后重试 |
| 发布终止或完成后仍缺证明 | 重读失败原因。只有重建能恢复且无冲突才提示同步，未决写入或故障交运维 | handoff，不承诺自动恢复 |
| 记录不可读、关联不明或观测冲突 | 建议核验状态，保留刷新，无写入建议 | 保留保护，说明暂不能确认，禁止无限重试 |

保留 publish-authority 的 state、reason 与 observedGeneration。管理 API 仅显式请求 guidanceVersion=2 时返回新动作。新版重建中使用 check_release_status，无法确认时省略 action 并提供只读核验提示。未协商版本及未知版本沿用旧字段，仅在确认可安全同步时返回 run_sync_index，其他情况省略 action。两版 proven 均沿用原成功回包。响应按协商版本隔离，禁止复用旧缓存。PG-05 是硬门槛，旧版不能解析省略字段或默认触发写入均判失败，阻断放量并回到协议评审，不得靠先升级消费者消除失败。公开 recovery 沿用现有 owner、action、phase、executionStatus、traceId。等待以 hint 表达，缺证明且未执行必须反映 planning / not_executed。可重试仅表示条件恢复后用户可重发，不自动轮询 MCP。禁止把 field_exposure_unavailable 一概解释为缺发布证明。

## 同一工作台的共同约束

GR 仅负责上传校验区，PG 仅负责生效进度区。两区错误可并存，保留待处理文件与校验结果，状态刷新不重新提交文件。先执行权限保护，再按发布协调状态确定是否允许写。发布中或状态不明时不得重复提交，保留只读进度刷新与维护包说明。可写时沿用既有唯一主动作。两区共用 PageHeader，状态徽标不计入动作。可见动作合计最多三个，其中最多一个 primary、最多两个次级控件，溢出收进“更多”。其他操作组各最多一个 primary。错误出现不抢走另一分区焦点。按联合用例同一录制逐项判定。

## 核心流程（伪代码）

```text
authorizeObjectOrDeny(request)
proof, related = readCoherentPublicationStateOrUnknown()
if currentAndAdmissible(proof): continueOriginalGuards()
else if related.uncertain: adviseVerification()
else if related.active: adviseStatusCheckOnly()
else if safeManualSync(proof, related): adviseAuthorizedConfirmation()
else: adviseOperationsHandoff()
recheckAccessAndRedactByExistingRole()
```

管理侧复用已有进度查询，离页取消，防止旧响应覆盖新终态。证明恢复后仍须重新执行身份、粒度与发送前校验。已结束但仍不可用不能无限停留在等待。

## 验收判据

| 编号 | 必须观察到的结果 |
|---|---|
| PG-01 | 首次接入无证明时原始明细未执行，既有合法聚合可用。授权同步后，具备合法声明的原身份纯 MCP 请求成功。覆盖 SQLite 原线索与 Hive 对照。 |
| PG-02 | 捕获 reindexing 期间 serving_view_not_open 和 serving_generation_mismatch，管理与纯 MCP 均无重复同步指引。仅提交一次，原发布自动完成后确认新代。 |
| PG-03 | 发布失败、终态仍缺证明、关联不明、锁记录过期与状态接口出错分别判定，无误导性重试。未决写不被普通同步绕过。 |
| PG-04 | 无关发布且当前证明有效时继续可查。换代、撤权和响应逆序不覆盖终态、不泄露批次。恢复后无声明表转正确粒度提示，正常表原请求成功。 |
| PG-05 | 旧消费者与新消费者均可解析。弱权限帐号无写入口，查状态无副作用。重复点击、离页与刷新无额外发布。 |

## 受影响画像

依据[画像规范](../governance/user-personas.md)按最差子面判定，以下为设计预期。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 缺证明时下一步不清 | 按状态等待或交接 | 问数面 ↑／报告面 ＝，整体 ＝ | PG-01/02。固定报告 URL 未改 | — |
| P2 治理方 | 发布期间易重复同步 | 按相关批次安排维护 | 语义口径面 ↑／权限授权面 ＝，整体 ＝ | PG-02。角色与行策略配置未改 | — |
| P3 运维方 | 失效和未知混淆 | 分开处理 | 运行观察面 ↑／交付运维面 ＝，整体 ＝ | PG-03。安装与恢复入口未改 | — |
| P4 管理层 | 原发布生效判据 | 沿用 | 口径质量面 ＝／业务结果面 ＝ | 未改管理看板指标或对外报告 | — |

## Terminology Compliance

This feature follows [Lucy Product Terminology Standard](../../webui/docs/00-product-terminology-standard.md).

New terms: 无新增产品名。沿用来源粒度、原始明细、语义维护包和追踪 ID。协议枚举只用于机器判定。

## 交互合同

- 路由：/publish/workbench
- 基准页：/catalog
- 一件事：判断当前应等待、重试查询还是联系运维。
- 状态：首访：显示最近一次可核实状态；空：没有基线时说明首次同步条件；加载：查询状态时不显示过期同步建议；错误：读取失败时保留刷新与交接，禁止提示重复写；0 条：没有筛选结果可清空条件，不据此判定无发布；成功：证明成立后提示重试原请求；部分：发布已结束但证明缺失时按原因提示。
- 主动作：等待期间只刷新进度，保留其他合法操作。页头最多三个动作，每组最多一个 primary。
- 决定信息：批次、时间、证明与下一步分列，详情可展开。长文本可展开查看完整原因。
- 术语：沿用发布工作台、语义维护包、同步索引。
- 台账：无新台账
- 状态维度：校验、发布进度和生效证明分别展示。

## 元素清单

- E1｜/publish/workbench｜首访｜工作台入口｜显示最近一次可核实状态
- E2｜/publish/workbench｜空｜待发布区｜没有基线时说明首次同步条件
- E3｜/publish/workbench｜加载｜生效进度区｜查询状态时不显示过期同步建议
- E4｜/publish/workbench｜错误｜错误详情｜读取失败时保留刷新与交接，禁止提示重复写
- E5｜/publish/workbench｜0 条｜筛选结果｜没有筛选结果可清空条件，不据此判定无发布
- E6｜/publish/workbench｜成功｜完成回执｜证明成立后提示重试原请求
- E7｜/publish/workbench｜部分｜待处理列表｜发布已结束但证明缺失时按原因提示
- E8｜/publish/workbench｜主动作｜操作区｜等待期间只刷新进度，保留其他合法操作
- E9｜/publish/workbench｜决定信息｜状态详情｜批次、时间、证明与下一步分列，详情可展开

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

2026-12-14 · v0.3 补录画像子面与工作台联合复核入口。

2026-12-14 · v0.2 第一轮固定协议分流及联合工作台优先级。

2026-12-14 · v0.1 根据前线报告与隔离模拟建立增量合同，待评审。
