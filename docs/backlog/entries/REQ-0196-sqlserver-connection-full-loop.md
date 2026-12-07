# REQ-0196：SQL Server 通用数据连接全链路闭环与 `verified` 认证（0.40 波次 4）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池概念／需求正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0196` |
| 类型 | `需求`（数据连接能力闭环与 `verified` 认证；0.40 波次 4 子项，承接 `REQ-0190` W4-3） |
| 优先级 | `P0`（入 [0.40 核心方向](../../roadmap/lucy-20261204-lucy-0-40-core-direction.md) 连接闸／波次 4） |
| 阶段 | `S5`（以配对 Spec 头部「阶段」为唯一事实源） |
| 目标版本 | `v0.40.0` |
| 授权边界 | 委托人 2026-12-06 明示终稿确权并已获开发授权（2026-12-06）；实现已随提交 `61126d37` 合入主干。2026-12-07 功能合同 S5 收口：UAT 跑次 [`2026-12-07-antigravity-mssql-r1`](../../qa/uat/suites/sqlserver-connection-full-loop/runs/2026-12-07-antigravity-mssql-r1/report.md) **严格 PASS**（`MSSQL-R0`–`MSSQL-08` 全绿、零 Finding、隔离 Docker `gitDirty=false`、前台 Chromium 分列计时）；SQL Server 晋级 `verified` 并关闭冲突 C2；[收口记录](../../reviews/2026-12-07-req0196-s5-closure-record.md)。**仅单引擎 SQL Server `verified` 达标；≠ 伞形总册 `REQ-0190` 闭口；≠ 连接闸全部完成；≠ 可上线** |

## 来源与背景

- 提出日期／来源：2026-12-06／承接总册 `REQ-0190`（W4-3）与 0.40 核心方向 v0.3 连接闸要求，将 SQL Server 由 `experimental` 升格至 `verified`，并消除对外用户手册冲突 C2。
- 当前代码与矩阵探查：
  - UI `DATABASE_TYPES`、服务端 `VALID_CREATE_DRIVERS`、KTX `0.16.0` `dist/connectors/sqlserver`、`live-catalog.ts`（列 Schema）、`enabled-tables.ts` / `semantic-query-bind.ts`（两段物理表名 `schema.table`）与 `row-policy-capability.ts` 均已对 `sqlserver` 提供基础支持。
  - 当前存在 4 处核心缺口：① `live-tables.ts` 对 `sqlserver` 返回 `TABLE_LIST_UNSUPPORTED`，无法查看库内表清单与开启持续感知；② `schema-structure.ts`、`live-discovery.ts` 与前端 `setupAssistant.ts` 不支持自动读取表结构生成 Schema Manifest；③ 缺少针对 T-SQL 特有写／执行绕过（`EXEC`/`SP_EXECUTESQL`/`OPENROWSET`/`XP_CMDSHELL`/分号多语句）的专用只读语句守卫与配置层强制只读收紧；④ `scripts/` 与 `deploy/` 零实机证据，导致支持矩阵停留在 `experimental` 且与 `data-sources.html` 存在冲突 C2。

## 期望方向（非实现承诺）

- 补齐 SQL Server 从「安全新建与端点编辑（强制只读）→ 连通测试 → 库内 Schema／表清单发现与持续感知 → 自动读取表结构生成两段名 Schema Manifest（`schema.table`）→ 启用表范围 → ACL 与行级策略 → MCP `lucy_query` 问数」的完整闭环。
- 补强 T-SQL 只读守卫，阻断 DML/DDL、存储过程执行与多语句绕过。
- 产出隔离 Docker 冻结样本夹具、可复跑 `smoke:p0:sqlserver-demo` 与 `UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP` 实机证据，使 SQL Server 在 `database-support-matrix.md` 晋级 `verified` 并关闭冲突 C2。

## 受影响画像

- `P1 问数方 ↑`、`P2 治理方 ↑`、`P3 运维方 ↑`、`P4 管理层 ↑`（详见配对 Spec「受影响画像」）。

## 非目标与边界

- 不修改 `@kaelio/ktx` 上游源码。
- 不开放 SQL Server 写操作／DML、存储过程执行或跨库 Linked Server 联邦查询。
- 不覆盖 Oracle／Amazon Athena 等非 0.40 连接闸引擎。
- 本条目不构成开发授权。

## 关联

- Spec：[docs/specs/lucy-20261206-sqlserver-connection-full-loop-spec.md](../../specs/lucy-20261206-sqlserver-connection-full-loop-spec.md)（`S5｜v1.2 功能合同已收口`）
- Plan：[docs/plans/lucy-20261206-sqlserver-connection-full-loop-plan.md](../../plans/lucy-20261206-sqlserver-connection-full-loop-plan.md)（`S5`）
- 审阅：[docs/reviews/2026-12-06-req0196-sqlserver-connection-cross-review.md](../../reviews/2026-12-06-req0196-sqlserver-connection-cross-review.md)
- 收口记录：[docs/reviews/2026-12-07-req0196-s5-closure-record.md](../../reviews/2026-12-07-req0196-s5-closure-record.md)
- UAT：[UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP](../../qa/uat/suites/sqlserver-connection-full-loop/suite.md)（跑次 [`2026-12-07-antigravity-mssql-r1`](../../qa/uat/suites/sqlserver-connection-full-loop/runs/2026-12-07-antigravity-mssql-r1/report.md)，严格 **PASS**）
- 伞形总册：[REQ-0190](REQ-0190-data-connections-verified-support.md)
- 方向：[lucy-20261204-lucy-0-40-core-direction.md](../../roadmap/lucy-20261204-lucy-0-40-core-direction.md) §4.5／§5.4
- 发版范围：[v0.40.0-scope.md](../../releases/v0.40.0-scope.md)
- 常青需求池：[../README.md](../README.md)
