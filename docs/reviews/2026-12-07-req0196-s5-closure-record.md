# REQ-0196 SQL Server 通用数据连接全链路闭环与 `verified` 认证 — S5 收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0196 SQL Server 通用数据连接全链路闭环与 `verified` 认证 — S5 收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-07 |
| 撰写人 | KSCC（基于 Antigravity `mssql-r1` 实机跑次复核与合并提交 `61126d37` 既有产物） |
| 委托人 | xingchen |
| 基于材料 | [Spec v1.1](../specs/lucy-20261206-sqlserver-connection-full-loop-spec.md) · [Plan v1.0](../plans/lucy-20261206-sqlserver-connection-full-loop-plan.md) · [套件](../qa/uat/suites/sqlserver-connection-full-loop/suite.md) · [mssql-r1 跑次](../qa/uat/suites/sqlserver-connection-full-loop/runs/2026-12-07-antigravity-mssql-r1/report.md) · [数据库支持矩阵](../governance/database-support-matrix.md) · 合并提交 `61126d37` |
| 适用范围 | `REQ-0196` 功能合同 S5 收口（0.40 核心·波次 4·连接闸，SQL Server 单引擎 `verified` 达标）；**≠ 伞形总册 `REQ-0190` 闭口；≠ 连接闸全部完成；≠ 0.40 核心完成；≠ 可上线** |
| 输出位置 | `docs/reviews/2026-12-07-req0196-s5-closure-record.md` |

## 收口判定

`UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP` 必做用例 `MSSQL-R0`–`MSSQL-08` 已在隔离 Docker 栈 `lucy-p0-sqlserver-demo`（Lucy 镜像 `94faeb35a3b5`，干净提交 `13abf790690e5661d20b67d42c3b35073c258b07` / `gitDirty=false`，KTX `0.16.0`，SQL Server 2022 `linux/amd64`）上全量闭环，[跑次](../qa/uat/suites/sqlserver-connection-full-loop/runs/2026-12-07-antigravity-mssql-r1/report.md)为**严格 PASS**（零未闭合 Finding；真实前台 Chromium 1920×1080，浏览器耗时与 API 耗时分列；`npm run smoke:p0:sqlserver-demo` exit 0）：

| 用例 | 对应 SC | 判定 | 证据要点 |
|---|---|---|---|
| MSSQL-R0 | SC-07 | **PASS** | 隔离栈 healthy；冻结基线 `dbo.orders` 6 行总额 `600`、`dbo.people` 3 行；只读账号 `lucy_ro` 写入被数据库拒绝 |
| MSSQL-01 | SC-01、SC-02 | **PASS** | `readonly: false` → `400 SQLSERVER_READONLY_REQUIRED` 零落盘；`auth`/`network`/`tls` 失败分类零副作用 |
| MSSQL-02 | SC-01、SC-11 | **PASS** | 前台 Chromium `/connections` 新建抽屉默认端口 `1433`、TLS 选项、固定只读无取消勾选；连接卡展示「预期只读」 |
| MSSQL-03 | SC-03、SC-11 | **PASS** | 前台编辑弹窗固定只读＋TLS；合法编辑落盘 `readonly: true`、拒收 `readonly: false`、不可达端口完整回滚 |
| MSSQL-04 | SC-04、SC-11 | **PASS** | `dbo` 库内发现准确列出 `orders`/`people`，卡片计数一致；`SCHEMA_NOT_FOUND` 稳定；持续感知与 `table-diff` 正常 |
| MSSQL-05 | SC-05、SC-06、SC-11 | **PASS** | `INT`/`NVARCHAR`/`DECIMAL`/`DATETIME2` 映射零误降级；两段名 Manifest 零告警；前台启用表页可见 |
| MSSQL-06 | SC-07、SC-08 | **PASS** | 纯 MCP 冻结真值聚合严格相等（`row_count=6`、`total_amount=600`、`dbo.people` 3 行）；超时受控 |
| MSSQL-07 | SC-09 | **PASS** | 越权拒绝记 `denied`；行策略严格 3 行／300；13 类 T-SQL 写绕过全部 `SQLSERVER_READONLY_VIOLATION` |
| MSSQL-08 | SC-10、SC-12 | **PASS** | `smoke:p0:sqlserver-demo` exit 0；支持矩阵 SQL Server 晋级 `verified` 并关闭冲突 C2；`version-matrix.md` §4 与 `data-sources.html` 指针一致 |

→ **测试台 `UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP` 判 PASS；`REQ-0196` 功能合同升 S5 收口**。

## 浏览器交互证据记号

- 路由：/connections
- 视口：1920×1080
- 依据：UAT `2026-12-07-antigravity-mssql-r1` 真实前台 Chromium 1920×1080（[`report.md`](../qa/uat/suites/sqlserver-connection-full-loop/runs/2026-12-07-antigravity-mssql-r1/report.md)，截图 `mssql-02-*`／`mssql-03-*`／`mssql-05-*` 落盘）

E1：通过
E2：通过
E3：通过
E4：通过
E5：通过
E6：通过
E7：通过
E8：通过

- E1–E8 逐项对应 Spec「元素清单」，证据为前台 `/connections` 实测截图与分列计时（见上表 `MSSQL-02`–`MSSQL-05` 与「分列计时」小节）。

## 边界说明

- 本条仅证明**单引擎 SQL Server** 达成 0.40 波次 4 `verified` 条件：矩阵晋级 `verified`、关闭冲突 C2、前台浏览器 UAT 严格 PASS。
- **≠ 伞形总册 `REQ-0190` 闭口**（其中 REQ-0197 Hive 仍 `S2` 未实施，且总册闭口须另行确认）；**≠ 「连接闸全部完成」；≠ 0.40 核心完成；≠ 可上线**。
