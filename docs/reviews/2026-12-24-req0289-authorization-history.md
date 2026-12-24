# REQ-0289 授权与交付时间线

从本地历史核查稿 `b48e3f44`、确权记录 `2a433f44` 提取本项，按[阶段规则](../governance/spec-and-ledger-governance.md)区分方案裁定、终稿、开发授权和验收。日期按上海时间。

| 时间 | 可复核事实 | 证据边界 |
|---|---|---|
| 12 月 17–18 日 | `fa2d060c` 修复冷启动账本解析器注册顺序，`1915b30c` 登记[需求](../backlog/entries/REQ-0289-reconciliation-completeness-explainability.md) | 既有 409 消失无法证明多页使用同一账本上界 |
| 12 月 20 日 | 15:59 `935215eb` 起草。17:26 本地交接稿 `f7e280b3` 记录复用导出和四维映射，见 [Wave 4 CC-2](../plans/lucy-20261220-wave4-execution-plan.md)。17:42 `0a27951c` 实现，17:57 `bda8d7a4` [开发验证](2026-12-20-req0289-closure-pack-lean-docker-evidence.md) | 当时的完整终稿和 S3 原始指令未找到。21:03 `9e6adc00` 的限制性表头晚于合并，不倒推授权或违规 |
| 同日 18:51 | [#174](https://github.com/Forrest219/project-lucy/pull/174) 头 `c31d3925` 合入 `24802da1`，[CI](https://github.com/Forrest219/project-lucy/actions/runs/50614676910) 见历史核查稿 | `git tag --contains 24802da1` 覆盖 v0.44.0、v0.44.1、v0.44.2。[12 月 22、23 日资料](../qa/uat/suites/reconciliation-closure-pack/evidence.md)仅覆盖首屏 |
| 12 月 24 日 S2 | 委托人答复「两项按上述口径确权」。对本项保留三类 409，统一解释，冻结跨页上界和窗口，计数表示当页未覆盖数 | [合同评审](2026-12-24-req0289-contract-review.md)记录 v0.2 明示确权，不追认历史授权 |
| 同日 S3 → S4.1 | 另行答复「授权已确权项的后续补缺与复验」，之后批准复验 | 本日起限 v0.2 范围。已有实现进入待验，历史指令缺口保留 |
| 同日 S4.2 | [候选首轮](../qa/uat/suites/reconciliation-closure-pack/runs/2026-12-24-codex-lean/report.md)失败，委托人选择先登记失败，随后授权 [Kimi CLI 独立复验](../qa/uat/suites/reconciliation-closure-pack/runs/2026-12-24-kimi-recheck/report.md)和根因分析，明确暂停运行代码修改与 S5 | 两次失败仍在。候选补丁未随 0.44.2 交付 |
| 同日修复套件 | 委托人答复「按此计划构建，沿用 REQ-0289」 | 从主干建立独立文档分支，回填本项并起草修复增补。未批准 v0.3 定稿、Worker 实施、改守护阈值、推送或发版 |
| 同日评审与修订 | 委托人先授权 Kimi CLI 独立评审 v0.3，后要求优化为 v0.4 草案，再由 Kimi CLI 独立复审、Codex 监督与复核 | [处置与复审](2026-12-24-req0289-v04-review.md)。仅文档，保留 S4.2，不改运行代码、不推进 S5，不涉及其余分支或在途工作区 |
| 同日 v0.5 | 委托人要求修订资源准入、冻结集合、异常回收和撤权竞态，明确「SC-03 按现有管理员模型明确验收范围，不新增 ACL」，并授权 Kimi CLI 独立复审、Codex 监督与复核 | [v0.5 记录](2026-12-24-req0289-v05-review.md)。纯权限 403 记不适用，真实会话失效仍必测。仅草案与复审，未确权 v0.5、未批准实施或实跑，保留 S4.2 |
| 同日 v0.6 | 委托人批准按上轮建议优化为定稿候选，限文档及定向独立终审 | [v0.6 记录](2026-12-24-req0289-v06-review.md)。保留现行 v0.2、SC-03 范围裁定与 S4.2，候选尚未确权，未批准实施、不推进 S5 |
