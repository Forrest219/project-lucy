# Cases — UAT-SUITE-DB-INCREMENT-VISIBILITY

前缀 `UAT-DIV`。开跑前写明引擎（mysql／doris／hive）与档位 lean。主假设＝**同表行增量 + 零 Lucy 运维**；快照／cutoff 仅作对照物。

## UAT-DIV-R0 — 夹具就绪

1. `bootstrap <engine>` 成功。
2. `status`：live／snapshot 均为 5 行、max=`2025-10-28`、`nov_rows=0`。
3. 缺 Doris／Hive 栈 → 该引擎臂 **BLOCKED**，不得用别的引擎冒充。

## UAT-DIV-01 — 旁路 SQL：灌 11 月后活表立刻可见

1. （可选）先删活表 11 月行，确认 `nov_rows=0`。
2. `inject-nov <engine>`。
3. **中间不做任何 Lucy 运维**。
4. `status`：live `nov_rows=3`、max=`2025-11-25`；snapshot `nov_rows=0`、max 仍为 10 月；cutoff 无 11 月。
5. 失败 → 造数／引擎问题，不进入 MCP 臂。

## UAT-DIV-02 — MCP 绑同一活表：零运维后立刻读到 11 月

前置：语义 source `uat_fresh_sales` → 物理活表；Agent 有权；引擎＝mysql 或 doris。Hive → **N/A**。

1. 基线：`lucy_query` 过滤 `biz_date >= 2025-11-01` → 0 行（或 bootstrap 后未 inject 状态）。
2. `inject-nov`（或确认已 inject）。
3. **禁止** reindex／发布／reload／改启用表／重启。
4. 立刻同形 `lucy_query` → 有 11 月行（`row_count`≥1 或明细 ≥3）。

```text
lucy_query:
  measures: ["uat_fresh_sales.row_count"]
  dimensions: [{ field: "uat_fresh_sales.biz_month" }]
  filters: [{ field: "uat_fresh_sales.biz_date", op: "gte", value: "2025-11-01" }]
```

期望：步骤 4 成功且壁钟上紧接 inject；失败不得用事后 reindex 补救后记 PASS。

## UAT-DIV-03 — 对照：快照／cutoff MCP（可选）

同过滤问 `uat_fresh_sales_snapshot`／`uat_fresh_sales_cutoff` → 仍无 11 月。用于证明「看得见」来自活表，不是全局缓存刷新。非主 PASS 条件。

## UAT-DIV-04 — 负控：reindex 不改变行可见性（可选）

在 DIV-02 PASS 后故意 `ktx admin reindex`（或等价发布路径），再同形查询；结果应与 DIV-02 一致。证明 reindex **不是**行增量可见的前提。
