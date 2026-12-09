# 错题：症状 12-06 就见过，被裁为「既有设计」后只登记 S0 无人跟进，v0.40.0 出 tag 次日客户现场同症状再现

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-09 |
| 标签 | `gate-gap` `ux-regression` `contract-stack` `sev-med` |
| 环境 | 客户现场 `v0.40.0` 单进程（取证报告）；本机隔离 lab（Doris 2.0.14 外部 Catalog，`lucy-v0.41` 工作区构建，在该路径上与 `v0.40.0` 等价）；SQLite UAT（REQ-0191 r3） |
| 相关 | [REQ-0212](../backlog/entries/REQ-0212-detail-query-needs-sync-index-guidance.md)；[Finding 2 诊断](../qa/uat/suites/sqlite-connection-full-loop/runs/2026-12-06-finding2-diagnosis.md)；[REQ-0183 Spec](../specs/lucy-20261204-mcp-detail-grain-and-filter-ref-honesty-spec.md)；[2026-12-09 现场交叉验证记录](../reviews/2026-12-09-hive-partition-detail-field-investigation.md)；同型先例 [2026-11-19 FDE 5 缺陷](2026-11-19-fde-3b1c62af-defects-missed-by-uat.md) |
| 状态 | `open`（客户现场成因未确认；跟进动作未闭合） |

## 1. 症状与影响

- **现场（12-09）**：客户 `v0.40.0` 单进程实例上，不带 `measures` 的行级明细在 Hive、Doris、finance、tblu 等所有连接同时报 `field_exposure_unavailable`；权限诊断放行，没有生成 SQL；带度量的查询正常。客户原本要用 Lucy 代理 Hive 分区明细，被这一条挡住。
- **12-06 的同一症状**：REQ-0191 UAT r3（SQLITE-06）里，用户未点「同步索引并生效」，无度量明细报同一错误码，带度量的查询正常。
- **两处共同点**：整个实例的明细一起不可用、聚合不受影响、`runtime-status` 看不出异常、响应里没有可区分的具体原因。

## 2. 复现要点

- 最短判定：同一实例上，无 `measures` 的 `lucy_query` 被拒、带 `measures` 的成功，且拒绝耗时极短（lab 实测 42 ms）、无 SQL。
- lab 复现：令发布基线所指发布的 `semanticExecutionStatus` 处于未确认，报错文案与客户逐字一致；`POST /api/semantic-assets/reindex` 后立即恢复。这只证明「该状态产生该症状」，**不证明客户现场就是该状态**。
- 12-06 的触发是「从未做同步索引」，12-09 的触发在客户现场尚未确认。两者症状同类，成因是否相同未核实。

## 3. 根因

分两层，只有第一层已确认。

1. **产品契约（已确认）**：明细行查询要求基线所指的整条发布证据链确认（`publish-authority.ts`）。任一环不满足，返回笼统的 `definition_or_generation_unavailable`，对外映射为 `field_exposure_unavailable`。拒绝语义本身属 REQ-0183 的既有契约，不得放宽。
2. **流程（本条的主题）**：
   - 12-06 当天诊断报告写得很完整，连 `semanticExecutionStatus` 必须 `confirmed` 的代码位置都列了。
   - 结论归为「(b) 全产品通用的既有契约行为 + (c) 夹具／操作步骤缺口」。处理是 UAT 补一步同步索引。同日登记 REQ-0212，类型「事故修复」，P1（不入既有核心分母），阶段 S0，无 Spec、无负责人、无再评条件。
   - REQ-0212 自己写明这是「主路径可用性缺口」，但在 `v0.40.0`（2026-12-08 18:05 出 tag）时仍是 S0，也不在 v0.40／v0.41 范围视图里。
   - 「是不是缺陷」被答了（不是，是设计），而「合法用户出问题时能不能自己恢复、现场能不能看出原因」没有人对这两件事负责。

## 4. 为何漏检

- **「既有设计」裁定把条目的紧迫度一起降了。** 裁定回答的是「该不该拒」，不是「拒了之后用户有没有逃生路」。后者才是仓库第一性原理（主路径可用性优先）要查的。
- **修的是测试步骤，不是用户体验。** UAT 补 reindex 让 r4 变绿，等于让测试避开了症状；用户侧依然会遇到。
- **S0 没有出口条件。** 登记后既无负责人，也无「下次发版前复核」的触发点，版本列车切线时没有人扫「事故修复且主路径」的 S0 条目。
- **覆盖面只含发布正常的路径。** 单元测试逐个覆盖了各拒绝原因，大规模明细 UAT 也过了，但没有「发布做到一半、基线停在未确认」以及「现场怎么发现、怎么恢复」的端到端场景。
- **本次排查自己也没先查。** 现场排查的前半段没有先按错误码检索需求池和错题本；按 `field_exposure_unavailable` 搜一次即可命中 REQ-0212 和 Finding 2。

## 5. 举一反三

1. **「既有设计／既有行为」的裁定，必须同时回答三问，缺一不得只登记 S0：**（a）合法用户能否自行恢复；（b）现场能否区分是哪种原因；（c）出口条件是什么（负责人、再评时点或触发事件）。这是 [2026-11-19 错题](2026-11-19-fde-3b1c62af-defects-missed-by-uat.md)第 5 条的延伸：当时只要求「附总账行或写明为何不是缺陷」，这次登记了行仍然没人跟进。
2. **UAT 里通过「补一步」绕过症状时，必须在总账或需求条目中显式记「用户侧仍会遇到」。** 绕过只证明备用路径可用，不证明主路径正常。
3. **出 tag／版本列车切线前做差集：**扫描类型为「事故修复」且涉及主路径的 S0 条目，逐条写明「本版带着它出」的依据，不得默认带过。
4. **客户现场出现已知错误码时，先按错误码检索 `docs/backlog/` 与 `docs/lessons/`，再动手复现。** 命中旧条目就先对照旧诊断。
5. **同一症状「整实例一起坏、聚合不受影响、状态页全绿」是一类信号：** 先查实例级状态（发布、代次、门禁），不要先在单表、单连接上排查。

## 6. 后续动作

| 动作 | 状态 | 说明 |
|---|---|---|
| 客户只读核对 `.ktx-ui/publish-workbench/baseline.json` 的 `releaseId`，并回报 `.ktx-ui/semantic-asset-releases.json` 中该条的 `recoveryRequired`、`activationStatus`、`semanticExecutionStatus` | 未开 | 确认现场成因（是否与 12-06 同型） |
| REQ-0212 补出口条件（负责人、再评时点），并由委托人裁定是否进 v0.41 范围 | 未开 | 登记 ≠ 开发授权；拒绝语义不放宽 |
| 在 DEVELOPMENT 的版本发布差集里加入「事故修复且主路径」S0 条目逐条说明 | 未开 | 举一反三第 3 条；改治理正文须委托人确认 |
| 本条与 11-19 第 5 条合并为一句仓库级规则 | 未开 | 避免同一规则在两处分叉 |
| 发版前用真实 agent 客户端跑一批真实问题，记录问询过程并分析是否拒掉合理需求 | 已落脚本 | [REQ-0223](../backlog/entries/REQ-0223-data-qa-regression-gate.md)／[runbook](../runbooks/data-qa-regression-gate.md)；只覆盖 Doris 外部 Hive 分区明细一种形态，尚无定期运行记录；不等于 UAT PASS |

## 7. 证据指针

- 12-06 诊断：[`finding2-diagnosis.md`](../qa/uat/suites/sqlite-connection-full-loop/runs/2026-12-06-finding2-diagnosis.md)
- REQ-0212 正文与 2026-12-09 补充段：[`REQ-0212`](../backlog/entries/REQ-0212-detail-query-needs-sync-index-guidance.md)；池表行：[`docs/backlog/README.md`](../backlog/README.md) 第 41 行
- 现场取证与 lab 复现：[`2026-12-09-hive-partition-detail-field-investigation.md`](../reviews/2026-12-09-hive-partition-detail-field-investigation.md)
- 版本时点：`v0.40.0` tag 时间 2026-12-08 18:05（+0800）
- 已逐条核对的同型先例只有 [2026-11-19](2026-11-19-fde-3b1c62af-defects-missed-by-uat.md)（症状被记成「既有行为」）；委托人反馈「已发生过很多次」，其余实例本条未做全量清点
