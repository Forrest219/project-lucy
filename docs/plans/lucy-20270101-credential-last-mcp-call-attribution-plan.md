# 凭据最近业务使用与前缀碰撞归属 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v0.2（问题验证后精简，暂缓至 0198 合入） |
| 稳定 ID | REQ-0390 |
| 台账号 | 无 |
| 日期 | 2027-01-01 |
| 目标版本 | —（0.46.1 待证） · [2027-01-02 规划](../backlog/README.md#plan-046-0102) |
| 需求台 | [需求正文](../backlog/entries/REQ-0390-credential-last-mcp-call-attribution.md) |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2–5 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §4、§6 · [治理面](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) §2 · [设计系统](../../webui/docs/design-system/README.md) |
| 架构对齐 | AUTH-06 · 治理面 §2 · AR-05 |
| 设计章节 | [11 数据网格](../../webui/docs/design-system/11-components-data-grid.md) · [16 状态](../../webui/docs/design-system/16-patterns-states.md) |
| 状态 | S1｜问题验证待证（v0.2，暂缓至 0198 合入），未确权，未获开发授权 |
| 授权边界 | 委托人 2027-01-01 授权主理人跟进并完成问题验证与套件优化。仅文档修订，未授权开发、环境写入、UAT 或发布。 |
| 验收 | SC-01～SC-02，未执行（NOT RUN）。 |
| 配对 Spec | [功能合同](../specs/lucy-20270101-credential-last-mcp-call-attribution-spec.md) |
| 关联 | [REQ-0378 Plan v0.5](lucy-20270101-webui-mcp-tool-names-plan.md) · [REQ-0198](../backlog/entries/REQ-0198-governed-semantic-data-api.md) |

## 目标

为 `GET /api/admin/agents/:userId` 与 `GET /api/admin/tokens` 补齐同用户 `token_prefix_collision` 单凭据归属守卫，并在 Agent 详情复用既有「最近业务使用（`last_business_use`）」与原「最近 MCP 访问 / 最近访问」并列展示。

## 产品取舍

任务：避免前缀碰撞时把一条调用记录复制给多张凭据，并在 Agent 详情看清最近业务调用。

取舍：继承[配对 Spec](../specs/lucy-20270101-credential-last-mcp-call-attribution-spec.md#产品取舍)。2027-01-01 问题验证（`4b583cec1`）确认碰撞属低概率口径一致问题，且协议中性「最近访问」及 `channel` 列归尚未合入主干的 REQ-0198；故降级为 P2，暂缓至 REQ-0198 合入后重评，不提前绑定跨分支联验。

可验证结果：同用户碰撞凭据不再复制推断字段且界面提示“无法区分凭据”；Agent 详情在发生后续 `tools/list` 后仍可见此前「最近业务使用」。

## 开工前置

1. 问题验证（`4b583cec1`）已完成，结论为**待证 / 暂缓**。重开条件：REQ-0198 D7 合入主干后复核 `/admin/tokens` 与 `/admin/agents/:userId` 实貌，或出现真实运维排查诉求。
2. 未授权不改代码、配置、库表或线上数据。

## 源码依据与实施路径（待重开后细化）

行号引用主干 `4b583cec1`，相对 `webui/`。

| 批次 | 必查源码 | 预期工作与退出条件 |
|---|---|---|
| A　单凭据前缀碰撞守卫 | `server/admin/agent-statistics-queries.ts:58–95,304–373`、`server/admin/agents.ts:668–735`、`server/admin/tokens.ts:144–175,595–650`、`server/__tests__/admin-agents.test.ts:435–465` | 按用户权威凭据清单统计前缀出现次数；次数 > 1 时单凭据行清空 `last_used`/`last_tool`/`last_outcome`/`last_business_use` 等推断字段并标 `token_prefix_collision`。异用户同前缀保持隔离。SC-01 |
| B　Agent 详情补显最近业务使用 | `server/admin/agents.ts:668–700,2765–2789`、`src/pages/admin/AgentDetail.tsx:1645–1660`、`src/pages/admin/Tokens.tsx:365,465–470` | `GET /api/admin/agents/:userId` 复用 `getLastBusinessUseMap` 返回 `last_business_use`；`AgentDetail.tsx` 与既有「最近 MCP 访问 / 最近访问」并列展示，碰撞时显示“无法区分凭据”。SC-02 |

## 验收

SC-01～02 见配对 Spec。最低配置 2C/4Gi，lean，小批量自建隔离夹具。用显式项目名和仓内 Compose 文件，结束 `down` 保留卷。

## 浏览器验证

- 路由：/admin/agents、/admin/agents/:userId
- 视口：1440×900
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18
- 证据：未执行

## 风险与回退

| 风险 | 停止条件与应对 |
|---|---|
| 碰撞凭据显示成“尚未访问”造成误撤销 | 出现即停止，必须显式区分为“无法区分凭据”。 |
| 与 REQ-0198 E30–32 文案冲突 | 待 0198 合入后直接基于其「最近访问」字段增量叠加，不重复改写标签。 |

## 完成定义

本次交付止于问题验证后的 v0.2 精简草案与索引更新，当前暂缓，未确权、未开发、未验收。

## 修订记录

2027-01-01 · v0.2 按主干 `4b583cec1` 问题验证精简：复用既有 `getLastBusinessUseMap` 与「最近业务使用」口径，移除跨未合入分支联验阻断，暂缓至 REQ-0198 合入后重评。

2027-01-01 · v0.1 自 REQ-0378 Plan v0.4 按 MECE 拆出，待问题验证。
