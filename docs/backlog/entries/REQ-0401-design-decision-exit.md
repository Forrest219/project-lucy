# REQ-0401 设计系统临时决策复核与退出

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文 |
| 稳定 ID | REQ-0401 |
| 类型 | 需求 |
| 优先级 | P2 |
| 阶段 | S4.1 |
| 授权边界 | 2027-01-01 委托人授权 Claude Code 开发、独立复核、验收及本地提交，禁止合入 main，版本未定 |

## 来源与背景

- 任务：规范维护者在临时决策到期时判断哪些规则仍有依据。2027-01-01 委托人同意 D 方案，B5 独立立项。
- 证据：[治理机制](../../../webui/docs/design-system/99-governance.md#L30)要求下一迭代升格，[检查](../../../scripts/lint-spec-docs.mjs#L570)仅核对当前行期限。PR #366 已归档 TD-187-01，旧分支 8ddb9eaf5 仍延期。期限合法无法证明[双系列约定](../../../webui/docs/design-system/01-foundations-color.md#L134)符合[现用图例](../../../webui/src/components/admin/AccessMapLegend.tsx#L1)。
- 决定：继续设计。对照同一未过期记录有无承接证据，若已有门禁覆盖则复用并仅补缺口。

## 任务与依据

依据[愿景](../../governance/vision.md) §1、§5、§6，维护者可追溯每次处置。应拒绝无依据移除，补齐合法记录后恢复检查。沿用 REQ-0123 的规范检查入口。

## 非目标与边界

限设计系统临时决策，不改用户权限、应用运行时、其他治理流程或访问关系图。独立验收，不阻断 B1–B4。

## 关联

[常青池](../README.md) · [Spec](../../specs/lucy-20270101-design-decision-exit-spec.md) · [Plan](../../plans/lucy-20270101-design-decision-exit-plan.md) · [UAT](../../qa/uat/suites/req0401-design-decision-exit/suite.md)
