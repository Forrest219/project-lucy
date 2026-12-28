# REQ-0190：0.40 明确数据连接支持与 `verified` 认证（SQLite / ClickHouse / DuckDB / SQL Server / Hive）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池概念／需求正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0190` |
| 类型 | `需求`（数据连接能力闭环与 `verified` 认证总册；各引擎实现可拆子 Spec 或承接既有条目） |
| 优先级 | `P0`（入 [0.40 核心方向](../../roadmap/lucy-20261204-lucy-0-40-core-direction.md) 连接闸／波次 4） |
| 阶段 | `S5.func`（2026-12-09 委托人确认按收口规则零代码闭口：三条子项 `REQ-0191`／`0115`／`0196` 全 S5 严格 PASS、矩阵四引擎 `verified`、`GAP-DOC-OVERPROMISE` 清零；`REQ-0197` Hive 不在本册范围，2026-12-27 冻结，暂不推进；[收口记录](../../reviews/2026-12-09-req0190-s5-func-closure-record.md)） |
| 目标版本 | `v0.40.0` |
| 授权边界 | 委托人 2026-12-05 明确将本条升级纳入 0.40 核心分母；**2026-12-08 委托人授权将 `REQ-0197`（Hive）移至 `v0.45.0` 上线，不再要求 `0.40` 上线**。**入池 ≠ 终稿确权 ≠ 开发授权**；未获各子项开发授权前禁改运行代码。**伞形收口规则（2026-12-08 修订）**：本条不重复另立总册 Spec，当且仅当 ① 0.40 范围三条子项（`REQ-0191` SQLite、`REQ-0115` ClickHouse/DuckDB、`REQ-0196` SQL Server）全部达到 `S5.func` 且测试台严格 PASS，**且** ② `database-support-matrix.md` 与对外用户手册 `docs/user-guide/data-sources.html` 消除全部非 `verified` 过度承诺冲突（`GAP-DOC-OVERPROMISE` 清零，Athena/Oracle 不误列为已支持）时，本总册直接同步收口至 `S5.func` |

## 来源与背景

- 提出日期／来源：2026-12-05／委托人明确要求在 0.40 升级目标中增加对数据连接的明确支持，并将 **SQLite、ClickHouse、DuckDB、SQL Server、Hive** 5 类连接升格至 `docs/governance/database-support-matrix.md` 定义的 `verified` 状态；**Amazon Athena** 等暂不支持，维持现状。
- 当前现状（2026-12-05 代码与矩阵探查）：
  - **SQLite**：矩阵虽标 `verified`（仅限本地文件场景，证据仅靠内部存储与 `lucy-ops`），但作为通用用户数据连接存在 6 处缺口——无路径沙箱校验、前端创建硬编码 `readonly: false`、不支持编辑文件路径、不支持库内 Schema/表清单发现（`live-catalog`/`live-tables`）、不支持自动读取表结构（`schema-structure` 抛 `SCHEMA_UNSUPPORTED`）、KTX 0.16.0 返回裸表名且缺少独立端到端验收套件。
  - **ClickHouse / DuckDB**：KTX `0.16.0` 已内置连接器，但 Lucy UI/服务端尚未开放；已有草案 `REQ-0115`（`S1｜v0.1-draft`，原标 `v0.35.0`，目标仅至 `gated`），须随本总册升级目标至 `verified`。
  - **SQL Server**：UI 与 KTX 驱动已存在，当前矩阵状态 `experimental`（`scripts/` 与 `deploy/` 零实机证据）；仅支持列 Schema，不支持库内表清单与自动读取表结构。
  - **Hive**：编译侧与问数执行波 Wave A 已收口（本地合成夹具验收），矩阵状态仍为 `planned`；缺真实 Docker HS2 隔离夹具、管理面接入与完整 `verified` 证据。（2026-12-08 委托人授权移至 `v0.45.0` 上线，不再要求 `0.40` 上线）
  - **Athena 等（Oracle / BigQuery / Snowflake / MongoDB）**：暂不支持，维持现状，不入 0.40 核心分母。

## 期望方向（非实现承诺）

- 以 `docs/governance/database-support-matrix.md` §2／§6 为统一晋级口径，推动以下 4 类连接全部达到 `verified`（对齐 Docker 隔离 Compose 夹具、可复跑证据命令、留档 evidence 文件与日期；`REQ-0197` Hive 已于 2026-12-08 移至 `v0.45.0`，随该列车完成认证）：
  1. **SQLite**：补齐受控目录路径沙箱与扩展名校验、只读边界修正、文件路径编辑、`sqlite_master`/`PRAGMA table_info` 库内发现与自动读取表结构（兼容 KTX 裸表名契约）、以及「创建 → 读结构 → 启用表 → ACL/行策略 → MCP 问数」全链路 Docker 自动化与前台浏览器验收。
  2. **ClickHouse / DuckDB**（承接 `REQ-0115` 升档）：开放 UI/服务端类型与参数校验、DuckDB 路径沙箱与只读守卫、隔离 Docker Compose 夹具、`ktx ingest`/读结构、ACL/行策略与 `lucy_query` 问数闭环，实机证据齐备后晋级 `verified`。
  3. **SQL Server**：补齐隔离 Docker Compose 夹具、库内表清单与读取表结构能力（或明确元数据接入闭环）、连通测试、ACL/行策略与 `lucy_query` 问数闭环，消除 `experimental` 零证据状态与用户手册冲突（C2），晋级 `verified`。
  4. **Hive**：在既有编译侧与 Wave A 基础上，补齐隔离 Docker HiveServer2 夹具、分区画像与分区谓词门禁实机验证、ACL/行策略与 MCP 问数端到端证据，由 `planned` 晋级 `verified`。
- 同步更新 `docs/governance/database-support-matrix.md`、`docs/governance/version-matrix.md` 与 `docs/user-guide/data-sources.html`，消除对外口径冲突；Athena 等保持非 `verified` 现状，不得误写成「支持」。

## 受影响画像

- `P1 问数方 ↑`（可通过同一 MCP 入口查询受治理的 4 类数据连接；Hive 已移至 0.45）；
- `P2 治理方 ↑`（新建连接、读结构、启用表与授权闭环覆盖 4 类连接，不再依赖手写 YAML；Hive 已移至 0.45）；
- `P3 运维方 ↑`（获得标准化 Docker 夹具、可复跑验证命令与真实支持矩阵）；
- `P4 管理层 ↑`（对外数据连接支持口径与实机证据严格一致）。

## 非目标与边界

- **Amazon Athena**、Oracle、BigQuery、Snowflake、MongoDB 不在本条出口，维持现有状态不变。
- 不修改 `@kaelio/ktx` 上游源码（所有适配与兼容仍在 Lucy 侧完成）。
- 不把跨源联邦 Join、写库/DML 纳入范围。
- 不在本条目内授权运行代码改动；各子项须立 Spec、终稿确权并取得开发授权后方可实施。

## 关联

- 方向：[lucy-20261204-lucy-0-40-core-direction.md](../../roadmap/lucy-20261204-lucy-0-40-core-direction.md) §4.5／§5.4
- 发版范围：[v0.40.0-scope.md](../../releases/v0.40.0-scope.md)
- Roadmap Checklist：[lucy-20261204-lucy-0-40-roadmap-progress-checklist.md](../../roadmap/lucy-20261204-lucy-0-40-roadmap-progress-checklist.md)
- 数据库支持矩阵：[database-support-matrix.md](../../governance/database-support-matrix.md)
- 关联子项：[REQ-0191 SQLite 全链路闭环 Spec](../../specs/lucy-20261205-sqlite-connection-full-loop-spec.md)（W4-1）· [REQ-0115 ClickHouse／DuckDB 认证 Spec](../../specs/lucy-20261126-ktx-analytical-connectors-rollout-spec.md)（W4-2）· [REQ-0196 SQL Server 全链路闭环 Spec](../../specs/lucy-20261206-sqlserver-connection-full-loop-spec.md)（W4-3）· [REQ-0197 Hive 管理面与实机认证 Spec](../../specs/lucy-20261206-hive-connection-verified-full-loop-spec.md)（W4-4，承 [Hive 执行侧 Spec](../../specs/lucy-20261030-hive-query-execution-spec.md)）
- 常青需求池：[../README.md](../README.md)
