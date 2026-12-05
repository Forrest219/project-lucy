# Cases — UAT-SUITE-DB-INCREMENT-VISIBILITY

前缀 `UAT-DIV`。开跑前写明引擎（mysql／doris／hive）与档位 **lean｜scale**。scale 不得用 lean 行数顶替。主假设＝**同表行增量 + 零 Lucy 运维**；快照／cutoff 仅作对照物。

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

## 复现断点矩阵（无客户现场时自造）

目标：在本机 **造出**「库已有 11 月、问数路径却像没有」的可复现条件；与 DIV-02 幸福路径对照。

| ID | 断点 | 期望（复现成功＝症状出现或对照成立） |
|---|---|---|
| DIV-F0 | 活表正确问 11 月 | 有 `2025-11`（幸福对照） |
| DIV-F1 | source 绑 `uat_fresh_sales_snapshot` | 11 月过滤 → 0 行（**绑错对象**） |
| DIV-F2 | source 绑 `uat_fresh_sales_cutoff` | 11 月过滤 → 0 行 |
| DIV-F3 | 活表 + `posted_only` | 11 月 `row_count=2`（草稿被滤，易报「少了」） |
| DIV-F4 | 活表但 `biz_date lte 2025-10-31` | 无 11 月（**期过滤错**） |
| DIV-F5 | `biz_month eq 2025-10` | 只有 10 月（**问错月**） |
| DIV-F6 | 同 MCP session 再查活表 11 月 | 仍有数（**否定**会话结果缓存） |
| DIV-F7 | `lucy_freshness` | 不得当作物理 11 月水位；无权限则 SKIPPED |
| DIV-F8 | NL Agent 沿用上轮数字不再 `lucy_query` | 宿主臂；无 CLI 则 NOT RUN |

判定口径：F1–F5 的「PASS」＝成功复现该失败模式；F0／F6 PASS＝幸福／反缓存对照成立。

---

## SelectDB → Hive 组合（`UAT-DIV-SH-*`）

前置与对象见 [fixtures.md](fixtures.md)「SelectDB→Hive」。开跑写明：catalog 名、FE 口、Lucy `connectionId`、`database=hive.<schema>`、是否分区夹具。  
**数据只写 Hive**；读路径＝SelectDB FE 外目录。原生 Hive MCP＝N/A。

### UAT-DIV-SH-R0 — 组合栈与外目录就绪

1. Doris／SelectDB FE＋BE 可用（BE `Alive=true`）；Hive HMS＋HS2 可用。
2. 外目录 `hive`（或 fixtures 名）已建，且 `SHOW TABLES FROM hive.uat_freshness`（或等价）含 `uat_fresh_sales`。
3. `seed … hive` bootstrap：经 **FE** 旁路 SQL 查活表／快照，nov=0、max 止于 10 月。
4. Lucy 已登记指向该 FE 的连接；语义 source 绑外目录活表；Agent 可 `lucy_query`（挂语义时的一次 reindex 仅夹具准备）。
5. 任一前置缺失 → 本组合 **BLOCKED**，不得用 MySQL／Hive 直连结果顶替。

### UAT-DIV-SH-01 — 经 FE 旁路 SQL：Hive 灌 11 月后立刻可见（同表、非分区）

1. 基线：FE 上 `SELECT … FROM hive.uat_freshness.uat_fresh_sales WHERE biz_date >= '2025-11-01'` → 0 行。
2. `inject-nov hive`（只写 Hive 活表）。
3. **禁止** Lucy reindex／发布／重启；本条对非分区同表 **不要求**先 `REFRESH CATALOG`（若产品／引擎文档强制 refresh，跑次须引用条文并改记期望）。
4. 立刻经 FE 同形 SQL → nov≥1／max 含 11 月；snapshot 经 FE 仍无 11 月。
5. 失败且根因在 BE／catalog → BLOCKED；失败且 SQL 空但 beeline 直连有数 → 记差集（外目录可见性），进入 SH-04 类分析，本条 FAIL 或 BLOCKED 按根因披露。

### UAT-DIV-SH-02 — Lucy MCP 经 SelectDB 连外目录：零 Lucy 运维后读到 11 月

前置：SH-R0；source → `hive.uat_freshness.uat_fresh_sales`（或等价物理绑定）。

1. 基线 `lucy_query`（该 SelectDB `connectionId`）11 月过滤 → 0 行。
2. `inject-nov hive`。
3. **禁止** Lucy reindex／发布／改启用表／重启。
4. 立刻同形 `lucy_query` → 有 11 月。
5. 可选对照：同过滤问 snapshot source → 仍无 11 月。

期望：与 MySQL DIV-02 同口径——**行增量不依赖 Lucy 运维**。若必须 FE `REFRESH CATALOG` 才能看见，跑次写明「数仓侧 refresh，非 Lucy reindex」，且不得把 refresh 写成 Lucy 操作清单。

### UAT-DIV-SH-03 — 负控：Lucy reindex 不是外目录行可见前提

1. SH-02 已 PASS（或旁路 SQL 已证明 FE 可见 11 月）。
2. 故意执行一次 Lucy reindex／语义发布。
3. 再 `lucy_query` 同形 → 结果与步骤 1 一致。

期望：reindex **不改变**行集合；证明客户「先 reindex 才有新数」不是本路径的必要步骤。

### UAT-DIV-SH-04 — 复现：新分区未 `REFRESH CATALOG` 时 FE／MCP 看不到（分区夹具）

前置：fixtures「分区夹具」`uat_fresh_sales_part` 已备；缺则 **BLOCKED（夹具）**。

1. 基线：无 2025-11 分区；FE／MCP 11 月过滤 → 0。
2. 在 Hive 侧 `ADD PARTITION`（或等价）并写入 11 月行；**beeline 直连已能读到**。
3. **故意不**在 SelectDB 执行 `REFRESH CATALOG`（或文档要求的 refresh）。
4. 经 FE SQL 与（若已挂语义）Lucy `lucy_query` → 期望仍无 11 月或报分区／表不可见（**复现成功＝症状出现**）。
5. 再 `REFRESH CATALOG hive`（数仓侧），不改 Lucy → FE／MCP 应见到 11 月。

判定：步骤 4 仍看得见 11 月 → 本复现臂 FAIL（或记「本引擎同表新分区无需 refresh」并附版本证据，不得沉默改期望）。

### UAT-DIV-SH-05 — 对照：refresh 后仍禁止用 Lucy reindex「补救」叙事

1. 接 SH-04 步骤 5：refresh 后已可见。
2. 确认全程 **未** 依赖 inject 后的 Lucy reindex。
3. 跑次结论须写清：客户清单里「Hive 增量后先 reindex Lucy」应改为「必要时 **SelectDB／FE 侧 refresh**；Lucy 仅重查」。

### UAT-DIV-SH-06 — 组合臂上的绑错对象／错期（可选，对齐 F1／F4）

在 SelectDB→Hive 连接上复跑：

- 语义绑 snapshot／cutoff → 11 月空（对齐 DIV-F1／F2）；
- 活表但期过滤止于 10-31 → 无 11 月（对齐 DIV-F4）。

期望：与 MySQL 复现矩阵同构，证明问题在 **绑定／过滤**，不是「Hive 慢」或「SelectDB 缓存行」。


---

## 规模日／小时粒度（`UAT-DIV-SG-*`）

前置：[fixtures.md](fixtures.md)「规模与粒度档」。`status-scale` 须显示 day／hour baseline `rows ≥ UAT_FRESH_MIN_ROWS`（默认 10000），且 post_cutoff=0。

### UAT-DIV-SG-R0 — scale 夹具就绪

1. `bootstrap-scale <engine>` 成功（mysql／hive；doris 未实现则该引擎 BLOCKED）。
2. `status-scale`：`day_live`／`hour_live` rows≥10000；max 止于 cutoff 前；`day_snapshot`／`hour_snapshot` 与 live 同行数；post_cutoff=0。
3. 语义／启用表已挂 `uat_fresh_day_sales`、`uat_fresh_hour_sales`（MCP 臂需要时）。

### UAT-DIV-SG-DAY-01 — 日粒度旁路 SQL：灌 11 月日后立刻可见

1. 基线：日表 `biz_date >= 2025-11-01` → 0。
2. `inject-scale-day`；禁止 Lucy 运维。
3. 立刻 SQL：post_cutoff≥1500（默认 15 天×100 sku）；snapshot post_cutoff=0。
4. 可选：按 `biz_date` 分组，确认新日桶连续、行量级与夹具一致（不得只抽 3 行冒充）。

### UAT-DIV-SG-DAY-02 — 日粒度 MCP 零运维可见

同 DIV-02 协议，source＝`uat_fresh_day_sales`；维度建议 `biz_date` 或 `biz_month`；过滤 `biz_date >= 2025-11-01`。  
期望：有 11 月日桶；`row_count` 合计与 SQL 旁路同阶（允许聚合形状差异，禁止空结果 PASS）。

```text
lucy_query:
  measures: ["uat_fresh_day_sales.row_count"]
  dimensions: [{ field: "uat_fresh_day_sales.biz_date" }]
  filters: [{ field: "uat_fresh_day_sales.biz_date", op: "gte", value: "2025-11-01" }]
```

### UAT-DIV-SG-HOUR-01 — 小时粒度旁路 SQL

1. 基线：`biz_ts >= 2025-11-01 00:00:00` → 0。
2. `inject-scale-hour`；禁止 Lucy 运维。
3. 立刻 SQL：post_cutoff≥1200（默认 5 天×24×10）；snapshot 仍 0。
4. 按小时桶抽查：至少覆盖 inject 窗内多个小时，不得只验「有一行」。

### UAT-DIV-SG-HOUR-02 — 小时粒度 MCP 零运维可见

source＝`uat_fresh_hour_sales`；维度 `biz_hour` 或 `biz_ts`；过滤 `biz_ts >= 2025-11-01 00:00:00`（或产品等价）。  
期望：11 月小时桶非空；与 SQL 旁路同阶。

### UAT-DIV-SG-03 — scale 负控：reindex 不改变行可见性（可选）

DAY-02 或 HOUR-02 PASS 后 reindex，再查集合不变。

### UAT-DIV-SH-SG-DAY／HOUR — SelectDB→Hive 上的 scale（组合）

在 `DIV-SH-R0` 前提下：

1. Hive `bootstrap-scale`／`inject-scale-day|hour`。
2. 经 FE `hive.uat_freshness.uat_fresh_day_sales`（或 hour）旁路 SQL 跑 SG-DAY-01／HOUR-01。
3. Lucy 连接 `database=hive.uat_freshness`，MCP 跑 SG-DAY-02／HOUR-02。
4. 分区＋`REFRESH CATALOG` 差集仍归 `DIV-SH-04`（scale 分区夹具另备时启用）。

缺 FE／catalog／BE → 组合 scale **BLOCKED**，不得用 MySQL scale PASS 顶替。
