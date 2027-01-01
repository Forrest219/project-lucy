# 调用监控排行与访问日志下钻一致性 Spec

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能合同 Spec / v0.3（终稿） |
| 阶段 | S5 |
| 稳定 ID | REQ-0397 |
| 台账号 | 无 |
| 日期 | 2027-01-01 |
| 目标版本 | v0.46.0 |
| 版本归属 | [2027-01-01 批准的非核心缺陷修复](../backlog/README.md#非核心范围勘误)，不入既有核心分母 |
| 需求台 | [缺陷正文](../backlog/entries/REQ-0397-ranking-drilldown-snapshot-and-auth-failure-scope.md) · P1（不入既有核心分母） |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2–5 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §4、§6 · [治理面](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) §2 · [设计系统](../../webui/docs/design-system/README.md) |
| 架构对齐 | AR-05 · 治理面 §2 |
| 设计章节 | [11 数据网格](../../webui/docs/design-system/11-components-data-grid.md) · [14 筛选](../../webui/docs/design-system/14-components-filter-input.md) · [16 状态](../../webui/docs/design-system/16-patterns-states.md) |
| 状态 | S5｜功能合同已收口，v0.46.0 非核心缺陷修复（v0.3） |
| 授权边界 | 2027-01-01 委托人明示推进至 S2。同日委托人授权 Claude Code 开发、独立 CR、本地验收及提交至 S5，不合并 main，不发布。 |
| 终稿确权 | [终审记录](../reviews/2027-01-01-req0389-0397-s2.md#req-0397) |
| 验收 | [SC-01～02](../qa/uat/suites/req0397-ranking-snapshot/suite.md) · [测试台](../qa/uat/INDEX.md) |
| 收口范围 | SC-01～02，调用筛选、排行下钻与可比导出 · [独立 CR 与收口记录](../reviews/2027-01-01-req0397-s5-closure-record.md) |
| 配对 Plan | [实施与验收计划](../plans/lucy-20270101-ranking-drilldown-snapshot-and-auth-failure-scope-plan.md) |
| 关联 | [REQ-0378 Spec v0.5](lucy-20270101-webui-mcp-tool-names-spec.md) · [REQ-0328 调用监控](lucy-20261227-req0328-call-monitor-spec.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：运维方从工具调用排行进入访问日志，能逐条核对生成该项计数的调用，迟到写入不改变原结果。
- 本条出口：SC-01 既有筛选回归，SC-02 排行下钻、分页、可比导出与失效重查。
- 不在本条出口：重做 REQ-0391 鉴权过滤、REQ-0378 名称解析或现有时间传参，改造对账页、其他监控卡片、独立事件测试标识或长窗压测。导航及 Tab 不变。
- 上线关系：本条收口不表示可上线。

## 产品取舍

任务：从排行进入访问日志复核相同的业务调用，允许显式重查最新数据。

取舍：旧基线 391-A 证明同窗迟到写入会改变结果。`551a4ee47` 已传精确起止时间与 MCP 通道，但排行没有传记录上界。沿用 [REQ-0391 收口记录](../reviews/2027-01-01-req0391-s5-closure-record.md) 与 REQ-0378 工具模式，仅补齐集合一致性。

可验证结果：独立夹具给出预期调用 ID 集合，跨页并集及可比导出均与其相等，重复、漏行或错行均失败。

## 核心流程（伪代码）

1. 在同一数据库读快照内取 access_log 最大 ID（空表为 0），按闭区间 since ≤ ts ≤ until 且 id ≤ maxAccessLogId 聚合。保留毫秒精度与原窗口分桶规则。
2. 每个排行项随响应绑定服务端可验证的快照引用，关联窗口、水印、MCP 通道、default_usage、工具分组与模式、作用域、有效期及数据代次。链接沿用 since、until、channel、tool、toolMode，附快照引用。缓存和刷新以整份响应替换，禁止拼接不同批次。
3. 每次读取、翻页和导出重新验证当前权限及引用，复用 isMcpAuditChannel、classifyUsage 和 projectAuditToolDisplay 对应的排行集合判定，先过滤再计数、排序和分页。保留 capability 聚合别名及 record 原名回退，按 ts、id 降序稳定翻页，游标绑定同一快照。SC-01 复用 0391 默认过滤，遵守 0378 显式工具模式冲突规则。
4. SC-02 对已清理、变更或重建后无法还原的集合、过期引用、参数或游标不匹配，停止精确展示与导出，说明原因。仅凭条数相同不得认定集合可还原。权限撤销按现行规则拒绝。普通无快照链接维持原行为，快照入口缺引用不得降级。主动「重新查询」清除旧引用和游标，按原预设及工具获取新快照并标明已更新。

## 受影响画像

依据[四画像](../governance/user-personas.md) §5。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 使用 MCP | 调用流程不变 | ＝ | SC-02 | — |
| P2 治理方 | 按权限查日志 | 权限与可见范围不变 | ＝ | SC-02 | — |
| P3 运维方 | 同窗迟到记录使明细多于排行 | 可逐条核对 | 观察↑ | SC-01、02 | 失效时显式重查 |
| P4 管理层 | 监控排行数字与审计明细计数不一致，难以复核 | 口径与快照一致，便于解释 | 统计解释↑ | SC-02 | — |

## 验收标准

| 编号 | 给定条件、动作与可证伪结果 |
|---|---|
| SC-01 | 回归 0391。调用与独立 401 同号时按事件类型和 ID 核对。按工具下钻仅见调用，authFailureCount 为 0。普通无调用筛选仍可见独立 401，单列计数且不打开同号调用。复用原测试，不要求改写 DOM 标识。 |
| SC-02 | 24h 窗口构造跨页同时间、起止边界、别名和原名、窗外、非业务及 REST 干扰行。按夹具独立列出各排行项预期 ID。冻结后同窗追加更高 ID 的业务行，确认首屏及续页无重漏、全页并集和可比导出逐 ID 等于预期，计数等于排行。重查才纳入新行。过期、清理、错配游标、篡改窗口和撤权分别拒绝原快照读取及导出，不静默扩大范围。 |

最低配置 2C/4Gi，[lean 档](../qa/uat/scale-baseline.md)小批量自建隔离夹具。

## 交互合同

- 路由：/ops/calls、/admin/audit
- 基准页：/admin/agents
- 一件事：从调用监控排行下钻到访问日志得到同一快照明细，调用筛选不混入无关鉴权失败
- 状态：首访：排行与日志按各自快照加载；空：无数据说明窗口；加载：不展示假零；错误：快照不可用或权限不足说明原因；0 条：说明无匹配；成功：下钻条数与排行一致、筛选结果纯净；部分：主动重查后标明已脱离原快照
- 主动作：沿用各页原主动作，每个动作组至多一个 primary，不做静默换窗或自动重查
- 决定信息：下钻窗口上下界、水印状态及独立鉴权失败单独计数可辨
- 术语：沿用已登记的调用监控、访问日志与鉴权失败术语
- 台账：无新台账
- 状态维度：同一状态维度不得互相否定，工具调用计数与独立鉴权失败计数分列

## 元素清单

- E1｜/ops/calls｜首访｜工具调用排行｜展示排行并绑定当前快照窗口与水印
- E2｜/ops/calls｜空｜工具调用排行｜无调用时说明当前窗口
- E3｜/ops/calls｜加载｜工具调用排行｜刷新期间保留上次快照时间
- E4｜/ops/calls｜错误｜工具调用排行｜失败提示且不伪零
- E5｜/ops/calls｜0 条｜工具调用排行｜无失败时不隐藏排行
- E6｜/ops/calls｜成功｜工具调用排行｜下钻链接携带精确起止时间、水印与用量口径
- E7｜/ops/calls｜部分｜工具调用排行｜慢标记与拒绝数按原口径展示
- E8｜/ops/calls｜主动作｜工具调用排行｜点击排行项按原快照下钻
- E9｜/ops/calls｜决定信息｜工具调用排行｜窗口上下界与计数口径
- E10｜/admin/audit｜首访｜调用流水｜接收下钻固定窗口与水印，或按默认视图加载
- E11｜/admin/audit｜空｜调用流水｜窗口无记录说明范围
- E12｜/admin/audit｜加载｜调用流水｜保留输入与快照参数
- E13｜/admin/audit｜错误｜调用流水｜快照失效或权限不足说明原因，不静默换窗
- E14｜/admin/audit｜0 条｜调用流水｜无匹配时提示调整或重新查询
- E15｜/admin/audit｜成功｜调用流水｜调用专属筛选不混入 401，下钻明细逐 ID 与排行一致
- E16｜/admin/audit｜部分｜调用流水｜无专属筛选时独立鉴权失败单列计数且同号行标识可区分
- E17｜/admin/audit｜主动作｜调用流水｜提供「重新查询」以显式脱离旧水印
- E18｜/admin/audit｜决定信息｜调用流水｜当前快照状态与两类事件计数

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 设计审阅依据

S3 设计审阅依据（Q1～Q6）：排行链接进入调用流水，页头维持既有刷新及导出动作预算，重查放在快照面板内。无数据、零匹配、失效与权限拒绝分别解释。保留时间精度及原统计范围，沿用数据网格、筛选和状态面板，失效不替换为空表。沿用已登记术语，标识符按下节防翻译。运行证据见[实栈跑次](../qa/uat/suites/req0397-ranking-snapshot/runs/2027-01-01-candidate.md)。

## Terminology Compliance

This feature follows [Lucy 产品术语规范](../../webui/docs/00-product-terminology-standard.md).

New terms: 无（复用既有调用监控、访问日志与鉴权失败术语）。Identifiers use `translate="no"` and `notranslate`.

## Design System Compliance

### Referenced Specs
- 采用 [11 数据网格](../../webui/docs/design-system/11-components-data-grid.md)、[14 筛选](../../webui/docs/design-system/14-components-filter-input.md)、[16 状态](../../webui/docs/design-system/16-patterns-states.md)、[20 页面布局](../../webui/docs/design-system/20-patterns-page-layout.md)。

### What This Change Follows
- 状态提示在原面板内呈现，保留键盘与 URL 恢复能力，不改导航或分页 Tab（未触发导航 IA 独立确认）。

### Exceptions (If Any)
- 无。

### Follow-up Needed
- S3 已完成设计审阅。前台浏览器实测与 API 计时见[实栈跑次](../qa/uat/suites/req0397-ranking-snapshot/runs/2027-01-01-candidate.md)。

## 修订记录

2027-01-01 · v0.3 委托人明示确权至 S2。复用 0391 过滤和 0378 固定时间窗，聚焦排行快照逐条核对与失效重查。

2027-01-01 · v0.2 按主干 `4b583cec1` 问题验证精简并升为 P1：聚焦两项已证实缺陷（Trace 路径调用专属筛选泄漏 401；CallMonitor 下钻相对窗口偏差 1 小时且缺水印与用量口径），补齐逐路由元素清单。

2027-01-01 · v0.1 自 REQ-0378 Spec v0.4 按 MECE 拆出，待问题验证。
