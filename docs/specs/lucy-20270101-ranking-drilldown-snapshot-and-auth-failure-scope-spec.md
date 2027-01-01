# 调用监控下钻快照一致与 Trace 鉴权失败过滤对齐 Spec

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能合同 Spec / v0.2（问题验证通过，聚焦两项已证实缺陷） |
| 阶段 | S1 |
| 稳定 ID | REQ-0397 |
| 台账号 | 无 |
| 日期 | 2027-01-01 |
| 目标版本 | —（0.46.0 条件候选） · [2027-01-02 规划](../backlog/README.md#plan-046-0102) |
| 需求台 | [缺陷正文](../backlog/entries/REQ-0397-ranking-drilldown-snapshot-and-auth-failure-scope.md) · P1 |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2–5 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §4、§6 · [治理面](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) §2 · [设计系统](../../webui/docs/design-system/README.md) |
| 架构对齐 | AR-05 · 治理面 §2 |
| 设计章节 | [11 数据网格](../../webui/docs/design-system/11-components-data-grid.md) · [14 筛选](../../webui/docs/design-system/14-components-filter-input.md) · [16 状态](../../webui/docs/design-system/16-patterns-states.md) |
| 状态 | S1｜问题验证通过（v0.2），待独立复审，未确权，未获开发授权 |
| 授权边界 | 委托人 2027-01-01 授权主理人跟进并完成问题验证与套件优化。仅文档修订，未授权开发、环境写入、UAT 或发布。 |
| 验收 | SC-01～SC-02，未执行（NOT RUN）。 |
| 配对 Plan | [实施与验收计划](../plans/lucy-20270101-ranking-drilldown-snapshot-and-auth-failure-scope-plan.md) |
| 关联 | [REQ-0378 Spec v0.5](lucy-20270101-webui-mcp-tool-names-spec.md) · [REQ-0328 调用监控](lucy-20261227-req0328-call-monitor-spec.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：运维方在访问日志 Trace 路径按调用专属条件筛选时，不再混入无关 401 鉴权失败行；从调用监控排行下钻至访问日志时，使用与排行一致的起止时间、水印上界与用量口径，计数与明细集合可逐 ID 对平。未新增导航分组、二级菜单或分页 Tab，未触发导航 IA 独立确认。
- 本条出口：Trace 路径默认鉴权失败排除对齐及同号区分（SC-01）、调用监控快照下钻与失效回退（SC-02）。
- 不在本条出口：工具名称统一与历史检索（REQ-0378）、角色保存（REQ-0389）、凭据统计（REQ-0390）、REQ-0314/0328 长窗压测门禁。
- 上线关系：本条收口不表示可上线。

## 产品取舍

任务：运维方从调用监控排行点击工具下钻至访问日志核对明细，或在访问日志调用流水按工具/状态筛选时，需要列表结果与监控数字及既有筛选口径一致。

取舍：2027-01-01 问题验证（`4b583cec1`）实测证实两项直接缺陷：① Trace 路径（`audit-inquiry-trace-query-core.ts:3643`）未复用 `shouldIncludeAuthFailures`，按 `tool` 等调用专属维度筛选时混入独立 401；② `CallMonitor.tsx:133–146` 下钻传相对 `range=24h`，与 `Audit.tsx:725–750` `sinceForRange` 存在 1 小时起算差、开放 `until`、缺 `default_usage` 口径与缺水印。本条聚焦精准修补这两处，不重写调用监控或审计架构。

可验证结果：Trace 与旧路径对同一调用专属筛选返回相同的 `authFailureCount = 0`；CallMonitor 排行计数与下钻明细集合在存在同窗迟到写入时仍逐 ID 相等，点击「重新查询」后才纳入新事件。

## 核心流程（伪代码）

1. Trace 调用列表入口（`audit-inquiry-trace-read.ts` / `audit-inquiry-trace-query-core.ts`）共用 `shouldIncludeAuthFailures` 判定：未显式传 `includeAuthFailures=1` 且存在 `tool`/`outcome`/`primaryStatus`/`tableSearch` 等调用专属条件时，默认排除 `auth_failure_log`；合并列表与 UI `data-testid` 均以 `(eventType, id)` 区分。（SC-01）
2. `aggregateCalls`（`call-monitor-aggregate.ts`）在遍历窗口前冻结 `maxAccessLogId` 水印并写入快照响应的 `window.maxAccessLogId`（与 `window.since`、`window.until` 一并冻结）。（SC-02）
3. `CallMonitor.tsx` `buildAuditCallsHref` 下钻链接传递精确 `since`、`until`、`maxAccessLogId`（或服务端校验的快照引用）与默认用量口径；`Audit.tsx` 识别并沿用该固定窗口与水印，分页与可比导出均复核同一水印。（SC-02）
4. 若快照水印不可复原、失效或用户主动刷新，审计页保留提示并由用户明确触发「重新查询」（移除旧水印、采用新快照并标明差异），不得静默切换为实时开放窗口。（SC-02）

## 一、合同细则（基于 4b583cec1 问题验证）

### 1.1 Trace 路径鉴权失败过滤与同号区分

- **对齐旧路径判据**：`audit-inquiry-trace-query-core.ts:3643`（`mergeCallsWithAuthFailures`）不再仅凭 `filters.includeAuthFailures !== "0"` 决定是否加载 401，而是复用 `audit.ts:4791` 的 `shouldIncludeAuthFailures` 规则：调用方显式传 `includeAuthFailures=1/true` 时包含；显式传 `0/false` 时排除；未显式指定时，只要存在任一调用专属过滤条件（`tool`、`outcome`、`primaryStatus`、`tableSearch`、`callSource`、`sessionId`、`turnId`、`eventId`、`key`、`platform`、`deviceName` 或调用级 `accessGrade`），默认排除 `auth_failure_log`。
- **无工具/无调用专属条件时**：保持既有合并展示与各自计数口径（`authFailureCount` 单列，不计入 `total`）。
- **复合事件键与 DOM 区分**：保留 `Audit.tsx:3990` 已有的复合 React key `${entry.eventType ?? "call"}-${entry.id}` 与 `auth_failure` 不可展开/不可跳工具详情行为；将 `Audit.tsx:1657–1680` 中与调用行重名的 `data-testid`（如 `audit-event-id-${id}`、`audit-primary-status-${id}`）按事件类型区分，对账逻辑按 `(eventType, id)` 分别比对调用与鉴权失败两集合。

### 1.2 排行下钻快照一致

- **窗口与口径对齐**：`CallMonitor.tsx` 点击排行项或失败行跳转 `/admin/audit` 时，不再仅传相对 `range`，而是传该次监控快照冻结的绝对 `since`、`until`、水印上界（`maxAccessLogId`）以及与 `classifyUsage === "default_usage"` 等价的用量筛选口径，消除 `callMonitorWindow` 与 `Audit.tsx` `sinceForRange` 之间的 1 小时边界差与开放上界。
- **迟到写入隔离**：`access_log.id > maxAccessLogId` 的事件（即使 `ts` 落在 `[since, until]` 内）不计入该次精确下钻的首屏、续页与可比导出。
- **失效与重新查询**：水印参数非法、权限不足时按既有拒绝路径处理；用户主动点击「重新查询」时，清除旧水印并重取新快照，界面标明已切换为最新查询结果，不把新结果冒充原排行明细。

## 受影响画像

依据[四画像](../governance/user-personas.md) §5。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P3 运维方 | 按工具筛选日志会混入无关 401；从监控排行下钻后窗口差 1 小时且数字对不上 | 筛选列表纯净，下钻明细与排行同一快照逐 ID 对平 | 观察↑ | SC-01、02 | 快照失效时明示原因并提供「重新查询」 |
| P4 管理层 | 监控排行数字与审计明细计数不一致，难以复核 | 口径与快照一致，便于解释 | 统计解释↑ | SC-02 | — |

## 验收标准

| 编号 | 给定条件、动作与可证伪结果 |
|---|---|
| SC-01 | 库内构造同号 `access_log.id=7`（`tool='lucy_query'`）、`access_log.id=9`（`tool='lucy_query'`）与 `auth_failure_log.id=7`（`reason='invalid_token'`）。不传 `includeAuthFailures` 时，分别以 `tool=lucy_query`、`outcome=ok`、`tableSearch=...` 调用 Trace 列表接口，均返回 `authFailureCount=0` 且 `entries` 不含 `auth_failure#7`，与旧路径一致；无调用专属条件时返回 `auth_failure#7` 且单列计数、DOM `data-testid` 不与 `call#7` 重名、点击 `auth_failure#7` 不打开 `call#7` 详情；显式传 `includeAuthFailures=1` 沿用显式开关。 |
| SC-02 | 在 `/ops/calls` 生成 `24h` 快照（记录 `topTools[lucy_query].calls = N` 及冻结 `[since, until, maxAccessLogId]`）。随后在同 `[since, until]` 窗口内写入新行 `id > maxAccessLogId`（并包含非 `default_usage` 干扰行）。点击排行项下钻 `/admin/audit`，确认 URL 携带精确 `[since, until]`、水印与用量口径，首屏、续页及可比导出逐 ID 等于原 `N` 条；主动点击「重新查询」后新写入事件才出现。 |

最低配置 2C/4Gi，[lean 档](../qa/uat/scale-baseline.md)小批量自建隔离夹具。

## 交互合同

- 路由：/ops/calls、/admin/audit、/admin/audit-reconciliation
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
- E19｜/admin/audit-reconciliation｜首访｜对账记录｜按事件类型与原表 ID 展示
- E20｜/admin/audit-reconciliation｜空｜对账记录｜无记录说明范围
- E21｜/admin/audit-reconciliation｜加载｜对账记录｜等待不报零
- E22｜/admin/audit-reconciliation｜错误｜对账记录｜失败可重查
- E23｜/admin/audit-reconciliation｜0 条｜对账记录｜提示调整条件
- E24｜/admin/audit-reconciliation｜成功｜对账记录｜分别比对调用与鉴权失败两集合
- E25｜/admin/audit-reconciliation｜部分｜对账记录｜原接口不提供某类事件时标不适用
- E26｜/admin/audit-reconciliation｜主动作｜对账记录｜查看对账结果
- E27｜/admin/audit-reconciliation｜决定信息｜对账记录｜事件类型与原表 ID 复合定位

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：未评
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：未评
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：未评
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：未评
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：未评
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：未评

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
- 获授权实施时补齐交互六问与前台浏览器实测证据。当前未评。

## 修订记录

2027-01-01 · v0.2 按主干 `4b583cec1` 问题验证精简并升为 P1：聚焦两项已证实缺陷（Trace 路径调用专属筛选泄漏 401；CallMonitor 下钻相对窗口偏差 1 小时且缺水印与用量口径），补齐逐路由元素清单。

2027-01-01 · v0.1 自 REQ-0378 Spec v0.4 按 MECE 拆出，待问题验证。
