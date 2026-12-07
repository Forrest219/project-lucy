# UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP 跑次 2026-12-07-antigravity-mssql-r1

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0196 SQL Server 通用数据连接全链路闭环与 `verified` 认证 UAT 跑次 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-07 |
| 撰写人 | Antigravity（分支 `feat/v040-p2-connectors-0196-0115` 验收补证） |
| 委托人 | xingchen |
| 基于材料 | `UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP` / `REQ-0196` Spec v1.0 & Plan v1.0 / `smoke:p0:sqlserver-demo` 实机输出 / 前台 Chromium `1920×1080` 实测产物 |
| 适用范围 | `REQ-0196` 隔离 Docker 冻结样本认证与前台浏览器分列计时取证 |
| 输出位置 | `docs/qa/uat/suites/sqlserver-connection-full-loop/runs/2026-12-07-antigravity-mssql-r1/report.md` |
| Suite | `UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP` |
| 环境 | 独立 compose 项目 `lucy-p0-sqlserver-demo`（`deploy/compose/docker-compose.sqlserver-demo.yml`），镜像 `project-lucy:sqlserver-demo`（`94faeb35a3b5`，`gitSha=13abf790690e5661d20b67d42c3b35073c258b07`，`gitDirty=false`，KTX `0.16.0`）+ `mcr.microsoft.com/mssql/server:2022-latest`（`linux/amd64`，2Gi 内存）；WebUI `http://127.0.0.1:55186`、MCP `http://127.0.0.1:57886/mcp`；真实前台 Chromium `1920×1080`；浏览器耗时与 API 耗时分列 |
| 结果 | **PASS**（严格 PASS，`MSSQL-R0`–`MSSQL-08` 全部必做用例通过，零未闭合 Finding） |

## 总判

| 判定 | 说明 |
|---|---|
| **PASS（严格 PASS）** | 在干净提交 `13abf790690e5661d20b67d42c3b35073c258b07`（`gitDirty=false`）构建的隔离 Docker 栈上完成 `npm run smoke:p0:sqlserver-demo` 全链路实机通过（exit `0`）与真实前台 Chromium `1920×1080` 验证（`MSSQL-R0`–`MSSQL-08` 全绿），并已同步晋级 `database-support-matrix.md`（SQL Server → `verified`，关闭冲突 C2）、`version-matrix.md` §4 与 `data-sources.html`。本套件通过证明 SQL Server 达成 0.40 波次 4 单引擎 `verified` 条件；≠ 0.40 核心完成；≠ 可上线。 |

## 用例结果（`MSSQL-R0`–`MSSQL-08`）

| 用例 | 对应 SC | 判定 | 实测证据摘要 |
|---|---|---|---|
| `MSSQL-R0` | SC-07 | **PASS** | 隔离栈 `lucy-p0-sqlserver-demo`（Lucy + SQL Server 2022 `linux/amd64`）healthy；`/opt/mssql-tools18/bin/sqlcmd -C` 核验冻结基线 `dbo.orders` 6 行总额 `600`、`dbo.people` 3 行（`baseline=6 600 3`）；只读账号 `lucy_ro` 执行 `INSERT` 被数据库拒绝 |
| `MSSQL-01` | SC-01、SC-02 | **PASS** | `readonly: false` 返回 `400 SQLSERVER_READONLY_REQUIRED` 零落盘；自签证书未开 `trustServerCertificate` 分类为 `tls`（`748 ms`）、错密码分类为 `auth`（`606 ms`）、不可达端口分类为 `network`（`765 ms`），零副作用 |
| `MSSQL-02` | SC-01、SC-11 | **PASS** | 前台 Chrome `/connections` 打开新建抽屉选 `SQL Server`：默认端口自动填充 `1433`，显示 TLS 选项（`create-connection-sqlserver-tls`），展示固定只读（`create-connection-sqlserver-readonly`）且无取消只读勾选框；连接卡展示 `SQL Server`（`translate="no"`）与「预期只读」；`mssql-02-connections-card.png`、`mssql-02-create-drawer.png` |
| `MSSQL-03` | SC-03、SC-11 | **PASS** | 前台打开「更多连接操作：sqlserver-demo」→「编辑连接」，编辑弹窗展示固定只读与 TLS 选项（`mssql-03-edit-dialog.png`）；冒烟验证合法别名编辑落盘 `readonly: true`、显式 `readonly: false` 拒收 `400 SQLSERVER_READONLY_REQUIRED`、不可达端口完整回滚 |
| `MSSQL-04` | SC-04、SC-11 | **PASS** | `dbo` 库内发现准确列出 `orders`、`people`（含视图口径与卡片计数一致），不存在 Schema 返回 `SCHEMA_NOT_FOUND`；持续感知与 `table-diff` 正常返回（`discovery 133 ms`、`table-diff 206 ms`） |
| `MSSQL-05` | SC-05、SC-06、SC-11 | **PASS** | 自动读取表结构正确映射 `INT`/`NVARCHAR`/`DECIMAL`/`DATETIME2` 与主键/可空，输出两段名 `dbo.orders`/`dbo.people` Manifest 零告警；前台 `/connections/enabled-tables?connection=sqlserver-demo&schema=dbo` 可见已启用 `orders`、`people`（`mssql-05-enabled-tables.png`） |
| `MSSQL-06` | SC-07、SC-08 | **PASS** | 全量授权 Agent 纯 MCP 调用 `lucy_catalog` / `lucy_read_source` / `lucy_query`，`dbo.orders` 聚合严格等于 `row_count=6`、`total_amount=600`，`dbo.people` 返回 3 行；超时受控无挂死 |
| `MSSQL-07` | SC-09 | **PASS** | 越权 Agent 拒绝且记 `denied`；受限 Agent（`region='East'`）严格返回 `row_count=3`、`total_amount=300`；全量 T-SQL 绕过用例（`INSERT`/`DROP`/`SELECT INTO`/CTE `DELETE`/`EXEC`/`SP_EXECUTESQL`/`OPENROWSET`/`USE`/`DBCC`/`DECLARE`/独立 `GO`/方括号转义/多语句）均返回 `SQLSERVER_READONLY_VIOLATION` |
| `MSSQL-08` | SC-10、SC-12 | **PASS** | `npm run smoke:p0:sqlserver-demo` 退出 `0`（`[p0-sqlserver-demo-smoke] PASS`）；`database-support-matrix.md` 已将 SQL Server 晋级 `verified` 并关闭冲突 C2；`version-matrix.md` §4 仅更新命令指针；`data-sources.html` 口径一致 |

## 分列计时（浏览器耗时 vs API 耗时）

### 门禁格式摘要

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 386 ms | 133 ms |

### 全项分列明细

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| `MSSQL-R0` 登录 + `/connections` 连接卡就绪 | 前台 | 登录 `449 ms`；连接卡就绪 `386 ms` | `/api/health` `16 ms`；`/api/connections/sqlserver-demo/discovery` `133 ms`；`table-diff` `206 ms`；`live-schemas` `1,205 ms` |
| `MSSQL-02` 新建连接抽屉（默认端口 `1433` + TLS + 固定只读） | 前台 | `415 ms` | — |
| `MSSQL-03` 编辑连接弹窗（固定只读 + TLS） | 前台 | `499 ms` | `POST /api/connections/sqlserver-demo/endpoint` `242 ms`；`/test` `2,436 ms` |
| `MSSQL-05` `/connections/enabled-tables` 启用表页就绪 | 前台 | `237 ms` | `/api/connections` `11 ms`；`/api/sources` `13 ms`；`/tables` `29 ms` |

## 产物清单

- 前台驱动与汇总：`driver-mssql-browser.mjs`、`browser-summary.json`
- 前台 `1920×1080` 截图：`mssql-02-connections-card.png`、`mssql-02-create-drawer.png`、`mssql-03-edit-dialog.png`、`mssql-05-enabled-tables.png`
