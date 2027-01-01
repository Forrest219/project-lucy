# 访问关系图按审计证据呈现风险与闲置授权 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Spec / v1.0 · 2027-01-01 |
| 阶段 | S5 |
| 收口证据 | [第四轮独立复验](../qa/uat/suites/req0400-access-map-evidence/runs/2027-01-01-codex-amev.md#amev-r4) · [代码审查](../reviews/2027-01-01-req0400-delivery.md) · 仅功能合同，跑次时未定版本 |
| 状态 | S5｜开发授权已获得（2027-01-01），功能合同已收口，测试台 PASS |
| 需求 | [REQ-0400](../backlog/entries/REQ-0400-access-map-evidence.md#来源与背景) · P1 · 目标版本 v0.46.0 |
| 台账号 | 无 |
| 独立终审 | [2027-01-01 终审通过，阻断项清零](../reviews/2027-01-01-access-map-decision-review.md) |
| 稳定 ID | REQ-0400 |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) · [设计系统](../../webui/docs/design-system/README.md) |
| 架构对齐 | AUTH-01 · AUTH-06 |
| 设计章节 | [颜色](../../webui/docs/design-system/01-foundations-color.md) · [表格](../../webui/docs/design-system/11-components-data-grid.md) · [状态](../../webui/docs/design-system/16-patterns-states.md) · [治理](../../webui/docs/design-system/99-governance.md) |
| 授权边界 | 2027-01-01 委托人授权 Claude Code 开发、独立复核、验收及本地提交，当次未授权合入 main，当时版本未定 |
| 验收 | [套件](../qa/uat/suites/req0400-access-map-evidence/suite.md) · [用例](../qa/uat/suites/req0400-access-map-evidence/cases.md) · [夹具](../qa/uat/suites/req0400-access-map-evidence/fixtures.md) |
| 基于材料 | [来源与背景](../backlog/entries/REQ-0400-access-map-evidence.md#来源与背景) · [Plan](../plans/lucy-20270101-access-map-evidence-plan.md) · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) · 551a4ee47 |

## 产品取舍

任务：管理员核对历史访问与当前授权的差异。

取舍：沿用访问优先的尺度和只读权限，在现有页面统一证据解释，避免追溯执行授权或重做布局。

可验证结果：同一差异仅在调用时确证下出现危险实线，合法阅读与恢复可达。

## 闭口层级

- 层级：功能合同
- 本条承诺：管理员能从访问关系图判断当前差异是否有调用时越权证据，且不会把缺数读成闲置。
- 本条出口：SC-01 至 SC-06，在访问关系图核验正常、误判防止与恢复，各项均符合配对用例判据。
- 不在本条出口：另一专项、整版旅程、历史全套补跑与完整 MIP。纯 MCP 路径不变，不新增客户端依赖。
- 上线关系：本条收口不表示可上线。

## 现行依据与拟替代范围

管理员要分清“今天的授权解释不了历史访问”和“调用当时确实没有授权”。[原规范](../../webui/docs/design-system/01-foundations-color.md#L134)把 overflow 和确凿越权并列为危险信号。[快照判定](../../webui/server/admin/access-map.ts#L749)区分当时覆盖、不覆盖与未知，[画布](../../webui/src/components/admin/AccessMapCanvas.tsx#L1013)和[图例](../../webui/src/components/admin/AccessMapLegend.tsx#L43)尚有歧义。当前为源码证据，未复现用户事故。

B1 生效后按以下三层维护，实施前现行规范不变。

| 层次 | 唯一职责 | 迁移 |
|---|---|---|
| 01-foundations-color | 语义色、禁止裸色、危险色有依据、非纯色识别及必要图形对比度 ≥3:1 | 移出业务状态与强制双系列，不增四个专用 token |
| 设计系统独立数据可视化 Pattern | 定量与示意尺度分列、图例与图形一一对应、可访问替代、缺数与零分开 | 新章节只写通则，索引及 99-governance 保留 TD-187-01 升格史并指向替代依据，不再延期 |
| 本合同 | 访问优先、证据等级、降级及展示范围 | 承接[使用优先](lucy-20261105-access-map-usage-first-spec.md)和[闲置聚合](lucy-20261117-access-map-sankey-restoration-spec.md)，取代 Spec 187 中冲突的双层表达，保留其路径计算、身份和审计规则 |

## 核心流程（伪代码）

同一响应、筛选范围和边共用一次判定。授权面失败时先退出图形比较，沿用对应错误及恢复入口。展示不得赋予权限或改写审计事实。

```text
if grantUnavailable: return 授权不可用
if access.state != ok: return 仅授权，访问未知
for edge in scope:
    if evidenceContradictsFlag: signal = 证据不一致，待复核
    else if edge.confirmedUnauthorized: signal = 确凿越权
    else if edge.state in {needs_review, overflow}: signal = 需复核
    else: signal = 无异常信号
    usage = edge.accessPaths
    remainder = unknown if grantPartial else max(0, edge.grantPaths - usage)
    emit(usage, remainder, signal, evidence, coverage)
```

| 判据 | 图形和可读说明 |
|---|---|
| 已确认关联的访问 | 实心带宽按访问路径数，普通带用 accent。重复调用不放大路径。候选不计入，披露排除原因 |
| 有可判定的授权余量 | muted 虚线轮廓、淡填充、封顶示意宽度，按表的直接父节点聚合闲置清单。限定为窗口内未见已确认访问，部分使用只标余量 |
| 当前无对应授权或访问路径更多，未确认越权 | warning 虚线中线，区分两种当前差异。详情分别展示当时覆盖、快照缺失、无效或身份不匹配。已覆盖时明确当时有授权 |
| 至少一项确证 | danger 实线轮廓，说明“调用当时授权亦不覆盖”。优先于复核，同一条边不叠加复核线。混合调用只标明已确认部分，未知项仍未知 |
| 审计不可用 | 图例随数据切换，授权仅示意，不显示闲置、零访问、零风险或残留危险信号。恢复后按新响应重算 |

摘要和无障碍说明用当前范围未折叠 edges 按上表互斥计边。现有 [signals](../../webui/server/admin/access-map.ts#L2051) 按原始状态计数，可能重叠，禁止直接相加或改 API。render 合并边只表示含相应信号，保留子项依据，不能反推所有成员。截断须标范围，不用可见带数冒充全部。快照覆盖率沿用服务端分子分母，分母为零显示不适用。图、图例、提示、键盘入口、抽屉和摘要按同一证据判定。切换筛选或刷新时旧响应不得覆盖新结果。

## 投影、交互和降级边界

1. 沿用[小时明细 D5、D11](lucy-20261104-access-map-hourly-detail-spec.md)。旧 token 参数不筛选。现有数据表仍按小时、对象、访问等级等维度分页，展示允许与拒绝调用，不把边状态分配给每一行，也不因查不到明细推断闲置。图与表核对同一窗口及结构筛选，计量单位分列。边的文字等价入口为画布内可聚焦的风险按钮与闲置清单，激活进入同一详情，关闭回原焦点。无新 Tab。
2. 风险按未折叠边先判再聚合。用 render.nodes 的 meta.foldedMemberIds 将原边两端映射至显示节点，未合并端保留原 ID，按有向端点配对。合并取最高等级（确证、复核、无信号），即使合计后 state 为 normal 也保留成员风险及键盘入口。抽屉分列成员与逐调用依据，不对混合成员作整组指控。无法对应时披露范围、保留原边列表，不猜成员。只给访问实心带叠加风险信号，示意轮廓不得重复画风险线。摘要明确区分原边总数、可见带和按 pathKey 去重的快照覆盖率。
3. 余量只表示数量差，不能证明具体哪张表闲置。仅在原始集合中该表有授权且所有入边均无已确认访问时才列入清单，按表 ID 去重。Schema 层按 Schema 聚合。部分使用的余量提示不得写整条边调用为零。只有候选时说明未确认调用未计入，避免断言从未使用。
4. 授权 partial 时持续披露失败数和配置审计入口，现有快照确证保留，缺失的当前授权只提示需核查。全部余量和清单暂停闲置判定，恢复后重算。授权不可用优先于审计不可用。查询切换可保留上一帧布局，标记更新中并停用旧详情和风险读数，过期响应不得回填。失败显示重试，不将旧结果当作当前。未选择对象保留定位提示。窗口内无授权且无访问时给出授权配置入口，有访问无当前授权时仍可核查。URL 的 agent 限定范围，不要求同时写入 focus。
5. 仅展示已获授权的响应数据，不新增跨用户查询、权限写入、审计持久化或快照推断。确证由服务端给出，前端不得按当前差异重算历史结论。原边的 confirmedUnauthorized 应等于存在 confirmed_unauthorized 路径，路径确证须有对应调用依据。真实返回矛盾或缺确证依据时标明证据不一致、计入复核、停用该项确证并阻断验收。专门构造的冲突用例以准确降级为通过。

## 交互合同

- 路由：/admin/access-map
- 基准页：/admin/agents
- 一件事：识别授权差异并核查调用当时的依据
- 状态：首访：说明时间窗与关联口径；空：无授权且无访问时指引管理入口；加载：等待期间不显示假零；错误：说明读取失败及恢复入口；0 条：说明筛选无匹配；成功：可核查信号依据；部分：披露不可用和截断
- 主动作：选择流带查看详情，每组至多一个 primary，不做授权修改
- 决定信息：窗口、路径数、差异原因、快照结论和范围限制
- 术语：沿用已登记的访问路径、闲置授权、需复核、确凿越权
- 台账：无新台账
- 状态维度：同一状态维度不得互相否定，访问可用性、授权余量、快照证据分别呈现，风险等级互斥

## 元素清单

- E1｜/admin/access-map｜首访｜图例与窗口｜定位当前范围
- E2｜/admin/access-map｜空｜授权空态｜展示原因及已有入口
- E3｜/admin/access-map｜加载｜主图区｜无旧结论闪现
- E4｜/admin/access-map｜错误｜授权读取提示｜给出恢复方式
- E5｜/admin/access-map｜0 条｜筛选结果｜可清空筛选
- E6｜/admin/access-map｜成功｜流带、键盘入口和详情｜同边结论相符，小时明细维持独立粒度
- E7｜/admin/access-map｜部分｜图例与摘要｜不把未知当作零
- E8｜/admin/access-map｜主动作｜流带详情和闲置清单｜键盘可达并可返回
- E9｜/admin/access-map｜决定信息｜快照与原因｜区分覆盖、缺证和确证

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## Terminology Compliance

This feature follows [Lucy 术语标准](../../webui/docs/00-product-terminology-standard.md) §4.8。

New terms: 无。overflow 只作内部枚举。专业术语及对象名 DOM 加 notranslate 和 translate="no"。

## Design System Compliance

### Referenced Specs

[设计系统](../../webui/docs/design-system/README.md) 01、11、15、16、20、25、99。

### What This Change Follows

复用小时明细、抽屉、焦点归还和状态提示。图区提供文字摘要与键盘等价阅读。

### Exceptions (If Any)

无豁免。B1 规范替代获批生效后方可切换 B2。无 IA 变化。

### Follow-up Needed

B4 以真实渲染核查透明叠色、非颜色识别及焦点。

## 受影响画像

| 画像 | 判定与依据 |
|---|---|
| 问数方 | ＝｜仍直接使用已有 MCP，未增加界面或审批前置（范围见闭口层级） |
| 治理方 | ↑｜从对照多处不同信号到同边同判（SC-02） |
| 运维方 | ↑｜能区分缺数与闲置（SC-04） |
| 管理层 | ＝｜不改变管理报表和数据口径（见架构对齐） |

## 验收标准

本机 Docker Compose 最低配置 `2C/4Gi`，`lean` 小批量自建，复用已核验同构种子，真实前台 Chrome 1440×900。下表链接的操作和观察结果为逐项判据。

| 编号 | 验证对象 | 判据 |
|---|---|---|
| SC-01 | 访问尺度和闲置余量 | [UAT-AMEV-01](../qa/uat/suites/req0400-access-map-evidence/cases.md#case-1) |
| SC-02 | 同一差异换快照 | [UAT-AMEV-02](../qa/uat/suites/req0400-access-map-evidence/cases.md#case-2) |
| SC-03 | 混合与聚合 | [UAT-AMEV-03](../qa/uat/suites/req0400-access-map-evidence/cases.md#case-3) |
| SC-04 | 不可用与恢复 | [UAT-AMEV-04](../qa/uat/suites/req0400-access-map-evidence/cases.md#case-4) |
| SC-05 | 阅读与合法入口 | [UAT-AMEV-05](../qa/uat/suites/req0400-access-map-evidence/cases.md#case-5) |
| SC-06 | 规范与历史追溯 | [UAT-AMEV-06](../qa/uat/suites/req0400-access-map-evidence/cases.md#case-6) |

## 修订记录

2027-01-01 v0.1 首稿，待独立终审。

2027-01-01 v0.2 按主干 551a4ee47 修订，见[终审核对记录](../reviews/2027-01-01-access-map-decision-review.md)。

2027-01-01 v1.0 独立终审通过，明确同表多入边的模拟边界、快照样本隔离及历史套件引用。
