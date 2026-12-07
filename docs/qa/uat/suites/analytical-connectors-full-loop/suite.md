# UAT-SUITE-ANALYTICAL-CONNECTORS — ClickHouse / DuckDB 分析型连接器全链路闭环与 `verified` 认证

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-ANALYTICAL-CONNECTORS` |
| 总账 ID | **REQ-0115**（0.40 核心·波次 4·连接闸，承接 `REQ-0190` W4-2） |
| 目标 | 在隔离 Docker 环境中基于冻结只读样本验证 ClickHouse 与 DuckDB 从「安全新建／DuckDB 路径沙箱与符号链接对抗／唯一只读拒绝码／编辑回滚 → 库内发现 → 列类型解包与自动读取表结构 → 启用表 → ACL／Row Policy（`proven`）→ 冻结真值 MCP 问数与纯 `SELECT` 危险表函数／写绕过拦截」全链路闭环，产出双引擎 `verified` 实机证据 |
| 合同回链 | [Spec](../../../../specs/lucy-20261126-ktx-analytical-connectors-rollout-spec.md) v1.0 SC-01–SC-12；[Plan](../../../../plans/lucy-20261126-ktx-analytical-connectors-rollout-plan.md) v1.0；[数据库支持矩阵](../../../../governance/database-support-matrix.md) |
| 跑次 | [`2026-12-07-antigravity-ana-r1`](runs/2026-12-07-antigravity-ana-r1/report.md) — **PASS（严格 PASS）**（`ANA-R0`–`ANA-08` 全绿、零未闭合 Finding、前台 Chromium 1920×1080＋分列计时、`gitDirty=false`、DuckDB 样本 SHA-256 跑后不变） |

## 必做环境与冻结样本真值

- 本机隔离 Docker（lean 档即可，使用 `deploy/compose/docker-compose.analytical-demo.yml`，含真实 KTX `0.16.0`、带显式非空密码的轻量 ClickHouse 容器与受控目录内独立只读 DuckDB 样本文件 `data/duckdb-demo-fixture.duckdb`）。
- **冻结样本 DDL 与真值（两引擎同构，测试启动前一次性生成，运行期严禁自插自查）**：
  - ClickHouse（库 `analytics_demo`）：`orders(order_id Int64, region LowCardinality(String), amount Decimal64(2), note Nullable(String), created_at DateTime) ENGINE = MergeTree ORDER BY order_id`；`people(person_id Int64, region LowCardinality(String), owner_name String) ENGINE = MergeTree ORDER BY person_id`。
  - DuckDB（Schema `main`）：`orders(order_id BIGINT, region VARCHAR, amount DECIMAL(18,2), note VARCHAR, created_at TIMESTAMP)`；`people(person_id BIGINT, region VARCHAR, owner_name VARCHAR)`。
  - `orders`（6 行，非均匀小数＋显式 `NULL` 与时间戳）：`East` 3 行（`amount` 100.50/150.25/49.25，小计 `300.00`；至少 1 行 `note = NULL`、其余非空；`created_at` 为确定性时间戳）、`West` 2 行（`amount` 120.75/79.25，小计 `200.00`）、`North` 1 行（`amount` 100.00，小计 `100.00`）；全量期望 `row_count = 6`、`total_amount = 600.00`；`region = 'East'` 期望 `row_count = 3`、`total_amount = 300.00`。
  - `people`（3 行）：`East`/`West`/`North` 各 1 行。
- 真实前台 Chrome（`1920×1080`），记录浏览器就绪耗时与对应 API 耗时（分列）。
- 纯 MCP 客户端（至少 3 个独立测试 Agent／Token：全量授权角色、受限行策略角色 `region = 'East'`、越权无权角色）。
- **禁止**用单测或合成 mock 替代隔离 Docker 实机证据。

## 必做用例

| ID | 覆盖面 | 必做断言 |
|---|---|---|
| `ANA-R0` | 前置与基线 | 隔离 Docker 栈（Lucy + ClickHouse）healthy；DuckDB 冻结样本 `data/duckdb-demo-fixture.duckdb` 位于受控白名单目录并记录初始 SHA-256；KTX `0.16.0` 加载两驱动、常驻 KTX MCP 与并发 `ktx sql --json` 在同一 `.duckdb` 上锁共存无报错 |
| `ANA-01` | DuckDB 路径沙箱与唯一只读硬拒 | 尝试创建含 `..` 穿越、真实符号链接逃逸（`ln -s /etc/hosts data/escape.duckdb`）、悬空符号链接、空字节 `\0`、URI 协议（`file:///etc/hosts.duckdb`）、非法扩展名（`.yaml`）、`LUCY_AUDIT_DB` 与白名单外路径的 DuckDB 连接，均返回 `400 DUCKDB_PATH_FORBIDDEN`；API 在新建、探测与 `POST /api/connections/:connId/endpoint` 编辑时显式提交 `readonly: false` 分别返回 **`400 CLICKHOUSE_READONLY_REQUIRED`**（ClickHouse）与 **`400 DUCKDB_READONLY_REQUIRED`**（DuckDB），零 `ktx.yaml` 落盘 |
| `ANA-02` | 前台新建与固定只读（双引擎） | 前台 Chrome 在 `/connections` 分别新建 ClickHouse（自动带出默认端口 `8123`）与 DuckDB（相对路径 `data/duckdb-demo-fixture.duckdb`）连接：连通测试通过，真实 `ktx.yaml` 保留 DuckDB 相对路径，界面不提供取消只读勾选且卡片展示 `ClickHouse`/`DuckDB`（`translate="no"`）与「预期只读」（记录浏览器与 API 分列计时） |
| `ANA-03` | 连接编辑与失败回滚 | 前台经 `POST /api/connections/:connId/endpoint` 编辑 ClickHouse 端点（验证强制保持 `readonly: true`）与 DuckDB 路径（请求体 `{ path, dryRun }`，不因 `!conn.host` 禁用编辑按钮，且服务端 `updateConnectionEndpoint` 拒收 DuckDB）指向合法目标成功并留审计；指向不可达端点或不存在文件时探测失败且 `ktx.yaml` 完整回滚 |
| `ANA-04` | 库内发现与持续感知 | 双引擎经 `runSql` 展开 Schema 行「库内表数」与库内表清单，准确显示 `orders` 与 `people`（排除系统库与 ClickHouse 临时表；视图列入清单且默认不自动启用）；持续感知、`readLiveTablesWarm` 与 `table-diff` 正常返回 |
| `ANA-05` | 列类型解包、自动读取表结构与启用表 | 前台点击「从数据库读取表结构」，双引擎预览正确列类型／可空性／主键与合规 Manifest YAML（验证 ClickHouse `LowCardinality(String)`、`Nullable(String)`、`Decimal64(2)`、`DateTime`、`order_id` 主键与 `note` 可空正确映射零误降级），保存并跳转 `/connections/enabled-tables` 启用 `orders`、`people`，核对 `semantic-query-bind` L1/L2 无误报、三计数一致与执行层热重载确认 |
| `ANA-06` | 冻结真值 MCP 问数成交（双引擎） | 全量授权 Agent 经纯 MCP 分别对 ClickHouse 与 DuckDB 调用 `lucy_catalog`、`lucy_read_source`、`lucy_query`，`orders` 聚合均严格等于 `row_count = 6`、`total_amount = 600.00`、`note` 含 `NULL` 与非空保真，`people` 返回 3 行 |
| `ANA-07` | ACL、Row Policy（`proven`）与防穿透只读守卫 | 验证服务端 `row-policy-capability` 对双引擎均返回 `proven`；① 越权 Agent 拒绝且零上游执行、`access_log.outcome = denied`；② 受限 Agent（`region = 'East'`）在双引擎查 `orders` 均严格返回 `row_count = 3`、`total_amount = 300.00`；③ DuckDB 拦截 `INSERT`/`DROP`/`ATTACH`/`COPY`/`INSTALL`/`LOAD`/多语句、Replacement Scan（`SELECT * FROM '/etc/passwd'`、`FROM '/etc/passwd'`）、嵌套注释/美元引号绕过与危险表函数（`read_text`/`read_csv`/`glob`/`sniff_csv`/`duckdb_secrets`/`getenv`），返回 `DUCKDB_READONLY_VIOLATION` 且样本 SHA-256 与 `ANA-R0` 一致；④ ClickHouse 拦截 `INSERT`/`ALTER`/`DROP`/`SYSTEM`/`KILL`/多语句、`\'` 反斜杠转义与 `$tag$` 绕过、`INTO OUTFILE`/`SETTINGS` 及危险表函数（`url()`/`file()`/`cluster()`/`gcs()`/`dictionary()`），返回 `CLICKHOUSE_READONLY_VIOLATION`；合法 ClickHouse 标量 CTE 与只读 `EXPLAIN SELECT` 正常放行 |
| `ANA-08` | 可复跑冒烟与矩阵指针校验 | `npm run smoke:p0:clickhouse-demo` 与 `npm run smoke:p0:duckdb-demo` 均退出 0；在 `ANA-R0`–`ANA-07` 跑次报告落盘并更新支持矩阵后，核对 `database-support-matrix.md` 已将两引擎移入 §3 标为 `verified` 且 §5 冲突表无冲突（§6 Step 4 `release bundle` 同步归出包阶段），且 `version-matrix.md` §4 仅更新命令指针未造第二状态真源（完成后再整体宣告套件 PASS） |

## 边界

- 本套件 `2026-12-07-antigravity-ana-r1` 已严格 PASS（S5 收口，收口记录见 [`docs/reviews/2026-12-07-req0115-s5-closure-record.md`](../../../../reviews/2026-12-07-req0115-s5-closure-record.md)）。本套件 PASS 仅证明 ClickHouse 与 DuckDB（DuckDB 仅限受控本地文件场景）达成波次 4 引擎 `verified` 条件，**≠ `REQ-0190` 闭口；≠ 连接闸全部完成；≠ 0.40 核心完成 ≠ 可上线**。
