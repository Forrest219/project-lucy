# UAT-SUITE-ANALYTICAL-CONNECTORS 跑次 2026-12-07-antigravity-ana-r1

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0115 ClickHouse / DuckDB 分析型连接器全链路闭环与 `verified` 认证 UAT 跑次 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-07 |
| 撰写人 | Antigravity（分支 `feat/v040-p2-connectors-0196-0115` 验收补证） |
| 委托人 | xingchen |
| 基于材料 | `UAT-SUITE-ANALYTICAL-CONNECTORS` / `REQ-0115` Spec v1.0 & Plan v1.0 / `smoke:p0:clickhouse-demo` 与 `smoke:p0:duckdb-demo` 实机输出 / 前台 Chromium `1920×1080` 实测产物 |
| 适用范围 | `REQ-0115` 双引擎隔离 Docker 冻结样本认证与前台浏览器分列计时取证 |
| 输出位置 | `docs/qa/uat/suites/analytical-connectors-full-loop/runs/2026-12-07-antigravity-ana-r1/report.md` |
| Suite | `UAT-SUITE-ANALYTICAL-CONNECTORS` |
| 环境 | 独立 compose 项目 `lucy-p0-clickhouse-demo` / `lucy-p0-duckdb-demo`（`deploy/compose/docker-compose.analytical-demo.yml`），镜像 `project-lucy:analytical-demo`（`94faeb35a3b5`，`gitSha=13abf790690e5661d20b67d42c3b35073c258b07`，`gitDirty=false`，KTX `0.16.0` + 构建层 `patch-ktx-duckdb-json-safe-compat.cjs`）+ `clickhouse/clickhouse-server:25.8` + 冻结样本 `data/duckdb-demo-fixture.duckdb`（SHA-256 `664be323f93090b06b6d7823857d38fdb05f1aca7ca98341854891948f2eb1d0`）；WebUI `http://127.0.0.1:55291`、MCP `http://127.0.0.1:57991/mcp`；真实前台 Chromium `1920×1080`；浏览器耗时与 API 耗时分列 |
| 结果 | **PASS**（严格 PASS，`ANA-R0`–`ANA-08` 全部必做用例通过，零未闭合 Finding） |

## 总判

| 判定 | 说明 |
|---|---|
| **PASS（严格 PASS）** | 在干净提交 `13abf790690e5661d20b67d42c3b35073c258b07`（`gitDirty=false`）构建的隔离 Docker 栈上完成 `npm run smoke:p0:clickhouse-demo` 与 `npm run smoke:p0:duckdb-demo` 全链路实机通过（均 exit `0`）与真实前台 Chromium `1920×1080` 验证（`ANA-R0`–`ANA-08` 全绿），并已同步晋级 `database-support-matrix.md`（ClickHouse、DuckDB 移入 §3 标为 `verified`，§4 补记 DuckDB json-safe 构建层补丁）、`version-matrix.md` §4 与 `data-sources.html`。本套件通过证明 ClickHouse 与 DuckDB 达成 0.40 波次 4 引擎 `verified` 条件；≠ 0.40 核心完成；≠ 可上线。 |

## 用例结果（`ANA-R0`–`ANA-08`）

| 用例 | 对应 SC | 判定 | 实测证据摘要 |
|---|---|---|---|
| `ANA-R0` | SC-07 | **PASS** | 隔离栈 healthy；ClickHouse 冻结基线 `orders` 6 行总额 `600`、`note IS NULL` 2 行、`people` 3 行（`baseline=6 600 2 3`），`lucy_ro` `INSERT` 被拒；DuckDB 冻结样本初始 SHA-256 `664be323f93090b06b6d7823857d38fdb05f1aca7ca98341854891948f2eb1d0`，常驻 KTX MCP 与并发 `ktx sql --json` 锁共存无报错 |
| `ANA-01` | SC-01、SC-02 | **PASS** | DuckDB `..` 穿越、真实符号链接逃逸、悬空符号链接、NUL、URI、非法扩展名、受保护目录均返回 `400 DUCKDB_PATH_FORBIDDEN`；新建/探测/编辑显式 `readonly: false` 分别返回 `400 CLICKHOUSE_READONLY_REQUIRED` 与 `400 DUCKDB_READONLY_REQUIRED`，零落盘 |
| `ANA-02` | SC-01、SC-11 | **PASS** | 前台 Chrome `/connections`：新建抽屉选 `ClickHouse` 自动填充端口 `8123`、显示固定只读无取消勾选框（`ana-02-drawer-clickhouse.png`）；切换 `DuckDB` 填相对路径 `data/duckdb-demo-fixture.duckdb` 完成探测→预览→创建，卡片展示 `ClickHouse` / `DuckDB`（`translate="no"`）与「预期只读」（`ana-02-connections-with-duckdb.png`） |
| `ANA-03` | SC-03、SC-11 | **PASS** | 前台打开 DuckDB 卡片「更多」菜单，「编辑连接」按钮未因 `!conn.host` 禁用（`duckEditDisabled=false`），弹窗展示路径字段与固定只读（`ana-03-edit-duckdb-dialog.png`）；双冒烟验证 ClickHouse 端点编辑与 DuckDB 本地路径编辑成功留审计、非法/不可达目标完整回滚 |
| `ANA-04` | SC-04、SC-11 | **PASS** | 双引擎经 `runSql` 发现 `orders` 与 `people`（排除系统库与临时表、视图不自动启用），持续感知、`live-schemas` 与 `table-diff` 均 200 返回 |
| `ANA-05` | SC-05、SC-06、SC-11 | **PASS** | ClickHouse `LowCardinality(String)` / `Nullable(String)` / `Decimal64(2)` / `DateTime` 迭代解包零误降级；DuckDB 分支 B（裸表名）5 处特判对齐；`semantic-query-bind` L1/L2 零误报；前台 `/connections/enabled-tables?connection=clickhouse-demo&schema=analytics_demo` 可见 `orders`、`people`（`ana-05-enabled-tables-clickhouse.png`） |
| `ANA-06` | SC-07、SC-08 | **PASS** | 双引擎全量授权 Agent 纯 MCP 问数 `orders` 严格等于 `row_count=6`、`total_amount=600.00`、`note` NULL 保真，`people` 返回 3 行 |
| `ANA-07` | SC-09 | **PASS** | 双引擎 `row-policy-capability` 返回 `proven`；越权 Agent 拒绝记 `denied`；受限 Agent（`region='East'`）双引擎均严格返回 `row_count=3`、`total_amount=300.00`；DuckDB 写语句/Replacement Scan/危险表函数均返回 `DUCKDB_READONLY_VIOLATION` 且样本 SHA-256 跑后不变；ClickHouse 写语句/`INTO OUTFILE`/`SETTINGS`/危险表函数均返回 `CLICKHOUSE_READONLY_VIOLATION`，合法标量 CTE 与只读 `EXPLAIN SELECT` 放行 |
| `ANA-08` | SC-10、SC-12 | **PASS** | `npm run smoke:p0:clickhouse-demo` 与 `npm run smoke:p0:duckdb-demo` 均退出 `0`；`database-support-matrix.md` 已将两引擎移入 §3 晋级 `verified` 并在 §4 记录 DuckDB 构建层补丁；`version-matrix.md` §4 与 `data-sources.html` 已同步 |

## 分列计时（浏览器耗时 vs API 耗时）

### 门禁格式摘要

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 248 ms | 68 ms |

### 全项分列明细

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| `ANA-R0` 登录 + `/connections` 连接卡就绪 | 前台 | 登录 `540 ms`；连接卡就绪 `248 ms` | `/api/health` `10 ms`；`clickhouse-demo/discovery` `68 ms`；`live-schemas` `36 ms`；`table-diff` `228 ms` |
| `ANA-02` 新建抽屉 ClickHouse 校验 + DuckDB 前台创建全流程 | 前台 | 抽屉总流程 `4,303 ms`（DuckDB 探测→预览→创建→卡片可见 `2,965 ms`） | `POST /api/connections/probe` `1,263 ms`；`POST /api/connections` `2,651 ms` |
| `ANA-03` DuckDB 更多菜单 → 编辑连接弹窗 | 前台 | `621 ms` | — |
| `ANA-05` `/connections/enabled-tables` 启用表页就绪 | 前台 | `125 ms` | `/api/connections` `15 ms`；`/api/sources` `18 ms`；`/tables` `11 ms` |

## 产物清单

- 前台驱动与汇总：`driver-ana-browser.mjs`、`browser-summary.json`
- 前台 `1920×1080` 截图：`ana-02-connections-initial.png`、`ana-02-drawer-clickhouse.png`、`ana-02-drawer-duckdb-filled.png`、`ana-02-connections-with-duckdb.png`、`ana-03-edit-duckdb-dialog.png`、`ana-05-enabled-tables-clickhouse.png`
