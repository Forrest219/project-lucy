# REQ-0244：ORC 明细重复保留与稳定取全

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文 |
| 稳定 ID | REQ-0244 |
| 类型 | 需求与缺陷修复 |
| 优先级 | P0（本批升级前验收） |
| 阶段 | S5，以 Spec 头部为准 |
| 目标版本 | v0.41.1 |
| 授权边界 | 2026-12-11 委托人明确批准本机推进步骤1–4，达到产出镜像标准；客户升级不在本批执行。 |

客户七张黄金来源均ORC，主测1706行只有25个候选键组合且含205条NULL。已有Parquet唯一键夹具不能覆盖真实目标。本条承载普通单源原始行保留、ORC固定视图重复行取全与本机保状态升级验证增量；原REQ-0237限定范围S5不变。夹具持久化到lucy-scale-init，不使用客户原始行。

- [Spec](../../specs/lucy-20261211-hezhou-detail-gap-closure-spec.md)
- [Plan](../../plans/lucy-20261211-hezhou-detail-gap-closure-plan.md)
- [UAT](../../qa/uat/suites/hive-partition-upgrade/suite.md)

[本机UAT](../../qa/uat/suites/hive-partition-upgrade/runs/2026-12-11-req0244-orbstack/report.md) PASS；20题、六类取全及SC-01–08通过，可进入正式镜像产出门禁，非可上线或客户升级已验。
