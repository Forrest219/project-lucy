# REQ-0395：指标与 MCP 问数的连通优化（占位）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0395` |
| 类型 | `概念`（占位） |
| 优先级 | `P1`（不入既有核心分母） |
| 阶段 | `S0` |
| 目标版本 | 0.47（2027-01-01 委托人裁定放入 0.47，迭代优化项，不入核心分母；核心为 REQ-0207，排在其与 REQ-0375 之后，容量不足须另行裁定，不得挤占核心） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。仅占位与规划 |

## 来源与背景

- 任务：2027-01-01 评审结论。现链路为 LLM 自行决定是否调用 `metric_search`、`metric_get`，再手工映射到 `lucy_query`，增加往返且依赖 Agent 自觉。
- 证据：源码已读（`webui/server/proxy/metric-tools.ts`、`webui/config/data-qa-instructions.md`）。无现场复现。
- 决定：`待证`。以 REQ-0375 的 1、2、3 轮基线为前提，不先于基线动工。

## 任务与依据

- 目标：不新增必经轮次，提高指标类问题第 1 轮命中率。
- 依据：[REQ-0242](REQ-0242-metric-semantic-binding-and-mcp.md) 只读发现；[REQ-030-024](../README.md) 表级歧义门闩（指标级暂无）。

## 期望方向（非实现承诺）

- `metric_search` 对前 1–3 项直接带回 `query_measure_ref`、可用维度与避坑提示，`metric_get` 退为深查。
- `lucy_query` 响应 `_meta` 反向附上所用度量对应的认证指标口径，零额外轮次。
- 多个同分指标跨源命中时返回 `ambiguous` 与候选差异。
- 验收：1、2、3 轮命中不低于基线，平均往返不增加，响应字节有预算，纯 MCP 用户与无指标目录老客户不受影响。

## 非目标与边界

- 不强制所有问答先查指标，不改查数引擎与 ACL。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- [指标能力路线图](../../roadmap/lucy-20270101-metric-capability-roadmap.md) · [REQ-0375](REQ-0375-metric-discovery-match-and-failure-hints.md)
- 配对 Spec / Plan：待立项
