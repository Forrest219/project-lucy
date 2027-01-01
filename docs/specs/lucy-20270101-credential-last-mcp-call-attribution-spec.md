# 凭据最近业务使用与前缀碰撞归属 Spec

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能合同 Spec / v0.2（问题验证后精简，暂缓至 0198 合入） |
| 阶段 | S1 |
| 稳定 ID | REQ-0390 |
| 台账号 | 无 |
| 日期 | 2027-01-01 |
| 目标版本 | —（0.46.1 待证） · [2027-01-02 规划](../backlog/README.md#plan-046-0102) |
| 需求台 | [需求正文](../backlog/entries/REQ-0390-credential-last-mcp-call-attribution.md) · P2（待证，暂缓） |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2–5 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §4、§6 · [治理面](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) §2 · [设计系统](../../webui/docs/design-system/README.md) |
| 架构对齐 | AUTH-06 · 治理面 §2 · AR-05 |
| 设计章节 | [11 数据网格](../../webui/docs/design-system/11-components-data-grid.md) · [16 状态](../../webui/docs/design-system/16-patterns-states.md) |
| 状态 | S1｜问题验证待证（v0.2，暂缓至 0198 合入），未确权，未获开发授权 |
| 授权边界 | 委托人 2027-01-01 授权主理人跟进并完成问题验证与套件优化。仅文档修订，未授权开发、环境写入、UAT 或发布。 |
| 验收 | SC-01～SC-02，未执行（NOT RUN）。 |
| 配对 Plan | [实施与验收计划](../plans/lucy-20270101-credential-last-mcp-call-attribution-plan.md) |
| 关联 | [REQ-0378 Spec v0.5](lucy-20270101-webui-mcp-tool-names-spec.md) · [REQ-0198](../backlog/entries/REQ-0198-governed-semantic-data-api.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：同用户多张凭据发生 `token_prefix_collision` 时，单凭据行与汇总统计保持同一口径，不向碰撞凭据输出推断的最近使用字段；`/admin/agents/:userId` 复用既有「最近业务使用（`last_business_use`）」与「最近 MCP 访问 / 最近访问（`last_used`）」并列展示。未改动导航或分页 Tab，未触发导航 IA 独立确认。
- 本条出口：两处凭据 API 的前缀碰撞守卫与 Agent 详情「最近业务使用」展示（SC-01～02）。
- 不在本条出口：REQ-0198 的 `channel` 列、协议标签与「最近访问」改名（归 0198 v1.7 D7、E6、E30–32）、工具名称统一（REQ-0378）、角色保存（REQ-0389）、排行快照（REQ-0397）。
- 上线关系：本条收口不表示可上线。

## 产品取舍

任务：治理与运维方在 `/admin/agents/:userId` 与 `/admin/tokens` 核对凭据活跃度时，不因哈希前缀碰撞被误导，并能区分最近业务调用与最近协议握手。

取舍：2027-01-01 问题验证（`4b583cec1`）证实两项代码级不一致（`agents.ts`/`tokens.ts` 凭据行未复用 `hasUserTokenPrefixCollision`；`AgentDetail.tsx` 缺已登记的「最近业务使用」），同时推翻了“协议更新 `last_used` 属缺陷”的误判（[术语规范 L621–622](../../webui/docs/00-product-terminology-standard.md) 已明确区分「最近 MCP 访问」与「最近业务使用」）。因随机 SHA-256 碰撞概率极低且 REST 通道属尚未合入主干的 REQ-0198，降级为 P2 并暂缓至 0198 合入后一并评估，不提前引入跨分支联验阻断。

可验证结果：同用户碰撞凭据不返回推断字段且显示“无法区分凭据”，异用户同前缀正常隔离；Agent 详情在仅发生后续 `tools/list` 协议请求时仍可看见此前「最近业务使用」时间。

## 核心流程（伪代码）

1. 生成用户凭据视图前，按同一用户的权威凭据清单计算各 19 字符 `token_hash_prefix` 的出现次数（复用 `canonicalTokenPrefix`）。（SC-01）
2. 某前缀在同用户下出现次数 > 1 时，标记该凭据 `usageAttributionState = "token_prefix_collision"`，清空其 `last_used`、`last_tool`、`last_outcome`、`last_business_use` 及设备/IP 推断字段；不同用户的同前缀互不影响。（SC-01）
3. `GET /api/admin/agents/:userId` 复用既有 `getLastBusinessUseMap` 返回每张非碰撞凭据的 `last_business_use`；`AgentDetail.tsx` 将「最近业务使用」与既有「最近 MCP 访问 / 最近访问」并列展示，缺省时标明“暂无业务使用”。（SC-02）

## 一、合同细则（对齐 Spec 189 与 REQ-0198 分工）

1. **前缀归属守卫**：`agents.ts:718–732`（`userToAgent`）与 `tokens.ts:144–175`（`projectTokenListRow`）在映射 `lastUsedMap` 与 `lastBusinessUseMap` 前，须按同用户权威凭据清单检查前缀唯一性。发生同用户碰撞时，与 `stats.credentialMetricsReason = "token_prefix_collision"` 保持同一口径：不把同一条 `access_log` 复制给多张凭据，前端显示“无法区分凭据”。跨用户同前缀继续按 `(user_id, token_hash_prefix)` 严格隔离。
2. **复用既有「最近业务使用」**：沿用 `00-product-terminology-standard.md` L621–622 定义，不新造“最近 MCP 工具调用”新术语。`AgentDetail.tsx` 参照 `Tokens.tsx:365,465` 展示 `last_business_use`（默认用量业务调用）并保留原 `last_used`（协议握手亦更新）。
3. **与 REQ-0198 的解耦**：本条不引入或依赖尚未合入主干的 `channel` 列。待 REQ-0198 D7 合入主干且完成其 E6、E30–32 协议标签与「最近访问」改造后，再重评是否需要在 `getLastBusinessUseMap` 中按通道细分或直接合入本条。

## 受影响画像

依据[四画像](../governance/user-personas.md) §5。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P2 治理方 | Agent 详情只见 `last_used`（会被 `tools/list` 覆盖），碰撞时多张凭据显示同一记录 | 并列看到「最近业务使用」，碰撞时明示无法区分 | 排查↑ | SC-01、02 | 碰撞时显示“无法区分凭据”，不误报“尚未访问” |
| P3 运维方 | 需切到 `/admin/tokens` 才能核对凭据最近业务使用 | 在 Agent 详情同屏可见 | 观察↑ | SC-02 | — |

## 验收标准

| 编号 | 给定条件、动作与可证伪结果 |
|---|---|
| SC-01 | 同用户配置两张同 19 字符前缀凭据（`tok-a`、`tok-b`），另一用户 `u2` 配置同前缀凭据（`tok-c`）。仅写入 `u1` 的 `lucy_query` 与 `tools/list` 记录。`GET /api/admin/agents/u1` 与 `GET /api/admin/tokens` 中 `tok-a`/`tok-b` 的 `last_used`、`last_tool`、`last_business_use` 均为空且带 `token_prefix_collision` 标识，界面显示“无法区分凭据”；`u2` 的 `tok-c` 不受影响；同用户唯一前缀对照组正常返回两项时间。 |
| SC-02 | 单用户唯一前缀凭据在 T1 执行 `lucy_query`，在 T2（> T1）执行 `tools/list`。`GET /api/admin/agents/:userId` 与前台 Agent 详情同时展示「最近业务使用」= T1 与「最近 MCP 访问 / 最近访问」= T2，与 `/admin/tokens` 口径一致。 |

最低配置 2C/4Gi，[lean 档](../qa/uat/scale-baseline.md)小批量自建隔离夹具。

## 交互合同

- 路由：/admin/agents、/admin/agents/:userId
- 基准页：/admin/agents
- 一件事：在 Agent 详情看清每张凭据的最近业务使用，并在前缀碰撞时明示无法区分
- 状态：首访：展示凭据列表与最近业务使用；空：无凭据说明原因；加载：不沿用其他凭据数据；错误：读取失败可重试且不报无调用；0 条：仅有协议握手时标明暂无业务使用；成功：正确并列展示两项时间；部分：碰撞时显示无法区分凭据
- 主动作：沿用各页原主动作，每个动作组至多一个 primary，不做隐式改配或推断归属
- 决定信息：区分「最近业务使用」与「最近 MCP 访问 / 最近访问」及碰撞状态
- 术语：沿用[术语规范](../../webui/docs/00-product-terminology-standard.md)已登记的「最近业务使用」「最近 MCP 访问」
- 台账：无新台账
- 状态维度：同一状态维度不得互相否定，无法区分与无记录不得混用

## 元素清单

- E1｜/admin/agents/:userId｜首访｜凭据列表｜展示「最近业务使用」与原最近访问
- E2｜/admin/agents/:userId｜空｜凭据列表｜无凭据时沿用原说明
- E3｜/admin/agents/:userId｜加载｜凭据列表｜不沿用其他身份或凭据数据
- E4｜/admin/agents/:userId｜错误｜凭据列表｜读取失败可重试，不误报无使用
- E5｜/admin/agents/:userId｜0 条｜凭据列表｜仅有协议调用时标明暂无业务使用
- E6｜/admin/agents/:userId｜成功｜凭据列表｜并列显示最近业务使用与最近访问时间
- E7｜/admin/agents/:userId｜部分｜凭据列表｜前缀碰撞时显示无法区分凭据且隐藏推断字段
- E8｜/admin/agents/:userId｜主动作｜凭据列表｜沿用原凭据操作，不新增 primary
- E9｜/admin/agents/:userId｜决定信息｜凭据列表｜两项时间口径及碰撞提示可辨
- E10｜/admin/agents｜首访｜Agent 列表｜入口与列保持原样，不新增列
- E11｜/admin/agents｜空｜Agent 列表｜沿用原空态说明
- E12｜/admin/agents｜加载｜Agent 列表｜沿用原加载态
- E13｜/admin/agents｜错误｜Agent 列表｜沿用原错误态
- E14｜/admin/agents｜0 条｜Agent 列表｜沿用原 0 条说明
- E15｜/admin/agents｜成功｜Agent 列表｜列表汇总与详情碰撞口径一致
- E16｜/admin/agents｜部分｜Agent 列表｜碰撞时汇总统计维持 partial 口径
- E17｜/admin/agents｜主动作｜Agent 列表｜进入 Agent 详情
- E18｜/admin/agents｜决定信息｜Agent 列表｜统计可用性提示保持一致

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：未评
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：未评
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：未评
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：未评
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：未评
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：未评

## Terminology Compliance

This feature follows [Lucy 产品术语规范](../../webui/docs/00-product-terminology-standard.md).

New terms: 无（复用既有 `最近业务使用` L622 与 `最近 MCP 访问` L621）。Identifiers use `translate="no"` and `notranslate`.

## Design System Compliance

### Referenced Specs
- 采用 [11 数据网格](../../webui/docs/design-system/11-components-data-grid.md)、[16 状态](../../webui/docs/design-system/16-patterns-states.md)、[20 页面布局](../../webui/docs/design-system/20-patterns-page-layout.md)。

### What This Change Follows
- 状态和碰撞提示在原凭据行内呈现，不改导航与分页 Tab（未触发导航 IA 独立确认）。

### Exceptions (If Any)
- 无。

### Follow-up Needed
- 待 REQ-0198 合入主干后重评并补齐交互六问。当前未评。

## 修订记录

2027-01-01 · v0.2 按主干 `4b583cec1` 问题验证精简：对齐术语规范（复用既有「最近业务使用」而非新造术语），聚焦前缀碰撞守卫与 Agent 详情补显，去除跨未合入分支联验阻断，降级 P2 暂缓至 REQ-0198 合入后重评。

2027-01-01 · v0.1 自 REQ-0378 Spec v0.4 按 MECE 拆出，待问题验证。
