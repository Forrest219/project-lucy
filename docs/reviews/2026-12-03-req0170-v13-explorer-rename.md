# REQ-0170 v1.3 — 企业档主称 Consumer→Explorer

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-03 |
| 授权 | 委托人明示「批准升级为 Explorer」；仅文档术语合同，不含开发授权 |
| 对象 | Spec／Plan／UAT／REQ-0170 与三台镜像升至 v1.3 |
| 结论 | **S2｜终稿已确权**（主称变更）。权限／生命周期／恢复协议相对 v1.2 **不变**。待开发授权。 |

## 变更摘要

- 企业三档对外主称定为 **Admin／Ops／Explorer**（中文并列：管理员／运维／探索者）。
- **Consumer** 降为弃用别名，仅兼容说明可用；不得再作企业档主称。
- 合同必须披露：**Lucy Explorer ≠ Tableau Explorer**（只消费授权数据，不含创作／治理能力）。
- 文件路径／Suite ID 仍含历史 slug `enterprise-admin-ops-consumer-roles`／`UAT-SUITE-ENTERPRISE-AOC-ROLES`，避免断链；人类可读标题已改。

## 非变更

- SC-01–SC-20 行为合同、Admin 绑定、撤权、协调器协议、分波验收不因改名重开设计。
- 不改运行代码；W-A 实施时才写入术语标准正文。
