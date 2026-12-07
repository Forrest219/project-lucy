# UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP — SQL Server 通用数据连接全链路闭环与 `verified` 认证

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP` |
| 总账 ID | **REQ-0196**（0.40 核心·波次 4·连接闸，承接 `REQ-0190` W4-3） |
| 目标 | 在隔离 Docker 环境中基于冻结只读样本验证 SQL Server 连接从「安全新建／强制只读／TDS TLS 选项／端点编辑回滚 → 库内 Schema 与表清单发现 → 自动读取表结构（含原生类型映射与两段名 Manifest）→ 启用表（兼容既有三段名合同）→ ACL／行级策略 → 冻结真值 MCP 问数与 T-SQL 只读绕过守卫」全链路闭环，产出 `verified` 实机证据并关闭冲突 C2 |
| 合同回链 | [Spec](../../../../specs/lucy-20261206-sqlserver-connection-full-loop-spec.md) v1.0 SC-01–SC-12；[Plan](../../../../plans/lucy-20261206-sqlserver-connection-full-loop-plan.md) v1.0；[数据库支持矩阵](../../../../governance/database-support-matrix.md) |
| 跑次 | [`2026-12-07-antigravity-mssql-r1`](runs/2026-12-07-antigravity-mssql-r1/report.md)——**严格 PASS**（`MSSQL-R0`–`MSSQL-08` 全绿、零未闭合 Finding、隔离 Docker `gitDirty=false`、前台 Chromium 1920×1080 分列计时、`smoke:p0:sqlserver-demo` exit 0；收口记录 [`2026-12-07-req0196-s5-closure-record.md`](../../../reviews/2026-12-07-req0196-s5-closure-record.md)） |

## 必做环境与冻结样本真值

- 本机隔离 Docker（lean 档即可，使用 `deploy/compose/docker-compose.sqlserver-demo.yml`，内置真实 KTX `0.16.0` 与微软官方 `mcr.microsoft.com/mssql/server:2022-latest` `platform: linux/amd64` 容器，分配内存 ≥2GB，`ACCEPT_EULA=Y`，使用 `/opt/mssql-tools18/bin/sqlcmd -C` 健康检查；业务连接仅使用只读账号 `lucy_ro`，严禁使用 EOL Azure SQL Edge 或把 `sa` 写入 `ktx.yaml`）。
- **冻结样本 DDL 与真值（测试启动前由幂等初始化脚本一次性种数，运行期严禁自插自查）**：
  - `dbo.orders`（`order_id INT PRIMARY KEY`、`customer_id INT NOT NULL`、`region NVARCHAR(32) NOT NULL`、`amount DECIMAL(10,2) NOT NULL`、`order_date DATETIME2 NOT NULL`；6 行）：`East` 3 行（`amount` `100.00`/`100.00`/`100.00`，小计 `300`）、`West` 2 行（`amount` `100.00`/`100.00`，小计 `200`）、`North` 1 行（`amount` `100.00`，小计 `100`）；全量期望 `row_count = 6`、`total_amount = 600`；`region = 'East'` 期望 `row_count = 3`、`total_amount = 300`。
  - `dbo.people`（`region NVARCHAR(32) PRIMARY KEY`、`manager NVARCHAR(64) NOT NULL`；3 行）：`East`/`West`/`North` 各 1 行。
- 真实前台 Chrome（`1920×1080`），记录浏览器就绪耗时与对应 API 耗时（分列）。
- 纯 MCP 客户端（至少 3 个独立测试 Agent／Token：全量授权角色、受限行策略角色 `region = 'East'`、越权无权角色）。
- **禁止**用单测或 mock 替代隔离 Docker 实机证据。

## 必做用例与 SC 映射

| ID | 对应 SC | 覆盖面 | 必做断言 |
|---|---|---|---|
| `MSSQL-R0` | SC-07 | 前置与基线 | 隔离 Docker 栈（Lucy + SQL Server 2022 `linux/amd64`）healthy；`/opt/mssql-tools18/bin/sqlcmd -C` 就绪；只读账号 `lucy_ro` 具备目标库 `db_datareader` 且无写/DDL 权限；冻结表 `dbo.orders`（6 行）与 `dbo.people`（3 行）已就绪 |
| `MSSQL-01` | SC-01、SC-02 | 强制只读与失败分类 | API 显式提交 `readonly: false` 返回 `400 SQLSERVER_READONLY_REQUIRED`，零 `ktx.yaml` 落盘；错误密码（`auth`）、不可达端口（`network`）与关闭 `trustServerCertificate` 访问自签证书实例（`tls`）均按原因分类返回可读提示，零副作用 |
| `MSSQL-02` | SC-01、SC-11 | 前台新建、TLS 选项与固定只读 | 前台 Chrome 在 `/connections` 选择 `SQL Server`（自动填充默认端口 `1433`），按需开启自签证书信任选项并使用 `lucy_ro` 新建连接：连通测试通过，界面不提供取消只读勾选且卡片展示 `SQL Server`（`translate="no"`）与「预期只读」（记录浏览器与 API 分列计时） |
| `MSSQL-03` | SC-03、SC-11 | 端点编辑与失败回滚 | 前台编辑 SQL Server 端点（`host`/`port`/`username`/`password` 与可选 TLS 选项，不改 `database`），编辑弹窗展示固定态「预期只读」；指向合法别名成功落盘 `readonly: true` 并留审计；显式 API 传 `readonly: false` 返回 `400 SQLSERVER_READONLY_REQUIRED`；指向不可达端口时探测失败且 `ktx.yaml` 完整回滚 |
| `MSSQL-04` | SC-04、SC-11 | 库内发现与持续感知 | 展开 `dbo` 行「库内表数」与库内表清单，准确显示 `orders` 与 `people`（不再返回 `TABLE_LIST_UNSUPPORTED`，且卡片表数与清单行数口径一致）；不存在 Schema 经 `sys.schemas` 核验稳定返回 `SCHEMA_NOT_FOUND`；开启持续感知与 `table-diff` 正常返回 |
| `MSSQL-05` | SC-05、SC-06、SC-11 | 自动读取表结构与两段名启用 | 前台点击 `dbo` 行「从数据库读取表结构」，预览显示 `INT`/`NVARCHAR`/`DECIMAL`/`DATETIME2` 正确映射（零误降级）、唯一主键与可空、`sys.extended_properties` 无权限不中断，输出两段名 `table: dbo.orders`／`table: dbo.people` YAML（零 `QUERY_BIND_DIALECT_HINT` 告警）；保存 Manifest 并跳转 `/connections/enabled-tables` 启用 `dbo.orders`、`dbo.people`，核对三计数一致与执行层热重载确认 |
| `MSSQL-06` | SC-07、SC-08 | 冻结真值 MCP 问数与超时受控 | 全量授权 Agent 经纯 MCP 调用 `lucy_catalog`、`lucy_read_source`、`lucy_query`，`dbo.orders` 聚合严格等于 `row_count = 6`、`total_amount = 600`，`dbo.people` 返回 3 行；验证 KTX `0.16.0` SQL Server 驱动在 30s/120s 超时配置下受控返回不挂死（不改 KTX 源码） |
| `MSSQL-07` | SC-09 | ACL、行策略与 T-SQL 只读绕过守卫 | 越权 Agent 拒绝且零上游执行、`access_log.outcome = denied`；受限 Agent（`region = 'East'`）查 `dbo.orders` 严格返回 `row_count = 3`、`total_amount = 300`；在 `proxy/acl.ts` 挂接点尝试 `INSERT`、`DROP`、`SELECT * INTO #tmp FROM dbo.orders`、`WITH c AS (SELECT 1) DELETE FROM dbo.orders`、`EXEC sp_who`、`SP_EXECUTESQL`、`OPENROWSET`、`USE master`、`DBCC CHECKDB`、`DECLARE @x INT; SELECT @x`、独立 `GO` 批分隔、`[a]]; DROP TABLE dbo.orders; --]` 与分号多语句均返回 `SQLSERVER_READONLY_VIOLATION`、`access_log.outcome = denied` |
| `MSSQL-08` | SC-10、SC-12 | 可复跑冒烟与矩阵指针校验 | `npm run smoke:p0:sqlserver-demo` 退出 0；在 `MSSQL-R0`–`MSSQL-07` 跑次报告落盘并更新支持矩阵后，核对 `database-support-matrix.md` 已将 SQL Server 晋级 `verified` 并关闭冲突 C2，且 `version-matrix.md` §4 仅更新命令指针未造第二状态真源（完成后再整体宣告套件 PASS） |

## 边界

- 开发台现为 `S5`（v1.2 功能合同已收口，2026-12-07；实现已合入主干，测试台严格 PASS）。
- 本套件已由跑次 [`2026-12-07-antigravity-mssql-r1`](runs/2026-12-07-antigravity-mssql-r1/report.md) 判**严格 PASS**（2026-12-07，`REQ-0196` 升 S5 收口）。
- 本套件 PASS 仅证明 SQL Server 单引擎达成波次 4 `verified` 条件，≠ 伞形总册 `REQ-0190` 闭口 ≠ 连接闸全部完成 ≠ 0.40 核心完成 ≠ 可上线。
