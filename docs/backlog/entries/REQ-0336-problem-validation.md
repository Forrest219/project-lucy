# REQ-0336 产品问题验证与跨工具协作规范

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0336 |
| 类型 | 工程治理（纯文档） |
| 优先级 | P1（不入核心分母） |
| 阶段 | S5（纯文档出口，委托人 2026-12-28 认可方案并授权规范、Skill 和模板） |
| 范围 | 复用三台账和现有评审，不改运行代码、CI、既有验收合同或其他需求的阶段 |

## 来源与背景

- 任务：团队从测试异常决定是否投入产品改造，换人或换工具后仍能复核同一证据。
- 证据：REQ-0207 复验曾因明细查询拒绝引发产品改造讨论。2026-12-28 KSC 业务评测 06 查询采购审批记录，16 次查询中有 9 次失败，最终返回 20 条记录。缺少原参数与执行模式一致的证明。[既有明细合同](REQ-0212-detail-query-needs-sync-index-guidance.md)和 [MIP D21](../../specs/lucy-20261123-mcp-inquiry-performance-baseline-spec.md#L136)分别约束明细就绪和测试判定。仅凭报错或最终答案，均无法判定原请求的失败原因。
- 决定：继续。先在[需求池](../README.md)内复用三行记录，试行 3～5 个真实事项，至少一次换人或跨工具交接。在已有 PR 或评审中看是否减少重复投入、妨碍真实缺陷推进或产生重复抄写。无反复遗漏就不增加自动化。

## 数据比对证据（2026-12-28 补充）

委托人确认将脚本比对纳入全仓验证规范。团队复核同一批数据时，须能从独立基准、原始实得和预先约定的精度规则复算结论。见[开发总纲](../../governance/DEVELOPMENT.md#data-comparison)与[跑次模板](../../qa/uat/templates/run-record.md)。本次只补验证与交接规则，存量执行器和历史跑次按各自合同另行处理。

## 文档出口

2026-12-28 已核对[总纲](../../governance/DEVELOPMENT.md#problem-validation)、[准入与停止条件](../../governance/spec-and-ledger-governance.md#problem-validation)、[交接手册](../../runbooks/lucy-problem-validation/SKILL.md)与[验收约定](../../qa/uat/CONVENTIONS.md#case-origin)。以部门列举为例，最终答对仍须保留原始调用失败。已有同条件对照可引用，强制验收不因探索暂停而取消。Skill 格式、仓内新增链接、`npm run lint:spec-suite` 均通过。后续真实事项试行不计入本次文档验证。
