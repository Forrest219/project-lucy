# UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP — SQL Server 通用数据连接全链路闭环与 `verified` 认证

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-SQLSERVER-CONNECTION-FULL-LOOP` |
| 总账 ID | **REQ-0196**（0.40 核心·波次 4·连接闸，承接 `REQ-0190` W4-3） |
| 目标 | 在隔离 Docker 环境中基于冻结只读样本验证 SQL Server 连接从「安全新建／强制只读／端点编辑回滚 → 库内 Schema 与表清单发现 → 自动读取表结构生成两段名 Manifest → 启用表 → ACL／行级策略 → 冻结真值 MCP 问数与 T-SQL 只读绕过拦截」全链路闭环，产出 `verified` 实机证据并关闭冲突 C2 |
| 合同回链 | [Spec](../../../../specs/lucy-20261206-sqlserver-connection-full-loop-spec.md) v0.1-draft SC-01–SC-12；[Plan](../../../../plans/lucy-20261206-sqlserver-connection-full-loop-plan.md)；[数据库支持矩阵](../../../../governance/database-support-matrix.md) |
| 跑次 | 尚无（`NOT RUN`） |

## 必做环境与冻结样本真值

- 本机隔离 Docker（lean 档即可，使用 `deploy/compose/docker-compose.sqlserver-demo.yml`，含真实 KTX `0.16.0` 与确定性 SQL Server 容器，业务连接仅使用只读账号 `lucy_ro`）。
- **冻结样本真值（测试启动前一次性由初始化脚本种数，运行期严禁自插自查）**：
  - `dbo.orders`（6 行）：`East` 3 行（`amount` 100/100/100，小计 `300`）、`West` 2 行（`amount` 100/100，小计 `200`）、`North` 1 行（`amount` 100，小计 `100`）；全量期望 `row_count = 6`、`total_amount = 600`；`region = 'East'` 期望 `row_count = 3`、`total_amount = 300`。
  - `dbo.people`（3 行）：`East`/`West`/`North` 各 1 行。
- 真实前台 Chrome（`1920×1080`），记录浏览器就绪耗时与对应 API 耗时（分列）。
- 纯 MCP 客户端（至少 3 个独立测试 Agent／Token：全量授权角色、受限行策略角色 `region = 'East'`、越权无权角色）。
- **禁止**用单测或 mock 替代隔离 Docker 实机证据。

## 必做用例

| ID | 覆盖面 | 必做断言 |
|---|---|---|
| `MSSQL-R0` | 前置与基线 | 隔离 Docker 栈（Lucy + SQL Server）healthy；只读账号 `lucy_ro` 具备目标库 `db_datareader` 权限且无写权限；冻结表 `dbo.orders`（6 行）与 `dbo.people`（3 行）已就绪 |
| `MSSQL-01` | 强制只读与失败校验 | API 显式提交 `readonly: false` 返回 `400 SQLSERVER_READONLY_REQUIRED`，零 `ktx.yaml` 落盘；错误密码或不可达端口探测返回分类失败原因 |
| `MSSQL-02` | 前台新建与固定只读 | 前台 Chrome 在 `/connections` 选择 `SQL Server`（自动填充默认端口 `1433`），使用 `lucy_ro` 新建连接：连通测试通过，界面不提供取消只读勾选且卡片展示 `SQL Server`（`translate="no"`）与「预期只读」（记录浏览器与 API 分列计时） |
| `MSSQL-03` | 端点编辑与失败回滚 | 前台编辑 SQL Server 端点指向合法别名成功并留审计；指向不可达端口时探测失败且 `ktx.yaml` 完整回滚 |
| `MSSQL-04` | 库内发现与持续感知 | 展开 `dbo` 行「库内表数」与库内表清单，准确显示 `orders` 与 `people`（不再返回 `TABLE_LIST_UNSUPPORTED`）；不存在 Schema 返回 `SCHEMA_NOT_FOUND`；开启持续感知与 `table-diff` 正常返回 |
| `MSSQL-05` | 自动读取表结构与两段名启用 | 前台点击 `dbo` 行「从数据库读取表结构」，预览显示完整列类型／主键／可空与两段名 `table: dbo.orders`／`table: dbo.people` YAML，保存 Manifest 并跳转 `/connections/enabled-tables` 启用 `dbo.orders`、`dbo.people`，核对三计数一致与执行层热重载确认 |
| `MSSQL-06` | 冻结真值 MCP 问数成交 | 全量授权 Agent 经纯 MCP 调用 `lucy_catalog`、`lucy_read_source`、`lucy_query`，`dbo.orders` 聚合严格等于 `row_count = 6`、`total_amount = 600`，`dbo.people` 返回 3 行 |
| `MSSQL-07` | ACL、行策略与 T-SQL 只读绕过守卫 | 越权 Agent 拒绝且零上游执行、`access_log.outcome = denied`；受限 Agent（`region = 'East'`）查 `dbo.orders` 严格返回 `row_count = 3`、`total_amount = 300`；尝试 `INSERT`、`DROP`、`SELECT * INTO tmp FROM dbo.orders`、`EXEC sp_who`、`SP_EXECUTESQL`、`OPENROWSET`、分号多语句均返回 `SQLSERVER_READONLY_VIOLATION`、`access_log.outcome = denied` |
| `MSSQL-08` | 可复跑冒烟与矩阵指针校验 | `npm run smoke:p0:sqlserver-demo` 退出 0；在 `MSSQL-R0`–`MSSQL-07` 跑次报告落盘并更新支持矩阵后，核对 `database-support-matrix.md` 已将 SQL Server 晋级 `verified` 并关闭冲突 C2，且 `version-matrix.md` §4 仅更新命令指针未造第二状态真源（完成后再整体宣告套件 PASS） |

## 边界

- 登记 ≠ 执行；开发台现为 `S1`（`v0.1-draft` 草案，终稿未确权，未获开发授权；测试台 `NOT RUN`）。
- 本套件 PASS 仅证明 SQL Server 达成波次 4 单引擎 `verified` 条件，≠ 0.40 核心完成 ≠ 可上线。
