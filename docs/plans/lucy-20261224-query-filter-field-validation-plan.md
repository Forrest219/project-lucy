# 查询过滤字段前置校验与非列误用归因 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v0.2 |
| 日期 / 稳定 ID | 2026-12-24 / REQ-0291 |
| 架构对齐 | MCP §6.1 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-10 |
| 状态 | S5｜v0.2 终稿。2026-12-24 委托人明示确权，开发授权已获得（限后续补缺与复验）。#175 已合入，本地 `dddf0b2d` [UAT PASS](../qa/uat/suites/query-filter-field-validation/runs/2026-12-24-codex-lean/report.md)，功能合同已收口 |
| 授权边界 | 2026-12-24 起限本合同补缺与复验。第二批仅登记，第三批获准执行。历史指令缺口保留 |
| 裁定 | [终稿确权与授权记录](../reviews/2026-12-24-req0291-contract-review.md) · [历史时间线](../reviews/2026-12-24-req0291-authorization-history.md) · [验收用例](../qa/uat/suites/query-filter-field-validation/cases.md) |
| 验收 | [套件](../qa/uat/suites/query-filter-field-validation/suite.md) SC-01～06，以[测试台](../qa/uat/INDEX.md)为准 |

## 目标

将[历史联合 Plan](./lucy-20261220-req0291-0279-0284-unified-validation-envelope-plan.md)中的过滤字段分支独立验收。复用既有实现和证据，保留联合 PR 的排序、其他字段归因和公共信封归属。不得据此更新其他需求判定。

## 开工前置

复核[授权时间线](../reviews/2026-12-24-req0291-authorization-history.md)和[合同评审](../reviews/2026-12-24-req0291-contract-review.md)。按委托人已确认的 v0.2 复核唯一来源、度量和目录缺失的处理边界。另行开工时从当时主干选择隔离工作区，记录目标 SHA、构建标志、目录、授权快照及夹具版本。

## 分步核查与验收

1. 将[历史证据](../qa/uat/suites/query-filter-field-validation/evidence.md)与候选差异逐项对应。核对 `query-guardrails.ts` 和 `query-filter-field-validation.test.ts` 的解析分支，覆盖 SC-01～03、06。用两个可见同名来源、单一可见来源和明确限定来源作对照，检查是否错误合并候选。合法度量须对照原有实际执行和权限结果。
2. 按[用例](../qa/uat/suites/query-filter-field-validation/cases.md)从纯 MCP 入口验证受限身份与对照身份。核对 `mcp-proxy.ts`、`audit-classification.ts` 下发、审计及实际结果，覆盖 SC-04～05。若发现偏差，先记录首败，按授权最小修复和复验。
3. 复核联合 Plan 指定的 Node v24.14.1 定向 vitest、typecheck 和真实入口证据。局部校验随用例记录同数据、同身份的耗时与调用数。若实际差异改变权限热路径、共享执行或引入跨请求放大，升级为受影响场景的 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md)。

## 完成定义

SC-01～06 逐条有可重放的输入、预期和脱敏结果，受限身份正反例、持久化审计和合法恢复均有证据。保留首败、未知项及复测记录，在套件 `runs/` 挂跑次并同步 INDEX。必测缺证均不得用历史 CI 或管理员结果代替。

## 风险与回退

过宽匹配可能掩盖跨连接歧义，过窄匹配可能误杀合法度量。回归时保留原请求与同权限合法对照，仅评估撤回对应增量，禁止旁路 ACL、修改语义配置或 KTX 源码。关联问题另行归属。

## 浏览器验证

不适用：本合同不改变用户可见 WebUI 表面。验证入口为纯 MCP、上游调用记录与审计读回。

## 2026-12-24 第三批实施记录

SC-01～06 已复验。只按唯一可见来源判定，跨连接同名列、受限行域、真实下发和审计均已对照。[跑次与首败](../qa/uat/suites/query-filter-field-validation/runs/2026-12-24-codex-lean/report.md)记录了 `dddf0b2d` 的复验范围。仅收口过滤字段合同，部署指导与上游诊断另核。
