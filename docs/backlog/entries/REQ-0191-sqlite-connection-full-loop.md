# REQ-0191：SQLite 通用数据连接全链路闭环与 `verified` 认证（0.40 波次 4）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池概念／需求正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0191` |
| 类型 | `需求`（数据连接能力闭环与 `verified` 认证；0.40 波次 4 子项，承接 `REQ-0190` W4-1） |
| 优先级 | `P0`（入 [0.40 核心方向](../../roadmap/lucy-20261204-lucy-0-40-core-direction.md) 连接闸／波次 4） |
| 阶段 | `S4`（以配对 Spec 头部「阶段」为唯一事实源） |
| 目标版本 | `v0.40.0` |
| 授权边界 | 委托人 2026-12-05 授权起草 Spec 套件并明示开发授权；Task 1–5 已落地，待 UAT |

## 来源与背景

- 提出日期／来源：2026-12-05／委托人明确将 SQLite 升格为 0.40 核心明确支持连接（波次 4／连接闸），并指示先从 SQLite 全链路闭环 Spec 套件开始。
- 当前代码探查（2026-12-05）：
  - `docs/governance/database-support-matrix.md` 虽将 SQLite 标为 `verified`，但仅凭内部审计库与 `lucy-ops` 运维连接，缺少独立通用用户 SQLite 数据连接的端到端闭环证据。
  - 通用 SQLite 连接当前存在 6 处能力与安全缺口：无路径沙箱校验（`project.ts`）、前端新建硬编码 `readonly: false`（`CreateConnectionDrawer.tsx`／`Step1ConnectDb.tsx`）、不支持界面修改文件路径（`updateConnectionEndpoint`／`ConnectionOverview.tsx`）、不支持库内 Schema 与表清单发现（`live-catalog.ts`／`live-tables.ts`）、不支持自动读取表结构生成 Schema Manifest（`schema-structure.ts`／`setupAssistant.ts`）、以及 KTX `0.16.0` SQLite 返回裸表名与常规 `schema.table` 的物理表名对齐尚未在自动生成链路落地。

## 期望方向（非实现承诺）

- 补齐 SQLite 通用数据连接从「安全创建与路径编辑 → 连通测试 → 库内发现（Schema／表清单／持续感知）→ 自动读取表结构生成 Schema Manifest（兼容 KTX 裸表名）→ 启用表范围 → ACL 与行级策略 → MCP `lucy_query` 问数」的完整闭环。
- 强化安全只读边界：文件路径限制在受控数据目录白名单内、禁止路径穿越与敏感文件读取、默认 `readonly: true`、只读守卫拦截 `ATTACH`/`DETACH`/DML/DDL。
- 产出隔离 Docker 样本夹具、可复跑 `smoke` 与 `UAT-SUITE-SQLITE-CONNECTION-FULL-LOOP` 实机证据，使 SQLite 在 `database-support-matrix.md` 具备真实通用的 `verified` 支撑。

## 受影响画像

- `P1 问数方 ↑`、`P2 治理方 ↑`、`P3 运维方 ↑`、`P4 管理层 ↑`（详见配对 Spec「受影响画像」）。

## 非目标与边界

- 不修改 `@kaelio/ktx` 上游源码。
- 不开放 SQLite 写操作／DML、不开放跨库 `ATTACH` 联邦查询。
- 不覆盖内部受保护连接 `lucy-ops` 的只读与防删除／防编辑保护契约（Spec 149）。
- 本条目不构成开发授权。

## 关联

- Spec：[docs/specs/lucy-20261205-sqlite-connection-full-loop-spec.md](../../specs/lucy-20261205-sqlite-connection-full-loop-spec.md)（`S4｜v0.3`）
- Plan：[docs/plans/lucy-20261205-sqlite-connection-full-loop-plan.md](../../plans/lucy-20261205-sqlite-connection-full-loop-plan.md)（`S4`）
- UAT：[UAT-SUITE-SQLITE-CONNECTION-FULL-LOOP](../../qa/uat/suites/sqlite-connection-full-loop/suite.md)（**FAIL**｜[2026-12-06-cursor-sqlite-r1](../../qa/uat/suites/sqlite-connection-full-loop/runs/2026-12-06-cursor-sqlite-r1/report.md)；SQLITE-08 冒烟 string dimensions）
- 伞形总册：[REQ-0190](REQ-0190-data-connections-verified-support.md)
- 方向：[lucy-20261204-lucy-0-40-core-direction.md](../../roadmap/lucy-20261204-lucy-0-40-core-direction.md) §4.5／§5.4
- 发版范围：[v0.40.0-scope.md](../../releases/v0.40.0-scope.md)
- 常青需求池：[../README.md](../README.md)
