# REQ-0174 单实例运行态一致性备份与安全恢复

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池概念条目 |
| 稳定 ID | `REQ-0174` |
| 类型 | 概念 |
| 优先级 | P0（0.40 架构盘点建议） |
| 阶段 | S3｜v0.3。已接入恢复命令、跨进程冻结和独立卷隔离，真实执行代复核见跑次。已演练局部准入、全局接手、真实 WAL 恢复与中断查回。仍缺完整在线写者确认，关联 MIP 未通过。[集成裁决](../../reviews/2026-12-27-ops-phase2-decision.md) |
| 目标版本 | v0.45.0（计划标签） |
| 授权边界 | 2026-12-25 已获 S3 开发授权，工程核验见 [Wave-3](../../reviews/2026-12-25-v045-batch2-s3-wave3-uat-evidence.md)。正式 UAT NOT RUN，2026-12-27 已授权继续开发与隔离验收。 |
| 测试台 | [套件](../../qa/uat/suites/instance-consistent-backup-recovery/suite.md) · NOT RUN |

## 背景与方向

2026-12-03，Lucy 0.40 企业级数据服务架构盘点。

REQ-0171 T10 覆盖权限存储迁移与回退，语义整批恢复单列于 REQ-030-010。0.40 还需确认权限权威存储、语义及发布代次、预算、审计与连接凭据引用如何作为同一个可验证的恢复点。

- 盘点权威状态与可重建投影，优先验证有界停写的一致性备份，记录恢复点与完整性校验。
- 在隔离 Docker 新卷恢复。验证安全状态新鲜度、语义激活、预算与审计。无法证明最新撤权状态时，关闭受影响范围并提供重新授权或重签路径。用真实合法 MCP 请求证明业务恢复，实测恢复时间与恢复点（RTO／RPO）。
- REQ-0171 继续拥有权限载体迁移及回退合同，跨副本接管归 REQ-0139。整实例演练按发布取证规则登记。

[REQ-0171](REQ-0171-control-data-plane-decoupling.md) · [存储准备](../../specs/lucy-20261120-storage-readiness-spec.md) · [升级候选安全状态契约](../../specs/lucy-20261025-v0p25-upgrade-candidate-verification-spec.md)

[常青需求池](../README.md)

## 2026-12-12 套件优化历史（当前阶段见头部）

本条已形成独立 [Spec](../../specs/lucy-20261212-instance-consistent-backup-recovery-spec.md)／[Plan](../../plans/lucy-20261212-instance-consistent-backup-recovery-plan.md)，阶段 S1；计划版本 v0.45.0，批次 P1-C。原观察及证据保留，现行合同以该 Spec 为准；未执行运行实现或 UAT。
