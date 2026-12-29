# REQ-0263：schema 前缀钉选字段引用支持

| 字段 | 内容 |
|---|---|
| 稳定 ID | REQ-0263 |
| 类型 | 修复与兼容维护 |
| 优先级 / 目标版本 | P0（0.42 发布前修复） / v0.42.0 |
| 阶段 | S5｜功能合同已收口（2026-12-17 干净统一镜像 lean 纯 MCP 实测 SC-01–SC-04 PASS；测试台判定 PASS；≠ 可上线；≠ 发版门禁勾选） |
| 核心分母 | 不追加入 0.40 五道闸核心分母；承接 0.42 发布 checklist FE-07（HH42-G05） |
| 授权 | 委托人 2026-12-13 授权基于 11 题三维归因完成优化，可优化既有 Spec／代码并起草新 Spec／代码 |

修复 FE-07：`schema.table.column` 钉选式字段引用被显式拒绝，原用户任务无法完成（短名派生可完成但不回填）。本条在授权与 sourceMap 双重校验下把钉选前缀规范化为 canonical `table.column`，不改字段可见性、不扩授权面、不放宽未知形状。

- [Spec](../../specs/lucy-20261213-schema-prefixed-field-reference-spec.md) · [验收跑次](../../qa/uat/suites/hive-partition-upgrade/runs/2026-12-17-req0263-s5/report.md) · [S5 收口记录](../../reviews/2026-12-17-req0263-s5-closure-record.md)
- [0.42 发布 checklist](../../releases/v0.42.0-hezhou-regression-checklist.md) · [11 题三维归因](../../reviews/2026-12-13-v042-remaining-11-questions-three-gap-analysis.md) · [用户问题总账](../../qa/uat/suites/hive-partition-upgrade/v0.42-broken-questions.md)

证据基线为 [2026-12-12 47 题矩阵](../../qa/uat/suites/hive-partition-upgrade/runs/2026-12-12-v042-three-batch/case-matrix.md)。原 FAIL 保留；工程实现与定向测试不代替 FE-07 真实 MCP 验收。

2026-12-17 干净统一镜像 `ccf00a41`（`gitDirty=false`，lean）真实纯 MCP 实测 SC-01–SC-04 全绿：短名与 `dataforai.superstore_orders.*` 钉选结果逐字一致；不一致前缀／未知／四段／未授权显式拒绝且无部分改写；聚合与行策略结果与 MySQL oracle 一致；审计 `args_summary`／`args_exec` 分列；`lucy_explain_query` 保持 `plan_only`。测试台判定 PASS，收口 S5（功能合同；不代勾发版门禁）。

### 2026-12-29 · 聚合过滤调用指引

委托人授权按[专项方案](../../qa/uat/suites/req0310-runtime-stability/runs/2026-12-29-field-043-044/risks.md)修复和测试。真实 SQLite 聚合上游原文已定位四段过滤字段的语法错误。仅优化已授权规范工具的参数提示，明确连接、来源及字段分开传递。保留既有聚合透传、同名来源解析、行策略、旧协议和未授权不可见约束。客户方言根因仍待独立核对。
