# REQ-0115 分析型连接器（ClickHouse / DuckDB）— S5 收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0115 分析型连接器（ClickHouse / DuckDB）— S5 收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-07 |
| 撰写人 | KSCC（基于 2026-12-07-antigravity-ana-r1 实机跑次复核） |
| 委托人 | xingchen |
| 基于材料 | [Spec v1.2](../specs/lucy-20261126-ktx-analytical-connectors-rollout-spec.md) · [Plan v1.0](../plans/lucy-20261126-ktx-analytical-connectors-rollout-plan.md) · [套件](../qa/uat/suites/analytical-connectors-full-loop/suite.md) · [跑次 2026-12-07-antigravity-ana-r1](../qa/uat/suites/analytical-connectors-full-loop/runs/2026-12-07-antigravity-ana-r1/report.md) · [数据库支持矩阵](../governance/database-support-matrix.md) |
| 适用范围 | `REQ-0115` 功能合同 S5 收口（0.40 核心·波次 4·连接闸；仅限 ClickHouse／DuckDB 双引擎 `verified` 达标）；**≠ `REQ-0190` 闭口；≠ 连接闸全部完成；≠ 0.40 核心完成；≠ 可上线** |
| 输出位置 | `docs/reviews/2026-12-07-req0115-s5-closure-record.md` |

## 收口判定

`UAT-SUITE-ANALYTICAL-CONNECTORS` 必做用例 `ANA-R0`–`ANA-08` 已在隔离 Docker 栈（`lucy-p0-clickhouse-demo` / `lucy-p0-duckdb-demo`，干净提交 `13abf790`，`gitDirty=false`）上全量闭环：

| 用例 | 对应 SC | 判定 | 证据来源 |
|---|---|---|---|
| ANA-R0 | SC-07 | **PASS** | [r1](../qa/uat/suites/analytical-connectors-full-loop/runs/2026-12-07-antigravity-ana-r1/report.md)（隔离栈 healthy；ClickHouse 冻结基线 6 行总额 600；DuckDB 冻结样本 SHA-256 `664be323…1d0`；KTX MCP 与并发 `ktx sql --json` 锁共存无报错） |
| ANA-01 | SC-01、SC-02 | **PASS** | r1（路径穿越／真实与悬空符号链接／NUL／URI／非法扩展名／受保护目录全拒 `400 DUCKDB_PATH_FORBIDDEN`；显式 `readonly: false` 双引擎分别 `400 CLICKHOUSE_READONLY_REQUIRED` / `400 DUCKDB_READONLY_REQUIRED`，零落盘） |
| ANA-02 | SC-01、SC-11 | **PASS** | r1（前台 Chromium 1920×1080：ClickHouse 端口 8123 自动填充＋固定只读；DuckDB 相对路径探测→预览→创建；`translate="no"` 徽标与「预期只读」） |
| ANA-03 | SC-03、SC-11 | **PASS** | r1（DuckDB 编辑按钮未因 `!conn.host` 禁用；双引擎端点／路径编辑成功留审计、失败完整回滚） |
| ANA-04 | SC-04、SC-11 | **PASS** | r1（双引擎经 `runSql` 发现 `orders`/`people`；持续感知、`live-schemas`、`table-diff` 均 200） |
| ANA-05 | SC-05、SC-06、SC-11 | **PASS** | r1（ClickHouse `LowCardinality`/`Nullable`/`Decimal64(2)`/`DateTime` 迭代解包零误降级；DuckDB 分支 B 裸表名 5 处特判对齐；`semantic-query-bind` L1/L2 零误报；启用表页可见） |
| ANA-06 | SC-07、SC-08 | **PASS** | r1（双引擎纯 MCP 问数严格等于 `row_count=6`、`total_amount=600.00`、`note` NULL 保真；`people` 3 行） |
| ANA-07 | SC-09 | **PASS** | r1（双引擎 `row-policy-capability` `proven`；越权拒绝记 `denied`；受限 Agent 严格 `row_count=3`/`total_amount=300.00`；DuckDB/ClickHouse 只读守卫拦截写语句、Replacement Scan、`INTO OUTFILE`/`SETTINGS` 与危险表函数，样本 SHA-256 跑后不变；合法 CTE 与只读 `EXPLAIN SELECT` 放行） |
| ANA-08 | SC-10、SC-12 | **PASS** | r1（`smoke:p0:clickhouse-demo` 与 `smoke:p0:duckdb-demo` 均退出 0；支持矩阵 §3 双引擎 `verified`、§4 补记 DuckDB json-safe 构建层补丁；`version-matrix.md` §4 与 `data-sources.html` 已同步） |

前台 Chromium 1920×1080 浏览器耗时与 API 耗时分列记录齐全（WebUI 证据 248 ms / 68 ms；DuckDB 探测→预览→创建→卡片可见 2,965 ms 等）；双引擎零未闭合 Finding。

→ **测试台 `UAT-SUITE-ANALYTICAL-CONNECTORS` 判严格 PASS；`REQ-0115` 功能合同升 S5 收口**。

## 边界说明

- 本条仅证明 **ClickHouse 与 DuckDB**（DuckDB 仅限受控本地文件场景）达成 0.40 波次 4 引擎 `verified` 条件；伞形总册 [REQ-0190](../backlog/entries/REQ-0190-data-connections-verified-support.md) 不随本条闭口，其余引擎与总册范围另行推进。
- 本条 S5 **≠ 连接闸全部完成**；**≠ 0.40 核心完成**；**≠ 可上线**。
- `database-support-matrix.md` §6 Step 4 `release bundle` `databases.verified` 核对仍归发版出包阶段，不在本条出口内。
