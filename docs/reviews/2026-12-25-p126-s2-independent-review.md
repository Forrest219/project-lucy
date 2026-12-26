# P1-26（REQ-030-047）字段暴露台账落点与 KTX 装载隔离 S2 独立终审记录

| 字段 | 记录 |
|---|---|
| 日期与基线 | 2026-12-25，分支 `docs/v045-req0314-0199-0198`，基准 `origin/main @ 2a8feae9` |
| 审阅对象 | [P1-26 Spec](../specs/lucy-20261114-field-exposure-ledger-landing-fix-spec.md)（v1.0） · [父合同 P0-A Spec](../specs/lucy-20261107-semantic-source-field-exposure-spec.md) · [UAT 复测套件](../qa/uat/suites/semantic-source-field-exposure/suite.md) |
| 审阅结论 | **READY（S2 终稿确权）** |
| 授权边界 | 委托人 2026-12-25 明示批准推进至 S2 终稿确权，并按 `REQ-0199` `OQ-1` 拍板作为独立先合最小修复 PR 的设计基线；本轮仅做文档定稿与台账同步，**未修改任何运行代码，未获 S3 开发授权，复测维持 `NOT RUN`，≠ 可上线** |

## 1. S2 终审核验清单

| 检查项 | 结论 | 核验依据 |
|---|---|---|
| 根因与源码位置核实 | ✅ 通过 | `webui/server/proxy/field-exposure.ts` 现行仍将台账落盘在 `semantic-layer/<conn>/_exposure/<source>.yaml`，Wave B 实测证伪 KTX 0.16.0 会误当 source overlay 装载导致 `composeOverlay` 报错与整连接查数中断。 |
| 决策完备性（D1–D6） | ✅ 通过 | D1 冻结正式落点 `<contentRoot>/exposure/<conn>/<source>.yaml`；D2 将 `exposure` 纳入内容根一等目录并严格隔离出 KTX 上传与 `changedSources`；D3 统一四处路径判定与绝对路径解析；D4 明确旧 `_exposure/` 迁移/清理、禁止双写权威；D5–D6 锁死 trimmed 激活、同连接合法查数零回归与 `excluded_columns: []` 恢复路径。 |
| 验收与测试台挂钩（SC-01–SC-06） | ✅ 通过 | 6 条验收断言一一对应，已挂入既定测试台 [`UAT-SUITE-FIELD-EXPOSURE`](../qa/uat/suites/semantic-source-field-exposure/suite.md) 复测用例 `UAT-EXPOSURE-02-R`／`03`／`04`，可直接关闭 `GAP-UAT-P0-A-EXPOSURE`。 |
| 与下游 `REQ-0199` 衔接 | ✅ 通过 | 按 `REQ-0199` `OQ-1`（方案 A），本条以独立最小修复 PR 先行合入并通过复测，再合入 `REQ-0199` 功能 PR，职责边界清晰、回退面极小。 |

## 2. 终审判定

**READY（S2 终稿确权）**。`P1-26`（`REQ-030-047`）Spec v1.0 达成设计冻结。S2 终稿确权 ≠ S3 开发授权 ≠ UAT PASS ≠ 可上线；开代码前须另获委托人针对最小修复 PR 的 S3 开发授权。
