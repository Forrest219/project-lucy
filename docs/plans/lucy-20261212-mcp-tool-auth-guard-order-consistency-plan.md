# MCP 工具授权门禁与参数校验顺序一致性 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 | Plan |
| 架构对齐 | MCP §6.3 · MCP ADR-03 · AUTH-06 · AUTH-12 · AR-02 · AR-05 · ADJ-004 · ADJ-005 |
| 版本 | v1.0 |
| 日期 | 2026-12-19 |
| 状态 | S5｜功能合同已收口（2026-12-19 委托人确认；[收口记录](../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md)；≠ 可上线；≠ 发布取证） |
| 本次优化计划版本 | v0.44.0 |
| 本次优化批次 | P0 |
| 授权边界 | 委托人批准终稿与开发落地至 S5，并于 2026-12-19 明示确认 S5 收口 |
| 测试台 | [UAT-SUITE-MCP-TOOL-AUTH-GUARD-ORDER](../qa/uat/suites/mcp-tool-auth-guard-order/suite.md)（PASS） |
| 验收 | [Spec](../specs/lucy-20261212-mcp-tool-auth-guard-order-consistency-spec.md) SC-01–SC-09；见 [S5 收口记录](../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md) |
| 需求正文 | [REQ-0200](../backlog/entries/REQ-0200-mcp-tool-auth-guard-order-consistency.md) |

## 目标与 Before／After

将“已登记无工具权却先收到缺参”收敛为工具通道先拒绝，保留合法工具的参数错误与对象授权；不通过统一包装掩盖真实执行顺序。四核心用户及 CIO-01／03、OPS-03、EXP-02／04、STORY-01／02／03／06／07 的任务与验收对应以 Spec §2 为准。

## 开工前置

1. 独立终稿确权、明确运行开发与验证授权；本次计划标签不授权施工或 UAT。
2. 冻结当次 Proxy／ACL 与工具登记基线、错误载体和原高优先级拒绝；核对 REQ-0218 begin 例外、REQ-0252 alias/action 及现有预算合同。
3. 确认可复用的无对象 lookup 工具通道权威判定；不能复制第二份 ACL，也不以整注册表实施为窄修的隐含前置。

## 实施步骤（已落地）

| 步骤 | 范围与责任 | 后续验收 |
|---|---|---|
| A1 | Lucy Proxy／ACL 维护者梳理协议解析、身份、AbsoluteDeny／unknown／全局状态、工具通道、**多态工具静态子动作／section 通道**、必填目标参数校验及对象级完整授权顺序；作为 `v0.44.0` 第一步先于 `REQ-0252` Step B 切名落地 | SC-01／03／06 |
| A2 | 在 `mcp-proxy.ts` 中将工具与静态子动作通道权威判定前置至 `validateLucyToolArgs` 之前，无权即停；聚合只读探针空参仅在权威可读且至少有一个已授子视图时返回 `ungranted_omitted`（空已授集报 `ops_not_granted`、策略不可读报原可重试权威错误）；合法通道缺参返回与当前会话 profile 同源一致的 `invalid_arguments` | SC-02／04／06 |
| A3 | 覆盖知识／ops／数据授权差异、完整 grant、合法兼岗及 begin 可登记例外；保留输出／提交前重验及预算唯一入口 | SC-05／07／09 |
| A4 | 原事故空参 Day-0、正向补参、局部 helper 故障与恢复；再补全工具类型和撤权矩阵 | SC-08及SC-01–09 |

## 夹具与验收设计

最低充分档 **lean**，复用已有 named volume；专属少量身份、来源和不存在哨兵对象，水位只引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。不重灌共享数据；未来 Docker Compose 显式项目名、一次性 `run --rm`、会话结束 `down` 保留卷。

先证明无工具权零目标 lookup、合法缺参后同入口成交，再以独立计数／故障注入证明未进入业务层；访问审计与业务副作用分列。原始 MCP 载体、层级、身份、候选指纹和全尝试落证；2026-12-19 已完成隔离 Docker arm64 实机验证（见 [S5 跑次](../qa/uat/suites/mcp-tool-auth-guard-order/runs/2026-12-19-tier2-s5-docker-uat/report.md) 与 [S5 收口记录](../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md)），判定 **PASS**。

## 浏览器验证

不适用：本条为纯 MCP／后端顺序修复，不改变用户可见 WebUI；若后续扩大 UI 范围须先修订交互合同及前台浏览器即时计时。

## 风险

- 只改错误码却仍查对象：SC-02／08 独立计数和故障点打假。
- 工具通道早拒绝误伤当前特殊合法路径：SC-04／07 明确保留合法缺参、REQ-0218 begin 与额外获授 Explorer。
- 将 unknown／AbsoluteDeny 或权威不可用全包成普通拒绝：SC-03 保留各层原因及下一步。
- 增加第二套 ACL 或重复计费：复用权威判定与原预算入口，SC-05／06／09 正反核对。

## 完成定义

本条已于 2026-12-19 经隔离 Docker arm64 实机验证并获委托人明示确认推进至 **S5｜功能合同已收口**（测试台判定 **PASS**，详见 [S5 收口记录](../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md)）；本条收口不表示可上线，也不构成发布取证。
