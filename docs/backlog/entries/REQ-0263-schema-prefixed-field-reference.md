# REQ-0263：schema 前缀钉选字段引用支持

| 字段 | 内容 |
|---|---|
| 稳定 ID | REQ-0263 |
| 类型 | 修复与兼容维护 |
| 优先级 / 目标版本 | P0（0.42 发布前修复） / v0.42.0 |
| 阶段 | 现值以配对 Spec 阶段为准 |
| 核心分母 | 不追加入 0.40 五道闸核心分母；承接 0.42 发布 checklist FE-07（HH42-G05） |
| 授权 | 委托人 2026-12-13 授权基于 11 题三维归因完成优化，可优化既有 Spec／代码并起草新 Spec／代码 |

修复 FE-07：`schema.table.column` 钉选式字段引用被显式拒绝，原用户任务无法完成（短名派生可完成但不回填）。本条在授权与 sourceMap 双重校验下把钉选前缀规范化为 canonical `table.column`，不改字段可见性、不扩授权面、不放宽未知形状。

- [Spec](../../specs/lucy-20261213-schema-prefixed-field-reference-spec.md)
- [0.42 发布 checklist](../../releases/v0.42.0-hezhou-regression-checklist.md) · [11 题三维归因](../../reviews/2026-12-13-v042-remaining-11-questions-three-gap-analysis.md) · [用户问题总账](../../qa/uat/suites/hive-partition-upgrade/v0.42-broken-questions.md)

证据基线为 [2026-12-12 47 题矩阵](../../qa/uat/suites/hive-partition-upgrade/runs/2026-12-12-v042-three-batch/case-matrix.md)。原 FAIL 保留；工程实现与定向测试不代替 FE-07 真实 MCP 验收。
