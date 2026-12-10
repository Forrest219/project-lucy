# 无度量明细限定字段引用止血实施计划

| 元数据 | 内容 |
|---|---|
| 文档类型 | 实施 Plan |
| 版本 | v1.0 |
| 状态 | S5｜0.41 最小止血功能合同已收口，见 [OrbStack 跑次](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-10-req0239-orbstack/report.md) |
| 授权边界 | 2026-12-10 授权最小止血，长期方案留存，仅在 OrbStack 验收 |
| 配对 Spec | [功能合同](../specs/lucy-20261210-mcp-qualified-detail-field-spec.md) |
| 验收 | [FQ-01–07](../backlog/entries/REQ-0239-mcp-qualified-detail-field-reference.md#orbstack-验收矩阵) |

## 目标

给合法调用方可执行的格式修正回执，并保持短名主路径和现有授权约束。

## 开工前置

复用 FE-07 OrbStack 红绿基线。采用 Docker lean。复用本地隔离栈的卷和合成数据，按最低范围补齐同名、行列限制与恢复夹具。

## 实施顺序

1. 复核 `webui/server/proxy/mcp-proxy.ts` 的共同授权出口、`acl.ts` 的来源映射和 `caliber-binding.ts` 现有过滤字段解析器。
2. 在既有授权通过后识别目标格式。复用 `respondInvalidArguments`、`detail-recovery.ts` 的回执和审计，并让局部 explain 格式拒绝走相同路径。
3. 在 OrbStack 固定候选及夹具。走真实 MCP 执行 FQ-01–07，按请求 ID 和追踪号核对 Doris 真值、授权、拒绝回执和审计。
4. 保存逐题证据并同步需求台、开发台和测试台。临时凭据撤销，Compose down 保留卷。

## 验收

逐题对齐 [需求验收矩阵](../backlog/entries/REQ-0239-mcp-qualified-detail-field-reference.md#orbstack-验收矩阵)。运行文档形态和台账检查，检查工作区差异。纯 MCP 修复无需浏览器。

## 完成定义

全部必测臂通过后登记功能收口。客户现场联验另行记录。

## 风险

工作区另有 REQ-0237 改动。仅把 REQ-0239 的独立差异装入本次候选，保留现有工作区内容。短名提示按完整来源键校验，禁止全局字符串替换或自动改指。测试采用隔离只读业务身份与合成数据。
